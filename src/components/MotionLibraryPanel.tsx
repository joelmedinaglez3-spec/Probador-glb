import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  FolderPlus,
  GripVertical,
  Layers,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  EASING_LABELS,
  LOOP_MODE_LABELS,
  type EasingType,
  type LoopMode,
  type MotionRecord,
  type MotionSequence,
  type SequenceBlock,
} from '../types/motion';
import { formatSeconds } from '../lib/threeUtils';
import { getSequenceTotalDuration } from '../lib/motionMath';

interface MotionLibraryPanelProps {
  mode: 'library' | 'sequences';
  userMotions: MotionRecord[];
  presetMotions: Array<MotionRecord & { missingRoles?: string[] }>;
  categories: string[];
  activeMotionId: string | null;
  sequences: MotionSequence[];
  activeSequenceId: string | null;
  selectedBlockId: string | null;
  isSequencePlaying: boolean;
  sequencePlayMode: 'full' | 'block';
  sequenceTime: number;
  storageNotice?: string | null;
  onCreateMotion: (name: string, description: string, category: string) => void;
  onOpenMotion: (motion: MotionRecord) => void;
  onDuplicateMotion: (motion: MotionRecord) => void;
  onRenameMotion: (motionId: string, nextName: string) => void;
  onDeleteMotion: (motionId: string) => void;
  onExportMotion: (motion: MotionRecord) => void;
  onExportLibrary: () => void;
  onImportFile: (file: File) => void;
  onAddCategory: (category: string) => void;
  onAddMotionToSequence: (motion: MotionRecord) => void;
  onAddPauseToSequence: (duration?: number) => void;
  onSelectSequence: (sequenceId: string) => void;
  onCreateSequence: (name: string, description: string) => void;
  onUpdateSequenceMeta: (patch: Partial<Pick<MotionSequence, 'name' | 'description' | 'loopMode'>>) => void;
  onDuplicateSequence: (sequenceId: string) => void;
  onDeleteSequence: (sequenceId: string) => void;
  onExportSequence: (sequence: MotionSequence) => void;
  onSelectBlock: (blockId: string | null) => void;
  onUpdateBlock: (blockId: string, patch: Partial<SequenceBlock>) => void;
  onDeleteBlock: (blockId: string) => void;
  onDuplicateBlock: (blockId: string) => void;
  onMoveBlock: (blockId: string, direction: 'up' | 'down') => void;
  onReorderBlockByDrop: (draggedId: string, targetId: string) => void;
  onReflowSequence: () => void;
  onPlaySequenceFull: () => void;
  onPlaySequenceBlock: (blockId: string) => void;
  onPauseSequence: () => void;
  onStopSequence: () => void;
}

