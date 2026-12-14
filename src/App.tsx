import React, { useState, useEffect, useRef } from 'react';
import { Joyride, STATUS, EVENTS, Step } from 'react-joyride';
import { X, Save, FolderOpen, RefreshCw, Trash2, StopCircle, HelpCircle, Download, Keyboard, ArrowLeftRight } from 'lucide-react';
import { Knob } from './components/Knob';
import { Fader } from './components/Fader';
import { PadSettingsModal } from './components/PadSettingsModal';
import { AboutModal } from './components/AboutModal';
import { Waveform } from './components/Waveform';
import { AudioEngine } from './audio/AudioEngine';
import { createAudioRecorder, recordingAudioConstraints } from './audio/recording';
import { ChannelState, PadState, MasterState, Cue, ProjectState } from './types';

import { Pad } from './components/Pad';
import { MasterMeter } from './components/MasterMeter';
import { ChannelMeter } from './components/ChannelMeter';
import { PageShortcutsModal } from './components/PageShortcutsModal';
import { CueRows } from './components/CueRows';
import { readPageShortcuts, savePageShortcuts } from './pageShortcuts';
import { initialPads, inferLegacyColumns, keyRows, parseProject } from './projectSettings';
import { encodeProjectAudio, readProjectAudio } from './projectAudio';
import { readBackup, writeBackup, type ProjectBackup } from './projectBackup';

const engine = new AudioEngine();

const windowColumns = () => window.innerWidth >= 1536 ? 10 : window.innerWidth >= 1280 ? 8 : window.innerWidth >= 768 ? 6 : 4;
const initialChannels = (): ChannelState[] => Array.from({ length: 12 }, (_, id) => ({
  id, volume: 50, pan: 50, depth: 50, pitch: 50, high: 50, mid: 50, low: 50, isLoop: false, mute: false, solo: false,
}));
const padLabel = (index: number, name?: string) => `パッド ${index + 1}${name ? ` — ${name}` : ''}`;

type ProjectSnapshot = Omit<ProjectState, 'pads'> & { pads: PadState[] };

async function buildProjectFile(snapshot: ProjectSnapshot, failed: string[], isCurrent = () => true) {
  const serializedPads: ProjectState['pads'] = [];
  for (const [index, pad] of snapshot.pads.entries()) {
    if (!isCurrent()) return null;
    const { buffer, isPlaying, progress, ...rest } = pad;
    let audioData: string | null = null;
    if (buffer || rest.audioUrl) {
      try {
        if (!rest.audioUrl || !buffer) throw new Error('Audio not available');
        audioData = await encodeProjectAudio(rest.audioUrl);
      } catch (error) {
        failed.push(padLabel(index, pad.name));
        console.error('Could not save audio', error);
      }
    }
    serializedPads.push({ ...rest, audioUrl: null, audioData });
  }
  if (failed.length || !isCurrent()) return null;
  return new Blob([JSON.stringify({ ...snapshot, pads: serializedPads })], { type: 'application/json' });
}

function assignPadSlots(pads: PadState[], columns: number) {
  return pads.map((pad, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns) % keyRows.length;
    return { ...pad, channelId: column, keybind: keyRows[row][column] };
  });
}

