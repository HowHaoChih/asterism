# Asterism

**GitHub 스타가 다시 열어 보지 않는 무덤이 되지 않도록. 안목을 믿는 개발자들을 따라가며 주목할 프로젝트를 포착하고, 내 기기에서 깔끔하게 관리하세요. 웹과 데스크톱(Tauri v2)을 지원합니다.**

[![버전 0.1.0](https://img.shields.io/badge/version-0.1.0-f59e0b)](CHANGELOG.md) [![MIT 라이선스](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)

[English](README.md) · [繁體中文](README.zh-TW.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · **한국어**

![팔로우 중인 큐레이터들이 스타한 저장소를 보여 주는 Asterism 탐색 화면](docs/screenshots/hero-explore-dark.png)

GitHub 트렌딩은 시끄럽고, 무심코 눌러 둔 스타는 금방 잊힙니다. Asterism은 흐름을 훨씬 차분하게 바꿉니다. 신뢰하는 개발자들을 골라 여러 사람의 관심이 모이는 프로젝트를 살펴보고, 필요한 것만 제대로 읽은 뒤 GitHub 스타와 동기화되는 라이브러리에 정리해 두세요.

계정 가입도, 클라우드 서버도, 텔레메트리도 없습니다. 데이터는 내 기기에 남고, AI 사용 여부도 직접 고를 수 있습니다.

> 최신 태그 릴리스는 `v0.1.0`입니다. 아래 소개에는 `v0.2.0`을 앞두고 `main`에 이미 병합된 기능도 함께 담겨 있으며, 자세한 변경 사항은 [변경 기록](CHANGELOG.md)에서 확인할 수 있습니다.

## 써 볼 만한 이유

### 1. 노이즈 말고 시그널만 보기

'탐색'은 추적 중인 개발자들의 스타를 네 가지 흐름으로 정리합니다.

- **공감 시그널**: 같은 기간에 여러 사람이 스타한 저장소입니다(기본 14일).
- **숨은 보석**: 스타는 적지만 아직 한 사람만 찾아낸 프로젝트입니다.
- **맞춤 추천**: 겹치는 스타, 토픽, 직접 편집할 수 있는 취향 메모리를 반영합니다.
- **트렌딩**: 빠르게 성장하는 저장소를 전체 또는 관심사 기준으로 보여 줍니다.

`F`를 누르면 한 번에 하나씩 정리하는 **집중 분류**가 시작됩니다(`S` 보관 · `X` 건너뛰기 · `Z` 되돌리기). 바쁠 때는 **데일리 큐레이터 브리프**가 오늘 할 만한 일 최대 세 가지를 추려 주고, **주간 리포트**가 한 주의 흐름을 한 페이지로 묶어 줍니다. **시그널 워치리스트**에 언어·토픽·큐레이터 수 조건을 걸어 두면 읽지 않은 알림으로 받아 볼 수 있습니다(데스크톱 시스템 알림은 선택 사항, 기본 꺼짐).

누구를 따라갈지 막막하다면 **Starter Packs 10종(오픈소스 큐레이터 205명)** 으로 시작하거나 GitHub에서 팔로우하는 사람을 가져오세요. 이후에는 **인물 발굴**이 두 단계 밖의 인물까지 찾아 줍니다.

![나와 추적 중인 큐레이터들의 취향 관계를 보여 주는 별자리 그래프](docs/screenshots/constellation-dark.png)

별자리 그래프에서는 취향이 비슷한 사람일수록 가까워집니다. 선을 누르면 함께 스타한 저장소를 바로 확인할 수 있습니다. **취향 쌍둥이**는 내 라이브러리를 다른 사람의 공개 스타와 직접 비교합니다.

### 2. 제대로 읽고, 판단하고, 기억하기

저장소에서 `Enter`를 누르면 심층 분석 드로어가 열립니다. API 키(또는 로컬 Ollama)를 연결해 두면 정해진 도구 한도 안에서 README, 매니페스트, 최근 커밋, 내 라이브러리를 확인하고 근거 있는 요약을 작성합니다. 모델이 없어도 규칙 기반 브리프가 대신 정리해 줍니다.

- **다섯 가지 기본 AI 프로토콜**: OpenAI Responses, OpenAI 호환 Chat, Anthropic, Gemini, 로컬 Ollama.
- **안전한 README 리더**: Markdown을 순수 React 요소로 렌더링해 원문의 HTML이 실행되지 않습니다.
- **개인 메모 템플릿**: 스타 이유, 체험 계획, 운영 리스크, 보안/라이선스, 첫 기여 등 구조화된 Markdown 템플릿 5종을 기존 메모를 덮어쓰지 않고 바로 삽입할 수 있습니다.
- **모델 없이도 가능한 평가**: 활성도 등급(A+~F), 공급망 체크리스트(확인할 수 없는 항목은 명확히 표시), ADR 내보내기가 되는 선정 스코어카드, `package.json`·`Cargo.toml`·`pyproject.toml`·`go.mod` 대조 및 CycloneDX/SPDX SBOM 내보내기, 릴리스 노트 리더, 초보자용 이슈를 찾는 기여 레이더와 기여 계획.
- **다시 열어 보게 되는 독서 큐**: 15분~2시간 **집중 세션**(타이머·읽기 기록), **간격 복습**, **주간 리뷰 마법사**, **지난 방문 이후 변화**로 저장만 해 두고 방치하지 않도록 돕습니다.

> 건강도·공급망 점수는 판단의 출발점일 뿐, 보안 감사나 법률 자문을 대신하지 않습니다.

![결론, 주요 특징, 커뮤니티 반응을 보여 주는 심층 분석 드로어](docs/screenshots/triage-drawer-dark.png)

### 3. 스타 5,000개 이상에서도 쾌적한 관리 도구

'내 목록'은 GitHub 스타와 Asterism에 보관한 저장소를 한곳에 모읍니다. 윈도잉 기반 목록 렌더링과 최적화된 중복 탐색 덕분에 **5,000개가 넘는 스타**에서도 스크롤과 필터링이 매끄럽습니다.

- **규칙 기반 스마트 컬렉션**: 토픽, 언어, 라이선스 그룹, 스타 수, 최근 푸시, 메모 여부, 태그, 목록 조건을 정하면 자동으로 최신 상태가 유지됩니다. 직접 관리하는 컬렉션은 건드리지 않습니다.
- **빠른 수집 스튜디오**: Markdown, 목록, 표, 채팅 기록, 터미널 출력을 통째로 붙여 넣으면 한 번에 최대 **500개의 GitHub 저장소**를 추출합니다(전체 URL, SSH, Issue/PR/Discussion 링크, `owner/repo` 지원). 문장 속 애매한 이름은 확인 대상으로 표시하고, 키처럼 보이는 문자열은 가린 뒤 라이브러리나 독서 큐에 추가합니다.
- **검색과 정리**: 기기 안에서 동작하는 의미 검색 + 조건 검색(`lang:rust #cli stars:>500`), 언어 스펙트럼 필터, 보관 처리·방치·중복 도구를 정리하는 스튜디오, 미리보기와 되돌리기를 지원하는 자동 규칙.
- **가져오기·릴리스·동기화**: GitHub Star Lists(컬렉션으로 생성·추가 지원), Awesome List, 브라우저 북마크, CSV, OPML, Astral 내보내기를 미리보기 후 가져올 수 있습니다. **릴리스 레이더**로 업데이트를 확인하고, 스타·팔로우·선택형 Star Lists·비공개 Gist(삭제 이력 포함, API 키 제외)를 동기화하세요.

![스마트 컬렉션, 건강 점수, 조건 검색을 갖춘 스타 관리 화면](docs/screenshots/star-manager-dark.png)

비슷한 도구 중 무엇을 남길지 고민된다면 스타 수, 업데이트 상태, 라이선스, 토픽을 나란히 비교해 보세요.

![유사 저장소를 나란히 비교하는 매트릭스](docs/screenshots/compare-matrix-dark.png)

### 4. 공유, 기기 이동, 개인정보 보호까지 내 손안에

- **공유와 내보내기**: 테마 3종의 공유 카드와 취향 여권(SVG / 2× PNG), 12주 활동 히트맵, Awesome List README, 정적 웹 페이지, RSS/Atom/JSON 피드, Collection Bundle, CSV/JSON 데이터 내보내기, Obsidian/Logseq 볼트, OPML, 서드파티 라이선스 고지 초안.
- **환경설정 팩(Preferences Pack)**: 언어, 테마, 강조 색상, 글자 크기, 모션, 목록 밀도, 주간 목표, 시작 체크리스트 상태를 작은 JSON 파일(`asterism.preferences.v1`)로 다른 기기에 옮길 수 있습니다. 자유 텍스트·자격 증명·동기화 스위치는 형식상 들어갈 수 없으며, 적용 전에 반드시 미리 확인합니다.
- **프라이버시 발자국**: **설정 → 로컬 데이터와 개인정보**에서 이 기기에 어떤 데이터가 얼마나 저장돼 있는지, 주의할 항목(예: 브라우저에 암호화되지 않은 키)은 무엇인지 확인합니다. 읽기 전용이며 외부로 전송하지 않습니다.
- **Tauri v2 데스크톱 앱**: 같은 UI에 OS 키체인, 복원 미리보기를 지원하는 로컬 스냅샷, 저장소 상태 점검 및 정리, 민감 정보를 가린 진단 리포트, 볼트 폴더 직접 내보내기, 시스템 트레이, 네이티브 알림, 선택형 전역 단축키(기본 꺼짐)를 더했습니다.
- **5개 언어 동시 전환**: UI와 AI 출력 언어를 한국어·English·繁體中文·简体中文·日本語 사이에서 한 번에 바꿉니다.

## 빠른 시작

필수 환경: **Node.js 22.12+**, **pnpm 12.10+**. 데스크톱 앱은 Rust stable과 [플랫폼별 필수 구성 요소](apps/desktop/README.md#prerequisites)가 추가로 필요합니다.

```bash
git clone https://github.com/HowHaoChih/asterism.git
cd asterism && pnpm install
pnpm dev            # 웹: http://127.0.0.1:5173
```

데스크톱 앱은 마지막 줄을 `pnpm desktop:dev`로 바꿔 실행하세요.

토큰 없이도 바로 둘러볼 수 있도록 데모 데이터가 들어 있습니다. 내 데이터로 전환하려면:

1. **설정**에서 GitHub 사용자 이름(가급적 토큰도 함께)을 입력합니다.
2. **인물**에서 Starter Pack을 고르거나 팔로우하는 사람을 가져옵니다.
3. **스타 동기화**를 누른 뒤 **탐색**에서 `F`로 시작하세요.

다른 도구에서 옮겨 온다면 **내 목록**의 **스타 가져오기**를 사용하면 됩니다.

## 단축키와 테마

| 키 | 동작 |
| --- | --- |
| `J` / `K` | 아래 / 위로 이동 |
| `Enter` | 심층 분석 드로어 열기 |
| `F` | 탐색 화면에서 집중 분류 시작 |
| `S` / `X` / `Z` | 탐색 화면에서 보관 / 건너뛰기 / 되돌리기 |
| `V` | 일괄 작업 대상으로 선택 |
| `Cmd`/`Ctrl` + `K` | 명령 팔레트(주간 리뷰, 지난 방문 이후 변화, 도구 모음) |
| `Alt` + `1`–`4` | 탐색, 내 목록, 인물, 설정 전환 |
| `?` | 전체 단축키 검색 |

사이드바에서 언제든지 다크/라이트 테마를 바꿀 수 있습니다.

![따뜻한 라이트 테마의 탐색 화면](docs/screenshots/explore-light.png)

## 설정

### GitHub 토큰

토큰을 넣으면 GitHub API 한도가 시간당 60회에서 5,000회로 늘어납니다. 읽기 전용이라면 공개 저장소 읽기 권한의 fine-grained token으로 충분합니다. 변경 사항을 반영하려면 **Starring**, **Followers**, **Gists** 읽기/쓰기 권한을 허용하고, Star Lists 동기화에는 `user` 스코프의 classic token을 사용하세요. 남은 한도와 초기화 시각은 **설정 → GitHub 동기화 한도**에서 확인합니다.

### AI 제공업체와 환경 변수

**설정**에서 제공업체를 고르고 키를 직접 입력하거나, 실행 전 셸/OS 환경 변수로 전달할 수 있습니다(`.env` 파일은 자동 로드되지 않습니다).

| 제공업체 | 프로토콜 | 환경 변수 |
| --- | --- | --- |
| OpenAI | `openai-responses` | `OPENAI_API_KEY` |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY` |
| Google Gemini | `gemini` | `GEMINI_API_KEY` (또는 `GOOGLE_API_KEY`) |
| DeepSeek | `openai-chat` | `DEEPSEEK_API_KEY` |
| MiniMax | `openai-chat` | `MINIMAX_API_KEY` |
| OpenRouter | `openai-chat` | `OPENROUTER_API_KEY` |
| xAI | `openai-chat` | `XAI_API_KEY` |
| Ollama | `ollama` | 필요 없음 (`OLLAMA_HOST` 선택) |
| 사용자 지정 엔드포인트 | 직접 선택 | `ASTERISM_LLM_API_KEY` |

OpenAI 호환 사용자 지정 엔드포인트를 `https://api.groq.com`으로 설정하면 `GROQ_API_KEY`도 해당 주소에만 제한해 주입할 수 있습니다. `ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS`와 데스크톱 전용 `ASTERISM_FOLLOW_CONFIG`를 포함한 전체 목록은 [`.env.example`](.env.example)에 있습니다. 큐레이터와 AI 프로필을 파일로 관리하려면 [`config/follow.example.json`](config/follow.example.json)을 `config/follow.json`(Git 제외)으로 복사하세요.

### 실행 모드

| | 정적 웹 | 로컬 웹 | 데스크톱 |
| --- | --- | --- | --- |
| **실행 방식** | `pnpm build` 후 `apps/web/dist` 배포 | `pnpm dev` 또는 `pnpm start` | `pnpm desktop:dev` 또는 설치한 앱 |
| **데이터 위치** | IndexedDB | IndexedDB | 앱 데이터 폴더 내 파일 |
| **직접 입력 키** | 브라우저 저장소(비암호화) | 브라우저 저장소(비암호화) | OS 키체인 |
| **환경 변수 키** | 사용 불가 | 로컬 서버가 주입 | 네이티브 계층이 주입 |
| **네트워크** | 브라우저 직접 연결(CORS 제한) | 로컬 프록시 경유 | 네이티브 프록시 경유 |

로컬 서버에는 인증이 없으므로 반드시 `localhost`에서만 사용하고 외부 네트워크에 노출하지 마세요.

## 백업, 개인정보 보호 및 보안

- **비밀 정보가 없는 백업**: JSON 백업에는 라이브러리·메모·결정 기록만 담기며 API 키나 토큰은 포함되지 않습니다. **백업 파일 검사 및 복구**는 가져오기 전에 손상이나 중복을 복구하고 키처럼 보이는 값을 가립니다. 독서 큐·복습 진행률·시그널 워치리스트 같은 기기 전용 기록은 JSON 백업과 Gist 동기화에서 모두 제외됩니다. 두 탭/창에서 동시에 편집하면 오래된 쪽이 저장을 멈추고 복구 사본을 남깁니다.
- **외부로 나가는 요청**: 저장소·공개 스타·이슈 검색을 위한 GitHub API와, AI 심층 분석 시 공개 토론 검색을 위한 Hacker News뿐입니다. AI 요청은 선택한 제공업체로만 전송되며 Ollama를 쓰면 기기 안에서 끝납니다.
- **비공개 Gist 주의**: 비공개 Gist는 **목록에 노출되지 않을 뿐 암호화되어 있지 않습니다**. 링크를 아는 사람은 누구나 읽을 수 있습니다.
- **공통 프록시 보호 장치**(로컬 서버·데스크톱 동일): SSRF 차단 및 DNS Pinning, 자격 증명 전송 범위 제한(`GITHUB_TOKEN`은 `api.github.com`에만, 공식 AI 키는 기본적으로 해당 공식 도메인에만), 스타·팔로우·Gist·Star Lists로 제한된 쓰기 허용 목록(모든 GraphQL 작업은 전송 전 파싱 검사).

전체 신뢰 모델과 취약점 제보 절차는 [보안 정책](SECURITY.md)을 참고하세요.

## 개발

| 명령어 | 용도 |
| --- | --- |
| `pnpm build` | 코어·웹 빌드(번들 예산 검사 포함) |
| `pnpm start` | `http://127.0.0.1:4173`에서 프로덕션 빌드 미리 보기 |
| `pnpm typecheck` | 코어·웹 타입 검사 |
| `pnpm test` | 오프라인 단위·통합 테스트 |
| `pnpm eval` | 에이전트 평가 테스트 |
| `pnpm e2e` | Chromium Playwright 테스트 |
| `pnpm desktop:check` | Rust check, clippy, 테스트 |
| `pnpm desktop:build` | 데스크톱 설치 프로그램 빌드 |

Windows 설치 프로그램은 아직 코드 서명과 자동 업데이트를 지원하지 않습니다. 자세한 내용은 [릴리스 가이드](docs/releasing.md)를 확인하세요.

```text
apps/web         React 19 + Vite 8 웹 앱 및 로컬 서버
apps/desktop     Tauri v2 데스크톱 셸(Rust)
packages/core    플랫폼 독립 TypeScript(시그널, 동기화, 검색, AI)
shared           두 프록시가 공유하는 보안 테스트 벡터
docs             아키텍처, 디자인 시스템, 릴리스 가이드
```

## 문서

- [아키텍처](docs/architecture.md) · [디자인 시스템](docs/design-system.md) · [데스크톱 앱](apps/desktop/README.md) · [기여 가이드](CONTRIBUTING.md) · [보안 정책](SECURITY.md) · [변경 기록](CHANGELOG.md)

## 라이선스

[MIT](LICENSE) © 2026 HowHaoChih
