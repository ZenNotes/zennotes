/**
 * Top-level editor surface. Renders the pane-layout tree recursively:
 * every leaf becomes an `EditorPane`; every split becomes a flex
 * container with resize handles between its children.
 *
 * Global concerns (vim command registration, the bottom StatusBar,
 * app-level keyboard shortcuts) live here. Per-pane concerns (CM view,
 * tabs, toolbar, drag-drop zones) live in `EditorPane.tsx`.
 */
import { toggleSidePanelFromKeyboard } from "../lib/side-panel-keys";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { EditorView } from "@codemirror/view";
import { Vim, getCM } from "@replit/codemirror-vim";
import { registerDisplayLineMotion } from "../lib/cm-vim-display-line";
import { registerVisualCharMotion } from "../lib/cm-bidi";
import {
  HALF_PAGE_MOTION,
  halfPageMotionArgs,
  registerHalfPageMotion,
} from "../lib/cm-vim-half-page-motion";
import { registerHeadingMotion } from "../lib/cm-vim-heading-motion";
import { registerOpenLineContinuation } from "../lib/cm-vim-open-line";
import { registerReflowOperator } from "../lib/cm-vim-reflow";
import {
  harperAddWordAtCursor,
  harperIgnoreAtCursor,
  harperNextSuggestion,
  harperOpenSuggestions,
  harperPreviousSuggestion,
} from "../lib/cm-harper";
import { harperEditorConfig } from "../lib/harper-runtime";
import { moveLineDown, moveLineUp } from "@codemirror/commands";
import { unfoldAll } from "@codemirror/language";
import { foldAllOutline, foldAtCursor, unfoldAtCursor } from "../lib/cm-heading-fold";
import { isTagsViewActive, isTasksViewActive, useStore } from "../store";
import {
  planTaskAtCursor,
  remindTaskAtCursor,
  repeatTaskAtCursor,
} from "../lib/editor-task-recurrence";
import { buildCommands, type Command } from "../lib/commands";
import { rankItems } from "../lib/fuzzy-score";
import { BUILTIN_TEMPLATES } from "@shared/builtin-templates";
import { mergeTemplates } from "@shared/template-files";
import type { PaneLayout, PaneSplit } from "../lib/pane-layout";
import { parseCreateNotePath, resolveWikilinkPath } from "../lib/wikilinks";
import { followApplicationLink } from "../lib/application-link-open";
import {
  openDatabaseFromWikilink,
  openWikilinkTarget,
} from "../lib/wikilink-navigation";
import {
  classifyLocalAssetHref,
  hrefFragment,
  resolveAssetVaultRelativePath,
} from "../lib/local-assets";
import {
  externalUrlForLink,
  linkRangeAtCursor,
  resolveInternalNoteHref,
} from "../lib/internal-links";
import {
  buildMoveNotePrompt,
  moveNoteVocabulary,
  parseMoveNoteTarget,
  parseTemplateDestination,
  validateMoveNoteTarget,
} from "../lib/move-note";
import { promptApp } from "../lib/prompt-requests";
import { offerCreateNoteFromLink } from "../lib/create-note-from-link";
import { openWikilinkAttachment } from "../lib/open-wikilink-attachment";
import { pinPdfReferenceAt } from "../lib/asset-tab-location";
import { buildVersionReport } from "../lib/version-report";
import { writeClipboardText } from "../lib/clipboard-text";
import {
  coverNotePath,
  openCoverPicker,
  openUnsplashCoverPicker,
  removeCover,
  resolveCoverArgument,
  setCoverFromBuiltin,
  setCoverFromClipboard,
  setCoverPosition,
  setCoverTarget,
  startCoverReposition,
} from "../lib/note-cover-actions";
import { GRADIENT_COVERS, PHOTO_COVERS } from "../lib/note-cover-gallery";
import {
  externalFileLink,
  openExternalFileLink,
} from "../lib/external-file-link";
import { useMinimalInterface } from "../lib/use-interface-style";
import { useClearHoveredLink, useHoveredLinkStore } from "../lib/hovered-link";
import { StatusBar } from "./StatusBar";
import { cloudSyncNeedsUser, useCloudSyncStatusStore } from "../lib/cloud-auto-sync";
import { statusBarVisible } from "../lib/status-bar-visibility";
import { defineStatusBarOption } from "../lib/vim-status-bar-option";
import { defineWrapOption } from "../lib/vim-wrap-option";
import { EditorPane } from "./EditorPane";
import { focusPaneInDirection, focusPaneOrEdgePanel } from "../lib/pane-nav";
import { requestPaneMode } from "../lib/pane-mode";
import {
  getKeymapBinding,
  getSequenceTokens,
  type KeymapId,
  type KeymapOverrides,
} from "../lib/keymaps";
import { requestSettingsTarget } from "../lib/settings-navigation";
import { useToastStore } from "../lib/toast";
import { runBindEx, runUnbindEx } from "../lib/command-keymap-ex";
import {
  navigateActiveBuffer,
  selectActiveBuffer,
} from "../lib/buffer-navigation";
import { applyVimInsertEscape } from "../lib/vim-insert-escape";
import { focusEditorNormalMode } from "../lib/editor-focus";
import { toVimSequence } from "../lib/vim-key-sequence";
import { registerNoteMoveExCommands } from "../lib/vim-ex-commands";
import { promptImageWidth, setImageWidthFromInput } from "../lib/image-resize";
import { copyLinkAtCursor } from "../lib/link-copy";
import {
  insertPickedDateAtCursor,
  insertTodayAtCursor,
} from "../lib/cm-date-shortcuts";
import { followLinkTarget } from "../lib/follow-link";
import { openLinkPopoverAtCursor } from "../lib/link-popover-open";
import { openGalleryFromArgument } from "../lib/folder-gallery-open";
import { newKanbanFromArgument } from "../lib/kanban-create";
import {
  MAX_SECTION_INDENT_WIDTH,
  MIN_SECTION_INDENT_WIDTH,
} from "../lib/section-indent-width";

let vimCommandsRegistered = false;
let syncedVimBindings: Partial<Record<KeymapId, string[]>> = {};

const DEFAULT_VIM_MAPPINGS_TO_CLEAR = [
  "gd",
  "gD",
  "<C-w>h",
  "<C-w>j",
  "<C-w>k",
  "<C-w>l",
  "<C-w><C-h>",
  "<C-w><C-j>",
  "<C-w><C-k>",
  "<C-w><C-l>",
  "zc",
  "zo",
  "zM",
  "zR",
];

function clearKnownVimMappings(): void {
  for (const binding of DEFAULT_VIM_MAPPINGS_TO_CLEAR) {
    try {
      Vim.unmap(binding, "normal");
    } catch {
      /* ignore */
    }
  }
}

function paneMapBindings(
  overrides: KeymapOverrides,
  actionId: KeymapId,
): string[] {
  const prefixBinding = toVimSequence(
    getKeymapBinding(overrides, "vim.panePrefix"),
  );
  const actionBinding = toVimSequence(getKeymapBinding(overrides, actionId));
  if (!prefixBinding || !actionBinding) return [];
  const bindings = [`${prefixBinding}${actionBinding}`];
  const prefixTokens = getSequenceTokens(overrides, "vim.panePrefix");
  const actionTokens = getSequenceTokens(overrides, actionId);
  if (
    prefixTokens.length === 1 &&
    prefixTokens[0] === "Ctrl+W" &&
    actionTokens.length === 1 &&
    /^[hjkl]$/i.test(actionTokens[0])
  ) {
    bindings.push(`${prefixBinding}<C-${actionTokens[0].toLowerCase()}>`);
  }
  return [...new Set(bindings)];
}

type VimKeymapMapping = {
  id: KeymapId;
  bindings: string[];
  // VimNav's global fallback stands down while the editor has focus (#578),
  // so anything that used to reach it from a standing selection has to be
  // mapped in visual context here as well.
  contexts?: Array<"normal" | "visual">;
} & (
  | { action: string }
  // A motion moves Vim's own selection head, so it also extends a visual
  // selection; an action cannot (#825).
  | { motion: string; motionArgs: Record<string, unknown> }
);

