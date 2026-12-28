# Asterism Design System — Framed Celestial Workspace

> **Design read:** a calm reading and triage tool for technical open-source curators. A parchment-stone frame by day and deep space by night, one raised porcelain or obsidian canvas, one ink (or moonlight) action colour, and one amber "starlight" that appears only where there is signal.

**Canonical file:** `apps/web/src/styles/app.css`, imported once from `apps/web/src/main.tsx`. Components consume these custom properties and classes; no ad-hoc hex colours.

---

## 1. Principles

1. **The workspace is an object.** The rail belongs to the frame, the canvas is raised from it, and sheets sit on the canvas. Separate layers with surface steps, hairlines and small shadows, not boxes inside boxes.
2. **Actions are ink.** Primary buttons, active tabs, focus rings and links use `--accent`, which is near-black in light mode and moonlight in dark mode. There is no blue or violet brand colour.
3. **Starlight means signal.** Amber marks consensus, star growth, NEW and "why it is trending". It never fills a button or decorates a heading. If everything on a screen is amber, nothing is.
4. **Status is separate.** `--status-*` reports live state (connected, stale, failed). It is never used for tags or tabs.
5. **Type and numbers carry the page.** Geist, tight headings, tabular figures.
6. **Nothing moves unless the user moves it.** Switching views or tabs shifts no title, tab or column (section 5.1).

---

## 2. Color Tokens (`apps/web/src/styles/app.css`)

### Surfaces and hairlines

| Token | Dark | Light | Role |
| --- | --- | --- | --- |
| `--frame-bg` (alias `--rail`) | `#08090c` | `#efece6` | App frame and navigation rail |
| `--surface-canvas` (alias `--bg`) | `#111319` | `#fcfbf9` | Raised main canvas; open ledgers sit directly on it |
| `--bg-subtle` | `#14161d` | `#f5f3ee` | Quiet strip on the canvas |
| `--surface` | `#161b24` | `#ffffff` | Cards, drawer, table panels |
| `--surface-hover` | `#1b202a` | `#f6f5f1` | Opaque hover for elements on `--surface` |
| `--surface-elevated` | `#1f242f` | `#ffffff` | Dialogs, toasts and popovers |
| `--surface-subtle` | `#181d26` | `#f4f2ed` | Segmented tracks, tag chips, quiet panels |
| `--segment-active-bg` | `#323846` | `#ffffff` | Active segment on a `--surface-active` track |
| `--nav-active-bg` | `--surface-elevated` | `--surface` | Current view in the rail |
| `--well-bg` | white at 4% | white at 62% | Search well in the rail |
| `--ambient-near` / `--ambient-far` | blue at 3.5% / amber at 2.5% | gold at 3.5% / slate at 2.5% | `.celestial-ambient`; keep between 2.5% and 3.5% |
| `--chart-line` | `rgba(255, 255, 255, 0.055)` | `rgba(56, 48, 34, 0.085)` | Static star-chart arcs in the wide canvas margins |
| `--surface-active` | `rgba(255,255,255,0.055)` | `rgba(24,24,27,0.045)` | Selected row, neutral chips |
| `--wash-hover` | `rgba(255,255,255,0.032)` | `rgba(24,24,27,0.03)` | Row hover; works on any surface |
| `--field-bg` | `#0d0f14` | `#ffffff` | Text inputs and selects |
| `--control-bg` / `--control-hover` | white at 5% / 9% | `#ffffff` / `#f6f5f1` | Secondary button |
| `--chrome` / `--chrome-solid` | `rgba(17,19,25,0.88)` / canvas | `rgba(252,251,249,0.88)` / canvas | Sticky header, and its reduced-transparency fallback |
| `--divider` (alias `--border-subtle`) | `rgba(255,255,255,0.055)` | `rgba(24,24,27,0.065)` | Row-to-row rules; never text |
| `--border` | `rgba(255,255,255,0.075)` | `rgba(24,24,27,0.085)` | Structural dividers |
| `--border-strong` | `rgba(255,255,255,0.14)` | `rgba(24,24,27,0.16)` | Inputs, buttons, keycaps |
| `--highlight-top` | 1px inset white at 5.5% | 1px inset white at 90% | Lit top edge on raised elements |

### Ink hierarchy

| Token | Dark | Light | Role |
| --- | --- | --- | --- |
| `--ink` | `#f2f1ec` | `#161614` | Primary copy, repo names, headings |
| `--ink-secondary` | `#b8b5ac` | `#47453f` | Supporting body, secondary controls |
| `--ink-muted` | `#a5a299` | `#5e5b53` | Metadata, dates, placeholders, small labels |
| `--ink-faint` | `#9c9990` | `#66635b` | De-emphasized text, disabled hints |

### Action, starlight and signal

| Token | Dark | Light | Usage |
| --- | --- | --- | --- |
| `--accent` (alias `--accent-solid`) | `#f4f3ee` | `#18181b` | Primary button, active tab, focus ring, links |
| `--accent-hover` | `#ffffff` | `#2b2b30` | Primary button hover |
| `--accent-ink` | `#111216` | `#fafaf9` | Text on `--accent`. Never hard-code white: dark mode needs dark text |
| `--accent-soft` | `rgba(244,243,238,0.1)` | `rgba(24,24,27,0.07)` | Focus halo, active filter chip |
| `--starlight` | `#f5b041` | `#b45309` | Icons, bars, dots, and text directly on `--surface-canvas` or `--surface` |
| `--starlight-ink` | `#f5b041` | `#9a4508` | Amber **text** everywhere else, including on `--starlight-soft` |
| `--starlight-soft` | `rgba(245,176,65,0.12)` | `rgba(180,83,9,0.09)` | Badge and callout fill |
| `--starlight-wash` | `rgba(245,176,65,0.035)` | `rgba(180,83,9,0.025)` | Far end of the callout gradient |
| `--starlight-line` | `rgba(245,176,65,0.3)` | `rgba(180,83,9,0.26)` | Badge and callout edge, text selection |
| `--row-glow` | `rgba(245,176,65,0.07)` | `rgba(180,83,9,0.035)` | Left-edge glow inside `.row-selected` |
| `--signal-accent` / `-soft` | `#7ba3f7` | `#3a5ba8` | Secondary data signal where amber is already in use |

