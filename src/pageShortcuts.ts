const storageKey = 'cueplay-page-shortcuts';

export const defaultPageShortcuts = { previous: 'ArrowLeft', next: 'ArrowRight' };

// Leave ordinary typing, pad keys, GO, and emergency stop available.
export const pageShortcutKeys = ['PageUp', 'PageDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Insert', 'Delete', 'Home', 'End'];

export function parsePageShortcuts(value: unknown) {
  if (!value || typeof value !== 'object' || !('previous' in value) || !('next' in value)) return null;
  const { previous, next } = value;
  return typeof previous === 'string' && typeof next === 'string'
    && previous !== next && pageShortcutKeys.includes(previous) && pageShortcutKeys.includes(next)
    ? { previous, next } : null;
}

export function readPageShortcuts() {
  try {
    return parsePageShortcuts(JSON.parse(localStorage.getItem(storageKey) ?? 'null')) ?? defaultPageShortcuts;
  } catch {
    // Storage can be unavailable in private or embedded browser sessions.
  }
  return defaultPageShortcuts;
}

export function savePageShortcuts(shortcuts: typeof defaultPageShortcuts) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(shortcuts));
    return true;
  } catch {
    return false;
  }
}
