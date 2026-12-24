/**
 * Third-party notices: the starred library as one `THIRD_PARTY_NOTICES` file, in Markdown or plain
 * text, grouped by license.
 *
 * Pure TypeScript: no DOM, no I/O, no clock. The file ends up in public repositories and releases,
 * which drives the rules:
 * - The same projects always render to the same bytes, whatever their order or the machine locale.
 * - A license is never guessed. An id that is not on the list below stays in the unknown group, next
 *   to what was reported. GitHub does not tell who holds the copyright, so the file says that those
 *   lines are missing instead of inventing them.
 * - The only links are `https://github.com/<owner>/<repo>`, built from a validated pair. Addresses in
 *   descriptions are dropped, and a homepage is named by its host only.
 * - Personal notes, tags and lists are no part of the input. Text that looks like a credential is
 *   replaced by the rules of every other public export.
 */
import { asAwesomeSentence, escapeAwesomeInline, publicLine, shortenPublicLine } from "./awesomeExport.ts";
import {
  awesomeReadmeRepoUrl,
  resolveAwesomeReadmeLanguage,
  type AwesomeReadmeLanguage,
} from "./awesomeReadmeGenerator.ts";
import { SECRET_PLACEHOLDER } from "./gistSync.ts";
import { normalizeSpdxId } from "./graphql.ts";
import { wellFormed } from "./textScan.ts";

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

export const LICENSE_NOTICE_FORMATS = ["markdown", "text"] as const;
export type LicenseNoticeFormat = (typeof LICENSE_NOTICE_FORMATS)[number];

/** `unknown` also holds known licenses that restrict the use, because both need a decision. */
export const LICENSE_NOTICE_CATEGORIES = ["permissive", "copyleft", "unknown"] as const;
export type LicenseNoticeCategory = (typeof LICENSE_NOTICE_CATEGORIES)[number];
export type LicenseNoticeFilter = "all" | LicenseNoticeCategory;

/** Projects in one file; the rest are counted, and the file says so. */
export const LICENSE_NOTICE_MAX_PROJECTS = 10_000;

export const LICENSE_NOTICE_FILENAMES: Readonly<Record<LicenseNoticeFormat, string>> = {
  markdown: "THIRD_PARTY_NOTICES.md",
  text: "THIRD_PARTY_NOTICES.txt",
};

/** A package of a manifest that was matched to the project. */
export interface LicenseNoticeDependency {
  name: string;
  /** Version or range, as written. */
  versionSpec?: string | null;
}

/** One starred repository. Fields that are not listed here are never read. */
export interface LicenseNoticeProjectInput {
  /** `owner/name`. Anything else is skipped. */
  fullName: string;
  /** SPDX id or expression. */
  license?: string | null;
  /** Name of the owner, shown when it says more than the login. */
  owner?: string | null;
  description?: string | null;
  homepage?: string | null;
  dependencies?: readonly LicenseNoticeDependency[] | null;
}

export interface LicenseNoticeProject {
  fullName: string;
  url: string;
  owner: string | null;
  description: string;
  /** Host name without a scheme. */
  homepage: string | null;
  /** Matched packages, as `name version`. */
  dependencies: string[];
  /** What was reported for a project of the unknown group; null when nothing was. */
  reportedLicense: string | null;
}

export interface LicenseNoticeText {
  /** `text` is the wording of the license without its copyright line; `summary` is a short notice. */
  kind: "text" | "summary";
  /** Always English, like the licenses themselves. */
  paragraphs: readonly string[];
}

export interface LicenseNoticeGroup {
  /** SPDX id or expression; null for the group of the unknown licenses. */
  id: string | null;
  /** Official name; empty for the unknown group, whose name depends on the language. */
  name: string;
  category: LicenseNoticeCategory;
  /** The source is public, but the license is not an open-source one. */
  restricted: boolean;
  notice: LicenseNoticeText | null;
  /** By name. */
  projects: LicenseNoticeProject[];
}

export interface LicenseNoticeSummary {
  total: number;
  /** Distinct licenses, without the unknown group. */
  licenses: number;
  categories: Record<LicenseNoticeCategory, number>;
  /** Left out because of the limit. */
  omitted: number;
  /** Entries without a valid `owner/name`. */
  skipped: number;
  /** Entries of a project that was already listed. */
  duplicates: number;
  /** Suspected credentials replaced or dropped. */
  masked: number;
}

export interface LicenseNoticeInventory {
  /** Largest group first; the unknown group is always last. */
  groups: LicenseNoticeGroup[];
  /** Always about the whole library, also in a filtered inventory. */
  summary: LicenseNoticeSummary;
  filter: LicenseNoticeFilter;
}

/* ------------------------------------------------------------------ *
 * Languages
 * ------------------------------------------------------------------ */

export interface LicenseNoticeLabels {
  title: string;
  intro: string;
  /** What the reader has to add by hand. */
  copyright: string;
  englishTexts: string;
  summary: string;
  license: string;
  spdxId: string;
  type: string;
  projects: string;
  total: string;
  categories: Record<LicenseNoticeCategory, string>;
  caution: string;
  copyleft: (count: number) => string;
  restricted: (count: number) => string;
  unrecognized: (count: number) => string;
  /** The library also has no license while a project is not synced, so this must not say "has none". */
  missing: (count: number) => string;
  noCaution: string;
  unknownGroup: string;
  unknownHint: string;
  /** For a known license without a notice of its own. */
  genericNotice: string;
  restrictedNotice: string;
  licenseText: string;
  reported: string;
  notReported: string;
  owner: string;
  homepage: string;
  usedAs: string;
  empty: string;
  partial: (category: string, shown: number, total: number) => string;
  omitted: (count: number) => string;
  masked: (count: number) => string;
  /** Between a label and its value. */
  colon: string;
}

