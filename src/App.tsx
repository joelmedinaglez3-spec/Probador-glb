import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bone,
  Clock,
  Crosshair,
  Download,
  Focus,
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
import { TimelineDock } from './components/TimelineDock';
import type {
  AnimationPlaybackState,
  AutoAnimationState,
  AutoRigBoneCounts,
  BoneEulerDeg,
  ExportedMotionJSON,
  KeyframeData,
  LoadedModelSummary,
} from './types/rig';
import { downloadMotionJSON } from './lib/threeUtils';
import { DEFAULT_AUTO_ANIMATION_STATE } from './lib/autoAnimation';

type DesktopTab = 'bones' | 'animations' | 'auto';
type MobileTab = 'bones' | 'animations' | 'auto' | 'timeline';

function sampleKeyframesAtTime(
  keyframes: KeyframeData[],
  time: number,
  duration: number
): {
  mode: 'single';
  poses: KeyframeData['poses'];
} | {
  mode: 'blend';
  from: KeyframeData['poses'];
  to: KeyframeData['poses'];
  alpha: number;
} | null {
  if (keyframes.length === 0) return null;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (sorted.length === 1) {
    return { mode: 'single', poses: sorted[0].poses };
  }

  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  // Si hay coincidencia exacta con un keyframe
  const exact = sorted.find((k) => Math.abs(k.time - time) < 0.005);
  if (exact) {
    return { mode: 'single', poses: exact.poses };
  }

  // Entre dos keyframes internos
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (time >= a.time && time <= b.time) {
      const span = Math.max(b.time - a.time, 0.0001);
      return {
        mode: 'blend',
        from: a.poses,
        to: b.poses,
        alpha: (time - a.time) / span,
      };
    }
  }

  // Envolvente circular para bucle suave (desde el último hacia el primero)
  const wrapSpan = Math.max(duration - last.time + first.time, 0.0001);
  if (time > last.time) {
    const alpha = (time - last.time) / wrapSpan;
    return { mode: 'blend', from: last.poses, to: first.poses, alpha };
  }
  const alpha = (duration - last.time + time) / wrapSpan;
  return { mode: 'blend', from: last.poses, to: first.poses, alpha };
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
  const [hasUnsavedRigEdits, setHasUnsavedRigEdits] = useState(false);
  const [isExportingGLB, setIsExportingGLB] = useState(false);

  const [desktopTab, setDesktopTab] = useState<DesktopTab>('bones');
  const [mobileTab, setMobileTab] = useState<MobileTab>('bones');
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [timelineCollapsed, setTimelineCollapsed] = useState(false);

  const [animState, setAnimState] = useState<AnimationPlaybackState>({
    activeIndex: null,
    status: 'stopped',
    time: 0,
    duration: 0,
    speed: 1,
  });

  // Estado del creador de movimientos con keyframes
  const [motionName, setMotionName] = useState('Mi movimiento');
  const [motionDuration, setMotionDuration] = useState(4);
  const [timelineTime, setTimelineTime] = useState(0);
  const [keyframes, setKeyframes] = useState<KeyframeData[]>([]);
  const [isTimelinePlaying, setIsTimelinePlaying] = useState(false);

  // Estado de la sección Animación automática
  const [autoAnimState, setAutoAnimState] = useState<AutoAnimationState>(
    DEFAULT_AUTO_ANIMATION_STATE
  );
  const [autoRigCounts, setAutoRigCounts] = useState<AutoRigBoneCounts | null>(
    null
  );

  const stopAllAutoAnimations = useCallback(() => {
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
  }, []);

  const handleAutoAnimChange = useCallback((next: AutoAnimationState) => {
    const anyActive =
      next.leanForward.active ||
      next.seatedLean.active ||
      next.walk.active ||
      next.hipSway.active;
    if (anyActive) {
      setIsTimelinePlaying(false);
      viewportRef.current?.pauseAnimation();
    }
    setAutoAnimState(next);
  }, []);

  const keyframesRef = useRef(keyframes);
  keyframesRef.current = keyframes;

  const motionDurationRef = useRef(motionDuration);
  motionDurationRef.current = motionDuration;

  const selectedBoneIdRef = useRef(selectedBoneId);
  selectedBoneIdRef.current = selectedBoneId;

  const timelineTimeRef = useRef(timelineTime);
  timelineTimeRef.current = timelineTime;

  // Mostrar avisos temporales breves para confirmaciones info
  const showInfo = useCallback((text: string) => {
    setNotice({ type: 'info', text });
  }, []);

  useEffect(() => {
    if (!notice || notice.type === 'error') return;
    const timer = window.setTimeout(() => setNotice(null), 2800);
    return () => clearTimeout(timer);
  }, [notice]);

  const applyPoseAtTime = useCallback((t: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const sample = sampleKeyframesAtTime(
      keyframesRef.current,
      t,
      motionDurationRef.current
    );
    if (!sample) return;
    if (sample.mode === 'single') {
      vp.applySinglePose(sample.poses);
    } else {
      vp.applyInterpolatedPose(sample.from, sample.to, sample.alpha);
    }
    if (selectedBoneIdRef.current) {
      setSelectedRotation(vp.getBoneRotation(selectedBoneIdRef.current));
    }
  }, []);

  // Bucle de reproducción interpolando entre keyframes
  useEffect(() => {
    if (!isTimelinePlaying) return;
    if (keyframesRef.current.length < 2) {
      setIsTimelinePlaying(false);
      return;
    }

    let rafId = 0;
    let lastNow = performance.now();
    let lastUiSync = 0;
    let localTime = timelineTimeRef.current;

    const tick = (now: number) => {
      const dt = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;
      const dur = Math.max(motionDurationRef.current, 0.5);
      localTime = (localTime + dt) % dur;
      timelineTimeRef.current = localTime;

      const vp = viewportRef.current;
      if (vp) {
        const sample = sampleKeyframesAtTime(keyframesRef.current, localTime, dur);
        if (sample) {
          if (sample.mode === 'single') {
            vp.applySinglePose(sample.poses);
          } else {
            vp.applyInterpolatedPose(sample.from, sample.to, sample.alpha);
          }
        }
      }

      if (now - lastUiSync > 50) {
        lastUiSync = now;
        setTimelineTime(Number(localTime.toFixed(2)));
        if (vp && selectedBoneIdRef.current) {
          setSelectedRotation(vp.getBoneRotation(selectedBoneIdRef.current));
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isTimelinePlaying]);

  const handleModelLoaded = useCallback((summary: LoadedModelSummary) => {
    setModel(summary);
    setNotice(null);
    setIsTimelinePlaying(false);
    stopAllAutoAnimations();
    setKeyframes([]);
    setTimelineTime(0);
    setHasUnsavedRigEdits(false);
    if (summary.bones.length > 0) {
      setSelectedBoneId(summary.bones[0].id);
      setSelectedRotation({ x: 0, y: 0, z: 0 });
    } else {
      setSelectedBoneId(null);
      setSelectedRotation({ x: 0, y: 0, z: 0 });
    }
    if (!summary.isSample) {
      if (summary.fitReport) {
        showInfo(
          `Cargado y ajustado: ${summary.fileName} (${summary.fitReport.adjustedBones} huesos reubicados · frente ${summary.fitReport.frontAxisLabel})`
        );
      } else {
        showInfo(
          `Cargado: ${summary.fileName} (${summary.bones.length} huesos, ${summary.animations.length} animaciones)`
        );
      }
    }
  }, [showInfo, stopAllAutoAnimations]);

  const handleModelError = useCallback((message: string) => {
    setNotice({ type: 'error', text: message });
  }, []);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      viewportRef.current?.loadFile(file);
    }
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

  const handleBoneRotationChange = useCallback((boneId: string, next: BoneEulerDeg) => {
    setIsTimelinePlaying(false);
    stopAllAutoAnimations();
    setSelectedRotation(next);
    viewportRef.current?.setBoneRotation(boneId, next);
  }, [stopAllAutoAnimations]);

  const handleResetBone = useCallback((boneId: string) => {
    setIsTimelinePlaying(false);
    stopAllAutoAnimations();
    viewportRef.current?.resetBone(boneId);
    setSelectedRotation({ x: 0, y: 0, z: 0 });
  }, [stopAllAutoAnimations]);

  const handleResetAllBones = useCallback(() => {
    setIsTimelinePlaying(false);
    stopAllAutoAnimations();
    viewportRef.current?.resetAllBones();
    setSelectedRotation({ x: 0, y: 0, z: 0 });
  }, [stopAllAutoAnimations]);

  const handleFitSkeleton = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    setIsTimelinePlaying(false);
    stopAllAutoAnimations();
    const report = vp.fitSkeleton();
    if (!report) {
      setNotice({ type: 'error', text: 'Este modelo no tiene huesos para ajustar.' });
      return;
    }
    setModel((prev) => ({
      ...prev,
      dimensions: report.dimensions,
      fitReport: report,
    }));
    setHasUnsavedRigEdits(false);
    setSelectedRotation({ x: 0, y: 0, z: 0 });
    showInfo(
      `Esqueleto ajustado (${report.dimensions.width.toFixed(2)}×${report.dimensions.height.toFixed(2)}×${report.dimensions.depth.toFixed(2)} · frente ${report.frontAxisLabel})`
    );
  }, [showInfo, stopAllAutoAnimations]);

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
    showInfo('Ajuste guardado y pesos de piel recalculados');
  }, [showInfo]);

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
    try {
      const outName = await vp.exportCorrectedGLB(model.fileName);
      showInfo(`GLB corregido descargado: ${outName}`);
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
  }, [isExportingGLB, model.fileName, showInfo]);

  const handleAnimPlay = useCallback((index: number) => {
    setIsTimelinePlaying(false);
    stopAllAutoAnimations();
    viewportRef.current?.playAnimation(index);
  }, [stopAllAutoAnimations]);

  const handleAnimPause = useCallback(() => {
    viewportRef.current?.pauseAnimation();
    if (selectedBoneIdRef.current && viewportRef.current) {
      setSelectedRotation(viewportRef.current.getBoneRotation(selectedBoneIdRef.current));
    }
  }, []);

  const handleAnimStop = useCallback(() => {
    viewportRef.current?.stopAnimation();
    setSelectedRotation({ x: 0, y: 0, z: 0 });
  }, []);

  const handleAnimSeek = useCallback((time: number) => {
    setIsTimelinePlaying(false);
    viewportRef.current?.seekAnimation(time);
    if (selectedBoneIdRef.current && viewportRef.current) {
      setSelectedRotation(viewportRef.current.getBoneRotation(selectedBoneIdRef.current));
    }
  }, []);

  const handleAnimSpeed = useCallback((speed: number) => {
    viewportRef.current?.setAnimationSpeed(speed);
  }, []);

  // Controles de línea de tiempo
  const handleTimelineTimeChange = useCallback(
    (nextTime: number) => {
      const clamped = Math.max(0, Math.min(motionDurationRef.current, nextTime));
      setIsTimelinePlaying(false);
      stopAllAutoAnimations();
      viewportRef.current?.pauseAnimation();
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
    const poses = vp.captureAllBonePoses();
    const roundedTime = Number(timelineTime.toFixed(2));

    setKeyframes((prev) => {
      const existingIdx = prev.findIndex((k) => Math.abs(k.time - roundedTime) < 0.025);
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = { ...copy[existingIdx], time: roundedTime, poses };
        return copy;
      }
      return [
        ...prev,
        {
          id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          time: roundedTime,
          poses,
        },
      ];
    });
    showInfo(`Keyframe grabado en ${roundedTime.toFixed(2)} s`);
  }, [model.bones.length, timelineTime, showInfo]);

  const handleDeleteKeyframe = useCallback((id: string) => {
    setKeyframes((prev) => prev.filter((k) => k.id !== id));
  }, []);

  const handleClearKeyframes = useCallback(() => {
    setIsTimelinePlaying(false);
    setKeyframes([]);
  }, []);

  const handleToggleTimelinePlay = useCallback(() => {
    if (keyframesRef.current.length < 2) return;
    setIsTimelinePlaying((prev) => {
      const next = !prev;
      if (next) {
        stopAllAutoAnimations();
        viewportRef.current?.stopAnimation();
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

  const handleDurationChange = useCallback((nextDuration: number) => {
    setMotionDuration(nextDuration);
    setTimelineTime((t) => Math.min(t, nextDuration));
    setKeyframes((prev) => prev.filter((k) => k.time <= nextDuration + 0.001));
  }, []);

  const handleExportJSON = useCallback(() => {
    if (keyframes.length === 0) return;
    const sorted = [...keyframes].sort((a, b) => a.time - b.time);
    const idToName = new Map(model.bones.map((b) => [b.id, b.name]));

    const payload: ExportedMotionJSON = {
      nombre: motionName.trim() || 'Mi movimiento',
      modelo: model.fileName,
      duracion: motionDuration,
      exportadoEn: new Date().toISOString(),
      tiempos: sorted.map((k) => k.time),
      huesos: model.bones.map((b) => b.name),
      keyframes: sorted.map((k) => {
        const rotaciones: ExportedMotionJSON['keyframes'][number]['rotaciones'] = {};
        for (const [boneId, pose] of Object.entries(k.poses)) {
          const boneName = idToName.get(boneId) ?? boneId;
          rotaciones[boneName] = {
            x: pose.x,
            y: pose.y,
            z: pose.z,
            quaternion: pose.quaternion,
          };
        }
        return {
          tiempo: k.time,
          rotaciones,
        };
      }),
    };

    downloadMotionJSON(payload);
    showInfo('Movimiento exportado como archivo JSON');
  }, [keyframes, model.bones, model.fileName, motionDuration, motionName, showInfo]);

  const hasBones = model.bones.length > 0;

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
              {model.animations.length} {model.animations.length === 1 ? 'animación' : 'animaciones'}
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

      {/* Cuerpo principal: responsive móvil / escritorio */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Columna izquierda: Visor 3D + Línea de tiempo (desktop) */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
          <div className="flex-1 min-h-[38dvh] relative">
            <Viewport3D
              ref={viewportRef}
              showSkeleton={showSkeleton}
              selectedBoneId={selectedBoneId}
              isTimelinePlaying={isTimelinePlaying}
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
                Arrastra para girar · Arrastra el punto dorado para mover el hueso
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
              motionName={motionName}
              duration={motionDuration}
              currentTime={timelineTime}
              keyframes={keyframes}
              isPlaying={isTimelinePlaying}
              hasBones={hasBones}
              collapsed={timelineCollapsed}
              onToggleCollapse={() => setTimelineCollapsed((c) => !c)}
              onMotionNameChange={setMotionName}
              onDurationChange={handleDurationChange}
              onTimeChange={handleTimelineTimeChange}
              onRecordKeyframe={handleRecordKeyframe}
              onDeleteKeyframe={handleDeleteKeyframe}
              onClearKeyframes={handleClearKeyframes}
              onTogglePlay={handleToggleTimelinePlay}
              onStop={handleStopTimeline}
              onExportJSON={handleExportJSON}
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
                  dimensions={model.dimensions}
                  fitReport={model.fitReport}
                  hasUnsavedRigEdits={hasUnsavedRigEdits}
                  isExportingGLB={isExportingGLB}
                  onSelectBone={handleSelectBone}
                  onRotationChange={handleBoneRotationChange}
                  onResetBone={handleResetBone}
                  onResetAllBones={handleResetAllBones}
                  onFitSkeleton={handleFitSkeleton}
                  onSaveAdjustment={handleSaveAdjustment}
                  onDiscardAdjustment={handleDiscardAdjustment}
                  onExportGLB={handleExportGLB}
                />
              )}
              {desktopTab === 'animations' && (
                <AnimationsPanel
                  animations={model.animations}
                  playbackState={animState}
                  onPlay={handleAnimPlay}
                  onPause={handleAnimPause}
                  onStop={handleAnimStop}
                  onSeek={handleAnimSeek}
                  onSpeedChange={handleAnimSpeed}
                />
              )}
              {desktopTab === 'auto' && (
                <AutoAnimationPanel
                  state={autoAnimState}
                  boneCounts={autoRigCounts}
                  hasBones={hasBones}
                  onChange={handleAutoAnimChange}
                  onStopAll={stopAllAutoAnimations}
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
                mobileTab === 'bones'
                  ? 'bg-[#1f2937] text-[#fef3c7]'
                  : 'text-[#8b949e]'
              }`}
            >
              <Bone className="w-3.5 h-3.5 shrink-0" />
              <span>Huesos</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('animations')}
              className={`flex items-center justify-center gap-1 py-2 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mobileTab === 'animations'
                  ? 'bg-[#1f2937] text-[#fef3c7]'
                  : 'text-[#8b949e]'
              }`}
            >
              <PlayCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Clips</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('auto')}
              className={`flex items-center justify-center gap-1 py-2 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mobileTab === 'auto'
                  ? 'bg-[#1f2937] text-[#fef3c7]'
                  : 'text-[#8b949e]'
              }`}
            >
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span>Auto</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('timeline')}
              className={`flex items-center justify-center gap-1 py-2 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mobileTab === 'timeline'
                  ? 'bg-[#1f2937] text-[#fef3c7]'
                  : 'text-[#8b949e]'
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>Tiempo</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto">
            {mobileTab === 'bones' && (
              <BonesPanel
                bones={model.bones}
                selectedBoneId={selectedBoneId}
                selectedRotation={selectedRotation}
                dimensions={model.dimensions}
                fitReport={model.fitReport}
                hasUnsavedRigEdits={hasUnsavedRigEdits}
                isExportingGLB={isExportingGLB}
                onSelectBone={handleSelectBone}
                onRotationChange={handleBoneRotationChange}
                onResetBone={handleResetBone}
                onResetAllBones={handleResetAllBones}
                onFitSkeleton={handleFitSkeleton}
                onSaveAdjustment={handleSaveAdjustment}
                onDiscardAdjustment={handleDiscardAdjustment}
                onExportGLB={handleExportGLB}
              />
            )}
            {mobileTab === 'animations' && (
              <AnimationsPanel
                animations={model.animations}
                playbackState={animState}
                onPlay={handleAnimPlay}
                onPause={handleAnimPause}
                onStop={handleAnimStop}
                onSeek={handleAnimSeek}
                onSpeedChange={handleAnimSpeed}
              />
            )}
            {mobileTab === 'auto' && (
              <AutoAnimationPanel
                state={autoAnimState}
                boneCounts={autoRigCounts}
                hasBones={hasBones}
                onChange={handleAutoAnimChange}
                onStopAll={stopAllAutoAnimations}
              />
            )}
            {mobileTab === 'timeline' && (
              <TimelineDock
                motionName={motionName}
                duration={motionDuration}
                currentTime={timelineTime}
                keyframes={keyframes}
                isPlaying={isTimelinePlaying}
                hasBones={hasBones}
                onMotionNameChange={setMotionName}
                onDurationChange={handleDurationChange}
                onTimeChange={handleTimelineTimeChange}
                onRecordKeyframe={handleRecordKeyframe}
                onDeleteKeyframe={handleDeleteKeyframe}
                onClearKeyframes={handleClearKeyframes}
                onTogglePlay={handleToggleTimelinePlay}
                onStop={handleStopTimeline}
                onExportJSON={handleExportJSON}
              />
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