function syncVimKeymaps(overrides: KeymapOverrides): void {
  const mappings: VimKeymapMapping[] = [
      {
        id: "vim.harperNext",
        action: "zenHarperNext",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.harperNext")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.harperPrevious",
        action: "zenHarperPrevious",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.harperPrevious")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.harperSuggest",
        action: "zenHarperSuggest",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.harperSuggest")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.harperAddWord",
        action: "zenHarperAddWord",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.harperAddWord")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.harperIgnore",
        action: "zenHarperIgnore",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.harperIgnore")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.goToDefinition",
        action: "goToDefinition",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.goToDefinition")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.createNoteFromLink",
        action: "zenCreateNoteFromLink",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.createNoteFromLink")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.linkPopover",
        action: "zenLinkPopover",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.linkPopover")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.paneFocusLeft",
        action: "focusPaneLeft",
        bindings: paneMapBindings(overrides, "vim.paneFocusLeft"),
      },
      {
        id: "vim.paneFocusDown",
        action: "focusPaneDown",
        bindings: paneMapBindings(overrides, "vim.paneFocusDown"),
      },
      {
        id: "vim.paneFocusUp",
        action: "focusPaneUp",
        bindings: paneMapBindings(overrides, "vim.paneFocusUp"),
      },
      {
        id: "vim.paneFocusRight",
        action: "focusPaneRight",
        bindings: paneMapBindings(overrides, "vim.paneFocusRight"),
      },
      {
        id: "vim.bufferPrevious",
        contexts: ["normal", "visual"],
        action: "previousBuffer",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.bufferPrevious")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.bufferNext",
        contexts: ["normal", "visual"],
        action: "nextBufferRelative",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.bufferNext")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.tabPrevious",
        contexts: ["normal", "visual"],
        action: "previousBuffer",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.tabPrevious")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.tabNext",
        contexts: ["normal", "visual"],
        action: "nextBuffer",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.tabNext")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.foldCurrent",
        action: "foldHeadingAtCursor",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.foldCurrent")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.unfoldCurrent",
        action: "unfoldHeadingAtCursor",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.unfoldCurrent")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.foldAll",
        action: "foldAllHeadings",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.foldAll")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "vim.unfoldAll",
        action: "unfoldAllHeadings",
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "vim.unfoldAll")),
        ].filter((binding): binding is string => !!binding),
      },
      // Half-page keys are a motion in normal AND visual context, so `v` +
      // Ctrl+D grows the selection as far as Ctrl+D moves the cursor (#825).
      // Operator-pending (`d<C-d>`) is left to Vim's default motion, like
      // j/k. The floating, Quick Note and external-file windows map the
      // same motion to the default chords (`mapDefaultHalfPageKeys`).
      {
        id: "nav.halfPageDown",
        contexts: ["normal", "visual"],
        motion: HALF_PAGE_MOTION,
        motionArgs: halfPageMotionArgs(true),
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "nav.halfPageDown")),
        ].filter((binding): binding is string => !!binding),
      },
      {
        id: "nav.halfPageUp",
        contexts: ["normal", "visual"],
        motion: HALF_PAGE_MOTION,
        motionArgs: halfPageMotionArgs(false),
        bindings: [
          toVimSequence(getKeymapBinding(overrides, "nav.halfPageUp")),
        ].filter((binding): binding is string => !!binding),
      },
    ];

  for (const mapping of mappings) {
    const contexts = mapping.contexts ?? ["normal"];
    for (const binding of syncedVimBindings[mapping.id] ?? []) {
      for (const context of contexts) {
        try {
          Vim.unmap(binding, context);
        } catch {
          /* ignore */
        }
      }
    }
    for (const binding of mapping.bindings) {
      for (const context of contexts) {
        if ("motion" in mapping) {
          Vim.mapCommand(binding, "motion", mapping.motion, mapping.motionArgs, {
            context,
          });
        } else {
          Vim.mapCommand(binding, "action", mapping.action, {}, { context });
        }
      }
    }
    syncedVimBindings[mapping.id] = mapping.bindings;
  }
}

// `linkRangeAtCursor` lives in ../lib/internal-links so the editor, the
// preview, and the Cmd/Ctrl-click handler can all share it.

/**
 * Report an ex-command error as a non-blocking, in-editor notification — the
 * same red bottom-of-editor message codemirror-vim uses for its own errors
 * (e.g. an unknown `:command`). The previous native `window.alert` blurred
 * CodeMirror, leaving Vim users unable to type until the editor was refocused.
 * Falls back to an alert (then refocuses) if the editor notification is
 * unavailable. (#173)
 */
function alertEditorError(message: string): void {
  showEditorNotification(message, { color: "red", duration: 4000 });
}

/**
 * Bottom-of-editor Vim notification. Errors are red like codemirror-vim's
 * own; informational output (`:version`) inherits the editor color, since
 * red would read as "something failed". Multi-line text keeps its line
 * breaks. Falls back to an alert (then refocuses) if the editor notification
 * is unavailable.
 */
function showEditorNotification(
  message: string,
  opts: { color?: string; duration: number },
): void {
  const view = useStore.getState().editorViewRef;
  const cm = view ? getCM(view) : null;
  const openNotification = (
    cm as unknown as {
      openNotification?: (
        node: Node,
        opts: { bottom?: boolean; duration?: number },
      ) => void;
    } | null
  )?.openNotification;
  if (cm && typeof openNotification === "function") {
    const el = document.createElement("div");
    el.className = "cm-vim-message";
    if (opts.color) el.style.color = opts.color;
    el.style.whiteSpace = "pre";
    el.textContent = message;
    openNotification.call(cm, el, { bottom: true, duration: opts.duration });
    return;
  }
  window.alert(message);
  focusEditorNormalMode();
}

/**
 * `:version` prints the details a bug report needs (ZenNotes version, OS,
 * engine, install format, remote server) instead of the stock
 * codemirror-vim line that only named the Vim library (#814). `:version copy`
 * or `:version!` also puts the text on the clipboard.
 */
function runVersionEx(argString: string): void {
  const state = useStore.getState();
  const remote =
    state.workspaceMode === "remote"
      ? {
          baseUrl: state.remoteWorkspaceInfo?.baseUrl ?? null,
          version: state.remoteWorkspaceInfo?.capabilities?.version ?? null,
        }
      : null;
  const lines = buildVersionReport({
    app: window.zen.getAppInfo(),
    remoteServer: remote,
  });
  const arg = argString.trim();
  const copy = arg === "!" || arg.toLowerCase() === "copy";
  const shown = [...lines];
  if (copy) {
    shown.push(
      writeClipboardText(lines.join("\n"))
        ? "Copied to the clipboard"
        : "Could not reach the clipboard",
    );
  }
  showEditorNotification(shown.join("\n"), { duration: 15000 });
}

// Minimal shape of the CodeMirror-Vim adapter + state the display-line motion
// touches (the package's own types don't surface these helpers).
// The j/k display-line motion (#290) now lives in lib/cm-vim-display-line.ts,
// shared with the Quick Note window so both editors behave identically (#312).

