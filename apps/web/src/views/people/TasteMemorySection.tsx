import { useMemo, useState, type FormEvent } from "react";
import { ArrowsClockwise, X } from "@phosphor-icons/react";
import type { SupportedLocale, TastePreference } from "@asterism/core";
import { createTranslator } from "../../i18n";
import { localizeDemoRule, localizeDemoTasteSummary } from "../../store/demoLocale";
import type { PeopleViewSlice } from "../viewSlices";
import { Select } from "./Select";

export interface TasteMemorySectionProps {
  locale: SupportedLocale;
  isDemo: boolean;
  memory: PeopleViewSlice["tasteMemory"];
  reflecting: boolean;
  onRefresh: () => void;
  onToggle: (id: string) => void;
  onAdd: (pref: Omit<TastePreference, "id" | "origin" | "enabled">) => void;
  onRemove: (id: string) => void;
}

/** The rules behind "For You" on one card: the summary, every rule, and a line to add one. */
export function TasteMemorySection({
  locale,
  isDemo,
  memory,
  reflecting,
  onRefresh,
  onToggle,
  onAdd,
  onRemove,
}: TasteMemorySectionProps) {
  const tr = useMemo(() => createTranslator(locale), [locale]);
  const [label, setLabel] = useState("");
  const [keywords, setKeywords] = useState("");
  const [kind, setKind] = useState<"prefer" | "avoid">("prefer");

  const handleAdd = (event: FormEvent) => {
    event.preventDefault();
    const words = keywords
      .split(/[,，\s]+/)
      .map((word) => word.trim().toLowerCase())
      .filter(Boolean);
    if (!label.trim() || words.length === 0) return;
    onAdd({ label: label.trim(), kind, keywords: words });
    setLabel("");
    setKeywords("");
  };

  return (
    <section className="min-w-0" aria-label={tr("people.taste.title")} data-testid="taste-memory">
      <div className="mb-3 flex items-end justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="heading-section m-0">{tr("people.taste.title")}</h2>
          <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {tr("people.taste.subtitle")}
          </p>
        </div>
        <button
          type="button"
          disabled={reflecting}
          onClick={onRefresh}
          className="btn-secondary h-8 shrink-0"
          style={{ padding: "0 12px", fontSize: 12.5 }}
        >
          <ArrowsClockwise
            size={14}
            weight="regular"
            className={reflecting ? "animate-spin motion-reduce:animate-none" : ""}
          />
          {reflecting ? tr("people.taste.reflecting") : tr("people.taste.refresh")}
        </button>
      </div>

      <div className="card-surface px-4 sm:px-5">
        <blockquote
          className="m-0 max-w-[72ch] py-4 text-[14px] leading-[1.6]"
          style={{ color: "var(--ink-secondary)" }}
        >
          {isDemo ? localizeDemoTasteSummary(memory, locale) : memory.summary}
        </blockquote>

        {memory.preferences.length === 0 ? (
          <p
            className="m-0 border-t py-8 text-center text-[13px]"
            style={{ borderColor: "var(--divider)", color: "var(--ink-muted)" }}
          >
            {tr("people.taste.empty")}
          </p>
        ) : (
          memory.preferences.map((pref) => {
            const isPrefer = pref.kind === "prefer";
            const name = isDemo ? localizeDemoRule(pref, locale) : pref.label;
            const removeLabel = tr("people.taste.deleteRuleAria", { label: name });
            return (
              <div key={pref.id} className="people-rule row-interactive" data-off={!pref.enabled || undefined}>
                <label>
                  <input type="checkbox" checked={pref.enabled} onChange={() => onToggle(pref.id)} />
                  <span className="people-rule-text">
                    <span
                      className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium"
                      style={{ color: isPrefer ? "var(--ink-secondary)" : "var(--ink-muted)" }}
                    >
                      <span
                        className="status-dot"
                        style={{ background: isPrefer ? "var(--ink-secondary)" : "var(--ink-faint)" }}
                      />
                      {isPrefer ? tr("people.taste.prefer") : tr("people.taste.avoid")}
                    </span>
                    <span className="text-[13.5px] font-medium" style={{ color: "var(--ink)" }}>
                      {name}
                    </span>
                    <span
                      className="min-w-0 text-[12px] [overflow-wrap:anywhere]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {pref.keywords.join(", ")}
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => onRemove(pref.id)}
                  className="btn-ghost people-icon-button"
                  aria-label={removeLabel}
                  title={removeLabel}
                >
                  <X size={14} weight="regular" />
                </button>
              </div>
            );
          })
        )}

        <form onSubmit={handleAdd} className="border-t py-4" style={{ borderColor: "var(--divider)" }}>
          <h3 className="m-0 mb-2.5 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
            {tr("people.taste.addRuleTitle")}
          </h3>
          <div className="people-rule-form">
            <Select
              value={kind}
              onChange={(event) => setKind(event.target.value as "prefer" | "avoid")}
              aria-label={tr("people.taste.ruleKindAria")}
            >
              <option value="prefer">{tr("people.taste.prefer")}</option>
              <option value="avoid">{tr("people.taste.avoid")}</option>
            </Select>
            <input
              type="text"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={tr("people.taste.ruleLabelPlaceholder")}
              aria-label={tr("people.taste.ruleLabelAria")}
              className="field-input h-8 text-[13px]"
            />
            <input
              type="text"
              value={keywords}
              onChange={(event) => setKeywords(event.target.value)}
              placeholder={tr("people.taste.ruleKeywordsPlaceholder")}
              aria-label={tr("people.taste.ruleKeywordsAria")}
              className="field-input h-8 text-[13px]"
            />
            <button type="submit" className="btn-secondary h-8" style={{ padding: "0 14px", fontSize: 12.5 }}>
              {tr("people.taste.addRuleButton")}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
