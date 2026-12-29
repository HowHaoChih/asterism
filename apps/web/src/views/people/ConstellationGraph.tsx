import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { CornersOut, DownloadSimple, Minus, Plus } from "@phosphor-icons/react";
import type { Decision, Repo, StarEvent, SupportedLocale, Tastemaker } from "@asterism/core";
import { t } from "../../i18n";
import { downloadTextFile } from "../../lib/download";
import { CONSTELLATION_COPY } from "./constellationCopy";
import {
  BACKDROP,
  buildConstellationPosterSvg,
  initialOf,
  ME_RADIUS,
  ORBITS,
  POSTER_FILENAME,
  starName,
} from "./constellationExport";
import {
  edgeCurve,
  focusViewBox,
  type EdgeCurve,
  type Point,
  type ViewBox,
} from "./constellationGeometry";
import {
  buildConstellationGraph,
  CONSTELLATION_HEIGHT,
  CONSTELLATION_WIDTH,
  ME_NODE_ID,
  OUTER_ORBIT,
  type ConstellationEdge,
  type ConstellationNode,
} from "./constellationLayout";
import { claimIntro, playIntro, useViewBox } from "./constellationMotion";
import { chartScale, holds, placeNames, sharedView, useChartSize } from "./chartNames";
import { ClosestStars, EdgeCard, PersonCard } from "./ConstellationPanel";
import { useMediaQuery } from "./useMediaQuery";

/** Above this many people, only the closest ones keep a permanent name label. */
const LABEL_LIMIT = 12;
const CLOSEST_LIMIT = 3;
/** Font size of a name in chart units, and on a touch screen its least size in CSS pixels. */
const NAME_SIZE = 13;
const MIN_NAME_PX = 12;
/** Width of the invisible line that takes the pointer, in screen pixels. */
const HIT_WIDTH = 12;
/** Arrow keys walk the people in their ranking order, and around its ends. */
const STAR_STEPS: Partial<Record<string, 1 | -1>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};
/** What is left of a star or line that the legend filters leave out. */
const FILTERED_OPACITY = 0.12;

const FULL_VIEW = { x: 0, y: 0, width: CONSTELLATION_WIDTH, height: CONSTELLATION_HEIGHT };

type Filter = ConstellationEdge["kind"] | "luminary";

/** The scales `+` and `-` step through; 1 shows the full chart. */
const ZOOM_STEPS = [0.85, 1, 1.2, 1.4, 1.6, 1.8];
/** Tolerates the rounding of a view that focuses on one star. */
const ZOOM_EPSILON = 0.005;

/** Names of the zoom controls. Each contains the visible text, so voice control finds it. */
const ZOOM_COPY: Record<SupportedLocale, { zoomIn: string; zoomOut: string; reset: string }> = {
  "zh-TW": { zoomIn: "放大", zoomOut: "縮小", reset: "重設縮放" },
  "zh-CN": { zoomIn: "放大", zoomOut: "缩小", reset: "重置缩放" },
  en: { zoomIn: "Zoom in", zoomOut: "Zoom out", reset: "Reset zoom" },
  ja: { zoomIn: "拡大", zoomOut: "縮小", reset: "ズームをリセット" },
  ko: { zoomIn: "확대", zoomOut: "축소", reset: "확대/축소 초기화" },
};

interface Camera {
  center: Point;
  scale: number;
}

/** The window of a manual zoom. Zoomed in, it never leaves the chart; zoomed out, it centres it. */
function cameraViewBox({ center, scale }: Camera): ViewBox {
  const place = (at: number, size: number, full: number) =>
    size >= full ? (full - size) / 2 : Math.min(full - size, Math.max(0, at - size / 2));
  const width = CONSTELLATION_WIDTH / scale;
  const height = CONSTELLATION_HEIGHT / scale;
  return {
    x: place(center.x, width, CONSTELLATION_WIDTH),
    y: place(center.y, height, CONSTELLATION_HEIGHT),
    width,
    height,
  };
}

const isTextField = (target: EventTarget) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches("input, textarea, select"));

const touches = (edge: ConstellationEdge, login: string | null) =>
  login !== null && (edge.source === login || edge.target === login);

