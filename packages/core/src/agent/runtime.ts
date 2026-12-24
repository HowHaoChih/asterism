import {
  LlmClientError,
  RETRY_LLM_MAX_TOKENS,
  type ChatCompletionResult,
  type ChatMessage,
  type LlmClient,
  type ToolSpec,
} from "../llm.ts";
import type { AgentBudget, AgentTraceStep } from "../types.ts";
import { getRuntimeCopy } from "./messages.ts";

/** Context handed to every tool execution. */
export interface AgentToolContext {
  /** Remaining milliseconds of the agent's total time budget. */
  remainingMs: number;
  /** 1-based index of the reasoning step the call belongs to. */
  step: number;
}

export interface AgentTool<TInput = Record<string, unknown>> {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(input: TInput, context?: AgentToolContext): Promise<{ summary: string; data: unknown }>;
}

export interface AgentRunResult {
  finalText: string;
  steps: number;
  toolCalls: number;
  durationMs: number;
  truncatedByBudget: boolean;
  /** `finalText` is unusable because the model hit its output limit. */
  outputTruncated: boolean;
  trace: AgentTraceStep[];
}

export const DEFAULT_AGENT_BUDGET: AgentBudget = {
  maxSteps: 4,
  maxToolCalls: 5,
  // Three tool rounds against real APIs plus a reasoning model take well over 25 s.
  timeoutMs: 90_000,
};

/** Default time budget before it was raised; saved settings still contain it. */
const LEGACY_TIMEOUT_MS = 25_000;

/** A saved budget with the old default time limit raised. No setting ever exposed that field. */
export function upgradeStoredAgentBudget(budget: AgentBudget): AgentBudget {
  return budget.timeoutMs === LEGACY_TIMEOUT_MS
    ? { ...budget, timeoutMs: DEFAULT_AGENT_BUDGET.timeoutMs }
    : budget;
}

/** Time tool rounds must leave for the final answer; at most a third of a short budget. */
export const SYNTHESIS_RESERVE_MS = 18_000;
/** A timer can fire a few milliseconds before `Date.now()` agrees; that rest is no time for a tool round. */
const TIMER_SLACK_MS = 5;
/** With less time than this, repeating a cut-off answer cannot succeed. */
const MIN_RETRY_MS = 5_000;

/** Longest delay a timer can hold; a larger one would fire at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
/** Calls of one turn that are answered at all. Every one costs a message, even when it is not run. */
const MAX_CALLS_PER_TURN = 16;
const MAX_ARGUMENTS_CHARS = 20_000;
const MAX_ARGUMENTS_DEPTH = 32;

/** Defaults replace missing or NaN limits, which would disable every check against them. */
function resolveBudget(given: Partial<AgentBudget> = {}): AgentBudget {
  const pick = (key: "maxSteps" | "maxToolCalls" | "timeoutMs"): number => {
    const value = given[key];
    return typeof value === "number" && !Number.isNaN(value) ? value : DEFAULT_AGENT_BUDGET[key];
  };
  return {
    maxSteps: pick("maxSteps"),
    maxToolCalls: pick("maxToolCalls"),
    timeoutMs: Math.min(MAX_TIMEOUT_MS, pick("timeoutMs")),
  };
}

