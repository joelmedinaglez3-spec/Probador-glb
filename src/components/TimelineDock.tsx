import React, { useMemo } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Pause,
  Play,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import type { KeyframeData } from '../types/rig';
import { formatSeconds } from '../lib/threeUtils';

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
}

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
}) => {
  const sortedKeyframes = useMemo(
    () => [...keyframes].sort((a, b) => a.time - b.time),
    [keyframes]
  );

  const ticks = useMemo(() => {
    const count = duration <= 4 ? 4 : duration <= 8 ? 8 : 10;
    return Array.from({ length: count + 1 }, (_, i) => (duration / count) * i);
  }, [duration]);

  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <section
      className="bg-[#131922] border-t border-white/[0.08] flex flex-col"
      aria-label="Línea de tiempo para crear movimientos"
    >
      {/* Cabecera compacta de la línea de tiempo */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-white/[0.06]">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="p-1 -ml-1 rounded text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.06] transition-colors cursor-pointer"
              aria-label={collapsed ? 'Mostrar línea de tiempo' : 'Ocultar línea de tiempo'}
            >
              {collapsed ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>
          )}

          <input
            type="text"
            value={motionName}
            onChange={(e) => onMotionNameChange(e.target.value)}
            placeholder="Nombre del movimiento"
            className="min-w-[130px] max-w-[200px] px-2.5 py-1 rounded-md bg-[#0d1117] border border-white/[0.08] text-xs font-medium text-[#e6edf3] focus:outline-none focus:border-[#e5a93b]/60"
            aria-label="Nombre del movimiento"
          />

          <div className="hidden sm:flex items-center gap-1.5 text-xs text-[#8b949e] shrink-0">
            <label htmlFor="motion-duration">Duración</label>
            <input
              id="motion-duration"
              type="number"
              min={1}
              max={60}
              step={0.5}
              value={duration}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (!Number.isNaN(v)) {
                  onDurationChange(Math.max(1, Math.min(60, v)));
                }
              }}
              className="w-14 px-1.5 py-1 rounded-md bg-[#0d1117] border border-white/[0.08] text-xs font-mono-tabular text-[#e6edf3] text-center focus:outline-none focus:border-[#e5a93b]/60"
            />
            <span>s</span>
          </div>

          <span className="hidden md:inline text-xs font-mono-tabular text-[#8b949e] whitespace-nowrap">
            {formatSeconds(currentTime)} / {formatSeconds(duration)}
          </span>
        </div>

        {/* Acciones principales */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onRecordKeyframe}
            disabled={!hasBones}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            Grabar keyframe
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            disabled={keyframes.length < 2}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white/[0.08] text-[#e6edf3] hover:bg-white/[0.14] disabled:opacity-35 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
            title={
              keyframes.length < 2
                ? 'Graba al menos 2 keyframes para reproducir en bucle'
                : isPlaying
                ? 'Pausar reproducción'
                : 'Reproducir en bucle'
            }
          >
            {isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Pausar</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">Reproducir</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onStop}
            disabled={!isPlaying && currentTime === 0}
            className="inline-flex items-center justify-center p-1.5 rounded-md text-[#e6edf3] bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            aria-label="Detener movimiento"
            title="Detener"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>

          <button
            type="button"
            onClick={onExportJSON}
            disabled={keyframes.length === 0}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white/[0.06] border border-white/[0.1] text-[#e6edf3] hover:bg-white/[0.12] disabled:opacity-35 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
            title="Descargar movimiento como archivo JSON"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Exportar</span>
          </button>
        </div>
      </div>

      {/* Área desplegable de la regla de tiempo y keyframes */}
      {!collapsed && (
        <div className="px-4 py-3 space-y-2.5">
          {/* Duración en móvil */}
          <div className="flex sm:hidden items-center justify-between text-xs text-[#8b949e]">
            <div className="flex items-center gap-1.5">
              <span>Duración:</span>
              <input
                type="number"
                min={1}
                max={60}
                step={0.5}
                value={duration}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (!Number.isNaN(v)) {
                    onDurationChange(Math.max(1, Math.min(60, v)));
                  }
                }}
                className="w-14 px-1.5 py-1 rounded bg-[#0d1117] border border-white/[0.08] font-mono-tabular text-[#e6edf3] text-center"
              />
              <span>s</span>
            </div>
            <span className="font-mono-tabular text-[#e6edf3]">
              {formatSeconds(currentTime)} / {formatSeconds(duration)}
            </span>
          </div>

          {/* Pista interactiva con marcas de tiempo y rombos de keyframe */}
          <div className="relative pt-1">
            {/* Marcas numéricas superiores */}
            <div className="relative h-4 select-none">
              {ticks.map((t, i) => {
                const leftPct = (t / duration) * 100;
                const alignClass =
                  i === 0
                    ? 'translate-x-0'
                    : i === ticks.length - 1
                    ? '-translate-x-full'
                    : '-translate-x-1/2';
                return (
                  <span
                    key={t}
                    className={`absolute top-0 text-[10px] font-mono-tabular text-[#6e7681] ${alignClass}`}
                    style={{ left: `${leftPct}%` }}
                  >
                    {Number.isInteger(t) ? t : t.toFixed(1)}s
                  </span>
                );
              })}
            </div>

            {/* Carril de línea de tiempo */}
            <div className="relative h-9 rounded-md bg-[#0d1117] border border-white/[0.08] flex items-center px-0">
              {/* Progreso hasta el cabezal */}
              <div
                className="absolute left-0 top-0 bottom-0 bg-[#e5a93b]/12 pointer-events-none rounded-l-md"
                style={{ width: `${progressPct}%` }}
              />

              {/* Líneas verticales sutiles de guía */}
              {ticks.map((t) => (
                <div
                  key={`tick-${t}`}
                  className="absolute top-0 bottom-0 w-px bg-white/[0.05] pointer-events-none"
                  style={{ left: `${(t / duration) * 100}%` }}
                />
              ))}

              {/* Rombos de keyframes grabados */}
              {sortedKeyframes.map((kf) => {
                const leftPct =
                  duration > 0 ? Math.min(100, Math.max(0, (kf.time / duration) * 100)) : 0;
                const isAtHead = Math.abs(kf.time - currentTime) < 0.03;
                return (
                  <button
                    key={kf.id}
                    type="button"
                    onClick={() => onTimeChange(kf.time)}
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 w-3.5 h-3.5 rotate-45 border transition-transform hover:scale-125 cursor-pointer ${
                      isAtHead
                        ? 'bg-[#fef3c7] border-[#e5a93b]'
                        : 'bg-[#e5a93b] border-[#0d1117]'
                    }`}
                    style={{ left: `${leftPct}%` }}
                    title={`Ir a keyframe en ${formatSeconds(kf.time)}`}
                    aria-label={`Ir a keyframe en ${formatSeconds(kf.time)}`}
                  />
                );
              })}

              {/* Cabezal de tiempo */}
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-[#fef3c7] pointer-events-none z-10"
                style={{ left: `${progressPct}%` }}
              />

              {/* Input range invisible encima para arrastrar fácilmente en celular y desktop */}
              <input
                type="range"
                min={0}
                max={duration}
                step={0.05}
                value={currentTime}
                onChange={(e) => onTimeChange(Number(e.target.value))}
                className="relative z-10 w-full h-full opacity-0 cursor-ew-resize touch-none"
                aria-label="Seleccionar tiempo en la línea de tiempo"
              />
            </div>
          </div>

          {/* Lista compacta de keyframes grabados */}
          <div className="flex items-center justify-between gap-2 min-h-[28px]">
            {sortedKeyframes.length === 0 ? (
              <p className="text-xs text-[#8b949e]">
                Ajusta los huesos, elige un tiempo y pulsa <span className="text-[#e6edf3] font-medium">Grabar keyframe</span>. Graba al menos 2 para reproducir en bucle.
              </p>
            ) : (
              <>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 flex-1 min-w-0">
                  <span className="text-[11px] text-[#8b949e] shrink-0 mr-1">
                    {sortedKeyframes.length} {sortedKeyframes.length === 1 ? 'keyframe' : 'keyframes'}:
                  </span>
                  {sortedKeyframes.map((kf) => {
                    const isAtHead = Math.abs(kf.time - currentTime) < 0.03;
                    return (
                      <div
                        key={kf.id}
                        className={`inline-flex items-center rounded border text-[11px] font-mono-tabular shrink-0 ${
                          isAtHead
                            ? 'bg-[#e5a93b]/15 border-[#e5a93b]/60 text-[#fef3c7]'
                            : 'bg-white/[0.04] border-white/[0.08] text-[#c9d1d9]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onTimeChange(kf.time)}
                          className="px-2 py-0.5 hover:text-white cursor-pointer"
                          title="Saltar a este keyframe"
                        >
                          {kf.time.toFixed(2)}s
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteKeyframe(kf.id)}
                          className="pr-1.5 pl-0.5 py-0.5 text-[#8b949e] hover:text-[#f87171] cursor-pointer"
                          aria-label={`Eliminar keyframe en ${kf.time.toFixed(2)} segundos`}
                          title="Eliminar keyframe"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={onClearKeyframes}
                  className="text-[11px] text-[#8b949e] hover:text-[#f87171] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Limpiar
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
