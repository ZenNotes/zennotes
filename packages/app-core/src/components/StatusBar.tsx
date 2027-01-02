import { useEffect, useState } from "react";
import { useStore } from "../store";
import type { NoteContent } from "@shared/ipc";
import { backlinkCountLabel, useNoteStats } from "../lib/note-stats";
import { WordCountText } from "./WordCountText";
import { useClearHoveredLink, useHoveredLinkStore } from "../lib/hovered-link";
import {
  cloudSyncAttentionLabel,
  cloudSyncAttentionIsSettingsOnly,
  cloudSyncNeedsUser,
  cloudSyncShownPhase,
  cloudVaultRemovalLabel,
  cloudVaultRemovalMessage,
  cancelCloudSignInFromStatusBar,
  connectCloudAccountFromStatusBar,
  formatRelativeSyncTime,
  openCloudConflictReview,
  openCloudSettingsConflictPrompt,
  resolvableCloudConflictCount,
  syncCloudVaultWithStatus,
  type CloudSyncPhase,
  useCloudSyncStatusStore,
} from "../lib/cloud-auto-sync";
import {
  openRemoteMirrorOnline,
  remoteMirrorStatusLine,
  setRemoteMirrorPaused,
  syncRemoteMirrorNow,
} from "../lib/remote-mirror-sync";
import { requestSettingsTarget } from "../lib/settings-navigation";
import { cloudSyncRefusedPathsLabel } from "@zennotes/shared-domain/cloud-error-copy";

/**
 * Footer strip showing quick stats for the active note: backlinks,
 * word count, character count, and estimated read time. Modelled on
 * the Obsidian status bar.
 *
 * Backlinks use the `wikilinks` field populated by the main process
 * on every `readMeta` call, so we don't need to re-scan note bodies
 * at render time.
 */
