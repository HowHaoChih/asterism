import { useMemo, useState } from "react";
import { Check, UserPlus } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { AvatarStack, UserAvatar } from "../../components/UserAvatar";
import { createTranslator } from "../../i18n";
import { listStarterPacks, type StarterPackId } from "../../store/starterPacks";
import { resolveColdStartErrorKey } from "./helpers";
import { getColdStartBridge, type ColdStartFollowingPreview } from "../../store/coldStartBridge";
import { MiniConstellation } from "../people/MiniConstellation";
import { FollowingImportPanel } from "./FollowingImportPanel";

/** A rim of light that fades in over the card border on hover. */
const PACK_GLOW =
  "relative after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:opacity-0 " +
  "after:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ink)_14%,transparent)] " +
  "after:bg-[radial-gradient(ellipse_at_top,color-mix(in_srgb,var(--ink)_4%,transparent),transparent_70%)] " +
  "after:transition-opacity after:duration-[160ms] hover:after:opacity-100";

export interface ColdStartCardProps {
  locale: SupportedLocale;
  /** The GitHub login configured in Settings ("" when not set). */
  githubLogin: string;
  /** True while the built-in demo snapshot is still loaded. */
  demoMode: boolean;
  /** The GitHub Following switch in Settings; while it is off nothing is offered to be followed. */
  followSyncEnabled?: boolean;
  /** Logins already followed; a pack whose authors are all here reads as applied. */
  trackedLogins?: readonly string[];
  onGoToSettings: () => void;
}

/**
 * Cold-start entry point shown when the user tracks nobody yet.
 *
 * It offers the two ways out of an empty People list: apply a Starter Pack
 * (with a roster preview before anything is applied) or import the GitHub
 * following list (with a preview of how many people will be added).
 */