const LABELS: Readonly<Record<AwesomeReadmeLanguage, LicenseNoticeLabels>> = {
  "zh-TW": {
    title: "第三方授權聲明",
    intro: "星標庫中的專案，依 GitHub 回報的授權分組。這份文件是整理用的草稿，不是法律意見。",
    copyright:
      "GitHub 不提供著作權標示。發布前，請從各專案的授權檔補上著作權標示，並移除沒有實際使用的專案。",
    englishTexts: "授權文字與簡短聲明保留英文。",
    summary: "摘要",
    license: "授權",
    spdxId: "SPDX 代號",
    type: "類型",
    projects: "專案數",
    total: "合計",
    categories: { permissive: "寬鬆", copyleft: "Copyleft", unknown: "未知或其他" },
    caution: "使用前請確認",
    copyleft: (count) => `${count} 個專案採用 Copyleft 授權，散布時可能需要以相同授權提供原始碼。`,
    restricted: (count) => `${count} 個專案的授權限制用途，不屬於開源授權。`,
    unrecognized: (count) => `${count} 個專案回報的授權無法辨識，請閱讀專案的授權檔。`,
    missing: (count) => `${count} 個專案沒有授權資料：可能尚未同步、GitHub 無法辨識，或專案沒有授權。使用前請查看專案的授權檔；沒有授權就不代表允許使用。`,
    noCaution: "這份清單沒有 Copyleft 或未知授權。",
    unknownGroup: "未知授權",
    unknownHint: "這些專案沒有可確認的授權，因此無法提供聲明文字。",
    genericNotice: "散布時請附上各專案的授權檔與著作權標示。",
    restrictedNotice: "這個授權限制用途。使用或散布前，請先閱讀完整條款。",
    licenseText: "授權全文（不含著作權標示）",
    reported: "回報的授權",
    notReported: "沒有授權資料",
    owner: "擁有者",
    homepage: "網站",
    usedAs: "使用的套件",
    empty: "沒有可列出的專案。",
    partial: (category, shown, total) => `只包含「${category}」類型：${total} 個專案中的 ${shown} 個。`,
    omitted: (count) => `超過數量上限，另有 ${count} 個專案未列出。`,
    masked: (count) => `已遮蔽 ${count} 處疑似憑證的內容。`,
    colon: "：",
  },
  "zh-CN": {
    title: "第三方许可声明",
    intro: "星标库中的项目，按 GitHub 报告的许可证分组。这份文档是整理用的草稿，不是法律意见。",
    copyright:
      "GitHub 不提供版权声明。发布前，请从各项目的许可证文件补上版权声明，并移除没有实际使用的项目。",
    englishTexts: "许可证文本与简短声明保留英文。",
    summary: "摘要",
    license: "许可证",
    spdxId: "SPDX 标识",
    type: "类型",
    projects: "项目数",
    total: "合计",
    categories: { permissive: "宽松", copyleft: "Copyleft", unknown: "未知或其他" },
    caution: "使用前请确认",
    copyleft: (count) => `${count} 个项目采用 Copyleft 许可证，分发时可能需要以相同许可证提供源代码。`,
    restricted: (count) => `${count} 个项目的许可证限制用途，不属于开源许可证。`,
    unrecognized: (count) => `${count} 个项目报告的许可证无法识别，请阅读项目的许可证文件。`,
    missing: (count) => `${count} 个项目没有许可证数据：可能尚未同步、GitHub 无法识别，或项目没有许可证。使用前请查看项目的许可证文件；没有许可证就不代表允许使用。`,
    noCaution: "这份清单没有 Copyleft 或未知许可证。",
    unknownGroup: "未知许可证",
    unknownHint: "这些项目没有可确认的许可证，因此无法提供声明文本。",
    genericNotice: "分发时请附上各项目的许可证文件与版权声明。",
    restrictedNotice: "这个许可证限制用途。使用或分发前，请先阅读完整条款。",
    licenseText: "许可证全文（不含版权声明）",
    reported: "报告的许可证",
    notReported: "没有许可证数据",
    owner: "所有者",
    homepage: "网站",
    usedAs: "使用的包",
    empty: "没有可列出的项目。",
    partial: (category, shown, total) => `只包含“${category}”类型：${total} 个项目中的 ${shown} 个。`,
    omitted: (count) => `超过数量上限，另有 ${count} 个项目未列出。`,
    masked: (count) => `已遮蔽 ${count} 处疑似凭证的内容。`,
    colon: "：",
  },
  en: {
    title: "Third-party notices",
    intro:
      "Projects from a starred library, grouped by the license GitHub reports. This file is a working draft and not legal advice.",
    copyright:
      "GitHub does not report copyright lines. Before you publish this file, add them from the license file of each project and remove the projects you do not use.",
    englishTexts: "License texts and short notices are in English.",
    summary: "Summary",
    license: "License",
    spdxId: "SPDX id",
    type: "Type",
    projects: "Projects",
    total: "Total",
    categories: { permissive: "Permissive", copyleft: "Copyleft", unknown: "Unknown or other" },
    caution: "Check before use",
    copyleft: (count) =>
      `${count} ${count === 1 ? "project has" : "projects have"} a copyleft license. Distribution may require you to offer source code under the same license.`,
    restricted: (count) =>
      `${count} ${count === 1 ? "project has" : "projects have"} a license that restricts the use and is not an open-source license.`,
    unrecognized: (count) =>
      `${count} ${count === 1 ? "project reports a license" : "projects report licenses"} that could not be recognized. Read the license file of the project.`,
    missing: (count) =>
      `${count} ${count === 1 ? "project has" : "projects have"} no license data: it is not synced yet, GitHub could not recognize it, or there is no license. Read the license file before use, because without a license there is no permission.`,
    noCaution: "This list has no copyleft or unknown licenses.",
    unknownGroup: "Unknown license",
    unknownHint: "The license of these projects could not be confirmed, so there is no notice text for them.",
    genericNotice: "Distribute the license file and the copyright lines of each project with it.",
    restrictedNotice: "This license restricts the use. Read its full terms before you use or distribute the projects.",
    licenseText: "License text (without the copyright line)",
    reported: "Reported license",
    notReported: "No license data",
    owner: "Owner",
    homepage: "Website",
    usedAs: "Used as",
    empty: "There are no projects to list.",
    partial: (category, shown, total) => `Only the type “${category}”: ${shown} of ${total} projects.`,
    omitted: (count) =>
      `${count} more ${count === 1 ? "project is" : "projects are"} left out because of the size limit.`,
    masked: (count) => `${count} suspected ${count === 1 ? "credential" : "credentials"} masked.`,
    colon: ": ",
  },
  ja: {
    title: "サードパーティーライセンス表記",
    intro:
      "スター済みライブラリのプロジェクトを、GitHub が示すライセンスごとにまとめました。作業用の下書きであり、法的助言ではありません。",
    copyright:
      "GitHub は著作権表示を提供しません。公開する前に、各プロジェクトのライセンスファイルから著作権表示を補い、使っていないプロジェクトを削除してください。",
    englishTexts: "ライセンス本文と短い表記は英語のままです。",
    summary: "概要",
    license: "ライセンス",
    spdxId: "SPDX 識別子",
    type: "種類",
    projects: "プロジェクト数",
    total: "合計",
    categories: { permissive: "寛容型", copyleft: "コピーレフト", unknown: "不明・その他" },
    caution: "利用前の確認事項",
    copyleft: (count) =>
      `${count} 件はコピーレフト型ライセンスです。配布すると、同じライセンスでのソースコード提供が必要になる場合があります。`,
    restricted: (count) => `${count} 件は用途を制限するライセンスで、オープンソースではありません。`,
    unrecognized: (count) =>
      `${count} 件は示されたライセンスを識別できません。プロジェクトのライセンスファイルを確認してください。`,
    missing: (count) =>
      `${count} 件はライセンス情報がありません。未同期、GitHub が識別できない、またはライセンスがない場合があります。ライセンスがなければ利用は許可されていないため、利用前にライセンスファイルを確認してください。`,
    noCaution: "この一覧にコピーレフトや不明なライセンスはありません。",
    unknownGroup: "不明なライセンス",
    unknownHint: "ライセンスを確認できないため、表記の文面はありません。",
    genericNotice: "配布するときは、各プロジェクトのライセンスファイルと著作権表示を添えてください。",
    restrictedNotice: "このライセンスは用途を制限します。利用や配布の前に全文を確認してください。",
    licenseText: "ライセンス本文（著作権表示を除く）",
    reported: "示されたライセンス",
    notReported: "ライセンス情報なし",
    owner: "所有者",
    homepage: "サイト",
    usedAs: "使用パッケージ",
    empty: "一覧にできるプロジェクトはありません。",
    partial: (category, shown, total) => `「${category}」のみを含みます（全 ${total} 件中 ${shown} 件）。`,
    omitted: (count) => `上限を超えたため、ほかに ${count} 件のプロジェクトを省略しました。`,
    masked: (count) => `認証情報と思われる箇所を ${count} 件伏せました。`,
    colon: "：",
  },
  ko: {
    title: "서드파티 라이선스 고지",
    intro:
      "스타한 라이브러리의 프로젝트를 GitHub가 알려 주는 라이선스별로 묶었습니다. 작업용 초안이며 법률 자문이 아닙니다.",
    copyright:
      "GitHub는 저작권 표시를 제공하지 않습니다. 공개하기 전에 각 프로젝트의 라이선스 파일에서 저작권 표시를 옮겨 적고, 사용하지 않는 프로젝트는 삭제하세요.",
    englishTexts: "라이선스 본문과 짧은 고지는 영어로 표시합니다.",
    summary: "요약",
    license: "라이선스",
    spdxId: "SPDX 식별자",
    type: "유형",
    projects: "프로젝트 수",
    total: "합계",
    categories: { permissive: "허용형", copyleft: "카피레프트", unknown: "알 수 없음 또는 기타" },
    caution: "사용 전 확인 사항",
    copyleft: (count) =>
      `프로젝트 ${count}개는 카피레프트 라이선스입니다. 배포할 때 같은 라이선스로 소스 코드를 제공해야 할 수 있습니다.`,
    restricted: (count) => `프로젝트 ${count}개는 용도를 제한하는 라이선스이며 오픈 소스가 아닙니다.`,
    unrecognized: (count) =>
      `프로젝트 ${count}개는 표시된 라이선스를 식별할 수 없습니다. 프로젝트의 라이선스 파일을 읽어 보세요.`,
    missing: (count) =>
      `프로젝트 ${count}개는 라이선스 정보가 없습니다. 아직 동기화하지 않았거나, GitHub가 식별하지 못했거나, 라이선스가 없는 경우입니다. 라이선스가 없으면 사용이 허용된 것이 아니므로 사용 전에 라이선스 파일을 확인하세요.`,
    noCaution: "이 목록에는 카피레프트나 알 수 없는 라이선스가 없습니다.",
    unknownGroup: "알 수 없는 라이선스",
    unknownHint: "라이선스를 확인할 수 없어 고지 문구가 없습니다.",
    genericNotice: "배포할 때 각 프로젝트의 라이선스 파일과 저작권 표시를 함께 제공하세요.",
    restrictedNotice: "이 라이선스는 용도를 제한합니다. 사용하거나 배포하기 전에 전체 조건을 읽어 보세요.",
    licenseText: "라이선스 본문(저작권 표시 제외)",
    reported: "표시된 라이선스",
    notReported: "라이선스 정보 없음",
    owner: "소유자",
    homepage: "웹사이트",
    usedAs: "사용 패키지",
    empty: "나열할 프로젝트가 없습니다.",
    partial: (category, shown, total) => `‘${category}’ 유형만 포함합니다(전체 ${total}개 중 ${shown}개).`,
    omitted: (count) => `개수 제한 때문에 프로젝트 ${count}개를 생략했습니다.`,
    masked: (count) => `자격 증명으로 보이는 내용 ${count}곳을 가렸습니다.`,
    colon: ": ",
  },
};