### Functional status

| Token | Dark | Light | Usage |
| --- | --- | --- | --- |
| `--status-ok` / `-soft` | `#45c486` | `#166b36` | Verified connection, strong fit, live mode |
| `--status-warn` / `-soft` | `#d99b38` | `#855000` | Stale repo (>365d), caution, rate limit |
| `--status-danger` / `-soft` | `#eb7b83` | `#b51239` | Archived repo, errors, destructive actions |

### Contrast rule

All text is held to WCAG AA (4.5:1). `apps/web/src/views/explore/contrast.test.ts` checks every ink, status, `--starlight-ink`, `--signal-accent` and `--accent` value on every surface at rest, hovered and selected, plus each tinted chip, the search well, text under the ambient haze, the six avatar monograms and the primary button label. The frame counts as a surface. Change a token and that test tells you which pair broke.

`--starlight` in light mode is only checked on `--surface-canvas` and `--surface`, which is why `--starlight-ink` exists. Disabled controls are exempt.

### Elevation

`--shadow-workspace` (the canvas), `--shadow-well` (pressed in), `--shadow-card`, `--shadow-card-hover`, `--shadow-control`, `--shadow-primary`, `--shadow-drawer`, `--shadow-dialog`, `--shadow-toast`. All except `--shadow-control` and `--shadow-primary` already contain their own 1px edge, so do not add a border as well. `--ring-border` is an alias of `--shadow-card`; `--ring-border-strong` is a plain 1px ring.

`--shadow-row-on` gives the current row a 1px outline and soft drop shadow in both themes, with an inset top highlight in dark mode. It takes effect immediately on selection.

---

## 3. Typography & Optical Tracking

- **Primary Sans (`--font-sans`):** `"Geist Variable", "Geist", -apple-system, BlinkMacSystemFont, "PingFang TC", "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", "Hiragino Sans", "Segoe UI", sans-serif`
- **Monospace (`--font-mono` / `.font-mono-code`):** `"Geist Mono Variable", "Geist Mono", ui-monospace, "Cascadia Mono", Consolas, "PingFang TC", "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", "Hiragino Sans", monospace` — for repo slugs (`owner/name`), `@handles`, API keys/URLs, model IDs, tag chips, and `<kbd>` keys.
- **CJK fallback:** both stacks must name CJK fonts before the generic family. Without them, Chinese text in `--font-mono` falls back to bitmap MingLiU on Windows.
- **Weight Discipline:** `400` body, `500` interactive controls & labels, `560–600` headings & repo names. Avoid heavy `700`.
- **Optical Tracking:**
  - `.heading-page` (`21px`, weight `600`, `-0.022em`, `1.25` leading) grows to `24px` from `1280px`, with `-0.028em` tracking for Latin text and `0` for CJK.
  - `.heading-section` (`14.5px`, weight `600`, `-0.012em`, `1.35` leading)
  - Body (`14px`, weight `400`, `0`, `1.55` leading, `max-w-[68ch]`)
  - All counts, stars, dates, ratios, weights MUST use `.tabular` or Tailwind `tabular-nums` (`font-variant-numeric: tabular-nums`).

---

## 4. Iconography (`@phosphor-icons/react`)

- `lucide-react` is removed. Use ONLY `@phosphor-icons/react`.
- **Forbidden:** any icon whose name starts with `Spark` or `Magic` (e.g. `Spark*`, `Magic*`), decorative star/sparkle marks, emojis in UI chrome.
- **Standard Weights & Sizes:**
  - Default icons: `weight="regular"`, `size={16}` for nav/buttons, `size={14}` for inline metadata/controls.
  - Active nav / saved indicator: `weight="fill"` (optional) or `weight="bold"`.
  - **Bundled weights:** only `regular`, `bold` and `fill` are shipped. The Vite plugin `apps/web/src/build/phosphorWeights.ts` strips the unused Phosphor weights (`duotone` / `light` / `thin`) from the bundle, and a unit test fails the build if the UI starts using a weight outside that set.
- **Semantic discipline:** destructive/removal actions use `Trash` (or `X`), never undo arrows; `ArrowCounterClockwise` is reserved for true undo/restore actions (Library skipped restore, Settings data reset). Credential visibility toggles use `Eye` / `EyeSlash` with explicit `aria-label` (`Show secret` / `Hide secret`).
- **Brand Mark:** `AsterismLogo` (`apps/web/src/components/AsterismLogo.tsx`), the ⁂ triangle drawn as a constellation. Props: `size` (default `24`, legible from `16`), `className`, and `title` for standalone use. Base stars and tracks follow `currentColor`; the lead star is `--starlight`. Its four-point star belongs to the logo only and is not a general-purpose icon.

---

## 5. Shape, Components and Motion

- **Radius:** `--radius-xs` (`5px`, keycaps, badges, tag chips), `--radius-sm` (`7px`, buttons, inputs, nav), `--radius-md` (`10px`, cards, toasts, callouts), `--radius-lg` (`12px`, dialogs), `--radius-canvas` (`14px`, the workspace canvas only). **No `rounded-2xl` card walls.**