export default function App() {
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const padsRef = useRef<PadState[]>([]);
  const channelsRef = useRef<ChannelState[]>([]);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const mixerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const workspace = workspaceRef.current;
    const mixer = mixerRef.current;
    if (!workspace || !mixer) return;

    const portrait = window.matchMedia('(orientation: portrait)');
    const handleWheel = (event: WheelEvent) => {
      if (!portrait.matches || event.defaultPrevented || event.ctrlKey) return;

      // The workspace's vertical scroll axis is horizontal after rotation.
      // Keep normal mouse-wheel direction and translate horizontal trackpad input.
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? -event.deltaX : event.deltaY;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? workspace.clientHeight : 1;
      if (delta === 0 || workspace.scrollHeight <= workspace.clientHeight) return;

      event.preventDefault();
      workspace.scrollTop += delta * unit;
    };

    mixer.addEventListener('wheel', handleWheel, { passive: false });
    return () => mixer.removeEventListener('wheel', handleWheel);
  }, []);

  // Page membership and pad keys stay fixed from startup or project restore.
  const [visibleCols, setLayoutColumns] = useState(windowColumns);
  const padsPerPage = visibleCols * 3;

  const [channels, setChannels] = useState(initialChannels);

  const [master, setMaster] = useState<MasterState>({
    volume: 50, pan: 50, high: 50, mid: 50, low: 50,
    effects: {
      reverb: { on: false, amount: 0 },
      delay: { on: false, amount: 0 },
      radio: { on: false, amount: 0 },
      muffle: { on: false, amount: 0 },
    }
  });

  const [settingsPadId, setSettingsPadId] = useState<number | null>(null);
  const [showTour, setShowTour] = useState(true);
  const [runTour, setRunTour] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [currentPage, setCurrentPage] = useState(0);
  const [pageShortcuts, setPageShortcuts] = useState(readPageShortcuts);
  const [showPageShortcuts, setShowPageShortcuts] = useState(false);
  const [moveSource, setMoveSource] = useState<number | null>(null);
  const [isReordering, setIsReordering] = useState(false);
  const reorderingRef = useRef(false);
  const cueGeneration = useRef(0);
  const [moveStatus, setMoveStatus] = useState('');
  const heldPadKeys = useRef(new Map<string, number>());
  const pageBarRef = useRef<HTMLDivElement>(null);
  const [mobileTab, setMobileTab] = useState<'pads' | 'mixer' | 'master' | 'cues'>('pads');

  const [pads, setPads] = useState(() => assignPadSlots(initialPads(), visibleCols));

  const [cues, setCues] = useState<Cue[]>([]);
  const [currentCueIdx, setCurrentCueIdx] = useState(0);
  const currentCueIdxRef = useRef(0);
  const selectCue = React.useCallback((index: number) => {
    currentCueIdxRef.current = index;
    setCurrentCueIdx(index);
  }, []);
  const runEnded = cues.length > 0 && currentCueIdx >= cues.length;

  const projectBusy = useRef(false);
  const [projectNotice, setProjectNotice] = useState<{ title: string; failed?: string[] } | null>(null);
  const [backupReady, setBackupReady] = useState(false);
  const [recovery, setRecovery] = useState<ProjectBackup>();
  const [backupRevision, markBackup] = React.useReducer((revision: number) => revision + 1, 0);
  const savedRevision = useRef(0);
  const projectSnapshot = useRef<ProjectSnapshot>({ channels, master, pads, cues, layout: { columns: visibleCols }, pageShortcuts });

  useEffect(() => {
    let mounted = true;
    readBackup().then(backup => {
      if (!mounted) return;
      setRecovery(backup);
      setBackupReady(true);
    }).catch(() => {
      if (mounted) setProjectNotice({ title: 'このブラウザでは自動バックアップを利用できません。SAVEで保存してください。' });
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    padsRef.current = pads;
  }, [pads]);

  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);

  useEffect(() => {
    const isAnySolo = channels.some(ch => ch.solo);
    
    channels.forEach(ch => {
      let effectiveVolume = ch.volume;
      if (isAnySolo && !ch.solo) {
        effectiveVolume = 0;
      } else if (ch.mute && !ch.solo) {
        effectiveVolume = 0;
      }
      engine.updateChannel(ch.id, effectiveVolume, ch.pan, ch.depth, ch.pitch, ch.high, ch.mid, ch.low);
    });
  }, [channels]);

  useEffect(() => {
    // Process each channel independently for pad solos/mutes
    const chIds = [...new Set(pads.map(p => p.channelId))];
    chIds.forEach(chId => {
      const channelPads = pads.filter(p => p.channelId === chId);
      const isAnySolo = channelPads.some(p => p.solo);
      channelPads.forEach(p => {
        let effectiveVolume = p.volume;
        if (isAnySolo && !p.solo) {
          effectiveVolume = 0;
        } else if (p.mute && !p.solo) {
          effectiveVolume = 0;
        }
        engine.updatePadVolume(p.id, effectiveVolume);
      });
    });
  }, [pads]);

  useEffect(() => {
    engine.updateMaster(master.volume, master.pan, master.high, master.mid, master.low, master.effects);
  }, [master]);

  const demoLoadGeneration = useRef(0);
  const loadDemoSamples = async (generation: number) => {
    // Reorganized placement: Kicks/Snares on top left, Toms on next row
    const demoSamples = [
      { id: 0, url: 'https://tonejs.github.io/audio/drum-samples/acoustic-kit/kick.mp3', name: 'Acoustic Kick', trimEnd: 0.5 },
      { id: 1, url: 'https://tonejs.github.io/audio/drum-samples/acoustic-kit/snare.mp3', name: 'Acoustic Snare', trimEnd: 0.5 },
      { id: 2, url: 'https://tonejs.github.io/audio/drum-samples/acoustic-kit/hihat.mp3', name: 'Acoustic Hat', trimEnd: 0.4 },
      { id: 3, url: 'https://tonejs.github.io/audio/drum-samples/breakbeat.mp3', name: 'Breakbeat Loop', playMode: 'toggle', isLoop: true },
      { id: 8, url: 'https://tonejs.github.io/audio/drum-samples/acoustic-kit/tom1.mp3', name: 'Acoustic Tom 1', trimEnd: 0.4 },
      { id: 9, url: 'https://tonejs.github.io/audio/drum-samples/acoustic-kit/tom2.mp3', name: 'Acoustic Tom 2', trimEnd: 0.4 },
      { id: 10, url: 'https://tonejs.github.io/audio/drum-samples/acoustic-kit/tom3.mp3', name: 'Acoustic Tom 3', trimEnd: 0.4 },
      { id: 11, url: 'https://tonejs.github.io/audio/drum-samples/conga-rhythm.mp3', name: 'Conga Rhythm', playMode: 'toggle', isLoop: true },
    ];

    for (const sample of demoSamples) {
      try {
        const buffer = await engine.loadAudioFromUrl(sample.url);
        if (generation !== demoLoadGeneration.current) return;
        setPads(prev => prev.map(p => p.id === sample.id && !p.buffer ? {
          ...p,
          buffer,
          audioUrl: sample.url,
          name: sample.name,
          duration: buffer.duration,
          trimEnd: sample.trimEnd || buffer.duration,
          isLoop: sample.isLoop || p.isLoop,
          playMode: (sample.playMode as 'oneshot' | 'toggle' | 'gate') || p.playMode
        } : p));
      } catch (e) {
        console.error('Failed to load demo sample', e);
      }
    }
  };

  useEffect(() => {
    loadDemoSamples(++demoLoadGeneration.current);
    return () => { demoLoadGeneration.current++; };
  }, []);

  const handleFileLoad = async (padId: number, file: File) => {
    if (projectBusy.current) return;
    const generation = demoLoadGeneration.current;
    try {
      const buffer = await engine.loadAudio(file);
      if (projectBusy.current || generation !== demoLoadGeneration.current) return;
      const url = URL.createObjectURL(file);
      
      setPads(prev => prev.map(p => {
        if (p.id === padId) {
          if (p.audioUrl) URL.revokeObjectURL(p.audioUrl);
          return {
            ...p,
            name: file.name,
            audioUrl: url,
            buffer,
            duration: buffer.duration,
            trimStart: 0,
            trimEnd: buffer.duration
          };
        }
        return p;
      }));
      markBackup();
    } catch (e) {
      console.error("Failed to load audio", e);
      setProjectNotice({ title: '音源を読み込めませんでした。', failed: [file.name] });
    }
  };

  const triggerPadStart = React.useCallback((padId: number) => {
    if (reorderingRef.current || projectBusy.current) return;
    const pad = padsRef.current.find(p => p.id === padId);
    if (!pad || !pad.buffer) return;

    const playPadInternal = (p: PadState) => {
      const channel = channelsRef.current[p.channelId];
      const isLoop = p.isLoop || channel.isLoop;
      
      // Calculate effective volume
      const channelPads = padsRef.current.filter(item => item.channelId === p.channelId);
      const isAnySolo = channelPads.some(item => item.solo);
      let triggerVolume = p.volume;
      if (isAnySolo && !p.solo) {
        triggerVolume = 0;
      } else if (p.mute && !p.solo) {
        triggerVolume = 0;
      }
      
      setPads(curr => curr.map(item => {
        // Voice management
        if (p.exclusive) {
           // Exclusive mode: Stop others in the same group
           const isSameGroup = p.polyMode === 'column' 
             ? item.channelId === p.channelId 
             : true; // unlimited/global exclusive? User said "二回押すと列を限定しない"

           if (isSameGroup && item.id !== p.id && item.isPlaying) {
             engine.stopPad(item.id);
             return { ...item, isPlaying: false, progress: 0 };
           }
        }
        
        if (item.id === p.id) {
          return { ...item, isPlaying: true, progress: 0 };
        }
        return item;
      }));
      
      engine.playPad(
        p.id, 
        p.buffer!, 
        p.channelId, 
        triggerVolume,
        p.pitch,
        isLoop, 
        p.trimStart, 
        p.trimEnd,
        p.fadeIn,
        p.fadeOut,
        p.effects || { reverb: 0, delay: 0, radio: 0, muffle: 0 },
        (progress) => {
          setPads(curr => curr.map(item => item.id === p.id ? { ...item, progress } : item));
        },
        () => {
          setPads(curr => curr.map(item => item.id === p.id ? { ...item, isPlaying: false, progress: 0 } : item));
        }
      );
    };

    if (pad.playMode === 'gate') {
      if (pad.isPlaying) engine.stopPad(padId);
      playPadInternal(pad);
    } else if (pad.playMode === 'toggle') {
      if (pad.isPlaying) {
        engine.stopPad(padId);
        setPads(curr => curr.map(p => p.id === padId ? { ...p, isPlaying: false, progress: 0 } : p));
      } else {
        playPadInternal(pad);
      }
    } else if (pad.playMode === 'retrigger') {
      if (pad.isPlaying) engine.stopPad(padId);
      playPadInternal(pad);
    } else {
      // oneshot (ignore if already playing)
      if (pad.isPlaying) return;
      playPadInternal(pad);
    }
  }, []);

  const triggerPadStop = React.useCallback((padId: number) => {
    const pad = padsRef.current.find(p => p.id === padId);
    if (!pad || !pad.buffer) return;

    if (pad.playMode === 'gate' && pad.isPlaying) {
      engine.stopPad(padId);
      setPads(curr => curr.map(p => p.id === padId ? { ...p, isPlaying: false, progress: 0 } : p));
    }
  }, []);

  const handlePadPointerDown = React.useCallback((e: React.PointerEvent, padId: number) => {
    if (e.button === 2) return;
    
    if (navigator.vibrate) {
      navigator.vibrate(10);
    }

    const pad = padsRef.current.find(p => p.id === padId);
    if (!pad) return;

    if (!pad.buffer) {
      // Do nothing, let the internal Pad components handle upload/record or right-click handle settings
      return;
    }

    triggerPadStart(padId);
  }, [triggerPadStart]);

  const handlePadPointerUpOrLeave = React.useCallback((e: React.PointerEvent, padId: number) => {
    if (e.button === 2) return;
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    triggerPadStop(padId);
  }, [triggerPadStop]);

  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const minPadAreaWidth = visibleCols * 94;
  const isPlaying = pads.some(pad => pad.isPlaying);

  useEffect(() => {
    const previous = projectSnapshot.current;
    projectSnapshot.current = { channels, master, pads, cues, layout: { columns: visibleCols }, pageShortcuts };
    if (previous.channels !== channels || previous.master !== master || previous.cues !== cues
      || previous.layout?.columns !== visibleCols || previous.pageShortcuts !== pageShortcuts) markBackup();
  }, [channels, master, pads, cues, visibleCols, pageShortcuts]);

  useEffect(() => {
    if (!backupReady || recovery || isLoading || isSaving || isPlaying || backupRevision === savedRevision.current) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const failed: string[] = [];
        const file = await buildProjectFile(projectSnapshot.current, failed, () => !cancelled);
        if (cancelled) return;
        if (!file) throw new Error('Audio backup failed');
        await writeBackup({ file, savedAt: Date.now() });
        if (!cancelled) savedRevision.current = backupRevision;
      } catch (error) {
        if (!cancelled) {
          console.error('Project backup failed', error);
          setProjectNotice({ title: '自動バックアップを更新できませんでした。SAVEで保存してください。' });
        }
      }
    }, 3000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [backupReady, recovery, isLoading, isSaving, isPlaying, backupRevision]);

  const handleSaveProject = async () => {
    if (projectBusy.current) return;
    projectBusy.current = true;
    setIsSaving(true);
    setProjectNotice(null);
    const failed: string[] = [];
    try {
      const blob = await buildProjectFile(projectSnapshot.current, failed);
      if (!blob) {
        setProjectNotice({ title: '保存できなかった音源があります。ファイルは作成していません。', failed });
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'cueplay-project.json';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      console.error('Project save failed', error);
      setProjectNotice({ title: 'プロジェクトを保存できませんでした。' });
    } finally {
      projectBusy.current = false;
      setIsSaving(false);
    }
  };

  const loadProject = async (file: Blob) => {
    if (projectBusy.current || recordingPadId !== null) return false;
    projectBusy.current = true;
    setIsLoading(true);
    setProjectNotice(null);
    const stagedUrls: string[] = [];
    let applied = false;
    try {
      const project = parseProject(JSON.parse(await file.text()));
      const columns = project.layout?.columns ?? inferLegacyColumns(project.pads) ?? visibleCols;
      const shortcuts = project.pageShortcuts ?? null;
      const loadedById = new Map(project.pads.map(pad => [pad.id, pad]));
      const defaults = initialPads();
      const missingIds = defaults.map(pad => pad.id).filter(id => !loadedById.has(id));
      const ids = [...loadedById.keys(), ...missingIds];
      const nextPads: PadState[] = [];
      const failed: string[] = [];
      for (const [index, id] of ids.entries()) {
        const saved = loadedById.get(id);
        const { audioData, ...metadata } = saved ?? {};
        let buffer: AudioBuffer | null = null;
        let audioUrl: string | null = null;
        if (audioData != null || saved?.audioUrl || (saved?.name && saved.duration > 0)) {
          try {
            const blob = await readProjectAudio(audioData, saved?.audioUrl ?? null);
            buffer = await engine.loadAudio(new File([blob], saved?.name || 'audio'));
            audioUrl = URL.createObjectURL(blob);
            stagedUrls.push(audioUrl);
          } catch (error) {
            failed.push(padLabel(index, saved?.name));
            console.error('Could not restore audio', error);
          }
        }
        nextPads.push({ ...defaults[id], ...metadata, id, buffer, audioUrl, isPlaying: false, progress: 0 });
      }
      if (failed.length) {
        setProjectNotice({ title: '読み込めない音源があります。現在のプロジェクトは保持されました。', failed });
        return false;
      }

      demoLoadGeneration.current++;
      cueGeneration.current++;
      engine.stopAll();
      heldPadKeys.current.clear();
      padsRef.current.forEach(pad => {
        if (pad.audioUrl?.startsWith('blob:')) URL.revokeObjectURL(pad.audioUrl);
      });
      setChannels(initialChannels().map(channel => ({
        ...channel, ...project.channels.find(saved => saved.id === channel.id),
      })));
      setMaster(project.master);
      setPads(assignPadSlots(nextPads, columns));
      setLayoutColumns(columns);
      if (shortcuts) setPageShortcuts(shortcuts);
      setCues(project.cues);
      selectCue(0);
      setCurrentPage(0);
      setSettingsPadId(null);
      setShowPageShortcuts(false);
      cancelPadMove();
      applied = true;
      return true;
    } catch (error) {
      console.error('Project load failed', error);
      setProjectNotice({ title: 'プロジェクトを読み込めませんでした。現在のプロジェクトは保持されました。' });
      return false;
    } finally {
      if (!applied) stagedUrls.forEach(url => URL.revokeObjectURL(url));
      projectBusy.current = false;
      setIsLoading(false);
    }
  };

  const handleLoadProject = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file && await loadProject(file)) setRecovery(undefined);
  };


  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent, padId: number) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('audio/')) {
      handleFileLoad(padId, file);
    }
  };

  const swapPads = (sourceId: number, targetId: number) => {
    if (!reorderingRef.current || isLoading || isSaving || sourceId === targetId) return;
    const source = padsRef.current.find(pad => pad.id === sourceId);
    const target = padsRef.current.find(pad => pad.id === targetId);
    if (!source?.buffer || !target) return;
    if (source.isPlaying || target.isPlaying || sourceId === recordingPadId || targetId === recordingPadId) {
      setMoveStatus('再生や録音を停止してから入れ替えてください。');
      return;
    }
    setPads(previous => {
      const from = previous.findIndex(pad => pad.id === sourceId);
      const to = previous.findIndex(pad => pad.id === targetId);
      const next = [...previous];
      [next[from], next[to]] = [next[to], next[from]];
      return assignPadSlots(next, visibleCols);
    });
    setMoveSource(null);
    setMoveStatus(`${source.name || '音源'}を移動しました。`);
    markBackup();
  };

  const cancelPadMove = () => {
    setMoveSource(null);
    setMoveStatus('');
  };

  const toggleReordering = () => {
    const next = !reorderingRef.current;
    if (next) cueGeneration.current++;
    reorderingRef.current = next;
    setIsReordering(next);
    cancelPadMove();
  };

  const formatVolume = (v: number) => {
    if (v === 0) return '-∞';
    const db = 40 * Math.log10(v / 50);
    return (db > 0 ? '+' : '') + db.toFixed(1);
  };

  const handleStopAll = React.useCallback(() => {
    cueGeneration.current++;
    engine.stopAll();
    setPads(prev => prev.map(p => ({ ...p, isPlaying: false, progress: 0 })));
  }, []);

  const handleClearAll = () => {
    if (projectBusy.current) return;
    demoLoadGeneration.current++;
    cueGeneration.current++;
    engine.stopAll();
    setMoveSource(null);
    setPads(prev => prev.map(p => ({
      ...p,
      buffer: null,
      name: '',
      memo: '',
      trimStart: 0,
      trimEnd: 0,
      isPlaying: false,
      progress: 0,
      audioUrl: null,
      mute: false,
      solo: false
    })));
    padsRef.current.forEach((pad) => {
      if (pad.audioUrl?.startsWith('blob:')) URL.revokeObjectURL(pad.audioUrl);
    });
    setCues([]);
    selectCue(0);
    setProjectNotice(null);
    setShowClearConfirm(false);
    markBackup();
  };

  // Keep refs for shortcut handlers to avoid stale state
  const cuesRef = React.useRef(cues);

  useEffect(() => {
    cuesRef.current = cues;
  }, [cues]);

  const moveCue = (id: string, targetIndex: number) => {
    if (projectBusy.current) return;
    const list = cuesRef.current;
    const from = list.findIndex(cue => cue.id === id);
    const to = Math.max(0, Math.min(list.length - 1, targetIndex));
    if (from < 0 || from === to) return;
    const nextCueId = list[currentCueIdxRef.current]?.id;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    cuesRef.current = next;
    setCues(next);
    if (nextCueId !== undefined) selectCue(next.findIndex(cue => cue.id === nextCueId));
  };

  const handleGo = React.useCallback(() => {
    if (reorderingRef.current || projectBusy.current) return;
    const list = cuesRef.current;
    const idx = currentCueIdxRef.current;
    if (list.length === 0) return;
    const currentCue = list[idx];
    if (!currentCue) return;

    // Safari requires the audio context to resume during the originating gesture.
    if (engine.ctx.state !== 'running') void engine.ctx.resume().catch(console.error);
    console.log(`[CUE] Triggering Cue ${idx + 1}: ${currentCue.label}`);

    const generation = cueGeneration.current;
    currentCue.actions.forEach(action => {
      setTimeout(() => {
        if (generation !== cueGeneration.current) return;
        if (action.type === 'start') {
          console.log(`[CUE] ACTION: START Pad ${action.padId}`);
          triggerPadStart(action.padId);
        } else {
          console.log(`[CUE] ACTION: STOP Pad ${action.padId}`);
          triggerPadStop(action.padId);
        }
      }, action.delay * 1000);
    });

    selectCue(idx + 1);
  }, [selectCue, triggerPadStart, triggerPadStop]);

  const totalPages = Math.max(1, Math.ceil(pads.length / padsPerPage));

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || showPageShortcuts) return;
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input, textarea, select'))) return;
      
      const key = e.key.toLowerCase();

      // Stop All shortcut
      if (key === 'escape') {
        cancelPadMove();
        handleStopAll();
        return;
      }

      if (!e.shiftKey && (e.key === pageShortcuts.previous || e.key === pageShortcuts.next)) {
        e.preventDefault();
        const step = e.key === pageShortcuts.next ? 1 : -1;
        setCurrentPage(page => Math.max(0, Math.min(totalPages - 1, page + step)));
        return;
      }

      if (reorderingRef.current) return;

      // Space key for GO button
      if (key === ' ' || key === 'spacebar') {
        e.preventDefault();
        handleGo();
        return;
      }

      // Only trigger pads on the current page for better bank behavior
      const pageStart = currentPage * padsPerPage;
      const pageEnd = pageStart + padsPerPage;
      const pad = padsRef.current.slice(pageStart, pageEnd).find(p => p.keybind.toLowerCase() === key);
      if (pad) {
        heldPadKeys.current.set(e.code || key, pad.id);
        triggerPadStart(pad.id);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const key = e.code || e.key.toLowerCase();
      const padId = heldPadKeys.current.get(key);
      if (padId !== undefined) {
        heldPadKeys.current.delete(key);
        triggerPadStop(padId);
      }
    };
    const releaseHeldPads = () => {
      heldPadKeys.current.forEach(triggerPadStop);
      heldPadKeys.current.clear();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', releaseHeldPads);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', releaseHeldPads);
    };
  }, [triggerPadStart, triggerPadStop, handleGo, handleStopAll, currentPage, padsPerPage, pageShortcuts, showPageShortcuts, totalPages]);

  const addPadToCue = (padId: number) => {
    const pad = pads.find(p => p.id === padId);
    if (!pad) return;

    const newCue: Cue = {
      id: Math.random().toString(36).substr(2, 9),
      label: pad.name || `Pad ${padId + 1}`,
      notes: '',
      actions: [{ id: Math.random().toString(36).substr(2, 9), padId, type: 'start', delay: 0 }]
    };

    setCues(prev => [...prev, newCue]);
  };

  const [recordingPadId, setRecordingPadId] = useState<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const startRecording = async (padId: number) => {
    if (mediaRecorderRef.current?.state === 'recording') return;

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: recordingAudioConstraints });
      const activeStream = stream;
      const { recorder: mediaRecorder, mimeType, extension } = createAudioRecorder(activeStream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
        const file = new File([audioBlob], `REC_${new Date().toISOString().slice(11,19)}.${extension}`, { type: mimeType });
        handleFileLoad(padId, file);
        activeStream.getTracks().forEach(track => track.stop());
        mediaRecorderRef.current = null;
        setRecordingPadId(null);
      };

      mediaRecorder.start();
      setRecordingPadId(padId);
    } catch (err) {
      stream?.getTracks().forEach(track => track.stop());
      mediaRecorderRef.current = null;
      console.error('Mic access denied:', err);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording' && recordingPadId !== null) {
      mediaRecorderRef.current.stop();
    }
  };

  useEffect(() => {
    setCurrentPage(page => Math.min(page, totalPages - 1));
  }, [totalPages]);

  useEffect(() => {
    const bar = pageBarRef.current;
    const button = bar?.children[currentPage] as HTMLElement | undefined;
    if (!bar || !button) return;
    const left = button.offsetLeft;
    const right = left + button.offsetWidth;
    if (left < bar.scrollLeft) bar.scrollLeft = left;
    else if (right > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = right - bar.clientWidth;
  }, [currentPage, totalPages]);

  return (
    <div className="fixed inset-0 bg-[#0f0f12] text-white flex flex-col p-1.5 md:p-4 pb-2 md:pb-4 font-sans overflow-hidden select-none">
      <div className="flex justify-between items-center mb-1.5 md:mb-4 shrink-0 gap-2 xl:gap-4 bg-[#16161a] p-1.5 md:px-4 md:py-2 rounded-xl md:rounded-2xl border border-[#3f3f46]/30 flex-wrap">
        <div className="text-[16px] md:text-2xl font-bold tracking-tighter text-[#f59e8b] px-1 md:pr-4 md:border-r border-[#3f3f46]/50 whitespace-nowrap">CuePlay</div>
        
        <div ref={pageBarRef} className="relative flex items-center gap-1.2 bg-[#0a0a0c] p-1 rounded-xl border border-[#3f3f46]/40 flex-nowrap min-w-24 max-w-[min(300px,100%)] overflow-x-auto custom-scrollbar no-scrollbar">
          {Array.from({ length: totalPages }).map((_, i) => (
            <button 
              key={i}
              onClick={() => setCurrentPage(i)}
              aria-current={currentPage === i ? 'page' : undefined}
              className={`min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 px-3 md:px-4 py-1.5 text-[10px] md:text-xs font-bold rounded-lg transition-all flex-shrink-0 ${currentPage === i ? 'bg-[#8ab4f8] text-black shadow-[0_0_15px_rgba(138,180,248,0.3)]' : 'text-[#718096] hover:text-white hover:bg-[#16161a]'}`}
            >
              P{i + 1}
            </button>
          ))}
        </div>

        <div className="flex-1 flex items-center justify-center gap-4 min-w-fit">
            <button 
              onClick={handleGo}
              disabled={isLoading || isSaving || isReordering || cues.length === 0 || runEnded}
              className={`flex items-center gap-3 px-8 py-2 rounded-xl border transition-all active:scale-95 group relative overflow-hidden
                ${!isLoading && !isSaving && !isReordering && cues.length > 0 && !runEnded
                  ? 'bg-[#f59e8b] text-black border-white/20 shadow-[0_0_20px_rgba(245,158,139,0.3)] hover:brightness-110' 
                  : 'bg-[#1a1a1e] text-[#3f3f46] border-[#3f3f46]/20 opacity-50 cursor-not-allowed'}
              `}
            >
              <div className="flex flex-col items-center">
                <span className="text-2xl font-black italic tracking-tighter leading-none">{runEnded ? '終了' : 'GO'}</span>
                <span className="text-[7px] font-bold tracking-[0.2em] opacity-60 uppercase">Space</span>
              </div>
              <div className={`w-2 h-2 rounded-full ${cues.length > 0 ? 'bg-black/30' : 'bg-[#3f3f46]'} group-hover:scale-125 transition-transform`} />
            </button>
        </div>

        <div className="flex items-center gap-2 pr-2">
          <button 
            onClick={handleStopAll}
            className="flex items-center gap-2 bg-[#202026] hover:bg-neutral-800 text-[#718096] hover:text-white border border-[#3f3f46] px-3 md:px-4 py-1.5 min-h-11 lg:min-h-0 rounded-xl transition-all group shrink-0"
            title="すべて停止"
          >
            <StopCircle size={18} className="group-hover:scale-110 transition-transform" />
            <span className="hidden lg:inline text-[11px] font-bold">全停止</span>
          </button>
          
          <button 
            onClick={() => setShowClearConfirm(true)}
            className="flex items-center justify-center bg-[#202026] hover:bg-red-500/10 text-[#718096] hover:text-red-500 border border-[#3f3f46] hover:border-red-500/30 px-3 md:px-4 py-1.5 min-h-11 lg:min-h-0 rounded-xl transition-all group shrink-0"
            title="クリア"
          >
            <Trash2 size={18} className="group-hover:rotate-12 transition-transform" />
            <span className="hidden lg:inline text-[11px] font-bold ml-1">消去</span>
          </button>
        </div>

        <div className="flex w-full flex-wrap justify-end gap-2 items-center pt-1 border-t border-l-0 border-[#3f3f46]/50 lg:w-auto lg:justify-start lg:pt-0 lg:pl-2 lg:border-t-0 lg:border-l">
          <button type="button" onClick={toggleReordering} disabled={!isReordering && (isLoading || isSaving || recordingPadId !== null)}
            aria-pressed={isReordering}
            onKeyDown={(event) => { if (event.key === ' ') event.stopPropagation(); }}
            className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-[#3f3f46]/40 bg-[#0a0a0c] px-2 text-[11px] font-bold text-[#a1a1aa] hover:text-white focus-visible:outline-2 focus-visible:outline-[#8ab4f8] aria-pressed:border-[#8ab4f8] aria-pressed:text-[#8ab4f8] disabled:opacity-40 lg:min-h-9">
            <ArrowLeftRight size={14} aria-hidden="true" />
            {isReordering ? '並び替え完了' : '並び替え'}
          </button>
          <button type="button" onClick={() => setShowPageShortcuts(true)} className="flex items-center justify-center bg-[#0a0a0c] hover:bg-[#16161a] border border-[#3f3f46]/40 w-11 h-11 lg:w-9 lg:h-9 rounded-xl transition-all text-[#718096] hover:text-white" title="ページ切り替えキー" aria-label="ページ切り替えキー">
            <Keyboard size={18} aria-hidden="true" />
          </button>
          <button onClick={() => setShowTour(true)} className="flex items-center justify-center bg-[#0a0a0c] hover:bg-[#16161a] border border-[#3f3f46]/40 w-11 h-11 lg:w-9 lg:h-9 rounded-xl transition-all text-[#718096] hover:text-white" title="ヘルプ">
            <HelpCircle size={18} />
          </button>
          <label className="tour-load-btn flex items-center gap-2 bg-[#0a0a0c] hover:bg-[#16161a] border border-[#3f3f46]/40 px-4 py-2 min-h-11 lg:min-h-0 rounded-xl text-[11px] font-bold transition-all text-[#718096] hover:text-white cursor-pointer group" title="プロジェクト読込">
            <FolderOpen size={16} className={`group-hover:scale-110 transition-transform ${isLoading ? 'animate-pulse text-[#8ab4f8]' : ''}`} />
            <span className="hidden lg:inline uppercase italic font-black">{isLoading ? 'LOADING...' : 'LOAD'}</span>
            <input type="file" accept=".json" className="hidden" onChange={handleLoadProject} disabled={isLoading || isSaving || recordingPadId !== null} />
          </label>
          <button onClick={handleSaveProject} disabled={isLoading || isSaving} className="flex items-center gap-2 bg-[#0a0a0c] hover:bg-[#16161a] border border-[#3f3f46]/40 px-4 py-2 min-h-11 lg:min-h-0 rounded-xl text-[11px] font-bold transition-all text-[#718096] hover:text-white group flex-shrink-0" title="プロジェクト保存">
            <Download size={16} className={`group-hover:scale-110 transition-transform ${isSaving ? 'animate-bounce text-[#8ab4f8]' : ''}`} />
            <span className="hidden lg:inline uppercase italic font-black whitespace-nowrap">{isSaving ? 'SAVING...' : 'SAVE'}</span>
          </button>
        </div>
      </div>

      <div className="lg:hidden flex bg-[#0a0a0c] p-1 rounded-xl border border-[#3f3f46]/40 w-full mb-1 shrink-0">
        <button 
          onClick={() => setMobileTab('pads')}
          className={`flex-1 min-h-11 py-1 md:py-1.5 text-[10px] font-bold rounded-lg transition-all ${mobileTab === 'pads' ? 'bg-[#8ab4f8] text-black' : 'text-[#718096]'}`}
        >
          PADS
        </button>
        <button 
          onClick={() => setMobileTab('mixer')}
          className={`flex-1 min-h-11 py-1 md:py-1.5 text-[10px] font-bold rounded-lg transition-all ${mobileTab === 'mixer' ? 'bg-[#8ab4f8] text-black' : 'text-[#718096]'}`}
        >
          MIXER
        </button>
        <button 
          onClick={() => setMobileTab('master')}
          className={`flex-1 min-h-11 py-1 md:py-1.5 text-[10px] font-bold rounded-lg transition-all ${mobileTab === 'master' ? 'bg-[#f59e8b] text-black' : 'text-[#718096]'}`}
        >
          MASTER
        </button>
        <button 
          onClick={() => setMobileTab('cues')}
          className={`flex-1 min-h-11 py-1 md:py-1.5 text-[10px] font-bold rounded-lg transition-all ${mobileTab === 'cues' ? 'bg-[#a78bfa] text-black' : 'text-[#718096]'}`}
        >
          CUES
        </button>
      </div>

      {isReordering && (
        <div role="status" className="mb-1 shrink-0 rounded-lg border border-[#8ab4f8]/30 bg-[#16161a] px-2 py-1 text-xs text-[#a1a1aa]">
          <span className="font-bold text-[#8ab4f8]">並び替え中・再生操作オフ</span>
          {'　'}{moveStatus || 'パッドをドラッグ、または移動元と移動先を選択。'}
        </div>
      )}

      {recovery && (
        <div className="mb-1 flex shrink-0 flex-wrap items-center justify-between gap-1 rounded-lg border border-[#8ab4f8]/40 bg-[#16161a] px-2 py-1 text-xs">
          <span>自動バックアップ {new Date(recovery.savedAt).toLocaleString('ja-JP')}</span>
          <div className="flex gap-1">
            <button type="button" disabled={isLoading || isSaving || recordingPadId !== null} className="min-h-9 rounded-lg px-2 text-[#a1a1aa] disabled:opacity-40"
              onKeyDown={event => { if (event.key === ' ') event.stopPropagation(); }}
              onClick={() => setRecovery(undefined)}>今回は使わない</button>
            <button type="button" disabled={isLoading || isSaving || recordingPadId !== null} className="min-h-9 rounded-lg bg-[#8ab4f8] px-2 font-bold text-black disabled:opacity-40"
              onKeyDown={event => { if (event.key === ' ') event.stopPropagation(); }}
              onClick={async () => {
                if (backupRevision && !window.confirm('現在のプロジェクトをバックアップで置き換えますか？')) return;
                if (await loadProject(recovery.file)) setRecovery(undefined);
              }}>復旧する</button>
          </div>
        </div>
      )}

      {projectNotice && (
        <div role="alert" className="mb-1 shrink-0 rounded-lg border border-[#f59e8b]/40 bg-[#16161a] px-3 py-2 text-xs text-[#f59e8b]">
          <div className="flex items-center justify-between gap-2">
            <span>{projectNotice.title}</span>
            <button type="button" aria-label="通知を閉じる" onClick={() => setProjectNotice(null)}
              onKeyDown={event => { if (event.key === ' ') event.stopPropagation(); }}
              className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-[#202026]">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          {projectNotice.failed && (
            <ul className="max-h-24 overflow-y-auto break-all">
              {projectNotice.failed.map((name, index) => <li key={index}>{name}</li>)}
            </ul>
          )}
        </div>
      )}

      <div ref={workspaceRef} className="flex-1 min-h-0 flex flex-col lg:flex-row items-start lg:items-stretch gap-2 overflow-auto custom-scrollbar">
        
        {/* Left Column (Pads + Channels) */}
        <div style={{ minWidth: minPadAreaWidth }} className={`w-full lg:w-auto flex-1 flex flex-col gap-2 min-h-min ${mobileTab === 'pads' || mobileTab === 'mixer' ? 'flex' : 'hidden lg:flex'}`}>
          
          {/* Pads Section */}
          <div className={`tour-pads flex-1 flex flex-col gap-2 min-w-0 min-h-min ${mobileTab !== 'pads' ? 'hidden lg:flex' : 'flex'}`}>
            <div 
              className="flex-1 grid grid-rows-[repeat(3,minmax(7rem,1fr))] md:grid-rows-[repeat(3,minmax(6rem,1fr))] gap-1 md:gap-2 pr-1"
              style={{ gridTemplateColumns: `repeat(${visibleCols}, minmax(0, 1fr))` }}
            >
              {pads.slice(currentPage * padsPerPage, (currentPage + 1) * padsPerPage).map((pad) => (
                <Pad 
                  key={`${isReordering}-${pad.id}`}
                  pad={pad}
                  isRecording={recordingPadId === pad.id}
                  onPointerDown={handlePadPointerDown}
                  onPointerUp={handlePadPointerUpOrLeave}
                  onSettingsClick={setSettingsPadId}
                  onFileLoad={handleFileLoad}
                  onDragOver={handleDragOver}
                  onDrop={handleDrop}
                  onStartRecording={startRecording}
                  onStopRecording={stopRecording}
                  onAddToCue={addPadToCue}
                  isReordering={isReordering}
                  moveSource={moveSource}
                  moveDisabled={isLoading || isSaving}
                  onSelectMove={(id) => {
                    setMoveSource(id === moveSource ? null : id);
                    setMoveStatus(id === moveSource ? '' : '移動先のパッドを選んでください。');
                  }}
                  onSwap={swapPads}
                />
              ))}
            </div>
          </div>

          {/* Channels Section */}
          <div 
            ref={mixerRef}
            className={`tour-channels grid gap-1.5 md:gap-2 flex-1 min-h-[18rem] md:min-h-[21rem] lg:min-h-[23rem] shrink-0 ${mobileTab !== 'mixer' ? 'hidden lg:grid' : 'grid'}`}
            style={{ gridTemplateColumns: `repeat(${visibleCols}, minmax(0, 1fr))` }}
          >
            {channels.slice(0, visibleCols).map((channel) => (
              <div key={channel.id} className="flex flex-col bg-[#16161a] rounded-xl p-1 md:p-1.5 items-center h-full shadow-lg border border-white/5 relative group/channel">
                <div className="w-full flex gap-0.5 md:gap-1 h-6 md:h-7 mb-1 md:mb-1.5 shrink-0">
                  <button 
                    onClick={() => setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, mute: !c.mute } : c))} 
                    className={`flex-1 h-full min-w-0 rounded flex items-center justify-center text-[9px] md:text-[10px] font-bold ${channel.mute ? 'bg-red-500/20 text-red-500 border border-red-500/50' : 'bg-[#202026] text-[#718096] hover:text-[#a1a1aa]'}`}
                  >
                    M
                  </button>
                  <button 
                    onClick={() => setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, solo: !c.solo } : c))} 
                    className={`flex-1 h-full min-w-0 rounded flex items-center justify-center text-[9px] md:text-[10px] font-bold ${channel.solo ? 'bg-yellow-500/20 text-yellow-500 border border-yellow-500/50' : 'bg-[#202026] text-[#718096] hover:text-[#a1a1aa]'}`}
                  >
                    S
                  </button>
                  <button onClick={() => setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, isLoop: !c.isLoop } : c))} className={`flex-1 h-full min-w-0 rounded flex items-center justify-center ${channel.isLoop ? 'text-[#8ab4f8] bg-[#8ab4f8]/10' : 'text-[#718096] bg-[#202026] hover:text-[#a1a1aa]'}`}>
                    <RefreshCw size={10} />
                  </button>
                </div>
                <div className="grid w-full flex-1 min-h-0 grid-cols-[minmax(0,1fr)_38px] gap-1">
                  <div className="min-w-0 flex justify-center h-full items-center gap-0.5">
                    <Fader 
                      defaultValue={50} 
                      value={channel.volume} 
                      onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, volume: v } : c));
                      }} 
                    />
                    <div className="h-full py-1 md:py-4 shrink-0">
                      <ChannelMeter engine={engine} channelId={channel.id} />
                    </div>
                  </div>
                    <div className="channel-knobs flex flex-col justify-between items-center h-full">
                      <Knob label="PAN" value={channel.pan} size={24} labelSize={8} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, pan: v } : c));
                      }} />
                      <Knob label="DEP" value={channel.depth} size={24} color="#8ab4f8" labelSize={8} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, depth: v } : c));
                      }} />
                      <Knob label="PIT" value={channel.pitch} size={24} color="#f59e8b" labelSize={8} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, pitch: v } : c));
                      }} />
                      <Knob label="HI" value={channel.high} size={24} labelSize={8} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, high: v } : c));
                      }} />
                      <Knob label="MID" value={channel.mid} size={24} labelSize={8} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, mid: v } : c));
                      }} />
                      <Knob label="LOW" value={channel.low} size={24} labelSize={8} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, low: v } : c));
                      }} />
                    </div>
                </div>
                <div className="w-full flex justify-center items-center mt-1 shrink-0">
                  <span className="text-[9px] font-mono text-[#8ab4f8] opacity-80">{formatVolume(channel.volume)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right Column (Cue List & Master Section) */}
        <div className={`w-full lg:w-[280px] xl:w-[320px] flex flex-col gap-2 shrink-0 min-h-0 lg:min-h-[30rem] ${mobileTab === 'cues' ? 'flex flex-1 lg:flex-none' : mobileTab === 'master' ? 'flex' : 'hidden lg:flex'}`}>
            
            {/* Extended Cue List */}
            <div className={`flex-1 bg-[#16161a] rounded-xl p-2 md:p-3 flex flex-col min-h-44 lg:min-h-[9rem] border border-white/5 shadow-2xl overflow-hidden ${mobileTab === 'master' ? 'hidden lg:flex' : 'flex'}`}>
               <div className="flex items-center justify-between mb-3 shrink-0">
                 <div className="flex flex-col">
                   <span className="text-[10px] font-black italic tracking-widest text-[#f59e8b] uppercase">Cue List</span>
                   <span className="text-[10px] font-mono text-[#a1a1aa]">{runEnded ? '最終キュー実行済み' : cues.length ? `次のキュー ${currentCueIdx + 1} / ${cues.length}` : '0件'}</span>
                 </div>
                 {runEnded && (
                   <button type="button" onClick={() => selectCue(0)}
                     onKeyDown={event => { if (event.key === ' ') event.stopPropagation(); }}
                     className="rounded-lg px-2 py-2 text-xs text-[#f59e8b] hover:bg-[#202026]">先頭に戻る</button>
                 )}
               </div>

               <CueRows
                 cues={cues}
                 currentIndex={currentCueIdx}
                 onSelect={selectCue}
                 onRename={(id, label) => setCues(prev => prev.map(cue => cue.id === id ? { ...cue, label } : cue))}
                 onRemove={index => {
                   const next = cues.filter((_, i) => i !== index);
                   cuesRef.current = next;
                   setCues(next);
                   if (runEnded) selectCue(next.length);
                   else if (index < currentCueIdx) selectCue(currentCueIdx - 1);
                   else if (index === currentCueIdx && index === next.length) selectCue(Math.max(0, index - 1));
                 }}
                 onMove={moveCue}
               />

               <div className="mt-3 pt-3 border-t border-white/5 flex gap-2 shrink-0 lg:hidden">
                 <button 
                   onClick={handleGo}
                   disabled={isLoading || isSaving || isReordering || cues.length === 0 || runEnded}
                   className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl border transition-all active:scale-95 group relative overflow-hidden text-sm font-black italic tracking-wider
                     ${!isLoading && !isSaving && !isReordering && cues.length > 0 && !runEnded
                       ? 'bg-[#f59e8b] text-black border-white/20 shadow-[0_0_15px_rgba(245,158,139,0.3)] hover:brightness-110' 
                       : 'bg-[#1a1a1e] text-[#3f3f46] border-[#3f3f46]/20 opacity-50 cursor-not-allowed'}
                   `}
                 >
                   {runEnded ? '終了' : 'GO !'}
                 </button>
                 <button onClick={handleStopAll} className="aspect-square flex items-center justify-center p-2 rounded-xl bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white transition-all border border-red-500/20" title="Stop All">
                   <StopCircle size={18} />
                 </button>
               </div>
            </div>

            {/* Reorganized Master Section: Vertical orientation for better narrow fit */}
            <div className={`tour-master bg-[#16161a] rounded-xl p-3 border border-white/5 flex flex-col gap-3 shadow-xl shrink-0 ${mobileTab === 'cues' ? 'hidden lg:flex' : 'flex'}`}>
               <div className="flex items-center justify-between mb-1">
                 <span className="text-[9px] font-bold text-[#718096] tracking-widest uppercase">Master Output</span>
                 <span className="text-[9px] font-mono text-[#f59e8b]">{formatVolume(master.volume)} dB</span>
               </div>
               
               <div className="flex gap-3 h-[280px]">
                  {/* Master Fader (Left side of section) */}
                  <div className="w-16 md:w-20 bg-[#0a0a0c] rounded-xl border border-[#3f3f46]/20 p-2 flex flex-row items-center gap-2 shrink-0">
                    <div className="flex-1 h-full">
                      <Fader value={master.volume} onChange={(v) => setMaster(prev => ({ ...prev, volume: v }))} color="#f59e8b" />
                    </div>
                    <MasterMeter engine={engine} />
                  </div>

                  {/* Master FX and EQ (Right side of section) */}
                  <div className="flex-1 flex flex-col gap-2 md:gap-3 min-w-0">
                    <div className="grid grid-cols-2 gap-1.5 md:gap-2">
                      {(Object.entries(master.effects) as [keyof typeof master.effects, typeof master.effects.reverb][]).map(([key, fx]) => {
                        const isOn = fx.amount > 0;
                        return (
                          <div key={key} className={`flex flex-col items-center justify-center p-2 rounded-lg border border-[#3f3f46]/20 transition-colors ${isOn ? 'bg-[#8ab4f8]/5 border-[#8ab4f8]/20' : 'bg-[#0a0a0c]'}`}>
                            <span className={`text-[8px] md:text-[10px] font-bold uppercase mb-1 md:mb-2 ${isOn ? 'text-[#8ab4f8]' : 'text-[#718096]'}`}>{String(key).slice(0,3)}</span>
                            <Knob 
                              value={fx.amount} 
                              size={28}
                              defaultValue={0}
                              color={isOn ? "#8ab4f8" : "#3f3f46"} 
                              onChange={(v) => setMaster(prev => ({ ...prev, effects: { ...prev.effects, [key]: { ...fx, amount: v, on: v > 0 } } }))} 
                            />
                          </div>
                        );
                      })}
                    </div>
                    
                    <div className="master-eq flex-1 grid grid-cols-4 items-center gap-1 md:gap-2 px-1 py-2 border-t border-white/5">
                       <Knob label="HI" value={master.high} size={30} labelSize={9} onChange={v => setMaster(p=>({...p, high:v}))} />
                       <Knob label="MID" value={master.mid} size={30} labelSize={9} onChange={v => setMaster(p=>({...p, mid:v}))} />
                       <Knob label="LOW" value={master.low} size={30} labelSize={9} onChange={v => setMaster(p=>({...p, low:v}))} />
                       <Knob label="PAN" value={master.pan} size={30} labelSize={9} onChange={v => setMaster(p=>({...p, pan:v}))} />
                    </div>
                  </div>
               </div>
            </div>

        </div>
      </div>

      {showPageShortcuts && <PageShortcutsModal value={pageShortcuts} onClose={() => setShowPageShortcuts(false)} onSave={(value) => {
        setPageShortcuts(value);
        return savePageShortcuts(value);
      }} />}

      {settingsPadId !== null && (
        <PadSettingsModal
          pad={pads.find(p => p.id === settingsPadId)!}
          onClose={() => setSettingsPadId(null)}
          onRecord={(file: File) => handleFileLoad(settingsPadId, file)}
          onUpdate={(updates) => {
            setPads(prev => prev.map(p => p.id === settingsPadId ? { ...p, ...updates } : p));
            markBackup();
          }}
          onClear={() => {
            engine.stopPad(settingsPadId);
            const url = padsRef.current.find(pad => pad.id === settingsPadId)?.audioUrl;
            if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
            setPads(prev => prev.map(p => p.id === settingsPadId ? { ...p, buffer: null, name: '', memo: '', trimStart: 0, trimEnd: 0, isPlaying: false, progress: 0, audioUrl: null } : p));
            markBackup();
            setSettingsPadId(null);
          }}
        />
      )}

      {showTour && <AboutModal onClose={() => setShowTour(false)} onStartTour={() => setTimeout(() => setRunTour(true), 300)} />}
      
      <Joyride
        steps={[
          { target: '.tour-load-btn', content: 'オーディオファイル(.mp3/.wav等)をこのLOADボタンから、または各パッドに直接ドラッグ＆ドロップして読み込めます。', skipBeacon: false },
          { target: '.tour-pads', content: '左側には最大120個のオーディオパッドが並びます（PAGE切り替え可）。タップやキーボードで音を鳴らしてみましょう。右上の歯車アイコンから詳細なパッド設定も可能です。', skipBeacon: true },
          { target: '.tour-channels', content: 'ミキサーセクションで、各チャンネルのボリュームやEQ、PAN（左右の定位）を細かく設定できます。なお、PANなどのツマミ（円形のコントローラー）は、上下にドラッグすることで値を変更できます。', skipBeacon: true },
          { target: '.tour-master', content: 'マスターセクションで全体の音量やDelay/Reverbなどの主要エフェクトをかけ、最終的なサウンドを仕上げます！ここにあるエフェクトの各種ツマミも、同様に上下にドラッグして操作します。', skipBeacon: true },
        ]}
        run={runTour}
        continuous={true}
        locale={{ back: '戻る', close: '閉じる', last: '完了', next: '次へ', skip: 'スキップ' }}
        onEvent={(data: any) => {
          if ([STATUS.FINISHED, STATUS.SKIPPED].includes(data.status as any)) {
            setRunTour(false);
          }
          if (data.type === EVENTS.STEP_BEFORE) {
            if (data.index === 1) setMobileTab('pads');
            if (data.index === 2) setMobileTab('mixer');
            if (data.index === 3) setMobileTab('master');
          }
        }}
        options={{
          zIndex: 10000,
          primaryColor: '#f59e8b',
          arrowColor: '#16161a',
          overlayColor: 'rgba(0, 0, 0, 0.7)',
          showProgress: true,
          overlayClickAction: false,
          buttons: ['back', 'skip', 'primary']
        }}
        styles={{
          tooltip: {
            backgroundColor: '#16161a',
            border: '1px solid #3f3f46',
            borderRadius: '12px',
            padding: '24px',
          },
          tooltipContainer: {
            textAlign: 'left'
          },
          tooltipTitle: {
            color: '#ffffff',
            fontWeight: 'bold',
            marginBottom: '8px'
          },
          tooltipContent: {
            padding: '0 0 16px',
            color: '#e4e4e7',
            fontSize: '14px',
            lineHeight: '1.6'
          },
          buttonPrimary: {
            backgroundImage: 'linear-gradient(to right, #f59e8b, #a78bfa)',
            backgroundColor: 'transparent',
            color: '#16161a',
            fontWeight: 'bold',
            borderRadius: '8px',
            padding: '10px 20px',
            border: 'none',
          },
          buttonBack: {
            color: '#a1a1aa',
            marginRight: '12px'
          },
          buttonSkip: {
            color: '#a1a1aa',
            fontSize: '14px'
          },
          spotlight: {
            fill: 'transparent'
          },
          beaconInner: {
            backgroundColor: '#f59e8b'
          },
          beaconOuter: {
            borderColor: '#f59e8b',
            backgroundColor: 'rgba(245, 158, 139, 0.2)'
          }
        }}
      />

      {showClearConfirm && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[60] p-4">
          <div className="bg-[#16161a] border border-red-500/30 rounded-xl w-full max-w-sm flex flex-col shadow-2xl p-6">
            <h2 className="text-xl font-bold text-white mb-2">すべてのパッドを消去しますか？</h2>
            <p className="text-[#a1a1aa] text-sm mb-6">読み込まれているすべての音源を削除し、パッド設定をリセットします。この操作は取り消せません。</p>
            <div className="flex gap-4">
              <button 
                onClick={() => setShowClearConfirm(false)}
                className="flex-1 py-2.5 rounded-lg text-sm font-bold text-[#a1a1aa] bg-[#202026] hover:bg-[#3f3f46] transition-colors"
              >
                キャンセル
              </button>
              <button 
                onClick={handleClearAll}
                className="flex-1 py-2.5 rounded-lg text-sm font-bold text-white bg-red-500 hover:bg-red-600 transition-colors shadow-[0_0_15px_rgba(239,68,68,0.2)]"
              >
                すべて消去
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
