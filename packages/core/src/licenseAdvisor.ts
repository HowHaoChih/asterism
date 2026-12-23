/**
 * licenseAdvisor.ts
 *
 * P24-FEAT-LICENSE-COMPAT-OMP — 開源授權（SPDX）商業相容性分類與星標庫授權體檢引擎。
 *
 * 特性：
 *  - 零外部依賴、純本地、確定性（同一輸入永遠得到同一輸出）。
 *  - 辨識 45+ 常見 GitHub SPDX 授權代號，輸出商業友善分級與義務摘要。
 *  - 支援 SPDX 複合表達式（OR / AND）與常見大小寫、空白、後綴變體。
 *  - 內建 zh-TW / zh-CN / en / ja / ko 五語系文案（未知語系退回 en）。
 *
 * 免責聲明：輸出僅供工程篩選參考，非法律意見。
 */

export type LicenseTier =
  | "permissive"
  | "weak_copyleft"
  | "strong_copyleft"
  | "source_available"
  | "unknown";

export interface LicenseAssessment {
  rawInput: string | null;
  /** 正規化後的 SPDX 代號；無法辨識時為 "UNKNOWN"。 */
  normalizedSpdx: string;
  tier: LicenseTier;
  /** permissive / weak_copyleft 為 true；其餘為 false。 */
  commercialFriendly: boolean;
  requiresAttribution: boolean;
  requiresShareAlike: boolean;
  /** 網路服務條款（AGPL-3.0 / SSPL-1.0 等）。 */
  networkCopyleft: boolean;
  /** 本地化分級標籤。 */
  label: string;
  /** 本地化一句話工程摘要（含非法律意見聲明）。 */
  summary: string;
}

export interface PortfolioLicenseRepoInput {
  fullName: string;
  license?: string | null;
}

export interface PortfolioLicenseSummary {
  totalRepos: number;
  tierCounts: Record<LicenseTier, number>;
  topLicenses: Array<{ spdx: string; tier: LicenseTier; count: number; percentage: number }>;
  attentionRepos: Array<{ fullName: string; spdx: string; tier: "strong_copyleft" | "source_available" | "unknown" }>;
}

type SupportedLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

const SUPPORTED_LOCALES: readonly SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

interface LicenseFacts {
  tier: LicenseTier;
  attrib: boolean;
  shareAlike: boolean;
  network: boolean;
}

const P = (
  attrib: boolean,
  shareAlike = false,
  network = false,
): LicenseFacts => ({ tier: "permissive", attrib, shareAlike, network });

const W = (
  attrib = true,
  shareAlike = true,
  network = false,
): LicenseFacts => ({ tier: "weak_copyleft", attrib, shareAlike, network });

const S = (
  attrib = true,
  shareAlike = true,
  network = false,
): LicenseFacts => ({ tier: "strong_copyleft", attrib, shareAlike, network });

const SA = (
  attrib = true,
  network = false,
): LicenseFacts => ({ tier: "source_available", attrib, shareAlike: false, network });

