// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, createElement, isValidElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsModal } from "./SettingsModal";
import { requestSettingsTarget } from "../lib/settings-navigation";
import { isDialogOrMenuOpen } from "../lib/close-shortcut";
import { clearCloudSyncStatus, useCloudSyncStatusStore } from "../lib/cloud-auto-sync";
import {
  getSettingsSearchResults,
  type SettingsSearchCategory,
} from "../lib/settings-search";

// Spied, not replaced: the modal hands search every category it built, which
// is how the guards below read the real search items and sub-tabs.
vi.mock("../lib/settings-search", { spy: true });

const cloudMocks = vi.hoisted(() => ({
  getCloudAccountStatus: vi
    .fn()
    .mockResolvedValue({ state: "disconnected", account: null }),
  onCloudAccountChange: vi.fn(() => vi.fn()),
  getCloudServiceAccount: vi.fn(),
  listCloudVaults: vi.fn(),
  getCloudVaultLink: vi.fn(),
}));

const mocks = vi.hoisted(() => {
  const state = new Proxy(
    {
      autoCalendarPanel: true,
      calendarShowWeekNumbers: true,
      calendarWeekStart: "monday",
      customTemplates: [],
      // The template folder picker (#1024) lists the vault's folders.
      folders: [
        { folder: "inbox", subpath: "", siblingOrder: 0 },
        { folder: "inbox", subpath: "Templates", siblingOrder: 1 },
        { folder: "inbox", subpath: "Templates/Work", siblingOrder: 2 },
        { folder: "archive", subpath: "Old", siblingOrder: 0 },
        { folder: "trash", subpath: "Gone", siblingOrder: 0 },
      ],
      folderTemplates: [],
      setTemplateFolder: vi.fn(),
      toggleTasksIncludedFolder: vi.fn(),
      externalApplicationSchemes: [],
      setExternalApplicationSchemes: vi.fn(),
      darkSidebar: false,
      showWindowTitleBar: true,
      setShowWindowTitleBar: vi.fn(),
      showStatusBar: true,
      setShowStatusBar: vi.fn(),
      editorFontSize: 16,
      editorLineHeight: 1.6,
      editorScrollOff: 0,
      fzfBinaryPath: null,
      hiddenWorkflowPresets: [],
      hideBuiltinTemplates: false,
      interfaceFont: null,
      // The Tasks pane: "due date" finds its Kanban card order row first.
      kanbanCardSort: "manual",
      kanbanLanes: "none",
      setKanbanLanes: vi.fn(),
      hideEmptyTasks: true,
      kanbanFolderRoot: "",
      kanbanStatuses: [] as string[],
      keymapOverrides: {} as Record<string, string>,
      commandKeymaps: {} as Record<string, string>,
      setCommandKeymapBinding: vi.fn(),
      lineNumberMode: "off",
      mathRenderer: "katex" as "katex" | "typst",
      monoFont: null,
      previewMaxWidth: 760,
      quickNoteTitlePrefix: null as string | null,
      setQuickNoteTitlePrefix: vi.fn(),
      remoteWorkspaceInfo: null as null | { mode: string; baseUrl: string | null; authConfigured: boolean; capabilities: Record<string, unknown> | null; profileId: string | null; bootError: string | null },
      remoteWorkspaceProfiles: [],
      ripgrepBinaryPath: null,
      setSettingsOpen: vi.fn(),
      setVaultSettings: vi.fn(),
      showSidebarChevrons: true,
      systemFolderLabels: {},
      textReplacements: { "->": "→" },
      textReplacementsEnabled: true,
      setTextReplacements: vi.fn(),
      textFont: null,
      themeFamily: "apple",
      themeId: "apple-light",
      themeMode: "light",
      vault: { root: "/tmp/zennotes-test-vault", name: "Test Vault" },
      vaultSettings: {
        primaryNotesLocation: "inbox",
        dailyNotes: { enabled: true, directory: "Daily Not" },
        weeklyNotes: { enabled: false, directory: "Weekly Notes" },
        monthlyNotes: { enabled: false, directory: "Monthly Notes" },
        folderIcons: {},
      },
      vaultTextSearchBackend: "auto",
      vimInsertEscape: "",
      vimMode: false,
      vimWrappedLineMotions: "logical",
      setVimWrappedLineMotions: vi.fn(),
      setKeymapBinding: vi.fn(),
      whichKeyHintMode: "timed",
      whichKeyHintTimeoutMs: 1200,
      whichKeyHints: true,
      workspaceMode: "local" as "local" | "remote",
    },
    {
      get(target, property: string) {
        if (property in target) return target[property as keyof typeof target];
        return vi.fn();
      },
    },
  );

  return {
    state,
    runtime: "desktop" as "desktop" | "web",
    platform: "linux" as string,
    capabilities: {} as Record<string, boolean>,
    setSettingsOpen: state.setSettingsOpen,
    setVaultSettings: state.setVaultSettings,
  };
});

const defaultVaultSettings = mocks.state.vaultSettings;

vi.mock("../store", () => ({
  useStore: (selector: (state: typeof mocks.state) => unknown) =>
    selector(mocks.state),
}));

vi.mock("../lib/system-fonts", () => ({
  hasSystemFontAccess: () => false,
  listSystemFonts: vi.fn().mockResolvedValue([]),
}));

vi.mock("../lib/app-update-state", () => ({
  useAppUpdateState: () => ({ phase: "idle", message: "Manual check" }),
}));

vi.mock("@zennotes/bridge-contract/bridge", () => ({
  getZenBridge: () => ({
    platformSync: () => mocks.platform,
    getAppInfo: () => ({
      runtime: mocks.runtime,
      version: "2.4.0",
      description: "ZenNotes",
      homepage: "https://github.com/ZenNotes/zennotes/releases/latest",
    }),
    getCapabilities: () => ({
      supportsCustomTemplates: true,
      supportsRemoteWorkspace: false,
      supportsCloudSync: true,
      ...mocks.capabilities,
    }),
    ...cloudMocks,
  }),
}));

function changeInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function blurInput(input: HTMLInputElement): void {
  input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
}

