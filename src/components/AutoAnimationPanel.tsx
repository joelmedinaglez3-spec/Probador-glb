import React from 'react';
import {
  Activity,
  Armchair,
  ArrowDownRight,
  CircleDot,
  Footprints,
  FolderPlus,
  Pencil,
  Square,
} from 'lucide-react';
import type { AutoAnimationState, AutoRigBoneCounts } from '../types/rig';
import { MAX_AUTO_LEAN_DEG } from '../types/rig';

interface AutoAnimationPanelProps {
  state: AutoAnimationState;
  boneCounts: AutoRigBoneCounts | null;
  hasBones: boolean;
  onChange: (next: AutoAnimationState) => void;
  onStopAll: () => void;
  isCapturing?: boolean;
  capturedFrameCount?: number;
  capturedDuration?: number;
  hasCapturedMotion?: boolean;
  onStartCapture?: () => void;
  onStopCapture?: () => void;
  onOpenCapturedInEditor?: () => void;
  onSaveCapturedToLibrary?: () => void;
}

function clampDeg(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_AUTO_LEAN_DEG, Math.round(value)));
}

function buildBoneSummary(counts: AutoRigBoneCounts | null): string {
  if (!counts) return 'Sin huesos detectados';
  const parts: string[] = [];
  if (counts.hips) parts.push('Cadera');
  if (counts.spine > 0 || counts.chest > 0) parts.push('Torso');
  if (counts.neck || counts.head) parts.push('Cabeza');
  if (counts.arms > 0 || counts.forearms > 0) parts.push('Brazos');
  if (counts.thighs > 0 || counts.shins > 0 || counts.feet > 0) parts.push('Piernas');
  return parts.length > 0 ? parts.join(' · ') : 'Huesos sin clasificar';
}