/** 已知 SPDX 代號 → 事實表。鍵為正規化後的 canonical SPDX 代號。 */
const CANONICAL: Readonly<Record<string, LicenseFacts>> = {
  // ---- permissive ----
  MIT: P(true),
  "Apache-2.0": P(true),
  "BSD-2-Clause": P(true),
  "BSD-3-Clause": P(true),
  ISC: P(true),
  Unlicense: P(false),
  "CC0-1.0": P(false),
  Zlib: P(true),
  "0BSD": P(false),
  WTFPL: P(false),
  "BSL-1.0": P(true),
  PostgreSQL: P(true),
  "Python-2.0": P(true),
  "BlueOak-1.0.0": P(true),
  X11: P(true),
  curl: P(true),
  "Artistic-2.0": P(true),
  "MulanPSL-2.0": P(true),
  NCSA: P(true),
  Beerware: P(false),
  "Zlib-acknowledgement": P(true),

  // ---- weak copyleft ----
  "LGPL-2.1": W(),
  "LGPL-3.0": W(),
  "MPL-1.1": W(),
  "MPL-2.0": W(),
  "EPL-1.0": W(),
  "EPL-2.0": W(),
  "CDDL-1.0": W(),
  "EUPL-1.2": W(),
  "OSL-3.0": W(),
  "IPL-1.0": W(),
  "CPL-1.0": W(),
  "Ms-PL": W(),
  SISSL: W(),
  "APSL-2.0": W(),

  // ---- strong copyleft ----
  "GPL-2.0": S(),
  "GPL-3.0": S(),
  "AGPL-3.0": S(true, true, true),
  "CC-BY-SA-3.0": S(),
  "CC-BY-SA-4.0": S(),
  "GFDL-1.3": S(),
  "OSL-1.0": S(),
  "OSL-2.0": S(),
  "OSL-2.1": S(),

  // ---- source available（非開源） ----
  "BUSL-1.1": SA(true),
  "SSPL-1.0": SA(true, true),
  "Elastic-2.0": SA(true),
  "Commons-Clause": SA(true),
  "PolyForm-Small-Business-1.0.0": SA(true),
  "PolyForm-Noncommercial-1.0.0": SA(true),
  "PolyForm-SB-1.0.0": SA(true),
  "FSL-1.1-ALv2": SA(true),
  "FSL-1.1-MIT": SA(true),
  "FSL-1.2-MIT": SA(true),
};

/** 額外別名（key 為去除所有非英數字元後的小寫字串）。 */
const EXTRA_ALIASES: Readonly<Record<string, string>> = {
  // Boost Software License（注意：與 Business Source License 不同）
  boost: "BSL-1.0",
  boostsoftwarelicense10: "BSL-1.0",
  boostsoftwarelicense: "BSL-1.0",
  bsl: "BSL-1.0",
  bsl10: "BSL-1.0",
  // Business Source License（source available）
  busl: "BUSL-1.1",
  busl11: "BUSL-1.1",
  businesssourcelicense11: "BUSL-1.1",
  businesssource: "BUSL-1.1",
  // 常見家族別名
  apache2: "Apache-2.0",
  apache20: "Apache-2.0",
  apachelicense20: "Apache-2.0",
  apachelicense2: "Apache-2.0",
  apachev2: "Apache-2.0",
  mitlicense: "MIT",
  gpl2: "GPL-2.0",
  gpl20: "GPL-2.0",
  gplv2: "GPL-2.0",
  gpl3: "GPL-3.0",
  gpl30: "GPL-3.0",
  gplv3: "GPL-3.0",
  gnugeneralpubliclicensev2: "GPL-2.0",
  gnugeneralpubliclicensev3: "GPL-3.0",
  agpl3: "AGPL-3.0",
  agpl30: "AGPL-3.0",
  lgpl21: "LGPL-2.1",
  lgpl2: "LGPL-2.1",
  lgplv2: "LGPL-2.1",
  lgpl3: "LGPL-3.0",
  lgpl30: "LGPL-3.0",
  lgplv3: "LGPL-3.0",
  mpl2: "MPL-2.0",
  mpl20: "MPL-2.0",
  mozillapubliclicense20: "MPL-2.0",
  epl2: "EPL-2.0",
  epl20: "EPL-2.0",
  eclipsepubliclicense20: "EPL-2.0",
  eclipsepubliclicense10: "EPL-1.0",
  cddl10: "CDDL-1.0",
  commondevelopmentanddistributionlicense10: "CDDL-1.0",
  europeanunionpubliclicence12: "EUPL-1.2",
  europeanunionpubliclicense12: "EUPL-1.2",
  bsd: "BSD-3-Clause",
  bsd2: "BSD-2-Clause",
  bsd3: "BSD-3-Clause",
  cc0: "CC0-1.0",
  cc010: "CC0-1.0",
  ccby40: "CC-BY-4.0",
  ccbysa3: "CC-BY-SA-3.0",
  ccbysa4: "CC-BY-SA-4.0",
  sspl: "SSPL-1.0",
  sspl10: "SSPL-1.0",
  serversidepubliclicense: "SSPL-1.0",
  elastic20: "Elastic-2.0",
  elasticlicense20: "Elastic-2.0",
  theunlicense: "Unlicense",
  zliblicense: "Zlib",
  zlibacknowledgement: "Zlib-acknowledgement",
  python20: "Python-2.0",
  postgresql: "PostgreSQL",
  postgresqllicense: "PostgreSQL",
  blueoak100: "BlueOak-1.0.0",
  artistic20: "Artistic-2.0",
  mulanpsl20: "MulanPSL-2.0",
  wtfpl: "WTFPL",
  "0bsd": "0BSD",
};