/** The text around the notices, in one language. Unknown tags become English. */
export function licenseNoticeLabels(locale?: string | null): LicenseNoticeLabels {
  return LABELS[resolveAwesomeReadmeLanguage(locale)];
}

/* ------------------------------------------------------------------ *
 * Notices
 * ------------------------------------------------------------------ */

const text = (...paragraphs: string[]): LicenseNoticeText => ({ kind: "text", paragraphs });
const summary = (...paragraphs: string[]): LicenseNoticeText => ({ kind: "summary", paragraphs });

const BSD_INTRO =
  "Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:";
const BSD_SOURCE =
  "1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.";
const BSD_BINARY =
  "2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.";
const BSD_NAMES =
  "3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.";
const BSD_WARRANTY =
  'THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.';

const NOTICES: Readonly<Record<string, LicenseNoticeText>> = {
  MIT: text(
    'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:',
    "The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.",
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
  ),
  ISC: text(
    "Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.",
    'THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.',
  ),
  "BSD-2-Clause": text(BSD_INTRO, BSD_SOURCE, BSD_BINARY, BSD_WARRANTY),
  "BSD-3-Clause": text(BSD_INTRO, BSD_SOURCE, BSD_BINARY, BSD_NAMES, BSD_WARRANTY),
  "Apache-2.0": summary(
    "Licensed under the Apache License, Version 2.0. You may use these components only in compliance with the License.",
    'Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.',
    "When you redistribute them, include a copy of the License, keep the copyright, patent, trademark and attribution notices, mark the files you changed, and pass on the attributions of the NOTICE file if a project has one.",
  ),
  "MPL-2.0": summary(
    "The source code of these components is subject to the terms of the Mozilla Public License, v. 2.0.",
    "When you distribute them, keep the covered files under this license, make their source code available together with your changes to them, and tell the recipients how to get it.",
  ),
  Unlicense: summary(
    "This is free and unencumbered software released into the public domain. It comes without warranty of any kind, and attribution is a courtesy and not a condition.",
  ),
  "CC0-1.0": summary(
    "To the extent possible under law, the authors have waived all copyright and related or neighboring rights to these works. Patent and trademark rights are not affected, and the works come without warranties.",
  ),
};