function registerVimCommands(): void {
  if (vimCommandsRegistered) return;
  vimCommandsRegistered = true;

  // HMR can leave old custom mappings alive in CodeMirror-Vim's global
  // map table. Explicitly remove the temporary `x` close-note binding
  // so normal-mode `x` keeps its default delete-char behavior.
  try {
    Vim.unmap("x", "normal");
  } catch {
    /* ignore */
  }
  clearKnownVimMappings();

  // Visual-line reorder: select line(s) with Shift+V, then Shift+J / Shift+K
  // move the selection down / up — the well-known Vim "move selected lines"
  // mapping. Overrides J/K in *visual* mode only; normal-mode join (J) and
  // keyword-lookup (K) are left untouched. moveLineDown/Up act on every line
  // the selection spans and keep it selected.
  Vim.defineAction("zenMoveSelectionDown", (cm: ReturnType<typeof getCM>) => {
    const view = (cm as unknown as { cm6?: EditorView }).cm6;
    if (view) moveLineDown(view);
  });
  Vim.defineAction("zenMoveSelectionUp", (cm: ReturnType<typeof getCM>) => {
    const view = (cm as unknown as { cm6?: EditorView }).cm6;
    if (view) moveLineUp(view);
  });
  Vim.mapCommand(
    "J",
    "action",
    "zenMoveSelectionDown",
    {},
    { context: "visual" },
  );
  // `gy` copies the link under the cursor (a web URL, or the address behind
  // a mailto:), the keyboard twin of the right-click "Copy link".
  Vim.defineAction("zenCopyLink", (cm: ReturnType<typeof getCM>) => {
    const view = (cm as unknown as { cm6?: EditorView }).cm6;
    if (view) copyLinkAtCursor(view);
  });
  Vim.mapCommand("gy", "action", "zenCopyLink", {}, { context: "normal" });
  // Harper, Vim's spelling keys: `]s` / `[s` walk the problems, `z=` lists the
  // fixes, `zg` teaches the dictionary a word and `zG`, its temporary sibling
  // in Vim, ignores this one suggestion without teaching anything. All five
  // are silent while Harper is off (the extension is not installed).
  const harperView = (cm: ReturnType<typeof getCM>): EditorView | null =>
    (cm as unknown as { cm6?: EditorView }).cm6 ?? null;
  Vim.defineAction("zenHarperNext", (cm: ReturnType<typeof getCM>) => {
    const view = harperView(cm);
    if (view) harperNextSuggestion(view);
  });
  Vim.defineAction("zenHarperPrevious", (cm: ReturnType<typeof getCM>) => {
    const view = harperView(cm);
    if (view) harperPreviousSuggestion(view);
  });
  Vim.defineAction("zenHarperSuggest", (cm: ReturnType<typeof getCM>) => {
    const view = harperView(cm);
    if (view) harperOpenSuggestions(view);
  });
  Vim.defineAction("zenHarperAddWord", (cm: ReturnType<typeof getCM>) => {
    const view = harperView(cm);
    if (view) harperAddWordAtCursor(view, harperEditorConfig());
  });
  Vim.defineAction("zenHarperIgnore", (cm: ReturnType<typeof getCM>) => {
    const view = harperView(cm);
    if (view) harperIgnoreAtCursor(view, harperEditorConfig());
  });
  Vim.mapCommand(
    "K",
    "action",
    "zenMoveSelectionUp",
    {},
    { context: "visual" },
  );

  registerOpenLineContinuation();

  // #290/#312: make j/k move by display line through soft-wrapped content.
  // Shared with the Quick Note window (QuickCaptureApp) via the same helper.
  registerDisplayLineMotion(
    () => useStore.getState().vimWrappedLineMotions,
  );
  // #134: h/l and the arrow keys move by what is on screen in RTL lines.
  registerVisualCharMotion();
  registerHeadingMotion();
  registerHalfPageMotion();
  registerReflowOperator();

  Vim.defineEx("write", "w", () => {
    void useStore.getState().persistActive();
  });
  Vim.defineEx(
    "saveas",
    "sav",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const newName = (params?.argString ?? "").trim();
      if (!newName) return;
      void useStore.getState().saveActiveNoteAs(newName);
    },
  );
  Vim.defineEx("format", "format", () => {
    void useStore.getState().formatActiveNote();
  });
  // `:repeat weekly` / `:remind 9am` set the recurring-task fields on the task
  // under the cursor (#1036); `off` takes one away, and bare they open the
  // same picker as `r` / `R` in the Tasks views.
  Vim.defineEx(
    "repeat",
    "repeat",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const view = useStore.getState().editorViewRef;
      if (view) void repeatTaskAtCursor(view, params?.argString ?? "");
    },
  );
  Vim.defineEx(
    "remind",
    "remind",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const view = useStore.getState().editorViewRef;
      if (view) void remindTaskAtCursor(view, params?.argString ?? "");
    },
  );
  // `:plan today` / `:plan 2026-12-02` set the day the task under the cursor
  // is planned for (#1119), its due date left alone; `off` takes the plan
  // away, and bare it opens the calendar the Tasks views' Plan for… opens.
  Vim.defineEx(
    "plan",
    "plan",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const view = useStore.getState().editorViewRef;
      if (view) void planTaskAtCursor(view, params?.argString ?? "");
    },
  );
  // `:cover` (`:cov`) is the ex twin of Space l c. Bare, it opens the picker;
  // `:cover!` or `:cover remove` takes the cover off; `paste` uses the
  // clipboard image; `reposition` enters reposition mode and `40%` sets the
  // focal point outright. `unsplash fog` opens the picker's Unsplash tab on
  // that search (Enter then picks the first photo; nothing is picked unseen).
  // Anything else names the image: an https URL, a vault image by path or
  // unique file name, or a built-in cover by name.
  Vim.defineEx(
    "cover",
    "cov",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const arg = (params?.argString ?? "").trim();
      const path = coverNotePath();
      if (!arg) {
        openCoverPicker();
        return;
      }
      if (!path) {
        useToastStore.getState().addToast("Open a note to give it a cover", "info");
        return;
      }
      const lower = arg.toLowerCase();
      if (arg === "!" || lower === "remove") {
        void removeCover(path);
        return;
      }
      if (lower === "paste") {
        void setCoverFromClipboard(path);
        return;
      }
      if (lower === "reposition") {
        startCoverReposition();
        return;
      }
      const unsplash = arg.match(/^unsplash(?:\s+([\s\S]*))?$/i);
      if (unsplash) {
        openUnsplashCoverPicker((unsplash[1] ?? "").trim());
        return;
      }
      const percent = arg.match(/^(\d{1,3}(?:\.\d+)?)%$/);
      if (percent) {
        void setCoverPosition(path, Number(percent[1]) / 100);
        return;
      }
      const target = resolveCoverArgument(arg);
      if (target) {
        void setCoverTarget(path, target);
        return;
      }
      const builtin = [...GRADIENT_COVERS, ...PHOTO_COVERS].find(
        (cover) =>
          cover.title.toLowerCase() === lower ||
          cover.id.toLowerCase() === lower ||
          cover.id.toLowerCase() === `gradient-${lower}`,
      );
      if (builtin) {
        void setCoverFromBuiltin(path, builtin);
        return;
      }
      useToastStore
        .getState()
        .addToast(`No image called "${arg}" in this vault`, "info");
    },
  );
  // `:imgwidth 480` (`:imgw`) writes the `|480` size hint into the image on
  // the cursor line, the same edit as dragging the widget's handle; `auto`
  // (or 0) strips it, and no argument opens the Resize Image prompt (#684).
  Vim.defineEx(
    "imgwidth",
    "imgw",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const view = useStore.getState().editorViewRef;
      if (!view) return;
      const arg = (params?.argString ?? "").trim();
      if (!arg) {
        void promptImageWidth(view);
        return;
      }
      setImageWidthFromInput(view, arg);
    },
  );
  // `:set undofile` / `:set noundofile` / `:set undofile?` (alias `udf`) is
  // the ex twin of "Keep undo history after quitting", under the name Vim
  // users already type. Only where the host can keep the files. (#793)
  Vim.defineOption(
    "undofile",
    false,
    "boolean",
    ["udf"],
    (value?: boolean) => {
      const state = useStore.getState();
      if (value === undefined) return state.persistUndoHistory;
      if (!window.zen?.getCapabilities?.().supportsUndoFile) return undefined;
      if (state.persistUndoHistory !== !!value) state.setPersistUndoHistory(!!value);
      return undefined;
    },
  );
  defineStatusBarOption();
  defineWrapOption();
  // `:harper on|off` (or bare `:harper` to toggle) is the ex twin of the
  // Settings toggle "Grammar and spelling with Harper".
  Vim.defineEx(
    "harper",
    "harper",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const state = useStore.getState();
      const arg = (params?.argString ?? "").trim().toLowerCase();
      if (arg === "on") state.setHarperEnabled(true);
      else if (arg === "off") state.setHarperEnabled(false);
      else state.setHarperEnabled(!state.harperEnabled);
    },
  );
  // `:ignorekey <name>` (#732) adds a key the app should never see, the ex
  // twin of Settings, Keymap, Ignored keys: a remapper's tap-hold no-op such
  // as KanaMode. Bare, it opens that page, whose recorder names the key.
  Vim.defineEx(
    "ignorekey",
    "ignorekey",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const arg = (params?.argString ?? "").trim();
      const state = useStore.getState();
      if (!arg) {
        requestSettingsTarget("keymaps");
        state.setSettingsOpen(true);
        return;
      }
      state.addIgnoredKey(arg);
      useToastStore
        .getState()
        .addToast(`Ignoring ${arg}: the app no longer reacts to it`, "success");
    },
  );
  // `:unbind <action.id>` removes an action's key entirely, the ex twin of
  // the Unbind button under Settings, Keymaps; `:unbind command <id>` does
  // the same for a command palette command (#971). Without an argument, or
  // with an id nothing knows, it opens that page, where every id is listed,
  // instead of guessing.
  Vim.defineEx(
    "unbind",
    "unbind",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      runUnbindEx(params?.argString ?? "");
    },
  );
  // `:bind <keys> <command.id>` gives a command palette command a key (#971):
  // `:bind <C-BS> note.trash`, `:bind <leader>xa note.archive`, or the
  // Settings spelling, `:bind Mod+Backspace note.trash`.
  Vim.defineEx(
    "bind",
    "bind",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      runBindEx(params?.argString ?? "");
    },
  );
  Vim.defineEx("quit", "q", () => {
    const state = useStore.getState();
    if (isTasksViewActive(state)) {
      state.closeTasksView();
      return;
    }
    if (isTagsViewActive(state)) {
      state.closeTagView();
      return;
    }
    void state.closeActiveNote();
  });
  Vim.defineEx("wq", "wq", () => {
    const state = useStore.getState();
    if (isTasksViewActive(state)) {
      state.closeTasksView();
      return;
    }
    if (isTagsViewActive(state)) {
      state.closeTagView();
      return;
    }
    void state.closeActiveNote();
  });

  // Vault-wide task view. Opens the full-surface Tasks panel that parses
  // `- [ ]` across every note and groups them by Today/Upcoming/Waiting/Done.
  // `:q` above knows to close the panel instead of closing a note.
  Vim.defineEx("tasks", "tasks", () => {
    void useStore.getState().openTasksView();
  });
  Vim.defineEx("unresolved", "unres", () => {
    void useStore.getState().openUnresolvedLinksView();
  });
  // `:gallery` (`:gal`) opens this note's folder as a Gallery; `:gallery
  // Projects/Website` names the folder (a vault path, a folder in the notes
  // area, or a system folder such as `archive`).
  Vim.defineEx(
    "gallery",
    "gal",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      void openGalleryFromArgument(params?.argString ?? "");
    },
  );
  // `:kanban` creates a Kanban board (#1038) where `Space k` would; `:kanban
  // Biology` puts it in that folder.
  Vim.defineEx(
    "kanban",
    "kanb",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      void newKanbanFromArgument(params?.argString ?? "");
    },
  );

  // Quick-add a whole-note task file. `:newtask` (or `:task`) prompts for a
  // title and creates it at the configured tasks location; `:newtask <folder>`
  // targets a specific folder so per-project tasks stay organized (e.g.
  // `:newtask Projects/Website`). Short name `newt` is a prefix of `newtask`.
  const runNewTaskEx = (
    _cm: unknown,
    params: { argString?: string } | undefined,
  ): void => {
    const arg = (params?.argString ?? "").trim();
    if (!arg) {
      void useStore.getState().newTaskFile();
      return;
    }
    const dest = parseTemplateDestination(arg);
    void useStore
      .getState()
      .newTaskFile({ folder: dest.folder, subpath: dest.subpath });
  };
  Vim.defineEx("newtask", "newt", runNewTaskEx);
  Vim.defineEx("task", "task", runNewTaskEx);

  // `:template` / `:tmpl` opens the template picker. `:template <name>` skips
  // the picker and creates directly from the best name/id match. CM-Vim
  // requires a short name to be a prefix of the full name, so `tmpl` (not a
  // prefix of `template`) is registered as its own command sharing the handler.
  const runTemplateEx = (
    _cm: unknown,
    params: { argString?: string } | undefined,
  ): void => {
    const state = useStore.getState();
    const arg = (params?.argString ?? "").trim();
    if (!arg) {
      state.setTemplatePaletteOpen(true);
      return;
    }
    const all = mergeTemplates(
      state.hideBuiltinTemplates ? [] : BUILTIN_TEMPLATES,
      state.customTemplates,
    );
    const lower = arg.toLowerCase();
    const match =
      all.find((t) => t.name.toLowerCase() === lower) ??
      all.find((t) => t.id.toLowerCase() === lower) ??
      all.find((t) => t.name.toLowerCase().includes(lower));
    if (match) void state.createFromTemplate(match);
    else state.setTemplatePaletteOpen(true);
  };
  Vim.defineEx("template", "template", runTemplateEx);
  Vim.defineEx("tmpl", "tmpl", runTemplateEx);

  // Replaces the library's own `:version`, which reported only the
  // codemirror-vim version (#814).
  Vim.defineEx(
    "version",
    "ve",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      runVersionEx(params?.argString ?? "");
    },
  );

  Vim.defineEx("whatsnew", "whatsnew", () => {
    void useStore.getState().openWhatsNew();
  });

  // `:headingcolors` flips Color headings by level, like the palette's
  // Toggle Heading Colors.
  Vim.defineEx("headingcolors", "headingc", () => {
    const st = useStore.getState();
    st.setColorHeadings(!st.colorHeadings);
  });

  // `:indentsections` flips Indent sections, like the palette's Toggle
  // Section Indent. `:indentsections 2` sets Indent width to 2 spaces and
  // turns it on, so trying widths does not flip it off between tries.
  Vim.defineEx(
    "indentsections",
    "indents",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const st = useStore.getState();
      const arg = (params?.argString ?? "").trim();
      if (arg === "") {
        st.setIndentSections(!st.indentSections);
        return;
      }
      if (!/^\d+$/.test(arg)) {
        alertEditorError(
          `Indent width is a number of spaces, ${MIN_SECTION_INDENT_WIDTH} through ${MAX_SECTION_INDENT_WIDTH}`,
        );
        return;
      }
      st.setSectionIndentWidth(Number(arg));
      st.setIndentSections(true);
    },
  );

  Vim.defineEx("daily", "daily", () => {
    void useStore.getState().openTodayDailyNote();
  });

  // #1140: `:today` puts today's ISO date after the cursor, like `p`;
  // `:date` asks the calendar for any day first.
  Vim.defineEx("today", "today", (cm: ReturnType<typeof getCM>) => {
    const view = (cm as unknown as { cm6?: EditorView }).cm6;
    if (view) insertTodayAtCursor(view);
  });
  Vim.defineEx("date", "date", (cm: ReturnType<typeof getCM>) => {
    const view = (cm as unknown as { cm6?: EditorView }).cm6;
    if (view) void insertPickedDateAtCursor(view);
  });

  Vim.defineEx("weekly", "weekly", () => {
    void useStore.getState().openThisWeekWeeklyNote();
  });

  Vim.defineEx("monthly", "monthly", () => {
    void useStore.getState().openThisMonthMonthlyNote();
  });

  // `:tag foo` starts (or updates) the Tags view with `foo` selected.
  // `:tag foo bar baz` replaces the selection set wholesale. `:tag`
  // alone opens the Tags tab with whatever's currently selected (if
  // nothing is, the view shows a hint to pick tags).
  Vim.defineEx(
    "tag",
    "tag",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const args = (params?.argString ?? "")
        .split(/\s+/)
        .map((t) => t.trim().replace(/^#/, ""))
        .filter(Boolean);
      const state = useStore.getState();
      if (args.length === 0) {
        void state.openTagView();
        return;
      }
      state.setSelectedTags(args);
      void state.openTagView();
    },
  );

  // Vim-style window splits. `:split` clones the current tab into a
  // new pane below; `:vsplit` clones it into a new pane to the right.
  // Both commands accept their usual abbreviations (`:sp`, `:vs`).
  Vim.defineEx("split", "sp", () => {
    const state = useStore.getState();
    const path = state.selectedPath;
    if (!path) return;
    void state.splitPaneWithTab({
      targetPaneId: state.activePaneId,
      edge: "bottom",
      path,
    });
  });
  Vim.defineEx("vsplit", "vs", () => {
    const state = useStore.getState();
    const path = state.selectedPath;
    if (!path) return;
    void state.splitPaneWithTab({
      targetPaneId: state.activePaneId,
      edge: "right",
      path,
    });
  });

  // Pane focus ex commands — a keyboard path that doesn't depend on the
  // `Ctrl+W` prefix (which collides with close-tab on Linux/Windows).
  // `:wincmd {h,j,k,l}` mirrors vim; the `:pane_focus_*` names match the
  // command palette wording.
  const focusDir = (dir: "h" | "j" | "k" | "l"): void => {
    focusPaneInDirection(dir);
  };
  Vim.defineEx(
    "wincmd",
    "winc",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const dir = (params?.argString ?? "").trim().toLowerCase()[0];
      if (dir === "h" || dir === "j" || dir === "k" || dir === "l")
        focusDir(dir);
    },
  );
  Vim.defineEx("pane_focus_left", "pane_focus_left", () => focusDir("h"));
  Vim.defineEx("pane_focus_down", "pane_focus_down", () => focusDir("j"));
  Vim.defineEx("pane_focus_up", "pane_focus_up", () => focusDir("k"));
  Vim.defineEx("pane_focus_right", "pane_focus_right", () => focusDir("l"));

  // `gd` without the question: follows the link under the cursor and, when it
  // reaches nothing, creates the note at the suggested path right away (#768).
  // The keyboard twin of a Cmd/Ctrl-click on a rendered wikilink.
  Vim.defineAction("zenCreateNoteFromLink", (cm: ReturnType<typeof getCM>) => {
    const view = (cm as unknown as { cm6?: EditorView }).cm6;
    if (!view) return;
    const link = linkRangeAtCursor(
      view.state.doc.toString(),
      view.state.selection.main.head,
    );
    if (!link) return;
    followLinkTarget(link.target, {
      createWithoutAsking: true,
      kind: link.kind,
    });
  });

  // `K` on a [[wikilink]]: its note in the link popover, keyboard inside.
  // Inside the popover's own editor it chains to the next link's note.
  Vim.defineAction("zenLinkPopover", (cm: ReturnType<typeof getCM>) => {
    const view = (cm as unknown as { cm6?: EditorView }).cm6;
    if (view) openLinkPopoverAtCursor(view);
  });

  Vim.defineAction("goToDefinition", (cm: ReturnType<typeof getCM>) => {
    const view = (cm as unknown as { cm6?: EditorView }).cm6;
    if (!view) return;
    const pos = view.state.selection.main.head;
    const doc = view.state.doc.toString();
    const link = linkRangeAtCursor(doc, pos);
    if (!link) return;
    const target = link.target;

    if (followApplicationLink(target)) return;
    // A wikilink names a note: `[[2024.01.15]]` is not a web address.
    const external = externalUrlForLink(target, link.kind);
    if (external) {
      window.open(external, "_blank");
      return;
    }

    const state = useStore.getState();

    // PDF links: pin the asset in the reference pane for this note
    // instead of prompting to create a note.
    if (classifyLocalAssetHref(target) === "pdf") {
      const activePath = state.selectedPath;
      const vaultRoot = state.vault?.root;
      if (activePath && vaultRoot) {
        const abs = resolveAssetVaultRelativePath(
          vaultRoot,
          activePath,
          target,
        );
        if (abs) {
          // A repeated `gd` returns to the link's spot. (#1085)
          pinPdfReferenceAt(activePath, abs, hrefFragment(target));
          return;
        }
      }
    }

    const notes = state.notes;
    const wikilinkPath = resolveWikilinkPath(notes, target, state.selectedPath);
    if (wikilinkPath) {
      const focusEditorSoon = (): void => {
        state.setFocusedPanel("editor");
        requestAnimationFrame(() => useStore.getState().editorViewRef?.focus());
      };
      void openWikilinkTarget(wikilinkPath, target).then(focusEditorSoon);
      return;
    }

    // A standard Markdown link whose href resolves relative to this note —
    // e.g. `[text](../Projects/plan.md)` — that wikilink name matching can't
    // reach. (#201)
    const internal = resolveInternalNoteHref(state.selectedPath, target, notes);
    if (internal) {
      const focusEditorSoon = (): void => {
        state.setFocusedPanel("editor");
        requestAnimationFrame(() => useStore.getState().editorViewRef?.focus());
      };
      if (internal.anchor) {
        void openWikilinkTarget(internal.path, `#${internal.anchor}`).then(
          focusEditorSoon,
        );
      } else {
        void state.selectNote(internal.path).then(focusEditorSoon);
      }
      return;
    }

    // Not a note — maybe a `.base` database link.
    if (openDatabaseFromWikilink(target)) {
      state.setFocusedPanel("editor");
      requestAnimationFrame(() => useStore.getState().editorViewRef?.focus());
      return;
    }

    // A file in the vault (an embedded image, a non-PDF attachment) opens in
    // its own tab instead of becoming a create offer for `file.png.md`. (#757)
    if (openWikilinkAttachment(target)) return;

    // A link to a file outside the vault: open it with the OS default app. (#424)
    if (externalFileLink(target)) {
      void openExternalFileLink(target);
      return;
    }

    // Dead link — confirm, then create the note (shared with the cmd-click path).
    void offerCreateNoteFromLink(target);
  });

  // Vim-style pane navigation actions are registered here, but their
  // actual key bindings are synced from the configurable keymap registry.
  Vim.defineAction("focusPaneLeft", () => {
    focusPaneOrEdgePanel("h");
  });
  Vim.defineAction("focusPaneDown", () => {
    focusPaneOrEdgePanel("j");
  });
  Vim.defineAction("focusPaneUp", () => {
    focusPaneOrEdgePanel("k");
  });
  Vim.defineAction("focusPaneRight", () => {
    focusPaneOrEdgePanel("l");
  });
  // {count}gt goes straight to tab {count}, vim's absolute jump; without a
  // count it keeps cycling. {count}gT is relative, vim-style: count tabs
  // back. (#497)
  Vim.defineAction(
    "previousBuffer",
    (
      _cm: unknown,
      actionArgs?: { repeat?: number; repeatIsExplicit?: boolean },
    ) => {
      const repeat = actionArgs?.repeatIsExplicit
        ? (actionArgs.repeat ?? 1)
        : 1;
      navigateActiveBuffer(useStore.getState(), -repeat);
    },
  );
  Vim.defineAction(
    "nextBuffer",
    (
      _cm: unknown,
      actionArgs?: { repeat?: number; repeatIsExplicit?: boolean },
    ) => {
      if (actionArgs?.repeatIsExplicit && actionArgs.repeat) {
        selectActiveBuffer(useStore.getState(), actionArgs.repeat);
        return;
      }
      navigateActiveBuffer(useStore.getState(), 1);
    },
  );
  // ]b is RELATIVE with a count ({count}]b walks forward count tabs), unlike
  // gt whose {count} is vim's absolute tab number. [b shares previousBuffer
  // with gT and was already relative. (#622)
  Vim.defineAction(
    "nextBufferRelative",
    (
      _cm: unknown,
      actionArgs?: { repeat?: number; repeatIsExplicit?: boolean },
    ) => {
      const repeat = actionArgs?.repeatIsExplicit
        ? (actionArgs.repeat ?? 1)
        : 1;
      navigateActiveBuffer(useStore.getState(), repeat);
    },
  );

  registerVimNoteCommands();
  registerCommandPaletteEx();
}

