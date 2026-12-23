// @vitest-environment happy-dom
/**
 * Behavioural coverage for the two library surfaces a user meets most often:
 *
 *  - ImportStarsDialog: the five supported export formats, the preview counts,
 *    the 5 MB guard, the friendly failures and the keyboard way out.
 *  - ReleaseRadarPanel: the impact tiers, the filters, the empty states and
 *    the accessible release-notes links (WCAG 2.5.3 must never regress).
 *
 * The tests drive the real import engine (planStarImport) instead of mocking
 * it, so a change in the parser shows up here.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_STAR_IMPORT_MAX_BYTES,
  STAR_IMPORT_ERROR_CODES,
  type AsterismState,
  type ReleaseRadarItem,
  type ReleaseRadarState,
} from "@asterism/core";
import { createTranslator } from "../src/i18n";
import { planStarImport } from "../src/store/starManager";
import type { StarImportOutcome } from "../src/store/useStarManager";
import { ImportStarsDialog } from "../src/views/library/ImportStarsDialog";
import type { StarManagerActions } from "../src/views/library/model";
import { ReleaseRadarPanel } from "../src/views/library/ReleaseRadarPanel";

const tr = createTranslator("en");
/** A backtick, without writing one into this file. */
const TICK = String.fromCharCode(96);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function stateWith(overrides: Partial<AsterismState> = {}): AsterismState {
  return {
    config: { mode: "live", me: "tester" },
    decisions: {},
    events: [],
    starCollections: [],
    ...overrides,
  } as unknown as AsterismState;
}

/** The two actions the dialog uses, backed by the real import engine. */
function makeStarManager(
  state: AsterismState,
  importExternalStars?: (raw: string) => StarImportOutcome,
): StarManagerActions {
  return {
    previewExternalStars: (raw: string) => planStarImport(state, raw),
    importExternalStars:
      importExternalStars ??
      ((raw: string): StarImportOutcome => {
        const { result, preview } = planStarImport(state, raw);
        if (result.error) return { ok: false, code: result.error };
        return {
          ok: true,
          format: result.format,
          addedRepos: preview.newReposCount,
          updatedRepos: preview.existingUpdatedCount,
          newCollections: preview.newCollections.length,
          addedTags: preview.totalTags,
          skippedRows: result.skippedCount,
        };
      }),
  } as unknown as StarManagerActions;
}

const ASTRAL_JSON = JSON.stringify([
  { full_name: "acme/one", tags: ["cli", "tools"], collection: "Reading" },
]);

const AWESOME_MARKDOWN = ["## Reading", "- [One](https://github.com/acme/one) a tiny tool #cli", ""].join("\n");

const BOOKMARKS_HTML = [
  "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
  "<H3>Reading</H3>",
  "<DL><p>",
  "<DT><A HREF=\"https://github.com/acme/one\">one</A>",
  "<DD>the note",
  "</DL><p>",
].join("\n");

const CSV_EXPORT = "full_name,tags,collection\nacme/one,cli,Reading\n";

const TSV_EXPORT = "full_name\ttags\nacme/one\tcli\n";

const OPML_EXPORT = [
  '<opml version="1.0">',
  "<body>",
  '<outline text="Reading">',
  '<outline text="one" type="link" url="https://github.com/acme/one"/>',
  "</outline>",
  "</body>",
  "</opml>",
].join("\n");

/** Picks a file in the hidden file input of the dialog. */
async function pickFile(name: string, content: Blob | string): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input).not.toBeNull();
  const file = typeof content === "string" ? new File([content], name) : content;
  await act(async () => {
    fireEvent.change(input!, { target: { files: [file] } });
  });
}

function openDialog(starManager: StarManagerActions, onClose = vi.fn()) {
  render(<ImportStarsDialog tr={tr} locale="en" starManager={starManager} onClose={onClose} />);
  return { onClose };
}

const dialog = () => screen.getByRole("dialog", { name: "Import stars from another tool" });
const importButton = () => within(dialog()).getByRole("button", { name: "Import" });
const preview = () => screen.queryByTestId("library-import-preview");
const liveRegion = () => dialog().querySelector('[aria-live="polite"]') as HTMLElement;

// ---------------------------------------------------------------------------
// ImportStarsDialog
// ---------------------------------------------------------------------------