const GNU_WARRANTY =
  "They are distributed in the hope that they will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the license for more details.";

const GNU_DUTIES = {
  GPL: "When you distribute them or a work based on them, provide the complete corresponding source code under the same license and a copy of the license.",
  LGPL: "When you distribute a work that uses them, include a copy of the license, provide the source code of the library with your changes to it, and let the recipients replace the library with a modified version.",
  AGPL: "When you distribute them or a work based on them, or let users interact with a modified version over a network, provide the complete corresponding source code under the same license.",
} as const;

/* ------------------------------------------------------------------ *
 * Licenses
 * ------------------------------------------------------------------ */

type License = Omit<LicenseNoticeGroup, "projects"> & { id: string };

/** `R` restricts the use: the source is public, but the license is not an open-source one. */
type CategoryCode = "P" | "C" | "R";

/** The licenses GitHub detects and other common ones, with their official names. */
const KNOWN: ReadonlyArray<readonly [id: string, code: CategoryCode, name: string]> = [
  ["0BSD", "P", "BSD Zero Clause License"],
  ["AFL-3.0", "P", "Academic Free License v3.0"],
  ["Apache-1.1", "P", "Apache License 1.1"],
  ["Apache-2.0", "P", "Apache License 2.0"],
  ["Artistic-2.0", "P", "Artistic License 2.0"],
  ["BlueOak-1.0.0", "P", "Blue Oak Model License 1.0.0"],
  ["BSD-2-Clause", "P", 'BSD 2-Clause "Simplified" License'],
  ["BSD-2-Clause-Patent", "P", "BSD-2-Clause Plus Patent License"],
  ["BSD-3-Clause", "P", 'BSD 3-Clause "New" or "Revised" License'],
  ["BSD-3-Clause-Clear", "P", "BSD 3-Clause Clear License"],
  ["BSD-4-Clause", "P", 'BSD 4-Clause "Original" or "Old" License'],
  ["BSL-1.0", "P", "Boost Software License 1.0"],
  ["CC-BY-3.0", "P", "Creative Commons Attribution 3.0 Unported"],
  ["CC-BY-4.0", "P", "Creative Commons Attribution 4.0 International"],
  ["CC0-1.0", "P", "Creative Commons Zero v1.0 Universal"],
  ["CERN-OHL-P-2.0", "P", "CERN Open Hardware Licence Version 2 - Permissive"],
  ["curl", "P", "curl License"],
  ["ECL-2.0", "P", "Educational Community License v2.0"],
  ["HPND", "P", "Historical Permission Notice and Disclaimer"],
  ["ISC", "P", "ISC License"],
  ["MIT", "P", "MIT License"],
  ["MIT-0", "P", "MIT No Attribution"],
  ["MulanPSL-2.0", "P", "Mulan Permissive Software License, Version 2"],
  ["NCSA", "P", "University of Illinois/NCSA Open Source License"],
  ["OpenSSL", "P", "OpenSSL License"],
  ["PHP-3.01", "P", "PHP License v3.01"],
  ["PostgreSQL", "P", "PostgreSQL License"],
  ["PSF-2.0", "P", "Python Software Foundation License 2.0"],
  ["Python-2.0", "P", "Python License 2.0"],
  ["Ruby", "P", "Ruby License"],
  ["Unlicense", "P", "The Unlicense"],
  ["UPL-1.0", "P", "Universal Permissive License v1.0"],
  ["W3C", "P", "W3C Software Notice and License (2002-12-31)"],
  ["WTFPL", "P", "Do What The F*ck You Want To Public License"],
  ["X11", "P", "X11 License"],
  ["Zlib", "P", "zlib License"],
  ["ZPL-2.1", "P", "Zope Public License 2.1"],

  ["CC-BY-SA-3.0", "C", "Creative Commons Attribution Share Alike 3.0 Unported"],
  ["CC-BY-SA-4.0", "C", "Creative Commons Attribution Share Alike 4.0 International"],
  ["CDDL-1.0", "C", "Common Development and Distribution License 1.0"],
  ["CECILL-2.1", "C", "CeCILL Free Software License Agreement v2.1"],
  ["CERN-OHL-S-2.0", "C", "CERN Open Hardware Licence Version 2 - Strongly Reciprocal"],
  ["CERN-OHL-W-2.0", "C", "CERN Open Hardware Licence Version 2 - Weakly Reciprocal"],
  ["CPL-1.0", "C", "Common Public License 1.0"],
  ["EPL-1.0", "C", "Eclipse Public License 1.0"],
  ["EPL-2.0", "C", "Eclipse Public License 2.0"],
  ["EUPL-1.1", "C", "European Union Public License 1.1"],
  ["EUPL-1.2", "C", "European Union Public License 1.2"],
  ["GFDL-1.3", "C", "GNU Free Documentation License v1.3"],
  ["LPPL-1.3c", "C", "LaTeX Project Public License v1.3c"],
  ["MPL-1.1", "C", "Mozilla Public License 1.1"],
  ["MPL-2.0", "C", "Mozilla Public License 2.0"],
  ["MS-PL", "C", "Microsoft Public License"],
  ["MS-RL", "C", "Microsoft Reciprocal License"],
  ["ODbL-1.0", "C", "Open Data Commons Open Database License v1.0"],
  ["OFL-1.1", "C", "SIL Open Font License 1.1"],
  ["OSL-3.0", "C", "Open Software License 3.0"],
  ["Vim", "C", "Vim License"],

  ["BUSL-1.1", "R", "Business Source License 1.1"],
  ["CC-BY-NC-4.0", "R", "Creative Commons Attribution Non Commercial 4.0 International"],
  ["CC-BY-NC-SA-4.0", "R", "Creative Commons Attribution Non Commercial Share Alike 4.0 International"],
  ["CC-BY-ND-4.0", "R", "Creative Commons Attribution No Derivatives 4.0 International"],
  ["CC-BY-NC-ND-4.0", "R", "Creative Commons Attribution Non Commercial No Derivatives 4.0 International"],
  ["Elastic-2.0", "R", "Elastic License 2.0"],
  ["FSL-1.1-ALv2", "R", "Functional Source License, Version 1.1, ALv2 Future License"],
  ["FSL-1.1-MIT", "R", "Functional Source License, Version 1.1, MIT Future License"],
  ["PolyForm-Noncommercial-1.0.0", "R", "PolyForm Noncommercial License 1.0.0"],
  ["PolyForm-Small-Business-1.0.0", "R", "PolyForm Small Business License 1.0.0"],
  ["SSPL-1.0", "R", "Server Side Public License, v 1"],
];