/** 移除所有非英數字元，讓 "Apache 2.0" / "apache-2.0" 對應同一個 key。 */
function keyOf(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const ALIASES: Readonly<Record<string, string>> = (() => {
  const map: Record<string, string> = {};
  for (const canonical of Object.keys(CANONICAL)) {
    map[keyOf(canonical)] = canonical;
  }
  for (const [alias, canonical] of Object.entries(EXTRA_ALIASES)) {
    if (canonical in CANONICAL) map[alias] = canonical;
  }
  return map;
})();

const UNKNOWN_SPDX = "UNKNOWN";

/**
 * 把單一（未複合）授權字串正規化成 canonical SPDX 代號。
 * 無法辨識時回傳 null。
 */
function canonicalizeSingle(raw: string): string | null {
  const trimmed = raw.trim().replace(/^\((.*)\)$/, "$1").trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (lower === "noassertion" || lower === "none" || lower === "other" || lower === "unknown") {
    return null;
  }

  const key = keyOf(trimmed);
  if (!key) return null;

  const direct = ALIASES[key];
  if (direct) return direct;

  // SPDX "-only" / "-or-later" 後綴正規化（FSL-1.1-MIT 之類先被 direct 命中）。
  if (key.endsWith("only") || key.endsWith("orlater")) {
    const base = key.replace(/only$/, "").replace(/orlater$/, "");
    const hit = ALIASES[base];
    if (hit) return hit;
  }

  return null;
}

interface PartAssessment {
  spdx: string;
  facts: LicenseFacts;
}

function assessPart(raw: string): PartAssessment {
  const canonical = canonicalizeSingle(raw);
  if (!canonical) {
    return {
      spdx: UNKNOWN_SPDX,
      facts: { tier: "unknown", attrib: false, shareAlike: false, network: false },
    };
  }
  return { spdx: canonical, facts: CANONICAL[canonical] };
}

/** 友善度排序（越小越友善）；用於 OR 複合表達式取寬鬆側。 */
const FRIENDLINESS: Record<LicenseTier, number> = {
  permissive: 0,
  weak_copyleft: 1,
  strong_copyleft: 2,
  source_available: 3,
  unknown: 4,
};

/** 約束嚴格度排序（越大越嚴格）；用於 AND 複合表達式取嚴格側。 */
const STRICTNESS: Record<LicenseTier, number> = {
  permissive: 0,
  weak_copyleft: 1,
  strong_copyleft: 2,
  source_available: 3,
  unknown: 4,
};

interface Expression {
  parts: string[];
  ops: Array<"OR" | "AND">;
}

function splitExpression(raw: string): Expression | null {
  const re = /\s+(OR|AND)\s+/gi;
  if (!re.test(raw)) return null;
  const parts: string[] = [];
  const ops: Array<"OR" | "AND"> = [];
  let last = 0;
  let match: RegExpExecArray | null;
  const scanner = /\s+(OR|AND)\s+/gi;
  while ((match = scanner.exec(raw)) !== null) {
    parts.push(raw.slice(last, match.index).trim());
    ops.push(match[1].toUpperCase() as "OR" | "AND");
    last = match.index + match[0].length;
  }
  parts.push(raw.slice(last).trim());
  return { parts, ops };
}

function mergeAnd(group: PartAssessment[]): PartAssessment {
  if (group.length === 1) return group[0];
  const hasUnknown = group.some((g) => g.facts.tier === "unknown");
  let strictest = group[0];
  for (const g of group) {
    if (STRICTNESS[g.facts.tier] > STRICTNESS[strictest.facts.tier]) strictest = g;
  }
  const merged: LicenseFacts = {
    tier: hasUnknown ? "unknown" : strictest.facts.tier,
    attrib: group.some((g) => g.facts.attrib),
    shareAlike: group.some((g) => g.facts.shareAlike),
    network: group.some((g) => g.facts.network),
  };
  return { spdx: strictest.spdx, facts: merged };
}

function mergeOr(groups: PartAssessment[]): PartAssessment {
  let best = groups[0];
  for (const g of groups) {
    if (FRIENDLINESS[g.facts.tier] < FRIENDLINESS[best.facts.tier]) best = g;
  }
  return best;
}

/** 內部：取得授權字串的 tier 與義務旗標（支援複合表達式）。 */
function resolveFacts(raw?: string | null): { spdx: string; facts: LicenseFacts } {
  if (typeof raw !== "string") {
    return {
      spdx: UNKNOWN_SPDX,
      facts: { tier: "unknown", attrib: false, shareAlike: false, network: false },
    };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      spdx: UNKNOWN_SPDX,
      facts: { tier: "unknown", attrib: false, shareAlike: false, network: false },
    };
  }

  const expression = splitExpression(trimmed);
  if (!expression) {
    return assessPart(trimmed);
  }

  // AND 優先於 OR：先依 OR 切出群組，群組內以 AND 合併。
  const groups: PartAssessment[] = [];
  let current: PartAssessment[] = [];
  const parts = expression.parts.map((p) => assessPart(p));
  for (let i = 0; i < parts.length; i += 1) {
    current.push(parts[i]);
    const op = expression.ops[i];
    if (op === "OR" || i === expression.ops.length) {
      groups.push(mergeAnd(current));
      current = [];
    }
  }
  return mergeOr(groups);
}

