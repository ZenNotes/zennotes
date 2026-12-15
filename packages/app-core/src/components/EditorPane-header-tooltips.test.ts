// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOTE_TOOLBAR_BUTTONS, normalizeHiddenNoteToolbarButtons } from "@shared/app-config";
import type { NoteContent } from "@shared/ipc";
import type { PaneLeaf } from "../lib/pane-layout";
import type { PaneMode } from "../lib/pane-mode";
import { useStore } from "../store";
import { EditorPane } from "./EditorPane";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const note: NoteContent = {
  path: "inbox/Today.md",
  title: "Today",
  folder: "inbox",
  siblingOrder: 0,
  createdAt: 0,
  updatedAt: 0,
  size: 11,
  tags: [],
  wikilinks: [],
  assetEmbeds: [],
  hasAttachments: false,
  excerpt: "Hello there",
  body: "Hello there",
};

const pane: PaneLeaf = {
  kind: "leaf",
  id: "pane-1",
  tabs: [note.path],
  pinnedTabs: [],
  activeTab: note.path,
};

describe("EditorPane header", () => {
  let host: HTMLDivElement;
  let root: Root;
  let originalStore: ReturnType<typeof useStore.getState>;

  beforeEach(() => {
    // jsdom has no layout; CodeMirror still measures.
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => [],
    });
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(),
    });
    for (const method of ["scrollIntoView", "scrollTo"] as const) {
      Object.defineProperty(HTMLElement.prototype, method, {
        configurable: true,
        value: () => {},
      });
    }
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (media: string) => ({
        matches: false,
        media,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false,
      }),
    });
    // Anything the pane asks the host for on mount answers "nothing".
    (window as unknown as { zen: unknown }).zen = new Proxy(
      {
        getCapabilities: () => ({ supportsCloudSync: true }),
        getAppInfo: () => ({ runtime: "desktop" }),
      } as Record<string, unknown>,
      {
        get: (target, key: string) => target[key] ?? (async () => undefined),
      },
    );
    originalStore = useStore.getState();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    useStore.setState(originalStore, true);
    delete (window as unknown as { zen?: unknown }).zen;
  });

  async function mountIn(mode: PaneMode, open: NoteContent = note): Promise<void> {
    const leaf: PaneLeaf = { ...pane, tabs: [open.path], activeTab: open.path };
    useStore.setState({
      vault: { root: "/vault", name: "Vault" },
      activePaneId: leaf.id,
      noteContents: { [open.path]: open },
      noteDirty: {},
      paneModes: { [leaf.id]: { [open.path]: mode } },
      vimMode: false,
      keymapOverrides: {},
    });
    await act(async () => root.render(createElement(EditorPane, { pane: leaf })));
  }

  describe("Live Preview table toggle (#1170)", () => {
    const table = { ...note, body: "# Plan\n\n| A | B |\n| --- | --- |\n| a | b |\n\n- [ ] Open" };
    const toggle = () => host.querySelector<HTMLButtonElement>(
      'button[aria-label="Render tables in this tab"], button[aria-label="Show table source in this tab"]',
    );
    const grid = () => host.querySelector(".cm-table-widget");

    it.each([true, false])("overrides the default (%s) without changing text or other widgets", async (enabled) => {
      useStore.setState({ livePreview: true, renderTablesInLivePreview: enabled });
      await mountIn("edit", table);
      const editor = host.querySelector(".cm-content");
      expect(!!grid()).toBe(enabled);
      expect(toggle()?.getAttribute("aria-pressed")).toBe(String(enabled));
      await act(async () => { toggle()!.click(); });
      expect(!!grid()).toBe(!enabled);
      expect(toggle()?.getAttribute("aria-pressed")).toBe(String(!enabled));
      expect(host.querySelector(".cm-content")).toBe(editor);
      expect(host.querySelector(".cm-task-checkbox")).not.toBeNull();
      expect(useStore.getState().renderTablesInLivePreview).toBe(enabled);
      expect(useStore.getState().noteContents[table.path].body).toBe(table.body);
      await act(async () => { window.dispatchEvent(new Event("zen:toggle-table-rendering")); });
      expect(!!grid()).toBe(enabled);
    });

    it("remembers the choice only while that tab stays open", async () => {
      useStore.setState({ livePreview: true, renderTablesInLivePreview: true });
      await mountIn("split", table);
      const other = { ...table, path: "inbox/Other.md" };
      const both = [table.path, other.path];
      const show = async (activeTab: string, tabs = both) => {
        await act(async () => {
          root.render(createElement(EditorPane, { pane: { ...pane, tabs, activeTab } }));
        });
      };
      await act(async () => {
        useStore.setState({ noteContents: { [table.path]: table, [other.path]: other } });
        toggle()!.click();
      });
      expect(grid()).toBeNull();
      await show(other.path);
      expect(grid()).not.toBeNull();
      await show(table.path);
      expect(grid()).toBeNull();
      await show(other.path, [other.path]);
      await show(table.path);
      expect(grid()).not.toBeNull();
    });

    it("follows subsequent changes to the default in Settings", async () => {
      useStore.setState({ livePreview: true, renderTablesInLivePreview: true });
      await mountIn("edit", table);
      await act(async () => { toggle()!.click(); });
      expect(grid()).toBeNull();
      for (const enabled of [false, true]) {
        await act(async () => { useStore.setState({ renderTablesInLivePreview: enabled }); });
        expect(!!grid()).toBe(enabled);
      }
    });

    it("hides the control outside Live Preview editing", async () => {
      useStore.setState({ livePreview: true });
      await mountIn("preview", table);
      expect(toggle()).toBeNull();
      await act(async () => {
        useStore.setState({ livePreview: false, paneModes: { [pane.id]: { [table.path]: "edit" } } });
      });
      expect(toggle()).toBeNull();
    });
  });

  describe("note toolbar customization", () => {
    const button = (id: string) => host.querySelector<HTMLElement>('[data-toolbar-button="' + id + '"]');
    const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Customize note toolbar"]');
    const row = (label: string) => [...menu()!.querySelectorAll("button")].find((el) => el.textContent === label)!;
    const rightClick = async (el: Element) => {
      await act(async () => {
        el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
      });
    };
    const key = async (key: string) => {
      await act(async () => {
        menu()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      });
    };

    it("ignores long presses and customization commands when the phone hides the toolbar", async () => {
      await mountIn("edit");
      host.classList.add("zn-mobile", "zn-phone");
      await rightClick(host.querySelector("header.glass-header")!);
      expect(menu()).toBeNull();
      await act(async () => { window.dispatchEvent(new Event("zen:customize-note-toolbar")); });
      expect(menu()).toBeNull();
    });

    it("selects the clicked button and keeps the menu open for independent changes", async () => {
      useStore.setState({ livePreview: true, renderTablesInLivePreview: true, hiddenNoteToolbarButtons: [] });
      await mountIn("edit");
      await rightClick(button("tables")!);
      expect(row("Table rendering").getAttribute("role")).toBe("menuitemcheckbox");
      expect(row("Table rendering").hasAttribute("data-ctx-active")).toBe(true);
      await key(" ");
      expect(row("Table rendering").getAttribute("aria-checked")).toBe("false");
      expect(button("tables")).toBeNull();
      expect(useStore.getState().renderTablesInLivePreview).toBe(true);
      await act(async () => { row("Split").click(); });
      expect(button("split")).toBeNull();
      expect(button("edit")).not.toBeNull();
      expect(button("preview")).not.toBeNull();
      expect(useStore.getState().hiddenNoteToolbarButtons).toEqual(["split", "tables"]);
      await key("Escape");
      expect(menu()).toBeNull();
      await act(async () => { window.dispatchEvent(new Event("zen:customize-note-toolbar")); });
      await act(async () => { row("Table rendering").click(); });
      expect(button("tables")).not.toBeNull();
      expect(button("split")).toBeNull();
    });

    it("restores an empty toolbar from the header without triggering file actions", async () => {
      useStore.setState({ hiddenNoteToolbarButtons: [...NOTE_TOOLBAR_BUTTONS] });
      await mountIn("edit");
      expect(host.querySelector("[data-note-toolbar]")!.childElementCount).toBe(0);
      await rightClick(host.querySelector("header")!);
      expect(row("Move to trash").getAttribute("aria-checked")).toBe("false");
      await act(async () => { row("Restore defaults").click(); });
      expect(menu()).toBeNull();
      expect(button("edit")).not.toBeNull();
      expect(button("trash")).not.toBeNull();
      expect(useStore.getState().hiddenNoteToolbarButtons).toEqual([]);
    });

    it("ignores duplicate, unknown or malformed config entries", () => {
      expect(normalizeHiddenNoteToolbarButtons(["tables", "tables", "bogus", null])).toEqual(["tables"]);
      expect(normalizeHiddenNoteToolbarButtons("tables")).toEqual([]);
    });
  });

  // The header's last button sits at the pane's right edge. A tooltip centred
  // under it ran past the window and was cut off ("Move to tras"), so it is
  // anchored to the button's right edge instead, as the leftmost buttons are
  // anchored to their left edge.
  const tooltipOf = (label: string): HTMLElement => {
    const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button, label).not.toBeNull();
    const tip = [...button!.querySelectorAll<HTMLElement>("span")].find(
      (span) => span.textContent === label,
    );
    expect(tip, `${label} tooltip`).toBeDefined();
    return tip!;
  };

  it("anchors the last button's tooltip to its right edge", async () => {
    await mountIn("edit");
    const tip = tooltipOf("Move to trash");
    expect(tip.className).toContain("right-0");
    expect(tip.className).not.toContain("-translate-x-1/2");
    // The buttons before it keep their centred tooltips.
    expect(tooltipOf("Archive").className).toContain("-translate-x-1/2");
  });

  it("does the same for Delete permanently on a note in the Trash", async () => {
    const trashed = { ...note, folder: "trash" as const, path: "trash/Today.md" };
    useStore.setState({ noteContents: { [trashed.path]: trashed } });
    await mountIn("edit", trashed);
    const tip = tooltipOf("Delete permanently");
    expect(tip.className).toContain("right-0");
    expect(tip.className).not.toContain("-translate-x-1/2");
  });
});
