import React, { useMemo, useState } from 'react';
import { Crosshair, Download, RotateCcw, Save, Search, X } from 'lucide-react';
import type {
  BoneEulerDeg,
  BoneInfo,
  ModelDimensions,
  SkeletonFitReport,
} from '../types/rig';

interface BonesPanelProps {
  bones: BoneInfo[];
  selectedBoneId: string | null;
  selectedRotation: BoneEulerDeg;
  selectedBoneTiltDeg: number;
  modelTiltDeg: number;
  dimensions?: ModelDimensions;
  fitReport?: SkeletonFitReport | null;
  hasUnsavedRigEdits: boolean;
  isExportingGLB: boolean;
  onSelectBone: (boneId: string) => void;
  onRotationChange: (boneId: string, next: BoneEulerDeg) => void;
  onBoneTiltChange: (boneId: string, deg: number) => void;
  onResetBoneTilt: (boneId: string) => void;
  onModelTiltChange: (deg: number) => void;
  onResetModelTilt: () => void;
  onResetBone: (boneId: string) => void;
  onResetAllBones: () => void;
  onFitSkeleton: () => void;
  onSaveAdjustment: () => void;
  onDiscardAdjustment: () => void;
  onExportGLB: () => void;
}

const AXES: Array<{
  key: 'x' | 'y' | 'z';
  label: string;
  color: string;
}> = [
  { key: 'x', label: 'Rotación X', color: '#f87171' },
  { key: 'y', label: 'Rotación Y', color: '#4ade80' },
  { key: 'z', label: 'Rotación Z', color: '#60a5fa' },
];