| Class | Use |
| --- | --- |
| `.btn-primary` / `.btn-secondary` / `.btn-ghost` | Buttons. At most one primary per decision; repeated list actions are secondary or ghost |
| `.btn-press` | Press and colour transitions for custom buttons |
| `.field-input` | Inputs and selects |
| `.tab-underline` | Tabs; driven by `aria-selected`. Weight `500` in every state |
| `.no-shift-label` | Label that turns bold when active; needs `data-label` with the same text |
| `.search-well`, `.nav-item`, `.mode-capsule`, `.rail-group-label` | Rail only |
| `.shell-tabbar`, `.shell-tab`, `.shell-sync-strip` | Bars below `768px` (`components/shell.css`) |
| `.thumb-dock`, `.touch-only`, `.pointer-only`, `data-mobile` | Phones and touch, see section 5.4 |
| `.shell-nav` | List of views: draws one `2px` accent bar on the current one, which slides to the next |
| `.card-surface` | Card: surface, radius and shadow. Add your own padding |
| `.card-interactive` | Added to `.card-surface` when the whole card is clickable |
| `.row-interactive` | List row hover |
| `.row-selected` | Starlight bar, fading wash and `--shadow-row-on` on `--bg` or `--surface` |
| `.badge-starlight` | Consensus count, star growth, NEW |
| `.badge-signal` | Secondary data signal |
| `.badge-subtle` | Neutral label |
| `.callout-starlight` | "Why it is trending" panel: fading amber wash, inner edge and a 2.5px light axis on the left |
| `.text-starlight` | Inline amber text (uses `--starlight-ink`) |
| `.kbd-chip` / `.kbd-key` | Keycaps. `.kbd-chip` sets `inline-flex` and a minimum width; `.kbd-key` leaves `display` to the caller |
| `.kbd-on-accent` | Added to a keycap inside `.btn-primary` |
| `.divider` | 1px rule |
| `.sticky-chrome`, `.status-dot`, `.skeleton-line`, `.focus-ring-within` | Header material, state dot, loading line, wrapper focus ring |
| `.drawer-panel`, `.drawer-backdrop`, `.dialog-surface`, `.toast-pill` | Overlays, entrance included |
| `.drawer-enter`, `.modal-enter`, `.toast-enter` | Entrance only, for overlays that do not use the classes above |
| `.count-flash` | A counter that just went up: amber for `400ms`, then back to its own colour |
| `.count-tick` | The number inside a message that updates in place (`140ms`) |
| `.sync-pop` | A status icon that was just confirmed (`220ms`). Add it only on the change from pending to synced (`hooks/useJustSynced.ts`), never because a stored state is synced |
| `.orbit-ring`, `.orbit-ring-arc` | `14px` sync progress ring in the rail; drifts while the total is unknown |
| `.skip-link` | Link past the navigation; on screen only while it has focus (`components/shell.css`) |
| `.drawer-head`, `.drawer-index`, `.drawer-index-link` | Sticky drawer head and its section index (`components/triageDrawer.css`) |
| `.drawer-group-card` | One `.card-surface` for all sections of a drawer group, divided by hairlines |
| `.drawer-section-head`, `.drawer-section-toggle`, `.drawer-section-body` | Folding section; use `DrawerSectionHeader` instead of writing them by hand (5.3) |
| `.palette-option` | Row of the command palette (`components/commandPalette.css`) |

### 5.1 Zero-jitter layout

`.app-frame` locks the window to `100dvh`. `main.workspace-scroll` is the only page scroller and reserves its scrollbar with `scrollbar-gutter: stable`, so short and long pages share one centre line. The scroll position resets before paint when the view changes.

| Class | Use |
| --- | --- |
| `.page-shell` | Shared column with `max-width: var(--shell-max)` and `24px` side padding, increasing to `32px` at `640px` |
| `.page-chrome` | Sticky header material (`top: 0`, `z-index: 20`, blur). No border of its own |
| `.page-header-row` | `56px`: `h1.heading-page` on the left, view actions on the right. Draws the hairline when it is the last row |
| `.page-tabs-row` | `40px`: `.tab-underline` tabs over a 1px `--divider`. Scrolls sideways when narrow |

| Viewport width in CSS pixels | `--shell-max` | Default reading scale |
| --- | --- | --- |
| Below `1680px` | `1060px` | `1` |
| `1680px` to below `2200px` | `1180px` | `1` |
| `2200px` and wider | `1240px` | `1.0625` |

The inline reading scale set by a user preference takes precedence. From `1680px`, the canvas draws static 1px arcs with `--chart-line` behind the page. The arcs fade over the last `120px` of the margins toward the shared column.

```html
<header class="page-chrome">
  <div class="page-shell">
    <div class="page-header-row"><h1 class="heading-page">…</h1><div>actions</div></div>
    <div class="page-tabs-row"><div role="tablist" aria-label="…"><button role="tab" class="tab-underline">…</button></div></div>
  </div>
</header>
<div class="page-shell">content</div>
```

`.page-chrome` must be the first element in the view. Banners go below it, otherwise they push the title down. A tab must not change weight, padding, border or icon size when it becomes active.

Each tab strip draws one `2px` underline tied to the selected tab with CSS anchor positioning (`anchor-name: --tab-on`, scoped to the strip). It slides between tabs in `280ms` on `--spring-settle`, the same timing as the rail indicator. Browsers without anchor positioning keep a separate bar under each tab.

### 5.2 Avatars (`components/UserAvatar.tsx`)

- `<UserAvatar login avatarUrl? size=24 className? />`: tries an `https` `avatarUrl`, then `https://github.com/{login}.png` (no API quota), then keeps a monogram in one of six muted tones (`--avatar-1` to `--avatar-6`, chosen by login hash). It is `aria-hidden`, so print the login next to it.
- `<AvatarStack items max=3 size=20 className? />`: overlapping faces plus `+N`, announced as one image that lists every login. The cut-out ring is `--surface`; on another background set `--avatar-cut`.
- Do not draw initials by hand. Tailwind's `dark:` variant follows the OS and not `data-theme`, so use tokens.

- **Cascade:** `.field-input`, the page frame, cards, `.row-selected`, badges, `.callout-starlight`, `.text-starlight` and `.divider` live in `@layer components`, so Tailwind utilities override them. Buttons, tabs, keycap styling, headings and overlays are unlayered and beat utilities; override those with inline `style`.
- **Motion:**
  - Zero animation on keyboard triage (`J/K/S/X/O/Z`). Row hover fades in and clears at once for this reason.
  - Name exact CSS properties (never `transition: all`).
  - Buttons press to `scale(0.97)` over `120ms` on `--ease-out` (`cubic-bezier(0.22, 1, 0.36, 1)`). Other standard UI transitions run `160ms` on that easing.
  - `--spring-settle` pairs with `280ms` for navigation indicators, `--spring-glide` with `320ms` for a drawer entrance without overshoot, and `--spring-pop` with `360ms` for occasional success feedback. Each curve uses `linear()` where supported and an existing cubic Bézier easing elsewhere.
  - Exits never delay the state change. `ghostExit` (`lib/motion.ts`) plays the exit on an inert copy while the real element unmounts at once; the toast, command palette, safety dialog and triage drawer use it. The default exit is `140ms`, dialogs take `100ms`.
  - `captureFlipRects` and `playFlip` slide at most 16 visible rows into place (`180ms`) after a pointer decision. Keyboard decisions stay instant.
  - `.count-flash`, `.count-tick` and `.sync-pop` play once per mount. Change the element's `key` to play one again.
  - Overlays enter with keyframes: drawer `320ms`, dialog `200ms`, toast `240ms`. The drawer settles without overshoot, since a bounce would open a gap at the screen edge.
  - `prefers-reduced-motion` and `prefers-reduced-transparency` are both honoured. "Reduce motion" in Settings sets `data-motion="reduce"` on the root and does the same for CSS and `prefersReducedMotion()`.
