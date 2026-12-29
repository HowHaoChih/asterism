import type { SupportedLocale } from "@asterism/core";

/** Why a step could not go on, in terms of what helps. */
export type GistProblem = "signIn" | "permission" | "rateLimit" | "offline" | "notFound" | "notWritable" | "account" | "other";

/** Copy of the steps that lead to the first sync, on the sign-in card and in the sync dialog. */
export interface GistOnboardingStrings {
  signInTitle: string;
  signIn: string;
  signInWithToken: string;
  signInAction: string;
  searching: string;
  foundOne: string;
  foundMany: string;
  previewHint: string;
  chooseHint: string;
  updated: (time: string) => string;
  unknownTime: string;
  preview: string;
  noneTitle: string;
  noneHint: string;
  appeared: string;
  unsureTitle: string;
  unsureHint: string;
  unsureLocked: string;
  unsureUnnamed: string;
  searchAgain: string;
  unsureNone: string;
  checkGithub: string;
  createAnyway: string;
  /** After an old upload of an unknown account: what is not known, and the yes to it. */
  legacyNone: string;
  legacyCreate: string;
  advanced: string;
  foreignTitle: string;
  foreignHint: string;
  foreignAction: string;
  searchFailed: string;
  compareFailed: string;
  retry: string;
  signInAgain: string;
  authorize: string;
  problems: Record<GistProblem, string>;
  setUp: string;
  linked: string;
  compare: string;
}