export const BonesPanel: React.FC<BonesPanelProps> = ({
  bones,
  selectedBoneId,
  selectedRotation,
  selectedBoneTiltDeg,
  modelTiltDeg,
  dimensions,
  fitReport,
  hasUnsavedRigEdits,
  isExportingGLB,
  onSelectBone,
  onRotationChange,
  onBoneTiltChange,
  onResetBoneTilt,
  onModelTiltChange,
  onResetModelTilt,
  onResetBone,
  onResetAllBones,
  onFitSkeleton,
  onSaveAdjustment,
  onDiscardAdjustment,
  onExportGLB,
}) => {
  const [query, setQuery] = useState('');

  const filteredBones = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return bones;
    return bones.filter((b) => b.name.toLowerCase().includes(trimmed));
  }, [bones, query]);

  const selectedBone = useMemo(
    () => bones.find((b) => b.id === selectedBoneId) ?? null,
    [bones, selectedBoneId]
  );

  const handleAxisUpdate = (axis: 'x' | 'y' | 'z', rawValue: number) => {
    if (!selectedBoneId) return;
    const clamped = Math.max(-180, Math.min(180, Math.round(rawValue)));
    onRotationChange(selectedBoneId, {
      ...selectedRotation,
      [axis]: clamped,
    });
  };

  const clampTilt = (raw: number) => Math.max(-90, Math.min(90, Math.round(raw)));

  const modelTiltBlock = (
    <div className="shrink-0 px-3.5 py-2.5 border-b border-white/[0.08] bg-[#141b25] space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <label
            htmlFor="model-tilt-slider"
            className="block text-xs font-semibold text-[#e6edf3] leading-tight"
          >
            Inclinación del modelo completo
          </label>
          <p className="text-[11px] text-[#8b949e] leading-snug mt-0.5">
            Inclina todo el objeto sin mover los huesos
          </p>
        </div>
        <button
          type="button"
          onClick={onResetModelTilt}
          disabled={modelTiltDeg === 0}
          className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-white/[0.06] border border-white/[0.12] text-[#e6edf3] hover:bg-white/[0.12] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
          title="Regresar la inclinación del modelo a 0°"
        >
          A 0°
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onModelTiltChange(clampTilt(modelTiltDeg - 5))}
          className="w-6 h-6 shrink-0 flex items-center justify-center rounded text-[11px] text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.08] transition-colors cursor-pointer"
          aria-label="Inclinar modelo 5 grados atrás"
        >
          −
        </button>
        <input
          id="model-tilt-slider"
          type="range"
          min={-90}
          max={90}
          step={1}
          value={modelTiltDeg}
          onChange={(e) => onModelTiltChange(clampTilt(Number(e.target.value)))}
          className="studio-slider flex-1"
          style={{ '--slider-color': '#38bdf8' } as React.CSSProperties}
        />
        <button
          type="button"
          onClick={() => onModelTiltChange(clampTilt(modelTiltDeg + 5))}
          className="w-6 h-6 shrink-0 flex items-center justify-center rounded text-[11px] text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.08] transition-colors cursor-pointer"
          aria-label="Inclinar modelo 5 grados adelante"
        >
          +
        </button>
        <span className="font-mono-tabular text-xs font-medium text-[#bae6fd] w-10 text-right shrink-0">
          {modelTiltDeg}°
        </span>
      </div>
    </div>
  );

  if (bones.length === 0) {
    return (
      <div className="flex flex-col h-full min-h-0">
        {modelTiltBlock}
        <div className="flex flex-col items-center justify-center flex-1 px-6 py-10 text-center">
          <p className="text-sm font-medium text-[#e6edf3]">
            Sin huesos detectados
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-[#8b949e]">
            Este archivo no contiene un esqueleto ni nodos Bone. Puedes crear uno automático o cargar otro personaje .glb.
          </p>
          <button
            type="button"
            onClick={onFitSkeleton}
            className="mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d] transition-colors cursor-pointer"
          >
            <Crosshair className="w-3.5 h-3.5" />
            Crear esqueleto automático
          </button>
          <button
            type="button"
            onClick={onExportGLB}
            disabled={isExportingGLB}
            className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-white/[0.06] border border-white/[0.12] text-[#e6edf3] hover:bg-white/[0.12] transition-colors cursor-pointer disabled:opacity-45"
          >
            <Download className="w-3.5 h-3.5" />
            {isExportingGLB ? 'Exportando…' : 'Exportar GLB corregido'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Acciones de ajuste del esqueleto y exportación GLB */}
      <div className="shrink-0 px-3 py-2.5 border-b border-white/[0.08] bg-[#11161f] space-y-2">
        <button
          type="button"
          onClick={onFitSkeleton}
          className="md:hidden w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold bg-[#e5a93b]/15 border border-[#e5a93b]/55 text-[#fef3c7] hover:bg-[#e5a93b]/25 transition-colors cursor-pointer"
        >
          <Crosshair className="w-3.5 h-3.5 shrink-0" />
          Ajustar esqueleto al modelo
        </button>

        <div className="grid grid-cols-2 lg:grid-cols-1 gap-1.5">
          <button
            type="button"
            onClick={onSaveAdjustment}
            disabled={!hasUnsavedRigEdits}
            className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              hasUnsavedRigEdits
                ? 'bg-[#e5a93b] border-[#e5a93b] text-[#0d1117] font-semibold hover:bg-[#f0b94d]'
                : 'bg-white/[0.05] border-white/[0.1] text-[#c9d1d9] hover:bg-white/[0.1]'
            }`}
          >
            <Save className="w-3.5 h-3.5 shrink-0" />
            Guardar ajuste
          </button>

          <button
            type="button"
            onClick={onExportGLB}
            disabled={isExportingGLB}
            className="lg:hidden inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white/[0.06] border border-white/[0.12] text-[#e6edf3] hover:bg-white/[0.12] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            {isExportingGLB ? 'Exportando…' : 'Exportar GLB'}
          </button>
        </div>

        {hasUnsavedRigEdits && (
          <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#e5a93b]/10 border border-[#e5a93b]/30 text-[11px] text-[#fef3c7]">
            <span>Punto movido sin guardar</span>
            <button
              type="button"
              onClick={onDiscardAdjustment}
              className="underline hover:text-white cursor-pointer shrink-0"
            >
              Descartar
            </button>
          </div>
        )}

        {(dimensions || fitReport) && (
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-[#8b949e] font-mono-tabular px-0.5">
            {dimensions && (
              <span>
                {dimensions.width.toFixed(2)}×{dimensions.height.toFixed(2)}×{dimensions.depth.toFixed(2)}
              </span>
            )}
            {fitReport && (
              <span className="text-[#c9d1d9]">
                {fitReport.autoCreated ? 'Auto · ' : ''}Frente {fitReport.frontAxisLabel} · {fitReport.adjustedBones} huesos
              </span>
            )}
          </div>
        )}
      </div>

      {/* Control de inclinación del modelo GLB completo (independiente de la pose y de los huesos) */}
      {modelTiltBlock}

      {/* Controles del hueso seleccionado */}
      {selectedBone ? (
        <div className="shrink-0 px-4 pt-3 pb-3.5 border-b border-white/[0.08] bg-[#161d28]">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-[#8b949e]">
                Hueso seleccionado
              </p>
              <h3 className="text-sm font-semibold text-[#e6edf3] truncate">
                {selectedBone.name}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onResetBone(selectedBone.id)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-[#e6edf3] bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Regresar este hueso a su posición original"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restablecer
            </button>
          </div>

          {/* Inclinación independiente: solo inclina este hueso hacia enfrente o atrás sin mover los demás */}
          <div className="mt-2.5 p-2 rounded-md bg-[#11161f] border border-[#e5a93b]/25 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <label
                  htmlFor="bone-independent-tilt"
                  className="block text-[11px] font-semibold text-[#fef3c7] leading-tight"
                >
                  Inclinación independiente
                </label>
                <p className="text-[10px] text-[#8b949e] leading-snug">
                  Solo este hueso, sin mover los demás
                </p>
              </div>
              <button
                type="button"
                onClick={() => onResetBoneTilt(selectedBone.id)}
                disabled={selectedBoneTiltDeg === 0}
                className="shrink-0 px-2 py-0.5 rounded text-[11px] font-medium bg-white/[0.06] border border-white/[0.12] text-[#e6edf3] hover:bg-white/[0.12] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                title="Regresar la inclinación de este hueso a 0°"
              >
                A 0°
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  onBoneTiltChange(selectedBone.id, clampTilt(selectedBoneTiltDeg - 5))
                }
                className="w-6 h-6 shrink-0 flex items-center justify-center rounded text-[11px] text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.08] transition-colors cursor-pointer"
                aria-label="Inclinar hueso 5 grados atrás"
              >
                −
              </button>
              <input
                id="bone-independent-tilt"
                type="range"
                min={-90}
                max={90}
                step={1}
                value={selectedBoneTiltDeg}
                onChange={(e) =>
                  onBoneTiltChange(selectedBone.id, clampTilt(Number(e.target.value)))
                }
                className="studio-slider flex-1"
                style={{ '--slider-color': '#e5a93b' } as React.CSSProperties}
              />
              <button
                type="button"
                onClick={() =>
                  onBoneTiltChange(selectedBone.id, clampTilt(selectedBoneTiltDeg + 5))
                }
                className="w-6 h-6 shrink-0 flex items-center justify-center rounded text-[11px] text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.08] transition-colors cursor-pointer"
                aria-label="Inclinar hueso 5 grados adelante"
              >
                +
              </button>
              <span className="font-mono-tabular text-xs font-medium text-[#fef3c7] w-10 text-right shrink-0">
                {selectedBoneTiltDeg}°
              </span>
            </div>
          </div>

          <div className="mt-2.5 space-y-2">
            {AXES.map(({ key, label, color }) => {
              const val = selectedRotation[key];
              return (
                <div key={key} className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`bone-rot-${key}`}
                      className="text-xs font-medium text-[#c9d1d9] flex items-center gap-2"
                    >
                      <span
                        className="inline-block w-2 h-2 rounded-sm shrink-0"
                        style={{ backgroundColor: color }}
                        aria-hidden="true"
                      />
                      {label}
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleAxisUpdate(key, val - 5)}
                        className="w-6 h-6 flex items-center justify-center rounded text-[11px] text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.08] transition-colors cursor-pointer"
                        aria-label={`Restar 5 grados en ${key.toUpperCase()}`}
                      >
                        −
                      </button>
                      <span className="font-mono-tabular text-xs font-medium text-[#e6edf3] w-11 text-right">
                        {val}°
                      </span>
                      <button
                        type="button"
                        onClick={() => handleAxisUpdate(key, val + 5)}
                        className="w-6 h-6 flex items-center justify-center rounded text-[11px] text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.08] transition-colors cursor-pointer"
                        aria-label={`Sumar 5 grados en ${key.toUpperCase()}`}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <input
                    id={`bone-rot-${key}`}
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    value={val}
                    onChange={(e) => handleAxisUpdate(key, Number(e.target.value))}
                    className="studio-slider"
                    style={{ '--slider-color': color } as React.CSSProperties}
                  />
                </div>
              );
            })}
          </div>

          <div className="mt-2.5 pt-2.5 border-t border-white/[0.06] flex items-center justify-between">
            <span className="text-[11px] text-[#8b949e]">
              Rango −180° a 180° respecto al origen
            </span>
            <button
              type="button"
              onClick={onResetAllBones}
              className="text-[11px] font-medium text-[#e5a93b] hover:text-[#f3c363] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Restablecer pose
            </button>
          </div>
        </div>
      ) : (
        <div className="shrink-0 px-4 py-3 border-b border-white/[0.08] bg-[#161d28] flex items-center justify-between gap-2">
          <p className="text-xs text-[#8b949e]">
            Selecciona un hueso para rotar sus ejes X, Y y Z.
          </p>
          <button
            type="button"
            onClick={onResetAllBones}
            className="text-[11px] font-medium text-[#e5a93b] hover:text-[#f3c363] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Restablecer
          </button>
        </div>
      )}

      {/* Buscador de huesos */}
      <div className="shrink-0 px-3 pt-2.5 pb-2 border-b border-white/[0.06]">
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[#0d1117] border border-white/[0.08] focus-within:border-[#e5a93b]/60 transition-colors">
          <Search className="w-3.5 h-3.5 text-[#8b949e] shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Buscar hueso (${bones.length})`}
            className="w-full bg-transparent text-xs text-[#e6edf3] placeholder-[#6e7681] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[#8b949e] hover:text-[#e6edf3] cursor-pointer"
              aria-label="Limpiar búsqueda"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Lista jerárquica de huesos */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2 py-2 space-y-0.5">
        {filteredBones.length === 0 ? (
          <p className="px-3 py-6 text-xs text-center text-[#8b949e]">
            No hay huesos que coincidan con “{query}”.
          </p>
        ) : (
          filteredBones.map((bone) => {
            const isSelected = bone.id === selectedBoneId;
            return (
              <button
                key={bone.id}
                type="button"
                onClick={() => onSelectBone(bone.id)}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 lg:py-1.5 rounded-md text-left text-xs transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#e5a93b]/15 text-[#fef3c7] font-medium'
                    : 'text-[#c9d1d9] hover:bg-white/[0.05] hover:text-[#e6edf3]'
                }`}
                style={{
                  paddingLeft: `${10 + (query ? 0 : bone.depth * 11)}px`,
                }}
              >
                <span className="truncate">{bone.name}</span>
                {isSelected && (
                  <span className="text-[11px] font-mono-tabular text-[#e5a93b] shrink-0">
                    Activo
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