/** The initial is always there; the photo covers it once loaded and is dropped on failure. */
function StarAvatar({ node, clipId }: { node: ConstellationNode; clipId: string }) {
  const [failed, setFailed] = useState(false);
  const { x, y, radius } = node;
  return (
    <>
      <circle cx={x} cy={y} r={radius} fill="var(--surface-elevated)" />
      <circle cx={x} cy={y} r={radius} fill="var(--surface-active)" />
      <text
        x={x}
        y={y}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={radius * 0.85}
        fontWeight={500}
        fill="var(--ink-secondary)"
      >
        {initialOf(node.login)}
      </text>
      {!failed && (
        <>
          <clipPath id={clipId}>
            <circle cx={x} cy={y} r={radius} />
          </clipPath>
          <image
            href={node.avatarUrl}
            x={x - radius}
            y={y - radius}
            width={radius * 2}
            height={radius * 2}
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#${clipId})`}
            onError={() => setFailed(true)}
          />
        </>
      )}
    </>
  );
}

export interface ConstellationGraphProps {
  locale: SupportedLocale;
  /** The user's GitHub login. */
  me?: string;
  tastemakers: Tastemaker[];
  events: StarEvent[];
  decisions: Record<string, Decision>;
  repos: Record<string, Repo>;
  /** Opens a repository inside the app. Without it, repositories link to GitHub. */
  onOpenRepo?: (repo: string) => void;
  className?: string;
}

