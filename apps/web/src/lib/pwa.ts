import { isTauriRuntime } from "../adapters/tauri";

const copy = {
  en: { update: "A new version is available. Reload" },
  "zh-TW": { update: "有新版可用，點此重新載入" },
  "zh-CN": { update: "有新版本可用，点击此处重新加载" },
  ja: { update: "新しいバージョンがあります。再読み込み" },
  ko: { update: "새 버전을 사용할 수 있습니다. 다시 불러오기" },
};

export function canRegisterPwa(location: Pick<Location, "protocol" | "hostname">, tauri: boolean): boolean {
  return !tauri && location.hostname !== "tauri.localhost" &&
    (location.protocol === "https:" || (location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname)));
}

export function registerPwa(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator) || !canRegisterPwa(location, isTauriRuntime())) return;
  let refreshing = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) location.reload();
  });
  void navigator.serviceWorker.register(new URL("./sw.js", document.baseURI)).then((registration) => {
    const notify = () => {
      if (!registration.waiting || !navigator.serviceWorker.controller || document.getElementById("pwa-update")) return;
      const button = document.createElement("button");
      button.id = "pwa-update";
      const locale = document.documentElement.lang as keyof typeof copy;
      button.textContent = (copy[locale] ?? copy.en).update;
      button.setAttribute("type", "button");
      button.setAttribute("aria-live", "polite");
      Object.assign(button.style, { position: "fixed", bottom: "1rem", right: "1rem", zIndex: "9999", padding: "0.75rem 1rem", borderRadius: "0.75rem", border: "1px solid #f5b041", background: "#131720", color: "#fff", cursor: "pointer" });
      button.addEventListener("click", () => { refreshing = true; registration.waiting?.postMessage("SKIP_WAITING"); });
      document.body.appendChild(button);
      window.dispatchEvent(new CustomEvent("asterism:pwa-update"));
    };
    notify();
    registration.addEventListener("updatefound", () => {
      registration.installing?.addEventListener("statechange", notify);
    });
  }).catch(() => { /* A failed registration must never prevent app startup. */ });
}
