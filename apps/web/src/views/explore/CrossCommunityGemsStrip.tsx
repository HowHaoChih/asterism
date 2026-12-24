import { useState } from "react";
import type { SupportedLocale } from "@asterism/core";
import { lazyView } from "../../lib/lazyView";
import type { CrossCommunityGemsHostProps } from "./CrossCommunityGemsHost";
import { ExploreTool, type ToolTitle } from "./ExploreTool";

/** The panel and its engine only run once somebody opens the strip. */
const CrossCommunityGemsHost = lazyView(() =>
  import("./CrossCommunityGemsHost").then((m) => m.CrossCommunityGemsHost),
);

const TITLE: Record<SupportedLocale, ToolTitle> = {
  "zh-TW": { lead: "跨社群", name: "共振黑馬" },
  "zh-CN": { lead: "跨社群", name: "共振黑马" },
  en: { lead: "Cross-community ", name: "gems" },
  ja: { lead: "コミュニティ横断の", name: "スター候補" },
  ko: { lead: "커뮤니티를 넘나드는 ", name: "스타 후보" },
};

/** The cross-community gems in the row above the list. */
export function CrossCommunityGemsStrip(props: CrossCommunityGemsHostProps) {
  const [open, setOpen] = useState(false);
  return (
    <ExploreTool
      locale={props.locale}
      testId="cross-community-gems"
      title={TITLE[props.locale]}
      open={open}
      onOpenChange={setOpen}
      placeholderClass="min-h-[320px]"
    >
      <CrossCommunityGemsHost
        {...props}
        onSelectCurator={(login) => {
          // The filtered list is right below, so the panel makes room for it.
          setOpen(false);
          props.onSelectCurator(login);
        }}
      />
    </ExploreTool>
  );
}