- **Appearance preferences (`lib/appearancePreferences.ts`):** ink is the default and adds no inline style, so `app.css` stays in charge. Amber, cobalt, emerald and rose replace only the `--accent` family. Font size (four steps, `data-font-size` on `<html>`, set by `index.html` before the first paint) sets `--font-scale`; the build multiplies every pixel `font-size` and Tailwind text size in the CSS and every literal inline `fontSize` by it (`src/build/fontScale.ts`), while SVG chart labels and all spacing keep theirs. Line heights are unitless, so they grow with the text.

### 5.3 Section indexes, folding and touch

Long surfaces share these patterns. Reuse them before adding a new one.

| Pattern | Where | Behaviour |
| --- | --- | --- |
| Section index | `DrawerSectionNav`, `SettingsNav` | A `<nav>` with one entry per section group or section. `aria-current` follows the scroll position. A jump moves the focus to the section, so the next `Tab` goes on from there. It glides only without reduced motion, and in the drawer only after a pointer click |
| Folding section | `DrawerSectionHeader` | Title, a status line that is useful while folded, and a caret. The whole header is the click target of one button with `aria-expanded`, `aria-controls` and an accessible name such as "Show review" |
| Folding tool | `ExploreTool` | A button in a fixed row; its panel opens below the row (section 6, item 2) |
| Folding form | `SettingsFold` | A summary row and a Manage button (section 6, item 8) |
| Folding report | `SettingsDisclosure` | A `SettingsGroup` with one row and a button that shows a report below; the report loads on first opening (section 6, item 8) |

- **Folded by default, loaded late.** A section that loads its code or data on demand holds its place with `DrawerSectionPlaceholder`, or a placeholder of about the same height, so the page does not move when the content arrives. Requests to GitHub start only when a section is opened.
- **Opening fades, closing is instant.** Drawer sections and Explore panels come in over `--dur-overlay` from `4px` above and leave at once; `SettingsFold` eases its height and `SettingsDisclosure` fades in its report over the same duration. Reduced motion turns them off.
- **Focus stays visible.** A scroller with sticky bars sets `scroll-padding` or `scroll-margin` from the height of those bars. A control that disappears passes the focus on: "Clear frequently used" returns it to the search field.
- **Touch.** Size controls for touch with `@media (hover: none)`, not by window width. The target is `44px` in the shell, drawer, command palette, Library and Settings, and `40px` for the tools and filters above the Explore list and the icons in the drawer header. Where the drawing should stay smaller, a pseudo-element extends the target.
- **Outlines inside groups.** Inside a drawer section, `.card-surface` is drawn as an outline (`drawer-section-body .card-surface`). Do not raise a card within a card.

### 5.4 Phones and touch (`styles/mobile.css`, `hooks/useTouchUi.ts`)

Two questions, two conditions. **Layout** follows the width: below `768px`, `usePhoneLayout()`. **Input** follows the pointer: no hover and a coarse pointer, `useTouchUi()`. Use the hooks for behaviour only; what just looks different belongs in CSS.

**Dialogs.** Below `768px` every `.dialog-surface` that is a direct child of a `fixed inset-0` frame takes one of three shapes. Name it on the surface; nothing changes on a computer.

| `data-mobile` | Shape | For |
| --- | --- | --- |
| none or `"sheet"` | At the bottom edge, as tall as its content, `--sheet-radius` on top | Short choices, filters, menus, tools |
| `"page"` | The whole screen | Searching, reading, comparing, long forms |
| `"center"` | In the middle, `16px` from the edges | Only for a decision that cannot be undone. The scrim must not answer it |

`.drawer-panel` always fills the screen there. The safe areas are painted around the surface, so a dialog needs no inset padding. A toast moves to the top while a sheet is open and stays above the dock of a page.

**`.thumb-dock`** is the row of buttons that ends a sheet, a page or a view. On a phone the buttons share its width, are `48px` high, `12px` apart, and stick to the bottom of a scrolling parent. Set `--dock-bg` where it does not lie on `--surface-elevated`. Elsewhere it changes nothing.

**`.touch-only` / `.pointer-only`** show an element for one kind of input. Keycaps (`.kbd-key`, `.kbd-chip`) are hidden on touch by themselves, also when they are alone in an `aria-hidden` slot; `data-keycaps="keep"` on an ancestor keeps them where the keys are the subject. `aria-keyshortcuts` and the shortcuts stay, for a keyboard that is plugged in.

**Fields** are `16px` on touch, because iOS zooms the page into anything smaller. **Toasts** with an undo stay `8s` on touch instead of `6.5s`.

---

## 6. Per-View Architectural Direction (Zero Repeated Templates)

> Every view uses the shared page frame from section 5.1. `.sticky-chrome` is only used by the Explore filter toolbar, which sticks below the page header.

