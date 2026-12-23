// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  AvatarStack,
  UserAvatar,
  avatarTone,
  getGithubAvatarUrl,
} from "../src/components/UserAvatar";

afterEach(cleanup);

const img = (root: ParentNode) => root.querySelector("img");
const initial = (root: ParentNode) =>
  root.querySelector<HTMLElement>("[data-avatar]")!.dataset.initial;

describe("getGithubAvatarUrl", () => {
  it("asks for twice the display size, never below 64px, and escapes the login", () => {
    expect(getGithubAvatarUrl("octocat", 20)).toBe("https://github.com/octocat.png?size=64");
    expect(getGithubAvatarUrl("octocat", 40)).toBe("https://github.com/octocat.png?size=80");
    expect(getGithubAvatarUrl("a/../b", 20)).toBe("https://github.com/a%2F..%2Fb.png?size=64");
  });
});

describe("UserAvatar", () => {
  it("loads the public GitHub picture when no address is known", () => {
    const { container } = render(<UserAvatar login="octocat" size={20} />);
    const picture = img(container)!;
    expect(picture.getAttribute("src")).toBe("https://github.com/octocat.png?size=64");
    expect(picture.getAttribute("loading")).toBe("lazy");
    expect(picture.getAttribute("decoding")).toBe("async");
    expect(picture.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(picture.getAttribute("alt")).toBe("");
  });

  it("shows the monogram until the picture has loaded", () => {
    const { container } = render(<UserAvatar login="octocat" />);
    expect(initial(container)).toBe("O");
    expect(img(container)!.dataset.loaded).toBe("false");
    fireEvent.load(img(container)!);
    expect(img(container)!.dataset.loaded).toBe("true");
  });

  it("falls back from a dead address to GitHub, then to the monogram alone", () => {
    const { container } = render(
      <UserAvatar login="octocat" avatarUrl="https://avatars.example/dead.png" />,
    );
    expect(img(container)!.getAttribute("src")).toBe("https://avatars.example/dead.png");
    fireEvent.error(img(container)!);
    expect(img(container)!.getAttribute("src")).toContain("https://github.com/octocat.png");
    fireEvent.error(img(container)!);
    expect(img(container)).toBeNull();
    expect(initial(container)).toBe("O");
  });

  it("adds no text to the button around it, before and after the picture fails", () => {
    const { container, getByRole } = render(
      <button aria-label="@octocat: show">
        <UserAvatar login="@octocat" />
        <span>@octocat</span>
      </button>,
    );
    expect(getByRole("button").textContent).toBe("@octocat");
    fireEvent.error(img(container)!);
    expect(getByRole("button").textContent).toBe("@octocat");
    expect(initial(container)).toBe("O");
  });

  it("keeps a first character outside the BMP whole", () => {
    const { container } = render(<UserAvatar login="𝒜da" />);
    expect(initial(container)).toBe("𝒜");
  });

  it("ignores stored addresses that are not https", () => {
    const { container } = render(<UserAvatar login="octocat" avatarUrl="http://tracker.test/a.png" />);
    expect(img(container)!.getAttribute("src")).toContain("https://github.com/octocat.png");
  });

  it("starts over when the same instance is reused for another person", () => {
    const { container, rerender } = render(<UserAvatar login="gone" />);
    fireEvent.error(img(container)!);
    expect(img(container)).toBeNull();
    rerender(<UserAvatar login="octocat" />);
    expect(img(container)!.getAttribute("src")).toContain("/octocat.png");
    expect(img(container)!.dataset.loaded).toBe("false");
  });

  it("requests nothing for an empty login", () => {
    const { container } = render(<UserAvatar login="" />);
    expect(img(container)).toBeNull();
    expect(initial(container)).toBe("?");
  });

  it("gives a login one stable tone out of six", () => {
    const logins = Array.from({ length: 200 }, (_, i) => `user-${i}`);
    expect(new Set(logins.map(avatarTone))).toEqual(new Set([1, 2, 3, 4, 5, 6]));
    expect(avatarTone("Octocat")).toBe(avatarTone("octocat"));
  });
});

describe("AvatarStack", () => {
  const people = ["ada", "bob", "cyd", "dan", "eve"].map((login) => ({ login }));

  it("shows max faces, counts the rest and names everybody", () => {
    const { container, getByRole } = render(<AvatarStack items={people} max={3} />);
    expect(container.querySelectorAll("img")).toHaveLength(3);
    expect(container.textContent).toContain("+2");
    expect(getByRole("img").getAttribute("aria-label")).toBe("@ada, @bob, @cyd, @dan, @eve");
  });

  it("omits the counter when everybody fits and renders nothing when empty", () => {
    const { container, rerender } = render(<AvatarStack items={people.slice(0, 3)} />);
    expect(container.textContent).not.toContain("+");
    rerender(<AvatarStack items={[]} />);
    expect(container.innerHTML).toBe("");
  });
});