/**
 * Vim-muscle-memory ex commands for buffer (tab) / file operations. These
 * sit above the auto-registered palette commands so their short names
 * (`:e`, `:bn`, `:bd`) are reserved and not overwritten.
 *
 * - `:e[dit] <path>`     open a note by vault-relative path, create if missing
 * - `:new <path>`        create a new note at an explicit path
 * - `:mv`, `:move`       move the active note to another Inbox/Archive path
 * - `:bn[ext]`           next tab in the active pane
 * - `:bp[rev]`           previous tab in the active pane
 * - `:tabn[ext]`         next tab (alias of :bn; also gt)
 * - `:tabp[revious]`     previous tab (alias of :bp; also gT)
 * - `:bd[elete]`, `:bc`  close the active tab (alias for `:q` on notes)
 * - `:buffers`, `:ls`    open the buffer switcher
 * - `:outline`            open the heading outline palette
 * - `:closepanel`, `:closep`  close the open right-hand panel
 * - `:trash`              open the Trash view
 * - `:only`              close every other tab in the active pane
 * - `:qa[ll]`            close every tab, everywhere
 * - `:h[elp]`            open the built-in Help manual
 */
function registerVimNoteCommands(): void {
  const getActiveLeaf = (): {
    id: string;
    tabs: string[];
    activeTab: string | null;
  } | null => {
    const s = useStore.getState();
    const leaves = allLeavesFlat(s.paneLayout);
    return leaves.find((l) => l.id === s.activePaneId) ?? null;
  };

  const openOrCreateByPath = async (raw: string): Promise<void> => {
    const value = raw.trim();
    if (!value) return;
    let parsed: ReturnType<typeof parseCreateNotePath>;
    try {
      parsed = parseCreateNotePath(value);
    } catch (err) {
      alertEditorError((err as Error).message);
      return;
    }
    const state = useStore.getState();
    // If something already resolves to that target (wiki-style + case-
    // insensitive), open it instead of creating a duplicate.
    const existing = state.notes.find(
      (n) =>
        n.folder !== "trash" &&
        n.path.toLowerCase() === parsed.relPath.toLowerCase(),
    );
    if (existing) {
      await state.selectNote(existing.path);
      state.setFocusedPanel("editor");
      requestAnimationFrame(() => useStore.getState().editorViewRef?.focus());
      return;
    }
    await state.createAndOpen(parsed.folder, parsed.subpath, {
      title: parsed.title,
    });
    state.setFocusedPanel("editor");
    requestAnimationFrame(() => useStore.getState().editorViewRef?.focus());
  };

  Vim.defineEx(
    "edit",
    "e",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      void openOrCreateByPath(params?.argString ?? "");
    },
  );

  // `:new` shadows vim's "horizontal split empty buffer" — for a notes
  // app, creating a new note at a path is what the user actually wants.
  Vim.defineEx(
    "new",
    "new",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const arg = (params?.argString ?? "").trim();
      if (!arg) {
        void useStore
          .getState()
          .createAndOpen("inbox", "", { focusTitle: true });
        return;
      }
      void openOrCreateByPath(arg);
    },
  );

  const moveActiveNote = async (raw: string): Promise<void> => {
    const state = useStore.getState();
    const active = state.activeNote;
    if (!active) return;

    const vocabulary = moveNoteVocabulary(
      state.vaultSettings,
      state.systemFolderLabels,
      state.folders,
    );
    let target: string | null = raw.trim();
    if (!target) {
      // Empty is an answer (the notes root); only null is the Cancel.
      target = await promptApp(
        buildMoveNotePrompt(active, state.folders, vocabulary),
      );
      if (target === null) return;
    }

    const error = validateMoveNoteTarget(target, vocabulary);
    if (error) {
      alertEditorError(error);
      return;
    }
    const dest = parseMoveNoteTarget(target, vocabulary);
    await state.moveNote(active.path, dest.folder, dest.subpath);
  };

  const runMoveEx = (
    _cm: unknown,
    params: { argString?: string } | undefined,
  ): void => {
    void moveActiveNote(params?.argString ?? "");
  };

  registerNoteMoveExCommands(
    runMoveEx as Parameters<typeof registerNoteMoveExCommands>[0],
  );

  Vim.defineEx("bnext", "bn", () =>
    navigateActiveBuffer(useStore.getState(), 1),
  );
  Vim.defineEx("bprev", "bp", () =>
    navigateActiveBuffer(useStore.getState(), -1),
  );
  // Vim tab aliases over the same active-pane tab navigation.
  Vim.defineEx("tabnext", "tabn", () =>
    navigateActiveBuffer(useStore.getState(), 1),
  );
  Vim.defineEx("tabprevious", "tabp", () =>
    navigateActiveBuffer(useStore.getState(), -1),
  );
  // Vim aliases: :bNext and :bfirst/:blast — rare, skipped.

  const closeActiveTabLikeQuit = (): void => {
    const state = useStore.getState();
    if (isTasksViewActive(state)) {
      state.closeTasksView();
      return;
    }
    if (isTagsViewActive(state)) {
      state.closeTagView();
      return;
    }
    void state.closeActiveNote();
  };
  Vim.defineEx("bdelete", "bd", closeActiveTabLikeQuit);
  Vim.defineEx("bclose", "bc", closeActiveTabLikeQuit);
  const openBufferSwitcher = (): void => {
    requestAnimationFrame(() => {
      useStore.getState().setBufferPaletteOpen(true);
    });
  };
  Vim.defineEx("buffers", "buffers", openBufferSwitcher);
  Vim.defineEx("ls", "ls", openBufferSwitcher);
  const openOutline = (): void => {
    requestAnimationFrame(() => {
      useStore.getState().setOutlinePaletteOpen(true);
    });
  };
  Vim.defineEx("outline", "outline", openOutline);
  // `:closepanel` / `:closep` closes whichever right-hand panel (connections,
  // outline, comments, calendar, or timeline) is open in the active pane.
  Vim.defineEx("closepanel", "closep", () => {
    window.dispatchEvent(new Event("zen:close-right-panel"));
  });
  Vim.defineEx("notetoolbar", "notetoolbar", () => {
    window.dispatchEvent(new Event("zen:customize-note-toolbar"));
  });
  // The minimal interface's side panel: `:sidepanel` shows or hides it, and
  // `:pinpanel` gives the panel it shows a column of its own, or takes it back.
  Vim.defineEx("sidepanel", "sidepanel", () => {
    toggleSidePanelFromKeyboard();
  });
  Vim.defineEx("pinpanel", "pinpanel", () => {
    window.dispatchEvent(new Event("zen:pin-side-panel"));
  });
  // `:notetools` keeps the minimal interface's note tools open, or tucks them away.
  Vim.defineEx("notetools", "notetools", () => {
    const state = useStore.getState();
    state.setNoteToolsPinned(!state.noteToolsPinned);
  });
  Vim.defineEx("toggletables", "toggletables", () => {
    window.dispatchEvent(new Event("zen:toggle-table-rendering"));
  });
  // `:timeline` toggles the Timeline panel in the active pane (#1007).
  Vim.defineEx("timeline", "timeline", () => {
    window.dispatchEvent(new Event("zen:toggle-timeline"));
  });
  // `:connectors` opens Settings on the Connectors page (agent skills, MCP).
  Vim.defineEx("connectors", "connectors", () => {
    requestAnimationFrame(() => {
      requestSettingsTarget("connectors");
      useStore.getState().setSettingsOpen(true);
    });
  });
  const setZenMode = (next: "toggle" | "on" | "off"): void => {
    requestAnimationFrame(() => {
      const state = useStore.getState();
      if (next === "on") {
        state.setFocusMode(true);
        return;
      }
      if (next === "off") {
        state.setFocusMode(false);
        return;
      }
      state.setFocusMode(!state.zenMode);
    });
  };
  const setPaneMode = (mode: "edit" | "split" | "preview"): void => {
    requestAnimationFrame(() => {
      requestPaneMode(mode);
    });
  };
  Vim.defineEx(
    "view",
    "view",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const nextMode = (params?.argString ?? "").trim().toLowerCase();
      if (
        nextMode === "edit" ||
        nextMode === "split" ||
        nextMode === "preview"
      ) {
        setPaneMode(nextMode);
      }
    },
  );
  Vim.defineEx(
    "zen",
    "zen",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const nextMode = (params?.argString ?? "").trim().toLowerCase();
      if (!nextMode || nextMode === "toggle") {
        setZenMode("toggle");
        return;
      }
      if (nextMode === "on" || nextMode === "off") {
        setZenMode(nextMode);
      }
    },
  );
  Vim.defineEx("zenmode", "zenmode", () => setZenMode("toggle"));
  Vim.defineEx("editmode", "editmode", () => setPaneMode("edit"));
  Vim.defineEx("splitmode", "splitmode", () => setPaneMode("split"));
  Vim.defineEx("previewmode", "previewmode", () => setPaneMode("preview"));

  Vim.defineEx("only", "only", () => {
    const leaf = getActiveLeaf();
    if (!leaf || !leaf.activeTab) return;
    const state = useStore.getState();
    // Snapshot the list — closing tabs mutates leaf.tabs concurrently.
    const toClose = leaf.tabs.filter((p) => p !== leaf.activeTab);
    for (const p of toClose) void state.closeTabInPane(leaf.id, p);
  });

  const closeEveryTab = (): void => {
    const state = useStore.getState();
    for (const leaf of allLeavesFlat(state.paneLayout)) {
      const snapshot = [...leaf.tabs];
      for (const p of snapshot) void state.closeTabInPane(leaf.id, p);
    }
  };
  Vim.defineEx("qall", "qa", closeEveryTab);
  Vim.defineEx("quitall", "quitall", closeEveryTab);
  // Quit-and-write variants close everything, like vim's :xa / :wqa. But
  // :wa is a SAVE, not a quit: it used to alias qall here on the theory
  // that autosave leaves nothing to flush, and every vim user's muscle
  // memory (":wa after any change") nuked their tab layout instead (#569).
  Vim.defineEx("xall", "xa", closeEveryTab);
  Vim.defineEx("wqall", "wqa", closeEveryTab);
  Vim.defineEx("wall", "wa", () => {
    void useStore.getState().flushDirtyNotes();
  });

  Vim.defineEx("help", "h", () => {
    void useStore.getState().openHelpView();
  });

  Vim.defineEx("trash", "trash", () => {
    void useStore.getState().openTrashView();
  });

  // Fold helpers: run on whichever pane currently owns the editor.
  // `:fold` / `:unfold` act on the heading or list item at the cursor
  // (#848); `:foldall` / `:unfoldall` cover the whole note, headings and
  // lists nested. We map vim's `zc` / `zo` / `zM` / `zR` keys explicitly so
  // the advertised fold chords work regardless of what CM-Vim ships by
  // default. The action ids keep their heading names; config refers to them.
  const runFold = (cmd: (view: EditorView) => boolean): void => {
    const view = useStore.getState().editorViewRef;
    if (!view) return;
    cmd(view);
    view.focus();
  };
  Vim.defineAction("foldHeadingAtCursor", () => runFold(foldAtCursor));
  Vim.defineAction("unfoldHeadingAtCursor", () => runFold(unfoldAtCursor));
  Vim.defineAction("foldAllHeadings", () => runFold(foldAllOutline));
  Vim.defineAction("unfoldAllHeadings", () => runFold(unfoldAll));
  Vim.defineEx("fold", "fold", () => runFold(foldAtCursor));
  Vim.defineEx("unfold", "unfold", () => runFold(unfoldAtCursor));
  Vim.defineEx("foldall", "foldall", () => runFold(foldAllOutline));
  Vim.defineEx("unfoldall", "unfoldall", () => runFold(unfoldAll));
}

