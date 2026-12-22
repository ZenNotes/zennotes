// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NoteMeta } from "@shared/ipc";
import { useStore } from "../store";
import { markdownWikilinkOrder } from "../lib/markdown-settings";
import { Preview } from "./Preview";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The order is the vault's (#1189): it can change under a reading view that is
// already on screen (a vault.json edit, a sync, the Settings row), and in a
// window that never mounts App, such as the floating note window.
const defaults = useStore.getState().vaultSettings;
const gitlabOrder = { ...defaults, links: { wikilinkOrder: "alias-target" as const } };

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function linkTarget(host: HTMLElement, expected: string): Promise<string | undefined> {
  let last: string | undefined;
  for (let i = 0; i < 50; i++) {
    last = host.querySelector<HTMLAnchorElement>("a.wikilink")?.dataset.wikilink;
    if (last === expected) return last;
    await settle();
  }
  return last;
}

describe("the reading view follows the vault's wikilink order", () => {
  let host: HTMLElement;
  let unmount: () => void;

  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
    Object.defineProperty(window, "zen", {
      configurable: true,
      value: { getAppInfo: () => ({ runtime: "web" }) },
    });
    useStore.setState({ vaultSettings: defaults });
    host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        createElement(Preview, {
          markdown: "See [[Magnesium|zk/magnesium]] today.",
          notePath: "inbox/Health.md",
        }),
      ),
    );
    unmount = () => {
      act(() => root.unmount());
      host.remove();
    };
  });

  afterEach(() => {
    unmount();
    useStore.setState({ vaultSettings: defaults });
    delete (window as unknown as { zen?: unknown }).zen;
  });

  it("re-renders an open note when the order changes, and back", async () => {
    expect(await linkTarget(host, "Magnesium")).toBe("Magnesium");
    act(() => useStore.setState({ vaultSettings: gitlabOrder }));
    expect(await linkTarget(host, "zk/magnesium")).toBe("zk/magnesium");
    act(() => useStore.setState({ vaultSettings: defaults }));
    expect(await linkTarget(host, "Magnesium")).toBe("Magnesium");
  });
});

describe("an embedded note's title link", () => {
  const embedded = {
    path: "zk/x.md",
    title: "Magnesium",
    folder: "inbox",
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    size: 0,
    tags: [],
    wikilinks: [],
    assetEmbeds: [],
    hasAttachments: false,
    excerpt: "",
  } as NoteMeta;
  let host: HTMLElement;
  let unmount: () => void;

  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
    Object.defineProperty(window, "zen", {
      configurable: true,
      value: {
        getAppInfo: () => ({ runtime: "web" }),
        readNote: async () => ({ ...embedded, body: "Embedded body." }),
      },
    });
    useStore.setState({ vaultSettings: defaults, notes: [embedded] });
    host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() =>
      root.render(createElement(Preview, { markdown: "![[zk/x]]", notePath: "inbox/Health.md" })),
    );
    unmount = () => {
      act(() => root.unmount());
      host.remove();
    };
  });

  afterEach(() => {
    unmount();
    useStore.setState({ vaultSettings: defaults, notes: [] });
    delete (window as unknown as { zen?: unknown }).zen;
  });

  async function titleLink(expected: string): Promise<{ target?: string; text?: string }> {
    let last: { target?: string; text?: string } = {};
    for (let i = 0; i < 60; i++) {
      const anchor = host.querySelector<HTMLAnchorElement>(".note-embed-title a.wikilink");
      last = { target: anchor?.dataset.wikilink, text: anchor?.textContent ?? undefined };
      if (last.target === expected && last.text === "Magnesium") return last;
      await settle();
    }
    return last;
  }

  it("links to the embedded note in both orders, after a change too", async () => {
    expect(await titleLink("zk/x")).toEqual({ target: "zk/x", text: "Magnesium" });
    act(() => useStore.setState({ vaultSettings: gitlabOrder }));
    // The re-expansion waits 120 ms; read the link back once it has landed.
    for (let i = 0; i < 10; i++) await settle();
    expect(await titleLink("zk/x")).toEqual({ target: "zk/x", text: "Magnesium" });
  });
});

describe("markdown settings follow the vault without App", () => {
  afterEach(() => useStore.setState({ vaultSettings: defaults }));

  it("takes the order from the store as soon as the vault settings change", () => {
    useStore.setState({ vaultSettings: gitlabOrder });
    expect(markdownWikilinkOrder()).toBe("alias-target");
    useStore.setState({ vaultSettings: defaults });
    expect(markdownWikilinkOrder()).toBe("target-alias");
  });
});
