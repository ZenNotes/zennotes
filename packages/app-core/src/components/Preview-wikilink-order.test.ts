// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("markdown settings follow the vault without App", () => {
  afterEach(() => useStore.setState({ vaultSettings: defaults }));

  it("takes the order from the store as soon as the vault settings change", () => {
    useStore.setState({ vaultSettings: gitlabOrder });
    expect(markdownWikilinkOrder()).toBe("alias-target");
    useStore.setState({ vaultSettings: defaults });
    expect(markdownWikilinkOrder()).toBe("target-alias");
  });
});
