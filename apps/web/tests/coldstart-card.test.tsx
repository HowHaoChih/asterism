// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setColdStartBridge, type ColdStartBridge } from "../src/store/coldStartBridge";
import { listStarterPacks } from "../src/store/starterPacks";
import { ColdStartCard } from "../src/views/coldstart/ColdStartCard";
import { buildMiniConstellation, MINI_SIZE } from "../src/views/people/packConstellation";

afterEach(cleanup);

const packs = listStarterPacks("en");
const renderCard = () =>
  render(<ColdStartCard locale="en" githubLogin="" demoMode={false} onGoToSettings={() => undefined} />);

describe("Starter Pack cards", () => {
  it("shows up to five faces and the member count on every pack", () => {
    renderCard();
    for (const pack of packs) {
      const card = screen.getByTestId(`coldstart-pack-${pack.id}`);
      const stack = card.querySelector('[role="img"]')!;
      expect(stack.querySelectorAll("[data-avatar]")).toHaveLength(Math.min(5, pack.authors.length));
      expect(card.textContent).toContain(`${pack.authors.length} authors`);
    }
  });

  it("keeps every pack action secondary", () => {
    const { container } = renderCard();
    expect(container.querySelectorAll('[data-testid^="coldstart-pack-"] .btn-primary')).toHaveLength(0);
  });

  it("lists each curator with a 20px avatar, handle and note", () => {
    renderCard();
    const pack = packs[0];
    fireEvent.click(screen.getByTestId(`coldstart-pack-${pack.id}-preview`));
    const rows = screen.getByTestId(`coldstart-pack-${pack.id}-roster`).querySelectorAll("li");
    expect(rows).toHaveLength(pack.members.length);
    rows.forEach((row, i) => {
      const { login, note } = pack.members[i];
      expect(row.querySelector<HTMLElement>(`[data-avatar="${login}"]`)!.style.width).toBe("20px");
      expect(row.textContent).toContain(`@${login}`);
      expect(row.textContent).toContain(note);
    });
  });
});

describe("Starter Pack constellations", () => {
  const signs = packs.map((pack) => buildMiniConstellation(pack.id));

  it("depends on the id alone and never on chance", () => {
    const random = vi.spyOn(Math, "random");
    expect(packs.map((pack) => buildMiniConstellation(pack.id))).toEqual(signs);
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
  });

  it("gives all ten packs their own shape", () => {
    expect(packs).toHaveLength(10);
    expect(new Set(signs.map((sign) => JSON.stringify(sign.stars))).size).toBe(10);
  });

  it("draws six to eight separate stars inside the frame, all joined", () => {
    for (const { stars, lines } of signs) {
      expect(stars.length).toBeGreaterThanOrEqual(6);
      expect(stars.length).toBeLessThanOrEqual(8);
      expect(lines).toHaveLength(stars.length - 1);
      expect(new Set(lines.flat()).size).toBe(stars.length);
      stars.forEach((a, i) => {
        for (const n of [a.x, a.y]) {
          expect(n - a.r).toBeGreaterThan(0);
          expect(n + a.r).toBeLessThan(MINI_SIZE);
        }
        for (const b of stars.slice(i + 1)) {
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r + 2);
        }
      });
    }
  });

  it("does not offer to follow on GitHub while the Following switch is off", () => {
    const applyStarterPack = vi.fn(() => true);
    setColdStartBridge({ applyStarterPack } as unknown as ColdStartBridge);
    render(
      <ColdStartCard
        locale="en"
        githubLogin="me"
        demoMode={false}
        followSyncEnabled={false}
        onGoToSettings={() => undefined}
      />,
    );
    const card = screen.getByTestId(`coldstart-pack-${packs[0].id}`);
    fireEvent.click(card.querySelector("button.btn-secondary")!);
    setColdStartBridge(null);
    expect(screen.queryByTestId("coldstart-pack-sync-github")).toBeNull();
    expect(applyStarterPack).toHaveBeenCalledWith(packs[0].id, { syncToGithub: false });
  });

  it("shows one amber star per card and lights up once the pack is applied", () => {
    const [pack, other] = packs;
    render(
      <ColdStartCard
        locale="en"
        githubLogin=""
        demoMode={false}
        trackedLogins={pack.authors}
        onGoToSettings={() => undefined}
      />,
    );
    const signOf = (id: string) => document.querySelector(`[data-constellation="${id}"]`)!;
    for (const { id } of packs) {
      expect(signOf(id).getAttribute("width")).toBe("72");
      expect(signOf(id).querySelectorAll('[data-star="amber"]')).toHaveLength(1);
    }
    expect(signOf(pack.id).hasAttribute("data-lit")).toBe(true);
    expect(signOf(other.id).hasAttribute("data-lit")).toBe(false);
    expect(screen.getByTestId(`coldstart-pack-${pack.id}`).textContent).toContain("Added");
  });
});