describe("ImportStarsDialog: frame", () => {
  it("opens with a file chooser, a paste field and a disabled import button", () => {
    openDialog(makeStarManager(stateWith()));
    expect(dialog()).toBeTruthy();
    expect(screen.getByLabelText("Choose a file")).toBeTruthy();
    expect(screen.getByLabelText("Or paste the content here")).toBeTruthy();
    expect(importButton().hasAttribute("disabled")).toBe(true);
    expect(preview()).toBeNull();
  });

  it("names the formats it understands in the intro", () => {
    openDialog(makeStarManager(stateWith()));
    const intro = dialog().textContent ?? "";
    expect(intro).toContain("Astral JSON");
    expect(intro).toContain("Awesome lists");
    expect(intro).toContain("browser bookmarks");
    expect(intro).toContain("CSV");
    expect(intro).toContain("OPML");
  });

  it("keeps the import button disabled while the content cannot be read", async () => {
    openDialog(makeStarManager(stateWith()));
    await pickFile("broken.json", "{not json");
    await waitFor(() => expect(importButton().hasAttribute("disabled")).toBe(true));
    expect(preview()).toBeNull();
  });
});

describe("ImportStarsDialog: the five export formats", () => {
  it("previews an Astral JSON export", async () => {
    openDialog(makeStarManager(stateWith()));
    await pickFile("astral.json", ASTRAL_JSON);
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(preview()!.textContent).toContain("Adds 1 repositories and 1 lists, with 2 different tags");
  });

  it("previews an Awesome List Markdown export", async () => {
    openDialog(makeStarManager(stateWith()));
    await pickFile("awesome.md", AWESOME_MARKDOWN);
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(preview()!.textContent).toContain("Adds 1 repositories and 1 lists");
  });

  it("previews a Netscape bookmarks HTML export", async () => {
    openDialog(makeStarManager(stateWith()));
    await pickFile("bookmarks.html", BOOKMARKS_HTML);
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(preview()!.textContent).toContain("Adds 1 repositories and 1 lists");
  });

  it("previews a CSV export", async () => {
    openDialog(makeStarManager(stateWith()));
    await pickFile("stars.csv", CSV_EXPORT);
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(preview()!.textContent).toContain("Adds 1 repositories and 1 lists");
  });

  it("previews a TSV export", async () => {
    openDialog(makeStarManager(stateWith()));
    await pickFile("stars.tsv", TSV_EXPORT);
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(preview()!.textContent).toContain("Adds 1 repositories");
  });

  it("previews an OPML export", async () => {
    openDialog(makeStarManager(stateWith()));
    await pickFile("feeds.opml", OPML_EXPORT);
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(preview()!.textContent).toContain("Adds 1 repositories and 1 lists");
  });

  it("shows the file name next to the chooser", async () => {
    openDialog(makeStarManager(stateWith()));
    await pickFile("my-stars.csv", CSV_EXPORT);
    await waitFor(() => expect(dialog().textContent).toContain("my-stars.csv"));
  });
});

describe("ImportStarsDialog: counts", () => {
  it("counts a repeated repository once and merges its tags", async () => {
    const raw = JSON.stringify([
      { full_name: "acme/one", tags: ["cli"] },
      { full_name: "ACME/ONE", tags: ["tools"] },
    ]);
    openDialog(makeStarManager(stateWith()));
    await pickFile("dupes.json", raw);
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(preview()!.textContent).toContain("Adds 1 repositories");
    expect(preview()!.textContent).toContain("with 2 different tags");
  });

  it("counts a repository that is already known as existing, not as new", async () => {
    const state = stateWith({
      decisions: {
        "acme/one": { repo: "acme/one", decision: "keep", decidedAt: "2026-12-01T00:00:00Z" },
      },
    } as Partial<AsterismState>);
    openDialog(makeStarManager(state));
    await pickFile("astral.json", ASTRAL_JSON);
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(preview()!.textContent).toContain("Adds 0 repositories");
    expect(preview()!.textContent).toContain("1 already known");
  });

  it("reports rows without a GitHub repository as skipped", async () => {
    const raw = JSON.stringify([
      { full_name: "acme/one", tags: ["cli"] },
      { full_name: "not-a-repo" },
    ]);
    openDialog(makeStarManager(stateWith()));
    await pickFile("partial.json", raw);
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(preview()!.textContent).toContain("1 rows without a GitHub repository");
  });

  it("refuses content without a single repository", async () => {
    openDialog(makeStarManager(stateWith()));
    await pickFile("only-a-header.csv", "full_name,tags\n");
    await waitFor(() =>
      expect(liveRegion().textContent).toContain("No GitHub repositories found in this content."),
    );
    expect(importButton().hasAttribute("disabled")).toBe(true);
  });
});

