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
    expect(addTags(["cli"], "#ai, cli，工具、web extra", 4)).toEqual(["cli", "ai", "工具", "web"]);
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
    fireEvent.change(field, { target: { value: "web" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(tokens()).toEqual(["#cli", "#ai", "#web"]);
    expect(field.value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: copy.removeTag("ai") }));
    fireEvent.keyDown(field, { key: "Backspace" });
    expect(tokens()).toEqual(["#cli"]);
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