1. **Shell & Sidebar (`Sidebar.tsx`, `App.tsx`)**: `232px` rail on `--frame-bg` with no edge of its own, next to `.workspace-canvas` (`8px` from the top, right and bottom, `14px` radius, `--shadow-workspace`, lit top edge) with `.celestial-ambient` laid over its top right. Below `md` the canvas starts at the top edge and ends at a `57px` tab bar on `--frame-bg`: Explore, Library, Search, People, Settings, icon over label. Search is a raised key, not a view: it opens the command palette over the current one, which stays marked and comes back with its scroll position. A second tap on the current tab scrolls to the top. Sync is in Settings and in the search, language in Settings, the light / dark switch in the search; while a sync runs, a `44px` strip above the tabs shows its progress and a cancel button, and after a failed one the Settings tab carries a red dot. All targets are at least `44px`, and so are those of the rail on touch. `--shell-bottom` is what the bars take from the bottom edge, `0px` from `md` up. The rail holds `AsterismLogo` (`24px`), the wordmark and a `.mode-capsule` (green dot when live, amber dot for the demo snapshot), then the `.search-well` and `32px` `.nav-item`s with a right-aligned tabular count. The current view is lifted on `--nav-active-bg` with a `2px` accent bar at its left edge. Entries that open a panel instead of a view (reading queue, signal watchlist) sit below under their own label; unread alerts are counted in `--starlight-ink`. The bottom utility block is two `32px` rows under one hairline (sync, then language / theme / shortcuts). NO boxed card inside the rail. While a sync runs, an orbit ring (`14px`, `.orbit-ring`) replaces the status dot in the same slot, and the Library count flashes when it goes up. After a pointer click on a nav item, focus moves to `main`. `Alt` + `1`–`4` opens the four views in rail order. The first `Tab` reveals a skip link to `main` (`.skip-link`). The theme is set before the first paint, and `theme-color` follows the chosen theme. `AppShellSkeleton` has the boxes of the real shell, so nothing moves when it is replaced. Consecutive decisions of one kind, each within `3s` of the last, share one toast that counts up and is undone one repository at a time. The toast is centred on the content column and sits `24px` above the bottom edge plus `--shell-bottom` and `--batch-bar-offset`.
2. **Explore (`ExploreView.tsx`) — Open Architectural Signal Ledger**: the shared page header holds the title, the quiet "fill summaries" action and four `.tab-underline` mode tabs — 共識訊號 (`consensus`), 獨家寶藏 (`gems`), 為你推薦 (`for_you`), and 趨勢前沿 (`trending`, with a global / tailored scope toggle). The filter toolbar (`.sticky-chrome`, `30px` controls) sticks below it at `96px`. From `768px` the search field grows from `180px` to `280px` on focus over free space, so no neighbour moves. The stream renders directly on `--bg` with `1px` `--divider` rules (NO outer box!).
   - **Tools above the list (`.explore-tools`, `ExploreTool.tsx`):** a grid, never a wrapping line, so the list starts at the same height in every language. The buttons always share one row: daily brief, cross-community gems, contribution radar. The onboarding checklist has the line above them and joins their row from `1024px` while it is folded. Where the row is narrow, `.explore-tool-lead` hides the first words of a long name from sight but not from its accessible name. An open tool is tinted and unfolds one `.card-surface` below the row: `.heading-section` title, muted line, then parts and items divided by `1px` `--divider` rules, NO cards inside the card. Panels come in over `--dur-overlay` and leave at once; reduced motion turns the entrance off. On touch screens the tools, their panels and the filter toolbar use `40px` controls.
   - **Headlines:** in Consensus and For You the first three rows (`data-lead`) are headlines: owner and strongest reason, a `17px` name and a two-line `15px` summary. A `28px` "remaining" rule follows them. `views/explore/signalScope.ts` freezes the choice when the tab or a filter changes, so a decision never resizes another row.
   - `RepoRow`: every other row is two lines, `76px` high from `640px` up. Line 1 is the mono repo name, badges and the strongest reason, plus fixed metric columns (language, stars, growth) that align down the list; line 2 is a one-line summary with the actions on the right. Handles, licence and the full explanation sit behind the "why" button.
   - **Growth column:** the star gain as `.badge-starlight`, or, without one, `ResonanceTrack`: one dot per curator at the real star date on a `90` or `180` day axis, the newest in `--starlight`. Trending shows the daily rate as text over a `2px` log-scale bar, amber for the top three only.
   - Row actions are all `.btn-ghost`. Only Keep is always visible; why, brief, skip, checkbox and GitHub link appear on hover, focus and selection, are always visible on touch, and always reserve their space. The selected row uses `.row-selected` and swaps action icons for `S` / `X` keycaps.
   - `BatchActionBar`: floating `44px` toolbar on `--surface-elevated` with `--shadow-toast`, `20px` from the bottom. It holds the only `.btn-primary` in the list and sets `--batch-bar-offset: 56px` while mounted, which lifts the toast and row scroll margin clear of it.
   - **Density:** the compact setting (`ListDensityToggle`, `data-density`) only takes away padding around the rows. Type and controls keep their size.
   - `DailyBriefCard`: the date, up to three actions, alert chips and an older project to look at again. A quiet day and a first run have their own calm state. "Mark today done" is its only `.btn-primary` and turns secondary once pressed; copy and download are `.btn-ghost`.
   - `WeeklyDigestModal`: the weekly brief, a `.dialog-surface` reader up to `720px` wide with a `48px` toolbar (AI edit, copy, download, close). Sections use `.heading-section` with hairline dividers, not nested cards.
