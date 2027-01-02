import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";

export const THEME_STORAGE_KEY = "pidone.theme";
export const THEME_MEDIA_QUERY = "(prefers-color-scheme: dark)";
export const themePreferences = ["auto", "light", "dark"] as const;
export type ThemePreference = typeof themePreferences[number];
type ColorScheme = Exclude<ThemePreference, "auto">;
type ThemeSnapshot = {
  preference: ThemePreference;
  scheme: ColorScheme;
  storageAvailable: boolean;
};

/** Start with the synchronous document bootstrap. Only explicit choices write to storage. */
export function createWorkbenchTheme(browser: Window) {
  const root = browser.document.documentElement;
  const bootPreference = root.dataset.themePreference;
  const media = browser.matchMedia(THEME_MEDIA_QUERY);
  const systemScheme = (): ColorScheme => media.matches ? "dark" : "light";
  let snapshot: ThemeSnapshot = {
    preference: bootPreference === "light" || bootPreference === "dark" ? bootPreference : "auto",
    scheme: root.dataset.theme === "dark" ? "dark" : "light",
    storageAvailable: root.dataset.themeStorage !== "unavailable",
  };
  const listeners = new Set<() => void>();
  let watchingSystem = false;
  let resumeHover = 0;

  function resetTransition() {
    browser.cancelAnimationFrame(resumeHover);
    resumeHover = 0;
    delete root.dataset.themeSwitching;
  }

  function publish(preference: ThemePreference, storageAvailable: boolean) {
    const scheme = preference === "auto" ? systemScheme() : preference;
    if (root.dataset.theme !== scheme) {
      // Don't interpolate dark text over the old light button (or vice versa).
      root.dataset.themeSwitching = "";
      root.dataset.theme = scheme;
      browser.cancelAnimationFrame(resumeHover);
      resumeHover = browser.requestAnimationFrame(() => {
        resumeHover = browser.requestAnimationFrame(resetTransition);
      });
    }
    if (snapshot.preference === preference && snapshot.scheme === scheme && snapshot.storageAvailable === storageAvailable) return;
    root.dataset.themePreference = preference;
    if (storageAvailable) delete root.dataset.themeStorage;
    else root.dataset.themeStorage = "unavailable";
    snapshot = { preference, scheme, storageAvailable };
    for (const listener of listeners) listener();
  }

  function onSystemChange() {
    if (snapshot.preference === "auto") publish("auto", snapshot.storageAvailable);
  }

  function watchSystem() {
    const needed = listeners.size > 0 && snapshot.preference === "auto";
    if (needed === watchingSystem) return;
    watchingSystem = needed;
    if (needed) media.addEventListener("change", onSystemChange);
    else media.removeEventListener("change", onSystemChange);
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      watchSystem();
      onSystemChange(); // Media may have changed between bootstrap and mounting (or remounting).
      return () => {
        listeners.delete(listener);
        watchSystem();
        if (!listeners.size) resetTransition();
      };
    },
    setPreference(preference: ThemePreference) {
      let storageAvailable = false;
      try {
        const storage = browser.localStorage;
        storage.getItem(THEME_STORAGE_KEY); // If a future document can't read it, keep the choice local.
        storage.setItem(THEME_STORAGE_KEY, preference);
        storageAvailable = true;
      } catch { /* The preference still applies to this document. */ }
      publish(preference, storageAvailable);
      watchSystem();
    },
  };
}

type ThemeContextValue = ThemeSnapshot & { setPreference(preference: ThemePreference): void };
const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme] = useState(() => createWorkbenchTheme(window));
  const snapshot = useSyncExternalStore(theme.subscribe, theme.getSnapshot);
  return <ThemeContext.Provider value={{ ...snapshot, setPreference: theme.setPreference }}>{children}</ThemeContext.Provider>;
}

export function useWorkbenchTheme() {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("useWorkbenchTheme must be used within ThemeProvider");
  return theme;
}
