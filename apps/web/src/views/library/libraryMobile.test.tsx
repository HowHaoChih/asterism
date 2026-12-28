// @vitest-environment happy-dom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LIBRARY_MOBILE_COPY } from "./mobileStrings";
import { addTags, TagTokenInput } from "./TagTokenInput";

const copy = LIBRARY_MOBILE_COPY.en;

afterEach(cleanup);

describe("addTags", () => {
  it("splits on every separator, drops repeats and stops at the limit", () => {
    expect(addTags(["cli"], "#ai, cli，工具、web extra", 4)).toEqual({
      tags: ["cli", "ai", "工具", "web"],
      rest: ["extra"],
    });
  });
});

describe("TagTokenInput", () => {
  function Harness() {
    const [state, setState] = useState({ tags: ["cli"], draft: "" });
    return (
      <TagTokenInput
        copy={copy}
        tags={state.tags}
        draft={state.draft}
        limit={6}
        onChange={(tags, draft) => setState({ tags, draft })}
      />
    );
  }
  const tokens = () => screen.queryAllByRole("button").map((button) => button.textContent);

  it("turns typed words into tokens and removes them again", () => {
    render(<Harness />);
    const field = screen.getByRole("textbox", { name: copy.addTag }) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "ai," } });
    fireEvent.change(field, { target: { value: "web " } });
    expect(tokens()).toEqual(["#cli", "#ai", "#web"]);
    expect(field.value).toBe("");
    // The focus goes on to the token that moved up, and from the last one to the field.
    fireEvent.click(screen.getByRole("button", { name: copy.removeTag("ai") }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: copy.removeTag("web") }));
    fireEvent.click(screen.getByRole("button", { name: copy.removeTag("web") }));
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "web " } });
    fireEvent.keyDown(field, { key: "Backspace" });
    expect(tokens()).toEqual(["#cli"]);
  });
});

describe("TagTokenInput limits", () => {
  function Harness() {
    const [state, setState] = useState({ tags: ["cli"], draft: "" });
    return (
      <TagTokenInput
        copy={copy}
        tags={state.tags}
        draft={state.draft}
        limit={2}
        onChange={(tags, draft) => setState({ tags, draft })}
      />
    );
  }

  it("leaves a word being composed alone, and keeps what no longer fits", () => {
    render(<Harness />);
    const field = screen.getByRole("textbox", { name: copy.addTag }) as HTMLInputElement;
    fireEvent.input(field, { target: { value: "ni hao" }, isComposing: true });
    expect(field.value).toBe("ni hao");
    expect(screen.queryAllByRole("button")).toHaveLength(1);
    fireEvent.change(field, { target: { value: "ai web " } });
    expect(screen.queryAllByRole("button")).toHaveLength(2);
    expect(field.value.trim()).toBe("web");
    expect(screen.getByRole("status").textContent).toBe(copy.tagLimit(2));
  });
});

describe("LIBRARY_MOBILE_COPY", () => {
  it("has every word in all five languages", () => {
    const keys = Object.keys(copy).sort();
    for (const words of Object.values(LIBRARY_MOBILE_COPY)) {
      expect(Object.keys(words).sort()).toEqual(keys);
    }
  });
});