3. **Deep Triage Drawer (`TriageDrawer.tsx`) — Reading Brief**: slide-over panel on `--surface`, `min(560px, 92vw)` wide. From `1280px` it is a peek: the backdrop is a light tint without blur (`.triage-backdrop`), so the list beside it stays readable. The footer is opaque, `60px` high on `--surface-elevated`, and holds prev / next, the optional remark and the decision buttons.
   - **Head (`.drawer-head`):** one sticky, opaque block. A `56px` row holds the position, GitHub, copy, share card, close, and the repo name once the title has scrolled away. The section index sits below it (`36px`, `44px` on touch).
   - **Section index (`DrawerSectionNav`):** up to six groups in reading order: Brief, Context, Health, Decision, Build, Sources. A group the project has nothing for is left out of the index and of the page. Arrow keys, `Home` and `End` move between entries. On a narrow drawer the index scrolls sideways and follows the reader.
   - **Brief and Context** are open text, not cards: identity, verdict and one-sentence conclusion beside a `2.5px` axis in the verdict colour (`.verdict-conclusion`), a single `.callout-starlight` for "why it is trending", highlights, community discussion and star velocity; then library comparison, `starredBy`, the reader's note and similar tools. The note field grows with its text up to 14 lines. "Use a template" below it opens `NoteTemplateDialog`, which previews a template and puts it before or after the text, never over it.
   - **Health, Decision, Build and Sources** each have one `.drawer-group-card` with folding sections (5.3), all closed at first: vitality and supply chain; scorecard and decision review; contribution blueprint and manifest matching; README, release notes, and details with evidence. A section states its result in the status line, for example the grade or the next review date, so most readers never have to open it.
   - `starredBy` is drawn as `ResonanceTimeline`, the same track at reading size with avatars. The drawer receives `state.events`, so the track and the "curators" row of a comparison use each person's own star date. Similar tools open in place with a way back. `StarSparkline` draws recorded daily star counts as an `88×22px` line with a `1.5px` stroke, in `--starlight` when growth is surging or accelerating and `--ink-secondary` otherwise; below three snapshots it renders nothing. `X` skips at once, as in the list; `Shift` + `X` or the arrow beside Skip opens the reasons.
4. **Library (`LibraryView.tsx`) — Star Workspace**: the shared page header with underline tabs. All small text uses `--ink-muted`. The rows, rail, health bar and release timeline are described in item 6; their styles live in `views/library/library.css`.
   - `已略過`: dense hairline recovery ledger in one `.card-surface` under a pinned bar with the count, the search and one Clear button. Restore is always visible, icon-only on phones.
5. **People (`PeopleView.tsx`) — Tastemaker ROI Table + Asymmetric Editorial Taste Profile**:
   - `追蹤中`: `RosterTable`, a fixed-layout `<table>` with right-aligned tabular columns. Signals and consensus share one layered bar: the track is every signal, the solid part those others share. A keep rate from fewer than three decisions is shown as a fraction without a bar. Weight is four ticks from `0.5×` to `2×` (`WeightTicks.tsx`), and one click sets it. It scrolls inside its own container on narrow screens. Adding a person is a popover in the page header (`AddPersonPopover.tsx`). The Cold Start gallery (7.5) comes first when nobody is followed, and after the roster otherwise.
   - `發掘人物`: 2-column `SuggestionCard` grid (`.card-surface`). A card opens with the shared repositories, up to three named and the rest counted; the strongest suggestion spans both columns. Dismiss appears on hover and focus; follow is `.btn-secondary`. A collapsible strip of excluded people follows.
   - `品味畫像`: 12-column asymmetric split (`lg:grid-cols-12`, 7 left / 5 right) — left holds editorial summary prose + hairline-divided toggleable rules & add form; right holds refined `3px` monochrome/accent language proportion bars + mono topic index.
   - `星群關係圖` (`views/people/ConstellationGraph.tsx`, `ConstellationPanel.tsx`): an interactive star chart with you at the centre. Distance is taste match (shared stars, keeps and consensus), size is the number of stars, and an amber ring marks the top contributors. Lines are curved and clickable, and list the repositories both ends share. The panel names the three closest contributors at rest and the hovered or selected person otherwise. The legend chips filter, and a double click on a star zooms in. The panel is a `264px` column beside the map; below `760px` of container width it becomes an `88px` bar inside the chart. The lines draw in once per session, and star positions never change with interaction.
   - `品味時間軸` (`views/people/TasteTimeline.tsx`): one proportional bar per month in a single ink scale of four steps. Amber marks only the band that grew the most. Months without activity keep a hollow dot, so a long pause still looks long.
6. **Star Manager — Library Dual-Column Star Workspace**
   - The Library view is a two-column workspace: a narrow **smart-list rail** (`views/library/SmartListRail.tsx`) on the left and the unified entry list on the right. The rail groups `28px` `.library-rail-item`s under `全部` / `工作流` / `整理` headings, each with a `.tabular` count. The active list gets `--surface-active` and a `2px` starlight bar, never a box. Workflow lists carry a `StageRing`, a `14px` orbit that is empty, one third, two thirds or full. Empty `整理` lists fold behind one "more" button.
   - `HealthSummary` closes the rail: a `4px` bar split into healthy / stale / archived in `--status-*` colours and one action (organize what has no list). Score and counts wait in its tooltip.
   - The entry list merges **all GitHub Stars** with the Asterism collection inside one `.card-surface`, separated by hairlines. Each entry is a `LibraryRepoCard` row, at least `72px` high on a fixed `20px / 1fr / 216px` grid: checkbox; mono name, one-line summary and note; stars, language and last push. It shows only what differs: archived, deprecated or failed-sync badges, a stage other than `inbox`, and up to two tags. On hover, focus and selection the stage, list, note and menu buttons replace the facts by opacity alone, so no width changes. A saved entry has a filled bookmark; its label says whether the repository is starred on GitHub as well.
   - **Pinned layers:** the page header with the search, the `.library-bar` (name and count of the list, organize menu, sort, density) and the `FilterBar` stick one below the other. Their heights are tokens on `.library-view` (`--library-chrome`, `--library-tuck`, `--library-bar`, `--library-filters`), so offsets and row scroll margins never use a number of their own. Below `640px` the title line scrolls away and comes back when something in it has focus; long rows of filters scroll inside themselves behind an edge fade, so the page never scrolls sideways.
   - `FilterBar`: one line of constant height, with the active query chips first and the tags after them. A tag in use has a filled tint and `aria-pressed`, and one "Clear filters" button appears only while something narrows the list. A sort other than the default is marked on its control.
   - **Empty and waiting:** `LibraryEmpty` keeps a height of at least `216px` and offers the one action that helps, clearing the filters or importing stars. While a newer result is worked out the old one stays, slightly dimmed. The growth chart's placeholder has about the height of the chart.
   - **Selection bar:** while it is open it sets `--batch-bar-offset` from its own height, as in Explore, which lifts the toast clear of it.
   - **Touch:** under `(hover: none)` the toolbar, filters, tabs, rail and row controls have a target of at least `44px`, extended by a pseudo-element where the drawing stays smaller.
   - `LibrarySearchBar` renders the structured query as removable **query chips**: each chip is a `.badge-subtle` pill with the filter text in mono; removing a chip rewrites the query. A plain word is not a chip.
   - `ReleaseRadarPanel` lists new versions newest-first on a `2px` timeline (`.library-timeline-item`). Breaking and major versions have a filled `--starlight` point, the others a hollow one. The impact badge is `--status-danger` for breaking, `.badge-starlight` for major, `.badge-signal` for minor and `.badge-subtle` for the rest; the release date is `.tabular`. An empty radar, and a Library without similar tools, shows a `StarChartEmpty` chart.
   - `ClusterView` groups semantically similar tools. A cluster is a `.card-surface` with the cluster title in `.heading-section` and member rows as hairline-separated lines, not nested cards.
   - `ExportStudioMenu` (OPML 2.0, weekly Markdown digest, Obsidian frontmatter bundle, shareable Starter Pack) is a `.dialog-surface` popover in two labelled groups: formats that download or copy at once, then studios that ask for settings first. The number of repositories it covers is stated once at the top.
