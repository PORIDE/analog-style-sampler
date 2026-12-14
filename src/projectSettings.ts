import { parsePageShortcuts } from './pageShortcuts';
import type { PadState, ProjectState } from './types';

export const keyRows = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '[', ']'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', "'", '\\'],
];
export const PAD_COUNT = 120;
const layoutWidths = [4, 6, 8, 10];
const validNumbers = (value: object, fields: string[]) => fields.every(field => {
  const entry = (value as Record<string, unknown>)[field];
  return entry === undefined || (typeof entry === 'number' && Number.isFinite(entry));
});

export function inferLegacyColumns(pads: ProjectState['pads']) {
  // Earlier exports already included the derived per-pad key/channel, but not the page width.
  const firstSecondRow = pads.findIndex(pad => pad.channelId === 0 && pad.keybind === 'q');
  if (!layoutWidths.includes(firstSecondRow)) return null;
  const matches = pads.every((pad, index) =>
    pad.channelId === index % firstSecondRow
    && pad.keybind === keyRows[Math.floor(index / firstSecondRow) % 3][index % firstSecondRow]);
  return matches ? firstSecondRow : null;
}

export const initialPads = (): PadState[] => Array.from({ length: PAD_COUNT }, (_, id) => ({
  id, channelId: id % 12, name: '', memo: '', audioUrl: null, buffer: null,
  isPlaying: false, progress: 0, volume: 50, pitch: 50, isLoop: false, trimStart: 0, trimEnd: 0, duration: 0,
  fadeIn: 0, fadeOut: 0, playMode: 'toggle', exclusive: false, polyMode: 'column', keybind: '',
  mute: false, solo: false,
}));

export function parseProject(value: unknown): ProjectState {
  if (!value || typeof value !== 'object') throw new Error('Invalid project');
  const project = value as ProjectState;
  if (!Array.isArray(project.channels) || !Array.isArray(project.pads)
    || !project.master || typeof project.master !== 'object') throw new Error('Invalid project');
  if (!validNumbers(project.master, ['volume', 'pan', 'high', 'mid', 'low'])
    || project.channels.some(channel => !channel || !Number.isInteger(channel.id)
      || !validNumbers(channel, ['volume', 'pan', 'depth', 'pitch', 'high', 'mid', 'low']))) {
    throw new Error('Invalid mixer settings');
  }
  if (project.layout !== undefined && !layoutWidths.includes(project.layout?.columns)) throw new Error('Invalid layout');
  const pageShortcuts = parsePageShortcuts(project.pageShortcuts);
  if (project.pageShortcuts !== undefined && !pageShortcuts) throw new Error('Invalid page shortcuts');
  const ids = new Set<number>();
  for (const pad of project.pads) {
    if (!pad || !Number.isInteger(pad.id) || pad.id < 0 || pad.id >= PAD_COUNT || ids.has(pad.id)) {
      throw new Error('Invalid pad ID');
    }
    if ((pad.name !== undefined && typeof pad.name !== 'string')
      || !validNumbers(pad, ['volume', 'pitch', 'trimStart', 'trimEnd', 'duration', 'fadeIn', 'fadeOut'])) {
      throw new Error('Invalid pad settings');
    }
    ids.add(pad.id);
  }
  const cues = project.cues ?? [];
  if (!Array.isArray(cues) || cues.some(cue => !cue || !Array.isArray(cue.actions)
    || cue.actions.some(action => !action || !Number.isInteger(action.padId)
      || action.padId < 0 || action.padId >= PAD_COUNT || !Number.isFinite(action.delay) || action.delay < 0
      || (action.type !== 'start' && action.type !== 'stop')))) throw new Error('Invalid cue');
  const { effect: legacyEffect, effectAmount, ...master } = project.master as ProjectState['master'] & { effect?: string; effectAmount?: number };
  const effects = Object.fromEntries((['reverb', 'delay', 'radio', 'muffle'] as const).map(key => {
    const fx = master.effects?.[key];
    const amount = fx?.on ? fx.amount : legacyEffect === key ? effectAmount : 0;
    const validAmount = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
    return [key, { amount: validAmount, on: validAmount > 0 }];
  })) as ProjectState['master']['effects'];
  return {
    ...project,
    cues,
    master: { volume: 50, pan: 50, high: 50, mid: 50, low: 50, ...master, effects },
    pageShortcuts: pageShortcuts ?? undefined,
  };
}
