/**
 * Theme state lives in two places: the html.theme-{light|dark} class (what is on
 * screen) and localStorage (what index.html applies before first paint).
 */
import { THEME_OPTIONS } from './colorConstants';

const STORAGE_KEY = 'theme';

/** The theme currently on screen. */
export const getActiveTheme = () =>
  document.documentElement.classList.contains('theme-dark') ? THEME_OPTIONS.DARK : THEME_OPTIONS.LIGHT;

/** The theme chosen on this device, or null if none has been chosen yet. */
export const getStoredTheme = () => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

/** Show a theme without remembering it. */
export const previewTheme = (theme) => {
  const root = document.documentElement;
  root.classList.remove('theme-light', 'theme-dark');
  root.classList.add(`theme-${theme}`);
};

/** Show a theme and remember it on this device. */
export const saveTheme = (theme) => {
  previewTheme(theme);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* ignore persistence errors */
  }
};

/**
 * Adopt the theme saved in the user's database preferences when this device has no
 * choice of its own (new browser, different address, cleared storage).
 */
export const initThemeFromPreferences = (theme) => {
  if (theme && !getStoredTheme() && theme !== getActiveTheme()) saveTheme(theme);
};