describe("ImportStarsDialog: limits and failures", () => {
  it("refuses a file larger than the 5 MB budget and never imports it", async () => {
    const importExternalStars = vi.fn<(raw: string) => StarImportOutcome>();
    openDialog(makeStarManager(stateWith(), importExternalStars as never));
    const tooBig = new File([new Uint8Array(DEFAULT_STAR_IMPORT_MAX_BYTES + 1)], "big.json");
    await pickFile("big.json", tooBig);
    await waitFor(() => expect(liveRegion().textContent).toContain("The file is larger than 5 MB."));
    expect(importButton().hasAttribute("disabled")).toBe(true);
    expect(importExternalStars).not.toHaveBeenCalled();
  });

  it("accepts a file of exactly the byte budget", async () => {
    openDialog(makeStarManager(stateWith()));
    const exact = new File([new Uint8Array(DEFAULT_STAR_IMPORT_MAX_BYTES)], "exact.json");
    await pickFile("exact.json", exact);
    await waitFor(() => expect(liveRegion().textContent).not.toContain("larger than 5 MB"));
  });

  it("shows a friendly error for damaged JSON", async () => {
    const importExternalStars = vi.fn<(raw: string) => StarImportOutcome>();
    // The engine reports the damage as a code; the dialog turns it into a sentence.
    const damaged = {
      result: {
        format: "astral_json" as const,
        entries: [],
        collections: [],
        warnings: [],
        skippedCount: 0,
        error: STAR_IMPORT_ERROR_CODES.invalidJson,
      },
      preview: { newReposCount: 0, existingUpdatedCount: 0, newCollections: [], totalTags: 0 },
    };
    const manager = {
      previewExternalStars: () => damaged,
      importExternalStars,
    } as unknown as StarManagerActions;
    openDialog(manager);
    await pickFile("broken.json", "{ not json at all");
    await waitFor(() =>
      expect(liveRegion().textContent).toContain("The JSON is damaged and could not be read."),
    );
    expect(importButton().hasAttribute("disabled")).toBe(true);
    expect(importExternalStars).not.toHaveBeenCalled();
  });

  it("keeps an empty file out of the import", async () => {
    const importExternalStars = vi.fn<(raw: string) => StarImportOutcome>();
    openDialog(makeStarManager(stateWith(), importExternalStars as never));
    await pickFile("empty.json", "");
    await waitFor(() => expect(dialog().textContent).toContain("empty.json"));
    // An empty file has nothing to parse, so there is no preview and no import, and it says why.
    expect(liveRegion().textContent).toContain("This file is empty");
    expect(preview()).toBeNull();
    expect(importButton().hasAttribute("disabled")).toBe(true);
    expect(importExternalStars).not.toHaveBeenCalled();
  });

  it("clears the error when the content is pasted instead", async () => {
    openDialog(makeStarManager(stateWith()));
    await pickFile("notes.txt", "just a note, no repository at all");
    await waitFor(() =>
      expect(liveRegion().textContent).toContain("This format is not supported."),
    );
    const textarea = screen.getByLabelText("Or paste the content here");
    await act(async () => {
      fireEvent.change(textarea, { target: { value: CSV_EXPORT } });
    });
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(liveRegion().textContent).not.toContain("not supported");
    expect(dialog().textContent).not.toContain("notes.txt");
  });
});

