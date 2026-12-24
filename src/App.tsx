import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bone,
  Clock,
  Crosshair,
  Download,
  Focus,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  PlayCircle,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import { Viewport3D, type Viewport3DHandle } from './components/Viewport3D';
import { BonesPanel } from './components/BonesPanel';
import { AnimationsPanel } from './components/AnimationsPanel';
import { AutoAnimationPanel } from './components/AutoAnimationPanel';
import { MotionLibraryPanel } from './components/MotionLibraryPanel';
import { TimelineDock } from './components/TimelineDock';
import type {
  AnimationPlaybackState,
  AutoAnimationState,
  AutoRigBoneCounts,
  BoneEulerDeg,
  LoadedModelSummary,
} from './types/rig';
import {
  DEFAULT_CATEGORIES,
  type AnimationOwner,
  type BoneMetaEntry,
  type EasingType,
  type ImportValidationResult,
  type LoopMode,
  type MotionKeyframe,
  type MotionMarker,
  type MotionRecord,
  type MotionSequence,
  type SequenceBlock,
} from './types/motion';
import { DEFAULT_AUTO_ANIMATION_STATE } from './lib/autoAnimation';
import {
  buildLibraryExportV2,
  downloadJSONFile,
  evaluateSequenceAtTime,
  getSequenceTotalDuration,
  mapTimeWithLoopMode,
  reflowSequenceBlocks,
  remapMotionToSkeleton,
  sampleMotionKeyframes,
  validateAndParseImportJSON,
} from './lib/motionMath';
import { buildAllPresetMotions } from './lib/motionPresets';
import {
  deleteMotionFromStorage,
  loadLibraryFromStorage,
  saveLibraryToStorage,
} from './lib/motionStorage';
import { classifyBoneRole } from './lib/skeletonFit';

type DesktopTab = 'bones' | 'animations' | 'auto';
type MobileTab = 'bones' | 'animations' | 'auto' | 'timeline';
type ClipsSubTab = 'glb' | 'library' | 'sequences';

interface EditorSnapshot {
  keyframes: MotionKeyframe[];
  markers: MotionMarker[];
  duration: number;
}