/** Stable serialization so identical arguments produce identical dedup keys. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

function isShallow(value: unknown): boolean {
  let level = [value];
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > MAX_ARGUMENTS_DEPTH) return false;
    level = level.flatMap((v) => (v && typeof v === "object" ? Object.values(v) : []));
  }
  return true;
}

/** Null when the arguments are no JSON object of a sane size; deep ones would overflow the stack later. */
function parseToolArgs(argumentsJson: string): Record<string, unknown> | null {
  if (argumentsJson.length > MAX_ARGUMENTS_CHARS) return null;
  try {
    const parsed: unknown = JSON.parse(argumentsJson);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) && isShallow(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Bounded, observable ReAct tool-use loop.
 *
 * Guarantees:
 * - Never exceeds maxSteps or maxToolCalls
 * - Never exceeds the total time budget (remaining time is propagated to every call)
 * - Identical tool calls are executed once; different ones of the same turn run in parallel
 * - The history stays valid for strict providers: unique call ids, legal names, JSON arguments
 * - Gracefully handles malformed tool arguments, unknown tools, and tool failures
 * - Tool rounds stop early enough to leave time for a final synthesis turn without tools
 * - An answer cut off by the output limit is requested once more with a larger limit
 */
export async function runBoundedAgent(opts: {
  llm: LlmClient;
  systemPrompt: string;
  userPrompt: string;
  tools: AgentTool[];
  budget?: Partial<AgentBudget>;
  responseFormatJson?: boolean;
  locale?: string;
  /** Whether a final answer can be used; by default any text can. */
  isUsable?: (text: string) => boolean;
}): Promise<AgentRunResult> {
  const startedAt = Date.now();
  const copy = getRuntimeCopy(opts.locale);
  const budget = resolveBudget(opts.budget);
  const toolMap = new Map(opts.tools.map((t) => [t.name, t]));
  const toolSpecs: ToolSpec[] = opts.tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  const messages: ChatMessage[] = [
    { role: "system", content: opts.systemPrompt },
    { role: "user", content: opts.userPrompt },
  ];

  const trace: AgentTraceStep[] = [];
  let steps = 0;
  let toolCalls = 0;
  let truncatedByBudget = false;
  let finalText = "";

  const remainingMs = (): number => Math.max(0, budget.timeoutMs - (Date.now() - startedAt));
  const reserveMs = Math.min(SYNTHESIS_RESERVE_MS, budget.timeoutMs / 3);
  const toolTimeLeftMs = (): number => Math.max(0, remainingMs() - reserveMs);
  const isUsable = (text: string): boolean => text.trim().length > 0 && (opts.isUsable?.(text) ?? true);
  let outputTruncated = false;
  const usedIds = new Set<string>();
  /** Results of successful calls by tool and arguments, reused (but charged) when a later turn asks again. */
  const completed = new Map<string, string>();

  const uniqueId = (id: string): string => {
    let unique = id || "call";
    for (let n = 2; usedIds.has(unique); n++) unique = `${id || "call"}_${n}`;
    usedIds.add(unique);
    return unique;
  };

  while (steps < budget.maxSteps) {
    if (toolTimeLeftMs() <= TIMER_SLACK_MS) {
      truncatedByBudget = true;
      break;
    }

    steps++;
    const canCallTools = toolCalls < budget.maxToolCalls && steps < budget.maxSteps;
    // Without tools this already is the synthesis turn, so it may use the reserve.
    const llmTimeoutMs = canCallTools ? toolTimeLeftMs() : remainingMs();
    const deadline = createDeadline(llmTimeoutMs);
    let response: ChatCompletionResult;
    try {
      response = await deadline.race(
        opts.llm.complete({
          messages,
          tools: canCallTools ? toolSpecs : undefined,
          responseFormatJson: !canCallTools ? opts.responseFormatJson : undefined,
          temperature: 0.2,
          timeoutMs: llmTimeoutMs,
          signal: deadline.signal,
        }),
      );
    } catch (err) {
      // A slow tool round must not cost the answer: synthesize in the reserved time.
      if (canCallTools && deadline.signal.aborted) {
        truncatedByBudget = true;
        break;
      }
      throw err;
    } finally {
      deadline.dispose();
    }

    if (response.toolCalls.length === 0) {
      finalText = response.content;
      outputTruncated = Boolean(response.truncated) && !isUsable(finalText);
      break;
    }

    if (response.toolCalls.length > MAX_CALLS_PER_TURN) truncatedByBudget = true;
    const requested = response.toolCalls.slice(0, MAX_CALLS_PER_TURN).map((tc) => {
      const args = parseToolArgs(tc.argumentsJson);
      return {
        tc: {
          ...tc,
          id: uniqueId(tc.id),
          // Providers reject a history with any other name, even that of a call that failed.
          name: toolMap.has(tc.name) ? tc.name : tc.name.replace(/[^\w-]/g, "_").slice(0, 64) || "unnamed",
          argumentsJson: args ? tc.argumentsJson : "{}",
        },
        args: args ?? {},
      };
    });

    messages.push({
      role: "assistant",
      content: response.content || null,
      tool_calls: requested.map(({ tc }) => ({
        id: tc.id,
        type: "function",
        function: { name: tc.name, arguments: tc.argumentsJson },
        ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
      })),
    });

    // Deduplicate identical calls (same tool + same arguments) and execute the remaining
    // unique calls in parallel.
    const uniqueIndexes: number[] = [];
    const duplicateOf = new Map<number, number>();
    const keyToIndex = new Map<string, number>();
    const keys = requested.map((call) => `${call.tc.name}|${stableStringify(call.args)}`);
    keys.forEach((key, index) => {
      const seen = keyToIndex.get(key);
      if (seen === undefined) {
        keyToIndex.set(key, index);
        uniqueIndexes.push(index);
      } else {
        duplicateOf.set(index, seen);
      }
    });

    const allowedUnique = Math.max(0, Math.min(uniqueIndexes.length, budget.maxToolCalls - toolCalls));
    toolCalls += allowedUnique;

    interface ToolOutcome {
      content: string;
      summary: string;
      status: "ok" | "error" | "skipped";
      input: Record<string, unknown>;
      durationMs: number;
    }

    const executed = await Promise.all(
      uniqueIndexes.map(async (requestIndex, uniquePosition) => {
        const { tc, args } = requested[requestIndex];
        const t0 = Date.now();
        if (uniquePosition >= allowedUnique) {
          truncatedByBudget = true;
          return {
            requestIndex,
            outcome: {
              content: JSON.stringify({
                error: "Tool budget exhausted. Synthesize answer from collected facts.",
              }),
              summary: copy.toolBudgetExhausted,
              status: "skipped" as const,
              input: args,
              durationMs: 0,
            },
          };
        }

        const earlier = completed.get(keys[requestIndex]);
        if (earlier !== undefined) {
          return {
            requestIndex,
            outcome: {
              content: earlier,
              summary: copy.toolDuplicate,
              status: "skipped" as const,
              input: args,
              durationMs: 0,
            },
          };
        }

        const tool = toolMap.get(tc.name);
        if (!tool) {
          return {
            requestIndex,
            outcome: {
              content: JSON.stringify({ error: `Unknown tool: ${tc.name}` }),
              summary: copy.unknownTool(tc.name),
              status: "error" as const,
              input: args,
              durationMs: Date.now() - t0,
            },
          };
        }

        const timeLeftForTool = toolTimeLeftMs();
        try {
          const result = await withTimeout(
            tool.execute(args, { remainingMs: timeLeftForTool, step: steps }),
            timeLeftForTool,
            copy.toolTimeout,
          );
          // Undefined data has no JSON text.
          const content = JSON.stringify(result.data) ?? "null";
          completed.set(keys[requestIndex], content);
          return {
            requestIndex,
            outcome: {
              content,
              summary: result.summary,
              status: "ok" as const,
              input: args,
              durationMs: Date.now() - t0,
            },
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            requestIndex,
            outcome: {
              content: JSON.stringify({ error: msg }),
              summary: copy.toolFailed(msg),
              status: "error" as const,
              input: args,
              durationMs: Date.now() - t0,
            },
          };
        }
      }),
    );

    const outcomeByIndex = new Map<number, ToolOutcome>();
    for (const entry of executed) outcomeByIndex.set(entry.requestIndex, entry.outcome);

    requested.forEach((call, index) => {
      const duplicateSource = duplicateOf.get(index);
      if (duplicateSource !== undefined) {
        const source = outcomeByIndex.get(duplicateSource);
        outcomeByIndex.set(index, {
          content: source?.content ?? JSON.stringify({ error: "Duplicate tool call." }),
          summary: copy.toolDuplicate,
          status: "skipped",
          input: call.args,
          durationMs: 0,
        });
      }
    });

    requested.forEach((call, index) => {
      const outcome = outcomeByIndex.get(index);
      if (!outcome) return;
      trace.push({
        step: steps,
        action: call.tc.name,
        input: outcome.input,
        status: outcome.status,
        summary: outcome.summary,
        durationMs: outcome.durationMs,
      });
      messages.push({
        role: "tool",
        name: call.tc.name,
        tool_call_id: call.tc.id,
        content: outcome.content,
      });
    });
  }

  const synthesize = async (maxTokens?: number): Promise<void> => {
    const timeoutMs = remainingMs();
    const deadline = createDeadline(timeoutMs);
    try {
      const response = await deadline.race(
        opts.llm.complete({
          messages,
          temperature: 0.1,
          maxTokens,
          responseFormatJson: opts.responseFormatJson,
          timeoutMs,
          signal: deadline.signal,
        }),
      );
      finalText = response.content;
      outputTruncated = Boolean(response.truncated) && !isUsable(finalText);
    } finally {
      deadline.dispose();
    }
  };

  // The loop ended without an answer: synthesize once without tools.
  if (!finalText.trim() && !outputTruncated) {
    truncatedByBudget = true;
    messages.push({
      role: "user",
      content: "Budget reached. Produce the final structured JSON response now using only the evidence gathered above.",
    });
    await synthesize();
  }

  if (outputTruncated && remainingMs() >= Math.min(MIN_RETRY_MS, reserveMs / 2)) {
    messages.push({
      role: "user",
      content: "The previous answer was cut off. Keep reasoning short and return only the complete final JSON response.",
    });
    try {
      await synthesize(Math.max(RETRY_LLM_MAX_TOKENS, opts.llm.maxTokens ?? 0));
    } catch {
      // The retry is a bonus (a model may reject the larger limit): report the truncation instead.
    }
  }

  return {
    finalText,
    steps,
    toolCalls,
    durationMs: Date.now() - startedAt,
    truncatedByBudget,
    outputTruncated,
    trace,
  };
}

/**
 * Turns a remaining time budget into an AbortSignal that cancels in-flight LLM requests. `race`
 * enforces the deadline even when a transport ignores the signal.
 */
function createDeadline(timeoutMs: number): {
  signal: AbortSignal;
  race: <T>(work: Promise<T>) => Promise<T>;
  dispose: () => void;
} {
  const controller = new AbortController();
  let expire: (err: LlmClientError) => void = () => {};
  const expired = new Promise<never>((_resolve, reject) => {
    expire = reject;
  });
  const timer = setTimeout(() => {
    controller.abort();
    expire(new LlmClientError("Agent time budget exhausted.", "aborted"));
  }, Math.max(0, timeoutMs));
  return {
    signal: controller.signal,
    race: (work) => Promise.race([work, expired]),
    dispose: () => clearTimeout(timer),
  };
}

/** Rejects with `message` when `promise` outlives `timeoutMs`. */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(message);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}