/** 將任意授權字串（含複合表達式）正規化為單一 canonical SPDX 代號。 */
export function normalizeLicenseId(raw?: string | null): string {
  return resolveFacts(raw).spdx;
}

interface TierCopy {
  label: string;
  summary: string;
  disclaimer: string;
}

const COPY: Readonly<Record<SupportedLocale, Readonly<Record<LicenseTier, TierCopy>>>> = {
  "zh-TW": {
    permissive: {
      label: "寬鬆授權",
      summary: "寬鬆授權，商業導入障礙低，通常僅需保留授權聲明與著作權標示。",
      disclaimer: "（僅供工程篩選參考，非法律意見。）",
    },
    weak_copyleft: {
      label: "弱傳染 Copyleft",
      summary: "弱傳染授權：可與專有程式碼一同散布，但被修改的檔案須維持相同授權。",
      disclaimer: "（僅供工程篩選參考，非法律意見。）",
    },
    strong_copyleft: {
      label: "強傳染 Copyleft",
      summary: "強傳染授權：散布或以網路服務提供時，會觸發提供對應原始碼的義務。",
      disclaimer: "（僅供工程篩選參考，非法律意見。）",
    },
    source_available: {
      label: "原始碼可用（非開源）",
      summary: "原始碼可用但非開源：商業使用可能受限，且不得將原始碼作為競爭性服務提供。",
      disclaimer: "（僅供工程篩選參考，非法律意見。）",
    },
    unknown: {
      label: "未知授權",
      summary: "無法辨識的 SPDX 授權代號；商業使用前請人工確認此儲存庫的授權條款。",
      disclaimer: "（僅供工程篩選參考，非法律意見。）",
    },
  },
  "zh-CN": {
    permissive: {
      label: "宽松授权",
      summary: "宽松授权，商业引入门槛低，通常仅需保留许可声明与著作权标示。",
      disclaimer: "（仅供工程筛选参考，非法律意见。）",
    },
    weak_copyleft: {
      label: "弱 Copyleft",
      summary: "弱 Copyleft 授权：可与专有代码一同分发，但被修改的文件须维持相同许可。",
      disclaimer: "（仅供工程筛选参考，非法律意见。）",
    },
    strong_copyleft: {
      label: "强 Copyleft",
      summary: "强 Copyleft 授权：分发或以网络服务提供时，会触发提供对应源码的义务。",
      disclaimer: "（仅供工程筛选参考，非法律意见。）",
    },
    source_available: {
      label: "源码可用（非开源）",
      summary: "源码可用但非开源：商业使用可能受限，且不得将源码作为竞争性服务提供。",
      disclaimer: "（仅供工程筛选参考，非法律意见。）",
    },
    unknown: {
      label: "未知授权",
      summary: "无法识别的 SPDX 许可证标识；商业使用前请人工确认该仓库的许可条款。",
      disclaimer: "（仅供工程筛选参考，非法律意见。）",
    },
  },
  en: {
    permissive: {
      label: "Permissive",
      summary: "Permissive license with low commercial friction; typically only attribution obligations remain.",
      disclaimer: "(For engineering screening only; not legal advice.)",
    },
    weak_copyleft: {
      label: "Weak Copyleft",
      summary: "Weak copyleft: linkable into proprietary products, but modified files must stay under the same license.",
      disclaimer: "(For engineering screening only; not legal advice.)",
    },
    strong_copyleft: {
      label: "Strong Copyleft",
      summary: "Strong copyleft: distributing the work or offering it as a network service triggers source-disclosure obligations.",
      disclaimer: "(For engineering screening only; not legal advice.)",
    },
    source_available: {
      label: "Source Available",
      summary: "Source available but not open source: commercial use may be restricted and the source may not be offered as a competing service.",
      disclaimer: "(For engineering screening only; not legal advice.)",
    },
    unknown: {
      label: "Unknown License",
      summary: "No recognizable SPDX license identifier; confirm the repository's license manually before commercial use.",
      disclaimer: "(For engineering screening only; not legal advice.)",
    },
  },
  ja: {
    permissive: {
      label: "パーミッシブ",
      summary: "パーミッシブライセンスで、商用利用の障壁は低く、通常は帰属表示のみが必要です。",
      disclaimer: "（技術選定の参考のみであり、法的助言ではありません。）",
    },
    weak_copyleft: {
      label: "弱いコピーレフト",
      summary: "弱いコピーレフト：プロプライetary製品と組み合わせ可能ですが、変更したファイルは同じライセンスで提供が必要です。",
      disclaimer: "（技術選定の参考のみであり、法的助言ではありません。）",
    },
    strong_copyleft: {
      label: "強いコピーレフト",
      summary: "強いコピーレフト：配布またはネットワークサービスとして提供するとソースコード開示の義務が発生します。",
      disclaimer: "（技術選定の参考のみであり、法的助言ではありません。）",
    },
    source_available: {
      label: "ソース利用可能（オープンソースではない）",
      summary: "ソース利用可能ですがオープンソースではありません：商用利用が制限される場合があり、ソースを競合サービスとして提供できません。",
      disclaimer: "（技術選定の参考のみであり、法的助言ではありません。）",
    },
    unknown: {
      label: "不明なライセンス",
      summary: "認識できる SPDX ライセンス識別子がありません。商用利用前にリポジトリのライセンスを手動で確認してください。",
      disclaimer: "（技術選定の参考のみであり、法的助言ではありません。）",
    },
  },
  ko: {
    permissive: {
      label: "퍼미시브",
      summary: "퍼미시브 라이선스로 상업적 도입 장벽이 낮고, 일반적으로 저작자 표시만 필요합니다.",
      disclaimer: "(엔지니어링 선별 참고용이며, 법률 자문이 아닙니다.)",
    },
    weak_copyleft: {
      label: "약한 카피레프트",
      summary: "약한 카피레프트: 독점 코드와 함께 배포할 수 있지만 수정된 파일은 동일 라이선스를 유지해야 합니다.",
      disclaimer: "(엔지니어링 선별 참고용이며, 법률 자문이 아닙니다.)",
    },
    strong_copyleft: {
      label: "강한 카피레프트",
      summary: "강한 카피레프트: 배포하거나 네트워크 서비스로 제공하면 소스 코드 공개 의무가 발생합니다.",
      disclaimer: "(엔지니어링 선별 참고용이며, 법률 자문이 아닙니다.)",
    },
    source_available: {
      label: "소스 이용 가능 (오픈 소스 아님)",
      summary: "소스는 이용 가능하지만 오픈 소스가 아닙니다: 상업적 이용이 제한될 수 있으며 소스를 경쟁 서비스로 제공할 수 없습니다.",
      disclaimer: "(엔지니어링 선별 참고용이며, 법률 자문이 아닙니다.)",
    },
    unknown: {
      label: "알 수 없는 라이선스",
      summary: "식별 가능한 SPDX 라이선스 식별자가 없습니다. 상업적 이용 전에 저장소 라이선스를 수동으로 확인하세요.",
      disclaimer: "(엔지니어링 선별 참고용이며, 법률 자문이 아닙니다.)",
    },
  },
};