7. **Command Palette (`components/CommandPalette.tsx`)**: a centred `.dialog-surface` up to `600px` wide, opened with `Cmd`/`Ctrl` + `K`. A `48px` search row, the list, and a `36px` footer. It keeps its focus trap while open and restores the focus on close.
   - **Groups:** a `--ink-muted` heading and, from the second group on, a hairline above it. An empty query shows, in this order: Continue reading (up to three repositories opened this session), Frequently used (up to four), Actions, Go to, Read and review, Discover and share, Recently popular repositories, People. No command is listed twice. While searching, all commands form one group, so the best match comes first.
   - **Frequently used (`lib/paletteHistory.ts`):** a use counts half after 14 days, and in a search it only breaks ties. The device keeps command names, scores and times, never search text. "Clear frequently used" in the footer deletes them.
   - **Rows:** `36px` on a `20px / 1fr / auto` grid: icon or language dot, name with the matched letters in `--starlight-ink`, then facts such as stars or a keycap. The active row uses `.row-selected`.
   - **Keyboard:** arrows (or `Ctrl` + `N` / `P`) move and wrap around, `Page Up` and `Page Down` jump between groups, `Enter` opens, `Escape` closes, and `Alt` + `1`–`4` opens a view. The footer shows a short legend; screen readers get it as one sentence through `aria-describedby`. The focus never leaves the field, the active row is announced with `aria-activedescendant`, and the number of results once typing stops.
   - **Empty result:** one line, a hint and a button that clears the search.
   - **Touch:** `44px` rows and buttons, a close icon instead of `Esc`, and no keycaps. Below `sm` the field is `16px`, because iOS zooms into smaller ones.
   - **Motion:** the selection arrives at once and only its trace fades (`--dur-press`). Reduced motion turns the fade off.
8. **Settings (`SettingsView.tsx`) — Grouped Preference Cards**: `max-w-[760px]` stack inside the shared column, `56px` between sections (`44px` on phones) and `28px` between groups in one section. The index (`SettingsNav`, 5.3) is a sticky `188px` column on the left from `1152px`, and below that a sticky row above the sections that scrolls inside itself and keeps the active entry in view; on phones the title line scrolls away and the row stays. The dot after each name is that section's live health in `--status-ok`, muted ink or `--status-danger`, repeated as text for screen readers. Sections share one title level: `.settings-title` (`17px`, `h2`) for a section and `.settings-subtitle` (`14px`, `h3`) for a further group, with description and quiet status outside, above one `.card-surface` whose `SettingsRow`s are divided by `--divider`. A field row is at least `52px` tall with label and hint on the left and a control column of `minmax(200px, 44%)` on the right, stacked below `sm`; switch and inline rows are at least `44px` and keep their text beside the control. Booleans use `Switch`, selects use `SelectField`. NO `rounded-2xl`, no cards inside cards.
   - **Finding a setting (`SettingsFinder`, `lib/settingsSearch.ts`):** the search field sits in the page title row, and `/` focuses it unless a dialog is open or another field has focus. It reads the page itself: every row and group carries `data-setting` and its name and hint tags, so a setting inside a closed fold is found too. Every word must match the name, hint or section name; name hits rank first, and up to eight results show with their section. `Arrow Up`/`Down` move, `Enter` opens the match, `Escape` clears or leaves the field. Opening a match unfolds its `SettingsFold` or `<details>`, focuses the row or group so the next `Tab` reaches its control, and scrolls it clear of the pinned bars, smoothly only without reduced motion.
   - **Connected sections fold:** once GitHub or AI works, `SettingsFold` reduces it to one summary row of at least `60px` with a Manage button. It stays open for a missing setup, an unsaved draft or a failed check, and nothing moves while the form has focus. Closed content is `hidden="until-found"`, so find-in-page still reaches it. Protocol, model ID and key source are in the advanced panel.
   - Order, as in the index: General (language and appearance), GitHub (with the sync budget), Gist Sync, AI summaries, Signal & Gem Rules, Desktop (desktop app only), Local snapshots (with Backup Doctor), Data. Data holds Local Bridge (only when available in local dev/preview or desktop bootstrap), the local data and privacy footprint, the Gist sync dialog, the Preferences Pack, and JSON export, import, recovery backups and demo reset.
   - **Folded reports (`SettingsDisclosure`):** the GitHub sync budget and the local data and privacy footprint are each one `SettingsGroup` with a single row and a button that opens a report below. The report, its engine and its figures load only on the first opening; nothing is measured or requested before that. A `420px` placeholder holds its place while it loads, and the report fades in without moving the page. Native `<details>` with a `.settings-summary` row hold the Gist safety note and the advanced AI panel.
   - The GitHub group is the connection/execution-mode anchor: in Tauri v2 it identifies the **Desktop Native** runtime with a short explanation (native Rust HTTP proxy with SSRF guard + atomic local file storage + OS Keychain secret management).
   - Username/PAT and manual API Key fields keep local draft state and commit on blur or the **Apply** action (never on every keystroke). PAT/API Key inputs use `autoComplete="off"`, `spellCheck={false}`, and an Eye/EyeSlash show/hide toggle with `aria-label`. The PAT field links to GitHub's fine-grained PAT creation page in a new tab (`target="_blank" rel="noopener noreferrer"`) and notes that no PAT is required to try the app (anonymous limit ~60 req/hr). Verification results render inside `role="status" aria-live="polite"` regions.