/** Flatten the pane tree to a list of leaves, independent of the store's
 *  `allLeaves` helper (which lives in `lib/pane-layout`). Duplicated
 *  locally to avoid a new import chain. */
function allLeavesFlat(
  node: PaneLayout,
): Array<{ id: string; tabs: string[]; activeTab: string | null }> {
  if (node.kind === "leaf") {
    return [{ id: node.id, tabs: node.tabs, activeTab: node.activeTab }];
  }
  const out: Array<{ id: string; tabs: string[]; activeTab: string | null }> =
    [];
  for (const child of node.children) out.push(...allLeavesFlat(child));
  return out;
}

// Names we register manually above. Keeping a block-list avoids double-
// registering when an auto-generated name would collide with a curated
// vim-style shortcut (`:w`, `:q`, `:tasks`, …).
const MANUAL_EX_NAMES = new Set([
  "write",
  "w",
  "quit",
  "q",
  "wq",
  "format",
  "unbind",
  "bind",
  "tasks",
  "tag",
  "template",
  "tmpl",
  "daily",
  "weekly",
  "split",
  "sp",
  "vsplit",
  "vs",
  // Added by `registerVimNoteCommands`
  "edit",
  "e",
  "new",
  "move",
  "mv",
  "bnext",
  "bn",
  "bprev",
  "bp",
  "tabnext",
  "tabn",
  "tabprevious",
  "tabp",
  "bdelete",
  "bd",
  "bclose",
  "bc",
  "buffers",
  "ls",
  "outline",
  "timeline",
  "view",
  "zen",
  "zenmode",
  "editmode",
  "splitmode",
  "saveas",
  "sav",
  "previewmode",
  "trash",
  "fold",
  "unfold",
  "foldall",
  "unfoldall",
  "only",
  "qall",
  "qa",
  "quitall",
  "xall",
  "xa",
  "wqall",
  "wqa",
  "wall",
  "wa",
  "help",
  "h",
]);

