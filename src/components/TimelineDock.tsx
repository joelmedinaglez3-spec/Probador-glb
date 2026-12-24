import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  Flag,
  Pause,
  Play,
  Plus,
  Redo2,
  Save,
  Square,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { KeyframeData } from '../types/rig';
import {
  EASING_LABELS,
  LOOP_MODE_LABELS,
  type EasingType,
  type LoopMode,
  type MotionMarker,
  type MotionSequence,
} from '../types/motion';
import { formatSeconds } from '../lib/threeUtils';
import { getSequenceTotalDuration } from '../lib/motionMath';

interface TimelineDockProps {
  motionName: string;
  duration: number;
  currentTime: number;
  keyframes: KeyframeData[];
  isPlaying: boolean;
  hasBones: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onMotionNameChange: (name: string) => void;
  onDurationChange: (duration: number) => void;
  onTimeChange: (time: number) => void;
  onRecordKeyframe: () => void;
  onDeleteKeyframe: (id: string) => void;
  onClearKeyframes: () => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onExportJSON: () => void;
  // Fase 2 (todos opcionales para compatibilidad)
  timelineMode?: 'keyframes' | 'sequence';
  onTimelineModeChange?: (mode: 'keyframes' | 'sequence') => void;
  markers?: MotionMarker[];
  onAddMarker?: (label: string) => void;
  onDeleteMarker?: (id: string) => void;
  selectedKeyframeIds?: string[];
  onSelectKeyframe?: (id: string, multi: boolean) => void;
  onCopyKeyframes?: () => void;
  onPasteKeyframes?: () => void;
  hasClipboard?: boolean;
  onDuplicateSelectedKeyframes?: () => void;
  onNudgeSelectedKeyframes?: (deltaSec: number) => void;
  onDeleteSelectedKeyframes?: () => void;
  speed?: number;
  onSpeedChange?: (speed: number) => void;
  loopMode?: LoopMode;
  onLoopModeChange?: (mode: LoopMode) => void;
  defaultEasing?: EasingType;
  onDefaultEasingChange?: (easing: EasingType) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onSaveToLibrary?: () => void;
  saveLabel?: string;
  // Secuencia en línea de tiempo
  activeSequence?: MotionSequence | null;
  selectedBlockId?: string | null;
  sequenceTime?: number;
  isSequencePlaying?: boolean;
  onSelectSequenceBlock?: (blockId: string) => void;
  onSequenceTimeChange?: (time: number) => void;
  onPlaySequenceFull?: () => void;
  onPlaySequenceBlock?: (blockId: string) => void;
  onPauseSequence?: () => void;
  onStopSequence?: () => void;
  onSequenceLoopChange?: (mode: LoopMode) => void;
}

const ZOOM_LEVELS = [1, 1.5, 2, 4];