/** Folder fields that only render in folder mode, right under the location
 *  row a search hit already opens (tasks-location for tasks-folder). */
const REACHED_THROUGH_LOCATION_ROW = new Set([
  "drawings-folder",
  "databases-folder",
  "tasks-folder",
  "shares-folder",
]);

type BuiltSettingsCategory = SettingsSearchCategory & {
  content?: ReactNode;
  subTabs?: { id: string; searchIds?: string[]; content: ReactNode }[];
};

/** The search targets a pane's JSX registers: a row's `settingId`, or a
 *  `data-settings-search-id` spread onto a plain element. */
function searchTargetsIn(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(searchTargetsIn);
  if (!isValidElement(node)) return [];
  const props = node.props as {
    settingId?: unknown;
    "data-settings-search-id"?: unknown;
    children?: ReactNode;
  };
  const own = [props.settingId, props["data-settings-search-id"]].filter(
    (id): id is string => typeof id === "string",
  );
  return [...own, ...searchTargetsIn(props.children)];
}

/** Every id a search hit can name: each item's own id and the row it jumps to. */
function searchItemTargets(categories: SettingsSearchCategory[]): Set<string> {
  return new Set(
    categories.flatMap((category) =>
      (category.searchItems ?? []).flatMap((item) => [
        item.id,
        item.targetId ?? item.id,
      ]),
    ),
  );
}