const GNU: ReadonlyArray<readonly [family: keyof typeof GNU_DUTIES, name: string, versions: readonly string[]]> = [
  ["GPL", "GNU General Public License", ["2.0", "3.0"]],
  ["LGPL", "GNU Lesser General Public License", ["2.1", "3.0"]],
  ["AGPL", "GNU Affero General Public License", ["3.0"]],
];

/** Other spellings that mean exactly one license. Family names such as `BSD` or `GPL` do not. */
const ALIASES: Readonly<Record<string, string>> = {
  apache2: "Apache-2.0",
  apachelicenseversion20: "Apache-2.0",
  mpl2: "MPL-2.0",
  gpl2: "GPL-2.0",
  gplv2: "GPL-2.0",
  gpl3: "GPL-3.0",
  gplv3: "GPL-3.0",
  gplv3orlater: "GPL-3.0-or-later",
  lgplv21: "LGPL-2.1",
  lgpl3: "LGPL-3.0",
  lgplv3: "LGPL-3.0",
  agpl3: "AGPL-3.0",
  agplv3: "AGPL-3.0",
  bsd2: "BSD-2-Clause",
  bsd3: "BSD-3-Clause",
};

/** Folds case and separators only, so that an unusual spelling fails instead of matching by luck. */
const licenseKey = (value: string) =>
  value
    .toLowerCase()
    .replace(/^the\s+/, "")
    .replace(/(?<=\d)\+$/, "-or-later")
    .replace(/[\s_.,-]+/g, "");

const LICENSES: ReadonlyMap<string, License> = (() => {
  const licenses: License[] = KNOWN.map(([id, code, name]) => ({
    id,
    name,
    category: code === "P" ? "permissive" : code === "C" ? "copyleft" : "unknown",
    restricted: code === "R",
    notice: NOTICES[id] ?? null,
  }));
  for (const [family, name, versions] of GNU) {
    for (const version of versions) {
      for (const [suffix, words, terms] of [
        // GitHub reports this form and does not say whether later versions apply.
        ["", "", `version ${version}. Each project states whether later versions apply as well`],
        ["-only", " only", `version ${version} only`],
        ["-or-later", " or later", `version ${version} or, at your option, any later version`],
      ] as const) {
        licenses.push({
          id: `${family}-${version}${suffix}`,
          name: `${name} v${version}${words}`,
          category: "copyleft",
          restricted: false,
          notice: summary(
            `These components are free software. You can redistribute and modify them under the terms of the ${name} as published by the Free Software Foundation, ${terms}.`,
            GNU_WARRANTY,
            GNU_DUTIES[family],
          ),
        });
      }
    }
  }
  const map = new Map<string, License>();
  for (const license of licenses) {
    map.set(licenseKey(license.id), license);
    map.set(licenseKey(license.name), license);
  }
  for (const [alias, id] of Object.entries(ALIASES)) map.set(alias, map.get(licenseKey(id))!);
  return map;
})();

const MAX_LICENSE_LENGTH = 200;

