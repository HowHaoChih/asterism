import { useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import type { DistributionEntry, Repo, StarEvent, SupportedLocale, Tastemaker } from "@asterism/core";
import { buildTasteConstellation, TASTE_MAP_HEIGHT, TASTE_MAP_WIDTH, type TasteMapNode } from "../views/people/tasteConstellationLayout";
import { starsNear, ZOOM_LEVELS, zoomViewBox } from "../views/people/tasteMapTouch";
import { useMediaQuery } from "../views/people/useMediaQuery";
import { ASCENT, chartScale, DESCENT, placePlate, useChartSize } from "../views/people/chartNames";
import type { ViewBox } from "../views/people/constellationGeometry";
import "./tasteConstellationMap.css";

const COPY: Record<SupportedLocale, {
  title: string; intro: string; chart: string; empty: string; emptyHint: string;
  languages: string; topics: string; curators: string; picked: string; count: string;
  share: string; heat: string; related: string; open: string; help: string; summary: (n: number) => string;
  tap: string; nearby: string; zoomIn: string; zoomOut: string; reset: string; list: string;
}> = {
  "zh-TW": { title: "品味星圖", intro: "語言與主題聚成的星群", chart: "互動品味星圖", empty: "星圖正等待第一批訊號", emptyHint: "收藏或同步幾個專案後，語言與主題會在這裡聚成星群。", languages: "語言", topics: "主題", curators: "策展人", picked: "收錄專案", count: "訊號數", share: "比重", heat: "近 30 日熱度", related: "近期代表專案", open: "在 Explore 查看主題", help: "使用 Tab 聚焦星點，方向鍵切換，Enter 套用主題篩選。", tap: "輕點星點預覽", nearby: "重疊的星點", zoomIn: "放大", zoomOut: "縮小", reset: "還原", list: "清單", summary: (n) => `星圖包含 ${n} 個品味訊號。` },
  "zh-CN": { title: "品味星图", intro: "语言与主题聚成的星群", chart: "互动品味星图", empty: "星图正等待第一批信号", emptyHint: "收藏或同步几个项目后，语言与主题会在这里聚成星群。", languages: "语言", topics: "主题", curators: "策展人", picked: "收录项目", count: "信号数", share: "占比", heat: "近 30 日热度", related: "近期代表项目", open: "在 Explore 查看主题", help: "使用 Tab 聚焦星点，方向键切换，Enter 应用主题筛选。", tap: "轻点星点预览", nearby: "重叠的星点", zoomIn: "放大", zoomOut: "缩小", reset: "还原", list: "列表", summary: (n) => `星图包含 ${n} 个品味信号。` },
  en: { title: "Taste constellation", intro: "Your open-source interests, as stars", chart: "Interactive taste constellation", empty: "Your constellation is waiting for its first signals", emptyHint: "Save or sync a few projects to gather your languages and topics here.", languages: "Languages", topics: "Topics", curators: "Curators", picked: "Projects in your taste profile", count: "Signals", share: "Share", heat: "Activity in the last 30 days", related: "Recent representative projects", open: "View topic in Explore", help: "Tab to a star, use arrow keys to move, and press Enter to filter Explore by topic.", tap: "Tap a star to preview", nearby: "Overlapping stars", zoomIn: "Zoom in", zoomOut: "Zoom out", reset: "Reset", list: "List", summary: (n) => `The constellation contains ${n} taste signals.` },
  ja: { title: "テイスト星図", intro: "言語とトピックでつくる星群", chart: "操作できるテイスト星図", empty: "星図は最初のシグナルを待っています", emptyHint: "いくつかのプロジェクトを保存または同期すると、言語とトピックがここに集まります。", languages: "言語", topics: "トピック", curators: "キュレーター", picked: "対象プロジェクト", count: "シグナル数", share: "比率", heat: "直近30日の動き", related: "最近の代表プロジェクト", open: "Exploreでトピックを見る", help: "Tabで星に移動し、矢印キーで切替、Enterでトピックを絞り込みます。", tap: "星をタップして確認", nearby: "重なった星", zoomIn: "拡大", zoomOut: "縮小", reset: "元に戻す", list: "一覧", summary: (n) => `星図には${n}件のテイストシグナルがあります。` },
  ko: { title: "취향 별자리", intro: "언어와 주제로 모인 별자리", chart: "인터랙티브 취향 별자리", empty: "별자리가 첫 신호를 기다리고 있어요", emptyHint: "프로젝트를 저장하거나 동기화하면 언어와 주제가 여기에 모입니다.", languages: "언어", topics: "주제", curators: "큐레이터", picked: "취향 프로필의 프로젝트", count: "신호 수", share: "비중", heat: "최근 30일 활동", related: "최근 대표 프로젝트", open: "Explore에서 주제 보기", help: "Tab으로 별에 초점을 두고 화살표로 이동한 뒤 Enter로 Explore 주제를 필터링하세요.", tap: "별을 눌러 미리보기", nearby: "겹친 별", zoomIn: "확대", zoomOut: "축소", reset: "원래대로", list: "목록", summary: (n) => `별자리에 취향 신호 ${n}개가 있습니다.` },
};

export interface TasteConstellationMapProps {
  locale: SupportedLocale;
  languages: readonly DistributionEntry[];
  topics: readonly DistributionEntry[];
  tastemakers: readonly Tastemaker[];
  events: readonly StarEvent[];
  repos: Record<string, Repo>;
  totalProjects: number;
  onSelectTopic?: (topic: string) => void;
}

function kindName(node: TasteMapNode, copy: (typeof COPY)[SupportedLocale]): string {
  return node.kind === "language" ? copy.languages : node.kind === "topic" ? copy.topics : copy.curators;
}

/**
 * The chosen star's whole name on a plate of its own, drawn after every star so that none covers
 * it, and placed so that it covers none. `lift` prefers the place above the star, where a finger
 * does not hide it.
 */
function ChosenName({ node, nodes, box, size, lift }: { node: TasteMapNode; nodes: readonly TasteMapNode[]; box: ViewBox; size: number; lift: boolean }) {
  const { x: left, y: top, width: across, height: down } = box;
  const { lines, x, y, width, height, leader } = useMemo(
    () => placePlate({ ...node, name: node.label }, nodes.filter((other) => other !== node), { view: { x: left, y: top, width: across, height: down }, size, lift }),
    [node, nodes, left, top, across, down, size, lift],
  );
  return (
    <g aria-hidden="true" className="taste-map__chosen" data-testid="taste-map-chosen">
      {leader && <line x1={leader.from.x} y1={leader.from.y} x2={leader.to.x} y2={leader.to.y} />}
      <rect x={x} y={y} width={width} height={height} rx={size * 0.3} />
      <text textAnchor="middle" style={{ fontSize: size }}>
        {lines.map((line, index) => <tspan key={index} x={x + width / 2} y={y + (index * (ASCENT + DESCENT) + ASCENT) * size}>{line}</tspan>)}
      </text>
    </g>
  );
}

export function TasteConstellationMap({ locale, languages, topics, tastemakers, events, repos, totalProjects, onSelectTopic }: TasteConstellationMapProps) {
  const copy = COPY[locale] ?? COPY.en;
  const graph = useMemo(() => buildTasteConstellation({ languages, topics, tastemakers, events, repos }), [languages, topics, tastemakers, events, repos]);
  const [activeId, setActiveId] = useState<string | null>(graph.nodes[0]?.id ?? null);
  const refs = useRef(new Map<string, SVGGElement>());
  const active = graph.nodes.find((node) => node.id === activeId) ?? graph.nodes[0];
  const touchScreen = useMediaQuery("(hover: none)");
  const compact = useMediaQuery("(hover: none), (max-width: 639.98px)");
  const svgRef = useRef<SVGSVGElement>(null);
  const chartSize = useChartSize(svgRef, graph.nodes.length > 0);
  const pointer = useRef("");
  const [nearbyIds, setNearbyIds] = useState<string[]>([]);
  const [zoom, setZoom] = useState(0);
  const [asList, setAsList] = useState(false);
  const box = zoomViewBox(ZOOM_LEVELS[zoom]!, zoom > 0 ? active : undefined);
  const chosenSize = (chartSize?.fontScale ?? 1) * (compact ? 13 / (chartSize ? chartScale(chartSize, box) : 1) : 10);
  const nearby = graph.nodes.filter((node) => nearbyIds.includes(node.id));
  /** A finger (or a pen) only previews; leaving the page takes the button in the detail. */
  const byTouch = () => (pointer.current ? pointer.current !== "mouse" : touchScreen);
  const pick = (event: MouseEvent<SVGSVGElement>) => {
    if (!byTouch()) return;
    const hits = starsNear(graph.nodes, { x: event.clientX, y: event.clientY }, event.currentTarget.getBoundingClientRect(), box);
    if (!hits[0]) return;
    setActiveId(hits[0].id);
    setNearbyIds(hits.length > 1 ? hits.map((node) => node.id) : []);
  };
  const move = (currentId: string, direction: 1 | -1) => {
    const index = graph.nodes.findIndex((node) => node.id === currentId);
    const next = graph.nodes[(index + direction + graph.nodes.length) % graph.nodes.length];
    if (!next) return;
    setActiveId(next.id);
    refs.current.get(next.id)?.focus();
  };
  const choose = (node: TasteMapNode) => {
    if (node.kind === "topic") onSelectTopic?.(node.label);
  };
  const activeShare = Math.round((active?.ratio ?? 0) * 100);
  const share = active?.kind === "curator" ? Math.min(100, activeShare) : activeShare;

  return (
    <section className="taste-map" aria-labelledby="taste-map-title" data-testid="taste-constellation">
      <header className="taste-map__heading">
        <div>
          <h2 className="heading-section" id="taste-map-title">{copy.title}</h2>
          <p>{copy.intro}</p>
        </div>
        {graph.nodes.length > 0 && <span className="taste-map__total">{totalProjects} {copy.picked}</span>}
      </header>
      {graph.nodes.length === 0 ? (
        <div className="taste-map__empty" data-testid="taste-map-empty">
          <svg viewBox="0 0 120 92" aria-hidden="true"><circle cx="60" cy="46" r="34" /><circle cx="60" cy="46" r="20" /><path d="m37 58 18-20 14 11 17-22" /><circle cx="37" cy="58" r="3" /><circle cx="55" cy="38" r="4" /><circle cx="69" cy="49" r="3" /><circle cx="86" cy="27" r="5" /></svg>
          <h3>{copy.empty}</h3><p>{copy.emptyHint}</p>
        </div>
      ) : (
        <>
          <div className="taste-map__controls">
            <button type="button" aria-pressed={asList} onClick={() => { setAsList((value) => !value); setNearbyIds([]); }} data-testid="taste-map-list-toggle">{copy.list}</button>
            {!asList && <>
              <button type="button" aria-label={copy.zoomOut} disabled={zoom === 0} onClick={() => setZoom((value) => value - 1)} data-testid="taste-map-zoom-out">−</button>
              <button type="button" aria-label={copy.zoomIn} disabled={zoom === ZOOM_LEVELS.length - 1} onClick={() => setZoom((value) => value + 1)} data-testid="taste-map-zoom-in">+</button>
              <button type="button" disabled={zoom === 0} onClick={() => setZoom(0)} data-testid="taste-map-reset">{copy.reset}</button>
            </>}
          </div>
          {asList && (
            <ul className="taste-map__list" data-testid="taste-map-list">
              {graph.nodes.map((node) => (
                <li key={node.id}>
                  <button type="button" className={`taste-map__item taste-map__item--${node.kind}`} aria-pressed={active?.id === node.id} onClick={() => setActiveId(node.id)}>
                    <span>{node.label}</span><small>{kindName(node, copy)} · {node.count}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <svg ref={svgRef} className={`taste-map__svg${zoom > 0 ? " is-zoomed" : ""}${asList ? " is-behind-list" : ""}`} viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`} onPointerDown={(event: PointerEvent) => { pointer.current = event.pointerType; }} onClick={pick} onKeyDownCapture={() => { pointer.current = ""; }} role="group" aria-label={copy.chart} aria-describedby="taste-map-help taste-map-summary">
            <title>{copy.chart}</title>
            <desc id="taste-map-summary">{copy.summary(graph.total)}</desc>
            <circle className="taste-map__orbit" cx={TASTE_MAP_WIDTH / 2} cy={TASTE_MAP_HEIGHT / 2} r="82" />
            <circle className="taste-map__orbit taste-map__orbit--outer" cx={TASTE_MAP_WIDTH / 2} cy={TASTE_MAP_HEIGHT / 2} r="170" />
            {Array.from({ length: 48 }, (_, index) => {
              const angle = (index / 48) * Math.PI * 2;
              const r1 = index % 4 === 0 ? 172 : 167;
              return <line key={index} className="taste-map__tick" x1={360 + Math.cos(angle) * r1} y1={210 + Math.sin(angle) * r1 * 0.72} x2={360 + Math.cos(angle) * 174} y2={210 + Math.sin(angle) * 174 * 0.72} />;
            })}
            {graph.edges.map((edge) => {
              const from = graph.nodes.find((node) => node.id === edge.source)!;
              const to = graph.nodes.find((node) => node.id === edge.target)!;
              const emphasized = active?.id === from.id || active?.id === to.id;
              return <line key={edge.id} className={`taste-map__edge${emphasized ? " is-active" : ""}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} style={{ opacity: emphasized ? 0.82 : 0.22 + edge.strength * 0.2 }} />;
            })}
            <circle className="taste-map__origin" cx="360" cy="210" r="3" />
            {graph.nodes.map((node) => {
              const selected = active?.id === node.id;
              const connected = selected || graph.edges.some((edge) => (edge.source === active?.id || edge.target === active?.id) && (edge.source === node.id || edge.target === node.id));
              const isAction = node.kind === "topic" && Boolean(onSelectTopic);
              const nodeShare = node.kind === "curator" ? `${Math.min(100, Math.round(node.ratio * 100))}%` : `${Math.round(node.ratio * 100)}%`;
              return (
                <g key={node.id} ref={(element) => { if (element) refs.current.set(node.id, element); else refs.current.delete(node.id); }} className={`taste-map__node taste-map__node--${node.kind}${selected ? " is-active" : ""}${connected ? " is-connected" : ""}`} role="button" tabIndex={0} aria-label={`${kindName(node, copy)} ${node.label}, ${copy.count} ${node.count}, ${copy.share} ${nodeShare}`} aria-pressed={selected} onFocus={() => setActiveId(node.id)} onMouseEnter={() => setActiveId(node.id)} onClick={() => { setActiveId(node.id); if (isAction && !byTouch()) choose(node); }} onKeyDown={(event) => {
                  if (event.key === "ArrowRight" || event.key === "ArrowDown") { event.preventDefault(); move(node.id, 1); }
                  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") { event.preventDefault(); move(node.id, -1); }
                  else if ((event.key === "Enter" || event.key === " ") && isAction) { event.preventDefault(); choose(node); }
                }}>
                  {node.heat > 0 && <circle className="taste-map__heat" cx={node.x} cy={node.y} r={node.radius + 5 + node.heat * 5} />}
                  <circle className="taste-map__halo" cx={node.x} cy={node.y} r={node.radius + 4} />
                  <circle className="taste-map__point" cx={node.x} cy={node.y} r={node.radius} />
                  {!selected && <text x={node.x} y={node.y + node.radius + 15} textAnchor="middle" className="taste-map__label">{node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label}</text>}
                </g>
              );
            })}
            {active && <ChosenName node={active} nodes={graph.nodes} box={box} size={chosenSize} lift={compact} />}
          </svg>
          <p className="taste-map__help" id="taste-map-help">{copy.help}</p>
          {!asList && <p className="taste-map__tap">{copy.tap}</p>}
          {nearby.length > 0 && (
            <div className="taste-map__nearby" role="group" aria-label={copy.nearby} data-testid="taste-map-nearby">
              <span>{copy.nearby}</span>
              {nearby.map((node) => (
                <button key={node.id} type="button" aria-pressed={active?.id === node.id} onClick={() => setActiveId(node.id)}>{node.label}</button>
              ))}
            </div>
          )}
          <div className="taste-map__detail" aria-live="polite" aria-atomic="true">
            {active && <>
              <div className="taste-map__detail-main"><span>{kindName(active, copy)}</span><strong>{active.label}</strong></div>
              <div className="taste-map__stat"><span>{copy.count}</span><strong>{active.count}</strong></div>
              <div className="taste-map__stat"><span>{copy.share}</span><strong>{share}%</strong></div>
              {active.kind === "topic" && <div className="taste-map__stat"><span>{copy.heat}</span><strong>{Math.round(active.heat * 100)}%</strong></div>}
              {active.related.length > 0 && <div className="taste-map__related"><span>{copy.related}</span><strong>{active.related.join(" · ")}</strong></div>}
              {active.kind === "topic" && onSelectTopic && <button type="button" className="taste-map__action" onClick={() => choose(active)}>{copy.open} →</button>}
            </>}
          </div>
        </>
      )}
    </section>
  );
}