export const MotionLibraryPanel: React.FC<MotionLibraryPanelProps> = ({
  mode,
  userMotions,
  presetMotions,
  categories,
  activeMotionId,
  sequences,
  activeSequenceId,
  selectedBlockId,
  isSequencePlaying,
  sequencePlayMode,
  sequenceTime,
  storageNotice,
  onCreateMotion,
  onOpenMotion,
  onDuplicateMotion,
  onRenameMotion,
  onDeleteMotion,
  onExportMotion,
  onExportLibrary,
  onImportFile,
  onAddCategory,
  onAddMotionToSequence,
  onAddPauseToSequence,
  onSelectSequence,
  onCreateSequence,
  onUpdateSequenceMeta,
  onDuplicateSequence,
  onDeleteSequence,
  onExportSequence,
  onSelectBlock,
  onUpdateBlock,
  onDeleteBlock,
  onDuplicateBlock,
  onMoveBlock,
  onReorderBlockByDrop,
  onReflowSequence,
  onPlaySequenceFull,
  onPlaySequenceBlock,
  onPauseSequence,
  onStopSequence,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('Todas');
  const [showNewMotionForm, setShowNewMotionForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCategory, setNewCategory] = useState('Personalizados');

  const [showNewCat, setShowNewCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Estado de secuencias
  const [showNewSeqForm, setShowNewSeqForm] = useState(false);
  const [newSeqName, setNewSeqName] = useState('');
  const [newSeqDesc, setNewSeqDesc] = useState('');
  const [confirmDeleteSeqId, setConfirmDeleteSeqId] = useState<string | null>(null);
  const [pickerMotionId, setPickerMotionId] = useState<string>('');
  const [draggedBlockId, setDraggedBlockId] = useState<string | null>(null);

  const allMotions = useMemo(
    () => [...userMotions, ...presetMotions],
    [userMotions, presetMotions]
  );

  const q = search.trim().toLowerCase();
  const matchesFilter = (m: MotionRecord) => {
    const byCat = categoryFilter === 'Todas' || m.category === categoryFilter;
    const byText =
      !q ||
      m.name.toLowerCase().includes(q) ||
      m.description.toLowerCase().includes(q) ||
      m.category.toLowerCase().includes(q);
    return byCat && byText;
  };

  const filteredUser = useMemo(
    () => userMotions.filter(matchesFilter),
    [userMotions, categoryFilter, q]
  );
  const filteredPresets = useMemo(
    () => presetMotions.filter(matchesFilter),
    [presetMotions, categoryFilter, q]
  );

  const activeSequence = useMemo(
    () => sequences.find((s) => s.id === activeSequenceId) ?? sequences[0] ?? null,
    [sequences, activeSequenceId]
  );

  const totalSeqDuration = activeSequence
    ? getSequenceTotalDuration(activeSequence.blocks)
    : 0;

  const selectedBlock = activeSequence?.blocks.find((b) => b.id === selectedBlockId) ?? null;

  const handleSubmitNewMotion = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreateMotion(trimmed, newDesc.trim(), newCategory || 'Personalizados');
    setNewName('');
    setNewDesc('');
    setShowNewMotionForm(false);
  };

  const handleSubmitNewCat = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed) return;
    onAddCategory(trimmed);
    setCategoryFilter(trimmed);
    setNewCategory(trimmed);
    setNewCatName('');
    setShowNewCat(false);
  };

  const handleSubmitNewSeq = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSeqName.trim();
    if (!trimmed) return;
    onCreateSequence(trimmed, newSeqDesc.trim());
    setNewSeqName('');
    setNewSeqDesc('');
    setShowNewSeqForm(false);
  };

  const handleAddSelectedMotion = () => {
    const target =
      allMotions.find((m) => m.id === pickerMotionId) ??
      userMotions[0] ??
      presetMotions[0];
    if (target) {
      onAddMotionToSequence(target);
    }
  };

  const triggerImport = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportFile(file);
    }
    e.target.value = '';
  };

  const hiddenImportInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept=".json,application/json"
      onChange={handleFileChange}
      className="hidden"
      aria-label="Importar archivo JSON de movimientos"
    />
  );

  if (mode === 'library') {
    const renderCard = (m: MotionRecord & { missingRoles?: string[] }) => {
      const isActive = activeMotionId === m.id;
      const isRenaming = renamingId === m.id;
      const isConfirmingDelete = confirmDeleteId === m.id;

      return (
        <div
          key={m.id}
          className={`rounded-lg border p-2 transition-colors ${
            isActive
              ? 'bg-[#1a2230] border-[#e5a93b]/55'
              : 'bg-[#161d28] border-white/[0.08] hover:border-white/[0.16]'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              {isRenaming ? (
                <form
                  className="flex items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (renameDraft.trim()) {
                      onRenameMotion(m.id, renameDraft.trim());
                    }
                    setRenamingId(null);
                  }}
                >
                  <input
                    type="text"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    autoFocus
                    className="flex-1 min-w-0 bg-[#0d1117] border border-[#e5a93b]/55 rounded px-1.5 py-0.5 text-[11px] text-[#e6edf3] focus:outline-none"
                    aria-label="Nuevo nombre del movimiento"
                  />
                  <button
                    type="submit"
                    className="px-2 py-0.5 rounded bg-[#e5a93b] text-[#0d1117] text-[10px] font-semibold cursor-pointer"
                  >
                    OK
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenamingId(null)}
                    className="px-1.5 py-0.5 rounded bg-white/[0.08] text-[#c9d1d9] text-[10px] cursor-pointer"
                  >
                    No
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => onOpenMotion(m)}
                    className="text-left text-[12px] font-semibold text-[#e6edf3] hover:text-[#fef3c7] truncate cursor-pointer"
                    title={m.name}
                  >
                    {m.name}
                  </button>
                  {m.isPreset ? (
                    <span className="shrink-0 text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.06] text-[#9fb0c4]">
                      Base
                    </span>
                  ) : m.basedOnPresetId ? (
                    <span className="shrink-0 text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#e5a93b]/15 text-[#fef3c7]">
                      Copia
                    </span>
                  ) : null}
                </div>
              )}

              <p className="text-[10.5px] text-[#8b949e] mt-0.5 line-clamp-1">
                {m.category} · {formatSeconds(m.duration)} · {m.keyframes.length} kf · {LOOP_MODE_LABELS[m.loopMode]}
              </p>

              {m.description && (
                <p className="text-[10.5px] text-[#9fb0c4]/85 mt-0.5 line-clamp-2 leading-snug">
                  {m.description}
                </p>
              )}

              {m.missingRoles && m.missingRoles.length > 0 && (
                <p className="flex items-center gap-1 text-[10px] text-[#f0b94d] mt-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>Faltan: {m.missingRoles.join(', ')}</span>
                </p>
              )}
            </div>
          </div>

          {isConfirmingDelete ? (
            <div className="mt-2 pt-1.5 border-t border-white/[0.08] flex items-center justify-between gap-2">
              <span className="text-[10.5px] text-[#ffa198]">¿Eliminar este movimiento?</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onDeleteMotion(m.id);
                    setConfirmDeleteId(null);
                  }}
                  className="px-2 py-0.5 rounded bg-[#da3633] text-white text-[10px] font-semibold cursor-pointer"
                >
                  Eliminar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(null)}
                  className="px-2 py-0.5 rounded bg-white/[0.08] text-[#c9d1d9] text-[10px] cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => onOpenMotion(m)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-semibold bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d] cursor-pointer whitespace-nowrap"
              >
                <Play className="w-2.5 h-2.5 fill-current" />
                {isActive ? 'Activo' : 'Abrir'}
              </button>
              <button
                type="button"
                onClick={() => onAddMotionToSequence(m)}
                title="Agregar a la secuencia activa"
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-medium bg-white/[0.06] border border-white/[0.1] text-[#e6edf3] hover:bg-white/[0.12] cursor-pointer whitespace-nowrap"
              >
                <Layers className="w-2.5 h-2.5" />
                A secuencia
              </button>
              <button
                type="button"
                onClick={() => onDuplicateMotion(m)}
                title="Duplicar movimiento"
                aria-label={`Duplicar ${m.name}`}
                className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] hover:bg-white/[0.12] hover:text-[#e6edf3] cursor-pointer"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onExportMotion(m)}
                title="Exportar movimiento en JSON"
                aria-label={`Exportar ${m.name}`}
                className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] hover:bg-white/[0.12] hover:text-[#e6edf3] cursor-pointer"
              >
                <Download className="w-3 h-3" />
              </button>
              {!m.isPreset && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingId(m.id);
                      setRenameDraft(m.name);
                    }}
                    title="Renombrar movimiento"
                    aria-label={`Renombrar ${m.name}`}
                    className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] hover:bg-white/[0.12] hover:text-[#e6edf3] cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(m.id)}
                    title="Eliminar movimiento"
                    aria-label={`Eliminar ${m.name}`}
                    className="p-1 rounded bg-white/[0.05] text-[#ffa198] hover:bg-[#da3633]/25 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      );
    };

    return (
      <div className="h-full flex flex-col overflow-hidden">
        {hiddenImportInput}
        <div className="px-3 pt-2 pb-2 border-b border-white/[0.07] space-y-2 shrink-0">
          {storageNotice && (
            <div className="rounded-md bg-[#e5a93b]/12 border border-[#e5a93b]/35 px-2 py-1 text-[10.5px] text-[#fef3c7]">
              {storageNotice}
            </div>
          )}

          {/* Barra de acciones principales */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowNewMotionForm((v) => !v)}
              className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-md text-[11px] font-semibold bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Nuevo movimiento
            </button>
            <button
              type="button"
              onClick={triggerImport}
              title="Importar JSON (v1 o v2)"
              className="inline-flex items-center gap-1 py-1.5 px-2 rounded-md text-[11px] font-medium bg-white/[0.06] border border-white/[0.1] text-[#e6edf3] hover:bg-white/[0.12] cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3 h-3" />
              Importar
            </button>
            <button
              type="button"
              onClick={onExportLibrary}
              title="Exportar toda la biblioteca en JSON"
              className="inline-flex items-center justify-center p-1.5 rounded-md bg-white/[0.06] border border-white/[0.1] text-[#e6edf3] hover:bg-white/[0.12] cursor-pointer"
              aria-label="Exportar biblioteca completa"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>

          {showNewMotionForm && (
            <form
              onSubmit={handleSubmitNewMotion}
              className="rounded-lg bg-[#161d28] border border-[#e5a93b]/40 p-2 space-y-1.5"
            >
              <input
                type="text"
                placeholder="Nombre del movimiento"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
                className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-2 py-1 text-[11.5px] text-[#e6edf3] placeholder-[#8b949e]/70 focus:outline-none focus:border-[#e5a93b]"
              />
              <input
                type="text"
                placeholder="Descripción (opcional)"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-2 py-1 text-[11px] text-[#e6edf3] placeholder-[#8b949e]/70 focus:outline-none focus:border-[#e5a93b]"
              />
              <div className="flex items-center gap-1.5">
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="flex-1 bg-[#0d1117] border border-white/[0.12] rounded px-1.5 py-1 text-[11px] text-[#e6edf3] focus:outline-none"
                  aria-label="Categoría del nuevo movimiento"
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded bg-[#e5a93b] text-[#0d1117] text-[11px] font-semibold cursor-pointer"
                >
                  Crear
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewMotionForm(false)}
                  className="px-2 py-1 rounded bg-white/[0.06] text-[#c9d1d9] text-[11px] cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}

          {/* Búsqueda y categorías */}
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-[#8b949e] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar movimiento..."
                className="w-full bg-[#0d1117] border border-white/[0.1] rounded-md pl-7 pr-2 py-1 text-[11px] text-[#e6edf3] placeholder-[#8b949e]/70 focus:outline-none focus:border-[#e5a93b]/70"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowNewCat((v) => !v)}
              title="Crear categoría"
              className="shrink-0 p-1.5 rounded-md bg-white/[0.05] border border-white/[0.1] text-[#c9d1d9] hover:bg-white/[0.12] cursor-pointer"
              aria-label="Nueva categoría"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {showNewCat && (
            <form onSubmit={handleSubmitNewCat} className="flex items-center gap-1.5">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="Nombre de categoría"
                className="flex-1 bg-[#0d1117] border border-[#e5a93b]/50 rounded px-2 py-1 text-[11px] text-[#e6edf3] focus:outline-none"
                autoFocus
              />
              <button
                type="submit"
                className="px-2.5 py-1 rounded bg-[#e5a93b] text-[#0d1117] text-[11px] font-semibold cursor-pointer"
              >
                Agregar
              </button>
            </form>
          )}

          <div className="flex items-center gap-1.5">
            <label htmlFor="lib-cat-filter" className="text-[10.5px] text-[#8b949e] shrink-0">
              Categoría
            </label>
            <select
              id="lib-cat-filter"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="flex-1 min-w-0 bg-[#0d1117] border border-white/[0.1] rounded px-2 py-1 text-[11px] text-[#e6edf3] focus:outline-none"
            >
              <option value="Todas">Todas ({allMotions.length})</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Lista con desplazamiento */}
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[10.5px] uppercase tracking-wider font-semibold text-[#9fb0c4]">
                Guardados ({filteredUser.length})
              </h3>
            </div>
            {filteredUser.length === 0 ? (
              <p className="text-[11px] text-[#8b949e] rounded-md border border-dashed border-white/[0.1] p-2.5 text-center">
                Aún no tienes movimientos guardados en este filtro.
              </p>
            ) : (
              <div className="space-y-1.5">{filteredUser.map(renderCard)}</div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-3 h-3 text-[#e5a93b]" />
              <h3 className="text-[10.5px] uppercase tracking-wider font-semibold text-[#9fb0c4]">
                Predeterminados ({filteredPresets.length})
              </h3>
            </div>
            <div className="space-y-1.5">{filteredPresets.map(renderCard)}</div>
          </div>
        </div>
      </div>
    );
  }

  // Modo: Secuencias (combinar movimientos)
  return (
    <div className="h-full flex flex-col overflow-hidden">
      {hiddenImportInput}
      <div className="px-3 pt-2 pb-2 border-b border-white/[0.07] space-y-2 shrink-0">
        {/* Selector de secuencia */}
        <div className="flex items-center gap-1.5">
          <select
            value={activeSequence?.id ?? ''}
            onChange={(e) => onSelectSequence(e.target.value)}
            className="flex-1 min-w-0 bg-[#0d1117] border border-white/[0.12] rounded-md px-2 py-1.5 text-[11.5px] text-[#e6edf3] focus:outline-none focus:border-[#e5a93b]"
            aria-label="Seleccionar secuencia"
          >
            {sequences.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.blocks.length})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowNewSeqForm((v) => !v)}
            title="Nueva secuencia"
            aria-label="Nueva secuencia"
            className="shrink-0 p-1.5 rounded-md bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={triggerImport}
            title="Importar secuencia JSON"
            aria-label="Importar secuencia"
            className="shrink-0 p-1.5 rounded-md bg-white/[0.06] border border-white/[0.1] text-[#e6edf3] hover:bg-white/[0.12] cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
        </div>

        {showNewSeqForm && (
          <form
            onSubmit={handleSubmitNewSeq}
            className="rounded-lg bg-[#161d28] border border-[#e5a93b]/40 p-2 space-y-1.5"
          >
            <input
              type="text"
              placeholder="Nombre de la secuencia"
              value={newSeqName}
              onChange={(e) => setNewSeqName(e.target.value)}
              required
              className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-2 py-1 text-[11.5px] text-[#e6edf3] focus:outline-none"
            />
            <input
              type="text"
              placeholder="Descripción (opcional)"
              value={newSeqDesc}
              onChange={(e) => setNewSeqDesc(e.target.value)}
              className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-2 py-1 text-[11px] text-[#e6edf3] focus:outline-none"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="submit"
                className="px-2.5 py-1 rounded bg-[#e5a93b] text-[#0d1117] text-[11px] font-semibold cursor-pointer"
              >
                Crear secuencia
              </button>
              <button
                type="button"
                onClick={() => setShowNewSeqForm(false)}
                className="px-2 py-1 rounded bg-white/[0.06] text-[#c9d1d9] text-[11px] cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </form>
        )}

        {activeSequence && (
          <>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={activeSequence.name}
                onChange={(e) => onUpdateSequenceMeta({ name: e.target.value })}
                aria-label="Nombre de la secuencia activa"
                className="flex-1 min-w-0 bg-[#0d1117] border border-white/[0.08] rounded px-2 py-1 text-[11px] text-[#e6edf3] focus:outline-none focus:border-[#e5a93b]/60"
              />
              <button
                type="button"
                onClick={() => onDuplicateSequence(activeSequence.id)}
                title="Duplicar secuencia"
                aria-label="Duplicar secuencia"
                className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] hover:bg-white/[0.12] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onExportSequence(activeSequence)}
                title="Exportar secuencia en JSON"
                aria-label="Exportar secuencia"
                className="p-1 rounded bg-white/[0.05] text-[#c9d1d9] hover:bg-white/[0.12] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
              {sequences.length > 1 && (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteSeqId(activeSequence.id)}
                  title="Eliminar secuencia"
                  aria-label="Eliminar secuencia"
                  className="p-1 rounded bg-white/[0.05] text-[#ffa198] hover:bg-[#da3633]/25 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {confirmDeleteSeqId === activeSequence.id && (
              <div className="flex items-center justify-between rounded bg-[#2a1919] border border-[#f85149]/40 px-2 py-1">
                <span className="text-[10.5px] text-[#ffa198]">¿Eliminar esta secuencia?</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteSequence(activeSequence.id);
                      setConfirmDeleteSeqId(null);
                    }}
                    className="px-2 py-0.5 rounded bg-[#da3633] text-white text-[10px] font-semibold cursor-pointer"
                  >
                    Eliminar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteSeqId(null)}
                    className="px-2 py-0.5 rounded bg-white/[0.08] text-[#c9d1d9] text-[10px] cursor-pointer"
                  >
                    No
                  </button>
                </div>
              </div>
            )}

            {/* Reproducción de secuencia */}
            <div className="flex items-center gap-1.5">
              {isSequencePlaying && sequencePlayMode === 'full' ? (
                <button
                  type="button"
                  onClick={onPauseSequence}
                  className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-md text-[11px] font-semibold bg-[#e5a93b]/20 border border-[#e5a93b]/60 text-[#fef3c7] cursor-pointer whitespace-nowrap"
                >
                  <Pause className="w-3 h-3 fill-current" />
                  Pausar
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onPlaySequenceFull}
                  disabled={activeSequence.blocks.length === 0}
                  className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-md text-[11px] font-semibold bg-[#e5a93b] text-[#0d1117] hover:bg-[#f0b94d] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3 h-3 fill-current" />
                  Reproducir todo
                </button>
              )}
              <button
                type="button"
                onClick={onStopSequence}
                title="Detener secuencia"
                aria-label="Detener secuencia"
                className="p-1.5 rounded-md bg-white/[0.06] border border-white/[0.1] text-[#e6edf3] hover:bg-white/[0.12] cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
              </button>
              <select
                value={activeSequence.loopMode}
                onChange={(e) => onUpdateSequenceMeta({ loopMode: e.target.value as LoopMode })}
                aria-label="Repetición de secuencia"
                className="bg-[#0d1117] border border-white/[0.1] rounded-md px-1.5 py-1.5 text-[10.5px] text-[#e6edf3] focus:outline-none"
              >
                {(Object.keys(LOOP_MODE_LABELS) as LoopMode[]).map((lm) => (
                  <option key={lm} value={lm}>
                    {LOOP_MODE_LABELS[lm]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between text-[10.5px] text-[#8b949e]">
              <span className="font-mono-tabular">
                {formatSeconds(sequenceTime)} / {formatSeconds(totalSeqDuration)}
              </span>
              <button
                type="button"
                onClick={onReflowSequence}
                disabled={activeSequence.blocks.length < 2}
                className="text-[#e5a93b] hover:underline disabled:opacity-35 cursor-pointer"
              >
                Alinear en orden
              </button>
            </div>

            {/* Agregar bloque */}
            <div className="flex items-center gap-1.5 pt-1 border-t border-white/[0.06]">
              <select
                value={pickerMotionId}
                onChange={(e) => setPickerMotionId(e.target.value)}
                aria-label="Elegir movimiento para agregar a secuencia"
                className="flex-1 min-w-0 bg-[#0d1117] border border-white/[0.1] rounded px-1.5 py-1 text-[11px] text-[#e6edf3] focus:outline-none"
              >
                {userMotions.length > 0 && (
                  <optgroup label="Guardados">
                    {userMotions.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Predeterminados">
                  {presetMotions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </optgroup>
              </select>
              <button
                type="button"
                onClick={handleAddSelectedMotion}
                className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-[#e5a93b]/18 border border-[#e5a93b]/45 text-[#fef3c7] text-[10.5px] font-semibold hover:bg-[#e5a93b]/30 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3 h-3" />
                Agregar
              </button>
              <button
                type="button"
                onClick={() => onAddPauseToSequence(1.0)}
                className="shrink-0 px-2 py-1 rounded bg-white/[0.06] border border-white/[0.1] text-[#c9d1d9] text-[10.5px] hover:bg-white/[0.12] cursor-pointer whitespace-nowrap"
              >
                + Pausa
              </button>
            </div>
          </>
        )}
      </div>

      {/* Lista de bloques + inspector del bloque seleccionado */}
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2">
        {!activeSequence || activeSequence.blocks.length === 0 ? (
          <p className="text-[11px] text-[#8b949e] rounded-md border border-dashed border-white/[0.1] p-3 text-center">
            Agrega movimientos o pausas para construir una secuencia combinada.
          </p>
        ) : (
          <div className="space-y-1.5">
            {activeSequence.blocks.map((block, index) => {
              const isSelected = selectedBlockId === block.id;
              return (
                <div
                  key={block.id}
                  draggable
                  onDragStart={() => setDraggedBlockId(block.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (draggedBlockId && draggedBlockId !== block.id) {
                      onReorderBlockByDrop(draggedBlockId, block.id);
                    }
                    setDraggedBlockId(null);
                  }}
                  onDragEnd={() => setDraggedBlockId(null)}
                  onClick={() => onSelectBlock(block.id)}
                  className={`rounded-lg border p-2 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#1a2230] border-[#e5a93b]/60'
                      : block.type === 'pause'
                      ? 'bg-[#131922] border-dashed border-white/[0.16]'
                      : 'bg-[#161d28] border-white/[0.08] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <GripVertical className="w-3.5 h-3.5 text-[#8b949e] shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11.5px] font-semibold text-[#e6edf3] truncate">
                          {index + 1}. {block.type === 'pause' ? 'Pausa' : block.motionName}
                        </span>
                        <span className="font-mono-tabular text-[10px] text-[#9fb0c4] shrink-0">
                          {block.startTime.toFixed(1)}s–{(block.startTime + block.duration).toFixed(1)}s
                        </span>
                      </div>
                      <div className="flex items-center gap-1 mt-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => onMoveBlock(block.id, 'up')}
                          disabled={index === 0}
                          aria-label="Subir bloque"
                          className="p-0.5 rounded bg-white/[0.06] text-[#c9d1d9] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onMoveBlock(block.id, 'down')}
                          disabled={index === activeSequence.blocks.length - 1}
                          aria-label="Bajar bloque"
                          className="p-0.5 rounded bg-white/[0.06] text-[#c9d1d9] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onPlaySequenceBlock(block.id)}
                          aria-label="Reproducir solo este bloque"
                          title="Reproducir bloque"
                          className="p-0.5 px-1.5 rounded bg-[#e5a93b]/15 text-[#fef3c7] text-[10px] inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          <Play className="w-2.5 h-2.5 fill-current" />
                          Ver
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateBlock(block.id)}
                          aria-label="Duplicar bloque"
                          className="p-0.5 rounded bg-white/[0.06] text-[#c9d1d9] cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteBlock(block.id)}
                          aria-label="Eliminar bloque"
                          className="p-0.5 rounded bg-white/[0.06] text-[#ffa198] hover:bg-[#da3633]/25 cursor-pointer ml-auto"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Inspector del bloque seleccionado */}
        {selectedBlock && (
          <div className="rounded-lg bg-[#131922] border border-[#e5a93b]/35 p-2.5 space-y-2 mt-2">
            <h4 className="text-[11px] font-semibold text-[#fef3c7] truncate">
              Ajustes: {selectedBlock.type === 'pause' ? 'Pausa' : selectedBlock.motionName}
            </h4>
            <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
              <label className="space-y-0.5">
                <span className="text-[#8b949e]">Inicio (s)</span>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={Number(selectedBlock.startTime.toFixed(2))}
                  onChange={(e) =>
                    onUpdateBlock(selectedBlock.id, {
                      startTime: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-1.5 py-1 text-[#e6edf3] font-mono-tabular"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[#8b949e]">Duración (s)</span>
                <input
                  type="number"
                  min={0.1}
                  step={0.1}
                  value={Number(selectedBlock.duration.toFixed(2))}
                  onChange={(e) =>
                    onUpdateBlock(selectedBlock.id, {
                      duration: Math.max(0.1, Number(e.target.value) || 0.1),
                    })
                  }
                  className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-1.5 py-1 text-[#e6edf3] font-mono-tabular"
                />
              </label>
              {selectedBlock.type === 'motion' && (
                <>
                  <label className="space-y-0.5">
                    <span className="text-[#8b949e]">Recorte ini. (s)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={Number(selectedBlock.trimStart.toFixed(2))}
                      onChange={(e) =>
                        onUpdateBlock(selectedBlock.id, {
                          trimStart: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-1.5 py-1 text-[#e6edf3] font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[#8b949e]">Recorte fin (s)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={Number(selectedBlock.trimEnd.toFixed(2))}
                      onChange={(e) =>
                        onUpdateBlock(selectedBlock.id, {
                          trimEnd: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-1.5 py-1 text-[#e6edf3] font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[#8b949e]">Velocidad</span>
                    <input
                      type="number"
                      min={0.1}
                      max={4}
                      step={0.1}
                      value={Number(selectedBlock.speed.toFixed(2))}
                      onChange={(e) =>
                        onUpdateBlock(selectedBlock.id, {
                          speed: Math.max(0.1, Math.min(4, Number(e.target.value) || 1)),
                        })
                      }
                      className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-1.5 py-1 text-[#e6edf3] font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[#8b949e]">Peso ({Math.round(selectedBlock.weight * 100)}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selectedBlock.weight}
                      onChange={(e) =>
                        onUpdateBlock(selectedBlock.id, {
                          weight: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-full mt-1"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[#8b949e]">Transición ini. (s)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.05}
                      value={Number(selectedBlock.transitionIn.toFixed(2))}
                      onChange={(e) =>
                        onUpdateBlock(selectedBlock.id, {
                          transitionIn: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-1.5 py-1 text-[#e6edf3] font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[#8b949e]">Transición fin (s)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.05}
                      value={Number(selectedBlock.transitionOut.toFixed(2))}
                      onChange={(e) =>
                        onUpdateBlock(selectedBlock.id, {
                          transitionOut: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-1.5 py-1 text-[#e6edf3] font-mono-tabular"
                    />
                  </label>
                  <label className="col-span-2 space-y-0.5">
                    <span className="text-[#8b949e]">Suavizado</span>
                    <select
                      value={selectedBlock.easing}
                      onChange={(e) =>
                        onUpdateBlock(selectedBlock.id, {
                          easing: e.target.value as EasingType,
                        })
                      }
                      className="w-full bg-[#0d1117] border border-white/[0.12] rounded px-1.5 py-1 text-[#e6edf3]"
                    >
                      {(Object.keys(EASING_LABELS) as EasingType[]).map((ez) => (
                        <option key={ez} value={ez}>
                          {EASING_LABELS[ez]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="col-span-2 flex items-center gap-2 pt-0.5 text-[#c9d1d9] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedBlock.loopIndividual}
                      onChange={(e) =>
                        onUpdateBlock(selectedBlock.id, {
                          loopIndividual: e.target.checked,
                        })
                      }
                      className="accent-[#e5a93b]"
                    />
                    <span>Repetir este bloque mientras dure</span>
                  </label>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