---

## 7. 新元件規則（可核對）

> 下列每條規則都對應到實際程式碼的 class / token，可直接對照檢查。

### 7.1 NEW 徽章（新增訊號）

- 位置：`apps/web/src/views/explore/RepoRow.tsx`（`data-testid="new-badge"`）。
- **樣式：** 使用 `.badge-starlight`。同列已有琥珀色成長數字時，改為 `6px` `--starlight` 圓點 + `--ink-secondary` 文字，維持每列最多一個琥珀徽章。清單中超過 40% 為新訊號時，全部改為 `5px` 圓點（說明文字仍在 `aria-label`／`title`）。
- **狀態色限制：** 這是「訊號徽章」不是「狀態徽章」，因此只用 `--starlight` 系列，**不得**使用 `--status-ok/warn/danger`；狀態色保留給 live 狀態點與錯誤橫幅。
- **文案：** 徽章文字走 `explore.newBadgeLabel`（en 為 `NEW`，zh-TW／zh-CN 為 `新`、ja 為 `新`、ko 為 `새`），說明文字走 `explore.newBadgeTitle`；皆經 `t()` 取自 5 語系訊息目錄，不得硬編碼。

### 7.2 只看新訊號 Toggle

- 位置：`apps/web/src/views/explore/ExploreFilterBar.tsx`（`data-testid="only-new-toggle"`）。
- **樣式：** 高 `30px`、`--radius-sm` 圓角、透明底 + `inset 0 0 0 1px var(--border-strong)`、文字 `var(--ink-secondary)`；啟用時改為 `--starlight-soft` 底 + `inset 0 0 0 1px var(--starlight-line)`、文字 `var(--starlight-ink)`（篩選的是 NEW 訊號，因此可用琥珀色）。
- **無障礙：** 必須帶 `aria-pressed`、`aria-keyshortcuts="N"`；數量用 `.tabular` 顯示在標籤右側。
- **停用狀態：** 當新訊號數為 0 時使用 `aria-disabled="true"`（取代原生 `disabled`，保留可聚焦與可發現性），點擊為 no-op；移除外框、文字降為 `var(--ink-muted)`、`cursor-not-allowed`，不另加 `opacity`（仍需保留 `title` 說明原因）。

### 7.3 分頁「顯示更多」

- 位置：`apps/web/src/views/ExploreView.tsx`（`ROW_PAGE_SIZE = 80`，定義於 `views/explore/helpers.ts`）。
- **樣式：** 使用 `.btn-secondary`（不可用 `.btn-primary`，它是次要動作），文字 `12.5px`，置中於列表末端、上方留 `pt-6`。
- **計數：** 「已顯示 N / M」用 `.tabular` + `11.5px` + `var(--ink-muted)`，並帶 `aria-live="polite"`。
- **文案來源：** 分頁按鈕與計數分別走訊息目錄鍵 `explore.pager.more`（`{count}`）與 `explore.pager.shown`（`{shown}`、`{total}`），5 語系齊備，**不得**出現硬編碼語系字串。

### 7.4 常駐同步錯誤橫幅

- 位置：`apps/web/src/views/explore/ExploreSyncBanner.tsx`（`data-testid="explore-sync-banner"`）。
- **樣式：** 限流用 `--status-warn-soft` 底 + `--status-warn` 圖示；其他失敗用 `--status-danger-soft` 底 + `--status-danger` 圖示；底部 `1px` `--border-subtle` 分隔線（不另加框、不用圓角卡片）。
- **行為：** **常駐、不自動消失**——只有使用者按下關閉或重試成功才移除；`role="alert"` 只宣讀一次。
- **尺寸：** 單列最小高度 `36px`，內容對齊 `.page-shell` 欄；警示圖示 `size={16}` + `weight="fill"`，標題與訊息同列 `12.5px`，`md` 以上單行截斷（完整文字放 `title`）、以下換行；重試時間 `.tabular`；重試為 `26px` 高的 `.btn-secondary`、關閉為 `.btn-ghost`。

### 7.5 冷啟動卡片（Cold Start）

- 位置：`apps/web/src/views/coldstart/ColdStartCard.tsx`、`views/coldstart/FollowingImportPanel.tsx`。
- **樣式：** 外層不加框。GitHub following 匯入為一張 `.card-surface`；Starter Pack 為 `md:grid-cols-2` 雙欄畫廊，每張 `.card-surface .card-interactive`、最小高度 `148px`，展開名單時橫跨兩欄（不使用 `rounded-2xl`）。
- **圖示：** 每個組合有自己的迷你星座（`views/people/MiniConstellation.tsx`，由組合 id 決定形狀），連線在 hover 與聚焦時變亮，已套用後保持點亮；標題前不放圖示，**禁止** `Spark*` / `Magic*` 系列圖示（見 §4）。
- **文字層級：** 標題 `.heading-section`、分區小標 `13px` + `--ink`、說明文字 `--ink-muted`、人數 `.tabular` + `--ink-muted`。
- **互動：** 只有 GitHub following 匯入流程可用 `.btn-primary`；套用組合為 `.btn-secondary`（已套用時為停用的 `.btn-ghost` + `Check`），名單切換為 `.btn-ghost`。
- **語系：** 所有可見文案（含錯誤狀態）必須走 `tr()` 訊息目錄，5 語系齊備；錯誤訊息使用 `coldstart.error.*` 鍵，**不得**顯示未經在地化的原始錯誤字串（store 已在地化的訊息可直接顯示）。
- **空狀態語氣：** 未設定 GitHub 帳號時以說明 + 「前往設定」引導，語氣與錯誤狀態一致（陳述事實 + 下一步），不使用驚嘆號或指責語氣。
- **策展人數量：** 每張 Starter Pack 卡片顯示該組合的策展人人數（十組合計 205 位），數字用 `.tabular`，接在頭像堆疊之後，不放進標題。
