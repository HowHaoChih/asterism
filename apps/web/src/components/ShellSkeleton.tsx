import "./shell.css";

/** Stands in for a view until its state or its chunk is there. */
export function PageSkeleton() {
  return (
    <div className="page-shell">
      <div className="page-header-row">
        <div className="skeleton-line" style={{ width: 140, height: 20 }} />
      </div>
      <div className="page-tabs-row" style={{ alignItems: "center" }}>
        {[72, 72, 72, 72].map((w, i) => (
          <div key={i} className="skeleton-line" style={{ width: w }} />
        ))}
      </div>
      <div className="mt-2 divide-y divide-[var(--divider)]">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="space-y-2.5 py-5">
            <div className="skeleton-line" style={{ width: `${34 + (i % 3) * 8}%`, height: 14 }} />
            <div className="skeleton-line" style={{ width: "78%" }} />
            <div className="skeleton-line" style={{ width: "52%" }} />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The shell until persisted state has been read (avoids a demo-content flash). It has the boxes of
 * the real one (Sidebar.tsx), so nothing moves when that takes over.
 */
export function AppShellSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="app-frame flex flex-col md:flex-row"
    >
      <div
        className="shell-rail hidden md:flex md:w-[232px] lg:w-[max(232px,calc(232px*var(--font-scale,1)))] md:shrink-0 md:flex-col md:justify-between"
        aria-hidden="true"
      >
        <div className="px-2.5 py-3">
          <div className="mb-2.5 flex h-11 items-center pl-2">
            <div className="skeleton-line" style={{ width: "46%", height: 16 }} />
          </div>
          <div className="search-well mb-4 h-[34px] rounded-[var(--radius-sm)] [@media(hover:none)]:h-11" />
          <div className="space-y-0.5">
            {[52, 44, 38, 46].map((w, i) => (
              <div key={i} className="flex h-8 items-center px-2.5 [@media(hover:none)]:h-11">
                <div className="skeleton-line" style={{ width: `${w}%` }} />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="contents md:hidden" aria-hidden="true">
        <div className="shell-topbar">
          <div className="skeleton-line" style={{ width: 96, height: 14 }} />
        </div>
        <div className="shell-tabbar">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="shell-tab">
              <div className="skeleton-line" style={{ width: 36 }} />
            </div>
          ))}
        </div>
      </div>
      <div className="workspace-canvas min-h-0 min-w-0 flex-1 md:my-2 md:mr-2" aria-hidden="true">
        <div className="workspace-scroll">
          <PageSkeleton />
        </div>
      </div>
    </div>
  );
}