function resolveLocale(locale?: string | null): SupportedLocale {
  if (typeof locale !== "string") return "en";
  const l = locale.trim().replace(/_/g, "-").toLowerCase();
  if (!l) return "en";
  if (l === "zh-tw" || l === "zh-hant" || l.startsWith("zh-hant-") || l === "zh-hk" || l === "zh-mo") {
    return "zh-TW";
  }
  if (l === "zh-cn" || l === "zh-hans" || l.startsWith("zh-hans-") || l === "zh-sg" || l === "zh") {
    return "zh-CN";
  }
  if (l === "en" || l.startsWith("en-")) return "en";
  if (l === "ja" || l.startsWith("ja-")) return "ja";
  if (l === "ko" || l.startsWith("ko-")) return "ko";
  return "en";
}

/** 評估單一授權字串（含複合表達式），輸出分級、義務與本地化文案。 */
export function assessLicense(raw?: string | null, locale?: string): LicenseAssessment {
  const resolved = resolveFacts(raw);
  const lang = resolveLocale(locale);
  const copy = COPY[lang][resolved.facts.tier];
  const commercialFriendly = resolved.facts.tier === "permissive" || resolved.facts.tier === "weak_copyleft";

  return {
    rawInput: typeof raw === "string" ? raw : null,
    normalizedSpdx: resolved.spdx,
    tier: resolved.facts.tier,
    commercialFriendly,
    requiresAttribution: resolved.facts.attrib,
    requiresShareAlike: resolved.facts.shareAlike,
    networkCopyleft: resolved.facts.network,
    label: copy.label,
    summary: `${copy.summary} [${resolved.spdx}] ${copy.disclaimer}`,
  };
}

