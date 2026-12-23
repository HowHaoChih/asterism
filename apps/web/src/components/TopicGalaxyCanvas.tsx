import { Fragment, memo, useMemo, useRef, useState, type KeyboardEvent } from "react";

/**
 * The topic galaxy: which topics and languages of a library appear together.
 *
 * The shapes match `packages/core/src/topicGraph.ts` but are declared here on purpose:
 * the canvas stays a pure view and never imports the engine.
 */
export interface TopicGalaxyNodeView {
  id: string;
  label: string;
  repoCount: number;
  degree: number;
  /** 0..4 */
  clusterIndex: number;
  isBridge: boolean;
  x: number;
  y: number;
  radius: number;
  sampleRepos: readonly string[];
}

export interface TopicGalaxyEdgeView {
  source: string;
  target: string;
  weight: number;
  /** 0..1 */
  jaccard: number;
}

export interface TopicGalaxyView {
  nodes: readonly TopicGalaxyNodeView[];
  edges: readonly TopicGalaxyEdgeView[];
  bridgeTopics: readonly string[];
  totalReposAnalyzed: number;
}

export interface TopicGalaxyCanvasProps {
  graph: TopicGalaxyView;
  locale?: string;
  /** Filters the library by a topic id. Without it, no filter button is shown. */
  onSelectTopic?: (topicId: string) => void;
  className?: string;
}

const WIDTH = 1000;
const HEIGHT = 620;
/** Longer names are cut on the chart; the detail strip shows them in full. */
const LABEL_LENGTH = 18;
/** On a narrow screen only this many topics are named until one is selected. */
const NARROW_LABELS = 5;
const DETAIL_NEIGHBOURS = 6;
/** Radius of the invisible disc that takes the pointer: 24px across on a 390px phone. */
const HIT_RADIUS = 34;
const DIMMED = 0.18;

/** Muted duotones of the theme, one per group; each pair is readable in both themes. */
const TONES = [3, 2, 1, 4, 5].map((tone) => ({
  fill: `var(--avatar-${tone}-bg)`,
  line: `var(--avatar-${tone}-ink)`,
}));

const BACKDROP = Array.from({ length: 70 }, (_, i) => {
  const angle = i * 4.08;
  const distance = Math.sqrt((i + 0.5) / 70);
  return {
    x: Math.round(WIDTH / 2 + Math.cos(angle) * distance * 490),
    y: Math.round(HEIGHT / 2 + Math.sin(angle) * distance * 300),
    r: i % 7 === 0 ? 1.6 : 0.9,
    opacity: 0.12 + (i % 4) * 0.05,
  };
});

/** The chart is one tab stop; the arrows walk the topics from most to least used. */
const STEPS: Partial<Record<string, 1 | -1>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

export interface TopicGalaxyCopy {
  title: string;
  subtitle: string;
  summary: (topics: number, repos: number) => string;
  chart: string;
  empty: string;
  hint: string;
  repos: (n: number) => string;
  links: (n: number) => string;
  bridge: string;
  group: (n: number) => string;
  neighbours: string;
  noNeighbours: string;
  samples: string;
  more: (n: number) => string;
  filter: string;
  legendSize: string;
  legendLine: string;
}

