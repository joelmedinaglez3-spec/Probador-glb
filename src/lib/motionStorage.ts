import { DEFAULT_CATEGORIES, type MotionRecord, type MotionSequence } from '../types/motion';

const DB_NAME = 'probador_glb_library_v1';
const DB_VERSION = 1;
const STORE_MOTIONS = 'motions';
const STORE_SEQUENCES = 'sequences';
const STORE_META = 'meta';
const FALLBACK_KEY = 'probador_glb_library_fallback_v1';

export interface StoredLibrarySnapshot {
  motions: MotionRecord[];
  sequences: MotionSequence[];
  categories: string[];
  lastActiveMotionId: string | null;
  lastActiveSequenceId: string | null;
  recoveredFromError?: string;
}

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_MOTIONS)) {
          db.createObjectStore(STORE_MOTIONS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_SEQUENCES)) {
          db.createObjectStore(STORE_SEQUENCES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('No se pudo abrir IndexedDB'));
    } catch (err) {
      reject(err);
    }
  });
}

function readFallback(): StoredLibrarySnapshot {
  try {
    if (typeof localStorage === 'undefined') {
      return {
        motions: [],
        sequences: [],
        categories: [...DEFAULT_CATEGORIES],
        lastActiveMotionId: null,
        lastActiveSequenceId: null,
      };
    }
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (!raw) {
      return {
        motions: [],
        sequences: [],
        categories: [...DEFAULT_CATEGORIES],
        lastActiveMotionId: null,
        lastActiveSequenceId: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredLibrarySnapshot>;
    return {
      motions: Array.isArray(parsed.motions) ? parsed.motions : [],
      sequences: Array.isArray(parsed.sequences) ? parsed.sequences : [],
      categories: Array.isArray(parsed.categories) && parsed.categories.length > 0
        ? Array.from(new Set([...DEFAULT_CATEGORIES, ...parsed.categories]))
        : [...DEFAULT_CATEGORIES],
      lastActiveMotionId: typeof parsed.lastActiveMotionId === 'string' ? parsed.lastActiveMotionId : null,
      lastActiveSequenceId: typeof parsed.lastActiveSequenceId === 'string' ? parsed.lastActiveSequenceId : null,
    };
  } catch {
    return {
      motions: [],
      sequences: [],
      categories: [...DEFAULT_CATEGORIES],
      lastActiveMotionId: null,
      lastActiveSequenceId: null,
      recoveredFromError: 'Se recuperó la biblioteca tras detectar datos dañados.',
    };
  }
}

function writeFallback(snapshot: StoredLibrarySnapshot): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(snapshot));
  } catch {
    // Silencioso en caso de cuota excedida o entorno sin almacenamiento
  }
}

function getAllFromStore<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error(`Error al leer ${storeName}`));
  });
}

function replaceStoreContents<T>(db: IDBDatabase, storeName: string, items: T[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`Error al guardar ${storeName}`));
    tx.onabort = () => reject(tx.error ?? new Error(`Transacción abortada en ${storeName}`));
  });
}

export async function loadLibraryFromStorage(): Promise<StoredLibrarySnapshot> {
  if (!hasIndexedDB()) {
    return readFallback();
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDB();
    const [rawMotions, rawSequences, rawMeta] = await Promise.all([
      getAllFromStore<MotionRecord>(db, STORE_MOTIONS),
      getAllFromStore<MotionSequence>(db, STORE_SEQUENCES),
      getAllFromStore<{ key: string; value: unknown }>(db, STORE_META),
    ]);

    const metaMap = new Map<string, unknown>();
    for (const entry of rawMeta) {
      if (entry && typeof entry.key === 'string') {
        metaMap.set(entry.key, entry.value);
      }
    }

    const savedCategories = metaMap.get('categories');
    const categories = Array.isArray(savedCategories)
      ? Array.from(new Set([...DEFAULT_CATEGORIES, ...savedCategories.filter((c): c is string => typeof c === 'string')]))
      : [...DEFAULT_CATEGORIES];

    const lastActiveMotionId =
      typeof metaMap.get('lastActiveMotionId') === 'string'
        ? (metaMap.get('lastActiveMotionId') as string)
        : null;
    const lastActiveSequenceId =
      typeof metaMap.get('lastActiveSequenceId') === 'string'
        ? (metaMap.get('lastActiveSequenceId') as string)
        : null;

    // Filtrar registros válidos y descartar plantillas obsoletas si alguna se coló
    const motions = rawMotions.filter(
      (m) => m && typeof m.id === 'string' && typeof m.name === 'string' && Array.isArray(m.keyframes)
    );
    const sequences = rawSequences.filter(
      (s) => s && typeof s.id === 'string' && typeof s.name === 'string' && Array.isArray(s.blocks)
    );

    return {
      motions,
      sequences,
      categories,
      lastActiveMotionId,
      lastActiveSequenceId,
    };
  } catch (err) {
    const fb = readFallback();
    return {
      ...fb,
      recoveredFromError:
        err instanceof Error
          ? `IndexedDB no disponible (${err.message}). Se usó recuperación local.`
          : 'Se usó recuperación local de la biblioteca.',
    };
  } finally {
    db?.close();
  }
}

export async function saveLibraryToStorage(snapshot: {
  motions: MotionRecord[];
  sequences: MotionSequence[];
  categories: string[];
  lastActiveMotionId: string | null;
  lastActiveSequenceId: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  // Guardar solo movimientos propios del usuario (las 15 plantillas base nunca se sobrescriben)
  const userMotions = snapshot.motions.filter((m) => !m.isPreset);
  const categories = Array.from(new Set([...DEFAULT_CATEGORIES, ...snapshot.categories]));

  const cleanSnapshot: StoredLibrarySnapshot = {
    motions: userMotions,
    sequences: snapshot.sequences,
    categories,
    lastActiveMotionId: snapshot.lastActiveMotionId,
    lastActiveSequenceId: snapshot.lastActiveSequenceId,
  };

  if (!hasIndexedDB()) {
    writeFallback(cleanSnapshot);
    return { ok: true };
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDB();
    await replaceStoreContents(db, STORE_MOTIONS, userMotions);
    await replaceStoreContents(db, STORE_SEQUENCES, snapshot.sequences);
    await replaceStoreContents(db, STORE_META, [
      { key: 'categories', value: categories },
      { key: 'lastActiveMotionId', value: snapshot.lastActiveMotionId },
      { key: 'lastActiveSequenceId', value: snapshot.lastActiveSequenceId },
      { key: 'savedAt', value: new Date().toISOString() },
    ]);
    return { ok: true };
  } catch (err) {
    writeFallback(cleanSnapshot);
    return {
      ok: false,
      error:
        err instanceof Error
          ? `No se pudo guardar en IndexedDB: ${err.message}`
          : 'Error al guardar la biblioteca localmente.',
    };
  } finally {
    db?.close();
  }
}

export async function deleteMotionFromStorage(motionId: string): Promise<void> {
  if (!hasIndexedDB()) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_MOTIONS, 'readwrite');
      tx.objectStore(STORE_MOTIONS).delete(motionId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Se sincroniza en el siguiente guardado completo
  } finally {
    db?.close();
  }
}