/** One id, or an id with an exception such as `GPL-2.0-only WITH Classpath-exception-2.0`. */
function parseTerm(term: string): License | null {
  const known = LICENSES.get(licenseKey(term));
  if (known) return known;
  const [base, exception, ...rest] = term.split(/\s+WITH\s+/i);
  if (rest.length > 0 || !exception || !/^[A-Za-z0-9.-]{1,60}$/.test(exception)) return null;
  const license = LICENSES.get(licenseKey(base!));
  return license
    ? { ...license, id: `${license.id} WITH ${exception}`, name: `${license.name} with ${exception}` }
    : null;
}

/** The stricter of two categories; what is unknown needs the most attention. */
const strictest = (categories: readonly LicenseNoticeCategory[]) =>
  [...LICENSE_NOTICE_CATEGORIES].reverse().find((category) => categories.includes(category))!;

/** Reads an SPDX id or a flat expression. Null means unknown, and never a guess. */
function parseLicense(raw: string): License | null {
  if (raw.length > MAX_LICENSE_LENGTH) return null;
  const value = raw.trim().replace(/^\(([^()]*)\)$/, "$1").trim();
  const single = parseTerm(value);
  if (single) return single;

  // Without parentheses, AND binds more tightly than OR.
  const choices = value.split(/\s+OR\s+/i).map((choice) => choice.split(/\s+AND\s+/i).map(parseTerm));
  if (choices.some((terms) => terms.includes(null))) return null;
  const compare = (a: { id: string }, b: { id: string }) => compareText(a.id, b.id);
  const join = (parts: readonly License[], id: string, name: string, category: LicenseNoticeCategory) => {
    // `MIT OR Apache-2.0` and `Apache-2.0 OR MIT` are the same license.
    const unique = [...new Map(parts.map((part) => [part.id, part])).values()].sort(compare);
    if (unique.length === 1) return unique[0]!;
    return {
      id: unique.map((part) => part.id).join(id),
      name: unique.map((part) => part.name).join(name),
      category,
      restricted: category === "unknown",
      notice: null,
    };
  };
  const groups = (choices as License[][]).map((terms) =>
    join(terms, " AND ", " and ", strictest(terms.map((term) => term.category))),
  );
  // The reader may pick the choice with the fewest conditions.
  const best = LICENSE_NOTICE_CATEGORIES.find((category) => groups.some((group) => group.category === category))!;
  return join(groups, " OR ", " or ", best);
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

const MAX_DESCRIPTION_LENGTH = 240;
const MAX_OWNER_LENGTH = 100;
const MAX_REPORTED_LENGTH = 80;
const MAX_PACKAGE_LENGTH = 120;
const MAX_VERSION_LENGTH = 60;
const MAX_DEPENDENCIES = 5;

/** Code units rather than `localeCompare`, which depends on the machine. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Web and mail addresses, which GitHub and many editors turn into links by themselves. The
 * lookbehinds change no result; they save a new attempt at every letter of a word.
 */
const ADDRESS =
  /(?:(?<![a-z0-9+.-])[a-z0-9+.-]+:\/\/|www\.|(?:mailto|xmpp):)[!-~]*|(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+[!-~]*/gi;

function dropAddresses(line: string): string {
  if (!/[:@]|www/i.test(line)) return line;
  // Punctuation at the end belongs to the sentence; a full stop would only follow the ellipsis.
  const out = line.replace(ADDRESS, (address) => `…${/[,;:!?'")\]}>]*\.?$/.exec(address)![0].replace(/\.$/, "")}`);
  return /[\p{L}\p{N}]/u.test(out) ? out : "";
}

/** Cleans the text of one inventory and counts what it had to mask. */
class TextCleaner {
  masked = 0;

  /** A safe line without addresses, not yet escaped. */
  line(value: unknown, maxLength: number): string {
    if (typeof value !== "string" || value === "") return "";
    const line = shortenPublicLine(publicLine(wellFormed(value)), maxLength);
    if (line.includes(SECRET_PLACEHOLDER)) this.masked += line.split(SECRET_PLACEHOLDER).length - 1;
    return dropAddresses(line);
  }

  /** A short name, or an empty text when it held a credential: a masked name says nothing. */
  name(value: unknown, maxLength: number): string {
    const line = this.line(value, maxLength).replace(/`/g, "'");
    return line.includes(SECRET_PLACEHOLDER) ? "" : line;
  }
}

/** The host of a public website. The whole address could carry a tracking or access code. */
function homepageHost(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500 || !/^https?:\/\//i.test(value.trim())) return null;
  try {
    const { hostname, username, password } = new URL(value.trim());
    const host = hostname.replace(/^www\./, "");
    if (username || password || !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host)) return null;
    // The project itself is already linked.
    if (host === "github.com") return null;
    // A credential would be one label. Scanning them one by one spares ordinary hosts the full rules,
    // and a label of letters, digits and hyphens is too short for every rule below 15 characters.
    if (host.split(".").some((label) => label.length >= 15 && publicLine(label) !== label)) return null;
    return host;
  } catch {
    return null;
  }
}

function dependencyNames(value: unknown, cleaner: TextCleaner): string[] {
  if (!Array.isArray(value)) return [];
  const names = new Set<string>();
  for (const item of value as Array<LicenseNoticeDependency | null>) {
    const name = cleaner.name(item?.name, MAX_PACKAGE_LENGTH);
    if (name) names.add([name, cleaner.name(item?.versionSpec, MAX_VERSION_LENGTH)].filter(Boolean).join(" "));
  }
  return [...names].sort(compareText).slice(0, MAX_DEPENDENCIES);
}

/* ------------------------------------------------------------------ *
 * Inventory
 * ------------------------------------------------------------------ */

interface Entry {
  input: LicenseNoticeProjectInput;
  fullName: string;
  key: string;
  url: string;
  /** Null when nothing was reported. */
  reported: string | null;
  license: License | null;
}

/**
 * Groups projects by license. Never throws on malformed entries; it skips and counts them.
 * Of a project that is listed twice, the first entry counts, unless only a later one has a license.
 */
export function buildLicenseNotices(
  projects: readonly LicenseNoticeProjectInput[],
  options: { maxProjects?: number } = {},
): LicenseNoticeInventory {
  const source = Array.isArray(projects) ? (projects as readonly LicenseNoticeProjectInput[]) : [];
  // The same few ids repeat thousands of times.
  const parsed = new Map<string, License | null>();
  const toLicense = (id: string) => {
    let license = parsed.get(id);
    if (license === undefined) parsed.set(id, (license = parseLicense(id)));
    return license;
  };

  const unique = new Map<string, Entry>();
  let skipped = 0;
  let duplicates = 0;
  for (const input of source) {
    const fullName = typeof input?.fullName === "string" ? input.fullName.trim() : "";
    const url = awesomeReadmeRepoUrl(fullName);
    if (!url) {
      skipped++;
      continue;
    }
    const reported = normalizeSpdxId(input.license)?.trim() || null;
    const license = reported === null ? null : toLicense(reported);
    const key = fullName.toLowerCase();
    const known = unique.get(key);
    if (known) {
      duplicates++;
      if (!known.license && (license || (known.reported === null && reported !== null))) {
        Object.assign(known, { license, reported });
      }
      continue;
    }
    unique.set(key, { input, fullName, key, url, reported, license });
  }

  const wanted = options.maxProjects;
  const limit =
    typeof wanted === "number" && wanted >= 0
      ? Math.min(Math.floor(wanted), LICENSE_NOTICE_MAX_PROJECTS)
      : LICENSE_NOTICE_MAX_PROJECTS;
  const entries = [...unique.values()].sort((a, b) => compareText(a.key, b.key)).slice(0, limit);

  const cleaner = new TextCleaner();
  const groups = new Map<string, LicenseNoticeGroup>();
  const categories = { permissive: 0, copyleft: 0, unknown: 0 };
  for (const { input, fullName, url, reported, license } of entries) {
    const key = license?.id ?? "";
    let group = groups.get(key);
    if (!group) {
      group = {
        ...(license ?? { id: null, name: "", category: "unknown", restricted: false, notice: null }),
        projects: [],
      };
      groups.set(key, group);
    }
    categories[group.category]++;
    const owner = cleaner.name(input.owner, MAX_OWNER_LENGTH);
    group.projects.push({
      fullName,
      url,
      owner: owner && owner.toLowerCase() !== fullName.split("/")[0]!.toLowerCase() ? owner : null,
      description: cleaner.line(input.description, MAX_DESCRIPTION_LENGTH),
      homepage: homepageHost(input.homepage),
      dependencies: dependencyNames(input.dependencies, cleaner),
      // Something was reported, even if all of it had to be dropped.
      reportedLicense: license || reported === null ? null : cleaner.name(reported, MAX_REPORTED_LENGTH) || "…",
    });
  }

  return {
    groups: [...groups.values()].sort(
      (a, b) =>
        Number(a.id === null) - Number(b.id === null) ||
        b.projects.length - a.projects.length ||
        compareText(a.id ?? "", b.id ?? ""),
    ),
    summary: {
      total: entries.length,
      licenses: groups.size - Number(groups.has("")),
      categories,
      omitted: unique.size - entries.length,
      skipped,
      duplicates,
      masked: cleaner.masked,
    },
    filter: "all",
  };
}

/** Keeps the groups of one category. The file then says that it is not the whole library. */
export function filterLicenseNotices(
  inventory: LicenseNoticeInventory,
  filter: LicenseNoticeFilter,
): LicenseNoticeInventory {
  if (filter === "all") return inventory;
  return { ...inventory, filter, groups: inventory.groups.filter(({ category }) => category === filter) };
}

/** The name of a group as a reader sees it. */
export function licenseNoticeGroupName(
  group: Pick<LicenseNoticeGroup, "id" | "name">,
  locale?: string | null,
): string {
  return group.id === null ? licenseNoticeLabels(locale).unknownGroup : group.name;
}

/** What needs a decision before the projects are used; empty when nothing does. */
export function licenseNoticeCautions(inventory: LicenseNoticeInventory, locale?: string | null): string[] {
  const labels = licenseNoticeLabels(locale);
  const count = (matches: (group: LicenseNoticeGroup) => boolean) =>
    inventory.groups.filter(matches).reduce((sum, { projects }) => sum + projects.length, 0);
  const unknown = inventory.groups.find(({ id }) => id === null)?.projects ?? [];
  const missing = unknown.filter(({ reportedLicense }) => reportedLicense === null).length;
  return (
    [
      [labels.copyleft, count(({ category }) => category === "copyleft")],
      [labels.restricted, count(({ restricted }) => restricted)],
      [labels.unrecognized, unknown.length - missing],
      [labels.missing, missing],
    ] as const
  )
    .filter(([, value]) => value > 0)
    .map(([line, value]) => line(value));
}

/* ------------------------------------------------------------------ *
 * Documents
 * ------------------------------------------------------------------ */

/** The parts both formats share, so that they cannot say different things. */
function documentParts(inventory: LicenseNoticeInventory, locale: string | null | undefined) {
  const labels = licenseNoticeLabels(locale);
  const { groups, summary: totals, filter } = inventory;
  const shown = groups.reduce((sum, { projects }) => sum + projects.length, 0);
  const cautions = licenseNoticeCautions(inventory, locale);
  return {
    labels,
    shown,
    intro: [
      labels.intro,
      labels.copyright,
      ...(resolveAwesomeReadmeLanguage(locale) === "en" ? [] : [labels.englishTexts]),
    ],
    remarks: [
      ...(filter === "all" ? [] : [labels.partial(labels.categories[filter], shown, totals.total)]),
      ...(totals.omitted > 0 ? [labels.omitted(totals.omitted)] : []),
      ...(totals.masked > 0 ? [labels.masked(totals.masked)] : []),
    ],
    cautions: cautions.length > 0 ? cautions : [labels.noCaution],
  };
}

/** Facts below a project; `code` marks names that must not be read as text. */
function projectFacts(
  project: LicenseNoticeProject,
  group: LicenseNoticeGroup,
  labels: LicenseNoticeLabels,
  escape: (text: string) => string,
  code: (text: string) => string,
): string[] {
  const fact = (label: string, value: string) => `${label}${labels.colon}${value}`;
  const facts: string[] = [];
  if (group.id === null) {
    const { reportedLicense } = project;
    facts.push(reportedLicense ? fact(labels.reported, code(reportedLicense)) : labels.notReported);
  }
  if (project.owner) facts.push(fact(labels.owner, escape(project.owner)));
  if (project.homepage) facts.push(fact(labels.homepage, code(project.homepage)));
  if (project.dependencies.length > 0) {
    facts.push(fact(labels.usedAs, project.dependencies.map(code).join(", ")));
  }
  return facts;
}

function noticeOf(group: LicenseNoticeGroup, labels: LicenseNoticeLabels): LicenseNoticeText {
  if (group.notice) return group.notice;
  if (group.id === null) return summary(labels.unknownHint);
  return summary(group.restricted ? labels.restrictedNotice : labels.genericNotice);
}

function formatMarkdown(inventory: LicenseNoticeInventory, locale?: string | null): string {
  const { labels, shown, intro, remarks, cautions } = documentParts(inventory, locale);
  const blocks = [`# ${labels.title}`, ...intro, ...remarks];
  if (shown === 0) return `${[...blocks, labels.empty].join("\n\n")}\n`;

  const row = (...cells: Array<string | number>) => `| ${cells.join(" | ")} |`;
  blocks.push(
    `## ${labels.summary}`,
    [
      row(labels.license, labels.spdxId, labels.type, labels.projects),
      row("---", "---", "---", "---:"),
      ...inventory.groups.map((group) =>
        row(
          escapeAwesomeInline(licenseNoticeGroupName(group, locale)),
          group.id === null ? "-" : `\`${group.id}\``,
          labels.categories[group.category],
          group.projects.length,
        ),
      ),
      row(`**${labels.total}**`, "", "", shown),
    ].join("\n"),
    `## ${labels.caution}`,
    cautions.map((line) => `- ${line}`).join("\n"),
  );
  for (const group of inventory.groups) {
    const { kind, paragraphs } = noticeOf(group, labels);
    blocks.push(
      `## ${escapeAwesomeInline(licenseNoticeGroupName(group, locale))}${group.id === null ? "" : ` (\`${group.id}\`)`}`,
      ...(kind === "text" ? [`${labels.licenseText}${labels.colon.trimEnd()}`] : []),
      paragraphs.map((line) => `> ${escapeAwesomeInline(line)}`).join("\n>\n"),
      group.projects
        .map((project) => {
          const description = asAwesomeSentence(project.description);
          return [
            `- [${escapeAwesomeInline(project.fullName)}](${project.url})${description && ` - ${escapeAwesomeInline(description)}`}`,
            ...projectFacts(project, group, labels, escapeAwesomeInline, (text) => `\`${text}\``).map(
              (fact) => `  - ${fact}`,
            ),
          ].join("\n");
        })
        .join("\n"),
    );
  }
  return `${blocks.join("\n\n")}\n`;
}

