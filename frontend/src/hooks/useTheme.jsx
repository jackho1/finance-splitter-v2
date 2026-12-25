import { useSyncExternalStore } from 'react';
import { getActiveTheme } from '../utils/theme';

const subscribe = (onChange) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
};

/** The theme currently on screen, kept in sync whichever component changes it. */
const useTheme = () => useSyncExternalStore(subscribe, getActiveTheme);

export default useTheme;
