import type { SupportedLocale } from "@asterism/core";

// Short enough to sit alongside a section name at the largest reading size.
const en = {
  account: "GitHub account",
  syncStars: "Sync GitHub stars",
  appearance: "Appearance & language",
  back: "Back",
  linked: "Linked",
  syncing: "Syncing",
  theme: "Theme",
  system: "System",
  local: "Local",
  manual: "Manual setup / PAT",
};

export const SETTINGS_PHONE_COPY: Record<SupportedLocale, typeof en> = {
  en,
  "zh-TW": {
    syncStars: "同步 GitHub 星標",
    account: "GitHub 帳號", appearance: "外觀與語言", back: "返回", linked: "已連結", syncing: "同步中",
    theme: "主題", system: "跟隨系統", local: "本機", manual: "手動設定／PAT",
  },
  "zh-CN": {
    syncStars: "同步 GitHub 星标",
    account: "GitHub 账号", appearance: "外观与语言", back: "返回", linked: "已关联", syncing: "同步中",
    theme: "主题", system: "跟随系统", local: "本机", manual: "手动设置／PAT",
  },
  ja: {
    syncStars: "GitHub のスターを同期",
    account: "GitHub アカウント", appearance: "外観と言語", back: "戻る", linked: "連携済み", syncing: "同期中",
    theme: "テーマ", system: "システム", local: "ローカル", manual: "手動設定／PAT",
  },
  ko: {
    syncStars: "GitHub 스타 동기화",
    account: "GitHub 계정", appearance: "모양 및 언어", back: "뒤로", linked: "연결됨", syncing: "동기화 중",
    theme: "테마", system: "시스템", local: "로컬", manual: "수동 설정 / PAT",
  },
};