function ConstellationGraphInner({
  locale,
  me,
  tastemakers,
  events,
  decisions,
  repos,
  onOpenRepo,
  className = "",
}: ConstellationGraphProps) {
  const copy = CONSTELLATION_COPY[locale] ?? CONSTELLATION_COPY.en;
  const uid = useId().replace(/[^\w-]/g, "");
  const svgRef = useRef<SVGSVGElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const graph = useMemo(
    () => buildConstellationGraph({ me, tastemakers, events, decisions, repos }),
    [me, tastemakers, events, decisions, repos],
  );
  const people = useMemo(
    () => new Map(tastemakers.map((person) => [person.login.trim(), person])),
    [tastemakers],
  );
  const neighbours = useMemo(() => {
    const map = new Map<string, Set<string>>(graph.nodes.map((n) => [n.login, new Set()]));
    for (const edge of graph.edges) {
      if (edge.kind !== "consensus") continue;
      map.get(edge.source)?.add(edge.target);
      map.get(edge.target)?.add(edge.source);
    }
    return map;
  }, [graph]);
  /** What each person shares with the user: the repositories behind their line to the centre. */
  const overlaps = useMemo(
    () =>
      new Map(
        graph.edges
          .filter((edge) => edge.kind === "affinity")
          .map((edge) => [edge.target, edge.sharedRepos.length]),
      ),
    [graph],
  );
  const curves = useMemo(() => {
    const stars = new Map<string, { x: number; y: number; radius: number }>(
      graph.nodes.map((n) => [n.login, n]),
    );
    stars.set(ME_NODE_ID, { ...graph.center, radius: ME_RADIUS });
    return new Map<string, EdgeCurve>(
      graph.edges.map((edge) => [
        edge.id,
        edgeCurve(stars.get(edge.source)!, stars.get(edge.target)!, graph.center),
      ]),
    );
  }, [graph]);

  const [hovered, setHovered] = useState<string | null>(null);
  // Hovering the panel's own list lights the chart without replacing the list.
  const [listHovered, setListHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  // The card outlives the hover so that the pointer can travel to its links.
  const [inspected, setInspected] = useState<string | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);
  const [openEdge, setOpenEdge] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState<string | null>(null);
  /** Set by the zoom controls. It wins over the frame around `zoomed`. */
  const [camera, setCamera] = useState<Camera | null>(null);
  const [filters, setFilters] = useState<ReadonlySet<Filter>>(new Set());

  // A person can disappear from the data while pinned; stale logins simply stop matching.
  const known = (login: string | null) => (login !== null && neighbours.has(login) ? login : null);
  const findEdge = (id: string | null) => (id ? graph.edges.find((e) => e.id === id) : undefined);
  const selected = findEdge(openEdge);
  const pinnedLogin = known(pinned);
  const zoomedLogin = known(zoomed);
  const active = selected ? null : (pinnedLogin ?? known(hovered) ?? known(listHovered));
  const cardLogin = pinnedLogin ?? known(hovered) ?? known(inspected);
  const card = graph.nodes.find((n) => n.login === cardLogin);
  /** The line that is lit on its own: the opened one, or the one under a free pointer. */
  const spotlit = selected ?? (active === null ? findEdge(hoveredEdge) : undefined);

  const view = useMemo(() => {
    if (camera) return cameraViewBox(camera);
    if (zoomedLogin === null) return FULL_VIEW;
    // Only the lines drawn at rest: in a dense chart everybody is everybody's neighbour.
    const circle = new Set([zoomedLogin]);
    for (const edge of graph.edges) {
      if (edge.kind !== "consensus" || !edge.backbone || !touches(edge, zoomedLogin)) continue;
      circle.add(edge.source).add(edge.target);
    }
    return focusViewBox(graph.nodes.filter((n) => circle.has(n.login)), FULL_VIEW);
  }, [graph, zoomedLogin, camera]);
  const origin = useViewBox(svgRef, FULL_VIEW, view);
  const scale = CONSTELLATION_WIDTH / view.width;
  const nextIn = ZOOM_STEPS.find((step) => step > scale + ZOOM_EPSILON);
  const nextOut = ZOOM_STEPS.filter((step) => step < scale - ZOOM_EPSILON).at(-1);
  const atRest = camera === null && zoomedLogin === null;

  const drawn = graph.nodes.length >= 2;
  const touchScreen = useMediaQuery("(hover: none)");
  const chartSize = useChartSize(svgRef, drawn && touchScreen);
  useLayoutEffect(() => {
    if (drawn && svgRef.current && claimIntro()) playIntro(svgRef.current);
  }, [drawn]);

  const release = () => {
    setPinned(null);
    setHovered(null);
    setInspected(null);
    setHoveredEdge(null);
    setOpenEdge(null);
    setZoomed(null);
    setCamera(null);
  };
  // While zoomed in, Escape works wherever the focus is; an open dialog handles its own first.
  useEffect(() => {
    if (zoomedLogin === null) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) release();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomedLogin]);

  // Opening a pair from the panel replaces the focused button, so the focus moves along:
  // to the way back, and from there to the entry the user came from.
  const focusNext = useRef<"back" | { peer: string } | null>(null);
  useEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (next === "back") backRef.current?.focus();
    else if (next) {
      const entries = panelRef.current?.querySelectorAll<HTMLElement>("[data-peer]") ?? [];
      [...entries].find((entry) => entry.dataset.peer === next.peer)?.focus();
    }
  }, [openEdge]);

  const inspect = (login: string) => {
    setHovered(login);
    if (!pinnedLogin) setInspected(login);
  };
  const pin = (login: string) => {
    setOpenEdge(null);
    setPinned(login);
    setInspected(login);
  };
  const togglePin = (login: string) => {
    if (!selected && pinnedLogin === login) setPinned(null);
    else pin(login);
  };
  const zoomTo = (login: string) => {
    pin(login);
    setZoomed(login);
    setCamera(null);
  };
  const zoomBy = (next: number | undefined) => {
    if (next === undefined) return;
    if (next === 1) {
      resetZoom();
      return;
    }
    // Towards the star in question, or else wherever the chart is looking now.
    const star = graph.nodes.find((n) => n.login === active);
    const center = star ?? { x: view.x + view.width / 2, y: view.y + view.height / 2 };
    setCamera({ center: { x: center.x, y: center.y }, scale: next });
  };
  const resetZoom = () => {
    setZoomed(null);
    setCamera(null);
  };
  const toggleFilter = (filter: Filter) => {
    const next = new Set(filters);
    if (!next.delete(filter)) next.add(filter);
    setFilters(next);
  };
  const focusStar = (login: string) => {
    const stars = svgRef.current?.querySelectorAll<SVGGElement>("[data-login]") ?? [];
    [...stars].find((star) => star.dataset.login === login)?.focus();
  };
  const onNodeFocus = (node: ConstellationNode) => {
    inspect(node.login);
    // Zoomed in, the keyboard can reach stars outside of the frame: the frame follows.
    const inFrame =
      node.x >= view.x &&
      node.x <= view.x + view.width &&
      node.y >= view.y &&
      node.y <= view.y + view.height;
    if (inFrame) return;
    if (camera) setCamera({ ...camera, center: { x: node.x, y: node.y } });
    else if (zoomedLogin !== null) setZoomed(node.login);
  };
  const onNodeKeyDown = (event: KeyboardEvent, index: number) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const step = STAR_STEPS[event.key];
    if (!step && event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    // Keep the app's global triage shortcuts out of it.
    event.stopPropagation();
    const count = graph.nodes.length;
    if (step) focusStar(graph.nodes[(index + step + count) % count].login);
    else if (!event.repeat) togglePin(graph.nodes[index].login);
  };
  const showAll = () => {
    // The button goes away with the zoom; the focus returns to the star it was about.
    if (zoomedLogin !== null) focusStar(zoomedLogin);
    resetZoom();
  };
  const onRootKeyDown = (event: KeyboardEvent) => {
    // Ctrl and Cmd with these keys belong to the browser's own zoom.
    if (!event.metaKey && !event.ctrlKey && !event.altKey && !isTextField(event.target)) {
      const zoom = {
        "+": () => zoomBy(nextIn),
        "=": () => zoomBy(nextIn),
        "-": () => zoomBy(nextOut),
        "0": resetZoom,
      }[event.key];
      if (zoom) {
        event.preventDefault();
        event.stopPropagation();
        zoom();
        return;
      }
    }
    if (event.key !== "Escape" || (!cardLogin && !selected && atRest)) return;
    event.stopPropagation();
    release();
  };
  const onPlateLeave = (event: MouseEvent) => {
    // Back to the resting panel, unless the pointer left the window or the keyboard is in use.
    if (!(event.relatedTarget instanceof Node)) return;
    if (panelRef.current?.contains(document.activeElement)) return;
    setInspected(null);
  };

  const exportPoster = () => {
    const light = document.documentElement.getAttribute("data-theme") === "light";
    downloadTextFile({
      filename: POSTER_FILENAME,
      content: buildConstellationPosterSvg({
        graph,
        theme: light ? "light" : "dark",
        labels: { ...copy, shown: copy.shown(graph.nodes.length, graph.totalPeople) },
      }),
      mimeType: "image/svg+xml;charset=utf-8",
    });
  };

  const zoomCopy = ZOOM_COPY[locale] ?? ZOOM_COPY.en;
  const percent = `${Math.round(scale * 100)}%`;
  const exportLabel = `${t(locale, "library.export.menu")} SVG`;
  // Spent controls stay focusable: a disabled button would swallow the next `0` or `-`.
  const toolClass =
    "btn-ghost h-7 min-w-7 justify-center text-[12px] aria-disabled:cursor-default aria-disabled:opacity-50";
  const toolbar = (
    // Raised: zoomed in, the clipped part of a star still counts as lying over its surroundings.
    <div className="relative z-[1] flex items-center gap-0.5" data-testid="constellation-toolbar">
      <button
        type="button"
        className={toolClass}
        style={{ padding: "0 6px" }}
        aria-label={zoomCopy.zoomOut}
        aria-keyshortcuts="-"
        aria-disabled={nextOut === undefined}
        title={`${zoomCopy.zoomOut} (-)`}
        onClick={() => zoomBy(nextOut)}
        data-testid="constellation-zoom-out"
      >
        <Minus size={13} />
      </button>
      <button
        type="button"
        className={`${toolClass} tabular`}
        style={{ padding: "0 4px", minWidth: 44 }}
        aria-label={`${percent}, ${zoomCopy.reset}`}
        aria-keyshortcuts="0"
        aria-disabled={atRest}
        title={`${zoomCopy.reset} (0)`}
        onClick={resetZoom}
        data-testid="constellation-zoom-reset"
      >
        {percent}
      </button>
      <button
        type="button"
        className={toolClass}
        style={{ padding: "0 6px" }}
        aria-label={zoomCopy.zoomIn}
        aria-keyshortcuts="Plus"
        aria-disabled={nextIn === undefined}
        title={`${zoomCopy.zoomIn} (+)`}
        onClick={() => zoomBy(nextIn)}
        data-testid="constellation-zoom-in"
      >
        <Plus size={13} />
      </button>
      <span aria-hidden="true" className="mx-1 h-4 w-px bg-[var(--divider)]" />
      <button
        type="button"
        className={toolClass}
        style={{ padding: "0 8px" }}
        aria-label={exportLabel}
        title={exportLabel}
        onClick={exportPoster}
        data-testid="constellation-export"
      >
        <DownloadSimple size={13} />
        SVG
      </button>
    </div>
  );

  const header = (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h2 className="heading-section m-0">{copy.title}</h2>
        <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
          {copy.subtitle}
        </p>
      </div>
      {drawn && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="tabular text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.shown(graph.nodes.length, graph.totalPeople)}
          </span>
          {toolbar}
        </div>
      )}
    </div>
  );

  if (!drawn) {
    return (
      <section className={`cg-root ${className}`} aria-label={copy.title}>
        {header}
        <div className="cg-blank px-6 py-14 text-center" data-testid="constellation-empty">
          <svg width="120" height="88" viewBox="0 0 120 88" aria-hidden="true">
            <g fill="none" stroke="var(--border-strong)" strokeDasharray="2 4">
              <circle cx="60" cy="46" r="38" />
              <path d="M60 18 34 62H86Z" />
            </g>
            <circle cx="60" cy="18" r="4" fill="var(--starlight)" />
            <circle cx="34" cy="62" r="3" fill="var(--ink-faint)" />
            <circle cx="86" cy="62" r="3" fill="var(--ink-faint)" />
          </svg>
          <p className="mt-4 mb-0 text-[14.5px] font-medium" style={{ color: "var(--ink)" }}>
            {copy.emptyTitle}
          </p>
          <p className="mt-1.5 mb-0 max-w-[44ch] text-[13px]" style={{ color: "var(--ink-muted)" }}>
            {copy.emptyBody}
          </p>
        </div>
      </section>
    );
  }

  const { center, nodes, edges } = graph;

  // Line kinds add up; "top contributors" narrows whatever is left.
  const byKind = filters.has("consensus") || filters.has("affinity");
  const luminaries = new Set(nodes.filter((n) => n.luminary).map((n) => n.login));
  const starPasses = (login: string) =>
    login === ME_NODE_ID || !filters.has("luminary") || luminaries.has(login);
  const edgePasses = (edge: ConstellationEdge) =>
    (!byKind || filters.has(edge.kind)) && starPasses(edge.source) && starPasses(edge.target);
  const passing = new Set(
    byKind
      ? edges.filter(edgePasses).flatMap((edge) => [edge.source, edge.target])
      : nodes.map((n) => n.login).filter(starPasses),
  );

  const isLit = (login: string) =>
    spotlit
      ? touches(spotlit, login)
      : active === null || login === active || Boolean(neighbours.get(active)?.has(login));
  const starOpacity = (login: string) => {
    if (login === active || (spotlit && touches(spotlit, login))) return 1;
    if (!passing.has(login)) return FILTERED_OPACITY;
    return isLit(login) ? 1 : 0.25;
  };
  /** Role of a star while something is lit; absent at rest. */
  const resonanceOf = (login: string) => {
    if (active === null && !spotlit) return undefined;
    if (login === active) return "core";
    return isLit(login) ? "linked" : "dim";
  };
  const resonates = (edge: ConstellationEdge) => edge === spotlit || touches(edge, active);
  const edgeOpacity = (edge: ConstellationEdge) => {
    if (edge === spotlit || edge.id === hoveredEdge) return 1;
    const resting = edge.backbone ? edge.opacity : 0;
    const opacity = touches(edge, active)
      ? Math.min(1, edge.opacity + 0.35)
      : active === null && !spotlit
        ? resting
        : resting * 0.25;
    return edgePasses(edge) ? opacity : opacity * FILTERED_OPACITY;
  };
  // Only lines the user can see take the pointer.
  const isClickable = (edge: ConstellationEdge) =>
    edge === selected ||
    edge.id === hoveredEdge ||
    (edgePasses(edge) &&
      (selected || pinnedLogin === null ? edge.backbone : touches(edge, pinnedLogin)));
  const counted = findEdge(hoveredEdge) ?? selected;
  const countAt = counted && curves.get(counted.id)!.mid;

  const resting = active === null && !spotlit;
  // Next to a locked star, the one under the pointer or the focus is named as well.
  const named = nodes.filter(
    (node, i) => node.login === hovered || (resting ? i < LABEL_LIMIT : isLit(node.login)),
  );
  /** A small chart cannot hold every name at a readable size: the closest people keep theirs. */
  const names = (() => {
    if (!touchScreen || !chartSize) return null;
    const { fontScale } = chartSize;
    const least = NAME_SIZE * fontScale;
    // Of the full chart. The preference may enlarge the names, never go below the least size.
    const readable = (MIN_NAME_PX * Math.max(1, fontScale)) / chartScale(chartSize, FULL_VIEW);
    // During a glide, only what fits its first and its last frame, and so all between.
    const widest = Math.max(view.width, origin?.width ?? 0);
    const shared = origin ? sharedView(origin, view) : view;
    const star = nodes.find((node) => node.login === active);
    return {
      // The span follows every frame of the glide without a render.
      fontSize: `max(${least}px, calc(${readable}px * var(--cg-span, 1)))`,
      places: placeNames(
        named.map((node) => ({ ...node, id: node.login, name: starName(node.login) })),
        [...nodes, { ...center, radius: ME_RADIUS }],
        {
          view: star && !holds(shared, star) ? view : shared,
          size: Math.max(least, (readable * widest) / FULL_VIEW.width),
          always: active,
        },
      ),
    };
  })();
  const orbitOf = (p: { x: number; y: number }) => Math.hypot(p.x - center.x, p.y - center.y);

  const filterButton = (filter: Filter, label: string, swatch: string) => (
    <button
      type="button"
      className="cg-filter"
      aria-pressed={filters.has(filter)}
      data-filter={filter}
      onClick={() => toggleFilter(filter)}
    >
      <span aria-hidden="true" className={swatch} />
      {label}
    </button>
  );

  return (
    <section className={`cg-root ${className}`} aria-label={copy.title} onKeyDown={onRootKeyDown}>
      {header}
      <div className="cg-plate" onMouseLeave={onPlateLeave}>
        <div className="cg-sky">
          <svg
            ref={svgRef}
            // Zooming moves this attribute directly; React only ever writes the full view.
            viewBox={`0 0 ${CONSTELLATION_WIDTH} ${CONSTELLATION_HEIGHT}`}
            className="cg-map"
            role="group"
            aria-label={copy.chartAria}
            onClick={() => {
              setPinned(null);
              setOpenEdge(null);
            }}
          >
            <g aria-hidden="true" pointerEvents="none">
              {BACKDROP.map((s, i) => (
                <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="var(--ink)" opacity={s.opacity} />
              ))}
              <g fill="none" stroke="var(--border-strong)">
                {ORBITS.map((r) => (
                  <circle key={r} cx={center.x} cy={center.y} r={r} strokeWidth={0.75} strokeDasharray="1.5 5" />
                ))}
                {/* The reading of the instrument: the orbit of the star in question. All of them stay
                    mounted, so that each fades out as smoothly as it came. */}
                {nodes.map((node) => (
                  <circle
                    key={node.login}
                    className="cg-fade"
                    data-orbit={node.login}
                    cx={center.x}
                    cy={center.y}
                    r={orbitOf(node)}
                    stroke="var(--starlight)"
                    strokeWidth={0.75}
                    opacity={node.login === active ? 0.6 : 0}
                  />
                ))}
                {/* Graduated rim of a star chart: one tick every five degrees. */}
                <circle
                  cx={center.x}
                  cy={center.y}
                  r={OUTER_ORBIT + 32}
                  strokeWidth={5}
                  pathLength={720}
                  strokeDasharray="0.35 9.65"
                />
              </g>
              <g fill="none" strokeLinecap="round">
                {edges.map((edge) => {
                  const { d, start, end } = curves.get(edge.id)!;
                  const outward = orbitOf(start) <= orbitOf(end);
                  return (
                    <path
                      key={edge.id}
                      className="cg-fade"
                      d={d}
                      pathLength={1}
                      data-draw={
                        edge.backbone
                          ? Math.min(1, orbitOf(outward ? start : end) / OUTER_ORBIT).toFixed(2)
                          : undefined
                      }
                      data-draw-reverse={outward ? undefined : ""}
                      stroke={edge.kind === "affinity" ? "var(--starlight)" : "var(--ink-secondary)"}
                      data-resonant={resonates(edge) ? "" : undefined}
                      strokeWidth={resonates(edge) ? edge.width + 0.75 : edge.width}
                      opacity={edgeOpacity(edge)}
                    />
                  );
                })}
              </g>
            </g>

            {/* Below the stars, so a line never takes a click meant for a person. */}
            <g aria-hidden="true" fill="none" stroke="transparent">
              {edges.filter(isClickable).map((edge) => (
                <path
                  key={edge.id}
                  className="cg-hit"
                  data-edge={edge.id}
                  d={curves.get(edge.id)!.d}
                  strokeWidth={HIT_WIDTH}
                  vectorEffect="non-scaling-stroke"
                  onMouseEnter={() => setHoveredEdge(edge.id)}
                  onMouseLeave={() => setHoveredEdge(null)}
                  onClick={(event) => {
                    event.stopPropagation();
                    setOpenEdge(edge.id);
                  }}
                />
              ))}
            </g>

            <g aria-hidden="true" pointerEvents="none">
              <circle cx={center.x} cy={center.y} r={34} fill="var(--starlight-soft)" />
              <circle cx={center.x} cy={center.y} r={ME_RADIUS} fill="var(--accent)" />
              <text
                x={center.x}
                y={center.y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={copy.you.length > 2 ? 11 : 13}
                fontWeight={600}
                fill="var(--accent-ink)"
              >
                {copy.you}
              </text>
            </g>

            {nodes.map((node, i) => {
              const isActive = node.login === active;
              return (
                <g
                  key={node.login}
                  className="cg-node cg-fade"
                  data-login={node.login}
                  data-resonance={resonanceOf(node.login)}
                  role="button"
                  tabIndex={0}
                  aria-pressed={node.login === pinnedLogin}
                  aria-label={copy.nodeAria(
                    node.login,
                    overlaps.get(node.login) ?? 0,
                    node.keptCount,
                    node.consensusCount,
                    node.totalStars,
                  )}
                  opacity={starOpacity(node.login)}
                  onMouseEnter={() => inspect(node.login)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => onNodeFocus(node)}
                  onBlur={() => setHovered(null)}
                  onClick={(event) => {
                    event.stopPropagation();
                    togglePin(node.login);
                  }}
                  onDoubleClick={() => zoomTo(node.login)}
                  onKeyDown={(event) => onNodeKeyDown(event, i)}
                >
                  <circle cx={node.x} cy={node.y} r={node.radius + 6} fill="transparent" />
                  <circle
                    className="cg-fade"
                    cx={node.x}
                    cy={node.y}
                    r={node.radius + 10}
                    fill="var(--starlight)"
                    opacity={isActive ? 0.18 : 0}
                    pointerEvents="none"
                  />
                  <StarAvatar key={node.avatarUrl} node={node} clipId={`cg-${uid}-${i}`} />
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={node.radius}
                    fill="none"
                    stroke={isActive ? "var(--ink)" : "var(--border-strong)"}
                    strokeWidth={isActive ? 1.5 : 1}
                  />
                  {node.luminary && (
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={node.radius + 3}
                      fill="none"
                      stroke="var(--starlight)"
                      strokeWidth={1.25}
                    />
                  )}
                  <circle
                    className="cg-focus"
                    cx={node.x}
                    cy={node.y}
                    r={node.radius + 6}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={2.5}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            })}

            {/* Names go last so that no avatar covers them. */}
            <g aria-hidden="true" pointerEvents="none" textAnchor="middle">
              {named.map((node) => {
                const place = names
                  ? names.places.get(node.login)
                  : { x: node.x, y: node.y + node.radius + 14, dx: 0, dy: 0 };
                if (!place) return null;
                const isActive = node.login === active;
                return (
                  <text
                    key={node.login}
                    className="cg-label cg-fade"
                    x={place.x}
                    y={place.y}
                    dx={place.dx ? `${place.dx}em` : undefined}
                    dy={place.dy ? `${place.dy}em` : undefined}
                    style={names ? { fontSize: names.fontSize } : undefined}
                    fontWeight={isActive ? 600 : 500}
                    fill={isActive ? "var(--ink)" : "var(--ink-secondary)"}
                    opacity={node.login === hovered ? 1 : starOpacity(node.login)}
                  >
                    {starName(node.login)}
                  </text>
                );
              })}
              {counted && countAt && (
                <g data-testid="constellation-count">
                  <circle
                    cx={countAt.x}
                    cy={countAt.y}
                    r={counted.sharedRepos.length > 99 ? 14 : 10}
                    fill="var(--surface-elevated)"
                    stroke="var(--border-strong)"
                  />
                  <text
                    x={countAt.x}
                    y={countAt.y}
                    dominantBaseline="central"
                    fontSize={11}
                    fontWeight={600}
                    fill="var(--ink)"
                  >
                    {counted.sharedRepos.length}
                  </text>
                </g>
              )}
            </g>
          </svg>
          {zoomedLogin !== null && (
            <button
              type="button"
              className="btn-secondary cg-reset"
              onClick={showAll}
              data-testid="constellation-show-all"
            >
              <CornersOut size={13} />
              {copy.showAll}
              <span className="kbd-key" aria-hidden="true">
                Esc
              </span>
            </button>
          )}
        </div>

        {/* The profile link fills its 24px row as a target: zoomed in, a clipped star can
            end right next to it. */}
        <div
          ref={panelRef}
          className="cg-panel relative [&_a.font-mono-code]:h-6 [&_a.font-mono-code]:leading-6"
          data-testid="constellation-card"
        >
          <div className="cg-card">
            {selected ? (
              <EdgeCard
                copy={copy}
                edge={selected}
                backRef={backRef}
                onOpenRepo={onOpenRepo}
                onBack={() => {
                  if (pinnedLogin) focusNext.current = { peer: selected.id };
                  setOpenEdge(null);
                }}
              />
            ) : card ? (
              <PersonCard
                key={card.login}
                copy={copy}
                node={card}
                overlap={overlaps.get(card.login) ?? 0}
                avatarUrl={people.get(card.login)?.avatarUrl}
                edges={edges.filter((edge) => touches(edge, card.login))}
                pinned={pinnedLogin === card.login}
                onFocus={() => zoomTo(card.login)}
                // Pinned, so the card is still there when the drawer closes.
                onOpenRepo={
                  onOpenRepo &&
                  ((repo) => {
                    pin(card.login);
                    onOpenRepo(repo);
                  })
                }
                onOpenEdge={(id) => {
                  focusNext.current = "back";
                  pin(card.login);
                  setOpenEdge(id);
                }}
              />
            ) : (
              <ClosestStars
                copy={copy}
                nodes={nodes.slice(0, CLOSEST_LIMIT)}
                overlaps={overlaps}
                people={people}
                onHover={setListHovered}
                onPick={(login) => {
                  setListHovered(null);
                  pin(login);
                }}
                onOpenRepo={onOpenRepo}
              />
            )}
          </div>
        </div>

        <div className="cg-legend">
          <div role="group" aria-label={copy.filterAria} className="cg-filters">
            {filterButton("consensus", copy.legendConsensus, "cg-swatch-line bg-[var(--ink-secondary)]")}
            {filterButton("affinity", copy.legendAffinity, "cg-swatch-line bg-[var(--starlight)]")}
            {filterButton("luminary", copy.legendRing, "cg-swatch-ring")}
          </div>
          <p className="m-0">
            {copy.legendDistance} · {copy.legendSize}
          </p>
          <p className="m-0">{copy.hint}</p>
        </div>
      </div>
    </section>
  );
}

/** Star chart of the people the user follows, with the user at its centre. */
export const ConstellationGraph = memo(ConstellationGraphInner);