export const TimelineDock: React.FC<TimelineDockProps> = ({
  motionName,
  duration,
  currentTime,
  keyframes,
  isPlaying,
  hasBones,
  collapsed = false,
  onToggleCollapse,
  onMotionNameChange,
  onDurationChange,
  onTimeChange,
  onRecordKeyframe,
  onDeleteKeyframe,
  onClearKeyframes,
  onTogglePlay,
  onStop,
  onExportJSON,
  timelineMode = 'keyframes',
  onTimelineModeChange,
  markers = [],
  onAddMarker,
  onDeleteMarker,
  selectedKeyframeIds = [],
  onSelectKeyframe,
  onCopyKeyframes,
  onPasteKeyframes,
  hasClipboard = false,
  onDuplicateSelectedKeyframes,
  onNudgeSelectedKeyframes,
  onDeleteSelectedKeyframes,
  speed = 1,
  onSpeedChange,
  loopMode = 'once',
  onLoopModeChange,
  defaultEasing = 'easeInOut',
  onDefaultEasingChange,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onSaveToLibrary,
  saveLabel,
  activeSequence = null,
  selectedBlockId = null,
  sequenceTime = 0,
  isSequencePlaying = false,
  onSelectSequenceBlock,
  onSequenceTimeChange,
  onPlaySequenceFull,
  onPlaySequenceBlock,
  onPauseSequence,
  onStopSequence,
  onSequenceLoopChange,
}) => {
  const [zoomIdx, setZoomIdx] = useState(0);
  const [addingMarker, setAddingMarker] = useState(false);
  const [markerDraft, setMarkerDraft] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const zoom = ZOOM_LEVELS[zoomIdx] ?? 1;

  const sortedKeyframes = useMemo(
    () => [...keyframes].sort((a, b) => a.time - b.time),
    [keyframes]
  );

  // Nunca borramos ni ocultamos keyframes fuera de la duración declarada
  const visualDuration = useMemo(() => {
    const maxKf = sortedKeyframes.reduce((m, k) => Math.max(m, k.time), 0);
    const maxMk = markers.reduce((m, mk) => Math.max(m, mk.time), 0);
    return Math.max(duration, maxKf, maxMk, 0.5);
  }, [duration, sortedKeyframes, markers]);

  const seqDuration = useMemo(
    () => Math.max(activeSequence ? getSequenceTotalDuration(activeSequence.blocks) : 0, 2),
    [activeSequence]
  );

  const activeTotalDuration = timelineMode === 'sequence' ? seqDuration : visualDuration;
  const activeTime = timelineMode === 'sequence' ? sequenceTime : currentTime;

  const ticks = useMemo(() => {
    const count = activeTotalDuration <= 4 ? 4 : activeTotalDuration <= 10 ? 8 : 10;
    return Array.from({ length: count + 1 }, (_, i) => (activeTotalDuration / count) * i);
  }, [activeTotalDuration]);

  const progressPct =
    activeTotalDuration > 0
      ? Math.min(100, Math.max(0, (activeTime / activeTotalDuration) * 100))
      : 0;

  const handleMarkerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const label = markerDraft.trim() || `Marca ${markers.length + 1}`;
    onAddMarker?.(label);
    setMarkerDraft('');
    setAddingMarker(false);
  };

  return (
    <section
      aria-label="Editor de línea de tiempo y keyframes"
      className="bg-[#131922] border-t border-white/[0.08] flex flex-col shrink-0 select-none overflow-hidden"
    >
      {/* Barra superior compacta */}
      <div className="px-2.5 sm:px-3.5 py-1.5 border-b border-white/[0.06] flex items-center gap-1.5 flex-wrap">
        {onTimelineModeChange && (
          <div className="inline-flex rounded-md bg-[#0d1117] border border-white/[0.08] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onTimelineModeChange('keyframes')}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                timelineMode === 'keyframes'
                  ? 'bg-[#e5a93b] text-[#0d1117]'
                  : 'text-[#9fb0c4] hover:text-[#e6edf3]'
              }`}
            >
              Keyframes
            </button>
            <button
              type="button"
              onClick={() => onTimelineModeChange('sequence')}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                timelineMode === 'sequence'
                  ? 'bg-[#e5a93b] text-[#0d1117]'
                  : 'text-[#9fb0c4] hover:text-[#e6edf3]'
              }`}
            >
              Secuencia
            </button>
          </div>
        )}

        {timelineMode === 'keyframes' ? (
          <>
            <input
              type="text"
              value={motionName}
              onChange={(e) => onMotionNameChange(e.target.value)}
              aria-label="Nombre del movimiento"
              className="w-32 sm:w-44 min-w-0 bg-[#0d1117] border border-white/[0.1] rounded px-2 py-1 text-[11.5px] font-medium text-[#e6edf3] focus:outline-none focus:border-[#e5a93b]/70"
            />
            <button
              type="button"
              onClick={onTogglePlay}
              disabled={keyframes.length < 1}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#e5a93b] text-[#0d1117] text-[11px] font-semibold hover:bg-[#f0b94d] disabled:opacity-35 cursor-pointer whitespace-nowrap"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3 h-3 fill-current" />
                  Pausar
                </>
              ) : (
                <>
                  <Play className="w-3 h-3 fill-current" />
                  Reproducir
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onStop}
              aria-label="Detener movimiento"
              title="Detener"
              className="p-1 rounded bg-white/[0.06] border border-white/[0.1] text-[#e6edf3] hover:bg-white/[0.12] cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
            </button>
            <button
              type="button"
              onClick={onRecordKeyframe}
              disabled={!hasBones}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#e5a93b]/15 border border-[#e5a93b]/45 text-[#fef3c7] text-[11px] font-semibold hover:bg-[#e5a93b]/25 disabled:opacity-35 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3" />
              Grabar kf
            </button>
            {onSaveToLibrary && (
              <button
                type="button"
                onClick={onSaveToLibrary}
                disabled={!hasBones}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.06] border border-white/[0.1] text-[#e6edf3] text-[11px] font-medium hover:bg-white/[0.12] cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3 h-3" />
                {saveLabel ?? 'Guardar'}
              </button>
            )}
          </>
        ) : (
          <>
            <span className="text-[11.5px] font-semibold text-[#e6edf3] truncate max-w-[140px]">
              {activeSequence?.name ?? 'Sin secuencia'}
            </span>
            {isSequencePlaying ? (
              <button
                type="button"
                onClick={onPauseSequence}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#e5a93b]/20 border border-[#e5a93b]/55 text-[#fef3c7] text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                <Pause className="w-3 h-3 fill-current" />
                Pausar
              </button>
            ) : (
              <button
                type="button"
                onClick={onPlaySequenceFull}
                disabled={!activeSequence || activeSequence.blocks.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#e5a93b] text-[#0d1117] text-[11px] font-semibold hover:bg-[#f0b94d] disabled:opacity-35 cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3 h-3 fill-current" />
                Reproducir todo
              </button>
            )}
            {selectedBlockId && onPlaySequenceBlock && (
              <button
                type="button"
                onClick={() => onPlaySequenceBlock(selectedBlockId)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.06] border border-white/[0.1] text-[#fef3c7] text-[11px] font-medium hover:bg-white/[0.12] cursor-pointer whitespace-nowrap"
              >
                <Play className="w-2.5 h-2.5 fill-current" />
                Bloque
              </button>
            )}
            <button
              type="button"
              onClick={onStopSequence}
              aria-label="Detener secuencia"
              className="p-1 rounded bg-white/[0.06] border border-white/[0.1] text-[#e6edf3] hover:bg-white/[0.12] cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
            </button>
            {activeSequence && onSequenceLoopChange && (
              <select
                value={activeSequence.loopMode}
                onChange={(e) => onSequenceLoopChange(e.target.value as LoopMode)}
                aria-label="Modo de repetición de secuencia"
                className="bg-[#0d1117] border border-white/[0.1] rounded px-1.5 py-1 text-[10.5px] text-[#e6edf3]"
              >
                {(Object.keys(LOOP_MODE_LABELS) as LoopMode[]).map((lm) => (
                  <option key={lm} value={lm}>
                    {LOOP_MODE_LABELS[lm]}
                  </option>
                ))}
              </select>
            )}
          </>
        )}

        {/* Controles derechos */}
        <div className="flex items-center gap-1 ml-auto">
          {timelineMode === 'keyframes' && onUndo && onRedo && (
            <>
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                title="Deshacer"
                aria-label="Deshacer"
                className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] hover:bg-white/[0.12] disabled:opacity-30 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                title="Rehacer"
                aria-label="Rehacer"
                className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] hover:bg-white/[0.12] disabled:opacity-30 cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
            disabled={zoomIdx === 0}
            title="Alejar línea de tiempo"
            aria-label="Alejar"
            className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] disabled:opacity-30 cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono-tabular text-[10px] text-[#9fb0c4] w-7 text-center">
            {zoom}×
          </span>
          <button
            type="button"
            onClick={() => setZoomIdx((i) => Math.min(ZOOM_LEVELS.length - 1, i + 1))}
            disabled={zoomIdx === ZOOM_LEVELS.length - 1}
            title="Acercar línea de tiempo"
            aria-label="Acercar"
            className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] disabled:opacity-30 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onExportJSON}
            disabled={keyframes.length === 0 && timelineMode === 'keyframes'}
            title="Exportar en JSON"
            aria-label="Exportar JSON"
            className="p-1 rounded bg-white/[0.06] border border-white/[0.1] text-[#e6edf3] hover:bg-white/[0.12] disabled:opacity-35 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={collapsed ? 'Expandir línea de tiempo' : 'Ocultar línea de tiempo'}
              aria-label={collapsed ? 'Expandir línea de tiempo' : 'Contraer línea de tiempo'}
              className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] hover:bg-white/[0.12] cursor-pointer"
            >
              {collapsed ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="px-2.5 sm:px-3.5 py-2 space-y-1.5">
          {/* Sub-barra de parámetros y edición múltiple */}
          {timelineMode === 'keyframes' && (
            <div className="flex items-center gap-2 flex-wrap text-[10.5px]">
              <span className="font-mono-tabular text-[#fef3c7] font-semibold">
                {formatSeconds(currentTime)}
              </span>
              <span className="text-[#8b949e]">/</span>
              <label className="inline-flex items-center gap-1 text-[#8b949e]">
                <span>Dur.</span>
                <input
                  type="number"
                  min={0.5}
                  max={120}
                  step={0.5}
                  value={duration}
                  onChange={(e) => {
                    const next = Math.max(0.5, Number(e.target.value) || 0.5);
                    onDurationChange(next);
                  }}
                  aria-label="Duración en segundos"
                  className="w-12 bg-[#0d1117] border border-white/[0.1] rounded px-1 py-0.5 text-[#e6edf3] font-mono-tabular"
                />
                <span>s</span>
              </label>

              {onSpeedChange && (
                <label className="inline-flex items-center gap-1 text-[#8b949e]">
                  <span>Vel.</span>
                  <select
                    value={speed}
                    onChange={(e) => onSpeedChange(Number(e.target.value))}
                    aria-label="Velocidad de reproducción"
                    className="bg-[#0d1117] border border-white/[0.1] rounded px-1 py-0.5 text-[#e6edf3] font-mono-tabular"
                  >
                    {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => (
                      <option key={s} value={s}>
                        {s}×
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {onLoopModeChange && (
                <select
                  value={loopMode}
                  onChange={(e) => onLoopModeChange(e.target.value as LoopMode)}
                  aria-label="Repetición del movimiento"
                  className="bg-[#0d1117] border border-white/[0.1] rounded px-1.5 py-0.5 text-[#e6edf3]"
                >
                  {(Object.keys(LOOP_MODE_LABELS) as LoopMode[]).map((lm) => (
                    <option key={lm} value={lm}>
                      {LOOP_MODE_LABELS[lm]}
                    </option>
                  ))}
                </select>
              )}

              {onDefaultEasingChange && (
                <select
                  value={defaultEasing}
                  onChange={(e) => onDefaultEasingChange(e.target.value as EasingType)}
                  aria-label="Curva de suavizado"
                  className="bg-[#0d1117] border border-white/[0.1] rounded px-1.5 py-0.5 text-[#e6edf3]"
                >
                  {(Object.keys(EASING_LABELS) as EasingType[]).map((ez) => (
                    <option key={ez} value={ez}>
                      {EASING_LABELS[ez]}
                    </option>
                  ))}
                </select>
              )}

              {/* Edición de keyframes seleccionados + marcas */}
              <div className="flex items-center gap-1 ml-auto flex-wrap">
                {onAddMarker && (
                  <button
                    type="button"
                    onClick={() => setAddingMarker((v) => !v)}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/[0.05] text-[#c9d1d9] hover:bg-white/[0.12] cursor-pointer"
                    title="Añadir marcador en el tiempo actual"
                  >
                    <Flag className="w-3 h-3 text-[#e5a93b]" />
                    Marca
                  </button>
                )}
                {onCopyKeyframes && (
                  <button
                    type="button"
                    onClick={onCopyKeyframes}
                    disabled={selectedKeyframeIds.length === 0}
                    title="Copiar keyframes seleccionados"
                    className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] disabled:opacity-30 cursor-pointer"
                    aria-label="Copiar keyframes"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                )}
                {onPasteKeyframes && (
                  <button
                    type="button"
                    onClick={onPasteKeyframes}
                    disabled={!hasClipboard}
                    title="Pegar keyframes en el cursor"
                    className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] disabled:opacity-30 cursor-pointer"
                    aria-label="Pegar keyframes"
                  >
                    <ClipboardPaste className="w-3 h-3" />
                  </button>
                )}
                {onDuplicateSelectedKeyframes && selectedKeyframeIds.length > 0 && (
                  <button
                    type="button"
                    onClick={onDuplicateSelectedKeyframes}
                    className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[#c9d1d9] hover:bg-white/[0.12] cursor-pointer"
                  >
                    Duplicar ({selectedKeyframeIds.length})
                  </button>
                )}
                {onNudgeSelectedKeyframes && selectedKeyframeIds.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => onNudgeSelectedKeyframes(-0.1)}
                      title="Mover -0.1 s"
                      aria-label="Mover atrás 0.1 segundos"
                      className="p-0.5 rounded bg-white/[0.05] text-[#c9d1d9] cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onNudgeSelectedKeyframes(0.1)}
                      title="Mover +0.1 s"
                      aria-label="Mover adelante 0.1 segundos"
                      className="p-0.5 rounded bg-white/[0.05] text-[#c9d1d9] cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                {onDeleteSelectedKeyframes && selectedKeyframeIds.length > 0 && (
                  <button
                    type="button"
                    onClick={onDeleteSelectedKeyframes}
                    title="Eliminar keyframes seleccionados"
                    className="p-1 rounded bg-[#da3633]/20 text-[#ffa198] hover:bg-[#da3633]/35 cursor-pointer"
                    aria-label="Eliminar keyframes seleccionados"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
                {keyframes.length > 0 && !confirmClear && (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="text-[#8b949e] hover:text-[#ffa198] px-1 cursor-pointer"
                  >
                    Limpiar
                  </button>
                )}
                {confirmClear && (
                  <span className="inline-flex items-center gap-1 bg-[#2a1919] border border-[#f85149]/40 rounded px-1.5 py-0.5">
                    <span className="text-[#ffa198]">¿Borrar?</span>
                    <button
                      type="button"
                      onClick={() => {
                        onClearKeyframes();
                        setConfirmClear(false);
                      }}
                      className="text-white font-semibold cursor-pointer"
                    >
                      Sí
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="text-[#c9d1d9] cursor-pointer"
                    >
                      No
                    </button>
                  </span>
                )}
              </div>
            </div>
          )}

          {addingMarker && (
            <form onSubmit={handleMarkerSubmit} className="flex items-center gap-1.5 text-[11px]">
              <input
                type="text"
                placeholder={`Etiqueta en ${formatSeconds(currentTime)}`}
                value={markerDraft}
                onChange={(e) => setMarkerDraft(e.target.value)}
                autoFocus
                className="flex-1 max-w-[220px] bg-[#0d1117] border border-[#e5a93b]/55 rounded px-2 py-0.5 text-[#e6edf3]"
              />
              <button
                type="submit"
                className="px-2 py-0.5 rounded bg-[#e5a93b] text-[#0d1117] font-semibold cursor-pointer"
              >
                Agregar
              </button>
              <button
                type="button"
                onClick={() => setAddingMarker(false)}
                className="px-2 py-0.5 rounded bg-white/[0.06] text-[#c9d1d9] cursor-pointer"
              >
                Cancelar
              </button>
            </form>
          )}

          {/* Pista desplazable con zoom */}
          <div className="overflow-x-auto pb-0.5">
            <div style={{ width: `${zoom * 100}%`, minWidth: '100%' }}>
              <div className="relative h-11 rounded-md bg-[#0d1117] border border-white/[0.08] px-2 flex items-center">
                {/* Marcas de tiempo */}
                <div className="absolute inset-x-3 top-0.5 flex justify-between pointer-events-none">
                  {ticks.map((t, i) => (
                    <span
                      key={i}
                      className="font-mono-tabular text-[9px] text-[#8b949e]/75"
                    >
                      {t.toFixed(t % 1 === 0 ? 0 : 1)}s
                    </span>
                  ))}
                </div>

                {/* Contenido de pista */}
                {timelineMode === 'keyframes' ? (
                  <>
                    <div className="relative w-full h-4 mt-3">
                      {/* Línea base de duración declarada */}
                      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[2px] bg-white/[0.08] rounded-full" />
                      {/* Marcadores */}
                      {markers.map((mk) => {
                        const leftPct = Math.min(100, Math.max(0, (mk.time / activeTotalDuration) * 100));
                        return (
                          <button
                            key={mk.id}
                            type="button"
                            onClick={() => onTimeChange(mk.time)}
                            onDoubleClick={() => onDeleteMarker?.(mk.id)}
                            title={`${mk.label} (${formatSeconds(mk.time)}) · doble clic para quitar`}
                            style={{ left: `${leftPct}%` }}
                            className="absolute -top-3 -translate-x-1/2 text-[#e5a93b] hover:text-[#fef3c7] cursor-pointer z-20"
                          >
                            <Flag className="w-2.5 h-2.5 fill-current" />
                          </button>
                        );
                      })}
                      {/* Rombos de keyframes */}
                      {sortedKeyframes.map((kf) => {
                        const leftPct = Math.min(100, Math.max(0, (kf.time / activeTotalDuration) * 100));
                        const isSelected = selectedKeyframeIds.includes(kf.id);
                        return (
                          <button
                            key={kf.id}
                            type="button"
                            onClick={(e) => {
                              onTimeChange(kf.time);
                              onSelectKeyframe?.(kf.id, e.shiftKey || e.ctrlKey || e.metaKey);
                            }}
                            title={`Keyframe en ${formatSeconds(kf.time)} (Shift+clic para selección múltiple)`}
                            style={{ left: `${leftPct}%` }}
                            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rotate-45 border transition-transform cursor-pointer z-10 ${
                              isSelected
                                ? 'bg-[#fef3c7] border-[#e5a93b] scale-125'
                                : 'bg-[#e5a93b] border-[#0d1117] hover:scale-110'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="relative w-full h-6 mt-3">
                    {activeSequence?.blocks.map((b) => {
                      const leftPct = (b.startTime / activeTotalDuration) * 100;
                      const widthPct = Math.max(3, (b.duration / activeTotalDuration) * 100);
                      const isSel = selectedBlockId === b.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => onSelectSequenceBlock?.(b.id)}
                          style={{
                            left: `${Math.min(97, leftPct)}%`,
                            width: `${Math.min(100 - Math.min(97, leftPct), widthPct)}%`,
                          }}
                          title={`${b.type === 'pause' ? 'Pausa' : b.motionName}: ${b.startTime.toFixed(1)}s–${(b.startTime + b.duration).toFixed(1)}s`}
                          className={`absolute inset-y-0.5 rounded px-1 text-[9.5px] font-medium truncate border cursor-pointer transition-colors ${
                            isSel
                              ? 'bg-[#e5a93b]/35 border-[#e5a93b] text-[#fef3c7] z-10'
                              : b.type === 'pause'
                              ? 'bg-[#161d28] border-dashed border-white/[0.25] text-[#9fb0c4]'
                              : 'bg-[#1f2937] border-white/[0.18] text-[#e6edf3] hover:border-[#e5a93b]/60'
                          }`}
                        >
                          {b.type === 'pause' ? 'Pausa' : b.motionName}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Playhead visual */}
                <div
                  style={{ left: `calc(8px + (100% - 16px) * ${progressPct / 100})` }}
                  className="absolute top-0 bottom-0 w-[2px] bg-[#fef3c7] pointer-events-none z-20"
                />
              </div>

              {/* Barra deslizante visible para scrubbing cómodo en móvil y escritorio */}
              <input
                type="range"
                min={0}
                max={activeTotalDuration}
                step={0.02}
                value={Math.min(activeTotalDuration, activeTime)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (timelineMode === 'sequence') {
                    onSequenceTimeChange?.(val);
                  } else {
                    onTimeChange(val);
                  }
                }}
                aria-label="Desplazar cursor de la línea de tiempo"
                className="studio-slider w-full mt-1"
              />
            </div>
          </div>

          {/* Lista compacta de keyframes en modo keyframes */}
          {timelineMode === 'keyframes' && sortedKeyframes.length > 0 && (
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {sortedKeyframes.map((kf) => {
                const isSelected = selectedKeyframeIds.includes(kf.id);
                return (
                  <div
                    key={kf.id}
                    className={`shrink-0 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] border transition-colors ${
                      isSelected
                        ? 'bg-[#e5a93b]/20 border-[#e5a93b]/60 text-[#fef3c7]'
                        : 'bg-[#161d28] border-white/[0.08] text-[#c9d1d9]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        onTimeChange(kf.time);
                        onSelectKeyframe?.(kf.id, e.shiftKey || e.ctrlKey || e.metaKey);
                      }}
                      className="font-mono-tabular cursor-pointer"
                    >
                      {formatSeconds(kf.time)}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteKeyframe(kf.id)}
                      aria-label={`Eliminar keyframe ${formatSeconds(kf.time)}`}
                      className="text-[#8b949e] hover:text-[#ffa198] cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