export function ColdStartCard({
  locale,
  githubLogin,
  demoMode,
  followSyncEnabled = true,
  trackedLogins = [],
  onGoToSettings,
}: ColdStartCardProps) {
  const tr = useMemo(() => createTranslator(locale), [locale]);
  const packs = useMemo(() => listStarterPacks(locale), [locale]);
  const [previewPack, setPreviewPack] = useState<StarterPackId | null>(null);
  const [followingPreview, setFollowingPreview] = useState<ColdStartFollowingPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The pack that waits for the user's confirmation.
  const [confirmingPack, setConfirmingPack] = useState<StarterPackId | null>(null);
  // Whether the applied people are followed on GitHub as well.
  const [syncToGithub, setSyncToGithub] = useState(true);

  // Demo follows are sample data, so nothing counts as applied there.
  const tracked = useMemo(
    () => new Set(demoMode ? [] : trackedLogins.map((login) => login.toLowerCase())),
    [demoMode, trackedLogins],
  );

  // A live session with a GitHub login can mirror the pack to the account.
  const canSyncToGithub = !demoMode && followSyncEnabled && Boolean(githubLogin);

  const applyPack = (packId: StarterPackId, follow: boolean) => {
    const bridge = getColdStartBridge();
    if (!bridge) {
      setError(tr("coldstart.unavailable"));
      return;
    }
    bridge.applyStarterPack(packId, { syncToGithub: follow });
    setPreviewPack(null);
    setConfirmingPack(null);
  };

  const handleApplyPack = (packId: StarterPackId) => {
    if (canSyncToGithub) {
      // The pack changes the GitHub following list, so it is confirmed first.
      setConfirmingPack(packId);
      return;
    }
    applyPack(packId, false);
  };

  const handlePreviewFollowing = async (username: string) => {
    const bridge = getColdStartBridge();
    if (!bridge) {
      setError(tr("coldstart.unavailable"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const preview = await bridge.previewFollowing(username);
      setFollowingPreview(preview);
    } catch (err) {
      setError(tr(resolveColdStartErrorKey(err, tr("toast.invalidGithubLogin"))));
    } finally {
      setBusy(false);
    }
  };

  const handleCommitFollowing = async () => {
    const bridge = getColdStartBridge();
    if (!bridge) {
      setError(tr("coldstart.unavailable"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const outcome = await bridge.commitFollowing();
      if (outcome.ok) setFollowingPreview(null);
      else setError(outcome.error ?? tr("coldstart.error.generic"));
    } catch (err) {
      setError(tr(resolveColdStartErrorKey(err, tr("toast.invalidGithubLogin"))));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelFollowing = () => {
    getColdStartBridge()?.cancelFollowing();
    setFollowingPreview(null);
  };

  return (
    <section className="min-w-0" aria-labelledby="coldstart-title" data-testid="coldstart-card">
      <h2 id="coldstart-title" className="heading-section m-0">
        {tr(demoMode ? "coldstart.demoTitle" : "coldstart.title")}
      </h2>
      <p className="mt-1 mb-0 text-[12.5px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
        {tr(demoMode ? "coldstart.demoSubtitle" : "coldstart.subtitle")}
      </p>

      <div className="card-surface mt-3 p-4">
        <h3 className="m-0 text-[13px] font-semibold" style={{ color: "var(--ink)" }}>
          {tr("coldstart.followingTitle")}
        </h3>
        <p className="mt-0.5 mb-3 text-[12px]" style={{ color: "var(--ink-muted)" }}>
          {tr("coldstart.followingDesc")}
        </p>
        <FollowingImportPanel
          tr={tr}
          primary
          username={githubLogin}
          hasLogin={Boolean(githubLogin)}
          busy={busy}
          preview={followingPreview}
          onGoToSettings={onGoToSettings}
          onPreview={(username) => void handlePreviewFollowing(username)}
          onApply={() => void handleCommitFollowing()}
          onCancel={handleCancelFollowing}
        />
        {error && (
          <p role="alert" className="mt-3 mb-0 text-[12px]" style={{ color: "var(--status-danger)" }}>
            {error}
          </p>
        )}
      </div>

      <h3 className="mt-6 mb-3 text-[13px] font-semibold" style={{ color: "var(--ink)" }}>
        {tr("coldstart.starterPacksTitle")}
      </h3>
      <ul className="m-0 grid list-none grid-cols-1 items-stretch gap-3 p-0 lg:grid-cols-2">
        {packs.map((pack) => {
          const expanded = previewPack === pack.id;
          const applied = pack.authors.every((login) => tracked.has(login.toLowerCase()));
          return (
            <li
              key={pack.id}
              data-testid={`coldstart-pack-${pack.id}`}
              className={`card-surface card-interactive ${PACK_GLOW} flex min-h-[148px] min-w-0 flex-col p-4 ${
                expanded ? "lg:col-span-2" : ""
              }`}
            >
              <div className="flex flex-1 gap-3">
                <MiniConstellation seed={pack.id} lit={applied} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[14px] font-semibold" style={{ color: "var(--ink)" }}>
                    {pack.title}
                  </span>
                  <p
                    className="mt-1 mb-0 line-clamp-2 text-[13px] leading-[1.5]"
                    style={{ color: "var(--ink-muted)" }}
                    title={pack.description}
                  >
                    {pack.description}
                  </p>
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-4">
                    <span className="inline-flex items-center gap-2">
                      <AvatarStack items={pack.members} max={5} size={24} />
                      <span className="tabular text-[12px]" style={{ color: "var(--ink-muted)" }}>
                        {tr("coldstart.packMembers", { count: pack.authors.length })}
                      </span>
                    </span>
                    <span className="ml-auto inline-flex flex-wrap items-center justify-end gap-1">
                      <button
                        type="button"
                        className="btn-ghost h-7"
                        style={{ padding: "0 8px", fontSize: 12 }}
                        aria-expanded={expanded}
                        data-testid={`coldstart-pack-${pack.id}-preview`}
                        onClick={() => setPreviewPack(expanded ? null : pack.id)}
                      >
                        {expanded ? tr("coldstart.packHideRoster") : tr("coldstart.packPreviewRoster")}
                      </button>
                      <button
                        type="button"
                        className={`${applied ? "btn-ghost" : "btn-secondary"} h-7`}
                        style={{ padding: "0 10px", fontSize: 12.5 }}
                        disabled={applied}
                        onClick={() => handleApplyPack(pack.id)}
                      >
                        {applied && <Check size={13} weight="bold" />}
                        {applied ? tr("coldstart.packApplied") : tr("coldstart.packApply")}
                      </button>
                    </span>
                  </div>
                </div>
              </div>
              {expanded && (
                <ul
                  className="m-0 mt-3 grid list-none grid-cols-1 gap-x-8 gap-y-2 border-t p-0 pt-3 sm:grid-cols-2"
                  style={{ borderColor: "var(--divider)" }}
                  data-testid={`coldstart-pack-${pack.id}-roster`}
                  aria-label={tr("coldstart.packRosterAria", { title: pack.title })}
                >
                  {pack.members.map(({ login, note, weight, avatarUrl }) => (
                    <li key={login} className="flex min-w-0 items-start gap-2.5 text-[12.5px] leading-5">
                      <UserAvatar login={login} avatarUrl={avatarUrl} size={20} />
                      <div className="min-w-0 flex-1 break-words">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-mono-code" style={{ color: "var(--ink)" }}>
                            @{login}
                          </span>
                          {weight > 1 && (
                            <span className="shrink-0 text-[11px] tabular" style={{ color: "var(--ink-muted)" }}>
                              {tr("coldstart.packWeight", { weight })}
                            </span>
                          )}
                        </div>
                        {note && <div style={{ color: "var(--ink-muted)" }}>{note}</div>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>

      {confirmingPack && (
        <div
          role="dialog"
          aria-label={tr("coldstart.packApply")}
          className="card-surface mt-3 flex flex-wrap items-center justify-between gap-3 p-4"
          data-testid="coldstart-pack-confirm"
        >
          <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 text-[12.5px] leading-[1.5]">
            <input
              type="checkbox"
              checked={syncToGithub}
              onChange={(e) => setSyncToGithub(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)] cursor-pointer"
              data-testid="coldstart-pack-sync-github"
            />
            <span>
              {tr("people.starterPack.syncToGithub")}
              <span className="ml-1 tabular" style={{ color: "var(--ink-muted)" }}>
                {tr("coldstart.packMembers", {
                  count:
                    listStarterPacks(locale).find((p) => p.id === confirmingPack)?.authors.length ??
                    0,
                })}
              </span>
            </span>
          </label>
          <span className="inline-flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="btn-ghost h-7"
              style={{ padding: "0 10px", fontSize: 12.5 }}
              onClick={() => setConfirmingPack(null)}
            >
              {tr("library.cancel")}
            </button>
            <button
              type="button"
              className="btn-primary h-7"
              style={{ padding: "0 12px", fontSize: 12.5 }}
              data-testid="coldstart-pack-confirm-apply"
              onClick={() => applyPack(confirmingPack, syncToGithub)}
            >
              {tr("coldstart.packApply")}
            </button>
          </span>
        </div>
      )}

      {demoMode && (
        <p className="mt-3 mb-0 flex items-start gap-2 text-[12px]" style={{ color: "var(--ink-muted)" }}>
          <UserPlus size={13} className="mt-0.5 shrink-0" />
          <span>{tr("coldstart.demoNotice")}</span>
        </p>
      )}
    </section>
  );
}