function commandIdToExName(id: string): string {
  // CM-Vim's ex parser only reads word characters (`\w+` = `[A-Za-z0-9_]`)
  // for the command name. Any non-word char — dot, dash, etc. — ends the
  // name early. Collapse them all to underscores so `note.copy-wikilink`
  // → `note_copy_wikilink` is recognized as a single token.
  return id.replace(/[^A-Za-z0-9]+/g, "_");
}

/** Names of every ex command we register. Captured during init so the
 *  tab-completion handler can match against the full set without re-
 *  crawling buildCommands() on every keystroke. */
const registeredExNames: string[] = [];

/**
 * Bridge every command from the palette registry into the `:` ex line so
 * the keyboard-first experience is comprehensive — any action the palette
 * exposes can be invoked directly by typing its kebab-cased id. Plus a
 * catch-all `:cmd <query>` that fuzzy-matches against title/keywords and
 * runs the top match (opens the full palette when the query is empty).
 */
function registerCommandPaletteEx(): void {
  const runCommand = (cmd: Command): void => {
    // Re-check `when` at invocation time so `:note-save` doesn't silently
    // fire when nothing is selected, for example.
    if (cmd.when && !cmd.when()) return;
    void cmd.run();
  };

  const names = new Set<string>(MANUAL_EX_NAMES);
  // Register every command, gated or not. This runs when the Editor mounts,
  // before any pane has a view or a note, and buildCommands() drops every
  // command whose `when` says no at that instant, which is the whole
  // editor-scoped family (:editor_reflow_paragraph, :task_forward, and the
  // rest) for the life of the window. `runCommand` re-checks `when` when the
  // name is actually typed, so nothing runs out of context.
  for (const cmd of buildCommands({ includeUnavailable: true })) {
    const name = commandIdToExName(cmd.id);
    if (names.has(name)) continue;
    names.add(name);
    try {
      Vim.defineEx(name, name, () => runCommand(cmd));
    } catch {
      /* ignore duplicate registrations across HMR cycles */
    }
  }

  // `:cmd` — fuzzy fallback. With a query, runs the best match directly.
  // Without, opens the command palette so the user can browse.
  Vim.defineEx(
    "cmd",
    "cmd",
    (_cm: unknown, params: { argString?: string } | undefined) => {
      const query = (params?.argString ?? "").trim();
      if (!query) {
        useStore.getState().setCommandPaletteOpen(true);
        return;
      }
      const commands = buildCommands();
      const ranked = rankItems(commands, query, [
        { get: (c) => c.title, weight: 1 },
        { get: (c) => c.keywords ?? "", weight: 0.6 },
        { get: (c) => c.category, weight: 0.4 },
      ]);
      const first = ranked.find((c) => !c.when || c.when());
      if (first) runCommand(first);
    },
  );
  names.add("cmd");

  // `:commands` — alias that always opens the palette (no implicit run).
  Vim.defineEx("commands", "commands", () => {
    useStore.getState().setCommandPaletteOpen(true);
  });
  names.add("commands");

  registeredExNames.splice(0, registeredExNames.length, ...names);
  registeredExNames.sort();
  installExTabCompletion();
}

