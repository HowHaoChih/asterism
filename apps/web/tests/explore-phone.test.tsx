// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dampSwipe, swipeDecision } from "../src/hooks/useSwipeTriage";
import { ExploreFilterSheet, type SheetFilters } from "../src/views/explore/ExploreFilterSheet";
import { ExploreMoreSheet } from "../src/views/explore/ExploreMoreSheet";
import { ExploreThresholds } from "../src/views/explore/ExploreThresholds";
import { parseThreshold } from "../src/views/explore/thresholds";

afterEach(cleanup);

const FILTERS: SheetFilters = {
  sinceDays: 90,
  windowDays: 14,
  minTastemakers: 2,
  maxGemStars: 5000,
  trendingScope: "global",
  onlyNew: false,
  language: "",
};

function openFilters(value: Partial<SheetFilters> = {}, trending = false) {
  const onApply = vi.fn();
  const onClose = vi.fn();
  render(
    <ExploreFilterSheet
      locale="zh-TW"
      value={{ ...FILTERS, ...value }}
      trending={trending}
      defaultMaxGemStars={5000}
      newSignalCount={3}
      availableLanguages={["Go", "Rust"]}
      onApply={onApply}
      onClose={onClose}
    />,
  );
  return { onApply, onClose };
}

/** One change per key, like a keyboard. */
function type(field: HTMLInputElement, text: string) {
  fireEvent.change(field, { target: { value: "" } });
  for (let end = 1; end <= text.length; end += 1) {
    fireEvent.change(field, { target: { value: text.slice(0, end) } });
    expect(field.value).toBe(text.slice(0, end));
  }
}

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("filter sheet", () => {
  it("keeps 15 and 800 as typed and hands everything over at once", () => {
    const { onApply } = openFilters();
    type(field("共識至少"), "15");
    type(field("寶藏星數上限"), "800");
    press("30 天");
    fireEvent.click(screen.getByRole("switch", { name: "只看新訊號" }));
    fireEvent.change(screen.getByLabelText("程式語言"), { target: { value: "Rust" } });
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.submit(document.querySelector("form")!);
    expect(onApply.mock.calls).toEqual([
      [{ ...FILTERS, sinceDays: 30, minTastemakers: 15, maxGemStars: 800, onlyNew: true, language: "Rust" }],
    ]);
  });

  it("drops the draft on cancel", () => {
    const { onApply, onClose } = openFilters();
    type(field("共識至少"), "15");
    press("取消");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
  });

  it("explains a wrong number instead of changing it, but accepts an old one left alone", () => {
    const { onApply } = openFilters({ maxGemStars: 90_000 });
    type(field("共識視窗"), "999");
    fireEvent.submit(document.querySelector("form")!);
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("請輸入 1–180");
    expect(field("共識視窗").value).toBe("999");
    expect(document.activeElement).toBe(field("共識視窗"));
    type(field("共識視窗"), "30");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.submit(document.querySelector("form")!);
    expect(onApply).toHaveBeenCalledWith({ ...FILTERS, windowDays: 30, maxGemStars: 90_000 });
  });

  it("resets the draft only", () => {
    const { onApply } = openFilters({ sinceDays: 7, minTastemakers: 9, language: "Go" });
    press("重設");
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.submit(document.querySelector("form")!);
    expect(onApply).toHaveBeenCalledWith(FILTERS);
  });
});

describe("more sheet", () => {
  it("closes after an undo commits and says when there is nothing left", async () => {
    let commit!: (repo: string) => void;
    const pending = new Promise<string>((resolve) => { commit = resolve; });
    const onUndo = vi.fn().mockReturnValueOnce(pending).mockReturnValue(false);
    const onClose = vi.fn();
    render(<ExploreMoreSheet locale="zh-TW" onClose={onClose} onUndo={onUndo} />);
    const undo = screen.getByTestId("explore-undo-last");
    fireEvent.click(undo);
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { commit("example/repo"); });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(undo);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(undo.textContent).toContain("沒有可復原的操作");
  });
});

describe("desktop thresholds", () => {
  it("commits on Enter or blur and reverts on Escape", () => {
    const onStars = vi.fn();
    render(
      <ExploreThresholds
        locale="zh-TW"
        windowDays={14}
        onWindowDaysChange={vi.fn()}
        minTastemakers={2}
        onMinTastemakersChange={vi.fn()}
        maxGemStars={5000}
        onMaxGemStarsChange={onStars}
      />,
    );
    const stars = field("寶藏星數上限");
    type(stars, "800");
    fireEvent.keyDown(stars, { key: "Escape" });
    expect(stars.value).toBe("5000");
    type(stars, "800");
    expect(onStars).not.toHaveBeenCalled();
    fireEvent.keyDown(stars, { key: "Enter" });
    expect(onStars.mock.calls).toEqual([[800]]);
    type(stars, "8");
    fireEvent.blur(stars);
    expect(onStars).toHaveBeenCalledTimes(1);
    expect(stars.value).toBe("5000");
  });
});

describe("numbers and swipes", () => {
  it("reads finished numbers only", () => {
    expect(["15", " １５ ", "", "1", "21", "1.5", "-3"].map((text) => parseThreshold("minTastemakers", text)))
      .toEqual([15, 15, null, null, null, null, null]);
  });

  it("follows the finger, then resists without an end", () => {
    expect([dampSwipe(40), dampSwipe(-88)]).toEqual([40, -88]);
    expect(dampSwipe(200)).toBeGreaterThan(dampSwipe(120));
    expect(dampSwipe(5000)).toBeLessThan(144);
  });

  it("decides by distance or flick, and never against the last movement", () => {
    expect(swipeDecision(88, 0)).toBe("keep");
    expect(swipeDecision(-70, -0.9)).toBe("skip");
    expect(swipeDecision(70, 0.1)).toBeNull();
    expect(swipeDecision(40, 3)).toBeNull();
    expect(swipeDecision(120, -0.9)).toBeNull();
  });
});