function makeDefaultSequence(): MotionSequence {
  const now = new Date().toISOString();
  return {
    id: `seq_default_${Date.now()}`,
    name: 'Mi secuencia',
    description: 'Combina varios movimientos en orden.',
    loopMode: 'once',
    blocks: [],
    createdAt: now,
    updatedAt: now,
  };
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function extractUsedBones(keyframes: MotionKeyframe[]): string[] {
  const set = new Set<string>();
  for (const kf of keyframes) {
    for (const id of Object.keys(kf.poses)) {
      set.add(id);
    }
  }
  return Array.from(set);
}

export default function App() {
  const viewportRef = useRef<Viewport3DHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [model, setModel] = useState<LoadedModelSummary>({
    fileName: 'Maniquí de prueba',
    isSample: true,
    bones: [],
    animations: [],
    meshCount: 0,
    hasSkinnedMesh: false,
  });
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const [showSkeleton, setShowSkeleton] = useState(true);
  const [selectedBoneId, setSelectedBoneId] = useState<string | null>(null);
  const [selectedRotation, setSelectedRotation] = useState<BoneEulerDeg>({
    x: 0,
    y: 0,
    z: 0,
  });
  const [modelTiltDeg, setModelTiltDeg] = useState(0);
  const [boneTiltsDeg, setBoneTiltsDeg] = useState<Record<string, number>>({});
  const [hasUnsavedRigEdits, setHasUnsavedRigEdits] = useState(false);
  const [isExportingGLB, setIsExportingGLB] = useState(false);
  const [lastExportedBoneCount, setLastExportedBoneCount] = useState<number | null>(null);

  const [desktopTab, setDesktopTab] = useState<DesktopTab>('bones');
  const [mobileTab, setMobileTab] = useState<MobileTab>('bones');
  const [clipsSubTab, setClipsSubTab] = useState<ClipsSubTab>('glb');
  const [timelineMode, setTimelineMode] = useState<'keyframes' | 'sequence'>('keyframes');
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [timelineCollapsed, setTimelineCollapsed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Control explícito de propiedad para evitar conflictos entre GLB / Auto / Manual
  const [animationOwner, setAnimationOwner] = useState<AnimationOwner>('none');

  const [animState, setAnimState] = useState<AnimationPlaybackState>({
    activeIndex: null,
    status: 'stopped',
    time: 0,
    duration: 0,
    speed: 1,
  });

  // Estado de la sección Animación automática
  const [autoAnimState, setAutoAnimState] = useState<AutoAnimationState>(
    DEFAULT_AUTO_ANIMATION_STATE
  );
  const [autoRigCounts, setAutoRigCounts] = useState<AutoRigBoneCounts | null>(null);

  // Estado del editor de movimiento actual
  const [activeMotionId, setActiveMotionId] = useState<string | null>(null);
  const [motionName, setMotionName] = useState('Mi movimiento');
  const [motionDuration, setMotionDuration] = useState(4);
  const [motionSpeed, setMotionSpeed] = useState(1);
  const [motionLoopMode, setMotionLoopMode] = useState<LoopMode>('once');
  const [motionDefaultEasing, setMotionDefaultEasing] = useState<EasingType>('easeInOut');
  const [motionCategory, setMotionCategory] = useState('Personalizados');
  const [motionDescription, setMotionDescription] = useState('');
  const [timelineTime, setTimelineTime] = useState(0);
  const [keyframes, setKeyframes] = useState<MotionKeyframe[]>([]);
  const [markers, setMarkers] = useState<MotionMarker[]>([]);
  const [isTimelinePlaying, setIsTimelinePlaying] = useState(false);
  const [selectedKeyframeIds, setSelectedKeyframeIds] = useState<string[]>([]);
  const [clipboardKeyframes, setClipboardKeyframes] = useState<MotionKeyframe[]>([]);
  const [undoStack, setUndoStack] = useState<EditorSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<EditorSnapshot[]>([]);
  const [saveBadge, setSaveBadge] = useState<string>('Guardar');

  // Estado de biblioteca e IndexedDB
  const [storageReady, setStorageReady] = useState(false);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [userMotions, setUserMotions] = useState<MotionRecord[]>([]);
  const [presetMotions, setPresetMotions] = useState<Array<MotionRecord & { missingRoles?: string[] }>>([]);
  const [categories, setCategories] = useState<string[]>([...DEFAULT_CATEGORIES]);
  const [sequences, setSequences] = useState<MotionSequence[]>([makeDefaultSequence()]);
  const [activeSequenceId, setActiveSequenceId] = useState<string | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  // Reproducción de secuencias
  const [isSequencePlaying, setIsSequencePlaying] = useState(false);
  const [sequencePlayMode, setSequencePlayMode] = useState<'full' | 'block'>('full');
  const [sequenceTime, setSequenceTime] = useState(0);

  // Captura de animación automática
  const [isCapturing, setIsCapturing] = useState(false);
  const [capturedMotion, setCapturedMotion] = useState<MotionRecord | null>(null);
  const [capturedFrameCount, setCapturedFrameCount] = useState(0);
  const [capturedDuration, setCapturedDuration] = useState(0);
  const captureFramesRef = useRef<MotionKeyframe[]>([]);
  const captureStartRef = useRef<number>(0);
  const captureLabelRef = useRef<string>('Movimiento capturado');
  const captureBoneMetaRef = useRef<Record<string, BoneMetaEntry>>({});

  // Confirmación de importación con conflictos (sin window.confirm)
  const [pendingImport, setPendingImport] = useState<{
    result: ImportValidationResult;
    conflicts: number;
  } | null>(null);

  // Refs para bucles RAF
  const keyframesRef = useRef(keyframes);
  keyframesRef.current = keyframes;
  const motionDurationRef = useRef(motionDuration);
  motionDurationRef.current = motionDuration;
  const motionSpeedRef = useRef(motionSpeed);
  motionSpeedRef.current = motionSpeed;
  const motionLoopModeRef = useRef(motionLoopMode);
  motionLoopModeRef.current = motionLoopMode;
  const motionEasingRef = useRef(motionDefaultEasing);
  motionEasingRef.current = motionDefaultEasing;
  const selectedBoneIdRef = useRef(selectedBoneId);
  selectedBoneIdRef.current = selectedBoneId;
  const timelineTimeRef = useRef(timelineTime);
  timelineTimeRef.current = timelineTime;
  const sequenceTimeRef = useRef(sequenceTime);
  sequenceTimeRef.current = sequenceTime;
  const selectedBlockIdRef = useRef(selectedBlockId);
  selectedBlockIdRef.current = selectedBlockId;
  const sequencePlayModeRef = useRef(sequencePlayMode);
  sequencePlayModeRef.current = sequencePlayMode;

  const activeSequence = useMemo(
    () => sequences.find((s) => s.id === activeSequenceId) ?? sequences[0] ?? null,
    [sequences, activeSequenceId]
  );
  const activeSequenceRef = useRef(activeSequence);
  activeSequenceRef.current = activeSequence;

  const allMotionsMap = useMemo(() => {
    const map = new Map<string, MotionRecord>();
    for (const m of presetMotions) map.set(m.id, m);
    for (const m of userMotions) map.set(m.id, m);
    return map;
  }, [presetMotions, userMotions]);
  const allMotionsMapRef = useRef(allMotionsMap);
  allMotionsMapRef.current = allMotionsMap;

  const showInfo = useCallback((text: string) => {
    setNotice({ type: 'info', text });
  }, []);

  useEffect(() => {
    if (!notice || notice.type === 'error') return;
    const timer = window.setTimeout(() => setNotice(null), 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  // Salir de pantalla completa con la tecla Esc sin perder el modelo ni los ajustes
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  // Compilar los 15 movimientos predeterminados para el esqueleto cargado
  const rebuildPresetsFromViewport = useCallback(() => {
    const ctx = viewportRef.current?.getRigPresetContext();
    if (!ctx) {
      setPresetMotions([]);
      return;
    }
    setPresetMotions(buildAllPresetMotions(ctx));
  }, []);

  // Cargar biblioteca guardada desde IndexedDB al iniciar
  useEffect(() => {
    let cancelled = false;
    loadLibraryFromStorage().then((snap) => {
      if (cancelled) return;
      setUserMotions(snap.motions);
      setCategories(snap.categories);
      if (snap.sequences.length > 0) {
        setSequences(snap.sequences);
        setActiveSequenceId(snap.lastActiveSequenceId ?? snap.sequences[0].id);
      } else {
        const defSeq = makeDefaultSequence();
        setSequences([defSeq]);
        setActiveSequenceId(defSeq.id);
      }
      if (snap.lastActiveMotionId) {
        const found = snap.motions.find((m) => m.id === snap.lastActiveMotionId);
        if (found) {
          setActiveMotionId(found.id);
          setMotionName(found.name);
          setMotionDescription(found.description);
          setMotionCategory(found.category);
          setMotionDuration(found.duration);
          setMotionSpeed(found.speed);
          setMotionLoopMode(found.loopMode);
          setMotionDefaultEasing(found.defaultEasing);
          setKeyframes(found.keyframes);
          setMarkers(found.markers ?? []);
        }
      }
      if (snap.recoveredFromError) {
        setStorageNotice(snap.recoveredFromError);
      }
      setStorageReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Guardado automático en IndexedDB (debounce 350 ms)
  useEffect(() => {
    if (!storageReady) return;
    const timer = window.setTimeout(() => {
      saveLibraryToStorage({
        motions: userMotions,
        sequences,
        categories,
        lastActiveMotionId: activeMotionId,
        lastActiveSequenceId: activeSequenceId,
      }).then((res) => {
        if (!res.ok && res.error) {
          setStorageNotice(res.error);
        }
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [storageReady, userMotions, sequences, categories, activeMotionId, activeSequenceId]);

  // Historial Deshacer / Rehacer
  const pushUndoSnapshot = useCallback(() => {
    setUndoStack((prev) => [
      ...prev.slice(-39),
      {
        keyframes: structuredClone(keyframesRef.current),
        markers: structuredClone(markers),
        duration: motionDurationRef.current,
      },
    ]);
    setRedoStack([]);
  }, [markers]);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [
        ...r.slice(-39),
        {
          keyframes: structuredClone(keyframesRef.current),
          markers: structuredClone(markers),
          duration: motionDurationRef.current,
        },
      ]);
      setKeyframes(last.keyframes);
      setMarkers(last.markers);
      setMotionDuration(last.duration);
      return prev.slice(0, -1);
    });
  }, [markers]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [
        ...u.slice(-39),
        {
          keyframes: structuredClone(keyframesRef.current),
          markers: structuredClone(markers),
          duration: motionDurationRef.current,
        },
      ]);
      setKeyframes(next.keyframes);
      setMarkers(next.markers);
      setMotionDuration(next.duration);
      return prev.slice(0, -1);
    });
  }, [markers]);

  // Sincronización automática de cambios del editor hacia el movimiento guardado activo
  useEffect(() => {
    if (!activeMotionId) return;
    setUserMotions((prev) => {
      const idx = prev.findIndex((m) => m.id === activeMotionId);
      if (idx < 0) return prev;
      const cur = prev[idx];
      if (
        cur.name === motionName &&
        cur.duration === motionDuration &&
        cur.speed === motionSpeed &&
        cur.loopMode === motionLoopMode &&
        cur.defaultEasing === motionDefaultEasing &&
        cur.category === motionCategory &&
        cur.description === motionDescription &&
        cur.keyframes === keyframes &&
        cur.markers === markers
      ) {
        return prev;
      }
      const next = [...prev];
      next[idx] = {
        ...cur,
        name: motionName,
        duration: motionDuration,
        speed: motionSpeed,
        loopMode: motionLoopMode,
        defaultEasing: motionDefaultEasing,
        category: motionCategory,
        description: motionDescription,
        keyframes,
        markers,
        usedBones: extractUsedBones(keyframes),
        updatedAt: new Date().toISOString(),
      };
      return next;
    });
  }, [
    activeMotionId,
    motionName,
    motionDuration,
    motionSpeed,
    motionLoopMode,
    motionDefaultEasing,
    motionCategory,
    motionDescription,
    keyframes,
    markers,
  ]);

  const stopAllAutoAnimations = useCallback((clearRuntime = false) => {
    setAutoAnimState((prev) => {
      if (
        !prev.leanForward.active &&
        !prev.seatedLean.active &&
        !prev.walk.active &&
        !prev.hipSway.active
      ) {
        return prev;
      }
      return {
        leanForward: { ...prev.leanForward, active: false },
        seatedLean: { ...prev.seatedLean, active: false },
        walk: { ...prev.walk, active: false },
        hipSway: { ...prev.hipSway, active: false },
      };
    });
    if (clearRuntime) {
      viewportRef.current?.clearAutoRuntime();
    }
  }, []);

  const handleAutoAnimChange = useCallback((next: AutoAnimationState) => {
    const anyActive =
      next.leanForward.active ||
      next.seatedLean.active ||
      next.walk.active ||
      next.hipSway.active;
    if (anyActive) {
      setIsTimelinePlaying(false);
      setIsSequencePlaying(false);
      viewportRef.current?.stopAnimation();
      setAnimationOwner('auto');
    } else {
      setAnimationOwner((cur) => (cur === 'auto' ? 'none' : cur));
    }
    setAutoAnimState(next);
  }, []);

  // Captura periódica de animación automática a keyframes reales (8 Hz)
  useEffect(() => {
    if (!isCapturing) return;
    const interval = window.setInterval(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      const elapsed = (performance.now() - captureStartRef.current) / 1000;
      const cap = vp.captureCurrentFrameWithHip();
      if (Object.keys(cap.poses).length === 0) return;
      captureBoneMetaRef.current = { ...captureBoneMetaRef.current, ...cap.boneMeta };
      captureFramesRef.current.push({
        id: makeId('ckf'),
        time: Number(elapsed.toFixed(2)),
        easing: 'linear',
        hipOffset: cap.hipOffset,
        poses: cap.poses,
      });
      setCapturedFrameCount(captureFramesRef.current.length);
      setCapturedDuration(Number(elapsed.toFixed(2)));
    }, 125);
    return () => clearInterval(interval);
  }, [isCapturing]);

  const handleStartCapture = useCallback(() => {
    const activeParts: string[] = [];
    if (autoAnimState.walk.active) activeParts.push('Caminar');
    if (autoAnimState.leanForward.active) activeParts.push('Inclinarse');
    if (autoAnimState.seatedLean.active) activeParts.push('Sentada');
    if (autoAnimState.hipSway.active) activeParts.push('Caderas');
    if (activeParts.length === 0) {
      showInfo('Activa al menos una animación automática para capturar.');
      return;
    }
    captureFramesRef.current = [];
    captureBoneMetaRef.current = {};
    captureStartRef.current = performance.now();
    captureLabelRef.current = `Captura: ${activeParts.join(' + ')}`;
    setCapturedMotion(null);
    setCapturedFrameCount(0);
    setCapturedDuration(0);
    setIsCapturing(true);
    showInfo('Capturando animación automática en keyframes...');
  }, [autoAnimState, showInfo]);

  const handleStopCapture = useCallback(() => {
    setIsCapturing(false);
    const frames = captureFramesRef.current;
    if (frames.length < 2) {
      showInfo('La captura fue demasiado breve; deja correr al menos medio segundo.');
      return;
    }
    const lastTime = Math.max(frames[frames.length - 1].time, 0.5);
    // Filtrar únicamente los huesos que tuvieron movimiento real
    const activeBoneIds = new Set<string>();
    const refPose = frames[0].poses;
    for (const f of frames) {
      for (const [id, pose] of Object.entries(f.poses)) {
        const base = refPose[id];
        if (!base) {
          activeBoneIds.add(id);
          continue;
        }
        const diff =
          Math.abs(pose.quaternion[0] - base.quaternion[0]) +
          Math.abs(pose.quaternion[1] - base.quaternion[1]) +
          Math.abs(pose.quaternion[2] - base.quaternion[2]) +
          Math.abs(pose.quaternion[3] - base.quaternion[3]);
        if (diff > 0.002) activeBoneIds.add(id);
      }
    }
    const keepIds =
      activeBoneIds.size > 0 ? activeBoneIds : new Set(Object.keys(refPose));
    const trimmedKeyframes: MotionKeyframe[] = frames.map((f) => {
      const poses: MotionKeyframe['poses'] = {};
      keepIds.forEach((id) => {
        if (f.poses[id]) poses[id] = f.poses[id];
      });
      return { ...f, poses };
    });

    const metaFiltered: Record<string, BoneMetaEntry> = {};
    keepIds.forEach((id) => {
      if (captureBoneMetaRef.current[id]) {
        metaFiltered[id] = captureBoneMetaRef.current[id];
      }
    });

    const now = new Date().toISOString();
    const record: MotionRecord = {
      id: makeId('mot'),
      name: captureLabelRef.current,
      description: 'Capturado desde Animación automática.',
      category: 'Personalizados',
      isPreset: false,
      duration: Number(lastTime.toFixed(2)),
      speed: 1,
      loopMode: 'loop',
      transitionIn: 0.2,
      transitionOut: 0.2,
      defaultEasing: 'linear',
      keyframes: trimmedKeyframes,
      markers: [],
      usedBones: Array.from(keepIds),
      boneMeta: metaFiltered,
      createdAt: now,
      updatedAt: now,
    };
    setCapturedMotion(record);
    setCapturedFrameCount(trimmedKeyframes.length);
    setCapturedDuration(record.duration);
    showInfo(`Captura lista: ${trimmedKeyframes.length} keyframes (${record.duration.toFixed(1)} s)`);
  }, [showInfo]);

  const applyPoseAtTime = useCallback((t: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    if (keyframesRef.current.length === 0) return;
    const sample = sampleMotionKeyframes(
      keyframesRef.current,
      t,
      motionDurationRef.current,
      motionEasingRef.current,
      motionLoopModeRef.current
    );
    vp.applyEvaluatedPose(sample.poses, sample.hipOffset, true);
    if (selectedBoneIdRef.current) {
      setSelectedRotation(vp.getBoneRotation(selectedBoneIdRef.current));
    }
  }, []);

  // Reproducción de keyframes del editor con SLERP, easing, loopMode y velocidad
  useEffect(() => {
    if (!isTimelinePlaying) return;
    if (keyframesRef.current.length < 1) {
      setIsTimelinePlaying(false);
      return;
    }

    let rafId = 0;
    let lastNow = performance.now();
    let lastUiSync = 0;
    let elapsed = timelineTimeRef.current;

    const tick = (now: number) => {
      const dt = Math.min((now - lastNow) / 1000, 0.05) * motionSpeedRef.current;
      lastNow = now;
      const dur = Math.max(motionDurationRef.current, 0.5);
      elapsed += dt;

      if (motionLoopModeRef.current === 'once' && elapsed >= dur) {
        elapsed = dur;
        timelineTimeRef.current = dur;
        setTimelineTime(dur);
        applyPoseAtTime(dur);
        setIsTimelinePlaying(false);
        return;
      }

      const displayTime = mapTimeWithLoopMode(elapsed, dur, motionLoopModeRef.current);
      timelineTimeRef.current = displayTime;

      const vp = viewportRef.current;
      if (vp) {
        const sample = sampleMotionKeyframes(
          keyframesRef.current,
          displayTime,
          dur,
          motionEasingRef.current,
          'once'
        );
        vp.applyEvaluatedPose(sample.poses, sample.hipOffset, true);
      }

      if (now - lastUiSync > 50) {
        lastUiSync = now;
        setTimelineTime(Number(displayTime.toFixed(2)));
        if (vp && selectedBoneIdRef.current) {
          setSelectedRotation(vp.getBoneRotation(selectedBoneIdRef.current));
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isTimelinePlaying, applyPoseAtTime]);

  // Reproducción de secuencias combinadas (completa o bloque individual)
  useEffect(() => {
    if (!isSequencePlaying) return;
    const seq = activeSequenceRef.current;
    if (!seq || seq.blocks.length === 0) {
      setIsSequencePlaying(false);
      return;
    }

    const soloBlock =
      sequencePlayModeRef.current === 'block'
        ? seq.blocks.find((b) => b.id === selectedBlockIdRef.current) ?? null
        : null;

    const totalDur = soloBlock
      ? Math.max(soloBlock.duration, 0.1)
      : Math.max(getSequenceTotalDuration(seq.blocks), 0.1);
    const startOffset = soloBlock ? soloBlock.startTime : 0;

    let rafId = 0;
    let lastNow = performance.now();
    let lastUiSync = 0;
    let localElapsed = soloBlock
      ? Math.max(0, Math.min(totalDur, sequenceTimeRef.current - startOffset))
      : Math.max(0, sequenceTimeRef.current);

    const tick = (now: number) => {
      const curSeq = activeSequenceRef.current;
      if (!curSeq) {
        setIsSequencePlaying(false);
        return;
      }
      const dt = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;
      localElapsed += dt;

      const effectiveLoop: LoopMode = soloBlock
        ? soloBlock.loopIndividual
          ? 'loop'
          : 'once'
        : curSeq.loopMode;

      if (effectiveLoop === 'once' && localElapsed >= totalDur) {
        const finalT = startOffset + totalDur;
        sequenceTimeRef.current = finalT;
        setSequenceTime(Number(finalT.toFixed(2)));
        const frame = evaluateSequenceAtTime(curSeq.blocks, allMotionsMapRef.current, finalT, {
          onlyBlockId: soloBlock?.id ?? null,
        });
        viewportRef.current?.applyEvaluatedPose(frame.poses, frame.hipOffset, true);
        setIsSequencePlaying(false);
        return;
      }

      const mapped = mapTimeWithLoopMode(localElapsed, totalDur, effectiveLoop);
      const evalT = startOffset + mapped;
      sequenceTimeRef.current = evalT;

      const frame = evaluateSequenceAtTime(curSeq.blocks, allMotionsMapRef.current, evalT, {
        onlyBlockId: soloBlock?.id ?? null,
      });
      viewportRef.current?.applyEvaluatedPose(frame.poses, frame.hipOffset, true);

      if (now - lastUiSync > 50) {
        lastUiSync = now;
        setSequenceTime(Number(evalT.toFixed(2)));
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isSequencePlaying]);

  const handleModelLoaded = useCallback(
    (summary: LoadedModelSummary) => {
      setModel(summary);
      setNotice(null);
      setIsTimelinePlaying(false);
      setIsSequencePlaying(false);
      setAnimationOwner('none');
      stopAllAutoAnimations(true);
      setModelTiltDeg(0);
      setBoneTiltsDeg({});
      setHasUnsavedRigEdits(false);
      if (summary.bones.length > 0) {
        setSelectedBoneId(summary.bones[0].id);
        setSelectedRotation({ x: 0, y: 0, z: 0 });
      } else {
        setSelectedBoneId(null);
        setSelectedRotation({ x: 0, y: 0, z: 0 });
      }
      // Recalcular los 15 movimientos predeterminados para el esqueleto nuevo
      window.setTimeout(() => rebuildPresetsFromViewport(), 0);

      if (!summary.isSample) {
        if (summary.fitReport?.autoCreated) {
          showInfo(
            `Esqueleto creado automáticamente: ${summary.fileName} (${summary.fitReport.adjustedBones} huesos · frente ${summary.fitReport.frontAxisLabel})`
          );
        } else if (summary.fitReport) {
          showInfo(
            `Cargado y ajustado: ${summary.fileName} (${summary.fitReport.adjustedBones} huesos reubicados · frente ${summary.fitReport.frontAxisLabel})`
          );
        } else {
          showInfo(
            `Cargado: ${summary.fileName} (${summary.bones.length} huesos, ${summary.animations.length} animaciones)`
          );
        }
      }
    },
    [showInfo, stopAllAutoAnimations, rebuildPresetsFromViewport]
  );

  const handleModelError = useCallback((message: string) => {
    setNotice({ type: 'error', text: message });
  }, []);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) viewportRef.current?.loadFile(file);
    e.target.value = '';
  };

  const handleFileDropped = useCallback((file: File) => {
    viewportRef.current?.loadFile(file);
  }, []);

  const handleSelectBone = useCallback((boneId: string) => {
    setSelectedBoneId(boneId);
    const rot = viewportRef.current?.getBoneRotation(boneId) ?? { x: 0, y: 0, z: 0 };
    setSelectedRotation(rot);
  }, []);

  const handleBoneRotationChange = useCallback(
    (boneId: string, next: BoneEulerDeg) => {
      setIsTimelinePlaying(false);
      setIsSequencePlaying(false);
      setAnimationOwner('manual');
      stopAllAutoAnimations(true);
      setSelectedRotation(next);
      viewportRef.current?.setBoneRotation(boneId, next);
    },
    [stopAllAutoAnimations]
  );

  const handleBoneTiltChange = useCallback(
    (boneId: string, deg: number) => {
      const clamped = Math.max(-90, Math.min(90, Math.round(deg)));
      setIsTimelinePlaying(false);
      setIsSequencePlaying(false);
      setAnimationOwner('manual');
      stopAllAutoAnimations(true);
      setBoneTiltsDeg((prev) => ({ ...prev, [boneId]: clamped }));
      viewportRef.current?.setBoneIndependentTilt(boneId, clamped);
      if (viewportRef.current) {
        setSelectedRotation(viewportRef.current.getBoneRotation(boneId));
      }
    },
    [stopAllAutoAnimations]
  );

  const handleResetBoneTilt = useCallback((boneId: string) => {
    setBoneTiltsDeg((prev) => {
      const next = { ...prev };
      delete next[boneId];
      return next;
    });
    viewportRef.current?.resetBoneIndependentTilt(boneId);
    if (viewportRef.current) {
      setSelectedRotation(viewportRef.current.getBoneRotation(boneId));
    }
  }, []);

  const handleModelTiltChange = useCallback((deg: number) => {
    const clamped = Math.max(-90, Math.min(90, Math.round(deg)));
    setModelTiltDeg(clamped);
    viewportRef.current?.setModelTilt(clamped);
  }, []);

  const handleResetModelTilt = useCallback(() => {
    setModelTiltDeg(0);
    viewportRef.current?.setModelTilt(0);
  }, []);

  const handleResetBone = useCallback(
    (boneId: string) => {
      setIsTimelinePlaying(false);
      setIsSequencePlaying(false);
      stopAllAutoAnimations(true);
      setBoneTiltsDeg((prev) => {
        const next = { ...prev };
        delete next[boneId];
        return next;
      });
      viewportRef.current?.resetBone(boneId);
      setSelectedRotation({ x: 0, y: 0, z: 0 });
    },
    [stopAllAutoAnimations]
  );

  const handleResetAllBones = useCallback(() => {
    setIsTimelinePlaying(false);
    setIsSequencePlaying(false);
    setAnimationOwner('none');
    stopAllAutoAnimations(true);
    setBoneTiltsDeg({});
    viewportRef.current?.resetAllBones();
    setSelectedRotation({ x: 0, y: 0, z: 0 });
  }, [stopAllAutoAnimations]);

  const handleFitSkeleton = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    setIsTimelinePlaying(false);
    setIsSequencePlaying(false);
    setAnimationOwner('none');
    stopAllAutoAnimations(true);
    setBoneTiltsDeg({});
    const report = vp.fitSkeleton();
    if (!report) {
      setNotice({ type: 'error', text: 'Este modelo no tiene geometría para ajustar.' });
      return;
    }
    setModel((prev) => ({
      ...prev,
      dimensions: report.dimensions,
      fitReport: report,
    }));
    setHasUnsavedRigEdits(false);
    setSelectedRotation({ x: 0, y: 0, z: 0 });
    rebuildPresetsFromViewport();
    showInfo(
      report.autoCreated
        ? `Esqueleto creado (${report.adjustedBones} huesos · frente ${report.frontAxisLabel})`
        : `Esqueleto ajustado (${report.dimensions.width.toFixed(2)}×${report.dimensions.height.toFixed(2)}×${report.dimensions.depth.toFixed(2)} · frente ${report.frontAxisLabel})`
    );
  }, [showInfo, stopAllAutoAnimations, rebuildPresetsFromViewport]);

  const handleSaveAdjustment = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const report = vp.saveManualRigAdjustment();
    if (!report) return;
    setModel((prev) => ({
      ...prev,
      dimensions: report.dimensions,
      fitReport: report,
    }));
    setHasUnsavedRigEdits(false);
    setSelectedRotation({ x: 0, y: 0, z: 0 });
    rebuildPresetsFromViewport();
    showInfo('Ajuste guardado y pesos de piel recalculados');
  }, [showInfo, rebuildPresetsFromViewport]);

  const handleDiscardAdjustment = useCallback(() => {
    viewportRef.current?.discardManualRigAdjustment();
    setHasUnsavedRigEdits(false);
    showInfo('Se restauró la posición anterior de los huesos');
  }, [showInfo]);

  const handleExportGLB = useCallback(async () => {
    const vp = viewportRef.current;
    if (!vp || isExportingGLB) return;
    setIsExportingGLB(true);
    setIsTimelinePlaying(false);
    setIsSequencePlaying(false);
    try {
      const result = await vp.exportCorrectedGLB(model.fileName, userMotions);
      setLastExportedBoneCount(result.exportedBoneCount);
      if (result.savedClipCount > 0) {
        const label = result.savedClipCount === 1 ? 'clip guardado' : 'clips guardados';
        showInfo(
          `GLB corregido descargado: ${result.fileName} (${result.exportedBoneCount} huesos, ${result.savedClipCount} ${label})`
        );
      } else {
        showInfo(
          `GLB corregido descargado: ${result.fileName} (${result.exportedBoneCount} huesos)`
        );
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? `No se pudo exportar el GLB: ${err.message}`
            : 'No se pudo exportar el GLB corregido.',
      });
    } finally {
      setIsExportingGLB(false);
    }
  }, [isExportingGLB, model.fileName, userMotions, showInfo]);

  // Clips GLB originales
  const handleAnimPlay = useCallback(
    (index: number) => {
      setIsTimelinePlaying(false);
      setIsSequencePlaying(false);
      stopAllAutoAnimations(true);
      setAnimationOwner('glb');
      viewportRef.current?.playAnimation(index);
    },
    [stopAllAutoAnimations]
  );

  const handleAnimPause = useCallback(() => {
    viewportRef.current?.pauseAnimation();
    if (selectedBoneIdRef.current && viewportRef.current) {
      setSelectedRotation(viewportRef.current.getBoneRotation(selectedBoneIdRef.current));
    }
  }, []);

  const handleAnimStop = useCallback(() => {
    viewportRef.current?.stopAnimation();
    setAnimationOwner((cur) => (cur === 'glb' ? 'none' : cur));
    setSelectedRotation({ x: 0, y: 0, z: 0 });
  }, []);

  const handleAnimSeek = useCallback((time: number) => {
    setIsTimelinePlaying(false);
    setIsSequencePlaying(false);
    setAnimationOwner('glb');
    viewportRef.current?.seekAnimation(time);
    if (selectedBoneIdRef.current && viewportRef.current) {
      setSelectedRotation(viewportRef.current.getBoneRotation(selectedBoneIdRef.current));
    }
  }, []);

  const handleAnimSpeed = useCallback((speed: number) => {
    viewportRef.current?.setAnimationSpeed(speed);
  }, []);

  // --- Acciones de Biblioteca de Movimientos ---
  const openMotionInEditor = useCallback(
    (source: MotionRecord) => {
      setIsTimelinePlaying(false);
      setIsSequencePlaying(false);
      stopAllAutoAnimations(true);
      viewportRef.current?.stopAnimation();
      setAnimationOwner('manual');

      let working = source;
      let warningText = '';
      if (model.bones.length > 0 && source.keyframes.length > 0) {
        const remapped = remapMotionToSkeleton(source, model.bones);
        if (remapped.matchedCount > 0) {
          working = {
            ...source,
            keyframes: remapped.keyframes,
            usedBones: remapped.usedBones,
            boneMeta: remapped.boneMeta,
          };
        }
        if (remapped.warnings.length > 0) {
          warningText = ` (${remapped.missingBones.length} hueso(s) no encontrados)`;
        }
      }

      // Al abrir un preset base, creamos una copia personal para nunca destruir la plantilla original
      if (source.isPreset) {
        const now = new Date().toISOString();
        const personal: MotionRecord = {
          ...structuredClone(working),
          id: makeId('mot'),
          name: `${source.name} (personal)`,
          isPreset: false,
          basedOnPresetId: source.id,
          createdAt: now,
          updatedAt: now,
        };
        setUserMotions((prev) => [personal, ...prev]);
        setActiveMotionId(personal.id);
        setMotionName(personal.name);
        setMotionDescription(personal.description);
        setMotionCategory(personal.category);
        setMotionDuration(personal.duration);
        setMotionSpeed(personal.speed);
        setMotionLoopMode(personal.loopMode);
        setMotionDefaultEasing(personal.defaultEasing);
        setKeyframes(personal.keyframes);
        setMarkers(personal.markers ?? []);
        showInfo(`Copia personal abierta: ${personal.name}${warningText}`);
      } else {
        setActiveMotionId(working.id);
        setMotionName(working.name);
        setMotionDescription(working.description);
        setMotionCategory(working.category);
        setMotionDuration(working.duration);
        setMotionSpeed(working.speed);
        setMotionLoopMode(working.loopMode);
        setMotionDefaultEasing(working.defaultEasing);
        setKeyframes(structuredClone(working.keyframes));
        setMarkers(structuredClone(working.markers ?? []));
        showInfo(`Abierto: ${working.name}${warningText}`);
      }

      setUndoStack([]);
      setRedoStack([]);
      setSelectedKeyframeIds([]);
      setTimelineMode('keyframes');
      setTimelineTime(0);
      timelineTimeRef.current = 0;
      if (working.keyframes.length > 0) {
        const sample = sampleMotionKeyframes(
          working.keyframes,
          0,
          working.duration,
          working.defaultEasing,
          'once'
        );
        viewportRef.current?.applyEvaluatedPose(sample.poses, sample.hipOffset, true);
      }
      setMobileTab('timeline');
    },
    [model.bones, showInfo, stopAllAutoAnimations]
  );

  const handleCreateMotion = useCallback(
    (name: string, description: string, category: string) => {
      const now = new Date().toISOString();
      const record: MotionRecord = {
        id: makeId('mot'),
        name,
        description,
        category,
        isPreset: false,
        duration: 4,
        speed: 1,
        loopMode: 'once',
        transitionIn: 0.2,
        transitionOut: 0.2,
        defaultEasing: 'easeInOut',
        keyframes: [],
        markers: [],
        usedBones: [],
        createdAt: now,
        updatedAt: now,
      };
      setUserMotions((prev) => [record, ...prev]);
      setActiveMotionId(record.id);
      setMotionName(record.name);
      setMotionDescription(record.description);
      setMotionCategory(record.category);
      setMotionDuration(record.duration);
      setMotionSpeed(1);
      setMotionLoopMode('once');
      setMotionDefaultEasing('easeInOut');
      setKeyframes([]);
      setMarkers([]);
      setUndoStack([]);
      setRedoStack([]);
      setSelectedKeyframeIds([]);
      setTimelineTime(0);
      setTimelineMode('keyframes');
      showInfo(`Movimiento creado: ${name}`);
    },
    [showInfo]
  );

  const handleSaveActiveMotionToLibrary = useCallback(() => {
    const boneMeta: Record<string, BoneMetaEntry> = {};
    model.bones.forEach((b) => {
      const cls = classifyBoneRole(b.name);
      boneMeta[b.id] = { name: b.name, role: cls.role, side: cls.side };
    });
    const now = new Date().toISOString();
    const existing = activeMotionId
      ? userMotions.find((m) => m.id === activeMotionId)
      : undefined;

    if (existing) {
      setUserMotions((prev) =>
        prev.map((m) =>
          m.id === existing.id
            ? {
                ...m,
                name: motionName.trim() || 'Mi movimiento',
                description: motionDescription,
                category: motionCategory,
                duration: motionDuration,
                speed: motionSpeed,
                loopMode: motionLoopMode,
                defaultEasing: motionDefaultEasing,
                keyframes: structuredClone(keyframes),
                markers: structuredClone(markers),
                usedBones: extractUsedBones(keyframes),
                boneMeta,
                updatedAt: now,
              }
            : m
        )
      );
    } else {
      const created: MotionRecord = {
        id: makeId('mot'),
        name: motionName.trim() || 'Mi movimiento',
        description: motionDescription,
        category: motionCategory,
        isPreset: false,
        duration: motionDuration,
        speed: motionSpeed,
        loopMode: motionLoopMode,
        transitionIn: 0.2,
        transitionOut: 0.2,
        defaultEasing: motionDefaultEasing,
        keyframes: structuredClone(keyframes),
        markers: structuredClone(markers),
        usedBones: extractUsedBones(keyframes),
        boneMeta,
        createdAt: now,
        updatedAt: now,
      };
      setUserMotions((prev) => [created, ...prev]);
      setActiveMotionId(created.id);
    }
    setSaveBadge('Guardado');
    window.setTimeout(() => setSaveBadge('Guardar'), 1600);
    showInfo('Movimiento guardado en la biblioteca local (IndexedDB)');
  }, [
    activeMotionId,
    userMotions,
    model.bones,
    motionName,
    motionDescription,
    motionCategory,
    motionDuration,
    motionSpeed,
    motionLoopMode,
    motionDefaultEasing,
    keyframes,
    markers,
    showInfo,
  ]);

  const handleDuplicateMotion = useCallback(
    (source: MotionRecord) => {
      const now = new Date().toISOString();
      const copy: MotionRecord = {
        ...structuredClone(source),
        id: makeId('mot'),
        name: `${source.name} (copia)`,
        isPreset: false,
        basedOnPresetId: source.isPreset ? source.id : source.basedOnPresetId,
        createdAt: now,
        updatedAt: now,
      };
      setUserMotions((prev) => [copy, ...prev]);
      showInfo(`Duplicado: ${copy.name}`);
    },
    [showInfo]
  );

  const handleRenameMotion = useCallback((motionId: string, nextName: string) => {
    setUserMotions((prev) =>
      prev.map((m) =>
        m.id === motionId ? { ...m, name: nextName, updatedAt: new Date().toISOString() } : m
      )
    );
    if (activeMotionId === motionId) {
      setMotionName(nextName);
    }
  }, [activeMotionId]);

  const handleDeleteMotion = useCallback(
    (motionId: string) => {
      setUserMotions((prev) => prev.filter((m) => m.id !== motionId));
      deleteMotionFromStorage(motionId);
      if (activeMotionId === motionId) {
        setActiveMotionId(null);
      }
      showInfo('Movimiento eliminado de la biblioteca');
    },
    [activeMotionId, showInfo]
  );

  const handleAddCategory = useCallback(
    (category: string) => {
      const clean = category.trim();
      if (!clean) return;
      setCategories((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
      showInfo(`Categoría agregada: ${clean}`);
    },
    [showInfo]
  );

  // Captura -> editor / biblioteca
  const handleOpenCapturedInEditor = useCallback(() => {
    if (!capturedMotion) return;
    setUserMotions((prev) =>
      prev.some((m) => m.id === capturedMotion.id) ? prev : [capturedMotion, ...prev]
    );
    openMotionInEditor(capturedMotion);
    setCapturedMotion(null);
  }, [capturedMotion, openMotionInEditor]);

  const handleSaveCapturedToLibrary = useCallback(() => {
    if (!capturedMotion) return;
    setUserMotions((prev) => [capturedMotion, ...prev]);
    setCapturedMotion(null);
    setDesktopTab('animations');
    setMobileTab('animations');
    setClipsSubTab('library');
    showInfo(`Guardado en biblioteca: ${capturedMotion.name}`);
  }, [capturedMotion, showInfo]);

  // --- Exportación e Importación (v2 + compatibilidad v1) ---
  const handleExportMotion = useCallback(
    (motion: MotionRecord) => {
      const payload = buildLibraryExportV2({
        exportType: 'motion',
        modelName: model.fileName,
        categories: [motion.category],
        motions: [motion],
        sequences: [],
      });
      downloadJSONFile(payload, motion.name);
      showInfo(`Exportado: ${motion.name}`);
    },
    [model.fileName, showInfo]
  );

  const handleExportSequence = useCallback(
    (sequence: MotionSequence) => {
      const referencedIds = new Set(
        sequence.blocks.map((b) => b.motionId).filter((id): id is string => Boolean(id))
      );
      const referencedMotions = Array.from(referencedIds)
        .map((id) => allMotionsMap.get(id))
        .filter((m): m is MotionRecord => Boolean(m));
      const payload = buildLibraryExportV2({
        exportType: 'sequence',
        modelName: model.fileName,
        categories: Array.from(new Set(referencedMotions.map((m) => m.category))),
        motions: referencedMotions,
        sequences: [sequence],
      });
      downloadJSONFile(payload, sequence.name);
      showInfo(`Secuencia exportada: ${sequence.name}`);
    },
    [allMotionsMap, model.fileName, showInfo]
  );

  const handleExportLibrary = useCallback(() => {
    const payload = buildLibraryExportV2({
      exportType: 'library',
      modelName: model.fileName,
      categories,
      motions: userMotions,
      sequences,
    });
    downloadJSONFile(payload, 'biblioteca_probador_glb');
    showInfo(`Biblioteca exportada (${userMotions.length} movimientos, ${sequences.length} secuencias)`);
  }, [model.fileName, categories, userMotions, sequences, showInfo]);

  const applyImportedPayload = useCallback(
    (result: ImportValidationResult, overwrite: boolean) => {
      const existingById = new Map(userMotions.map((m) => [m.id, m]));
      const existingByName = new Map(userMotions.map((m) => [m.name.toLowerCase(), m]));
      const idRemap = new Map<string, string>();
      const nextMotions = [...userMotions];
      const warnings: string[] = [...result.warnings];

      for (const incoming of result.motions) {
        let adapted = incoming;
        if (model.bones.length > 0 && incoming.keyframes.length > 0) {
          const remap = remapMotionToSkeleton(incoming, model.bones);
          if (remap.matchedCount > 0) {
            adapted = {
              ...incoming,
              keyframes: remap.keyframes,
              usedBones: remap.usedBones,
              boneMeta: remap.boneMeta,
            };
          }
          warnings.push(...remap.warnings);
        }

        const hit =
          existingById.get(incoming.id) ??
          existingByName.get(incoming.name.toLowerCase());

        if (hit && overwrite) {
          const idx = nextMotions.findIndex((m) => m.id === hit.id);
          const replaced = { ...adapted, id: hit.id, isPreset: false, updatedAt: new Date().toISOString() };
          if (idx >= 0) nextMotions[idx] = replaced;
          idRemap.set(incoming.id, hit.id);
        } else if (hit && !overwrite) {
          const newId = makeId('mot');
          idRemap.set(incoming.id, newId);
          nextMotions.unshift({
            ...adapted,
            id: newId,
            name: `${adapted.name} (importado)`,
            isPreset: false,
            updatedAt: new Date().toISOString(),
          });
        } else {
          const safeId = adapted.isPreset ? makeId('mot') : adapted.id;
          idRemap.set(incoming.id, safeId);
          nextMotions.unshift({ ...adapted, id: safeId, isPreset: false });
        }
      }

      setUserMotions(nextMotions);
      if (result.categories.length > 0) {
        setCategories((prev) => Array.from(new Set([...prev, ...result.categories])));
      }
      if (result.sequences.length > 0) {
        setSequences((prev) => [
          ...prev,
          ...result.sequences.map((seq) => ({
            ...seq,
            id: makeId('seq'),
            blocks: seq.blocks.map((b) => ({
              ...b,
              id: makeId('blk'),
              motionId: b.motionId ? idRemap.get(b.motionId) ?? b.motionId : undefined,
            })),
          })),
        ]);
      }
      setPendingImport(null);
      const warnMsg = warnings.length > 0 ? ` · ${warnings.length} aviso(s) de huesos` : '';
      showInfo(
        `Importados ${result.motions.length} movimiento(s) y ${result.sequences.length} secuencia(s)${warnMsg}`
      );
    },
    [userMotions, model.bones, showInfo]
  );

  const handleImportFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const result = validateAndParseImportJSON(text);
        if (!result.ok) {
          setNotice({ type: 'error', text: result.error ?? 'Archivo JSON inválido.' });
          return;
        }
        const existingIds = new Set(userMotions.map((m) => m.id));
        const existingNames = new Set(userMotions.map((m) => m.name.toLowerCase()));
        const conflicts = result.motions.filter(
          (m) => existingIds.has(m.id) || existingNames.has(m.name.toLowerCase())
        ).length;

        if (conflicts > 0) {
          setPendingImport({ result, conflicts });
        } else {
          applyImportedPayload(result, false);
        }
      } catch {
        setNotice({ type: 'error', text: 'No se pudo leer el archivo JSON.' });
      }
    },
    [userMotions, applyImportedPayload]
  );

  // --- Acciones de Secuencias ---
  const updateActiveSequence = useCallback(
    (updater: (seq: MotionSequence) => MotionSequence) => {
      if (!activeSequence) return;
      setSequences((prev) =>
        prev.map((s) =>
          s.id === activeSequence.id
            ? { ...updater(s), updatedAt: new Date().toISOString() }
            : s
        )
      );
    },
    [activeSequence]
  );

  const handleCreateSequence = useCallback(
    (name: string, description: string) => {
      const now = new Date().toISOString();
      const seq: MotionSequence = {
        id: makeId('seq'),
        name,
        description,
        loopMode: 'once',
        blocks: [],
        createdAt: now,
        updatedAt: now,
      };
      setSequences((prev) => [...prev, seq]);
      setActiveSequenceId(seq.id);
      setSelectedBlockId(null);
      setSequenceTime(0);
      showInfo(`Secuencia creada: ${name}`);
    },
    [showInfo]
  );

  const handleDuplicateSequence = useCallback(
    (seqId: string) => {
      const src = sequences.find((s) => s.id === seqId);
      if (!src) return;
      const now = new Date().toISOString();
      const copy: MotionSequence = {
        ...structuredClone(src),
        id: makeId('seq'),
        name: `${src.name} (copia)`,
        blocks: src.blocks.map((b) => ({ ...b, id: makeId('blk') })),
        createdAt: now,
        updatedAt: now,
      };
      setSequences((prev) => [...prev, copy]);
      setActiveSequenceId(copy.id);
      showInfo(`Secuencia duplicada: ${copy.name}`);
    },
    [sequences, showInfo]
  );

  const handleDeleteSequence = useCallback(
    (seqId: string) => {
      setSequences((prev) => {
        if (prev.length <= 1) return prev;
        const next = prev.filter((s) => s.id !== seqId);
        if (activeSequenceId === seqId && next[0]) {
          setActiveSequenceId(next[0].id);
        }
        return next;
      });
      setSelectedBlockId(null);
      showInfo('Secuencia eliminada');
    },
    [activeSequenceId, showInfo]
  );

  const handleAddMotionToSequence = useCallback(
    (motion: MotionRecord) => {
      // Si es plantilla base, asegurar que exista en el mapa actual
      updateActiveSequence((seq) => {
        const start = getSequenceTotalDuration(seq.blocks);
        const block: SequenceBlock = {
          id: makeId('blk'),
          type: 'motion',
          motionId: motion.id,
          motionName: motion.name,
          startTime: Number(start.toFixed(2)),
          duration: Math.max(0.2, motion.duration),
          trimStart: 0,
          trimEnd: 0,
          speed: motion.speed || 1,
          weight: 1,
          transitionIn: motion.transitionIn ?? 0.2,
          transitionOut: motion.transitionOut ?? 0.2,
          easing: motion.defaultEasing ?? 'easeInOut',
          loopIndividual: motion.loopMode === 'loop',
        };
        setSelectedBlockId(block.id);
        return { ...seq, blocks: [...seq.blocks, block] };
      });
      setClipsSubTab('sequences');
      setTimelineMode('sequence');
      showInfo(`Añadido a secuencia: ${motion.name}`);
    },
    [updateActiveSequence, showInfo]
  );

  const handleAddPauseToSequence = useCallback(
    (dur = 1.0) => {
      updateActiveSequence((seq) => {
        const start = getSequenceTotalDuration(seq.blocks);
        const block: SequenceBlock = {
          id: makeId('blk'),
          type: 'pause',
          motionName: 'Pausa',
          startTime: Number(start.toFixed(2)),
          duration: Math.max(0.1, dur),
          trimStart: 0,
          trimEnd: 0,
          speed: 1,
          weight: 1,
          transitionIn: 0,
          transitionOut: 0,
          easing: 'linear',
          loopIndividual: false,
        };
        setSelectedBlockId(block.id);
        return { ...seq, blocks: [...seq.blocks, block] };
      });
      setTimelineMode('sequence');
    },
    [updateActiveSequence]
  );

  const handleUpdateBlock = useCallback(
    (blockId: string, patch: Partial<SequenceBlock>) => {
      updateActiveSequence((seq) => ({
        ...seq,
        blocks: seq.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
      }));
    },
    [updateActiveSequence]
  );

  const handleDeleteBlock = useCallback(
    (blockId: string) => {
      updateActiveSequence((seq) => ({
        ...seq,
        blocks: seq.blocks.filter((b) => b.id !== blockId),
      }));
      if (selectedBlockId === blockId) setSelectedBlockId(null);
    },
    [updateActiveSequence, selectedBlockId]
  );

  const handleDuplicateBlock = useCallback(
    (blockId: string) => {
      updateActiveSequence((seq) => {
        const idx = seq.blocks.findIndex((b) => b.id === blockId);
        if (idx < 0) return seq;
        const src = seq.blocks[idx];
        const copy: SequenceBlock = {
          ...src,
          id: makeId('blk'),
          startTime: Number((src.startTime + src.duration).toFixed(2)),
        };
        const blocks = [...seq.blocks];
        blocks.splice(idx + 1, 0, copy);
        setSelectedBlockId(copy.id);
        return { ...seq, blocks };
      });
    },
    [updateActiveSequence]
  );

  const handleMoveBlock = useCallback(
    (blockId: string, direction: 'up' | 'down') => {
      updateActiveSequence((seq) => {
        const idx = seq.blocks.findIndex((b) => b.id === blockId);
        if (idx < 0) return seq;
        const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (targetIdx < 0 || targetIdx >= seq.blocks.length) return seq;
        const copy = [...seq.blocks];
        const [item] = copy.splice(idx, 1);
        copy.splice(targetIdx, 0, item);
        return { ...seq, blocks: reflowSequenceBlocks(copy) };
      });
    },
    [updateActiveSequence]
  );

  const handleReorderBlockByDrop = useCallback(
    (draggedId: string, targetId: string) => {
      updateActiveSequence((seq) => {
        const from = seq.blocks.findIndex((b) => b.id === draggedId);
        const to = seq.blocks.findIndex((b) => b.id === targetId);
        if (from < 0 || to < 0 || from === to) return seq;
        const copy = [...seq.blocks];
        const [item] = copy.splice(from, 1);
        copy.splice(to, 0, item);
        return { ...seq, blocks: reflowSequenceBlocks(copy) };
      });
    },
    [updateActiveSequence]
  );

  const handleReflowSequence = useCallback(() => {
    updateActiveSequence((seq) => ({ ...seq, blocks: reflowSequenceBlocks(seq.blocks) }));
  }, [updateActiveSequence]);

  const handlePlaySequenceFull = useCallback(() => {
    if (!activeSequence || activeSequence.blocks.length === 0) return;
    setIsTimelinePlaying(false);
    stopAllAutoAnimations(true);
    viewportRef.current?.stopAnimation();
    setAnimationOwner('manual');
    const total = getSequenceTotalDuration(activeSequence.blocks);
    if (sequenceTimeRef.current >= total - 0.05) {
      sequenceTimeRef.current = 0;
      setSequenceTime(0);
    }
    setSequencePlayMode('full');
    setTimelineMode('sequence');
    setIsSequencePlaying(true);
  }, [activeSequence, stopAllAutoAnimations]);

  const handlePlaySequenceBlock = useCallback(
    (blockId: string) => {
      if (!activeSequence) return;
      const block = activeSequence.blocks.find((b) => b.id === blockId);
      if (!block) return;
      setIsTimelinePlaying(false);
      stopAllAutoAnimations(true);
      viewportRef.current?.stopAnimation();
      setAnimationOwner('manual');
      setSelectedBlockId(blockId);
      sequenceTimeRef.current = block.startTime;
      setSequenceTime(block.startTime);
      setSequencePlayMode('block');
      setTimelineMode('sequence');
      setIsSequencePlaying(true);
    },
    [activeSequence, stopAllAutoAnimations]
  );

  const handlePauseSequence = useCallback(() => {
    setIsSequencePlaying(false);
  }, []);

  const handleStopSequence = useCallback(() => {
    setIsSequencePlaying(false);
    setSequenceTime(0);
    sequenceTimeRef.current = 0;
    if (activeSequence && activeSequence.blocks.length > 0) {
      const frame = evaluateSequenceAtTime(activeSequence.blocks, allMotionsMap, 0);
      viewportRef.current?.applyEvaluatedPose(frame.poses, frame.hipOffset, true);
    } else {
      viewportRef.current?.resetAllBones();
    }
  }, [activeSequence, allMotionsMap]);

  const handleSequenceTimeChange = useCallback(
    (nextTime: number) => {
      setIsSequencePlaying(false);
      setIsTimelinePlaying(false);
      stopAllAutoAnimations(true);
      viewportRef.current?.pauseAnimation();
      setAnimationOwner('manual');
      const clamped = Math.max(0, nextTime);
      setSequenceTime(clamped);
      sequenceTimeRef.current = clamped;
      if (activeSequence) {
        const frame = evaluateSequenceAtTime(activeSequence.blocks, allMotionsMap, clamped);
        viewportRef.current?.applyEvaluatedPose(frame.poses, frame.hipOffset, true);
      }
    },
    [activeSequence, allMotionsMap, stopAllAutoAnimations]
  );

  // --- Controles de línea de tiempo (keyframes) ---
  const handleTimelineTimeChange = useCallback(
    (nextTime: number) => {
      const maxVisual = Math.max(
        motionDurationRef.current,
        keyframesRef.current.reduce((m, k) => Math.max(m, k.time), 0)
      );
      const clamped = Math.max(0, Math.min(maxVisual, nextTime));
      setIsTimelinePlaying(false);
      setIsSequencePlaying(false);
      stopAllAutoAnimations(true);
      viewportRef.current?.pauseAnimation();
      setAnimationOwner('manual');
      setTimelineTime(clamped);
      timelineTimeRef.current = clamped;
      applyPoseAtTime(clamped);
    },
    [applyPoseAtTime, stopAllAutoAnimations]
  );

  const handleRecordKeyframe = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || model.bones.length === 0) return;
    setIsTimelinePlaying(false);
    setIsSequencePlaying(false);
    pushUndoSnapshot();
    const cap = vp.captureCurrentFrameWithHip();
    const roundedTime = Number(timelineTime.toFixed(2));

    setKeyframes((prev) => {
      const existingIdx = prev.findIndex((k) => Math.abs(k.time - roundedTime) < 0.025);
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = {
          ...copy[existingIdx],
          time: roundedTime,
          poses: cap.poses,
          hipOffset: cap.hipOffset,
        };
        return copy;
      }
      return [
        ...prev,
        {
          id: makeId('kf'),
          time: roundedTime,
          easing: motionDefaultEasing,
          hipOffset: cap.hipOffset,
          poses: cap.poses,
        },
      ];
    });
    if (roundedTime > motionDuration) {
      setMotionDuration(Number(Math.ceil(roundedTime).toFixed(1)));
    }
    showInfo(`Keyframe grabado en ${roundedTime.toFixed(2)} s`);
  }, [model.bones.length, timelineTime, motionDefaultEasing, motionDuration, pushUndoSnapshot, showInfo]);

  const handleDeleteKeyframe = useCallback(
    (id: string) => {
      pushUndoSnapshot();
      setKeyframes((prev) => prev.filter((k) => k.id !== id));
      setSelectedKeyframeIds((prev) => prev.filter((sid) => sid !== id));
    },
    [pushUndoSnapshot]
  );

  const handleClearKeyframes = useCallback(() => {
    setIsTimelinePlaying(false);
    pushUndoSnapshot();
    setKeyframes([]);
    setSelectedKeyframeIds([]);
  }, [pushUndoSnapshot]);

  const handleSelectKeyframe = useCallback((id: string, multi: boolean) => {
    setSelectedKeyframeIds((prev) => {
      if (multi) {
        return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      }
      return [id];
    });
  }, []);

  const handleCopyKeyframes = useCallback(() => {
    const selected = keyframes.filter((k) => selectedKeyframeIds.includes(k.id));
    if (selected.length === 0) return;
    setClipboardKeyframes(structuredClone(selected));
    showInfo(`Copiado(s) ${selected.length} keyframe(s)`);
  }, [keyframes, selectedKeyframeIds, showInfo]);

  const handlePasteKeyframes = useCallback(() => {
    if (clipboardKeyframes.length === 0) return;
    pushUndoSnapshot();
    const sorted = [...clipboardKeyframes].sort((a, b) => a.time - b.time);
    const baseT = sorted[0].time;
    const pasted: MotionKeyframe[] = sorted.map((k) => ({
      ...structuredClone(k),
      id: makeId('kf'),
      time: Number(Math.max(0, timelineTime + (k.time - baseT)).toFixed(2)),
    }));
    setKeyframes((prev) => [...prev, ...pasted]);
    setSelectedKeyframeIds(pasted.map((p) => p.id));
    showInfo(`Pegado(s) ${pasted.length} keyframe(s)`);
  }, [clipboardKeyframes, timelineTime, pushUndoSnapshot, showInfo]);

  const handleDuplicateSelectedKeyframes = useCallback(() => {
    const selected = keyframes.filter((k) => selectedKeyframeIds.includes(k.id));
    if (selected.length === 0) return;
    pushUndoSnapshot();
    const copies = selected.map((k) => ({
      ...structuredClone(k),
      id: makeId('kf'),
      time: Number((k.time + 0.25).toFixed(2)),
    }));
    setKeyframes((prev) => [...prev, ...copies]);
    setSelectedKeyframeIds(copies.map((c) => c.id));
  }, [keyframes, selectedKeyframeIds, pushUndoSnapshot]);

  const handleNudgeSelectedKeyframes = useCallback(
    (deltaSec: number) => {
      if (selectedKeyframeIds.length === 0) return;
      pushUndoSnapshot();
      const idSet = new Set(selectedKeyframeIds);
      setKeyframes((prev) =>
        prev.map((k) =>
          idSet.has(k.id)
            ? { ...k, time: Number(Math.max(0, k.time + deltaSec).toFixed(2)) }
            : k
        )
      );
    },
    [selectedKeyframeIds, pushUndoSnapshot]
  );

  const handleDeleteSelectedKeyframes = useCallback(() => {
    if (selectedKeyframeIds.length === 0) return;
    pushUndoSnapshot();
    const idSet = new Set(selectedKeyframeIds);
    setKeyframes((prev) => prev.filter((k) => !idSet.has(k.id)));
    setSelectedKeyframeIds([]);
  }, [selectedKeyframeIds, pushUndoSnapshot]);

  const handleAddMarker = useCallback(
    (label: string) => {
      pushUndoSnapshot();
      const mk: MotionMarker = {
        id: makeId('mk'),
        time: Number(timelineTime.toFixed(2)),
        label,
      };
      setMarkers((prev) => [...prev, mk]);
      showInfo(`Marca añadida: ${label}`);
    },
    [timelineTime, pushUndoSnapshot, showInfo]
  );

  const handleDeleteMarker = useCallback(
    (id: string) => {
      pushUndoSnapshot();
      setMarkers((prev) => prev.filter((m) => m.id !== id));
    },
    [pushUndoSnapshot]
  );

  const handleToggleTimelinePlay = useCallback(() => {
    if (keyframesRef.current.length < 1) return;
    setIsTimelinePlaying((prev) => {
      const next = !prev;
      if (next) {
        setIsSequencePlaying(false);
        stopAllAutoAnimations(true);
        viewportRef.current?.stopAnimation();
        setAnimationOwner('manual');
        if (
          motionLoopModeRef.current === 'once' &&
          timelineTimeRef.current >= motionDurationRef.current - 0.05
        ) {
          timelineTimeRef.current = 0;
          setTimelineTime(0);
        }
      }
      return next;
    });
  }, [stopAllAutoAnimations]);

  const handleStopTimeline = useCallback(() => {
    setIsTimelinePlaying(false);
    setTimelineTime(0);
    timelineTimeRef.current = 0;
    if (keyframesRef.current.length > 0) {
      applyPoseAtTime(0);
    }
  }, [applyPoseAtTime]);

  // NUNCA borrar keyframes al reducir o cambiar la duración
  const handleDurationChange = useCallback(
    (nextDuration: number) => {
      pushUndoSnapshot();
      setMotionDuration(Math.max(0.5, nextDuration));
    },
    [pushUndoSnapshot]
  );

  const handleExportJSON = useCallback(() => {
    if (timelineMode === 'sequence' && activeSequence) {
      handleExportSequence(activeSequence);
      return;
    }
    if (keyframes.length === 0) return;
    const boneMeta: Record<string, BoneMetaEntry> = {};
    model.bones.forEach((b) => {
      const cls = classifyBoneRole(b.name);
      boneMeta[b.id] = { name: b.name, role: cls.role, side: cls.side };
    });
    const now = new Date().toISOString();
    const record: MotionRecord = {
      id: activeMotionId ?? makeId('mot'),
      name: motionName.trim() || 'Mi movimiento',
      description: motionDescription,
      category: motionCategory,
      isPreset: false,
      duration: motionDuration,
      speed: motionSpeed,
      loopMode: motionLoopMode,
      transitionIn: 0.2,
      transitionOut: 0.2,
      defaultEasing: motionDefaultEasing,
      keyframes,
      markers,
      usedBones: extractUsedBones(keyframes),
      boneMeta,
      createdAt: now,
      updatedAt: now,
    };
    handleExportMotion(record);
  }, [
    timelineMode,
    activeSequence,
    handleExportSequence,
    keyframes,
    model.bones,
    activeMotionId,
    motionName,
    motionDescription,
    motionCategory,
    motionDuration,
    motionSpeed,
    motionLoopMode,
    motionDefaultEasing,
    markers,
    handleExportMotion,
  ]);

  const hasBones = model.bones.length > 0;

  // Contenido reutilizable para la pestaña Clips (Clips GLB | Biblioteca | Secuencias)
  const renderClipsArea = () => (
    <div className="h-full flex flex-col min-h-0 overflow-hidden">
      <div className="shrink-0 grid grid-cols-3 gap-1 px-2.5 py-2 border-b border-white/[0.07] bg-[#0f141c]">
        <button
          type="button"
          onClick={() => setClipsSubTab('glb')}
          className={`py-1 px-1 rounded text-[10.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
            clipsSubTab === 'glb'
              ? 'bg-[#e5a93b] text-[#0d1117]'
              : 'text-[#9fb0c4] hover:text-[#e6edf3] hover:bg-white/[0.05]'
          }`}
        >
          Clips GLB
        </button>
        <button
          type="button"
          onClick={() => setClipsSubTab('library')}
          className={`py-1 px-1 rounded text-[10.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
            clipsSubTab === 'library'
              ? 'bg-[#e5a93b] text-[#0d1117]'
              : 'text-[#9fb0c4] hover:text-[#e6edf3] hover:bg-white/[0.05]'
          }`}
        >
          Biblioteca
        </button>
        <button
          type="button"
          onClick={() => {
            setClipsSubTab('sequences');
            setTimelineMode('sequence');
          }}
          className={`py-1 px-1 rounded text-[10.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
            clipsSubTab === 'sequences'
              ? 'bg-[#e5a93b] text-[#0d1117]'
              : 'text-[#9fb0c4] hover:text-[#e6edf3] hover:bg-white/[0.05]'
          }`}
        >
          Secuencias
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden">
        {clipsSubTab === 'glb' ? (
          <AnimationsPanel
            animations={model.animations}
            playbackState={animState}
            onPlay={handleAnimPlay}
            onPause={handleAnimPause}
            onStop={handleAnimStop}
            onSeek={handleAnimSeek}
            onSpeedChange={handleAnimSpeed}
          />
        ) : (
          <MotionLibraryPanel
            mode={clipsSubTab === 'sequences' ? 'sequences' : 'library'}
            userMotions={userMotions}
            presetMotions={presetMotions}
            categories={categories}
            activeMotionId={activeMotionId}
            sequences={sequences}
            activeSequenceId={activeSequence?.id ?? null}
            selectedBlockId={selectedBlockId}
            isSequencePlaying={isSequencePlaying}
            sequencePlayMode={sequencePlayMode}
            sequenceTime={sequenceTime}
            storageNotice={storageNotice}
            onCreateMotion={handleCreateMotion}
            onOpenMotion={openMotionInEditor}
            onDuplicateMotion={handleDuplicateMotion}
            onRenameMotion={handleRenameMotion}
            onDeleteMotion={handleDeleteMotion}
            onExportMotion={handleExportMotion}
            onExportLibrary={handleExportLibrary}
            onImportFile={handleImportFile}
            onAddCategory={handleAddCategory}
            onAddMotionToSequence={handleAddMotionToSequence}
            onAddPauseToSequence={handleAddPauseToSequence}
            onSelectSequence={(id) => {
              setActiveSequenceId(id);
              setSelectedBlockId(null);
              setSequenceTime(0);
              sequenceTimeRef.current = 0;
            }}
            onCreateSequence={handleCreateSequence}
            onUpdateSequenceMeta={(patch) => updateActiveSequence((s) => ({ ...s, ...patch }))}
            onDuplicateSequence={handleDuplicateSequence}
            onDeleteSequence={handleDeleteSequence}
            onExportSequence={handleExportSequence}
            onSelectBlock={setSelectedBlockId}
            onUpdateBlock={handleUpdateBlock}
            onDeleteBlock={handleDeleteBlock}
            onDuplicateBlock={handleDuplicateBlock}
            onMoveBlock={handleMoveBlock}
            onReorderBlockByDrop={handleReorderBlockByDrop}
            onReflowSequence={handleReflowSequence}
            onPlaySequenceFull={handlePlaySequenceFull}
            onPlaySequenceBlock={handlePlaySequenceBlock}
            onPauseSequence={handlePauseSequence}
            onStopSequence={handleStopSequence}
          />
        )}
      </div>
    </div>
  );

  const sharedTimelineProps = {
    motionName,
    duration: motionDuration,
    currentTime: timelineTime,
    keyframes,
    isPlaying: isTimelinePlaying,
    hasBones,
    onMotionNameChange: setMotionName,
    onDurationChange: handleDurationChange,
    onTimeChange: handleTimelineTimeChange,
    onRecordKeyframe: handleRecordKeyframe,
    onDeleteKeyframe: handleDeleteKeyframe,
    onClearKeyframes: handleClearKeyframes,
    onTogglePlay: handleToggleTimelinePlay,
    onStop: handleStopTimeline,
    onExportJSON: handleExportJSON,
    timelineMode,
    onTimelineModeChange: setTimelineMode,
    markers,
    onAddMarker: handleAddMarker,
    onDeleteMarker: handleDeleteMarker,
    selectedKeyframeIds,
    onSelectKeyframe: handleSelectKeyframe,
    onCopyKeyframes: handleCopyKeyframes,
    onPasteKeyframes: handlePasteKeyframes,
    hasClipboard: clipboardKeyframes.length > 0,
    onDuplicateSelectedKeyframes: handleDuplicateSelectedKeyframes,
    onNudgeSelectedKeyframes: handleNudgeSelectedKeyframes,
    onDeleteSelectedKeyframes: handleDeleteSelectedKeyframes,
    speed: motionSpeed,
    onSpeedChange: setMotionSpeed,
    loopMode: motionLoopMode,
    onLoopModeChange: setMotionLoopMode,
    defaultEasing: motionDefaultEasing,
    onDefaultEasingChange: setMotionDefaultEasing,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onSaveToLibrary: handleSaveActiveMotionToLibrary,
    saveLabel: saveBadge,
    activeSequence,
    selectedBlockId,
    sequenceTime,
    isSequencePlaying,
    onSelectSequenceBlock: setSelectedBlockId,
    onSequenceTimeChange: handleSequenceTimeChange,
    onPlaySequenceFull: handlePlaySequenceFull,
    onPlaySequenceBlock: handlePlaySequenceBlock,
    onPauseSequence: handlePauseSequence,
    onStopSequence: handleStopSequence,
    onSequenceLoopChange: (mode: LoopMode) =>
      updateActiveSequence((s) => ({ ...s, loopMode: mode })),
  };

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#0d1117] text-[#e6edf3] overflow-hidden">
      {/* Input oculto para carga local de .glb */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,.gltf"
        onChange={handleFileInputChange}
        className="sr-only"
      />

      {/* Barra superior compacta de una sola fila */}
      <header className="shrink-0 h-14 px-4 flex items-center justify-between gap-3 bg-[#131922] border-b border-white/[0.08] z-30">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-base font-bold tracking-tight text-[#e6edf3] whitespace-nowrap shrink-0">
            Probador GLB
          </span>
          <div className="hidden 2xl:flex items-center gap-2 text-xs text-[#8b949e] min-w-0 truncate">
            <span className="truncate max-w-[180px] text-[#c9d1d9]">{model.fileName}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular whitespace-nowrap">
              {model.bones.length} huesos
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular whitespace-nowrap">
              {model.animations.length}{' '}
              {model.animations.length === 1 ? 'animación' : 'animaciones'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={handleFitSkeleton}
            disabled={!hasBones}
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[#e5a93b]/12 border border-[#e5a93b]/45 text-[#fef3c7] hover:bg-[#e5a93b]/22 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            title="Ajustar esqueleto al modelo"
          >
            <Crosshair className="w-3.5 h-3.5 shrink-0" />
            <span>Ajustar esqueleto al modelo</span>
          </button>

          <button
            type="button"
            onClick={handleExportGLB}
            disabled={isExportingGLB}
            className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white/[0.05] border border-white/[0.12] text-[#e6edf3] hover:bg-white/[0.12] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            title="Exportar GLB corregido"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>{isExportingGLB ? 'Exportando…' : 'Exportar GLB corregido'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSkeleton((s) => !s)}
            disabled={!hasBones}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              showSkeleton && hasBones
                ? 'bg-[#e5a93b]/15 border-[#e5a93b]/50 text-[#fef3c7]'
                : 'bg-white/[0.05] border-white/[0.1] text-[#c9d1d9] hover:text-[#e6edf3] hover:bg-white/[0.1]'
            }`}
            title={showSkeleton ? 'Ocultar esqueleto' : 'Mostrar esqueleto'}
            aria-label={showSkeleton ? 'Ocultar esqueleto' : 'Mostrar esqueleto'}
          >
            <Bone className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">
              {showSkeleton ? 'Ocultar esqueleto' : 'Mostrar esqueleto'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => viewportRef.current?.resetCamera()}
            className="inline-flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1.5 rounded-md text-xs font-medium bg-white/[0.05] border border-white/[0.1] text-[#c9d1d9] hover:text-[#e6edf3] hover:bg-white/[0.1] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Centrar cámara"
            aria-label="Centrar cámara"
          >
            <Focus className="w-3.5 h-3.5 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isFullscreen
                ? 'bg-[#e5a93b]/15 border-[#e5a93b]/50 text-[#fef3c7]'
                : 'bg-white/[0.05] border-white/[0.1] text-[#c9d1d9] hover:text-[#e6edf3] hover:bg-white/[0.1]'
            }`}
            title={isFullscreen ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa'}
            aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden xl:inline">
              {isFullscreen ? 'Salir' : 'Pantalla completa'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 stroke-[2.25] shrink-0" />
            <span>{loading ? 'Cargando…' : 'Cargar .glb'}</span>
          </button>

          <button
            type="button"
            onClick={() => setInspectorOpen((o) => !o)}
            className="hidden lg:inline-flex items-center justify-center p-1.5 rounded-md text-[#c9d1d9] hover:text-[#e6edf3] hover:bg-white/[0.08] transition-colors cursor-pointer"
            title={inspectorOpen ? 'Ocultar panel lateral' : 'Mostrar panel lateral'}
            aria-label={inspectorOpen ? 'Ocultar panel lateral' : 'Mostrar panel lateral'}
          >
            {inspectorOpen ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Línea de estado visible: huesos cargados, exportados y ajuste automático al cargar */}
      <div
        role="status"
        aria-live="polite"
        data-testid="bone-sync-status"
        className="shrink-0 px-4 py-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 bg-[#0f141c] border-b border-white/[0.07] text-[11px] text-[#9fb0c4] font-mono-tabular z-20"
      >
        <span>
          Huesos cargados:{' '}
          <strong className="text-[#e6edf3] font-semibold">{model.bones.length}</strong>
        </span>
        <span aria-hidden="true" className="text-[#4b5563]">
          ·
        </span>
        <span>
          Huesos exportados:{' '}
          <strong className="text-[#e6edf3] font-semibold">
            {lastExportedBoneCount !== null ? lastExportedBoneCount : '—'}
          </strong>
        </span>
        <span aria-hidden="true" className="text-[#4b5563]">
          ·
        </span>
        <span>
          Ajuste automático al cargar:{' '}
          <strong
            className={
              model.autoFitRan
                ? 'text-[#e5a93b] font-semibold'
                : 'text-[#86efac] font-semibold'
            }
          >
            {model.autoFitRan ? 'Sí' : 'No'}
          </strong>
        </span>
      </div>

      {/* Confirmación de importación en línea (nunca sobrescribe sin autorización) */}
      {pendingImport && (
        <div
          role="dialog"
          aria-label="Conflictos al importar movimientos"
          className="shrink-0 px-4 py-2 bg-[#231d13] border-b border-[#e5a93b]/50 flex items-center justify-between gap-3 flex-wrap z-20"
        >
          <span className="text-xs text-[#fef3c7]">
            Se encontraron <strong>{pendingImport.conflicts}</strong> movimiento(s) con el mismo
            nombre o ID. ¿Cómo deseas importarlos?
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => applyImportedPayload(pendingImport.result, false)}
              className="px-2.5 py-1 rounded text-xs font-semibold bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d] cursor-pointer"
            >
              Guardar como copia
            </button>
            <button
              type="button"
              onClick={() => applyImportedPayload(pendingImport.result, true)}
              className="px-2.5 py-1 rounded text-xs font-medium bg-[#da3633]/85 text-white hover:bg-[#da3633] cursor-pointer"
            >
              Sobrescribir
            </button>
            <button
              type="button"
              onClick={() => setPendingImport(null)}
              className="px-2.5 py-1 rounded text-xs font-medium bg-white/[0.08] text-[#e6edf3] hover:bg-white/[0.15] cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Cuerpo principal: responsive móvil / escritorio */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Columna izquierda: Visor 3D + Línea de tiempo (desktop) */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
          <div
            className={
              isFullscreen
                ? 'fixed inset-0 z-50 bg-[#0d1117]'
                : 'flex-1 min-h-[38dvh] relative'
            }
          >
            <Viewport3D
              ref={viewportRef}
              showSkeleton={showSkeleton}
              selectedBoneId={selectedBoneId}
              isTimelinePlaying={isTimelinePlaying || isSequencePlaying}
              animationOwner={animationOwner}
              autoAnimState={autoAnimState}
              onModelLoaded={handleModelLoaded}
              onModelError={handleModelError}
              onLoadingChange={setLoading}
              onAnimationStateChange={setAnimState}
              onFileDropped={handleFileDropped}
              onBoneSelectFromViewport={handleSelectBone}
              onManualBonePositionChanged={setHasUnsavedRigEdits}
              onAutoRigCountsChange={setAutoRigCounts}
            />

            {/* Botón flotante para salir de pantalla completa sin perder el modelo ni los ajustes */}
            {isFullscreen && (
              <button
                type="button"
                onClick={() => setIsFullscreen(false)}
                className="fixed top-3 right-3 z-[60] inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold bg-[#131922] border border-[#e5a93b]/55 text-[#fef3c7] hover:bg-[#1f2937] transition-colors cursor-pointer whitespace-nowrap shadow-lg"
                title="Salir de pantalla completa (Esc)"
                aria-label="Salir de pantalla completa"
              >
                <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                <span>Salir de pantalla completa</span>
              </button>
            )}

            {/* Aviso compacto (error o confirmación) sin desenfoque sobre WebGL */}
            {notice && (
              <div
                role="status"
                className={`absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[92%] flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-medium border ${
                  notice.type === 'error'
                    ? 'bg-[#2a1416] border-[#f87171]/50 text-[#fecaca]'
                    : 'bg-[#1a2230] border-[#e5a93b]/45 text-[#fef3c7]'
                }`}
              >
                {notice.type === 'error' && (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[#f87171]" />
                )}
                <span className="truncate">{notice.text}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="ml-1 opacity-75 hover:opacity-100 cursor-pointer shrink-0"
                  aria-label="Cerrar aviso"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Indicador discreto de cámara y botón para volver al modelo de prueba */}
            <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex items-end justify-between gap-2 z-10">
              <p className="hidden sm:block px-2.5 py-1 rounded bg-[#0d1117]/80 text-[11px] text-[#8b949e]">
                {isFullscreen
                  ? 'Pulsa Esc o el botón para salir · Arrastra para girar'
                  : 'Arrastra para girar · Arrastra el punto dorado para mover el hueso'}
              </p>

              {!model.isSample && (
                <button
                  type="button"
                  onClick={() => viewportRef.current?.loadSample()}
                  className="pointer-events-auto ml-auto inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#131922]/95 border border-white/[0.12] text-[11px] font-medium text-[#c9d1d9] hover:text-[#e6edf3] hover:bg-[#1a2230] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Cargar maniquí de prueba
                </button>
              )}
            </div>
          </div>

          {/* Línea de tiempo inferior en escritorio */}
          <div className="hidden lg:block shrink-0">
            <TimelineDock
              {...sharedTimelineProps}
              collapsed={timelineCollapsed}
              onToggleCollapse={() => setTimelineCollapsed((c) => !c)}
            />
          </div>
        </div>

        {/* Panel inspector lateral en escritorio */}
        {inspectorOpen && (
          <aside className="hidden lg:flex w-[340px] shrink-0 flex-col bg-[#131922] border-l border-white/[0.08] min-h-0">
            <div className="shrink-0 grid grid-cols-3 gap-1 p-2 border-b border-white/[0.08]">
              <button
                type="button"
                onClick={() => setDesktopTab('bones')}
                className={`flex items-center justify-center gap-1 py-2 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  desktopTab === 'bones'
                    ? 'bg-[#1f2937] text-[#fef3c7]'
                    : 'text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.04]'
                }`}
              >
                <Bone className="w-3.5 h-3.5 shrink-0" />
                <span>Huesos</span>
                <span className="font-mono-tabular text-[10px] opacity-75">
                  {model.bones.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setDesktopTab('animations')}
                className={`flex items-center justify-center gap-1 py-2 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  desktopTab === 'animations'
                    ? 'bg-[#1f2937] text-[#fef3c7]'
                    : 'text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.04]'
                }`}
              >
                <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Clips</span>
                <span className="font-mono-tabular text-[10px] opacity-75">
                  {model.animations.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setDesktopTab('auto')}
                className={`flex items-center justify-center gap-1 py-2 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  desktopTab === 'auto'
                    ? 'bg-[#1f2937] text-[#fef3c7]'
                    : 'text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.04]'
                }`}
              >
                <Activity className="w-3.5 h-3.5 shrink-0" />
                <span>Automática</span>
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-hidden">
              {desktopTab === 'bones' && (
                <BonesPanel
                  bones={model.bones}
                  selectedBoneId={selectedBoneId}
                  selectedRotation={selectedRotation}
                  selectedBoneTiltDeg={selectedBoneId ? boneTiltsDeg[selectedBoneId] ?? 0 : 0}
                  modelTiltDeg={modelTiltDeg}
                  dimensions={model.dimensions}
                  fitReport={model.fitReport}
                  hasUnsavedRigEdits={hasUnsavedRigEdits}
                  isExportingGLB={isExportingGLB}
                  onSelectBone={handleSelectBone}
                  onRotationChange={handleBoneRotationChange}
                  onBoneTiltChange={handleBoneTiltChange}
                  onResetBoneTilt={handleResetBoneTilt}
                  onModelTiltChange={handleModelTiltChange}
                  onResetModelTilt={handleResetModelTilt}
                  onResetBone={handleResetBone}
                  onResetAllBones={handleResetAllBones}
                  onFitSkeleton={handleFitSkeleton}
                  onSaveAdjustment={handleSaveAdjustment}
                  onDiscardAdjustment={handleDiscardAdjustment}
                  onExportGLB={handleExportGLB}
                />
              )}
              {desktopTab === 'animations' && renderClipsArea()}
              {desktopTab === 'auto' && (
                <AutoAnimationPanel
                  state={autoAnimState}
                  boneCounts={autoRigCounts}
                  hasBones={hasBones}
                  onChange={handleAutoAnimChange}
                  onStopAll={() => stopAllAutoAnimations(false)}
                  isCapturing={isCapturing}
                  capturedFrameCount={capturedFrameCount}
                  capturedDuration={capturedDuration}
                  hasCapturedMotion={Boolean(capturedMotion)}
                  onStartCapture={handleStartCapture}
                  onStopCapture={handleStopCapture}
                  onOpenCapturedInEditor={handleOpenCapturedInEditor}
                  onSaveCapturedToLibrary={handleSaveCapturedToLibrary}
                />
              )}
            </div>
          </aside>
        )}

        {/* Panel inferior con pestañas táctiles para celular y tablet */}
        <section className="flex lg:hidden flex-col h-[48dvh] min-h-[280px] max-h-[54dvh] shrink-0 bg-[#131922] border-t border-white/[0.08]">
          <div className="shrink-0 grid grid-cols-4 gap-1 p-1.5 border-b border-white/[0.08]">
            <button
              type="button"
              onClick={() => setMobileTab('bones')}
              className={`flex items-center justify-center gap-1 py-2 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mobileTab === 'bones' ? 'bg-[#1f2937] text-[#fef3c7]' : 'text-[#8b949e]'
              }`}
            >
              <Bone className="w-3.5 h-3.5 shrink-0" />
              <span>Huesos</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('animations')}
              className={`flex items-center justify-center gap-1 py-2 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mobileTab === 'animations' ? 'bg-[#1f2937] text-[#fef3c7]' : 'text-[#8b949e]'
              }`}
            >
              <PlayCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Clips</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('auto')}
              className={`flex items-center justify-center gap-1 py-2 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mobileTab === 'auto' ? 'bg-[#1f2937] text-[#fef3c7]' : 'text-[#8b949e]'
              }`}
            >
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span>Auto</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('timeline')}
              className={`flex items-center justify-center gap-1 py-2 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mobileTab === 'timeline' ? 'bg-[#1f2937] text-[#fef3c7]' : 'text-[#8b949e]'
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>Tiempo</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            {mobileTab === 'bones' && (
              <BonesPanel
                bones={model.bones}
                selectedBoneId={selectedBoneId}
                selectedRotation={selectedRotation}
                selectedBoneTiltDeg={selectedBoneId ? boneTiltsDeg[selectedBoneId] ?? 0 : 0}
                modelTiltDeg={modelTiltDeg}
                dimensions={model.dimensions}
                fitReport={model.fitReport}
                hasUnsavedRigEdits={hasUnsavedRigEdits}
                isExportingGLB={isExportingGLB}
                onSelectBone={handleSelectBone}
                onRotationChange={handleBoneRotationChange}
                onBoneTiltChange={handleBoneTiltChange}
                onResetBoneTilt={handleResetBoneTilt}
                onModelTiltChange={handleModelTiltChange}
                onResetModelTilt={handleResetModelTilt}
                onResetBone={handleResetBone}
                onResetAllBones={handleResetAllBones}
                onFitSkeleton={handleFitSkeleton}
                onSaveAdjustment={handleSaveAdjustment}
                onDiscardAdjustment={handleDiscardAdjustment}
                onExportGLB={handleExportGLB}
              />
            )}
            {mobileTab === 'animations' && renderClipsArea()}
            {mobileTab === 'auto' && (
              <AutoAnimationPanel
                state={autoAnimState}
                boneCounts={autoRigCounts}
                hasBones={hasBones}
                onChange={handleAutoAnimChange}
                onStopAll={() => stopAllAutoAnimations(false)}
                isCapturing={isCapturing}
                capturedFrameCount={capturedFrameCount}
                capturedDuration={capturedDuration}
                hasCapturedMotion={Boolean(capturedMotion)}
                onStartCapture={handleStartCapture}
                onStopCapture={handleStopCapture}
                onOpenCapturedInEditor={handleOpenCapturedInEditor}
                onSaveCapturedToLibrary={handleSaveCapturedToLibrary}
              />
            )}
            {mobileTab === 'timeline' && (
              <div className="h-full overflow-y-auto">
                <TimelineDock {...sharedTimelineProps} />
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
