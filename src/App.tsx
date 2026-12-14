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
import { ChannelState, PadState, MasterState, Cue } from './types';

import { Pad } from './components/Pad';
import { MasterMeter } from './components/MasterMeter';
import { ChannelMeter } from './components/ChannelMeter';
import { PageShortcutsModal } from './components/PageShortcutsModal';
import { readPageShortcuts, savePageShortcuts } from './pageShortcuts';

const engine = new AudioEngine();

const keyRows = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '[', ']'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', "'", '\\']
];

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

  // Layout logic for dynamic columns
  const [visibleCols, setVisibleCols] = useState(6);
  useEffect(() => {
    const updateCols = () => {
      const w = window.innerWidth;
      if (w >= 1536) setVisibleCols(10);
      else if (w >= 1280) setVisibleCols(8);
      else if (w >= 1024) setVisibleCols(6); // Tablet landscape
      else if (w >= 768) setVisibleCols(6); // Tablet portrait - 6 fits fine as pads
      else setVisibleCols(4); // Mobile landscape / larger mobile
    };
    updateCols();
    window.addEventListener('resize', updateCols);
    return () => window.removeEventListener('resize', updateCols);
  }, []);

  const padsPerPage = visibleCols * 3;

  const [channels, setChannels] = useState<ChannelState[]>(Array(12).fill(0).map((_, i) => ({
    id: i, volume: 50, pan: 50, depth: 50, pitch: 50, high: 50, mid: 50, low: 50, isLoop: false, mute: false, solo: false
  })));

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

  const [pads, setPads] = useState<PadState[]>(Array(120).fill(0).map((_, i) => ({
    id: i, channelId: i % 12, name: '', memo: '', audioUrl: null, buffer: null,
    isPlaying: false, progress: 0, volume: 50, pitch: 50, isLoop: false, trimStart: 0, trimEnd: 0, duration: 0,
    fadeIn: 0, fadeOut: 0, playMode: 'toggle', exclusive: false, polyMode: 'column', keybind: '',
    mute: false, solo: false
  })));

  const [cues, setCues] = useState<Cue[]>([]);
  const [currentCueIdx, setCurrentCueIdx] = useState(0);

  // Update keybinds and channel mapping when columns change
  useEffect(() => {
    setPads(prev => assignPadSlots(prev, visibleCols));
  }, [visibleCols]);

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
    try {
      const buffer = await engine.loadAudio(file);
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
    } catch (e) {
      console.error("Failed to load audio", e);
    }
  };

  const triggerPadStart = React.useCallback((padId: number) => {
    if (reorderingRef.current) return;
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

  const handleSaveProject = async () => {
    setIsSaving(true);
    try {
      const serializedPads = await Promise.all(pads.map(async pad => {
        const { buffer, isPlaying, progress, ...rest } = pad;
        let base64Data = null;
        if (rest.audioUrl && rest.audioUrl.startsWith('blob:')) {
          try {
            const res = await fetch(rest.audioUrl);
            const blob = await res.blob();
            base64Data = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(reader.result as string);
              reader.readAsDataURL(blob);
            });
          } catch (e) {
            console.error('Failed to encode audio for pad ' + pad.id, e);
          }
        }
        return { ...rest, audioData: base64Data };
      }));
      const project = {
        channels,
        master,
        pads: serializedPads,
        cues
      };
      const blob = new Blob([JSON.stringify(project)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'cueplay-project.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch(err) {
      console.error("Save failed", err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadProject = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsLoading(true);
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const project = JSON.parse(event.target?.result as string) as any;
        if (
          !project ||
          !Array.isArray(project.channels) ||
          !Array.isArray(project.pads) ||
          !project.master ||
          typeof project.master !== 'object'
        ) {
          throw new Error('Invalid CuePlay project file.');
        }

        demoLoadGeneration.current++;
        engine.stopAll();
        heldPadKeys.current.clear();
        padsRef.current.forEach((pad) => {
          if (pad.audioUrl?.startsWith('blob:')) URL.revokeObjectURL(pad.audioUrl);
        });

        setChannels(prev => prev.map(c => {
          const loadedChannel = project.channels.find((lc: any) => lc.id === c.id);
          if (loadedChannel) {
            return { ...c, ...loadedChannel };
          }
          return c;
        }));
        
        const loadedMaster = project.master;
        if (loadedMaster.effect !== undefined) {
          setMaster({
            volume: loadedMaster.volume ?? 50,
            pan: loadedMaster.pan ?? 50,
            high: loadedMaster.high ?? 50,
            mid: loadedMaster.mid ?? 50,
            low: loadedMaster.low ?? 50,
            effects: {
              reverb: { on: loadedMaster.effect === 'reverb', amount: loadedMaster.effect === 'reverb' ? loadedMaster.effectAmount : 0 },
              delay: { on: loadedMaster.effect === 'delay', amount: loadedMaster.effect === 'delay' ? loadedMaster.effectAmount : 0 },
              radio: { on: loadedMaster.effect === 'radio', amount: loadedMaster.effect === 'radio' ? loadedMaster.effectAmount : 0 },
              muffle: { on: loadedMaster.effect === 'muffle', amount: loadedMaster.effect === 'muffle' ? loadedMaster.effectAmount : 0 },
            }
          });
        } else {
          if (loadedMaster.effects) {
            for (const fx of ['reverb', 'delay', 'radio', 'muffle']) {
              if (loadedMaster.effects[fx]) {
                if (!loadedMaster.effects[fx].on) {
                  loadedMaster.effects[fx].amount = 0;
                } else if (loadedMaster.effects[fx].amount === 0) {
                  loadedMaster.effects[fx].on = false;
                }
              }
            }
          }
          setMaster(loadedMaster);
        }

        // Restore the cue list as part of the project state.
        // Older project files do not contain cues, so treat them as empty.
        setCues(Array.isArray(project.cues) ? project.cues : []);
        setCurrentCueIdx(0);

        setMoveSource(null);
        const loadedById = new Map<number, Partial<PadState>>();
        for (const saved of project.pads) {
          if (saved && Number.isInteger(saved.id) && saved.id >= 0 && saved.id < padsRef.current.length) {
            loadedById.set(saved.id, saved);
          }
        }
        const padIds = [...loadedById.keys()];
        setPads(prev => {
          const currentById = new Map(prev.map(p => [p.id, p]));
          const missingIds = prev.map(p => p.id).filter(id => !loadedById.has(id)).sort((a, b) => a - b);
          return assignPadSlots([...padIds, ...missingIds].map(id => ({
            ...currentById.get(id)!,
            name: '',
            memo: '',
            ...loadedById.get(id),
            isPlaying: false,
            progress: 0,
            buffer: null,
            audioUrl: null,
          })), visibleCols);
        });

        // Load buffers asynchronously
        for (const lp of project.pads) {
          let buffer = null;
          let finalAudioUrl = lp.audioUrl && !lp.audioUrl.startsWith('blob:') ? lp.audioUrl : null;
          
          try {
            if (lp.audioData) {
              const res = await fetch(lp.audioData);
              const blob = await res.blob();
              finalAudioUrl = URL.createObjectURL(blob);
              buffer = await engine.loadAudio(new File([blob], lp.name || 'audio.webm')); 
            } else if (finalAudioUrl && finalAudioUrl.startsWith('http')) {
              buffer = await engine.loadAudioFromUrl(finalAudioUrl);
            }
          } catch (e) {
            console.error("Failed to load audio for pad", lp.id, e);
          }

          if (buffer || finalAudioUrl) {
            setPads(curr => curr.map(c => c.id === lp.id ? { ...c, audioUrl: finalAudioUrl, buffer } : c));
          }
        }
      } catch (err) {
        console.error("Failed to load project", err);
      } finally {
        setIsLoading(false);
      }
    };
    reader.readAsText(file);
    e.target.value = ''; // Reset input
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
    engine.stopAll();
    setPads(prev => prev.map(p => ({ ...p, isPlaying: false, progress: 0 })));
  }, []);

  const handleClearAll = () => {
    demoLoadGeneration.current++;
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
    setCurrentCueIdx(0);
    setShowClearConfirm(false);
  };

  // Keep refs for shortcut handlers to avoid stale state
  const cuesRef = React.useRef(cues);
  const currentCueIdxRef = React.useRef(currentCueIdx);

  useEffect(() => {
    cuesRef.current = cues;
  }, [cues]);

  useEffect(() => {
    currentCueIdxRef.current = currentCueIdx;
  }, [currentCueIdx]);

  const handleGo = React.useCallback(() => {
    if (reorderingRef.current) return;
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

    if (idx < list.length - 1) {
      setCurrentCueIdx(idx + 1);
    } else {
      setCurrentCueIdx(0);
      console.log(`[CUE] Reached end of list. Looping to start.`);
    }
  }, [triggerPadStart, triggerPadStop]);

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
      <div className="flex justify-between items-center mb-1.5 md:mb-4 shrink-0 gap-2 md:gap-4 bg-[#16161a] p-1.5 md:px-4 md:py-2 rounded-xl md:rounded-2xl border border-[#3f3f46]/30 overflow-visible lg:overflow-x-auto custom-scrollbar flex-wrap lg:flex-nowrap">
        <div className="text-[16px] md:text-2xl font-bold tracking-tighter text-[#f59e8b] px-1 md:pr-4 md:border-r border-[#3f3f46]/50 whitespace-nowrap">CuePlay</div>
        
        <div ref={pageBarRef} className="relative flex items-center gap-1.2 bg-[#0a0a0c] p-1 rounded-xl border border-[#3f3f46]/40 flex-nowrap shrink-0 max-w-[300px] overflow-x-auto custom-scrollbar no-scrollbar">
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

        <div className="flex-1 flex items-center justify-center gap-4">
            <button 
              onClick={handleGo}
              disabled={isReordering || cues.length === 0}
              className={`flex items-center gap-3 px-8 py-2 rounded-xl border transition-all active:scale-95 group relative overflow-hidden
                ${!isReordering && cues.length > 0
                  ? 'bg-[#f59e8b] text-black border-white/20 shadow-[0_0_20px_rgba(245,158,139,0.3)] hover:brightness-110' 
                  : 'bg-[#1a1a1e] text-[#3f3f46] border-[#3f3f46]/20 opacity-50 cursor-not-allowed'}
              `}
            >
              <div className="flex flex-col items-center">
                <span className="text-2xl font-black italic tracking-tighter leading-none">GO</span>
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

        <div className="flex w-full justify-end gap-2 items-center pt-1 border-t border-l-0 border-[#3f3f46]/50 lg:w-auto lg:justify-start lg:pt-0 lg:pl-4 lg:border-t-0 lg:border-l">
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
            <input type="file" accept=".json" className="hidden" onChange={handleLoadProject} disabled={isLoading || isSaving} />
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

      <div ref={workspaceRef} className="flex-1 min-h-0 flex flex-col lg:flex-row gap-2 overflow-y-auto custom-scrollbar">
        
        {/* Left Column (Pads + Channels) */}
        <div className={`flex-1 flex flex-col gap-2 min-w-0 min-h-min ${mobileTab === 'pads' || mobileTab === 'mixer' ? 'flex' : 'hidden lg:flex'}`}>
          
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
            className={`tour-channels grid gap-1.5 md:gap-2 flex-1 min-h-[16rem] md:min-h-[20rem] lg:min-h-[22rem] shrink-0 ${mobileTab !== 'mixer' ? 'hidden lg:grid' : 'grid'}`}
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
                <div className="flex w-full flex-1 min-h-0 gap-1 md:gap-2">
                  <div className="flex-1 flex justify-center h-full items-center gap-1">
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
                    <div className="flex flex-col justify-between items-center py-1 md:py-0 shrink-0 w-[36px] md:w-[44px] h-full">
                      <Knob label="PAN" value={channel.pan} size={20} labelSize={7} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, pan: v } : c));
                      }} />
                      <Knob label="DEP" value={channel.depth} size={20} color="#8ab4f8" labelSize={7} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, depth: v } : c));
                      }} />
                      <Knob label="PIT" value={channel.pitch} size={20} color="#f59e8b" labelSize={7} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, pitch: v } : c));
                      }} />
                      <Knob label="HI" value={channel.high} size={20} labelSize={7} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, high: v } : c));
                      }} />
                      <Knob label="MID" value={channel.mid} size={20} labelSize={7} onChange={(v) => {
                        setChannels(prev => prev.map(c => c.id === channel.id ? { ...c, mid: v } : c));
                      }} />
                      <Knob label="LOW" value={channel.low} size={20} labelSize={7} onChange={(v) => {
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
        <div className={`w-full lg:w-[280px] xl:w-[320px] flex flex-col gap-2 shrink-0 lg:min-h-[30rem] ${mobileTab === 'cues' || mobileTab === 'master' ? 'flex' : 'hidden lg:flex'}`}>
            
            {/* Extended Cue List */}
            <div className={`flex-1 bg-[#16161a] rounded-xl p-3 flex flex-col min-h-0 border border-white/5 shadow-2xl overflow-hidden ${mobileTab === 'master' ? 'hidden lg:flex' : 'flex'}`}>
               <div className="flex items-center justify-between mb-3 shrink-0">
                 <div className="flex flex-col">
                   <span className="text-[10px] font-black italic tracking-widest text-[#f59e8b] uppercase">Cue List</span>
                   <span className="text-[9px] font-mono text-[#718096] uppercase">{currentCueIdx + 1} / {cues.length || 0}</span>
                 </div>
               </div>

               <div className="flex-1 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
                 {cues.length === 0 ? (
                   <div className="h-full flex flex-col items-center justify-center text-center p-6 bg-[#0a0a0c] rounded-xl border border-dashed border-[#3f3f46]/30">
                     <HelpCircle size={24} className="text-[#3f3f46] mb-2 opacity-20" />
                     <p className="text-[10px] text-[#718096] leading-relaxed">右クリックまたは<br/>長押しでキューに追加</p>
                   </div>
                 ) : (
                   cues.map((cue, idx) => (
                     <div 
                       key={cue.id}
                       onClick={() => setCurrentCueIdx(idx)}
                       className={`group flex items-center gap-3 p-3 rounded-xl border transition-all cursor-pointer ${
                         idx === currentCueIdx 
                           ? 'bg-[#f59e8b]/10 border-[#f59e8b] shadow-[0_15px_30px_rgba(245,158,139,0.1)]' 
                           : 'bg-[#0a0a0c] border-[#3f3f46]/30 hover:border-[#718096]'
                       }`}
                     >
                       <div className={`text-[10px] font-mono w-6 h-6 flex items-center justify-center rounded-md border ${
                         idx === currentCueIdx ? 'bg-[#f59e8b] text-black border-[#f59e8b]' : 'bg-[#1a1a1e] text-[#718096] border-[#3f3f46]/30'
                       }`}>
                         {idx + 1}
                       </div>
                       <div className="flex-1 min-w-0">
                         <input 
                           type="text"
                           value={cue.label}
                           onChange={(e) => {
                             const newLabel = e.target.value;
                             setCues(prev => prev.map(c => c.id === cue.id ? { ...c, label: newLabel } : c));
                           }}
                           onClick={(e) => e.stopPropagation()}
                           className={`w-full bg-transparent border-none p-0 text-[11px] font-bold focus:ring-0 focus:outline-none transition-colors ${idx === currentCueIdx ? 'text-[#f59e8b]' : 'text-gray-300 hover:text-white'}`}
                         />
                       </div>
                       <button 
                         onClick={(e) => {
                           e.stopPropagation();
                           setCues(prev => prev.filter(c => c.id !== cue.id));
                           if (currentCueIdx >= idx && currentCueIdx > 0) setCurrentCueIdx(prev => prev - 1);
                         }}
                         type="button"
                         aria-label="キューを削除"
                         className="min-w-11 min-h-11 flex items-center justify-center opacity-0 group-hover:opacity-100 p-2 rounded-lg hover:bg-red-500/20 text-red-500 transition-all"
                       >
                         <Trash2 size={12} />
                       </button>
                     </div>
                   ))
                 )}
               </div>

               <div className="mt-3 pt-3 border-t border-white/5 flex gap-2 shrink-0 lg:hidden">
                 <button 
                   onClick={handleGo}
                   disabled={isReordering || cues.length === 0}
                   className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl border transition-all active:scale-95 group relative overflow-hidden text-sm font-black italic tracking-wider
                     ${!isReordering && cues.length > 0
                       ? 'bg-[#f59e8b] text-black border-white/20 shadow-[0_0_15px_rgba(245,158,139,0.3)] hover:brightness-110' 
                       : 'bg-[#1a1a1e] text-[#3f3f46] border-[#3f3f46]/20 opacity-50 cursor-not-allowed'}
                   `}
                 >
                   GO !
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
                              size={24} 
                              defaultValue={0}
                              color={isOn ? "#8ab4f8" : "#3f3f46"} 
                              onChange={(v) => setMaster(prev => ({ ...prev, effects: { ...prev.effects, [key]: { ...fx, amount: v, on: v > 0 } } }))} 
                            />
                          </div>
                        );
                      })}
                    </div>
                    
                    <div className="master-eq flex-1 grid grid-cols-4 items-center gap-1 md:gap-2 px-1 py-2 border-t border-white/5">
                       <Knob label="HI" value={master.high} size={28} labelSize={9} onChange={v => setMaster(p=>({...p, high:v}))} />
                       <Knob label="MID" value={master.mid} size={28} labelSize={9} onChange={v => setMaster(p=>({...p, mid:v}))} />
                       <Knob label="LOW" value={master.low} size={28} labelSize={9} onChange={v => setMaster(p=>({...p, low:v}))} />
                       <Knob label="PAN" value={master.pan} size={28} labelSize={9} onChange={v => setMaster(p=>({...p, pan:v}))} />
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
          }}
          onClear={() => {
            engine.stopPad(settingsPadId);
            setPads(prev => prev.map(p => p.id === settingsPadId ? { ...p, buffer: null, name: '', memo: '', trimStart: 0, trimEnd: 0, isPlaying: false, progress: 0, audioUrl: null } : p));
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
