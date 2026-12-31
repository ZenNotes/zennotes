// @vitest-environment jsdom

import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearRemovedCloudVault,
  formatRelativeSyncTime,
} from "../lib/cloud-auto-sync";
import { useCloudSyncStatusStore } from "../lib/cloud-auto-sync";
import { consumeSettingsTarget } from "../lib/settings-navigation";
import { setHoveredLink, useHoveredLinkStore } from "../lib/hovered-link";
import { CompactSyncStatus, StatusBar } from "./StatusBar";
import { CloudConflictReviewHost } from "./CloudConflictReviewHost";
import { useStore } from "../store";
import type { NoteContent } from "@shared/ipc";

const bridgeMocks = vi.hoisted(() => ({
  getCloudConflict: vi.fn(),
  saveCloudConflictDraft: vi.fn(),
  resolveCloudConflict: vi.fn(),
  syncCloudVault: vi.fn(),
  logoutCloudAccount: vi.fn(async () => ({ state: "disconnected" })),
  getCloudAccountStatus: vi.fn(async () => ({ state: "connecting" })),
}));

vi.mock("@zennotes/bridge-contract/bridge", () => ({
  getZenBridge: () => bridgeMocks,
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("cloud sync status time", () => {
  const now = new Date("2026-08-11T14:00:00.000Z").getTime();

  // The status store is module state: a leftover summary (or an open queue)
  // from one case would decide the action label in the next.
  beforeEach(() => {
    useCloudSyncStatusStore.setState({
      phase: "hidden",
      vaultName: null,
      lastSyncedAt: null,
      error: null,
      lastSummary: null,
      conflictReviewOpen: false,
    });
  });

  it("keeps a recent successful sync reassuring and readable", () => {
    expect(formatRelativeSyncTime(now - 20_000, now)).toBe("just now");
    expect(formatRelativeSyncTime(now - 60_000, now)).toBe("1m ago");
    expect(formatRelativeSyncTime(now - 12 * 60_000, now)).toBe("12m ago");
    expect(formatRelativeSyncTime(now - 3 * 60 * 60_000, now)).toBe("3h ago");
  });

  it("keeps the success status semantic while the hover action stays neutral", () => {
    useCloudSyncStatusStore.setState({
      phase: "ready",
      vaultName: "Notes",
      lastSyncedAt: now,
      error: null,
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(createElement(StatusBar, { note: null })));

    const status = host.querySelector<HTMLElement>("[data-cloud-sync-status]");
    const button = host.querySelector<HTMLButtonElement>(
      "[data-cloud-sync-action]",
    );
    expect(status?.className).toContain("text-success");
    expect(button?.className).toContain("hover:bg-paper-200/60");
    expect(button?.className).toContain("hover:text-ink-800");
    expect(status?.contains(button ?? null)).toBe(false);

    act(() => root.unmount());
    host.remove();
  });

  it("keeps Cloud in sight in the minimal interface, whatever its state", () => {
    const shown = (phase: string, iconOnly = false): string | null => {
      useCloudSyncStatusStore.setState({
        phase: phase as never,
        vaultName: "Notes",
        lastSyncedAt: null,
        error: null,
      });
      const host = document.createElement("div");
      const root = createRoot(host);
      act(() => root.render(createElement(CompactSyncStatus, { iconOnly })));
      const text = host.querySelector("button")?.textContent ?? null;
      act(() => root.unmount());
      return text;
    };
    expect(shown("disconnected")).toBe("Connect");
    // Signed in with this vault kept out of Cloud: the icon, and no "Set up"
    // that reads as if the account were not connected.
    for (const phase of ["unlinked", "connecting", "syncing", "ready"]) expect(shown(phase)).toBe("");
    // A sidebar too narrow for the word keeps the icon.
    expect(shown("disconnected", true)).toBe("");
    // The status bar comes back for these, and says it in full.
    for (const phase of ["error", "attention"]) expect(shown(phase)).toBeNull();
    // No Cloud here at all, such as on a self-hosted server.
    expect(shown("hidden")).toBeNull();
  });

  it("offers cloud connection before an account is configured", () => {
    useCloudSyncStatusStore.setState({
      phase: "disconnected",
      vaultName: null,
      lastSyncedAt: null,
      error: null,
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(createElement(StatusBar, { note: null })));

    expect(host.textContent).toContain("ZenNotes Cloud");
    expect(
      host.querySelector<HTMLButtonElement>("[data-cloud-sync-action]")
        ?.textContent,
    ).toBe("Connect");

    act(() => root.unmount());
    host.remove();
  });

  it("offers a way out of a sign-in waiting on the browser", async () => {
    useCloudSyncStatusStore.setState({
      phase: "connecting",
      vaultName: null,
      lastSyncedAt: null,
      error: null,
    });
    bridgeMocks.logoutCloudAccount.mockClear();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(createElement(StatusBar, { note: null })));

    const button = host.querySelector<HTMLButtonElement>("[data-cloud-sync-action]");
    expect(button?.textContent).toBe("Cancel");
    expect(button?.getAttribute("aria-label")).toBe("Cancel sign-in");
    expect(host.textContent).toContain("Connecting to Cloud");
    await act(async () => button?.click());
    expect(bridgeMocks.logoutCloudAccount).toHaveBeenCalledTimes(1);
    expect(useCloudSyncStatusStore.getState().phase).toBe("disconnected");
    expect(useCloudSyncStatusStore.getState().error).toBeNull();
    expect(
      host.querySelector<HTMLButtonElement>("[data-cloud-sync-action]")?.textContent,
    ).toBe("Connect");

    act(() => root.unmount());
    host.remove();
  });

  it("does not sign out an account that connected while Cancel was on its way", async () => {
    useCloudSyncStatusStore.setState({
      phase: "connecting",
      vaultName: null,
      lastSyncedAt: null,
      error: null,
    });
    bridgeMocks.logoutCloudAccount.mockClear();
    bridgeMocks.getCloudAccountStatus.mockResolvedValueOnce({ state: "connected" });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(createElement(StatusBar, { note: null })));
    await act(async () =>
      host.querySelector<HTMLButtonElement>("[data-cloud-sync-action]")?.click(),
    );
    expect(bridgeMocks.logoutCloudAccount).not.toHaveBeenCalled();

    act(() => root.unmount());
    host.remove();
  });

  it("still offers nothing while a sync runs", () => {
    useCloudSyncStatusStore.setState({
      phase: "syncing",
      vaultName: "Notes",
      lastSyncedAt: null,
      error: null,
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(createElement(StatusBar, { note: null })));

    expect(host.querySelector("[data-cloud-sync-action]")).toBeNull();

    act(() => root.unmount());
    host.remove();
  });

  it("names a file-size stop on the status row, where a phone cannot hover for the reason", () => {
    useCloudSyncStatusStore.setState({
      phase: "attention",
      vaultName: "Notes",
      lastSyncedAt: null,
      error: "“IMG_2709.mov” is larger than the 10 MB Cloud file-size limit.",
      lastSummary: {
        cursor: 1, pulled: 0, pushed: 1, bootstrap_conflicts: [], local_conflicts: [],
        conflicts: [{
          operation_id: "op", item_id: "video", code: "FILE_SIZE_LIMIT_EXCEEDED",
          current_revision: null, current_path: null, path: "assets/IMG_2709.mov",
          capacity: { dimension: "sync_max_file_bytes", used: 0, reserved: 0,
            limit: 10_000_000, projected: 151_250_581, can_retry_after_reduction: true },
        }],
      },
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(createElement(StatusBar, { note: null })));

    const status = host.querySelector<HTMLElement>("[data-cloud-sync-status]");
    expect(status?.textContent).toContain("1 file too large for Cloud");
    expect(status?.textContent).not.toContain("Sync incomplete");
    expect(
      host.querySelector<HTMLButtonElement>("[data-cloud-sync-action]")?.textContent,
    ).toBe("Review");

    act(() => root.unmount());
    host.remove();
  });

  it("reads synced after a run that only set a file aside, and says so on hover (#1004)", () => {
    useCloudSyncStatusStore.setState({
      phase: "ready",
      vaultName: "Notes",
      lastSyncedAt: Date.now(),
      error: null,
      lastSummary: {
        cursor: 1, pulled: 0, pushed: 2, bootstrap_conflicts: [], local_conflicts: [], conflicts: [],
        refused_paths: [{ path: ".zennotes/agent-edits/inbox/Note.md.json", detail: "HTTP 422" }],
      },
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(createElement(StatusBar, { note: null })));

    const status = host.querySelector<HTMLElement>("[data-cloud-sync-status]");
    expect(status?.textContent).toContain("Synced");
    expect(status?.className).toContain("text-success");
    expect(status?.title).toBe(
      "Notes is connected. 1 file stays on this device: Settings → Cloud lists it. Click to sync now.",
    );

    act(() => root.unmount());
    host.remove();
  });

  it("names a held note of the person's own in the status row until it is renamed", () => {
    useCloudSyncStatusStore.setState({
      phase: "attention",
      vaultName: "Notes",
      lastSyncedAt: Date.now(),
      error: "Plan.md stays on this device because its path is too long.",
      lastSummary: {
        cursor: 1, pulled: 0, pushed: 2, bootstrap_conflicts: [], local_conflicts: [], conflicts: [],
        refused_paths: [{ path: `${"Projects/".repeat(120)}Plan.md`, detail: "" }],
      },
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(createElement(StatusBar, { note: null })));

    const status = host.querySelector<HTMLElement>("[data-cloud-sync-status]");
    expect(status?.textContent).toContain("1 file stays on this device");
    expect(status?.className).not.toContain("text-success");

    act(() => root.unmount());
    host.remove();
  });

  it("shows conflicted syncs as incomplete and offers a review action", () => {
    useCloudSyncStatusStore.setState({
      phase: "attention",
      vaultName: "Notes",
      lastSyncedAt: null,
      error: "Cloud active-item limit reached (100 of 100).",
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(createElement(StatusBar, { note: null })));

    const status = host.querySelector<HTMLElement>("[data-cloud-sync-status]");
    const action = host.querySelector<HTMLButtonElement>(
      "[data-cloud-sync-action]",
    );
    expect(status?.textContent).toContain("Sync incomplete");
    expect(status?.className).toContain("text-warning");
    expect(status?.title).toBe("Cloud active-item limit reached (100 of 100).");
    expect(action?.textContent).toBe("Review");

    act(() => root.unmount());
    host.remove();
  });

  it("opens an ongoing multi-device conflict directly from the status bar", async () => {
    const pending = {
      id: "item-ongoing",
      item_id: "item-ongoing",
      path: "Daily Notes/Today.md",
      cloud_path: "Daily Notes/Today.md",
      kind: "content" as const,
      can_merge: true,
      has_base: true,
    };
    bridgeMocks.getCloudConflict.mockResolvedValue({
      conflict: pending,
      base: {
        path: pending.path,
        revision: 1,
        sha256: "base",
        byte_length: 4,
        media_type: "text/markdown",
        text: "base",
        deleted: false,
      },
      local: {
        path: pending.path,
        revision: null,
        sha256: "local",
        byte_length: 5,
        media_type: "text/markdown",
        text: "local",
        deleted: false,
      },
      cloud: {
        path: pending.path,
        revision: 2,
        sha256: "cloud",
        byte_length: 5,
        media_type: "text/markdown",
        text: "cloud",
        deleted: false,
      },
      suggested_text: "local",
      draft_text: null,
      changes: [
        {
          id: "change-1",
          base_text: "base",
          local_text: "local",
          cloud_text: "cloud",
        },
      ],
      parts: [{ type: "change", change_id: "change-1" }],
    });
    useCloudSyncStatusStore.setState({
      phase: "attention",
      vaultName: "Cloud Notes",
      lastSyncedAt: null,
      error:
        "Cloud sync needs attention: 1 file differs on this device and in Cloud.",
      lastSummary: {
        cursor: 7,
        pulled: 1,
        pushed: 0,
        conflicts: [],
        bootstrap_conflicts: [],
        local_conflicts: [],
        pending_conflicts: [pending],
      },
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      // The dialog is mounted app-wide (zen mode hides the status bar), so the
      // click and the queue it opens are two components.
      act(() =>
        root.render(
          createElement(
            Fragment,
            null,
            createElement(StatusBar, { note: null }),
            createElement(CloudConflictReviewHost),
          ),
        ),
      );
      const resolve = host.querySelector<HTMLButtonElement>(
        "[data-cloud-sync-action]",
      );
      expect(resolve?.textContent).toBe("Review now");
      expect(host.textContent).toContain("1 file needs review");
      await act(async () => {
        resolve!.click();
        await Promise.resolve();
      });

      const dialog = document.body.querySelector<HTMLElement>(
        "[data-cloud-conflict-dialog]",
      );
      expect(dialog?.textContent).toContain("Today.md");
      expect(dialog?.textContent).toContain("Other device");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("keeps the conflict queue reachable while the next run is syncing", async () => {
    const pending = {
      id: "item-during-sync",
      item_id: "item-during-sync",
      path: "Daily Notes/Today.md",
      cloud_path: "Daily Notes/Today.md",
      kind: "content" as const,
      can_merge: true,
      has_base: true,
    };
    bridgeMocks.getCloudConflict.mockResolvedValue({
      conflict: pending,
      base: textVersion(pending.path, "base"),
      local: textVersion(pending.path, "local"),
      cloud: textVersion(pending.path, "cloud"),
      suggested_text: "local",
      draft_text: null,
      changes: [],
      parts: [],
    });
    useCloudSyncStatusStore.setState({
      phase: "syncing",
      vaultName: "Cloud Notes",
      lastSyncedAt: null,
      error: null,
      lastSummary: {
        cursor: 7,
        pulled: 1,
        pushed: 0,
        conflicts: [],
        bootstrap_conflicts: [],
        local_conflicts: [],
        pending_conflicts: [pending],
      },
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      act(() => root.render(createElement(StatusBar, { note: null })));
      const review = host.querySelector<HTMLButtonElement>(
        "[data-cloud-sync-action]",
      );
      expect(review?.textContent).toBe("Review now");

      await act(async () => {
        review!.click();
        await Promise.resolve();
      });
      expect(useCloudSyncStatusStore.getState().conflictReviewOpen).toBe(true);
      expect(bridgeMocks.syncCloudVault).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("tells the phone shells the phase and whether a decision waits, apart from its tone classes", () => {
    const pending = {
      id: "item-hook",
      item_id: "item-hook",
      path: "Daily Notes/Today.md",
      cloud_path: "Daily Notes/Today.md",
      kind: "content" as const,
      can_merge: true,
      has_base: true,
    };
    const waiting = {
      cursor: 7,
      pulled: 1,
      pushed: 0,
      conflicts: [],
      bootstrap_conflicts: [],
      local_conflicts: [],
      pending_conflicts: [pending],
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const status = (): HTMLElement =>
      host.querySelector<HTMLElement>("[data-cloud-sync-status]")!;

    try {
      useCloudSyncStatusStore.setState({
        phase: "attention",
        vaultName: "Notes",
        error: "Cloud sync needs attention: 1 file differs on this device and in Cloud.",
        lastSummary: waiting,
      });
      act(() => root.render(createElement(StatusBar, { note: null })));
      expect(status().dataset.cloudSyncPhase).toBe("attention");
      expect(status().hasAttribute("data-cloud-sync-review")).toBe(true);

      // Every run passes through ready and syncing; the waiting file does not
      // go away for it, so neither does the flag.
      act(() => useCloudSyncStatusStore.setState({ phase: "ready", error: null }));
      expect(status().dataset.cloudSyncPhase).toBe("ready");
      expect(status().hasAttribute("data-cloud-sync-review")).toBe(true);
      act(() => useCloudSyncStatusStore.setState({ phase: "syncing" }));
      expect(status().dataset.cloudSyncPhase).toBe("syncing");
      expect(status().hasAttribute("data-cloud-sync-review")).toBe(true);

      act(() =>
        useCloudSyncStatusStore.setState({
          phase: "error",
          error: "Connection timed out",
          lastSummary: { ...waiting, pending_conflicts: [] },
        }),
      );
      expect(status().dataset.cloudSyncPhase).toBe("error");
      expect(status().hasAttribute("data-cloud-sync-review")).toBe(false);

      act(() =>
        useCloudSyncStatusStore.setState({
          phase: "ready",
          error: null,
          settingsConflict: {
            path: ".zennotes/vault.json",
            cloud_path: ".zennotes/vault.cloud-conflict.json",
          },
        }),
      );
      expect(status().hasAttribute("data-cloud-sync-review")).toBe(true);
    } finally {
      act(() => root.unmount());
      host.remove();
      useCloudSyncStatusStore.setState({ settingsConflict: null });
    }
  });

  it("says a deleted Cloud vault in the attention phase the phone shells show, until it is cleared", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const status = (): HTMLElement =>
      host.querySelector<HTMLElement>("[data-cloud-sync-status]")!;
    const action = (): HTMLButtonElement =>
      host.querySelector<HTMLButtonElement>("[data-cloud-sync-action]")!;

    try {
      useStore.setState({ settingsOpen: false });
      useCloudSyncStatusStore.setState({
        phase: "unlinked",
        vaultName: null,
        error: null,
        removedVault: { vaultName: "Cloud QA iPhone", reason: "deleted" },
      });
      act(() => root.render(createElement(StatusBar, { note: null })));

      expect(status().textContent).toBe("Cloud vault deleted");
      expect(status().className).toContain("text-warning");
      expect(status().className).not.toContain("text-success");
      expect(status().dataset.cloudSyncPhase).toBe("attention");
      expect(status().title).toBe(
        "“Cloud QA iPhone” was deleted from ZenNotes Cloud, so this vault stopped syncing. Your notes on this device are untouched.",
      );
      expect(action().textContent).toBe("Review");

      act(() => action().click());
      expect(useStore.getState().settingsOpen).toBe(true);
      expect(consumeSettingsTarget()).toBe("cloud");

      act(() =>
        useCloudSyncStatusStore.setState({
          removedVault: { vaultName: "Work", reason: "unavailable" },
        }),
      );
      expect(status().textContent).toBe("Cloud vault unavailable");
      expect(status().title).toContain(
        "“Work” is no longer available to this ZenNotes Cloud account",
      );

      // Signed out, the row asks to connect first.
      act(() => useCloudSyncStatusStore.setState({ phase: "disconnected" }));
      expect(status().textContent).toBe("ZenNotes Cloud");
      expect(status().dataset.cloudSyncPhase).toBe("disconnected");
      expect(action().textContent).toBe("Connect");

      act(() => {
        useCloudSyncStatusStore.setState({ phase: "unlinked" });
        clearRemovedCloudVault();
      });
      expect(status().textContent).toBe("Cloud connected");
      expect(status().dataset.cloudSyncPhase).toBe("unlinked");
      expect(action().textContent).toBe("Set up");
    } finally {
      act(() => root.unmount());
      host.remove();
      useCloudSyncStatusStore.setState({ removedVault: null });
      useStore.setState({ settingsOpen: false });
    }
  });

  it("shows the active editor line and column on the right (discussion #597)", () => {
    useCloudSyncStatusStore.setState({ phase: "hidden" });
    useStore.setState({
      notes: [],
      editorCursorPosition: { line: 3, column: 5 },
    });
    const note = {
      path: "inbox/editor-position.md",
      title: "Editor position",
      folder: "inbox",
      siblingOrder: 0,
      createdAt: 0,
      updatedAt: 0,
      size: 16,
      tags: [],
      wikilinks: [],
      assetEmbeds: [],
      hasAttachments: false,
      excerpt: "alpha",
      body: "alpha\nbeta\ngamma",
    } as NoteContent;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(createElement(StatusBar, { note })));

    const position = host.querySelector<HTMLElement>("[data-editor-position]");
    expect(position?.textContent).toBe("Ln 3, Col 5");
    expect(position?.getAttribute("aria-live")).toBeNull();

    act(() => root.unmount());
    host.remove();
  });

  it("counts the selected words in place of the note's total while there is a selection", () => {
    useCloudSyncStatusStore.setState({ phase: "hidden" });
    useStore.setState({ notes: [], editorCursorPosition: null, editorSelectionWords: null });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const stats = (): string => host.textContent ?? "";

    act(() => root.render(createElement(StatusBar, { note: noteAt("Count.md", "alpha beta gamma") })));
    expect(stats()).toContain("3 words");
    expect(stats()).not.toContain(" of ");

    act(() => useStore.getState().setEditorSelectionWords(2));
    expect(stats()).toContain("2 of 3 words");

    act(() => useStore.getState().setEditorSelectionWords(null));
    expect(stats()).not.toContain(" of ");

    act(() => root.unmount());
    host.remove();
  });
});

describe("hovered link slot", () => {
  beforeEach(() => {
    useCloudSyncStatusStore.setState({ phase: "hidden" });
    useStore.setState({ notes: [], editorCursorPosition: null });
    setHoveredLink(null);
  });

  it("keeps the target while the same note is being typed in", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const slot = (): HTMLElement | null =>
      host.querySelector<HTMLElement>("[data-hovered-link]");

    act(() => root.render(createElement(StatusBar, { note: noteAt("Alpha plan.md", "See [[Beta]]") })));
    act(() => setHoveredLink("Beta"));
    expect(slot()?.textContent).toBe("Beta");

    // A keystroke replaces the note object but not its path; the pointer is
    // still on the link.
    act(() =>
      root.render(createElement(StatusBar, { note: noteAt("Alpha plan.md", "See [[Beta]] now") })),
    );
    expect(slot()?.textContent).toBe("Beta");
    expect(useHoveredLinkStore.getState().href).toBe("Beta");

    act(() => root.unmount());
    host.remove();
  });

  it("drops the target when the active note changes (#820)", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const slot = (): HTMLElement | null =>
      host.querySelector<HTMLElement>("[data-hovered-link]");

    act(() => root.render(createElement(StatusBar, { note: noteAt("Alpha plan.md", "See [[Beta]]") })));
    // What a tap leaves behind: the synthetic mousemove set the target, and
    // no mouseleave ever follows.
    act(() => setHoveredLink("Alpha plan#Milestones"));
    expect(slot()?.textContent).toBe("Alpha plan#Milestones");

    act(() => root.render(createElement(StatusBar, { note: noteAt("Beta.md", "# Milestones") })));
    expect(slot()?.textContent).toBe("");
    expect(slot()?.title).toBe("");
    expect(useHoveredLinkStore.getState().href).toBeNull();

    act(() => root.unmount());
    host.remove();
  });
});

function noteAt(path: string, body: string): NoteContent {
  return {
    path,
    title: path.replace(/\.md$/, ""),
    folder: "inbox",
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    size: body.length,
    tags: [],
    wikilinks: [],
    assetEmbeds: [],
    hasAttachments: false,
    excerpt: body,
    body,
  } as NoteContent;
}

function textVersion(path: string, text: string) {
  return {
    path,
    revision: 2,
    sha256: `hash-${text}`,
    byte_length: text.length,
    media_type: "text/markdown",
    text,
    deleted: false,
  };
}