export function StatusBar({ note }: { note: NoteContent | null }): JSX.Element {
  const cursorPosition = useStore((s) => s.editorCursorPosition);
  const selectedWords = useStore((s) => s.editorSelectionWords);
  const syncSource = useCloudSyncStatusStore((state) => state.source);
  const { words, characters, minutes, backlinks } = useNoteStats(note);

  // The target of the link the mouse is over (browser-style), shown on the left.
  const hoveredLink = useHoveredLinkStore((s) => s.href);

  useClearHoveredLink(note?.path);

  return (
    <div
      className="flex h-8 shrink-0 items-center justify-between gap-2 px-3 text-xs text-ink-500 sm:gap-5 sm:px-6"
      style={{ borderTop: "1px solid var(--glass-stroke)" }}
    >
      <span
        data-hovered-link
        className="min-w-0 flex-1 truncate font-mono text-ink-400"
        title={hoveredLink ?? undefined}
      >
        {hoveredLink}
      </span>
      <div className="flex shrink-0 items-center gap-2 sm:gap-5">
        {syncSource === "remote" ? (
          <RemoteMirrorSyncStatus separated={note !== null} />
        ) : (
          <CloudSyncStatus separated={note !== null} />
        )}
        {note && (
          <>
            <Stat
              className={`hidden lg:inline ${selectedWords === null ? "" : "invisible xl:visible"}`}
            >
              {backlinkCountLabel(backlinks)}
            </Stat>
            <Stat className="hidden lg:inline">
              <WordCountText words={words} selected={selectedWords} overlap />
            </Stat>
            <Stat className="hidden lg:inline">
              {characters.toLocaleString()} characters
            </Stat>
            <Stat className="hidden lg:inline">{minutes} min read</Stat>
            {cursorPosition && (
              <span
                data-editor-position
                className="hidden tabular-nums lg:inline"
                title={`Line ${cursorPosition.line}, column ${cursorPosition.column}`}
              >
                Ln {cursorPosition.line}, Col {cursorPosition.column}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Sync at a glance in the minimal interface: beside the vault name, and on the
 * line of the top right pane while the sidebar is hidden. Cloud is on screen
 * in one of the two in every state, signed out included.
 */
export function CompactSyncStatus({
  iconOnly = false,
}: {
  /** No room for the word Connect: it stays in the tooltip. */
  iconOnly?: boolean;
}): JSX.Element | null {
  const source = useCloudSyncStatusStore((state) => state.source);
  return source === "remote" ? (
    <RemoteMirrorSyncStatus separated={false} compact />
  ) : (
    <CloudSyncStatus separated={false} compact iconOnly={iconOnly} />
  );
}

/**
 * A window on an offline copy of a server vault (#1108). Offline is a calm
 * state here, not an error: every save is on this computer, and the row
 * counts what waits for the server.
 */
export function RemoteMirrorSyncStatus({
  separated,
  compact = false,
}: {
  separated: boolean;
  /** Only the icon, beside the vault name in the minimal interface. */
  compact?: boolean;
}): JSX.Element | null {
  const phase = useCloudSyncStatusStore((state) => state.phase);
  const error = useCloudSyncStatusStore((state) => state.error);
  const mirror = useCloudSyncStatusStore((state) => state.mirror);
  const lastSyncedAt = useCloudSyncStatusStore((state) => state.lastSyncedAt);
  const lastSummary = useCloudSyncStatusStore((state) => state.lastSummary);
  const line = remoteMirrorStatusLine({ phase, error, mirror, lastSyncedAt });
  if (!line || !mirror) return null;
  const conflicts = resolvableCloudConflictCount(lastSummary);
  const hasConflict = conflicts > 0;
  const label = hasConflict
    ? `${conflicts} ${conflicts === 1 ? "note needs" : "notes need"} review`
    : line.label;
  const iconPhase: Exclude<CloudSyncPhase, "hidden"> = hasConflict || line.tone === "attention"
    ? "attention"
    : line.tone === "busy"
      ? "syncing"
      : line.tone === "offline"
        ? "disconnected"
        : "ready";
  const tone =
    iconPhase === "attention"
      ? "text-warning"
      : iconPhase === "ready"
        ? "text-success"
        : iconPhase === "disconnected"
          ? "text-ink-500"
          : "text-accent";
  const actionLabel = hasConflict
    ? "Review now"
    : mirror.vaultMismatch
      ? "Open Online"
      : mirror.paused
        ? "Work Online"
        : "Sync now";
  const showAction = hasConflict || phase !== "syncing";
  const runAction = (): void => {
    if (hasConflict) openCloudConflictReview();
    else if (mirror.vaultMismatch) {
      void openRemoteMirrorOnline((id) => useStore.getState().connectRemoteWorkspaceProfile(id)).catch(() => undefined);
    }
    else if (mirror.paused) void setRemoteMirrorPaused(false).catch(() => undefined);
    else syncRemoteMirrorNow();
  };
  if (compact) {
    return (
      <button
        type="button"
        data-remote-mirror-compact
        title={`${label}. ${actionLabel}`}
        aria-label={`${label}. ${actionLabel}`}
        disabled={!showAction}
        onClick={runAction}
        className={`no-drag flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors enabled:hover:bg-current/10 ${
          iconPhase === "ready" ? "text-ink-500" : tone
        }`}
      >
        <CloudStatusIcon phase={iconPhase} />
      </button>
    );
  }
  return (
    <div
      className={[
        "inline-flex items-center gap-1.5 whitespace-nowrap",
        hasConflict ? "rounded-lg border border-warning/30 bg-warning/10 px-2 py-0.5" : "",
        separated ? "sm:border-r sm:border-paper-300/70 sm:pr-5" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span
        data-remote-mirror-status
        data-remote-mirror-tone={hasConflict ? "attention" : line.tone}
        role="status"
        title={line.title}
        className={`inline-flex items-center gap-1.5 font-medium ${tone}`}
      >
        <CloudStatusIcon phase={iconPhase} />
        <span className="tabular-nums">{label}</span>
      </span>
      {showAction && (
        <>
          <span aria-hidden="true" className="text-ink-300">
            ·
          </span>
          <button
            type="button"
            data-remote-mirror-action
            title={line.title}
            aria-label={`${actionLabel}: ${line.title}`}
            onClick={runAction}
            className="-my-1 rounded-md px-2 py-1 font-normal text-ink-500 transition-colors hover:bg-paper-200/60 hover:text-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            {actionLabel}
          </button>
        </>
      )}
    </div>
  );
}

export function CloudSyncStatus({
  separated,
  compact = false,
  iconOnly = false,
}: {
  separated: boolean;
  /** The icon, for the minimal interface: its words move to the tooltip, and a
   *  click still does what the bar's button does. Until the person signs in
   *  the word Connect stays, since an icon alone would not say Cloud is on
   *  offer. Signed in, a vault they keep out of Cloud is a plain cloud: "Set
   *  up" beside it read as if the account were not connected. It stands aside
   *  while Cloud needs the person, because the status bar comes back to say so
   *  in full. */
  compact?: boolean;
  iconOnly?: boolean;
}): JSX.Element | null {
  const phase = useCloudSyncStatusStore((state) => state.phase);
  const vaultName = useCloudSyncStatusStore((state) => state.vaultName);
  const lastSyncedAt = useCloudSyncStatusStore((state) => state.lastSyncedAt);
  const error = useCloudSyncStatusStore((state) => state.error);
  const errorKind = useCloudSyncStatusStore((state) => state.errorKind);
  const lastSummary = useCloudSyncStatusStore((state) => state.lastSummary);
  const settingsOnly = useCloudSyncStatusStore(cloudSyncAttentionIsSettingsOnly);
  const settingsQuestionWaiting = useCloudSyncStatusStore(
    (state) => state.settingsConflict !== null,
  );
  const removedVault = useCloudSyncStatusStore((state) => state.removedVault);
  const needsUser = useCloudSyncStatusStore(cloudSyncNeedsUser);
  const setSettingsOpen = useStore((state) => state.setSettingsOpen);
  const [now, setNow] = useState(() => Date.now());
  const resolvableConflictCount = resolvableCloudConflictCount(lastSummary);
  const hasResolvableConflict = resolvableConflictCount > 0;

  useEffect(() => {
    if (phase === "hidden" || lastSyncedAt === null) return undefined;
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, [lastSyncedAt, phase]);

  if (phase === "hidden") return null;

  // A device whose Cloud vault went away is unlinked without having chosen
  // to be, so it reads as needing the person, in the attention tone and
  // phase. The phone shells hide this row except while Cloud needs the
  // person, and in the plain unlinked phase a phone said nothing at all
  // while its sync had stopped.
  const removal = phase === "unlinked" ? removedVault : null;
  // Signed out because Cloud refused this device: the same, it stopped
  // syncing without the person choosing to (cloudSyncShownPhase).
  const shownPhase = cloudSyncShownPhase({ phase, removedVault, errorKind }) as Exclude<
    CloudSyncPhase,
    "hidden"
  >;

  const label = removal
    ? cloudVaultRemovalLabel(removal)
    : phase === "disconnected"
      ? error
        ? errorKind === "signed-out"
          ? "Signed out of Cloud"
          : "Sign-in didn't start"
        : "ZenNotes Cloud"
      : phase === "connecting"
        ? "Connecting to Cloud…"
        : phase === "unlinked"
          ? "Cloud connected"
          : phase === "syncing"
            ? "Syncing…"
            : phase === "attention"
              ? hasResolvableConflict
                ? `${resolvableConflictCount} ${resolvableConflictCount === 1 ? "file needs" : "files need"} review`
                : settingsOnly
                  ? "Settings need review"
                  : (cloudSyncAttentionLabel(lastSummary) ?? "Sync incomplete")
              : phase === "error"
                ? errorKind === "offline"
                  ? "Can't reach Cloud"
                  : "Sync failed"
                : lastSyncedAt === null
                  ? "Cloud ready"
                  : `Synced ${formatRelativeSyncTime(lastSyncedAt, now)}`;
  // Files ZenNotes keeps for itself that Cloud refused leave a synced run
  // synced (#1004); the hover still says they wait, for anyone who looks.
  const held = lastSummary?.refused_paths?.length ?? 0;
  const heldNote =
    held > 0
      ? ` ${cloudSyncRefusedPathsLabel(held)}: Settings → Cloud lists ${held === 1 ? "it" : "them"}.`
      : "";
  const title = removal
    ? cloudVaultRemovalMessage(removal)
    : phase === "disconnected"
      ? (error ?? "Connect this vault to ZenNotes Cloud.")
      : phase === "connecting"
        ? "Finish signing in in your browser."
        : phase === "unlinked"
          ? "Choose the cloud vault this device should use."
          : phase === "attention"
            ? (error ?? "Some changes didn't sync. Open Settings → Cloud to see which files.")
            : phase === "error"
              ? `${error ?? "Sync didn't finish."} Click to retry.`
              : phase === "syncing"
                ? `Syncing ${vaultName ?? "this vault"}`
                : `${vaultName ?? "Cloud vault"} is connected.${heldNote} Click to sync now.`;
  const statusTone =
    shownPhase === "error"
      ? "text-danger"
      : shownPhase === "attention"
        ? "text-warning"
        : shownPhase === "ready" || shownPhase === "unlinked"
          ? "text-success"
          : shownPhase === "disconnected"
            ? "text-ink-500"
            : "text-accent";
  // Files waiting on a decision outrank every other action: the queue stays
  // one click away even while the next run is in flight, because those runs
  // cannot finish the waiting file anyway.
  // The browser may never come back, and a phone has no other way out from here.
  const cancelsSignIn = phase === "connecting" && !hasResolvableConflict;
  const actionLabel =
    cancelsSignIn
      ? "Cancel"
      : phase === "disconnected"
      ? error && errorKind !== "signed-out"
        ? "Retry"
        : "Connect"
      : phase === "unlinked"
        ? removal
          ? "Review"
          : "Set up"
        : hasResolvableConflict
          ? "Review now"
          : phase === "attention"
            ? "Review"
            : phase === "error"
              ? "Retry"
              : "Sync now";
  const showAction = hasResolvableConflict || phase !== "syncing";
  const actionTitle = cancelsSignIn ? "Cancel sign-in" : title;

  const openCloudSettings = (): void => {
    requestSettingsTarget("cloud");
    setSettingsOpen(true);
  };

  const runCloudAction = (): void => {
    if (cancelsSignIn) {
      void cancelCloudSignInFromStatusBar().catch(() => undefined);
      return;
    }
    if (phase === "disconnected") {
      void connectCloudAccountFromStatusBar().catch(() => undefined);
      return;
    }
    if (phase === "unlinked") {
      openCloudSettings();
      return;
    }
    if (hasResolvableConflict) {
      openCloudConflictReview();
      return;
    }
    if (settingsOnly) {
      // The prompt is where the settings decision is made; Settings only
      // repeats the question.
      openCloudSettingsConflictPrompt();
      return;
    }
    if (phase === "attention") {
      openCloudSettings();
      return;
    }
    void syncCloudVaultWithStatus().catch(() => undefined);
  };

  if (compact) {
    if (needsUser) return null;
    const offersSignIn = shownPhase === "disconnected";
    const word = offersSignIn && !iconOnly ? actionLabel : null;
    // One chip for every state that needs nothing, so a run that starts and
    // ends does not make it blink. Only trouble changes its color.
    const troubled = shownPhase === "error" || shownPhase === "attention";
    const hint =
      shownPhase === "unlinked"
        ? "This vault isn't in ZenNotes Cloud. Click to add it."
        : `${label}. ${actionTitle}`;
    return (
      <button
        type="button"
        data-cloud-sync-compact
        data-cloud-sync-phase={shownPhase}
        title={hint}
        aria-label={hint}
        disabled={!showAction}
        onClick={runCloudAction}
        className={`no-drag flex h-7 shrink-0 items-center justify-center gap-1 rounded-md text-xs font-medium transition-colors ${
          word ? "px-2" : "w-7"
        } ${troubled ? `bg-paper-200 ${statusTone}` : "bg-accent/15 text-accent enabled:hover:bg-accent/25"}`}
      >
        <CloudStatusIcon phase={shownPhase} compact />
        {word}
      </button>
    );
  }

  return (
    <div
      className={[
        "inline-flex items-center gap-1.5 whitespace-nowrap",
        hasResolvableConflict
          ? "rounded-lg border border-warning/30 bg-warning/10 px-2 py-0.5"
          : "",
        separated ? "sm:border-r sm:border-paper-300/70 sm:pr-5" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* Stable hooks for the phone shells, which style this bar from outside
          (the iPhone shows it only while Cloud needs the user). The phase alone
          cannot hold a row steady: every run passes through ready and syncing,
          while a waiting decision stays until it is made. */}
      <span
        data-cloud-sync-status
        data-cloud-sync-phase={shownPhase}
        data-cloud-sync-review={
          hasResolvableConflict || settingsQuestionWaiting ? "" : undefined
        }
        role="status"
        title={title}
        className={`inline-flex items-center gap-1.5 font-medium ${statusTone}`}
      >
        <CloudStatusIcon phase={shownPhase} />
        <span className="tabular-nums">{label}</span>
      </span>
      {showAction && (
        <>
          <span aria-hidden="true" className="text-ink-300">
            ·
          </span>
          <button
            type="button"
            data-cloud-sync-action
            title={actionTitle}
            aria-label={cancelsSignIn ? actionTitle : `${actionLabel}: ${title}`}
            onClick={runCloudAction}
            className="-my-1 rounded-md px-2 py-1 font-normal text-ink-500 transition-colors hover:bg-paper-200/60 hover:text-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            {actionLabel}
          </button>
        </>
      )}
    </div>
  );
}

function CloudStatusIcon({
  phase,
  compact = false,
}: {
  phase: Exclude<CloudSyncPhase, "hidden">;
  /** With no words beside it, a synced vault is a cloud with a check in it: a
   *  check alone would not say what is done. */
  compact?: boolean;
}): JSX.Element {
  // The cloud fills less of its box than the other marks do.
  const cloudSize = compact ? "h-5 w-5" : "h-3.5 w-3.5";
  const markSize = compact ? "h-4 w-4" : "h-3.5 w-3.5";
  if (compact && phase === "ready") {
    return (
      <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className={cloudSize}>
        <path
          d="M5.3 15.5h9.2a3 3 0 0 0 .5-5.95 4.7 4.7 0 0 0-8.9-1.3 3.6 3.6 0 0 0-.8 7.25Z"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="m7.4 11.4 1.8 1.8 3.4-3.6"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (phase === "syncing" || phase === "connecting") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        className={`${markSize} animate-spin`}
      >
        <path
          d="M16.5 10a6.5 6.5 0 1 1-1.9-4.6M16.5 3.8v4h-4"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (phase === "error" || phase === "attention") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        className={markSize}
      >
        <circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="1.6" />
        <path
          d="M10 6.5v4.2M10 13.8v.1"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (phase === "disconnected" || phase === "unlinked") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        className={cloudSize}
      >
        <path
          d="M5.3 15.5h9.2a3 3 0 0 0 .5-5.95 4.7 4.7 0 0 0-8.9-1.3 3.6 3.6 0 0 0-.8 7.25Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      className={markSize}
    >
      <circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="m6.8 10 2.1 2.1 4.4-4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Stat({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}): JSX.Element {
  return <span className={`tabular-nums ${className}`.trim()}>{children}</span>;
}
