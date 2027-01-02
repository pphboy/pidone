import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { createWorkbenchTheme, THEME_MEDIA_QUERY, THEME_STORAGE_KEY, type ThemePreference } from "../src/web/theme";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const [, bootstrap] = html.match(/<script>([\s\S]*?)<\/script>/)!;

function page({ dark = false, saved = null, unavailable, pathname = "/" }: {
  dark?: boolean; saved?: string | null; unavailable?: "getter" | "read" | "write"; pathname?: string;
} = {}) {
  const entries = new Map<string, string>([["pidone.language", "en"]]);
  if (saved !== null) entries.set(THEME_STORAGE_KEY, saved);
  const storage = {
    getItem: vi.fn((key: string) => {
      if (unavailable === "read") throw new Error("Read unavailable");
      return entries.get(key) ?? null;
    }),
    setItem: vi.fn((key: string, value: string) => {
      if (unavailable === "write") throw new Error("Write unavailable");
      entries.set(key, value);
    }),
  };
  const listeners = new Set<() => void>();
  const media = {
    matches: dark,
    addEventListener: vi.fn((_: string, listener: () => void) => listeners.add(listener)),
    removeEventListener: vi.fn((_: string, listener: () => void) => listeners.delete(listener)),
  };
  const dataset: Record<string, string> = {};
  const append = vi.fn();
  const location = { pathname, origin: "http://127.0.0.1:4410" };
  const browser = {
    document: { documentElement: { dataset }, head: { append }, createElement: vi.fn(() => ({})) },
    get localStorage() {
      if (unavailable === "getter") throw new Error("Storage unavailable");
      return storage;
    },
    location,
    matchMedia: vi.fn((query: string) => { expect(query).toBe(THEME_MEDIA_QUERY); return media; }),
    requestAnimationFrame: vi.fn(() => 1), cancelAnimationFrame: vi.fn(),
  };
  runInNewContext(bootstrap!, browser);
  return {
    storage, entries, dataset, append, media, location,
    setSystem(next: boolean) { media.matches = next; for (const listener of listeners) listener(); },
    theme: () => createWorkbenchTheme(browser as unknown as Window),
  };
}

describe("workbench document theme", () => {
  it.each([
    [false, null, "auto", "light"], [true, null, "auto", "dark"],
    [true, "auto", "auto", "dark"], [true, "not-a-theme", "auto", "dark"],
    [true, "light", "light", "light"], [false, "dark", "dark", "dark"],
  ] as const)("boots with system dark=%s and stored=%s as %s/%s", (dark, saved, preference, scheme) => {
    const input = page({ dark, saved });
    expect(input.dataset).toMatchObject({ themePreference: preference, theme: scheme });
    expect(input.theme().getSnapshot()).toEqual({ preference, scheme, storageAvailable: true });
    expect(input.storage.setItem).not.toHaveBeenCalled();
  });

  it.each(["/projects/P-abcdef012345", "/projects/P-abcdef012345/preview/"])("keeps the scoped frame CSP at %s even without storage", pathname => {
    const { append, dataset, location } = page({ pathname, dark: true, unavailable: "getter" });
    expect(append).toHaveBeenCalledWith({ httpEquiv: "Content-Security-Policy", content: `frame-src about: ${location.origin}/api/projects/P-abcdef012345/prototypes/` });
    expect(dataset.theme).toBe("dark");
    expect(page().append).toHaveBeenCalledWith({ httpEquiv: "Content-Security-Policy", content: "frame-src about:" });
  });

  it("reconciles the current system on mount, detaches in fixed mode, and resumes without writing the resolved scheme", () => {
    const input = page();
    const theme = input.theme();
    input.setSystem(true);
    const listener = vi.fn();
    const detach = theme.subscribe(listener);
    expect(theme.getSnapshot()).toMatchObject({ preference: "auto", scheme: "dark" });
    expect(input.dataset.theme).toBe("dark");
    expect(input.media.addEventListener).toHaveBeenCalledTimes(1);
    const second = theme.subscribe(vi.fn());
    expect(input.media.addEventListener).toHaveBeenCalledTimes(1);
    detach();
    expect(input.media.removeEventListener).not.toHaveBeenCalled();

    theme.setPreference("dark"); // Same scheme, different mode.
    expect(theme.getSnapshot()).toMatchObject({ preference: "dark", scheme: "dark" });
    expect(input.dataset.themePreference).toBe("dark");
    expect(input.media.removeEventListener).toHaveBeenCalledTimes(1);
    input.setSystem(false);
    expect(input.dataset.theme).toBe("dark");
    theme.setPreference("auto");
    expect(input.dataset.theme).toBe("light");
    input.setSystem(true);
    expect(input.dataset.theme).toBe("dark");
    expect(input.storage.setItem.mock.calls).toEqual([[THEME_STORAGE_KEY, "dark"], [THEME_STORAGE_KEY, "auto"]]);
    expect(input.entries.get("pidone.language")).toBe("en");
    second();
    expect(input.media.removeEventListener).toHaveBeenCalledTimes(2);
    input.setSystem(false);
    expect(input.dataset.theme).toBe("dark");
    const remount = theme.subscribe(vi.fn());
    expect(input.dataset.theme).toBe("light");
    remount();
    expect(input.media.removeEventListener).toHaveBeenCalledTimes(3);
    expect(input.dataset.themeSwitching).toBeUndefined();
  });

  it.each([
    ["getter", "auto", "dark"], ["read", "auto", "dark"], ["write", "light", "light"],
  ] as const)("keeps a usable document-local choice on a storage %s failure", (unavailable, preference, scheme) => {
    const input = page({ unavailable, dark: true, saved: "light" });
    const theme = input.theme();
    expect(theme.getSnapshot()).toEqual({ preference, scheme, storageAvailable: unavailable === "write" });
    const change = vi.fn();
    const cleanup = theme.subscribe(change);
    const chosen: ThemePreference = scheme === "dark" ? "light" : "dark";
    theme.setPreference(chosen);
    expect(change).toHaveBeenCalledOnce();
    expect(theme.getSnapshot()).toEqual({ preference: chosen, scheme: chosen, storageAvailable: false });
    expect(input.dataset.theme).toBe(chosen);
    expect(input.entries.get(THEME_STORAGE_KEY)).toBe("light");
    cleanup();
    expect(input.theme().getSnapshot()).toEqual(theme.getSnapshot());
  });
});