export const TOPIC_GALAXY_COPY: Record<string, TopicGalaxyCopy> = {
  "zh-TW": {
    title: "主題星系",
    subtitle: "哪些主題與語言常在你的星標裡一起出現。",
    summary: (topics, repos) => `${topics} 個主題，來自 ${repos} 個專案`,
    chart: "主題共現圖，用方向鍵切換主題",
    empty: "星標專案還沒有主題或語言資料，同步後就會出現星系。",
    hint: "點選主題，或用方向鍵查看它與哪些主題相連。",
    repos: (n) => `${n} 個專案`,
    links: (n) => `${n} 個相鄰主題`,
    bridge: "橋接主題",
    group: (n) => `第 ${n} 群`,
    neighbours: "相鄰主題",
    noNeighbours: "沒有相鄰主題",
    samples: "代表專案",
    more: (n) => `另有 ${n} 個`,
    filter: "依此主題篩選",
    legendSize: "星越大，專案越多",
    legendLine: "線越粗，共同專案越多",
  },
  "zh-CN": {
    title: "主题星系",
    subtitle: "哪些主题与语言常在你的星标里一起出现。",
    summary: (topics, repos) => `${topics} 个主题，来自 ${repos} 个项目`,
    chart: "主题共现图，用方向键切换主题",
    empty: "星标项目还没有主题或语言数据，同步后就会出现星系。",
    hint: "点击主题，或用方向键查看它与哪些主题相连。",
    repos: (n) => `${n} 个项目`,
    links: (n) => `${n} 个相邻主题`,
    bridge: "桥接主题",
    group: (n) => `第 ${n} 群`,
    neighbours: "相邻主题",
    noNeighbours: "没有相邻主题",
    samples: "代表项目",
    more: (n) => `另有 ${n} 个`,
    filter: "按此主题筛选",
    legendSize: "星越大，项目越多",
    legendLine: "线越粗，共同项目越多",
  },
  en: {
    title: "Topic galaxy",
    subtitle: "Topics and languages that often appear together in your stars.",
    summary: (topics, repos) =>
      `${topics} ${topics === 1 ? "topic" : "topics"} from ${repos} ${repos === 1 ? "project" : "projects"}`,
    chart: "Topic co-occurrence chart, use the arrow keys to change topic",
    empty: "Your stars have no topics or languages yet. The galaxy appears after a sync.",
    hint: "Select a topic, or use the arrow keys, to see what it connects to.",
    repos: (n) => `${n} ${n === 1 ? "project" : "projects"}`,
    links: (n) => `${n} linked ${n === 1 ? "topic" : "topics"}`,
    bridge: "Bridge topic",
    group: (n) => `Group ${n}`,
    neighbours: "Linked topics",
    noNeighbours: "No linked topics",
    samples: "Sample projects",
    more: (n) => `${n} more`,
    filter: "Filter by this topic",
    legendSize: "Larger star, more projects",
    legendLine: "Thicker line, more shared projects",
  },
  ja: {
    title: "トピック銀河",
    subtitle: "スターの中でよく一緒に現れるトピックと言語です。",
    summary: (topics, repos) => `${repos} 件のプロジェクトから ${topics} トピック`,
    chart: "トピック共起図、矢印キーでトピックを切り替え",
    empty: "スターにトピックや言語の情報がまだありません。同期すると銀河が現れます。",
    hint: "トピックを選ぶか矢印キーで、つながりを確認できます。",
    repos: (n) => `${n} 件のプロジェクト`,
    links: (n) => `隣接トピック ${n} 件`,
    bridge: "橋渡しトピック",
    group: (n) => `グループ ${n}`,
    neighbours: "隣接トピック",
    noNeighbours: "隣接トピックなし",
    samples: "代表プロジェクト",
    more: (n) => `ほか ${n} 件`,
    filter: "このトピックで絞り込む",
    legendSize: "星が大きいほどプロジェクトが多い",
    legendLine: "線が太いほど共通プロジェクトが多い",
  },
  ko: {
    title: "토픽 은하",
    subtitle: "내 스타에서 자주 함께 나타나는 토픽과 언어입니다.",
    summary: (topics, repos) => `프로젝트 ${repos}개에서 찾은 토픽 ${topics}개`,
    chart: "토픽 동시 출현 차트, 화살표 키로 토픽 전환",
    empty: "스타에 아직 토픽이나 언어 정보가 없습니다. 동기화하면 은하가 나타납니다.",
    hint: "토픽을 선택하거나 화살표 키로 연결된 토픽을 확인하세요.",
    repos: (n) => `프로젝트 ${n}개`,
    links: (n) => `인접 토픽 ${n}개`,
    bridge: "연결 토픽",
    group: (n) => `그룹 ${n}`,
    neighbours: "인접 토픽",
    noNeighbours: "인접 토픽 없음",
    samples: "대표 프로젝트",
    more: (n) => `외 ${n}개`,
    filter: "이 토픽으로 필터",
    legendSize: "별이 클수록 프로젝트가 많음",
    legendLine: "선이 굵을수록 공통 프로젝트가 많음",
  },
};

/** The copy for a locale, with English as the fallback for anything unknown. */
export function topicGalaxyCopy(locale?: string): TopicGalaxyCopy {
  return locale && Object.hasOwn(TOPIC_GALAXY_COPY, locale)
    ? TOPIC_GALAXY_COPY[locale]
    : TOPIC_GALAXY_COPY.en;
}