/** 彙整整座星標庫的授權分佈、商用風險與需留意清單。 */
export function summarizePortfolioLicenses(
  repos: readonly PortfolioLicenseRepoInput[],
  locale?: string,
): PortfolioLicenseSummary {
  const tierCounts: Record<LicenseTier, number> = {
    permissive: 0,
    weak_copyleft: 0,
    strong_copyleft: 0,
    source_available: 0,
    unknown: 0,
  };

  const seen = new Set<string>();
  const licenseCounts = new Map<string, { tier: LicenseTier; count: number }>();
  const attentionRepos: PortfolioLicenseSummary["attentionRepos"] = [];

  const list = Array.isArray(repos) ? repos : [];
  for (const repo of list) {
    if (!repo || typeof repo.fullName !== "string") continue;
    const key = repo.fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const assessment = assessLicense(repo.license ?? null, locale);
    tierCounts[assessment.tier] += 1;

    const bucket = licenseCounts.get(assessment.normalizedSpdx);
    if (bucket) bucket.count += 1;
    else licenseCounts.set(assessment.normalizedSpdx, { tier: assessment.tier, count: 1 });

    if (
      assessment.tier === "strong_copyleft" ||
      assessment.tier === "source_available" ||
      assessment.tier === "unknown"
    ) {
      attentionRepos.push({
        fullName: repo.fullName,
        spdx: assessment.normalizedSpdx,
        tier: assessment.tier,
      });
    }
  }

  const totalRepos = seen.size;
  const topLicenses = Array.from(licenseCounts.entries())
    .map(([spdx, info]) => ({
      spdx,
      tier: info.tier,
      count: info.count,
      percentage: totalRepos > 0 ? Number(((info.count / totalRepos) * 100).toFixed(2)) : 0,
    }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.spdx.localeCompare(b.spdx)));

  attentionRepos.sort((a, b) => a.fullName.toLowerCase().localeCompare(b.fullName.toLowerCase()));

  return { totalRepos, tierCounts, topLicenses, attentionRepos };
}

export const LICENSE_ADVISOR_LOCALES = SUPPORTED_LOCALES;
