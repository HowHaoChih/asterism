import { useState } from "react";
import { discoverPrivateSyncGists, type DiscoveredPrivateSyncGist, type SupportedLocale } from "@asterism/core";
import { getGistStudioAccess } from "../store/gistStudioAccess";

const COPY: Record<SupportedLocale, { find: string; searching: string; empty: string; one: (time: string) => string; choose: string }> = {
  "zh-TW": { find: "尋找既有同步 Gist", searching: "正在尋找…", empty: "找不到既有的私有同步 Gist。", one: (time) => `已找到既有同步 Gist（上次更新：${time}）。請開啟同步工作室並檢視差異，再選擇拉取並合併。`, choose: "選用此 Gist" },
  "zh-CN": { find: "查找已有同步 Gist", searching: "正在查找…", empty: "未找到已有的私有同步 Gist。", one: (time) => `已找到已有同步 Gist（上次更新：${time}）。请打开同步工作室并查看差异，再选择拉取并合并。`, choose: "选用此 Gist" },
  en: { find: "Find existing sync Gists", searching: "Searching…", empty: "No existing private sync Gist was found.", one: (time) => `Existing sync Gist found (last updated ${time}). Open the sync studio to review changes, then choose Pull and merge.`, choose: "Use this Gist" },
  ja: { find: "既存の同期 Gist を検索", searching: "検索中…", empty: "既存の非公開同期 Gist は見つかりませんでした。", one: (time) => `既存の同期 Gist が見つかりました（最終更新：${time}）。同期スタジオで差分を確認してから「取得して統合」を選択してください。`, choose: "この Gist を選択" },
  ko: { find: "기존 동기화 Gist 찾기", searching: "검색 중…", empty: "기존 비공개 동기화 Gist를 찾지 못했습니다.", one: (time) => `기존 동기화 Gist를 찾았습니다(마지막 업데이트: ${time}). 동기화 스튜디오에서 변경 사항을 확인한 뒤 가져와 병합을 선택하세요.`, choose: "이 Gist 선택" },
};

async function discover() {
  const access = getGistStudioAccess();
  if (!access?.hasAuth) return [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const response = await access.http.request({
      url: String(input), method: "GET", headers: init?.headers ? Object.fromEntries(new Headers(init.headers).entries()) : {},
      timeoutMs: 15_000,
    });
    return new Response(response.text, { status: response.status, headers: response.headers });
  };
  return discoverPrivateSyncGists({ token: access.token, fetchImpl });
}

export function applyDiscoveredGist(id: string): boolean {
  const access = getGistStudioAccess();
  if (!access) return false;
  access.setState((prev) => ({
    ...prev,
    config: { ...prev.config, gistSync: { ...prev.config.gistSync, gistId: id } },
  }));
  return true;
}

export function GistDiscovery({ locale, onSelected, initial = [] }: {
  locale: SupportedLocale; onSelected?: (gist: DiscoveredPrivateSyncGist) => void;
  initial?: readonly DiscoveredPrivateSyncGist[];
}) {
  const copy = COPY[locale];
  const [rows, setRows] = useState<readonly DiscoveredPrivateSyncGist[]>(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const scan = async () => {
    setBusy(true); setMessage("");
    try {
      const found = await discover();
      setRows(found);
      if (found.length === 1) {
        applyDiscoveredGist(found[0].id);
        setMessage(copy.one(found[0].updatedAt ? new Date(found[0].updatedAt).toLocaleString(locale) : "—"));
        onSelected?.(found[0]);
      } else if (found.length === 0) setMessage(copy.empty);
    } catch {
      setMessage("");
    } finally { setBusy(false); }
  };
  const choose = (gist: DiscoveredPrivateSyncGist) => {
    if (applyDiscoveredGist(gist.id)) onSelected?.(gist);
  };
  return <div className="min-w-0 space-y-2">
    <button type="button" className="btn-secondary h-11 min-h-11 max-w-full whitespace-normal" disabled={busy || !getGistStudioAccess()?.hasAuth} onClick={() => void scan()}>
      {busy ? copy.searching : copy.find}
    </button>
    {message && <p role="status" className="m-0 break-words text-[12.5px]">{message}</p>}
    {rows.length > 1 && <ul className="m-0 grid min-w-0 list-none gap-2 p-0" aria-label={copy.find}>
      {rows.map((gist) => <li key={gist.id} className="min-w-0 rounded-lg border border-[var(--divider)] p-3">
        <p className="m-0 break-words text-[13px]">{gist.description || gist.filename}</p>
        <p className="m-0 break-all font-mono-code text-[12px] text-[var(--ink-muted)]">{gist.id}</p>
        <p className="m-0 text-[12px] text-[var(--ink-muted)]">{gist.updatedAt ? new Date(gist.updatedAt).toLocaleString(locale) : "—"}</p>
        <button type="button" className="btn-secondary mt-2 h-11 min-h-11 max-w-full whitespace-normal" onClick={() => choose(gist)}>{copy.choose}</button>
      </li>)}
    </ul>}
  </div>;
}