function shorten(label: string): string {
  const letters = [...label];
  return letters.length > LABEL_LENGTH ? `${letters.slice(0, LABEL_LENGTH - 1).join("")}…` : label;
}

/** Keeps a name inside the chart: next to the rim it grows inwards, near the bottom it sits above. */
function labelPlace({ x, y, radius, isBridge }: TopicGalaxyNodeView) {
  const reach = radius + (isBridge ? 9 : 2);
  // 33 is the gap plus the largest type, used on narrow screens.
  const above = y + reach + 33 > HEIGHT;
  const anchor = x < 160 ? "start" : x > WIDTH - 160 ? "end" : "middle";
  return {
    x: anchor === "start" ? x - radius : anchor === "end" ? x + radius : x,
    y: above ? y - reach - 5 : y + reach + 3,
    textAnchor: anchor,
    dominantBaseline: above ? "auto" : "hanging",
  } as const;
}

function TopicGalaxyCanvasInner({
  graph,
  locale = "en",
  onSelectTopic,
  className = "",
}: TopicGalaxyCanvasProps) {
  const copy = topicGalaxyCopy(locale);
  const svgRef = useRef<SVGSVGElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Where Tab enters the chart: the topic the keyboard or pointer was on last. */
  const [entryId, setEntryId] = useState<string | null>(null);

  const { nodes, edges, linked } = useMemo(() => {
    const nodes = graph.nodes.filter((n) => Number.isFinite(n.x) && Number.isFinite(n.y));
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const linked = new Map<string, { node: TopicGalaxyNodeView; weight: number }[]>(
      nodes.map((n) => [n.id, []]),
    );
    const edges = [];
    for (const edge of graph.edges) {
      const from = byId.get(edge.source);
      const to = byId.get(edge.target);
      if (!from || !to) continue;
      edges.push({ ...edge, from, to });
      linked.get(from.id)!.push({ node: to, weight: edge.weight });
      linked.get(to.id)!.push({ node: from, weight: edge.weight });
    }
    for (const list of linked.values()) list.sort((a, b) => b.weight - a.weight);
    return { nodes, edges, linked };
  }, [graph]);

  // A topic can leave the library while it is selected; a stale id simply stops matching.
  const selected = nodes.find((n) => n.id === selectedId);
  const neighbours = selected ? linked.get(selected.id)! : [];
  const lit = selected && new Set([selected.id, ...neighbours.map(({ node }) => node.id)]);
  const entry = nodes.some((n) => n.id === entryId) ? entryId : nodes[0]?.id;

  const select = (id: string | null) => {
    setSelectedId(id);
    if (id !== null) setEntryId(id);
  };
  const toggle = (id: string) => {
    setEntryId(id);
    setSelectedId(id === selected?.id ? null : id);
  };

  const onNodeKeyDown = (event: KeyboardEvent, index: number) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const step = STEPS[event.key];
    if (!step && event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    // Keep the app's global triage shortcuts out of it.
    event.stopPropagation();
    if (step) {
      const next = (index + step + nodes.length) % nodes.length;
      select(nodes[next].id);
      svgRef.current?.querySelectorAll<SVGGElement>("[data-topic]")[next]?.focus();
    } else if (!event.repeat) {
      toggle(nodes[index].id);
    }
  };
  const onRootKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !selected) return;
    event.stopPropagation();
    // The filter button leaves with the selection; the focus returns to its topic.
    const stars = svgRef.current?.querySelectorAll<SVGGElement>("[data-topic]");
    stars?.[nodes.indexOf(selected)]?.focus();
    select(null);
  };

  const header = (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h2 className="heading-section m-0">{copy.title}</h2>
        <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
          {copy.subtitle}
        </p>
      </div>
      {nodes.length > 0 ? (
        <span
          className="tabular text-[11.5px]"
          style={{ color: "var(--ink-muted)" }}
          data-testid="topic-galaxy-summary"
        >
          {copy.summary(nodes.length, graph.totalReposAnalyzed)}
        </span>
      ) : null}
    </div>
  );

  if (nodes.length === 0) {
    return (
      <section
        className={`min-w-0 ${className}`}
        aria-label={copy.title}
        data-testid="topic-galaxy"
      >
        {header}
        <p
          className="card-surface m-0 px-6 py-10 text-center text-[13px]"
          style={{ color: "var(--ink-muted)" }}
          data-testid="topic-galaxy-empty"
        >
          {copy.empty}
        </p>
      </section>
    );
  }

  const heaviest = edges.reduce((most, edge) => Math.max(most, edge.weight), 1);
  const fade = "transition-opacity duration-150 motion-reduce:transition-none";
  const neighbourText =
    neighbours
      .slice(0, DETAIL_NEIGHBOURS)
      .map(({ node }) => node.label)
      .join(", ") +
    (neighbours.length > DETAIL_NEIGHBOURS
      ? ` · ${copy.more(neighbours.length - DETAIL_NEIGHBOURS)}`
      : "");

  return (
    <section
      className={`min-w-0 ${className}`}
      aria-label={copy.title}
      onKeyDown={onRootKeyDown}
      data-testid="topic-galaxy"
    >
      {header}
      <div className="card-surface @container min-w-0 overflow-hidden">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="block h-auto w-full max-w-full"
          style={{ background: "var(--surface-canvas)" }}
          role="group"
          aria-label={copy.chart}
          onClick={() => select(null)}
          data-testid="topic-galaxy-chart"
        >
          <g aria-hidden="true" pointerEvents="none">
            {BACKDROP.map((star, i) => (
              <circle key={i} cx={star.x} cy={star.y} r={star.r} fill="var(--ink)" opacity={star.opacity} />
            ))}
            {edges.map(({ source, target, weight, from, to }) => {
              const touches = source === selected?.id || target === selected?.id;
              return (
                <line
                  key={`${source} ${target}`}
                  className={fade}
                  data-edge={`${source} ${target}`}
                  data-state={selected ? (touches ? "lit" : "dim") : "rest"}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke={touches ? "var(--starlight)" : "var(--ink-muted)"}
                  strokeWidth={1 + 3.5 * Math.sqrt(weight / heaviest)}
                  strokeLinecap="round"
                  opacity={selected ? (touches ? 0.85 : 0.07) : 0.28}
                />
              );
            })}
          </g>
          {nodes.map((node, index) => {
            const { id, label, x, y, radius, isBridge } = node;
            const tone = TONES[node.clusterIndex] ?? TONES[TONES.length - 1];
            const isSelected = node === selected;
            const state = !lit ? "rest" : isSelected ? "selected" : lit.has(id) ? "lit" : "dim";
            // Large type needs room: a narrow chart names the leaders, or the selected topic.
            const alwaysNamed = selected ? isSelected : index < NARROW_LABELS;
            return (
              <Fragment key={id}>
                <g
                  role="button"
                  tabIndex={id === entry ? 0 : -1}
                  aria-pressed={isSelected}
                  aria-label={[
                    label,
                    copy.repos(node.repoCount),
                    copy.links(linked.get(id)!.length),
                    ...(isBridge ? [copy.bridge] : []),
                  ].join(", ")}
                  className={`group cursor-pointer outline-none ${fade}`}
                  opacity={state === "dim" ? DIMMED : 1}
                  data-topic={id}
                  data-state={state}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggle(id);
                  }}
                  onKeyDown={(event) => onNodeKeyDown(event, index)}
                >
                  <circle cx={x} cy={y} r={Math.max(HIT_RADIUS, radius)} fill="transparent" />
                  <circle cx={x} cy={y} r={radius + 7} fill={tone.line} opacity={isSelected ? 0.3 : 0.12} />
                  <circle
                    cx={x}
                    cy={y}
                    r={radius}
                    fill={tone.fill}
                    stroke={tone.line}
                    strokeWidth={isSelected ? 4 : 2}
                  />
                  {isBridge ? (
                    <g fill="none" stroke={tone.line} data-testid="topic-galaxy-bridge-rings">
                      <circle cx={x} cy={y} r={radius + 4.5} strokeWidth={1.5} />
                      <circle cx={x} cy={y} r={radius + 9} strokeWidth={1.5} strokeDasharray="5 4" />
                    </g>
                  ) : null}
                  <circle
                    cx={x}
                    cy={y}
                    r={radius + 14}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={3}
                    className="opacity-0 group-focus-visible:opacity-100"
                  />
                </g>
                {/* Outside the button, which already carries the full name: this one may be cut */}
                <text
                  aria-hidden="true"
                  {...labelPlace(node)}
                  opacity={state === "dim" ? DIMMED : 1}
                  className={`pointer-events-none ${fade} text-[30px] @[560px]:text-[20px] @[760px]:text-[14px] ${
                    alwaysNamed ? "" : "hidden @[760px]:inline"
                  }`}
                  fontWeight={500}
                  fill="var(--ink)"
                  stroke="var(--surface-canvas)"
                  strokeWidth={4}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                >
                  {shorten(label)}
                </text>
              </Fragment>
            );
          })}
        </svg>

        {/* The height never depends on the selection, so nothing below the chart moves. */}
        <div
          className="h-[164px] overflow-hidden border-0 border-t border-solid border-[var(--divider)] px-4 py-3 text-[12.5px] @[560px]:h-[108px]"
          style={{ color: "var(--ink-secondary)" }}
          data-testid="topic-galaxy-detail"
        >
          {selected ? (
            <div className="flex h-full min-w-0 flex-col justify-between gap-2 @[560px]:flex-row @[560px]:items-center @[560px]:gap-4">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex min-w-0 items-center gap-x-2.5 whitespace-nowrap">
                  <strong
                    className="min-w-0 truncate text-[14px] font-semibold"
                    style={{ color: "var(--ink)" }}
                    title={selected.label}
                  >
                    {selected.label}
                  </strong>
                  <span className="tabular shrink-0">{copy.repos(selected.repoCount)}</span>
                  <span className="tabular shrink-0" style={{ color: "var(--ink-muted)" }}>
                    {copy.group(selected.clusterIndex + 1)}
                  </span>
                  {selected.isBridge ? (
                    <span className="badge-subtle shrink-0" data-testid="topic-galaxy-bridge-badge">
                      {copy.bridge}
                    </span>
                  ) : null}
                </div>
                <p
                  className="m-0 truncate"
                  title={neighbours.map(({ node }) => node.label).join(", ") || undefined}
                  data-testid="topic-galaxy-neighbours"
                >
                  {neighbours.length > 0 ? (
                    <>
                      <span style={{ color: "var(--ink-muted)" }}>{copy.neighbours}</span>{" "}
                      {neighbourText}
                    </>
                  ) : (
                    copy.noNeighbours
                  )}
                </p>
                {selected.sampleRepos.length > 0 ? (
                  <p
                    className="m-0 truncate"
                    title={selected.sampleRepos.join(", ")}
                    data-testid="topic-galaxy-samples"
                  >
                    <span style={{ color: "var(--ink-muted)" }}>{copy.samples}</span>{" "}
                    <span className="font-mono-code">{selected.sampleRepos.join(", ")}</span>
                  </p>
                ) : null}
              </div>
              {onSelectTopic ? (
                <button
                  type="button"
                  className="btn-secondary shrink-0 self-start @[560px]:self-center"
                  style={{ padding: "6px 11px" }}
                  aria-label={`${copy.filter}: ${selected.label}`}
                  onClick={() => onSelectTopic(selected.id)}
                  data-testid="topic-galaxy-filter"
                >
                  {copy.filter}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="flex h-full flex-col justify-center gap-2">
              <p className="m-0">{copy.hint}</p>
              <ul
                className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[11.5px]"
                style={{ color: "var(--ink-muted)" }}
                data-testid="topic-galaxy-legend"
              >
                <li>{copy.legendSize}</li>
                <li>{copy.legendLine}</li>
                <li className="inline-flex items-center gap-1.5">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
                    <circle cx="8" cy="8" r="2.5" fill="currentColor" stroke="none" />
                    <circle cx="8" cy="8" r="4.75" />
                    <circle cx="8" cy="8" r="7.25" strokeDasharray="3 2" />
                  </svg>
                  {copy.bridge}
                </li>
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/** Pure view: holds only the selection and asks the host to filter. */
export const TopicGalaxyCanvas = memo(TopicGalaxyCanvasInner);

export default TopicGalaxyCanvas;