const TEXT_WIDTH = 78;

/** Breaks between words only; a script without spaces stays on its line. */
function wrap(line: string): string {
  const lines: string[] = [];
  let current = "";
  for (const word of line.split(" ")) {
    if (current && current.length + word.length >= TEXT_WIDTH) {
      lines.push(current);
      current = word;
    } else current = current ? `${current} ${word}` : word;
  }
  return [...lines, current].join("\n");
}

function formatText(inventory: LicenseNoticeInventory, locale?: string | null): string {
  const { labels, shown, intro, remarks, cautions } = documentParts(inventory, locale);
  const rule = (character: string) => character.repeat(TEXT_WIDTH);
  const blocks = [`${labels.title}\n${rule("=")}`, ...[...intro, ...remarks].map(wrap)];
  if (shown === 0) return `${[...blocks, labels.empty].join("\n\n")}\n`;

  const title = (group: LicenseNoticeGroup) =>
    `${licenseNoticeGroupName(group, locale)}${group.id === null ? "" : ` (${group.id})`}`;
  blocks.push(
    `${labels.summary}\n${rule("-")}`,
    [
      ...inventory.groups.map(
        (group) => `${title(group)} - ${labels.categories[group.category]}${labels.colon}${group.projects.length}`,
      ),
      `${labels.total}${labels.colon}${shown}`,
    ].join("\n"),
    `${labels.caution}\n${rule("-")}`,
    cautions.map((line) => wrap(`* ${line}`).replace(/\n/g, "\n  ")).join("\n"),
  );
  for (const group of inventory.groups) {
    const { kind, paragraphs } = noticeOf(group, labels);
    blocks.push(
      `${rule("=")}\n${title(group)}\n${rule("=")}`,
      ...(kind === "text" ? [`${labels.licenseText}${labels.colon.trimEnd()}`] : []),
      ...paragraphs.map(wrap),
      group.projects
        .map((project) =>
          [
            `* ${project.fullName}`,
            `  ${project.url}`,
            ...(project.description ? [`  ${asAwesomeSentence(project.description)}`] : []),
            ...projectFacts(project, group, labels, (text) => text, (text) => text).map((fact) => `  ${fact}`),
          ].join("\n"),
        )
        .join("\n"),
    );
  }
  return `${blocks.join("\n\n")}\n`;
}

/** The whole file. Only the text around the notices depends on the language. */
export function formatLicenseNotices(
  inventory: LicenseNoticeInventory,
  format: LicenseNoticeFormat,
  locale?: string | null,
): string {
  return format === "text" ? formatText(inventory, locale) : formatMarkdown(inventory, locale);
}