let exTabListenerInstalled = false;

// ---------------------------------------------------------------------------
// Wildmenu popup — shown above the ex prompt while Tab completion is active
// ---------------------------------------------------------------------------

interface Wildmenu {
  root: HTMLDivElement;
  list: HTMLDivElement;
  /** Max number of rows to render — keeps the popup from taking over the
   *  screen when the prefix is empty and every command matches. */
  maxRows: number;
}

let wildmenu: Wildmenu | null = null;

function ensureWildmenu(): Wildmenu {
  if (wildmenu) return wildmenu;
  const root = document.createElement("div");
  root.className = "zen-ex-wildmenu";
  root.setAttribute("role", "listbox");
  root.style.cssText = [
    "position: fixed",
    "z-index: 60",
    "display: none",
    "max-width: min(520px, 90vw)",
    "max-height: 40vh",
    "overflow-y: auto",
    "border-radius: 10px",
    "padding: 4px",
    "background: rgb(var(--z-bg-softer) / 0.98)",
    "border: 1px solid rgb(var(--z-bg-3) / 0.6)",
    "box-shadow: 0 10px 30px rgba(0,0,0,0.35)",
    "font: 12px/1.4 var(--z-mono-font, ui-monospace, Menlo, monospace)",
    "color: rgb(var(--z-fg))",
    "backdrop-filter: blur(6px)",
  ].join(";");

  const list = document.createElement("div");
  list.style.cssText = "display: flex; flex-direction: column; gap: 1px";
  root.appendChild(list);
  document.body.appendChild(root);

  wildmenu = { root, list, maxRows: 200 };
  return wildmenu;
}

function hideWildmenu(): void {
  if (wildmenu) wildmenu.root.style.display = "none";
}

function positionWildmenu(anchor: HTMLElement): void {
  if (!wildmenu) return;
  const panel = anchor.closest(".cm-vim-panel") as HTMLElement | null;
  const target = panel ?? anchor;
  const rect = target.getBoundingClientRect();
  wildmenu.root.style.left = `${Math.max(8, Math.round(rect.left))}px`;
  // Anchor above the ex panel (vim wildmenu convention). Keep at least 8px
  // from the top edge so it doesn't bump into the title bar.
  const bottom = Math.max(8, Math.round(window.innerHeight - rect.top) + 6);
  wildmenu.root.style.bottom = `${bottom}px`;
  wildmenu.root.style.right = "";
  wildmenu.root.style.top = "";
}

interface ExCompletionMatch {
  label: string;
  apply: string;
}

function renderWildmenu(
  matches: ExCompletionMatch[],
  cycleIdx: number,
  anchor: HTMLElement,
): void {
  const menu = ensureWildmenu();
  if (matches.length === 0) {
    menu.root.style.display = "none";
    return;
  }
  // Defensive cap — `:` + Tab with empty prefix matches every registered
  // command (90+ of them). Rendering them all is fine, but we still cap
  // to avoid a pathological case if the registry balloons later.
  const slice = matches.slice(0, menu.maxRows);

  menu.list.innerHTML = "";
  slice.forEach((match, i) => {
    const row = document.createElement("div");
    row.textContent = match.label;
    row.dataset.idx = String(i);
    const isActive = i === cycleIdx;
    row.style.cssText = [
      "padding: 3px 8px",
      "border-radius: 6px",
      "white-space: nowrap",
      isActive
        ? "background: rgb(var(--z-accent) / 0.85); color: white"
        : "color: rgb(var(--z-fg))",
    ].join(";");
    menu.list.appendChild(row);
  });
  // Surface a small footer when we had to truncate — lets the user know
  // they should type more to filter rather than keep tabbing forever.
  if (matches.length > slice.length) {
    const more = document.createElement("div");
    more.textContent = `+${matches.length - slice.length} more · type to filter`;
    more.style.cssText =
      "padding: 4px 8px 2px; font-size: 10px; opacity: 0.6; color: rgb(var(--z-fg))";
    menu.list.appendChild(more);
  }
  menu.root.style.display = "block";
  positionWildmenu(anchor);

  const activeRow = menu.list.querySelector<HTMLDivElement>(
    `[data-idx="${cycleIdx}"]`,
  );
  if (activeRow) activeRow.scrollIntoView({ block: "nearest" });
}

/**
 * Per-session tab-completion state. Keyed on the current ex-prompt input
 * element — a fresh cycle starts every time the user mutates the value
 * by typing (non-Tab keys reset), or whenever a different input element
 * takes over (new pane, re-opened prompt).
 */
interface ExTabCycle {
  input: HTMLInputElement;
  /** The user-typed text that seeded the current cycle. `null` signals
   *  "cycle expired, next Tab starts fresh" (so an empty-string base
   *  prefix — valid when the user presses Tab with nothing typed — is
   *  not accidentally treated as expired). */
  basePrefix: string | null;
  matches: ExCompletionMatch[];
  cycleIdx: number;
}

let exCycle: ExTabCycle | null = null;

function completeCommandArgs(
  input: string,
  command: string,
  options: string[],
): ExCompletionMatch[] | null {
  const match = input.match(/^([A-Za-z0-9_]+)(\s+)([^ ]*)$/);
  if (!match) return null;
  const [, commandName, whitespace, argPrefix] = match;
  if (commandName.toLowerCase() !== command) return null;
  const filtered = argPrefix
    ? options.filter((option) => option.startsWith(argPrefix.toLowerCase()))
    : options;
  return filtered.map((option) => ({
    label: option,
    apply: `${commandName}${whitespace}${option}`,
  }));
}

function computeExMatches(prefix: string): ExCompletionMatch[] {
  const argMatches =
    completeCommandArgs(prefix, "view", ["edit", "split", "preview"]) ??
    completeCommandArgs(prefix, "zen", ["toggle", "on", "off"]);
  if (argMatches) return argMatches;
  if (!prefix) {
    return registeredExNames.map((name) => ({ label: name, apply: name }));
  }
  return registeredExNames
    .filter((n) => n.startsWith(prefix))
    .map((name) => ({ label: name, apply: name }));
}

/**
 * Global capture-phase Tab interceptor for the CodeMirror-Vim ex prompt.
 *
 * Keystrokes on the prompt input bubble up like any DOM event, but CM-Vim
 * also registers its own keydown listener on the same input. When two
 * listeners share a target, they fire in registration order — meaning
 * CM-Vim's fires first and can call `stopImmediatePropagation` to hide
 * Shift+Tab from us. Installing at `window` with `capture: true` hoists
 * us to the document-wide capture phase, which runs BEFORE any target-
 * level listener. We then opt into the events whose target matches the
 * ex-prompt input (checked via a CSS selector) and leave everything else
 * alone.
 *
 * Tab advances through commands matching the current prefix; Shift+Tab
 * walks back; any other key resets the cycle. First-Tab lands on the
 * first match, first-Shift-Tab on the last — matches vim's wildmenu.
 */