export const AutoAnimationPanel: React.FC<AutoAnimationPanelProps> = ({
  state,
  boneCounts,
  hasBones,
  onChange,
  onStopAll,
  isCapturing = false,
  capturedFrameCount = 0,
  capturedDuration = 0,
  hasCapturedMotion = false,
  onStartCapture,
  onStopCapture,
  onOpenCapturedInEditor,
  onSaveCapturedToLibrary,
}) => {
  const anyActive =
    state.leanForward.active ||
    state.seatedLean.active ||
    state.walk.active ||
    state.hipSway.active;

  const updateLeanForward = (patch: Partial<AutoAnimationState['leanForward']>) => {
    const nextDegrees =
      patch.degrees !== undefined ? clampDeg(patch.degrees) : state.leanForward.degrees;
    onChange({
      ...state,
      leanForward: {
        ...state.leanForward,
        ...patch,
        degrees: nextDegrees,
      },
      // Al activar inclinación de pie, desactivar inclinación sentada y caminata
      ...(patch.active === true
        ? {
            seatedLean: { ...state.seatedLean, active: false },
            walk: { ...state.walk, active: false },
          }
        : {}),
    });
  };

  const updateSeatedLean = (patch: Partial<AutoAnimationState['seatedLean']>) => {
    const nextDegrees =
      patch.degrees !== undefined ? clampDeg(patch.degrees) : state.seatedLean.degrees;
    onChange({
      ...state,
      seatedLean: {
        ...state.seatedLean,
        ...patch,
        degrees: nextDegrees,
      },
      // Al sentarse, desactivar inclinación de pie y caminata; mantener caderas si están activas
      ...(patch.active === true
        ? {
            leanForward: { ...state.leanForward, active: false },
            walk: { ...state.walk, active: false },
          }
        : {}),
    });
  };

  const updateWalk = (patch: Partial<AutoAnimationState['walk']>) => {
    onChange({
      ...state,
      walk: {
        ...state.walk,
        ...patch,
      },
      // Al caminar, desactivar postura sentada e inclinación pronunciada de pie
      ...(patch.active === true
        ? {
            leanForward: { ...state.leanForward, active: false },
            seatedLean: { ...state.seatedLean, active: false },
          }
        : {}),
    });
  };

  const updateHipSway = (patch: Partial<AutoAnimationState['hipSway']>) => {
    // Mover caderas es independiente y se puede combinar con inclinación o caminata
    onChange({
      ...state,
      hipSway: {
        ...state.hipSway,
        ...patch,
      },
    });
  };

  if (!hasBones) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-6 text-center gap-2">
        <Activity className="w-7 h-7 text-[#8b949e]/60" />
        <p className="text-sm font-medium text-[#c9d1d9]">
          Este modelo no tiene esqueleto
        </p>
        <p className="text-xs text-[#8b949e] max-w-[240px]">
          Carga un archivo .glb con huesos para usar la animación automática en tiempo real.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col overflow-y-auto px-3 py-2.5 gap-2">
      {/* Encabezado compacto */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold text-[#e6edf3] leading-tight">
            Animación automática
          </h2>
          <button
            type="button"
            onClick={onStopAll}
            disabled={!anyActive}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-white/[0.12] bg-white/[0.04] text-[#c9d1d9] hover:text-[#e6edf3] hover:bg-white/[0.1] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            Detener todo
          </button>
        </div>
        <p className="text-[11px] text-[#8b949e] leading-snug">
          {buildBoneSummary(boneCounts)}
        </p>
      </div>

      {/* Nota breve de combinación */}
      <p className="text-[11px] text-[#8b949e] leading-snug">
        Puedes combinar <span className="text-[#c9d1d9]">Mover caderas</span> con cualquiera de las inclinaciones.
      </p>

      {/* Capturar movimiento automático a keyframes reales */}
      {onStartCapture && onStopCapture && (
        <section
          className={`rounded-lg border p-2.5 transition-colors ${
            isCapturing
              ? 'bg-[#2a1919] border-[#f85149]/55'
              : 'bg-[#161d28] border-white/[0.08]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <CircleDot
                className={`w-3.5 h-3.5 shrink-0 ${
                  isCapturing ? 'text-[#f85149]' : 'text-[#e5a93b]'
                }`}
              />
              <h3 className="text-xs font-semibold text-[#e6edf3] truncate">
                Capturar movimiento
              </h3>
            </div>
            {isCapturing ? (
              <button
                type="button"
                onClick={onStopCapture}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#f85149] text-white hover:bg-[#ff6b63] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                Detener captura
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartCapture}
                disabled={!anyActive}
                title={
                  anyActive
                    ? 'Grabar animación automática activa como keyframes editables'
                    : 'Inicia al menos una animación automática para capturarla'
                }
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#e5a93b]/15 border border-[#e5a93b]/45 text-[#fef3c7] hover:bg-[#e5a93b]/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                <CircleDot className="w-3 h-3" />
                Capturar
              </button>
            )}
          </div>
          <p className="text-[11px] text-[#8b949e] leading-snug">
            {isCapturing
              ? `Grabando: ${capturedFrameCount} cuadros (${capturedDuration.toFixed(1)} s)`
              : hasCapturedMotion
              ? `Listo: ${capturedFrameCount} keyframes (${capturedDuration.toFixed(1)} s)`
              : anyActive
              ? 'Convierte la animación activa en keyframes editables.'
              : 'Activa Caminar, Inclinarse o Caderas para capturar.'}
          </p>
          {!isCapturing && hasCapturedMotion && (
            <div className="flex items-center gap-1.5 mt-2">
              {onOpenCapturedInEditor && (
                <button
                  type="button"
                  onClick={onOpenCapturedInEditor}
                  className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-md text-[11px] font-semibold bg-white/[0.06] border border-white/[0.12] text-[#e6edf3] hover:bg-white/[0.12] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Pencil className="w-3 h-3" />
                  Abrir en editor
                </button>
              )}
              {onSaveCapturedToLibrary && (
                <button
                  type="button"
                  onClick={onSaveCapturedToLibrary}
                  className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-md text-[11px] font-semibold bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FolderPlus className="w-3 h-3" />
                  Guardar
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/* 1) Inclinarse hacia enfrente */}
      <section
        className={`rounded-lg border p-2.5 transition-colors ${
          state.leanForward.active
            ? 'bg-[#1a2230] border-[#e5a93b]/50'
            : 'bg-[#161d28] border-white/[0.08]'
        }`}
      >
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-start gap-2 min-w-0">
            <ArrowDownRight
              className={`w-4 h-4 mt-0.5 shrink-0 ${
                state.leanForward.active ? 'text-[#e5a93b]' : 'text-[#8b949e]'
              }`}
            />
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-[#e6edf3] leading-tight">
                Inclinarse hacia enfrente
              </h3>
              <p className="text-[11px] text-[#8b949e] mt-0.5 leading-snug">
                Desde la cintura y regresa (máx. {MAX_AUTO_LEAN_DEG}°)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => updateLeanForward({ active: !state.leanForward.active })}
            aria-pressed={state.leanForward.active}
            className={`shrink-0 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              state.leanForward.active
                ? 'bg-[#2a1d14] border border-[#e5a93b]/60 text-[#fef3c7] hover:bg-[#3a2617]'
                : 'bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d]'
            }`}
          >
            {state.leanForward.active ? 'Detener' : 'Iniciar'}
          </button>
        </div>

        <div className="space-y-1.5">
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <label htmlFor="auto-lean-deg" className="text-[#c9d1d9]">
                Grados
              </label>
              <span className="font-mono-tabular text-[#fef3c7]">
                {clampDeg(state.leanForward.degrees)}°
              </span>
            </div>
            <input
              id="auto-lean-deg"
              type="range"
              min={0}
              max={MAX_AUTO_LEAN_DEG}
              step={1}
              value={clampDeg(state.leanForward.degrees)}
              onChange={(e) =>
                updateLeanForward({ degrees: clampDeg(Number(e.target.value)) })
              }
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <label htmlFor="auto-lean-speed" className="text-[#c9d1d9]">
                Velocidad
              </label>
              <span className="font-mono-tabular text-[#c9d1d9]">
                {state.leanForward.speed.toFixed(1)}×
              </span>
            </div>
            <input
              id="auto-lean-speed"
              type="range"
              min={0.2}
              max={2.5}
              step={0.1}
              value={state.leanForward.speed}
              onChange={(e) =>
                updateLeanForward({ speed: Number(e.target.value) })
              }
              className="studio-slider w-full"
            />
          </div>
        </div>
      </section>

      {/* 2) Inclinarse adelante sentada */}
      <section
        className={`rounded-lg border p-2.5 transition-colors ${
          state.seatedLean.active
            ? 'bg-[#1a2230] border-[#e5a93b]/50'
            : 'bg-[#161d28] border-white/[0.08]'
        }`}
      >
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-start gap-2 min-w-0">
            <Armchair
              className={`w-4 h-4 mt-0.5 shrink-0 ${
                state.seatedLean.active ? 'text-[#e5a93b]' : 'text-[#8b949e]'
              }`}
            />
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-[#e6edf3] leading-tight">
                Inclinarse adelante sentada
              </h3>
              <p className="text-[11px] text-[#8b949e] mt-0.5 leading-snug">
                Baja cadera, dobla piernas e inclina (máx. {MAX_AUTO_LEAN_DEG}°)
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 mb-2.5">
          <button
            type="button"
            onClick={() => updateSeatedLean({ active: true })}
            aria-pressed={state.seatedLean.active}
            className={`flex-1 py-1.5 px-2.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              state.seatedLean.active
                ? 'bg-[#e5a93b]/20 border border-[#e5a93b]/55 text-[#fef3c7]'
                : 'bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d]'
            }`}
          >
            Sentarse e inclinar
          </button>
          <button
            type="button"
            onClick={() => updateSeatedLean({ active: false })}
            disabled={!state.seatedLean.active}
            className="shrink-0 py-1.5 px-2.5 rounded-md text-[11px] font-semibold border border-white/[0.14] bg-white/[0.05] text-[#e6edf3] hover:bg-white/[0.12] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
          >
            Levantarse
          </button>
        </div>

        <div className="space-y-1.5">
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <label htmlFor="auto-seated-deg" className="text-[#c9d1d9]">
                Grados
              </label>
              <span className="font-mono-tabular text-[#fef3c7]">
                {clampDeg(state.seatedLean.degrees)}°
              </span>
            </div>
            <input
              id="auto-seated-deg"
              type="range"
              min={0}
              max={MAX_AUTO_LEAN_DEG}
              step={1}
              value={clampDeg(state.seatedLean.degrees)}
              onChange={(e) =>
                updateSeatedLean({ degrees: clampDeg(Number(e.target.value)) })
              }
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <label htmlFor="auto-seated-speed" className="text-[#c9d1d9]">
                Velocidad
              </label>
              <span className="font-mono-tabular text-[#c9d1d9]">
                {state.seatedLean.speed.toFixed(1)}×
              </span>
            </div>
            <input
              id="auto-seated-speed"
              type="range"
              min={0.2}
              max={2.5}
              step={0.1}
              value={state.seatedLean.speed}
              onChange={(e) =>
                updateSeatedLean({ speed: Number(e.target.value) })
              }
              className="studio-slider w-full"
            />
          </div>
        </div>
      </section>

      {/* 3) Caminar en el lugar */}
      <section
        className={`rounded-lg border p-2.5 transition-colors ${
          state.walk.active
            ? 'bg-[#1a2230] border-[#e5a93b]/50'
            : 'bg-[#161d28] border-white/[0.08]'
        }`}
      >
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-start gap-2 min-w-0">
            <Footprints
              className={`w-4 h-4 mt-0.5 shrink-0 ${
                state.walk.active ? 'text-[#e5a93b]' : 'text-[#8b949e]'
              }`}
            />
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-[#e6edf3] leading-tight">
                Caminar
              </h3>
              <p className="text-[11px] text-[#8b949e] mt-0.5 leading-snug">
                Muslos, piernas, pies y brazos en el lugar
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => updateWalk({ active: !state.walk.active })}
            aria-pressed={state.walk.active}
            className={`shrink-0 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              state.walk.active
                ? 'bg-[#2a1d14] border border-[#e5a93b]/60 text-[#fef3c7] hover:bg-[#3a2617]'
                : 'bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d]'
            }`}
          >
            {state.walk.active ? 'Detener' : 'Caminar'}
          </button>
        </div>

        <div className="space-y-1.5">
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <label htmlFor="auto-walk-speed" className="text-[#c9d1d9]">
                Velocidad
              </label>
              <span className="font-mono-tabular text-[#c9d1d9]">
                {state.walk.speed.toFixed(1)}×
              </span>
            </div>
            <input
              id="auto-walk-speed"
              type="range"
              min={0.3}
              max={2.5}
              step={0.1}
              value={state.walk.speed}
              onChange={(e) => updateWalk({ speed: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <label htmlFor="auto-walk-stride" className="text-[#c9d1d9]">
                Amplitud del paso
              </label>
              <span className="font-mono-tabular text-[#c9d1d9]">
                {Math.round(state.walk.stride * 100)}%
              </span>
            </div>
            <input
              id="auto-walk-stride"
              type="range"
              min={0.2}
              max={1.6}
              step={0.1}
              value={state.walk.stride}
              onChange={(e) => updateWalk({ stride: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </section>

      {/* 4) Mover caderas (izquierda y derecha solamente) */}
      <section
        className={`rounded-lg border p-2.5 transition-colors ${
          state.hipSway.active
            ? 'bg-[#1a2230] border-[#e5a93b]/50'
            : 'bg-[#161d28] border-white/[0.08]'
        }`}
      >
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-start gap-2 min-w-0">
            <Activity
              className={`w-4 h-4 mt-0.5 shrink-0 ${
                state.hipSway.active ? 'text-[#e5a93b]' : 'text-[#8b949e]'
              }`}
            />
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-[#e6edf3] leading-tight">
                Mover caderas
              </h3>
              <p className="text-[11px] text-[#8b949e] mt-0.5 leading-snug">
                Solo izquierda y derecha, nunca adelante ni atrás
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => updateHipSway({ active: !state.hipSway.active })}
            aria-pressed={state.hipSway.active}
            className={`shrink-0 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              state.hipSway.active
                ? 'bg-[#2a1d14] border border-[#e5a93b]/60 text-[#fef3c7] hover:bg-[#3a2617]'
                : 'bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d]'
            }`}
          >
            {state.hipSway.active ? 'Detener' : 'Iniciar'}
          </button>
        </div>

        <div className="space-y-1.5">
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <label htmlFor="auto-hip-amp" className="text-[#c9d1d9]">
                Amplitud
              </label>
              <span className="font-mono-tabular text-[#c9d1d9]">
                {Math.round(state.hipSway.amplitude * 100)}%
              </span>
            </div>
            <input
              id="auto-hip-amp"
              type="range"
              min={0.2}
              max={1.6}
              step={0.1}
              value={state.hipSway.amplitude}
              onChange={(e) =>
                updateHipSway({ amplitude: Number(e.target.value) })
              }
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <label htmlFor="auto-hip-speed" className="text-[#c9d1d9]">
                Velocidad
              </label>
              <span className="font-mono-tabular text-[#c9d1d9]">
                {state.hipSway.speed.toFixed(1)}×
              </span>
            </div>
            <input
              id="auto-hip-speed"
              type="range"
              min={0.2}
              max={2.5}
              step={0.1}
              value={state.hipSway.speed}
              onChange={(e) =>
                updateHipSway({ speed: Number(e.target.value) })
              }
              className="studio-slider w-full"
            />
          </div>
        </div>
      </section>
    </div>
  );
};
