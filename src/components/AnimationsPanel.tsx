import React from 'react';
import { Pause, Play, Square } from 'lucide-react';
import type { AnimationInfo, AnimationPlaybackState } from '../types/rig';
import { formatSeconds } from '../lib/threeUtils';

interface AnimationsPanelProps {
  animations: AnimationInfo[];
  playbackState: AnimationPlaybackState;
  onPlay: (index: number) => void;
  onPause: () => void;
  onStop: () => void;
  onSeek: (time: number) => void;
  onSpeedChange: (speed: number) => void;
}

const SPEED_OPTIONS = [0.5, 1, 1.5, 2];

export const AnimationsPanel: React.FC<AnimationsPanelProps> = ({
  animations,
  playbackState,
  onPlay,
  onPause,
  onStop,
  onSeek,
  onSpeedChange,
}) => {
  if (animations.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full px-6 py-10 text-center">
        <p className="text-sm font-medium text-[#e6edf3]">
          Sin animaciones incluidas
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-[#8b949e]">
          Este archivo .glb no trae clips de animación. Puedes crear un movimiento nuevo en la línea de tiempo.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Velocidad global de reproducción */}
      <div className="shrink-0 px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#8b949e]">Velocidad</span>
        <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#0d1117] border border-white/[0.08]">
          {SPEED_OPTIONS.map((spd) => {
            const active = Math.abs(playbackState.speed - spd) < 0.01;
            return (
              <button
                key={spd}
                type="button"
                onClick={() => onSpeedChange(spd)}
                className={`px-2 py-1 text-[11px] font-mono-tabular rounded transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#e5a93b] text-[#0d1117] font-semibold'
                    : 'text-[#8b949e] hover:text-[#e6edf3]'
                }`}
              >
                {spd}×
              </button>
            );
          })}
        </div>
      </div>

      {/* Lista de clips de animación del GLB */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2.5">
        {animations.map((anim) => {
          const isCurrent = playbackState.activeIndex === anim.index;
          const isPlaying = isCurrent && playbackState.status === 'playing';
          const isPaused = isCurrent && playbackState.status === 'paused';
          const currentTime = isCurrent ? Math.min(playbackState.time, anim.duration) : 0;

          return (
            <div
              key={anim.id}
              className={`rounded-lg px-3.5 py-3 border transition-colors ${
                isCurrent
                  ? 'bg-[#1a2230] border-[#e5a93b]/50'
                  : 'bg-[#161d28] border-white/[0.07] hover:border-white/[0.14]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#e6edf3] truncate">
                    {anim.name}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#8b949e] font-mono-tabular">
                    {formatSeconds(anim.duration)} · {anim.trackCount} pistas
                  </p>
                </div>
                {isCurrent && (
                  <span className="text-[11px] font-medium text-[#e5a93b] whitespace-nowrap shrink-0">
                    {isPlaying ? 'Reproduciendo' : 'En pausa'}
                  </span>
                )}
              </div>

              {/* Botones Reproducir / Pausar / Detener */}
              <div className="mt-3 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onPlay(anim.index)}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 lg:py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    isPlaying
                      ? 'bg-[#e5a93b] text-[#0d1117]'
                      : 'bg-white/[0.08] text-[#e6edf3] hover:bg-white/[0.14]'
                  }`}
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {isPaused ? 'Reanudar' : 'Reproducir'}
                </button>
                <button
                  type="button"
                  onClick={onPause}
                  disabled={!isPlaying}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-2 lg:py-1.5 rounded-md text-xs font-medium bg-white/[0.06] text-[#e6edf3] hover:bg-white/[0.12] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Pause className="w-3.5 h-3.5" />
                  Pausar
                </button>
                <button
                  type="button"
                  onClick={onStop}
                  disabled={!isCurrent}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-2 lg:py-1.5 rounded-md text-xs font-medium bg-white/[0.06] text-[#e6edf3] hover:bg-white/[0.12] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Detener
                </button>
              </div>

              {/* Barra de progreso cuando el clip está activo */}
              {isCurrent && anim.duration > 0 && (
                <div className="mt-2.5 pt-2 border-t border-white/[0.06]">
                  <input
                    type="range"
                    min={0}
                    max={anim.duration}
                    step={0.01}
                    value={currentTime}
                    onChange={(e) => onSeek(Number(e.target.value))}
                    className="studio-slider"
                    style={{ '--slider-color': '#e5a93b' } as React.CSSProperties}
                    aria-label={`Progreso de ${anim.name}`}
                  />
                  <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#8b949e]">
                    <span>{formatSeconds(currentTime)}</span>
                    <span>{formatSeconds(anim.duration)}</span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
