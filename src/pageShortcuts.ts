const storageKey = 'cueplay-page-shortcuts';

export const defaultPageShortcuts = { previous: 'ArrowLeft', next: 'ArrowRight' };

// Leave ordinary typing, pad keys, GO, and emergency stop available.
export const pageShortcutKeys = ['PageUp', 'PageDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Insert', 'Delete', 'Home', 'End'];

export function readPageShortcuts() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (saved && pageShortcutKeys.includes(saved.previous) && pageShortcutKeys.includes(saved.next) && saved.previous !== saved.next) {
      return { previous: saved.previous as string, next: saved.next as string };
    }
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
