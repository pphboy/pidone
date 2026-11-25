import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Locale = "zh-CN" | "en";
export type LanguagePreference = "auto" | Locale;
export type MessageCatalog<K extends string = string> = { zh: Record<K, string>; en: Record<K, string> };
export type MessageParams = Record<string, string | number>;

/** Keep each product message in both languages. The runtime check also catches untyped catalogs. */
export function defineMessages<const Z extends Record<string, string>>(
  zh: Z,
  en: { [K in keyof Z]: string },
): MessageCatalog<Extract<keyof Z, string>> {
  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();
  if (zhKeys.length !== enKeys.length || zhKeys.some((key, index) => key !== enKeys[index])) {
    throw new Error("Translation catalog keys must match in both languages");
  }
  return { zh, en } as MessageCatalog<Extract<keyof Z, string>>;
}

export function translate<K extends string>(locale: Locale, catalog: MessageCatalog<K>, key: K, params?: MessageParams): string {
  const message = (locale === "zh-CN" ? catalog.zh : catalog.en)[key];
  return message.replace(/\{([^{}]+)\}/g, (match, name: string) =>
    params && Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}

export function matchBrowserLanguages(languages: readonly string[]): Locale {
  for (const language of languages) {
    const primary = language.trim().split(/[-_]/)[0]?.toLowerCase();
    if (primary === "zh") return "zh-CN";
    if (primary === "en") return "en";
  }
  return "en";
}

export const LANGUAGE_STORAGE_KEY = "pidone.language";

function browserLocale(): Locale {
  if (typeof navigator === "undefined") return "en";
  return matchBrowserLanguages(navigator.languages?.length ? navigator.languages : [navigator.language]);
}

function validPreference(value: string | null): value is LanguagePreference {
  return value === "auto" || value === "zh-CN" || value === "en";
}

/** Access and writes can both throw, including in privacy modes. */
export function loadLanguagePreference(): { preference: LanguagePreference; storageAvailable: boolean } {
  let preference: LanguagePreference = "auto";
  try {
    if (typeof window === "undefined") return { preference, storageAvailable: false };
    const storage = window.localStorage;
    const value = storage.getItem(LANGUAGE_STORAGE_KEY);
    preference = validPreference(value) ? value : "auto";
    const probe = `${LANGUAGE_STORAGE_KEY}.probe.${Math.random().toString(36).slice(2)}`;
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return { preference, storageAvailable: true };
  } catch {
    return { preference, storageAvailable: false };
  }
}

export function saveLanguagePreference(preference: LanguagePreference): boolean {
  try {
    if (typeof window === "undefined") return false;
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, preference);
    return true;
  } catch {
    return false;
  }
}

let currentLocale: Locale = "en";
/** Latest active UI locale, also safe to call outside React and in Node. */
export function getLocale(): Locale { return currentLocale; }

type I18nContextValue = {
  locale: Locale;
  preference: LanguagePreference;
  storageAvailable: boolean;
  setPreference: (preference: LanguagePreference) => void;
  t: <K extends string>(catalog: MessageCatalog<K>, key: K, params?: MessageParams) => string;
};

const I18nContext = createContext<I18nContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [initial] = useState(loadLanguagePreference);
  const [preference, setPreferenceState] = useState(initial.preference);
  const [storageAvailable, setStorageAvailable] = useState(initial.storageAvailable);
  const [browserLanguage, setBrowserLanguage] = useState(browserLocale);
  const locale = preference === "auto" ? browserLanguage : preference;
  currentLocale = locale;

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    const updateLanguage = () => setBrowserLanguage(browserLocale());
    window.addEventListener("languagechange", updateLanguage);
    return () => window.removeEventListener("languagechange", updateLanguage);
  }, []);

  const setPreference = useCallback((next: LanguagePreference) => {
    if (next === "auto") setBrowserLanguage(browserLocale());
    setPreferenceState(next);
    setStorageAvailable(saveLanguagePreference(next));
  }, []);

  const value = useMemo<I18nContextValue>(() => ({
    locale, preference, storageAvailable, setPreference,
    t: (catalog, key, params) => translate(locale, catalog, key, params),
  }), [locale, preference, storageAvailable, setPreference]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used within LanguageProvider");
  return value;
}