describe("ImportStarsDialog: importing", () => {
  it("imports the pasted content and reports what was added", async () => {
    const importExternalStars = vi.fn<(raw: string) => StarImportOutcome>((raw: string) => {
      const { result, preview: p } = planStarImport(stateWith(), raw);
      if (result.error) return { ok: false, code: result.error };
      return {
        ok: true,
        format: result.format,
        addedRepos: p.newReposCount,
        updatedRepos: p.existingUpdatedCount,
        newCollections: p.newCollections.length,
        addedTags: p.totalTags,
        skippedRows: result.skippedCount,
      };
    });
    openDialog(makeStarManager(stateWith(), importExternalStars as never));
    const textarea = screen.getByLabelText("Or paste the content here");
    await act(async () => {
      fireEvent.change(textarea, { target: { value: CSV_EXPORT } });
    });
    await waitFor(() => expect(importButton().hasAttribute("disabled")).toBe(false));
    await act(async () => {
      fireEvent.click(importButton());
    });
    expect(importExternalStars).toHaveBeenCalledExactlyOnceWith(CSV_EXPORT);
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("Added 1 repositories and 1 lists"),
    );
  });

  it("hands the file content to the import action, byte for byte", async () => {
    const importExternalStars = vi.fn<(raw: string) => StarImportOutcome>(() => ({
      ok: true,
      format: "csv",
      addedRepos: 1,
      updatedRepos: 0,
      newCollections: 1,
      addedTags: 1,
      skippedRows: 0,
    }));
    openDialog(makeStarManager(stateWith(), importExternalStars as never));
    await pickFile("stars.csv", CSV_EXPORT);
    await waitFor(() => expect(importButton().hasAttribute("disabled")).toBe(false));
    await act(async () => {
      fireEvent.click(importButton());
    });
    expect(importExternalStars).toHaveBeenCalledExactlyOnceWith(CSV_EXPORT);
  });

  it("shows the error of a refused import instead of a summary", async () => {
    const importExternalStars = vi.fn<(raw: string) => StarImportOutcome>(() => ({
      ok: false,
      code: "starImport.unknownFormat",
    }));
    openDialog(makeStarManager(stateWith(), importExternalStars as never));
    const textarea = screen.getByLabelText("Or paste the content here");
    await act(async () => {
      fireEvent.change(textarea, { target: { value: CSV_EXPORT } });
    });
    await waitFor(() => expect(importButton().hasAttribute("disabled")).toBe(false));
    await act(async () => {
      fireEvent.click(importButton());
    });
    await waitFor(() => expect(liveRegion().textContent).toContain("This format is not supported."));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("offers only a close button once the import is done", async () => {
    const importExternalStars = vi.fn<(raw: string) => StarImportOutcome>(() => ({
      ok: true,
      format: "csv",
      addedRepos: 2,
      updatedRepos: 1,
      newCollections: 3,
      addedTags: 4,
      skippedRows: 0,
    }));
    openDialog(makeStarManager(stateWith(), importExternalStars as never));
    const textarea = screen.getByLabelText("Or paste the content here");
    await act(async () => {
      fireEvent.change(textarea, { target: { value: CSV_EXPORT } });
    });
    await waitFor(() => expect(importButton().hasAttribute("disabled")).toBe(false));
    await act(async () => {
      fireEvent.click(importButton());
    });
    await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
    // The close button of the frame plus the one in the footer.
    expect(screen.getAllByRole("button", { name: "Close" }).length).toBe(2);
  });
});

describe("ImportStarsDialog: closing", () => {
  it("closes on Escape and gives the focus back to the opener", async () => {
    const onClose = vi.fn();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" data-testid="opener" onClick={() => setOpen(true)}>
            Open the import
          </button>
          {open && (
            <ImportStarsDialog
              tr={tr}
              locale="en"
              starManager={makeStarManager(stateWith())}
              onClose={() => {
                setOpen(false);
                onClose();
              }}
            />
          )}
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByTestId("opener");
    opener.focus();
    await act(async () => {
      fireEvent.click(opener);
    });
    expect(dialog()).toBeTruthy();

    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("closes on the Cancel button", async () => {
    const onClose = vi.fn();
    openDialog(makeStarManager(stateWith()), onClose);
    await act(async () => {
      fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    });
    expect(onClose).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// ReleaseRadarPanel
// ---------------------------------------------------------------------------

const DAY = 86_400_000;

function radarItem(patch: Partial<ReleaseRadarItem> = {}): ReleaseRadarItem {
  return {
    fullName: "acme/one",
    tagName: "v2.0.0",
    name: "Release v2.0.0",
    publishedAt: new Date(Date.now() - DAY).toISOString(),
    url: "https://github.com/acme/one/releases/tag/v2.0.0",
    isPrerelease: false,
    previousTag: "v1.0.0",
    impact: "major",
    isMajorVersion: false,
    hasBreakingChanges: false,
    excerpt: "",
    isNewSinceLastCheck: false,
    ...patch,
  };
}

function radarState(items: readonly ReleaseRadarItem[]): ReleaseRadarState {
  return {
    items: [...items],
    seen: { "acme/one": { lastSeenTag: "v2.0.0", previousTag: "v1.0.0" } },
    lastCheckedAt: new Date(Date.now() - 2 * DAY).toISOString(),
  };
}

function renderRadar(patch: Partial<ComponentProps<typeof ReleaseRadarPanel>> = {}) {
  const items = patch.items ?? [radarItem()];
  return render(
    <ReleaseRadarPanel
      tr={tr}
      locale="en"
      radar={radarState(items)}
      items={items}
      scanning={false}
      report={null}
      onScan={vi.fn()}
      onOpen={vi.fn()}
      {...patch}
    />,
  );
}

describe("ReleaseRadarPanel: impact tiers", () => {
  it("renders every release with the tier it belongs to", () => {
    const items = [
      radarItem({ fullName: "acme/breaking", impact: "major", hasBreakingChanges: true }),
      radarItem({ fullName: "acme/major", impact: "major", isMajorVersion: true }),
      radarItem({ fullName: "acme/minor", impact: "minor" }),
      radarItem({ fullName: "acme/patch", impact: "patch" }),
      radarItem({ fullName: "acme/pre", impact: "prerelease" }),
      radarItem({ fullName: "acme/first", impact: "initial" }),
    ];
    renderRadar({ items, radar: radarState(items) });
    const tiers = screen
      .getAllByTestId("library-release")
      .map((row) => row.getAttribute("data-tier"));
    expect(tiers).toEqual(["breaking", "major", "minor", "patch", "initial", "prerelease"]);
  });

  it("names each tier in the badge", () => {
    const items = [
      radarItem({ fullName: "acme/minor", impact: "minor" }),
      radarItem({ fullName: "acme/pre", impact: "prerelease" }),
      radarItem({ fullName: "acme/first", impact: "initial" }),
    ];
    renderRadar({ items, radar: radarState(items) });
    const badges = screen.getAllByTestId("library-release").map((row) => row.textContent ?? "");
    expect(badges[0]).toContain("Minor");
    expect(badges[1]).toContain("First seen");
    expect(badges[2]).toContain("Pre-release");
  });

  it("shows the breaking badge next to a major release with breaking changes", () => {
    const items = [radarItem({ fullName: "acme/both", impact: "major", hasBreakingChanges: true })];
    renderRadar({ items, radar: radarState(items) });
    const row = screen.getByTestId("library-release");
    expect(row.getAttribute("data-tier")).toBe("breaking");
    expect(row.textContent).toContain("Breaking");
    expect(row.textContent).toContain("Major");
  });
});

describe("ReleaseRadarPanel: filters", () => {
  const items = [
    radarItem({ fullName: "acme/breaking", impact: "major", hasBreakingChanges: true }),
    radarItem({ fullName: "acme/major", impact: "major", isMajorVersion: true }),
    radarItem({
      fullName: "acme/old-minor",
      impact: "minor",
      publishedAt: new Date(Date.now() - 40 * DAY).toISOString(),
    }),
    radarItem({ fullName: "acme/new-patch", impact: "patch" }),
  ];

  it("shows every release with the All filter", () => {
    renderRadar({ items, radar: radarState(items) });
    expect(screen.getAllByTestId("library-release")).toHaveLength(4);
  });

  it("keeps only breaking and major releases with the impact filter", async () => {
    renderRadar({ items, radar: radarState(items) });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Breaking & major" }));
    });
    const repos = screen
      .getAllByTestId("library-release")
      .map((row) => row.getAttribute("data-repo"));
    expect(repos).toEqual(["acme/breaking", "acme/major"]);
  });

  it("keeps only the last 14 days with the recent filter", async () => {
    renderRadar({ items, radar: radarState(items) });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Last 14 days" }));
    });
    const repos = screen
      .getAllByTestId("library-release")
      .map((row) => row.getAttribute("data-repo"));
    expect(repos).not.toContain("acme/old-minor");
    expect(repos).toContain("acme/new-patch");
  });

  it("marks the active filter with aria-pressed", async () => {
    renderRadar({ items, radar: radarState(items) });
    const all = screen.getByRole("button", { name: "All" });
    expect(all.getAttribute("aria-pressed")).toBe("true");
    const major = screen.getByRole("button", { name: "Breaking & major" });
    await act(async () => {
      fireEvent.click(major);
    });
    expect(major.getAttribute("aria-pressed")).toBe("true");
    expect(all.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("ReleaseRadarPanel: empty states", () => {
  it("offers a scan when the radar is empty", async () => {
    const onScan = vi.fn();
    renderRadar({ items: [], radar: { items: [], seen: {} }, onScan });
    expect(screen.getByText("No releases on the radar")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Scan for new releases" }));
    });
    expect(onScan).toHaveBeenCalled();
  });

  it("says that no release matches the filter", () => {
    renderRadar({ items: [], radar: { items: [radarItem()], seen: {} } });
    expect(screen.getByText("No releases match this filter")).toBeTruthy();
  });

  it("keeps the scan button out of the way in read-only mode", () => {
    renderRadar({ items: [], radar: { items: [], seen: {} }, onScan: undefined });
    const fieldset = document.querySelector("fieldset");
    expect(fieldset?.hasAttribute("disabled")).toBe(true);
    expect(fieldset?.getAttribute("title")).toBe("Editing is unavailable here");
  });
});

describe("ReleaseRadarPanel: scanning", () => {
  it("triggers a scan from the header button", async () => {
    const onScan = vi.fn();
    const items = [radarItem()];
    renderRadar({ items, radar: radarState(items), onScan });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Scan for new releases" }));
    });
    expect(onScan).toHaveBeenCalled();
  });

  it("disables the scan button while a scan is running", () => {
    const items = [radarItem()];
    renderRadar({ items, radar: radarState(items), scanning: true });
    const button = screen.getByRole("button", { name: "Scanning…" });
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  it("reports the result of the last scan", () => {
    const items = [radarItem()];
    renderRadar({
      items,
      radar: radarState(items),
      report: {
        items,
        notable: [],
        checkedRepos: 5,
        stopped: null,
        errors: [],
        skippedRepos: 2,
      },
    });
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Found 1 releases in 5 repositories.");
    expect(status.textContent).toContain("2 are left for the next scan.");
  });

  it("reports a failed scan", () => {
    const items = [radarItem()];
    renderRadar({ items, radar: radarState(items), report: "failed" });
    expect(screen.getByRole("status").textContent).toContain("The scan failed.");
  });

  it("shows when the radar was checked last and how many repositories it knows", () => {
    const items = [radarItem()];
    renderRadar({ items, radar: radarState(items) });
    const text = document.body.textContent ?? "";
    expect(text).toContain("Checked");
    expect(text).toContain("1 repositories checked");
  });
});

describe("ReleaseRadarPanel: the release rows", () => {
  it("opens the repository when its name is clicked", async () => {
    const onOpen = vi.fn();
    const items = [radarItem()];
    renderRadar({ items, radar: radarState(items), onOpen });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "acme/one" }));
    });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("acme/one");
  });

  it("renders the excerpt as inline code and bold text", () => {
    const items = [radarItem({ excerpt: "Run " + TICK + "pnpm install" + TICK + " for **fast** setups" })];
    renderRadar({ items, radar: radarState(items) });
    const row = screen.getByTestId("library-release");
    expect(row.querySelector("code")?.textContent).toBe("pnpm install");
    expect(row.querySelector("strong")?.textContent).toBe("fast");
  });

  it("falls back to a fixed line when there is no excerpt", () => {
    const items = [radarItem({ excerpt: "" })];
    renderRadar({ items, radar: radarState(items) });
    expect(screen.getByTestId("library-release").textContent).toContain("No release notes.");
  });

  it("marks a release that is new since the last check", () => {
    const items = [radarItem({ isNewSinceLastCheck: true })];
    renderRadar({ items, radar: radarState(items) });
    expect(screen.getByTestId("library-release").textContent).toContain("New");
  });

  it("gives every release-notes link an aria-label that contains its visible text", () => {
    const items = [radarItem({ fullName: "acme/one" }), radarItem({ fullName: "acme/two", tagName: "v3.0.0" })];
    const { container } = renderRadar({ items, radar: radarState(items) });
    const links = [...container.querySelectorAll("a")];
    expect(links.length).toBe(2);
    for (const link of links) {
      const label = link.getAttribute("aria-label") ?? "";
      const visible = (link.textContent ?? "").trim();
      expect(visible.length).toBeGreaterThan(0);
      // WCAG 2.5.3: the accessible name has to contain the visible label.
      expect(label).toContain(visible);
    }
  });

  it("names the repository and the tag in the link label", () => {
    const items = [radarItem({ fullName: "acme/one", tagName: "v2.0.0" })];
    renderRadar({ items, radar: radarState(items) });
    const link = document.querySelector("a");
    expect(link?.getAttribute("aria-label")).toContain("acme/one");
    expect(link?.getAttribute("aria-label")).toContain("v2.0.0");
  });
});
