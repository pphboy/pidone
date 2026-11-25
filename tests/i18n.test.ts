import { afterEach, describe, expect, it, vi } from "vitest";
import { defineMessages, getLocale, LANGUAGE_STORAGE_KEY, loadLanguagePreference, matchBrowserLanguages, saveLanguagePreference, translate } from "../src/web/i18n";

describe("language infrastructure", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the first supported browser language and defaults to English", () => {
    expect(matchBrowserLanguages(["fr-FR", "zh-Hant-TW", "en-US"])).toBe("zh-CN");
    expect(matchBrowserLanguages(["de", "en-GB", "zh-CN"])).toBe("en");
    expect(matchBrowserLanguages(["fr", "ja"])).toBe("en");
    expect(matchBrowserLanguages([])).toBe("en");
  });

  it("persists and reloads a preference, ignoring invalid values", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    } });
    expect(loadLanguagePreference()).toEqual({ preference: "auto", storageAvailable: true });
    expect(saveLanguagePreference("zh-CN")).toBe(true);
    expect(loadLanguagePreference()).toEqual({ preference: "zh-CN", storageAvailable: true });
    expect(saveLanguagePreference("auto")).toBe(true);
    expect(loadLanguagePreference().preference).toBe("auto");
    data.set(LANGUAGE_STORAGE_KEY, "invalid");
    expect(loadLanguagePreference().preference).toBe("auto");
    data.clear();
    expect(loadLanguagePreference().preference).toBe("auto");
  });

  it("reports storage failures without throwing", () => {
    vi.stubGlobal("window", { get localStorage() { throw new Error("denied"); } });
    expect(loadLanguagePreference()).toEqual({ preference: "auto", storageAvailable: false });
    expect(saveLanguagePreference("en")).toBe(false);
  });

  it("translates and interpolates without translating values", () => {
    const messages = defineMessages({ hello: "你好，{name}" }, { hello: "Hello, {name}" });
    expect(translate("en", messages, "hello", { name: "小明" })).toBe("Hello, 小明");
    expect(translate("zh-CN", messages, "hello")).toBe("你好，{name}");
    expect(getLocale()).toBe("en");
    expect(() => defineMessages({ a: "甲" }, {} as { a: string })).toThrow(/keys/);
  });
});

// Eagerly load every catalog, including catalogs not yet used by a component.
const catalogs = import.meta.glob<Record<string, unknown>>("../src/web/i18n/*.messages.ts", { eager: true });
describe("translation catalogs", () => {
  it("have the same keys in both languages", () => {
    expect(Object.keys(catalogs).length).toBeGreaterThan(0);
    for (const [file, exports] of Object.entries(catalogs)) {
      const messages = Object.values(exports).filter((value): value is { zh: Record<string, string>; en: Record<string, string> } =>
        typeof value === "object" && value !== null && "zh" in value && "en" in value,
      );
      expect(messages.length, file).toBeGreaterThan(0);
      for (const catalog of messages) {
        expect(Object.keys(catalog.zh).sort(), file).toEqual(Object.keys(catalog.en).sort());
      }
    }
  });
});
