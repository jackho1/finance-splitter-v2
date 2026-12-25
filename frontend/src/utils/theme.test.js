import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getActiveTheme, initThemeFromPreferences, previewTheme, saveTheme } from './theme';

describe('theme utilities', () => {
  let stored;

  beforeEach(() => {
    stored = {};
    vi.stubGlobal('localStorage', {
      getItem: (key) => stored[key] ?? null,
      setItem: (key, value) => { stored[key] = value; },
    });
    document.documentElement.className = 'theme-light transitions-enabled';
  });

  afterEach(() => vi.unstubAllGlobals());

  test('a device with no saved theme adopts the one from the database', () => {
    initThemeFromPreferences('dark');
    expect(getActiveTheme()).toBe('dark');
    expect(stored.theme).toBe('dark');
  });

  test('a theme chosen on this device wins over the database', () => {
    saveTheme('light');
    initThemeFromPreferences('dark');
    expect(getActiveTheme()).toBe('light');
  });

  test('previewing does not save, and keeps unrelated classes', () => {
    previewTheme('dark');
    expect(document.documentElement.className).toBe('transitions-enabled theme-dark');
    expect(stored.theme).toBeUndefined();
  });
});
