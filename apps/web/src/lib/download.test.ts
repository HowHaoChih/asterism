import { describe, expect, it } from "vitest";
import { downloadTextFile } from "./download";

interface FakeAnchor {
  href: string;
  download: string;
  rel: string;
  style: { display: string };
  clicks: number;
  removed: boolean;
  click(): void;
  remove(): void;
}

function makeEnv() {
  const anchors: FakeAnchor[] = [];
  const appended: FakeAnchor[] = [];
  const revoked: string[] = [];
  const scheduled: Array<() => void> = [];

  const doc = {
    createElement: (): FakeAnchor => {
      const anchor: FakeAnchor = {
        href: "",
        download: "",
        rel: "",
        style: { display: "" },
        clicks: 0,
        removed: false,
        click() {
          anchor.clicks += 1;
        },
        remove() {
          anchor.removed = true;
        },
      };
      anchors.push(anchor);
      return anchor;
    },
    body: {
      appendChild: (node: FakeAnchor) => {
        appended.push(node);
        return node;
      },
    },
  };

  const urlApi = {
    createObjectURL: () => "blob:asterism/test",
    revokeObjectURL: (url: string) => {
      revoked.push(url);
    },
  };

  const schedule = (fn: () => void) => {
    scheduled.push(fn);
    return scheduled.length;
  };

  return { anchors, appended, revoked, scheduled, doc, urlApi, schedule };
}

describe("downloadTextFile", () => {
  it("mounts the anchor before clicking it", () => {
    const env = makeEnv();
    downloadTextFile({
      filename: "asterism-library-2026-12-22.md",
      content: "# digest",
      mimeType: "text/markdown;charset=utf-8",
      doc: env.doc as unknown as Document,
      urlApi: env.urlApi,
      schedule: env.schedule,
    });

    expect(env.appended).toHaveLength(1);
    expect(env.anchors[0].clicks).toBe(1);
    expect(env.anchors[0].download).toBe("asterism-library-2026-12-22.md");
    expect(env.anchors[0].href).toBe("blob:asterism/test");
  });

  it("revokes the object URL and removes the anchor only after the scheduled delay", () => {
    const env = makeEnv();
    downloadTextFile({
      filename: "a.md",
      content: "x",
      doc: env.doc as unknown as Document,
      urlApi: env.urlApi,
      schedule: env.schedule,
    });

    expect(env.revoked).toEqual([]);
    expect(env.anchors[0].removed).toBe(false);

    env.scheduled[0]();

    expect(env.revoked).toEqual(["blob:asterism/test"]);
    expect(env.anchors[0].removed).toBe(true);
  });
});