describe("SettingsModal date note directories", () => {
  let root: Root;
  let host: HTMLDivElement;
  let originalScrollIntoView: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runtime = "desktop";
    mocks.platform = "linux";
    originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
    mocks.state.vimMode = false;
    mocks.state.vimWrappedLineMotions = "logical";
    mocks.state.keymapOverrides = {};
    mocks.state.workspaceMode = "local";
    mocks.state.remoteWorkspaceInfo = null;
    mocks.state.mathRenderer = "katex";
    mocks.state.vaultSettings = defaultVaultSettings;
    mocks.capabilities = {};
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(window, "zen", {
      configurable: true,
      value: {
        getVaultTextSearchCapabilities: vi
          .fn()
          .mockResolvedValue({ ripgrep: false, fzf: false }),
        checkForAppUpdates: vi
          .fn()
          .mockResolvedValue({ phase: "idle", message: "Manual check" }),
        getQuickCaptureHotkey: vi.fn().mockResolvedValue(""),
      },
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    if (originalScrollIntoView) {
      Object.defineProperty(Element.prototype, "scrollIntoView", originalScrollIntoView);
    } else {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("marks the dialog with the page another surface asked for, so phones open on it", async () => {
    requestSettingsTarget("cloud");
    await act(async () => root.render(createElement(SettingsModal)));
    expect(host.querySelector('[role="dialog"]')?.getAttribute("data-settings-target")).toBe("cloud");

    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(SettingsModal)));
    expect(host.querySelector('[role="dialog"]')?.hasAttribute("data-settings-target")).toBe(false);
  });

  it("is the window the close shortcut closes, not a dialog in front of it (#893)", async () => {
    await act(async () => root.render(createElement(SettingsModal)));
    const panel = host.querySelector('[aria-modal="true"]');
    expect(panel?.hasAttribute("data-settings-dialog")).toBe(true);
    expect(isDialogOrMenuOpen()).toBe(false);
  });

  it("opens application link settings and saves normalized prefixes", async () => {
    requestSettingsTarget("external-links");
    await act(async () => root.render(createElement(SettingsModal)));
    const input = host.querySelector<HTMLInputElement>('input[placeholder="zotero, obsidian, vscode"]');
    expect(input).toBeTruthy();
    await act(async () => changeInput(input!, "Zotero://, obsidian:, zotero"));
    await act(async () => blurInput(input!));
    expect(mocks.state.setExternalApplicationSchemes).toHaveBeenCalledWith(["zotero", "obsidian"]);
  });

  it("finds the title bar setting by Hyprland and toggles it", async () => {
    await act(async () => root.render(createElement(SettingsModal)));
    const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]');
    await act(async () => changeInput(search!, "hyprland"));
    const toggle = host.querySelector<HTMLButtonElement>('[data-settings-search-id="window-title-bar"] [role="switch"]');
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
    await act(async () => toggle!.click());
    expect(mocks.state.setShowWindowTitleBar).toHaveBeenCalledWith(false);
  });

  it("finds the status bar by the Cloud row it carries and turns it off", async () => {
    await act(async () => root.render(createElement(SettingsModal)));
    const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]');
    await act(async () => changeInput(search!, "cloud connected"));
    const toggle = host.querySelector<HTMLButtonElement>('[data-settings-search-id="status-bar"] [role="switch"]');
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
    await act(async () => toggle!.click());
    expect(mocks.state.setShowStatusBar).toHaveBeenCalledWith(false);
  });

  it("gives Vim and each feature a page of its own, named in the navigation", async () => {
    await act(async () => root.render(createElement(SettingsModal)));
    const open = async (title: string): Promise<void> => {
      const row = [...host.querySelectorAll<HTMLButtonElement>("aside button")].find(
        (button) => button.textContent?.trim() === title,
      );
      expect(row, title).toBeTruthy();
      await act(async () => row!.click());
    };
    for (const [title, settingId] of [
      ["Vim", "vim-mode"],
      ["One line a day", "one-line-enabled"],
      ["Quick Notes", "quick-capture-hotkey"],
      ["Atlas", "atlas-enabled"],
      ["Workflows", "workflows-enabled"],
    ]) {
      await open(title);
      expect(host.querySelector(`[data-settings-search-id="${settingId}"]`), title).toBeTruthy();
      expect(host.querySelector('[role="tab"]'), title).toBeNull();
    }
  });

  it("names the sub-tab a search result opens, so a phone can hide the ones it hides", async () => {
    await act(async () => root.render(createElement(SettingsModal)));
    const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
    await act(async () => changeInput(search, "vault name"));
    const results = [...host.querySelectorAll<HTMLButtonElement>("aside nav button[data-settings-result-category]")];
    const vaultName = results.find((button) => button.textContent?.includes("Vault name"));
    expect(vaultName?.dataset.settingsResultCategory).toBe("vault");
    expect(vaultName?.dataset.settingsResultTab).toBe("location");
    // The sub-tab's own button carries the same id.
    await act(async () => vaultName!.click());
    expect(host.querySelector('[role="tab"][data-settings-tab="location"]')).toBeTruthy();
    // A setting in a category without sub-tabs names none.
    await act(async () => changeInput(search, "hyprland"));
    const titleBar = host.querySelector<HTMLButtonElement>("aside nav button[data-settings-result-category]");
    expect(titleBar).toBeTruthy();
    expect(titleBar!.hasAttribute("data-settings-result-tab")).toBe(false);
  });

  it("finds the new-file location rows by the words people search for", async () => {
    await act(async () => root.render(createElement(SettingsModal)));
    const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
    const cases = [
      ["tasks folder", "Default tasks location", "tasks-location"],
      ["task folder", "Default tasks location", "tasks-location"],
      ["new task", "Default tasks location", "tasks-location"],
      ["task folders", "Task folders", "tasks-task-folders"],
      ["drawings folder", "Default drawings location", "drawings-location"],
      ["database location", "Default databases location", "databases-location"],
    ] as const;
    for (const [query, title, settingId] of cases) {
      await act(async () => changeInput(search, query));
      const result = [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].find(
        (button) => button.textContent?.includes(title),
      );
      expect(result, query).toBeTruthy();
      await act(async () => result!.click());
      expect(host.querySelector(`[data-settings-search-id="${settingId}"]`), query).toBeTruthy();
    }
  });

  it("offers the shares location on macOS and saves a specific folder", async () => {
    mocks.platform = "darwin";
    await act(async () => root.render(createElement(SettingsModal)));
    const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
    await act(async () => changeInput(search, "safari"));
    const result = [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].find(
      (button) => button.textContent?.includes("Default shares location"),
    );
    expect(result).toBeTruthy();
    await act(async () => result!.click());
    const row = host.querySelector('[data-settings-search-id="shares-location"]');
    const folder = [...(row?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
      (button) => button.textContent === "Specific folder",
    );
    expect(folder).toBeTruthy();
    await act(async () => folder!.click());
    expect(mocks.setVaultSettings).toHaveBeenCalledWith(
      expect.objectContaining({ sharesLocation: { mode: "folder" } }),
    );
  });

  it("offers the shares location on a server vault only when the server keeps it", async () => {
    mocks.platform = "darwin";
    mocks.state.workspaceMode = "remote";
    const serverWith = (capabilities: Record<string, unknown>) => ({
      mode: "remote",
      baseUrl: "http://localhost:7878",
      authConfigured: true,
      capabilities,
      profileId: null,
      bootError: null,
    });
    const sharesRowFound = async () => {
      await act(async () => root.render(createElement(SettingsModal)));
      const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
      await act(async () => changeInput(search, "safari"));
      return [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].some(
        (button) => button.textContent?.includes("Default shares location"),
      );
    };
    mocks.state.remoteWorkspaceInfo = serverWith({ supportsCustomTemplates: true });
    expect(await sharesRowFound()).toBe(false);
    mocks.state.remoteWorkspaceInfo = serverWith({ supportsSharesLocation: true });
    expect(await sharesRowFound()).toBe(true);
  });

  it("shows the reminder settings only where the host fires reminders", async () => {
    const openTasksPage = async () => {
      await act(async () => root.render(createElement(SettingsModal)));
      const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
      await act(async () => changeInput(search, "reminder"));
      const found = [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].some(
        (button) => button.textContent?.includes("Task reminders"),
      );
      await act(async () => changeInput(search, "hide empty tasks"));
      const emptyTasks = [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].find(
        (button) => button.textContent?.includes("Hide empty tasks"),
      );
      await act(async () => emptyTasks!.click());
      return {
        found,
        rows: host.querySelectorAll(
          '[data-settings-search-id="task-reminders"], [data-settings-search-id="task-reminder-time"]',
        ).length,
      };
    };
    // A phone or the web app: no schedule to hand reminders to.
    expect(await openTasksPage()).toEqual({ found: false, rows: 0 });
    act(() => root.unmount());
    root = createRoot(host);
    Object.assign(window.zen, { setTaskReminders: vi.fn() });
    expect(await openTasksPage()).toEqual({ found: true, rows: 2 });
  });

  it("puts a name back with Escape and saves it on leaving the field", async () => {
    const renameOneLine = vi.fn().mockResolvedValue(null);
    Object.assign(mocks.state, { oneLineEnabled: true, renameOneLine });
    await act(async () => root.render(createElement(SettingsModal)));
    const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
    await act(async () => changeInput(search, "one line a day name"));
    const result = [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].find(
      (button) => button.textContent?.includes("One line a day name"),
    );
    await act(async () => result!.click());
    const field = host.querySelector<HTMLInputElement>('[data-settings-search-id="one-line-name"] input')!;
    const write = async (text: string): Promise<void> => {
      await act(async () => field.focus());
      await act(async () => changeInput(field, text));
    };
    await write("Trash");
    // Only the field's part: past it, Escape closes Settings.
    document.body.addEventListener("keydown", (e) => e.stopPropagation(), { once: true });
    await act(async () =>
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(document.activeElement).not.toBe(field);
    expect(renameOneLine).not.toHaveBeenCalled();
    expect(field.value).toBe("One line a day");
    await write("Moments");
    await act(async () => field.blur());
    expect(renameOneLine).toHaveBeenCalledExactlyOnceWith("Moments");
  });

  it("finds the template folder and picks it from the vault's folders (#1024)", async () => {
    await act(async () => root.render(createElement(SettingsModal)));
    const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
    await act(async () => changeInput(search, "template folder"));
    const result = [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].find(
      (button) => button.textContent?.includes("Template folder"),
    );
    expect(result).toBeTruthy();
    await act(async () => result!.click());
    const row = host.querySelector('[data-settings-search-id="templates-folder"]');
    expect(row?.textContent).toContain("stay out of Tasks");
    const picker = row!.querySelector<HTMLInputElement>("[data-template-folder-picker]")!;
    expect(picker.value).toBe("");
    expect(picker.placeholder).toBe("None");
    await act(async () => picker.focus());
    // Folders inside an area, by their path on disk: never an area itself,
    // never the Trash. The folder picker (#1033) lists them on focus.
    const options = [...document.querySelectorAll<HTMLButtonElement>("[data-folder-picker-option]")];
    expect(options.map((o) => o.dataset.folderPickerOption)).toEqual([
      "inbox/Templates",
      "inbox/Templates/Work",
      "archive/Old",
    ]);
    await act(async () => options[0].click());
    expect(mocks.state.setTemplateFolder).toHaveBeenCalledWith("inbox/Templates");
  });

  it("picks a Task folder from the vault's folders, by keys alone (#1033)", async () => {
    await act(async () => root.render(createElement(SettingsModal)));
    const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
    await act(async () => changeInput(search, "task folders"));
    const result = [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].find(
      (button) => button.textContent?.includes("Task folders"),
    );
    await act(async () => result!.click());
    const field = host.querySelector<HTMLInputElement>('[data-tasks-folder-picker="includedFolders"]')!;
    expect(field).toBeTruthy();
    const options = (): string[] =>
      [...document.querySelectorAll<HTMLElement>("[data-folder-picker-option]")].map(
        (o) => o.dataset.folderPickerOption ?? "",
      );
    const highlighted = (): string | null =>
      document.querySelector<HTMLElement>('[data-folder-picker-option][aria-selected="true"]')
        ?.dataset.folderPickerOption ?? null;
    const press = async (key: string, init: KeyboardEventInit = {}): Promise<void> => {
      await act(async () => {
        field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
      });
    };

    // Focus lists every folder by its vault path, the areas too; never the Trash.
    await act(async () => field.focus());
    expect(options()).toEqual([
      "inbox",
      "inbox/Templates",
      "inbox/Templates/Work",
      "quick",
      "archive",
      "archive/Old",
    ]);
    expect(highlighted()).toBeNull();

    // Typing narrows and highlights the first match; Ctrl+N moves on.
    await act(async () => changeInput(field, "temp"));
    expect(options()).toEqual(["inbox/Templates", "inbox/Templates/Work"]);
    expect(highlighted()).toBe("inbox/Templates");
    await press("n", { ctrlKey: true });
    expect(highlighted()).toBe("inbox/Templates/Work");

    // Escape closes the list and leaves Settings open.
    await press("Escape");
    expect(options()).toEqual([]);
    expect(mocks.setSettingsOpen).not.toHaveBeenCalled();

    // ArrowDown opens it again; Enter adds the highlighted folder.
    await press("ArrowDown");
    expect(highlighted()).toBe("inbox/Templates");
    await press("Enter");
    expect(mocks.state.toggleTasksIncludedFolder).toHaveBeenCalledWith("inbox/Templates");
    expect(field.value).toBe("");
  });

  it("offers the primary area's folders for a specific drawings folder and saves a pick", async () => {
    const original = mocks.state.vaultSettings;
    try {
      mocks.state.vaultSettings = {
        ...original,
        drawingsLocation: { mode: "folder", folder: "Drawings" },
      } as typeof original;
      await act(async () => root.render(createElement(SettingsModal)));
      const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
      await act(async () => changeInput(search, "drawings folder"));
      const result = [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].find(
        (button) => button.textContent?.includes("Default drawings location"),
      );
      await act(async () => result!.click());
      const row = host.querySelector('[data-settings-search-id="drawings-folder"]')!;
      expect(row.textContent).toContain("New drawings go to `inbox/Drawings/`.");
      const field = row.querySelector<HTMLInputElement>('input[role="combobox"]')!;
      expect(field.value).toBe("Drawings");
      await act(async () => field.focus());
      // Inbox subpaths, the form the setting stores: no area, no `inbox/`.
      const options = [...document.querySelectorAll<HTMLButtonElement>("[data-folder-picker-option]")];
      expect(options.map((o) => o.dataset.folderPickerOption)).toEqual([
        "Templates",
        "Templates/Work",
      ]);
      await act(async () => options[1].click());
      expect(mocks.setVaultSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          drawingsLocation: { mode: "folder", folder: "Templates/Work" },
        }),
      );
      expect(field.value).toBe("Templates/Work");
    } finally {
      mocks.state.vaultSettings = original;
    }
  });

  it("offers the template folder on a server vault only when the server keeps it", async () => {
    mocks.state.workspaceMode = "remote";
    const serverWith = (capabilities: Record<string, unknown>) => ({
      mode: "remote",
      baseUrl: "http://localhost:7878",
      authConfigured: true,
      capabilities,
      profileId: null,
      bootError: null,
    });
    const rowFound = async () => {
      await act(async () => root.render(createElement(SettingsModal)));
      const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
      await act(async () => changeInput(search, "template folder"));
      return [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].some(
        (button) => button.textContent?.includes("Template folder"),
      );
    };
    mocks.state.remoteWorkspaceInfo = serverWith({ supportsCustomTemplates: true });
    expect(await rowFound()).toBe(false);
    mocks.state.remoteWorkspaceInfo = serverWith({ supportsTemplateFolder: true });
    expect(await rowFound()).toBe(true);
  });

  it("names the Unsplash key in the Covers section only where the key row exists", async () => {
    const coversDescription = async (): Promise<string> => {
      await act(async () => root.render(createElement(SettingsModal)));
      const typography = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
        (button) => button.textContent?.trim() === "Typography",
      );
      expect(typography).toBeTruthy();
      await act(async () => typography!.click());
      return host.textContent ?? "";
    };
    // The phones' bridge has no Unsplash methods.
    let text = await coversDescription();
    expect(text).toContain("How a note's cover shows.");
    expect(text).not.toContain("Unsplash key the cover picker searches with");

    await act(async () => root.render(createElement("div")));
    Object.assign(window.zen, {
      getUnsplashKeyStatus: vi.fn().mockResolvedValue({ set: false, store: "system", canStore: true }),
    });
    text = await coversDescription();
    expect(text).toContain("and the Unsplash key the cover picker searches with.");
  });

  it("leaves the shares location out where there is no Share menu extension", async () => {
    await act(async () => root.render(createElement(SettingsModal)));
    const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
    await act(async () => changeInput(search, "safari"));
    const result = [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].find(
      (button) => button.textContent?.includes("Default shares location"),
    );
    expect(result).toBeFalsy();
  });

  it("says where a specific tasks folder really lands for the vault's layout", async () => {
    const original = mocks.state.vaultSettings;
    const withTasksFolder = (primaryNotesLocation: "inbox" | "root") =>
      ({
        ...original,
        primaryNotesLocation,
        tasksLocation: { mode: "folder", folder: "Tasks" },
      }) as typeof original;
    const folderRowText = () =>
      host.querySelector('[data-settings-search-id="tasks-folder"]')?.textContent ?? "";
    try {
      mocks.state.vaultSettings = withTasksFolder("inbox");
      await act(async () => root.render(createElement(SettingsModal)));
      const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
      await act(async () => changeInput(search, "tasks folder"));
      expect(folderRowText()).toContain("New task files go to `inbox/Tasks/`.");
      expect(folderRowText()).not.toContain("Vault-relative");

      mocks.state.vaultSettings = withTasksFolder("root");
      await act(async () => root.render(createElement(SettingsModal)));
      expect(folderRowText()).toContain("New task files go to `Tasks/`.");
    } finally {
      mocks.state.vaultSettings = original;
    }
  });

  /** Renders once with every gate a row can sit behind switched on (Vim mode,
   *  Typst, Harper, undofile, remote workspaces, periodic notes, the folder
   *  modes) and returns the categories the modal handed to search. */
  async function renderEveryRow(): Promise<BuiltSettingsCategory[]> {
    mocks.state.vimMode = true;
    mocks.state.mathRenderer = "typst";
    mocks.state.vaultSettings = {
      ...defaultVaultSettings,
      dailyNotes: { ...defaultVaultSettings.dailyNotes, enabled: true },
      weeklyNotes: { ...defaultVaultSettings.weeklyNotes, enabled: true },
      monthlyNotes: { ...defaultVaultSettings.monthlyNotes, enabled: true },
      drawingsLocation: { mode: "folder", folder: "Drawings" },
      databasesLocation: { mode: "folder", folder: "Databases" },
      tasksLocation: { mode: "folder", folder: "Tasks" },
    } as typeof defaultVaultSettings;
    mocks.capabilities = {
      supportsRemoteWorkspace: true,
      supportsUndoFile: true,
      supportsCustomCodeLanguages: true,
    };
    Object.assign(window.zen, {
      getCapabilities: () => ({ supportsHarper: true }),
      setTaskReminders: vi.fn(),
    });
    await act(async () => root.render(createElement(SettingsModal)));
    return vi.mocked(getSettingsSearchResults).mock
      .lastCall![0] as BuiltSettingsCategory[];
  }

  /** Types a query, opens the result with this title, and returns the row the
   *  jump highlighted once the two frames it waits for have run. */
  async function openSearchHit(
    query: string,
    title: string,
  ): Promise<string | undefined> {
    const search = host.querySelector<HTMLInputElement>('input[placeholder="Search settings…"]')!;
    await act(async () => changeInput(search, query));
    const result = [...host.querySelectorAll<HTMLButtonElement>("aside nav button")].find(
      (button) => button.textContent?.includes(title),
    );
    expect(result, `${query} → ${title}`).toBeTruthy();
    await act(async () => result!.click());
    await act(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    return host.querySelector<HTMLElement>('[data-settings-search-highlight="true"]')
      ?.dataset.settingsSearchId;
  }

  it("gives every settings row a search item, so Settings search can find it", async () => {
    const findable = searchItemTargets(await renderEveryRow());
    // Not `new URL(…, import.meta.url)`: in a jsdom test Vite rewrites that
    // into a dev-server asset URL, which readFileSync cannot open.
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "SettingsModal.tsx"),
      "utf8",
    );
    const rows = new Set(
      [
        ...source.matchAll(
          /(?:settingId=|settingsSearchTargetProps\(|data-settings-search-id=)"([^"]+)"/g,
        ),
      ].map((match) => match[1]),
    );
    // A scan that stopped matching the file would pass on nothing.
    expect(rows.size).toBeGreaterThan(100);
    const unfindable = [...rows].filter(
      (id) => !findable.has(id) && !REACHED_THROUGH_LOCATION_ROW.has(id),
    );
    expect(unfindable).toEqual([]);
  });

  it("lists every row in the searchIds of the sub-tab that renders it", async () => {
    // Walks the JSX each pane is built from rather than the source, so rows
    // named by an expression (`${key}-path`) count too.
    const problems: string[] = [];
    for (const category of await renderEveryRow()) {
      const findable = searchItemTargets([category]);
      const panes = category.subTabs ?? [
        { id: category.id, content: category.content },
      ];
      for (const pane of panes) {
        const rendered = searchTargetsIn(pane.content).filter(
          (id) => !REACHED_THROUGH_LOCATION_ROW.has(id),
        );
        for (const id of rendered) {
          if (!findable.has(id)) {
            problems.push(`${category.id}: no search item for ${id}`);
          }
          if (category.subTabs && !pane.searchIds?.includes(id)) {
            problems.push(`${category.id}/${pane.id}: searchIds is missing ${id}`);
          }
        }
        for (const id of pane.searchIds ?? []) {
          if (!rendered.includes(id)) {
            problems.push(`${category.id}/${pane.id}: searchIds lists ${id}, which it does not render`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("finds each row by the words people search for and lands on it", async () => {
    mocks.state.vimMode = true;
    await act(async () => root.render(createElement(SettingsModal)));
    const cases = [
      ["pdf theme", "Use theme for PDF export", "pdf-export-use-theme"],
      ["clipboard", "Sync clipboard with Vim registers", "vim-yank-to-clipboard"],
      ["korean", "Keep the input method out of normal mode", "vim-block-ime-in-normal-mode"],
      ["strikethrough", "Completed task style", "completed-task-style"],
      ["open in preview", "Default view mode", "default-view-mode"],
      ["event triggers", "Event triggers", "workflow-event-triggers"],
      ["due date", "Tasks are due on the note's date", "daily-notes-tasks-due-on-date"],
      ["due date", "Kanban card order", "kanban-card-sort"],
      ["card order", "Kanban card order", "kanban-card-sort"],
      ["empty task", "Hide empty tasks", "hide-empty-tasks"],
      ["placeholder", "Hide empty tasks", "hide-empty-tasks"],
      ["rollover", "Roll over unfinished tasks to today", "daily-notes-rollover"],
      ["tutorial", "Guided tutorial", "workflow-tutorial"],
      ["recipe gallery", "Built-in recipes", "workflow-hidden-recipes"],
      ["trash folder", "Trash path", "trash-path"],
      ["quick notes folder", "Quick Notes path", "quick-path"],
      ["math renderer", "Math renderer", "math-renderer"],
      ["gitlab", "Wikilink alias order", "wikilink-order"],
      ["quick note prefix", "Quick Note prefix", "quick-note-prefix"],
    ] as const;
    for (const [query, title, settingId] of cases) {
      expect(await openSearchHit(query, title), query).toBe(settingId);
    }
  });

  it("lands on the switch that reveals a row while that row is hidden", async () => {
    mocks.state.vimMode = false;
    mocks.state.vaultSettings = {
      ...defaultVaultSettings,
      dailyNotes: { ...defaultVaultSettings.dailyNotes, enabled: false },
    };
    await act(async () => root.render(createElement(SettingsModal)));
    const cases = [
      ["clipboard", "Sync clipboard with Vim registers", "vim-mode"],
      ["korean", "Keep the input method out of normal mode", "vim-mode"],
      ["due date", "Tasks are due on the note's date", "enable-daily-notes"],
      ["rollover", "Roll over unfinished tasks to today", "enable-daily-notes"],
    ] as const;
    for (const [query, title, settingId] of cases) {
      expect(await openSearchHit(query, title), query).toBe(settingId);
    }
  });

  it("offers the title bar switch in the web app, worded for a page", async () => {
    mocks.runtime = "web";
    await act(async () => root.render(createElement(SettingsModal)));
    const row = host.querySelector('[data-settings-search-id="window-title-bar"]');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain("Title bar");
    expect(row?.textContent).not.toContain("Window title bar");
    expect(row?.textContent).not.toContain("move the window");
  });

  it("rejects reserved prefixes with a visible explanation", async () => {
    requestSettingsTarget("external-links");
    await act(async () => root.render(createElement(SettingsModal)));
    const input = host.querySelector<HTMLInputElement>('input[placeholder="zotero, obsidian, vscode"]')!;
    await act(async () => changeInput(input, "javascript"));
    await act(async () => blurInput(input));
    expect(mocks.state.setExternalApplicationSchemes).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('not an available application prefix');
  });

  it("does not restore the default daily directory while the field is being cleared", async () => {
    await act(async () => {
      root.render(createElement(SettingsModal));
    });

    const search = [...host.querySelectorAll<HTMLInputElement>("input")].find(
      (input) => input.placeholder === "Search settings…",
    );
    expect(search).toBeTruthy();

    await act(async () => {
      changeInput(search!, "daily notes directory");
    });

    const dailyDirectory = [
      ...host.querySelectorAll<HTMLInputElement>("input"),
    ].find((input) => input.value === "Daily Not");
    expect(dailyDirectory).toBeTruthy();

    await act(async () => {
      changeInput(dailyDirectory!, "");
    });

    expect(mocks.setVaultSettings).not.toHaveBeenCalled();
  });

  it("saves the daily directory when the edit is committed", async () => {
    await act(async () => {
      root.render(createElement(SettingsModal));
    });

    const search = [...host.querySelectorAll<HTMLInputElement>("input")].find(
      (input) => input.placeholder === "Search settings…",
    );
    expect(search).toBeTruthy();

    await act(async () => {
      changeInput(search!, "daily notes directory");
    });

    const dailyDirectory = [
      ...host.querySelectorAll<HTMLInputElement>("input"),
    ].find((input) => input.value === "Daily Not");
    expect(dailyDirectory).toBeTruthy();

    await act(async () => {
      changeInput(dailyDirectory!, "inbox/Journal");
    });

    expect(mocks.setVaultSettings).not.toHaveBeenCalled();

    await act(async () => {
      blurInput(dailyDirectory!);
    });

    expect(mocks.setVaultSettings).toHaveBeenCalledWith({
      primaryNotesLocation: "inbox",
      dailyNotes: { enabled: true, directory: "inbox/Journal" },
      weeklyNotes: { enabled: false, directory: "Weekly Notes" },
      monthlyNotes: { enabled: false, directory: "Monthly Notes" },
      folderIcons: {},
    });
  });

  it("keeps a typed space in the Quick Note prefix and saves a cleared field as no prefix (#1008)", async () => {
    mocks.state.quickNoteTitlePrefix = "Quick Note";
    await act(async () => root.render(createElement(SettingsModal)));
    expect(await openSearchHit("quick note prefix", "Quick Note prefix")).toBe("quick-note-prefix");
    const input = host.querySelector<HTMLInputElement>(
      '[data-settings-search-id="quick-note-prefix"] input',
    )!;
    expect(input.value).toBe("Quick Note");
    // A blank field shows what blank means, not the old default in grey.
    expect(input.placeholder).toBe("No prefix");

    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    await act(async () => changeInput(input, "My "));
    expect(mocks.state.setQuickNoteTitlePrefix).toHaveBeenLastCalledWith("My");
    expect(input.value).toBe("My ");
    await act(async () => changeInput(input, "My Notes"));
    expect(mocks.state.setQuickNoteTitlePrefix).toHaveBeenLastCalledWith("My Notes");

    await act(async () => changeInput(input, ""));
    expect(mocks.state.setQuickNoteTitlePrefix).toHaveBeenLastCalledWith(null);
    expect(input.value).toBe("");

    // Leaving the field shows the stored value again (this mock store never
    // takes the writes, so it still holds "Quick Note").
    await act(async () => blurInput(input));
    expect(input.value).toBe("Quick Note");
    mocks.state.quickNoteTitlePrefix = null;
  });

  it("opens the text replacements tab and saves edited rules", async () => {
    await act(async () => {
      root.render(createElement(SettingsModal));
    });

    const editorButton = [
      ...host.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.trim() === "Editor");
    expect(editorButton).toBeTruthy();
    await act(async () => editorButton!.click());

    const replacementsTab = [
      ...host.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.trim() === "Text replacements");
    expect(replacementsTab).toBeTruthy();
    await act(async () => replacementsTab!.click());

    const trigger = host.querySelector<HTMLInputElement>(
      'input[aria-label="Text to replace"]',
    );
    const replacement = host.querySelector<HTMLInputElement>(
      'input[aria-label="Replacement text"]',
    );
    expect(trigger?.value).toBe("->");
    expect(replacement?.value).toBe("→");

    await act(async () => changeInput(trigger!, "(c)"));
    expect(mocks.state.setTextReplacements).toHaveBeenCalledWith({
      "(c)": "→",
    });
  });

  it("offers display-row and logical-line Vim motion behavior", async () => {
    mocks.state.vimMode = true;
    await act(async () => {
      root.render(createElement(SettingsModal));
    });

    const search = [...host.querySelectorAll<HTMLInputElement>("input")].find(
      (input) => input.placeholder === "Search settings…",
    );
    await act(async () => changeInput(search!, "wrapped line motions"));

    const displayRow = [
      ...host.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.trim() === "Display row");
    const logicalLine = [
      ...host.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.trim() === "Logical line");
    expect(displayRow).toBeTruthy();
    expect(logicalLine).toBeTruthy();

    await act(async () => displayRow!.click());
    expect(mocks.state.setVimWrappedLineMotions).toHaveBeenCalledWith(
      "display",
    );
  });

  it("opens directly to ZenNotes Cloud when requested by the app shell", async () => {
    requestSettingsTarget("cloud");
    await act(async () => {
      root.render(createElement(SettingsModal));
    });

    const cloudButton = [
      ...host.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.trim() === "Cloud");
    expect(cloudButton).toBeTruthy();
    expect(cloudButton?.className).toContain("bg-paper-200/85");

    expect(host.textContent).toContain("Keep your vault available everywhere");
    expect(host.textContent).toContain("Connect ZenNotes Cloud");
  });

  it("opens a Cloud request on This vault and hands what waits there the keyboard", async () => {
    const account = {
      base_url: "https://zennotes.org",
      user: { name: "Ada", email: "ada@example.com" },
      device: { id: "device-1", name: "Ada’s Mac", platform: "desktop" },
      connected_at: "2026-08-10T12:00:00.000Z",
    };
    cloudMocks.getCloudAccountStatus.mockResolvedValueOnce({ state: "connected", account });
    cloudMocks.getCloudServiceAccount.mockResolvedValueOnce({
      user: account.user,
      device: { ...account.device, app_version: "2.62.0" },
      features: {
        sync: { active: true, limits: null },
        backup: { active: false, limits: null },
        publish: { active: false, limits: null },
      },
    });
    cloudMocks.listCloudVaults.mockResolvedValueOnce([]);
    cloudMocks.getCloudVaultLink.mockResolvedValueOnce({
      base_url: account.base_url,
      vault_id: "vault-1",
      vault_name: "Cloud Notes",
      linked_at: "2026-08-10T12:00:00.000Z",
    });
    useCloudSyncStatusStore.setState({
      phase: "attention",
      vaultName: "Cloud Notes",
      lastSummary: {
        cursor: 7,
        pulled: 0,
        pushed: 0,
        conflicts: [],
        bootstrap_conflicts: [],
        local_conflicts: [
          {
            code: "LOCAL_EDIT_CONFLICT",
            path: "inbox/Plan.md",
            conflict_copy_path: "inbox/Plan (cloud conflict).md",
          },
        ],
      },
    });

    try {
      requestSettingsTarget("cloud");
      await act(async () => root.render(createElement(SettingsModal)));

      const vault = host.querySelector<HTMLElement>('[data-settings-search-id="cloud-vault"]');
      const waiting = vault?.querySelector<HTMLElement>("[data-cloud-attention]");
      expect(waiting?.textContent).toContain("inbox/Plan.md");
      // The page opens on the files Review was about, not on the account at
      // its top, and the keyboard is already there.
      expect(document.activeElement).toBe(waiting);
      expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(vault);
    } finally {
      clearCloudSyncStatus();
    }
  });
  async function openKeymapRow(title: string): Promise<HTMLElement> {
    await act(async () => {
      root.render(createElement(SettingsModal));
    });
    const keymapButton = [
      ...host.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.trim() === "Keymap");
    expect(keymapButton).toBeTruthy();
    await act(async () => keymapButton!.click());
    const filter = host.querySelector<HTMLInputElement>(
      'input[placeholder="Filter keymaps…"]',
    );
    expect(filter).toBeTruthy();
    await act(async () => changeInput(filter!, title));
    const label = [...host.querySelectorAll<HTMLSpanElement>("span")].find(
      (span) => span.textContent === title,
    );
    expect(label).toBeTruthy();
    const row = label!.closest<HTMLElement>(".justify-between");
    expect(row).toBeTruthy();
    return row!;
  }

  function rowButton(row: HTMLElement, text: string): HTMLButtonElement {
    const button = [...row.querySelectorAll<HTMLButtonElement>("button")].find(
      (candidate) => candidate.textContent?.trim() === text,
    );
    expect(button, `${text} button`).toBeTruthy();
    return button!;
  }

  it("unbinds a keymap from its row with an empty-string override", async () => {
    const row = await openKeymapRow("Zoom in");
    const unbind = rowButton(row, "Unbind");
    expect(unbind.disabled).toBe(false);
    await act(async () => unbind.click());
    expect(mocks.state.setKeymapBinding).toHaveBeenCalledWith(
      "global.zoomIn",
      "",
    );
  });

  it("shows an unbound keymap as Unbound and only offers Reset or Change", async () => {
    mocks.state.keymapOverrides = { "global.zoomIn": "" };
    const row = await openKeymapRow("Zoom in");
    expect(row.textContent).toContain("Unbound");
    expect(rowButton(row, "Unbind").disabled).toBe(true);
    expect(rowButton(row, "Reset").disabled).toBe(false);

    await act(async () => rowButton(row, "Change…").click());
    const recorder = document.body.textContent ?? "";
    expect(recorder).toContain("Current: Unbound");
  });
  function pressOnWindow(init: KeyboardEventInit & { key: string; code: string }): void {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  }

  describe("the Commands group (#971)", () => {
    beforeEach(() => {
      mocks.state.commandKeymaps = {};
      (window.zen as unknown as { platformSync: () => string }).platformSync = () =>
        mocks.platform;
    });

    it("lists a palette command with its category and id, unbound, and records a key for it", async () => {
      const row = await openKeymapRow("Move Note to Trash");
      expect(row.dataset.commandKeymapRow).toBe("note.trash");
      expect(row.textContent).toContain("Note");
      expect(row.textContent).toContain("note.trash");
      expect(row.textContent).toContain("Unbound");
      expect(rowButton(row, "Unbind").disabled).toBe(true);
      expect(rowButton(row, "Reset").disabled).toBe(true);

      await act(async () => rowButton(row, "Change…").click());
      expect(document.querySelector('[data-keymap-recorder="command"]')).toBeTruthy();
      await act(async () =>
        pressOnWindow({ key: "Backspace", code: "Backspace", ctrlKey: true }),
      );
      expect(
        document.querySelector("[data-keymap-recorder-binding]")?.textContent,
      ).toBe("Ctrl+Backspace");
      await act(async () => pressOnWindow({ key: "Enter", code: "Enter" }));
      expect(mocks.state.setCommandKeymapBinding).toHaveBeenCalledWith(
        "note.trash",
        "Mod+Backspace",
      );
    });

    it("finds a command by its id in the filter", async () => {
      const row = await openKeymapRow("Restore Note from Trash");
      expect(row.dataset.commandKeymapRow).toBe("note.restore");
      const filter = host.querySelector<HTMLInputElement>(
        'input[placeholder="Filter keymaps…"]',
      )!;
      await act(async () => changeInput(filter, "note.delete-permanently"));
      expect(
        [...host.querySelectorAll("[data-command-keymap-row]")].map(
          (el) => (el as HTMLElement).dataset.commandKeymapRow,
        ),
      ).toEqual(["note.delete-permanently"]);
    });

    it("unbinds and resets a command from its row", async () => {
      mocks.state.commandKeymaps = { "note.trash": "Mod+Backspace" };
      const row = await openKeymapRow("Move Note to Trash");
      expect(row.textContent).toContain("Ctrl+Backspace");
      await act(async () => rowButton(row, "Unbind").click());
      expect(mocks.state.setCommandKeymapBinding).toHaveBeenCalledWith("note.trash", "");
      await act(async () => rowButton(row, "Reset").click());
      expect(mocks.state.setCommandKeymapBinding).toHaveBeenCalledWith("note.trash", null);
    });

    it("marks clashes both ways: another command, a default it wins over, and the action that lost its key", async () => {
      mocks.state.commandKeymaps = {
        "note.trash": "Mod+L",
        "note.archive": "Mod+L",
      };
      const trash = await openKeymapRow("Move Note to Trash");
      expect(trash.textContent).toContain("Conflicts with Move Note to Archive");
      expect(trash.textContent).toContain("Wins over Toggle checkbox");
      const filter = host.querySelector<HTMLInputElement>(
        'input[placeholder="Filter keymaps…"]',
      )!;
      await act(async () => changeInput(filter, "Toggle checkbox"));
      const action = host.querySelector<HTMLElement>(
        '[data-keymap-row="editor.toggleCheckbox"]',
      )!;
      expect(action.textContent).toContain("Taken by command Move Note to Trash");
    });

    it("marks a leader sequence inert while Vim mode is off", async () => {
      mocks.state.vimMode = false;
      mocks.state.commandKeymaps = { "note.archive": "Leader x a" };
      const row = await openKeymapRow("Move Note to Archive");
      expect(row.textContent).toContain("Space x a");
      expect(row.querySelector("[data-command-keymap-inert]")).toBeTruthy();
    });

    it("lets Settings search find a command row by its title", async () => {
      await act(async () => root.render(createElement(SettingsModal)));
      expect(await openSearchHit("move note to trash", "Move Note to Trash")).toBe(
        "command-keymap:note.trash",
      );
    });
  });

  async function openTemplatesSection(): Promise<void> {
    await act(async () => {
      root.render(createElement(SettingsModal));
    });
    const templatesButton = [
      ...host.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.trim() === "Templates");
    expect(templatesButton).toBeTruthy();
    await act(async () => templatesButton!.click());
  }

  function newTemplateButton(): HTMLButtonElement | undefined {
    return [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.trim() === "New template",
    );
  }

  it("offers custom templates on a remote vault whose server advertises them (#723)", async () => {
    mocks.state.workspaceMode = "remote";
    mocks.state.remoteWorkspaceInfo = {
      mode: "remote",
      baseUrl: "http://localhost:7878",
      authConfigured: true,
      capabilities: { supportsCustomTemplates: true },
      profileId: null,
      bootError: null,
    };
    await openTemplatesSection();
    expect(newTemplateButton()).toBeTruthy();
    expect(host.textContent).not.toContain("need ZenNotes server 2.46");
  });

  it("keeps templates read-only on a remote vault behind an older server", async () => {
    mocks.state.workspaceMode = "remote";
    mocks.state.remoteWorkspaceInfo = {
      mode: "remote",
      baseUrl: "http://localhost:7878",
      authConfigured: true,
      capabilities: { supportsWorkflows: true },
      profileId: null,
      bootError: null,
    };
    await openTemplatesSection();
    expect(newTemplateButton()).toBeUndefined();
    expect(host.textContent).toContain("need ZenNotes server 2.46 or later");
    expect(host.textContent).toContain("reconnect this workspace");
  });
});