function installExTabCompletion(): void {
  if (exTabListenerInstalled) return;
  exTabListenerInstalled = true;
  if (typeof window === "undefined") return;

  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Tab") {
        // Reset cycle state when the user types anything else — but only
        // if the event target IS the ex prompt input. Keys elsewhere in
        // the app shouldn't clobber our state (modifier keys fire even
        // when the input is focused too, so we ignore those explicitly
        // instead of resetting on them).
        if (
          e.key === "Shift" ||
          e.key === "Control" ||
          e.key === "Alt" ||
          e.key === "Meta"
        ) {
          return;
        }
        const target = e.target as HTMLElement | null;
        if (target && target instanceof HTMLInputElement) {
          if (target.closest(".cm-vim-panel")) {
            // Mark the cycle as expired so the next Tab re-seeds from
            // the freshly-typed prefix. `null` means "no cycle in
            // progress" — an empty-string prefix would look identical
            // to the legitimate "Tab with no input" case.
            if (exCycle && exCycle.input === target) exCycle.basePrefix = null;
            // Enter / Escape / navigation keys dismiss the popup. Plain
            // character input also hides it — we want a clean slate on
            // the next Tab so the popup reflects the new prefix.
            hideWildmenu();
          }
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      if (!target || !(target instanceof HTMLInputElement)) return;
      if (!target.closest(".cm-vim-panel")) return;

      // This is our prompt — take over Tab handling entirely.
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const step = e.shiftKey ? -1 : 1;
      const fresh =
        !exCycle || exCycle.input !== target || exCycle.basePrefix === null;

      if (fresh) {
        exCycle = {
          input: target,
          // Seed from whatever the user typed. `target.value` is the
          // current content of the prompt, which on a fresh cycle is
          // exactly the prefix we want to filter by.
          basePrefix: target.value,
          matches: computeExMatches(target.value),
          cycleIdx: step === 1 ? 0 : -1, // sentinel; normalized below
        };
      } else if (exCycle) {
        exCycle.cycleIdx += step;
      }

      const cycle = exCycle;
      if (!cycle || cycle.matches.length === 0) {
        hideWildmenu();
        return;
      }
      const n = cycle.matches.length;
      const idx = ((cycle.cycleIdx % n) + n) % n;
      cycle.cycleIdx = idx;
      const match = cycle.matches[idx];
      // Mutate the input value directly. We deliberately DO NOT dispatch
      // a synthetic input event here: CM6's panel StateField reacts to
      // input events by re-evaluating the panel provider, which tears
      // down and re-creates the `.cm-vim-panel` DOM — including a fresh
      // `<input>`. That would invalidate exCycle.input on the very next
      // Tab, restarting the cycle at match 0. Submission reads
      // `inp.value` directly, so skipping the event is safe.
      target.value = match.apply;
      target.focus();
      target.setSelectionRange(match.apply.length, match.apply.length);
      // Render / refresh the wildmenu with the highlighted match.
      renderWildmenu(cycle.matches, idx, target);
    },
    true,
  );

  // Hide the wildmenu when the ex prompt's own input is detached from
  // the document. Checking `isConnected` sidesteps false positives from
  // CodeMirror re-parenting unrelated DOM around the panel (which would
  // otherwise null `exCycle` mid-completion and reset the cycle every
  // Tab press).
  const observer = new MutationObserver(() => {
    if (exCycle && !exCycle.input.isConnected) {
      exCycle = null;
      hideWildmenu();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // Keep the wildmenu positioned correctly if the window resizes mid-
  // completion (e.g. user toggles sidebar while the prompt is open).
  window.addEventListener("resize", () => {
    if (exCycle && wildmenu?.root.style.display === "block") {
      positionWildmenu(exCycle.input);
    }
  });
}

export function Editor(): JSX.Element {
  const paneLayout = useStore((s) => s.paneLayout);
  const activeNote = useStore((s) => s.activeNote);
  const keymapOverrides = useStore((s) => s.keymapOverrides);
  const vimInsertEscape = useStore((s) => s.vimInsertEscape);
  const zenMode = useStore((s) => s.zenMode);
  const cloudSyncVisible = useCloudSyncStatusStore(
    (state) => state.phase !== "hidden",
  );
  const minimal = useMinimalInterface();
  // The minimal interface keeps the note's figures in its header and Cloud's
  // beside the vault name, so there the bar is only for what needs an answer.
  const showStatusBar = useStore((s) => s.showStatusBar) && !minimal;
  const cloudNeedsUser = useCloudSyncStatusStore(cloudSyncNeedsUser);
  const statusBarShown = statusBarVisible({
    zenMode,
    hasNote: activeNote !== null,
    cloudShown: cloudSyncVisible,
    showStatusBar,
    cloudNeedsUser,
  });

  useEffect(() => {
    registerVimCommands();
  }, []);

  useEffect(() => {
    registerVimCommands();
    syncVimKeymaps(keymapOverrides);
  }, [keymapOverrides]);

  useEffect(() => {
    applyVimInsertEscape(vimInsertEscape);
  }, [vimInsertEscape]);

  return (
    <section className="relative flex min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 min-w-0 flex-1">
        <PaneTreeView node={paneLayout} />
      </div>
      {statusBarShown && <StatusBar note={activeNote} />}
      {minimal && !statusBarShown && !zenMode && (
        <HoveredLinkPill notePath={activeNote?.path} />
      )}
    </section>
  );
}

/** Where the link under the pointer leads, when no status bar says it. */
function HoveredLinkPill({ notePath }: { notePath: string | undefined }): JSX.Element | null {
  const href = useHoveredLinkStore((s) => s.href);
  useClearHoveredLink(notePath);
  if (!href) return null;
  return (
    <div
      data-hovered-link
      className="pointer-events-none absolute bottom-2 left-2 z-20 max-w-[60%] truncate rounded-md border border-paper-300 bg-paper-50 px-2 py-1 font-mono text-xs text-ink-600 shadow-panel"
    >
      {href}
    </div>
  );
}

function PaneTreeView({ node }: { node: PaneLayout }): JSX.Element {
  if (node.kind === "leaf") {
    return <EditorPane pane={node} />;
  }
  return <PaneSplitView split={node} />;
}

function PaneSplitView({ split }: { split: PaneSplit }): JSX.Element {
  const resizeSplit = useStore((s) => s.resizeSplit);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isRow = split.direction === "row";

  const dragState = useRef<{
    index: number;
    startClient: number;
    startSizes: number[];
    totalPx: number;
  } | null>(null);

  const onHandleMouseDown = useCallback(
    (handleIndex: number) => (e: React.MouseEvent<HTMLDivElement>) => {
      if (!containerRef.current) return;
      e.preventDefault();
      const rect = containerRef.current.getBoundingClientRect();
      const totalPx = isRow ? rect.width : rect.height;
      dragState.current = {
        index: handleIndex,
        startClient: isRow ? e.clientX : e.clientY,
        startSizes: split.sizes.slice(),
        totalPx,
      };
      const onMove = (ev: MouseEvent): void => {
        const st = dragState.current;
        if (!st) return;
        const delta = (isRow ? ev.clientX : ev.clientY) - st.startClient;
        const deltaRatio = st.totalPx > 0 ? delta / st.totalPx : 0;
        const next = st.startSizes.slice();
        const min = 0.08;
        const a = next[st.index];
        const b = next[st.index + 1];
        const sum = a + b;
        let newA = a + deltaRatio;
        let newB = b - deltaRatio;
        if (newA < min) {
          newA = min;
          newB = sum - min;
        }
        if (newB < min) {
          newB = min;
          newA = sum - min;
        }
        next[st.index] = newA;
        next[st.index + 1] = newB;
        resizeSplit(split.id, next);
      };
      const onUp = (): void => {
        dragState.current = null;
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      document.body.style.cursor = isRow ? "col-resize" : "row-resize";
      document.body.style.userSelect = "none";
    },
    [isRow, resizeSplit, split.id, split.sizes],
  );

  const nodes = useMemo(() => {
    const out: JSX.Element[] = [];
    split.children.forEach((child, i) => {
      const basis = split.sizes[i] ?? 1 / split.children.length;
      out.push(
        <div
          key={child.id}
          className={["flex min-h-0 min-w-0", isRow ? "" : "flex-col"].join(
            " ",
          )}
          style={{ flex: `${basis} 1 0`, minWidth: 0, minHeight: 0 }}
        >
          <PaneTreeView node={child} />
        </div>,
      );
      if (i < split.children.length - 1) {
        out.push(
          <ResizeDivider
            key={`handle-${child.id}`}
            orientation={isRow ? "vertical" : "horizontal"}
            onMouseDown={onHandleMouseDown(i)}
          />,
        );
      }
    });
    return out;
  }, [isRow, onHandleMouseDown, split.children, split.sizes]);

  return (
    <div
      ref={containerRef}
      className={[
        "flex min-h-0 min-w-0 flex-1",
        isRow ? "flex-row" : "flex-col",
      ].join(" ")}
    >
      {nodes}
    </div>
  );
}

/**
 * Draggable divider between pane-split children. The element itself is
 * 1 logical pixel and positions its own wider hit zone via a pseudo
 * overlay so dragging feels forgiving without stealing real layout space.
 */
function ResizeDivider({
  orientation,
  onMouseDown,
}: {
  orientation: "vertical" | "horizontal";
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
}): JSX.Element {
  const isVertical = orientation === "vertical";
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      onMouseDown={onMouseDown}
      className={[
        "group relative z-10 shrink-0 select-none bg-paper-300/70 transition-colors hover:bg-accent/60 active:bg-accent",
        isVertical ? "w-px cursor-col-resize" : "h-px cursor-row-resize",
      ].join(" ")}
    >
      {/* Wider hit zone centered on the divider line. */}
      <div
        className={[
          "absolute",
          isVertical
            ? "top-0 bottom-0 -left-1 w-[9px]"
            : "left-0 right-0 -top-1 h-[9px]",
        ].join(" ")}
      />
    </div>
  );
}