export const GIST_ONBOARDING_STRINGS: Record<SupportedLocale, GistOnboardingStrings> = {
  "zh-TW": {
    signInTitle: "先登入 GitHub",
    signIn: "登入後會自動尋找你的同步資料。登入資訊只留在這台裝置。",
    signInWithToken: "請先在 GitHub 設定完成登入，或填入具 Gist 權限的 Token。登入資訊只留在這台裝置。",
    signInAction: "使用 GitHub 登入",
    searching: "正在尋找你的同步資料…",
    foundOne: "找到你的同步 Gist",
    foundMany: "選擇要使用的同步 Gist",
    previewHint: "先看差異，確認前不會變更任何資料。",
    chooseHint: "帳號中有多份同步資料，最近更新的排在最前面。",
    updated: (time) => `更新於 ${time}`,
    unknownTime: "更新時間不明",
    preview: "預覽差異",
    noneTitle: "建立你的同步 Gist",
    noneHint: "這個帳號還沒有同步資料。按下建立後，會上傳以下內容：",
    appeared: "剛剛找到既有的同步 Gist，因此沒有另外建立。",
    unsureTitle: "還不確定 Gist 是否已建立",
    unsureHint: "GitHub 沒有回覆明確的建立結果。請等約一分鐘再重新尋找，確認後再決定。",
    unsureLocked: "先前有一次建立沒有明確結果，也無法得知是用哪個帳號建立的。為了避免重複，這台裝置不會再建立。請先重新尋找；如果 GitHub 上沒有，請在另一台裝置建立，再回來尋找。",
    unsureUnnamed: "上次建立沒有明確結果，而 GitHub 沒有說明目前是哪個帳號，因此無法確認能否再建立。請重新登入，或改用能讀取帳號資料的 Token。",
    searchAgain: "重新尋找",
    unsureNone: "剛才重新尋找仍沒有找到，但上次的 Gist 可能稍後才會出現。再建立一次可能會有兩份。",
    checkGithub: "到 GitHub 查看我的 Gist",
    createAnyway: "我已確認 GitHub 上沒有這份 Gist，要再建立一次。",
    legacyNone:
      "舊版留下一次結果不明的上傳：不知道當時用的是哪個帳號，也不知道 GitHub 是否已建立 Gist。剛才用目前的帳號完整尋找後沒有找到，但它可能稍後才出現，或屬於其他帳號。再建立一次可能會有兩份。",
    legacyCreate: "我知道原本的結果不明、可能會重複，要用目前的帳號以上方內容建立一次。",
    advanced: "進階：輸入 Gist ID",
    foreignTitle: "已綁定的 Gist 不在這個帳號中",
    foreignHint: "可能換了帳號，或 Gist 已刪除。為避免混入其他帳號的資料，已停止比對。這台裝置的資料會保留。",
    foreignAction: "解除綁定並重新尋找",
    searchFailed: "還無法確認是否有同步資料",
    compareFailed: "還無法比對已綁定的 Gist",
    retry: "再試一次",
    signInAgain: "重新登入 GitHub",
    authorize: "重新授權 GitHub",
    problems: {
      signIn: "GitHub 登入已失效（401）。重新登入後可以繼續同步。",
      permission: "目前的登入沒有 Gist 權限（403）。重新授權後可以繼續同步。",
      rateLimit: "已達 GitHub 的請求上限，請等幾分鐘再試。",
      offline: "無法連線到 GitHub，請檢查網路後再試。",
      notFound: "找不到這個 Gist（404）。它可能已刪除，或屬於其他帳號。",
      notWritable: "目前的帳號無法寫入這個 Gist，Gist 沒有更新。請用擁有它的帳號重新登入。",
      account:
        "GitHub 沒有說明目前是哪個帳號，因此沒有送出任何資料。請重新登入 GitHub，或改用能讀取帳號資料的 Token，再建立一次。",
      other: "GitHub 沒有傳回可用的結果，請再試一次。",
    },
    setUp: "設定 Gist 同步",
    linked: "已綁定同步 Gist，可以繼續比對。",
    compare: "比對與同步",
  },
  "zh-CN": {
    signInTitle: "先登录 GitHub",
    signIn: "登录后会自动查找你的同步数据。登录信息只留在这台设备。",
    signInWithToken: "请先在 GitHub 设置完成登录，或填入具有 Gist 权限的 Token。登录信息只留在这台设备。",
    signInAction: "使用 GitHub 登录",
    searching: "正在查找你的同步数据…",
    foundOne: "找到你的同步 Gist",
    foundMany: "选择要使用的同步 Gist",
    previewHint: "先看差异，确认前不会更改任何数据。",
    chooseHint: "账号中有多份同步数据，最近更新的排在最前面。",
    updated: (time) => `更新于 ${time}`,
    unknownTime: "更新时间不明",
    preview: "预览差异",
    noneTitle: "创建你的同步 Gist",
    noneHint: "这个账号还没有同步数据。点击创建后，会上传以下内容：",
    appeared: "刚刚找到已有的同步 Gist，因此没有另外创建。",
    unsureTitle: "还不确定 Gist 是否已创建",
    unsureHint: "GitHub 没有返回明确的创建结果。请等约一分钟再重新查找，确认后再决定。",
    unsureLocked: "之前有一次创建没有明确结果，也无法得知是用哪个账号创建的。为了避免重复，这台设备不会再创建。请先重新查找；如果 GitHub 上没有，请在另一台设备创建，再回来查找。",
    unsureUnnamed: "上次创建没有明确结果，而 GitHub 没有说明当前是哪个账号，因此无法确认能否再创建。请重新登录，或改用能读取账号信息的 Token。",
    searchAgain: "重新查找",
    unsureNone: "刚才重新查找仍没有找到，但上次的 Gist 可能稍后才会出现。再创建一次可能会有两份。",
    checkGithub: "到 GitHub 查看我的 Gist",
    createAnyway: "我已确认 GitHub 上没有这份 Gist，要再创建一次。",
    legacyNone:
      "旧版留下一次结果不明的上传：不知道当时用的是哪个账号，也不知道 GitHub 是否已创建 Gist。刚才用当前账号完整查找后没有找到，但它可能稍后才出现，或属于其他账号。再创建一次可能会有两份。",
    legacyCreate: "我知道原来的结果不明、可能会重复，要用当前账号以上方内容创建一次。",
    advanced: "高级：输入 Gist ID",
    foreignTitle: "已绑定的 Gist 不在这个账号中",
    foreignHint: "可能换了账号，或 Gist 已删除。为避免混入其他账号的数据，已停止比对。这台设备的数据会保留。",
    foreignAction: "解除绑定并重新查找",
    searchFailed: "还无法确认是否有同步数据",
    compareFailed: "还无法比对已绑定的 Gist",
    retry: "再试一次",
    signInAgain: "重新登录 GitHub",
    authorize: "重新授权 GitHub",
    problems: {
      signIn: "GitHub 登录已失效（401）。重新登录后可以继续同步。",
      permission: "当前的登录没有 Gist 权限（403）。重新授权后可以继续同步。",
      rateLimit: "已达 GitHub 的请求上限，请等几分钟再试。",
      offline: "无法连接到 GitHub，请检查网络后再试。",
      notFound: "找不到这个 Gist（404）。它可能已删除，或属于其他账号。",
      notWritable: "当前的账号无法写入这个 Gist，Gist 没有更新。请用拥有它的账号重新登录。",
      account:
        "GitHub 没有说明当前是哪个账号，因此没有发送任何数据。请重新登录 GitHub，或改用能读取账号信息的 Token，再创建一次。",
      other: "GitHub 没有返回可用的结果，请再试一次。",
    },
    setUp: "设置 Gist 同步",
    linked: "已绑定同步 Gist，可以继续比对。",
    compare: "比对与同步",
  },
  en: {
    signInTitle: "Sign in to GitHub first",
    signIn: "Your sync data is found for you after signing in. The sign-in stays on this device.",
    signInWithToken:
      "Sign in from the GitHub settings first, or set a token with Gist permission there. It stays on this device.",
    signInAction: "Sign in with GitHub",
    searching: "Looking for your sync data…",
    foundOne: "Your sync Gist was found",
    foundMany: "Choose a sync Gist",
    previewHint: "See the differences first. Nothing changes until you confirm.",
    chooseHint: "This account has more than one. The latest is at the top.",
    updated: (time) => `Updated ${time}`,
    unknownTime: "Update time unknown",
    preview: "Preview differences",
    noneTitle: "Create your sync Gist",
    noneHint: "This account has no sync data yet. Creating the Gist uploads the following:",
    appeared: "A sync Gist was found just now, so no second one was created.",
    unsureTitle: "The Gist may or may not exist",
    unsureHint: "GitHub did not give a clear answer to the creation. Wait about a minute, search again, then decide.",
    unsureLocked: "An earlier creation got no clear answer, and it is not known which account it came from. To avoid a second Gist, this device does not create one. Search again first. If GitHub has none, create it on another device and search here afterwards.",
    unsureUnnamed: "The last creation got no clear answer, and GitHub does not say which account this is, so it is not clear whether another one is safe. Sign in again, or use a token that can read the account.",
    searchAgain: "Search again",
    unsureNone: "The search found nothing just now, but the Gist of the last try may appear later. Creating again could leave you with two.",
    checkGithub: "See my Gists on GitHub",
    createAnyway: "I checked that the Gist is not on GitHub. Create it again.",
    legacyNone:
      "An earlier version left an upload with an unknown result: it is not known which account it used, or whether GitHub created the Gist. A complete search with the current account found nothing just now, but the Gist may appear later or belong to another account. Creating one now could leave you with two.",
    legacyCreate: "I know that the earlier result is unknown and that this may be a duplicate. Create one Gist with the current account and the content above.",
    advanced: "Advanced: enter a Gist ID",
    foreignTitle: "The linked Gist is not in this account",
    foreignHint:
      "The account may have changed, or the Gist was deleted. Nothing was compared, so that data of two accounts does not mix. The data on this device stays.",
    foreignAction: "Unlink and search again",
    searchFailed: "Could not check for sync data yet",
    compareFailed: "Could not compare the linked Gist yet",
    retry: "Try again",
    signInAgain: "Sign in to GitHub again",
    authorize: "Authorize GitHub again",
    problems: {
      signIn: "The GitHub sign-in is no longer valid (401). Sign in again to continue the sync.",
      permission: "This sign-in has no Gist permission (403). Authorize it again to continue the sync.",
      rateLimit: "The GitHub request limit was reached. Wait a few minutes, then try again.",
      offline: "GitHub could not be reached. Check your connection, then try again.",
      notFound: "This Gist was not found (404). It may be deleted or belong to another account.",
      notWritable:
        "This account cannot write to the Gist, so the Gist was not updated. Sign in with the account that owns it.",
      account:
        "GitHub does not say which account this is, so nothing was sent. Sign in to GitHub again, or use a token that can read the account, then create the Gist.",
      other: "GitHub did not return a usable result. Try again.",
    },
    setUp: "Set up Gist sync",
    linked: "A sync Gist is linked. You can go on and compare.",
    compare: "Compare and sync",
  },
  ja: {
    signInTitle: "まず GitHub にログイン",
    signIn: "ログインすると同期データを自動で探します。ログイン情報はこの端末にだけ保存されます。",
    signInWithToken:
      "先に GitHub の設定でログインするか、Gist 権限のあるトークンを設定してください。この端末にだけ保存されます。",
    signInAction: "GitHub でログイン",
    searching: "同期データを探しています…",
    foundOne: "同期用の Gist が見つかりました",
    foundMany: "使用する同期用 Gist を選択",
    previewHint: "まず差分を確認します。確定するまで何も変わりません。",
    chooseHint: "このアカウントには複数の同期データがあります。更新が新しい順に並んでいます。",
    updated: (time) => `更新：${time}`,
    unknownTime: "更新日時は不明",
    preview: "差分をプレビュー",
    noneTitle: "同期用の Gist を作成",
    noneHint: "このアカウントにはまだ同期データがありません。作成すると次の内容をアップロードします：",
    appeared: "既存の同期用 Gist が見つかったため、新しく作成しませんでした。",
    unsureTitle: "Gist が作成されたか確認できません",
    unsureHint: "GitHub から作成結果の明確な応答がありませんでした。1 分ほど待って探し直してから決めてください。",
    unsureLocked: "以前の作成結果が確認できず、どのアカウントで作成したかも分かりません。重複を避けるため、この端末では作成しません。先に探し直してください。GitHub にない場合は、別の端末で作成してからここで探してください。",
    unsureUnnamed: "前回の作成結果が確認できず、現在のアカウントも GitHub から確認できないため、再作成してよいか判断できません。ログインし直すか、アカウント情報を読み取れるトークンを使ってください。",
    searchAgain: "もう一度探す",
    unsureNone: "探し直しても見つかりませんでしたが、前回の Gist が後から現れることがあります。もう一度作成すると 2 つになる可能性があります。",
    checkGithub: "GitHub で自分の Gist を確認",
    createAnyway: "GitHub にこの Gist がないことを確認しました。もう一度作成します。",
    legacyNone:
      "以前のバージョンに、結果の分からないアップロードが残っています。どのアカウントで送ったか、GitHub に Gist が作成されたかは分かりません。現在のアカウントで最後まで探しても見つかりませんでしたが、後から現れるか、別のアカウントにある可能性があります。いま作成すると 2 つになる可能性があります。",
    legacyCreate: "以前の結果が不明で、重複する可能性があることを理解しました。現在のアカウントで、上の内容を使って 1 回作成します。",
    advanced: "詳細設定：Gist ID を入力",
    foreignTitle: "リンク中の Gist はこのアカウントにありません",
    foreignHint:
      "アカウントが変わったか、Gist が削除された可能性があります。別のアカウントのデータが混ざらないよう比較を止めました。この端末のデータは残ります。",
    foreignAction: "リンクを解除して探し直す",
    searchFailed: "同期データの有無をまだ確認できません",
    compareFailed: "リンク中の Gist をまだ比較できません",
    retry: "もう一度試す",
    signInAgain: "GitHub に再ログイン",
    authorize: "GitHub を再認可",
    problems: {
      signIn: "GitHub のログインが無効になりました（401）。再ログインすると同期を続けられます。",
      permission: "このログインには Gist の権限がありません（403）。再認可すると同期を続けられます。",
      rateLimit: "GitHub のリクエスト上限に達しました。数分待ってからもう一度お試しください。",
      offline: "GitHub に接続できません。ネットワークを確認してもう一度お試しください。",
      notFound: "この Gist が見つかりません（404）。削除されたか、別のアカウントのものかもしれません。",
      notWritable:
        "このアカウントでは書き込めないため、Gist は更新されていません。所有するアカウントで再ログインしてください。",
      account:
        "現在のアカウントを GitHub から確認できないため、何も送信していません。GitHub に再ログインするか、アカウント情報を読み取れるトークンを使って、もう一度作成してください。",
      other: "GitHub から有効な結果が返りませんでした。もう一度お試しください。",
    },
    setUp: "Gist 同期を設定",
    linked: "同期用 Gist とリンク済みです。続けて比較できます。",
    compare: "比較と同期",
  },
  ko: {
    signInTitle: "먼저 GitHub에 로그인하세요",
    signIn: "로그인하면 동기화 데이터를 자동으로 찾습니다. 로그인 정보는 이 기기에만 남습니다.",
    signInWithToken:
      "먼저 GitHub 설정에서 로그인하거나 Gist 권한이 있는 토큰을 설정하세요. 이 기기에만 남습니다.",
    signInAction: "GitHub로 로그인",
    searching: "동기화 데이터를 찾는 중…",
    foundOne: "동기화용 Gist를 찾았습니다",
    foundMany: "사용할 동기화용 Gist 선택",
    previewHint: "먼저 차이를 확인합니다. 확인하기 전에는 아무것도 바뀌지 않습니다.",
    chooseHint: "이 계정에 동기화 데이터가 여러 개 있습니다. 최근에 업데이트된 순서입니다.",
    updated: (time) => `업데이트: ${time}`,
    unknownTime: "업데이트 시간 알 수 없음",
    preview: "차이 미리보기",
    noneTitle: "동기화용 Gist 만들기",
    noneHint: "이 계정에는 아직 동기화 데이터가 없습니다. 만들면 다음 내용을 업로드합니다:",
    appeared: "방금 기존 동기화용 Gist를 찾아 새로 만들지 않았습니다.",
    unsureTitle: "Gist가 만들어졌는지 확실하지 않습니다",
    unsureHint: "GitHub에서 만들기 결과를 명확히 알려 주지 않았습니다. 1분쯤 기다렸다가 다시 찾은 뒤 결정하세요.",
    unsureLocked: "이전 만들기 결과를 확인하지 못했고, 어느 계정으로 만든 것인지도 알 수 없습니다. 중복을 막기 위해 이 기기에서는 만들지 않습니다. 먼저 다시 찾아보세요. GitHub에 없으면 다른 기기에서 만든 뒤 여기서 찾으세요.",
    unsureUnnamed: "지난번 만들기 결과를 확인하지 못했고, GitHub에서 현재 계정도 확인할 수 없어 다시 만들어도 되는지 알 수 없습니다. 다시 로그인하거나 계정 정보를 읽을 수 있는 토큰을 사용하세요.",
    searchAgain: "다시 찾기",
    unsureNone: "다시 찾아도 없었지만 지난번 Gist가 나중에 나타날 수 있습니다. 다시 만들면 두 개가 될 수 있습니다.",
    checkGithub: "GitHub에서 내 Gist 보기",
    createAnyway: "GitHub에 이 Gist가 없음을 확인했습니다. 다시 만듭니다.",
    legacyNone:
      "이전 버전에 결과를 알 수 없는 업로드가 남아 있습니다. 어느 계정으로 보냈는지, GitHub에 Gist가 만들어졌는지 알 수 없습니다. 현재 계정으로 끝까지 찾아도 없었지만 나중에 나타나거나 다른 계정에 있을 수 있습니다. 지금 만들면 두 개가 될 수 있습니다.",
    legacyCreate: "이전 결과를 알 수 없고 중복될 수 있음을 이해했습니다. 현재 계정으로 위 내용을 사용해 한 번 만듭니다.",
    advanced: "고급: Gist ID 입력",
    foreignTitle: "연결된 Gist가 이 계정에 없습니다",
    foreignHint:
      "계정이 바뀌었거나 Gist가 삭제되었을 수 있습니다. 다른 계정의 데이터와 섞이지 않도록 비교를 멈췄습니다. 이 기기의 데이터는 그대로 남습니다.",
    foreignAction: "연결 해제하고 다시 찾기",
    searchFailed: "동기화 데이터가 있는지 아직 확인할 수 없습니다",
    compareFailed: "연결된 Gist를 아직 비교할 수 없습니다",
    retry: "다시 시도",
    signInAgain: "GitHub에 다시 로그인",
    authorize: "GitHub 다시 승인",
    problems: {
      signIn: "GitHub 로그인이 만료되었습니다(401). 다시 로그인하면 동기화를 이어서 할 수 있습니다.",
      permission: "현재 로그인에는 Gist 권한이 없습니다(403). 다시 승인하면 동기화를 이어서 할 수 있습니다.",
      rateLimit: "GitHub 요청 한도에 도달했습니다. 몇 분 뒤에 다시 시도하세요.",
      offline: "GitHub에 연결할 수 없습니다. 네트워크를 확인한 뒤 다시 시도하세요.",
      notFound: "이 Gist를 찾을 수 없습니다(404). 삭제되었거나 다른 계정의 것일 수 있습니다.",
      notWritable:
        "현재 계정은 이 Gist에 쓸 수 없어 Gist가 업데이트되지 않았습니다. Gist를 소유한 계정으로 다시 로그인하세요.",
      account:
        "GitHub에서 현재 계정을 확인할 수 없어 아무것도 보내지 않았습니다. GitHub에 다시 로그인하거나 계정 정보를 읽을 수 있는 토큰을 사용한 뒤 다시 만드세요.",
      other: "GitHub에서 쓸 수 있는 결과를 받지 못했습니다. 다시 시도하세요.",
    },
    setUp: "Gist 동기화 설정",
    linked: "동기화용 Gist가 연결되어 있습니다. 이어서 비교할 수 있습니다.",
    compare: "비교 및 동기화",
  },
};

/** What a failure code means to someone setting up sync; `other` has a text of its own elsewhere. */
export function gistProblem(code: string): GistProblem {
  switch (code) {
    case "gist_sync.unauthorized":
      return "signIn";
    case "gist_sync.missing_scope":
      return "permission";
    case "gist_sync.rate_limit":
      return "rateLimit";
    case "gist_sync.network_error":
      return "offline";
    case "gist_sync.not_found":
      return "notFound";
    case "gist_sync.account_unknown":
      return "account";
    case "gist_sync.not_writable":
      return "notWritable";
    default:
      return "other";
  }
}
