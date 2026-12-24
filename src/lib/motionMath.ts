import * as THREE from 'three';
import type { BoneInfo, BonePoseRecord, ExportedMotionJSON } from '../types/rig';
import type {
  BoneMetaEntry,
  EasingType,
  EvaluatedPoseFrame,
  HipOffset3D,
  ImportValidationResult,
  LibraryExportV2,
  LoopMode,
  MotionKeyframe,
  MotionRecord,
  MotionSequence,
  RemapResult,
  SequenceBlock,
} from '../types/motion';
import { classifyBoneRole } from './skeletonFit';

const EPS = 1e-6;

export function applyEasing(rawT: number, easing: EasingType = 'linear'): number {
  const t = Math.max(0, Math.min(1, Number.isFinite(rawT) ? rawT : 0));
  switch (easing) {
    case 'easeIn':
      return t * t * t;
    case 'easeOut':
      return 1 - Math.pow(1 - t, 3);
    case 'easeInOut':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'linear':
    default:
      return t;
  }
}

export function normalizeQuatTuple(
  q: [number, number, number, number]
): [number, number, number, number] {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len <= EPS || !Number.isFinite(len)) return [0, 0, 0, 1];
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qout = new THREE.Quaternion();

/**
 * SLERP normalizado por el camino más corto para evitar saltos o giros bruscos.
 */
export function slerpQuatTuples(
  a: [number, number, number, number],
  b: [number, number, number, number],
  alpha: number
): [number, number, number, number] {
  const t = Math.max(0, Math.min(1, alpha));
  const na = normalizeQuatTuple(a);
  const nb = normalizeQuatTuple(b);
  _qa.set(na[0], na[1], na[2], na[3]);
  _qb.set(nb[0], nb[1], nb[2], nb[3]);
  if (_qa.dot(_qb) < 0) {
    _qb.set(-_qb.x, -_qb.y, -_qb.z, -_qb.w);
  }
  _qout.slerpQuaternions(_qa, _qb, t).normalize();
  return [_qout.x, _qout.y, _qout.z, _qout.w];
}

export function mapTimeWithLoopMode(
  rawTime: number,
  duration: number,
  loopMode: LoopMode
): number {
  const safeDur = Math.max(duration, 0.001);
  if (rawTime <= 0) return 0;
  if (loopMode === 'once') {
    return Math.min(rawTime, safeDur);
  }
  if (loopMode === 'pingpong') {
    const cycle = rawTime % (safeDur * 2);
    return cycle <= safeDur ? cycle : safeDur * 2 - cycle;
  }
  return rawTime % safeDur;
}

function lerpHip(a?: HipOffset3D, b?: HipOffset3D, alpha = 0): HipOffset3D {
  const ax = a?.x ?? 0;
  const ay = a?.y ?? 0;
  const az = a?.z ?? 0;
  const bx = b?.x ?? 0;
  const by = b?.y ?? 0;
  const bz = b?.z ?? 0;
  return {
    x: ax + (bx - ax) * alpha,
    y: ay + (by - ay) * alpha,
    z: az + (bz - az) * alpha,
  };
}

/**
 * Evalúa un movimiento (keyframes con SLERP y transiciones easing) en un tiempo dado.
 * Nunca acumula rotaciones: cada cuadro se evalúa de forma pura respecto a los keyframes.
 */
export function sampleMotionKeyframes(
  keyframes: MotionKeyframe[],
  time: number,
  duration: number,
  defaultEasing: EasingType = 'easeInOut',
  loopMode: LoopMode = 'loop'
): { poses: Record<string, BonePoseRecord>; hipOffset: HipOffset3D } {
  if (keyframes.length === 0) {
    return { poses: {}, hipOffset: { x: 0, y: 0, z: 0 } };
  }
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (sorted.length === 1) {
    return {
      poses: clonePoses(sorted[0].poses),
      hipOffset: { ...(sorted[0].hipOffset ?? { x: 0, y: 0, z: 0 }) },
    };
  }

  const effectiveDur = Math.max(duration, sorted[sorted.length - 1].time, 0.001);
  const tLocal = mapTimeWithLoopMode(time, effectiveDur, loopMode);

  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  // Antes del primer keyframe
  if (tLocal <= first.time) {
    if (loopMode === 'loop' && first.time > 0.005) {
      const wrapSpan = Math.max(effectiveDur - last.time + first.time, 0.0001);
      const rawAlpha = (effectiveDur - last.time + tLocal) / wrapSpan;
      const alpha = applyEasing(rawAlpha, first.easing ?? defaultEasing);
      return blendTwoKeyframes(last, first, alpha);
    }
    return {
      poses: clonePoses(first.poses),
      hipOffset: { ...(first.hipOffset ?? { x: 0, y: 0, z: 0 }) },
    };
  }

  // Después del último keyframe
  if (tLocal >= last.time) {
    if (loopMode === 'loop' && effectiveDur - last.time > 0.005) {
      const wrapSpan = Math.max(effectiveDur - last.time + first.time, 0.0001);
      const rawAlpha = (tLocal - last.time) / wrapSpan;
      const alpha = applyEasing(rawAlpha, first.easing ?? defaultEasing);
      return blendTwoKeyframes(last, first, alpha);
    }
    return {
      poses: clonePoses(last.poses),
      hipOffset: { ...(last.hipOffset ?? { x: 0, y: 0, z: 0 }) },
    };
  }

  // Entre dos keyframes internos
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (tLocal >= a.time && tLocal <= b.time) {
      const span = Math.max(b.time - a.time, 0.0001);
      const rawAlpha = (tLocal - a.time) / span;
      const alpha = applyEasing(rawAlpha, b.easing ?? defaultEasing);
      return blendTwoKeyframes(a, b, alpha);
    }
  }

  return {
    poses: clonePoses(last.poses),
    hipOffset: { ...(last.hipOffset ?? { x: 0, y: 0, z: 0 }) },
  };
}

function clonePoses(src: Record<string, BonePoseRecord>): Record<string, BonePoseRecord> {
  const out: Record<string, BonePoseRecord> = {};
  for (const [k, v] of Object.entries(src)) {
    out[k] = {
      x: v.x,
      y: v.y,
      z: v.z,
      quaternion: normalizeQuatTuple(v.quaternion),
    };
  }
  return out;
}

function blendTwoKeyframes(
  a: MotionKeyframe,
  b: MotionKeyframe,
  alpha: number
): { poses: Record<string, BonePoseRecord>; hipOffset: HipOffset3D } {
  const poses: Record<string, BonePoseRecord> = {};
  const keys = new Set([...Object.keys(a.poses), ...Object.keys(b.poses)]);
  for (const key of keys) {
    const pa = a.poses[key];
    const pb = b.poses[key];
    if (pa && pb) {
      poses[key] = {
        x: pa.x + (pb.x - pa.x) * alpha,
        y: pa.y + (pb.y - pa.y) * alpha,
        z: pa.z + (pb.z - pa.z) * alpha,
        quaternion: slerpQuatTuples(pa.quaternion, pb.quaternion, alpha),
      };
    } else if (pa) {
      poses[key] = {
        x: pa.x,
        y: pa.y,
        z: pa.z,
        quaternion: normalizeQuatTuple(pa.quaternion),
      };
    } else if (pb) {
      poses[key] = {
        x: pb.x,
        y: pb.y,
        z: pb.z,
        quaternion: normalizeQuatTuple(pb.quaternion),
      };
    }
  }
  return {
    poses,
    hipOffset: lerpHip(a.hipOffset, b.hipOffset, alpha),
  };
}

/**
 * Calcula la duración total de una secuencia según el bloque que termina más tarde.
 */
export function getSequenceTotalDuration(blocks: SequenceBlock[]): number {
  let maxEnd = 0;
  for (const b of blocks) {
    const end = Math.max(0, b.startTime) + Math.max(0.1, b.duration);
    if (end > maxEnd) maxEnd = end;
  }
  return Number(maxEnd.toFixed(3));
}

/**
 * Acomoda bloques secuencialmente en orden sin solapamientos accidentales.
 */
export function reflowSequenceBlocks(blocks: SequenceBlock[]): SequenceBlock[] {
  let cursor = 0;
  return blocks.map((b) => {
    const next: SequenceBlock = {
      ...b,
      startTime: Number(cursor.toFixed(2)),
    };
    cursor += Math.max(0.2, b.duration);
    return next;
  });
}

/**
 * Evalúa una pista de secuencia completa en el tiempo `time`, mezclando con pesos
 * y transiciones suaves cuando dos bloques se solapan sobre los mismos huesos,
 * y manteniendo ambos activos al 100% cuando controlan articulaciones distintas.
 */
export function evaluateSequenceAtTime(
  blocks: SequenceBlock[],
  motionsById: Map<string, MotionRecord>,
  time: number,
  options?: {
    onlyBlockId?: string | null;
    restQuaternions?: Map<string, [number, number, number, number]>;
  }
): EvaluatedPoseFrame {
  const active = blocks.filter((b) => {
    if (options?.onlyBlockId && b.id !== options.onlyBlockId) return false;
    const end = b.startTime + Math.max(0.05, b.duration);
    return time >= b.startTime - 0.0001 && time <= end + 0.0001;
  });

  if (active.length === 0) {
    return { poses: {}, hipOffset: { x: 0, y: 0, z: 0 }, activeBlockIds: [] };
  }

  // Acumulador por hueso: permite combinar bloques con huesos distintos sin conflicto
  // y mezclar suavemente con SLERP ponderado cuando comparten huesos.
  const boneSamples = new Map<
    string,
    Array<{ pose: BonePoseRecord; weight: number }>
  >();
  let hipXSum = 0;
  let hipYSum = 0;
  let hipZSum = 0;
  let hipWSum = 0;
  const activeBlockIds: string[] = [];

  for (const block of active) {
    activeBlockIds.push(block.id);
    if (block.type === 'pause') {
      continue;
    }
    const motion = block.motionId ? motionsById.get(block.motionId) : undefined;
    if (!motion || motion.keyframes.length === 0) continue;

    const blockDur = Math.max(0.05, block.duration);
    const localT = Math.max(0, Math.min(blockDur, time - block.startTime));

    // Calcular rampa suave de entrada/salida (transitionIn / transitionOut)
    let env = 1;
    if (block.transitionIn > 0.005 && localT < block.transitionIn) {
      env = Math.min(env, applyEasing(localT / block.transitionIn, block.easing));
    }
    if (block.transitionOut > 0.005 && blockDur - localT < block.transitionOut) {
      env = Math.min(
        env,
        applyEasing((blockDur - localT) / block.transitionOut, block.easing)
      );
    }
    const effWeight = Math.max(0, Math.min(1, block.weight)) * env;
    if (effWeight <= 0.0005) continue;

    const trimStart = Math.max(0, block.trimStart);
    const trimEnd = Math.max(trimStart + 0.05, motion.duration - Math.max(0, block.trimEnd));
    const trimmedSpan = Math.max(0.05, trimEnd - trimStart);
    const speed = Math.max(0.1, Math.min(4, block.speed));
    const scaledT = localT * speed;
    const sampledT = block.loopIndividual
      ? trimStart + mapTimeWithLoopMode(scaledT, trimmedSpan, motion.loopMode === 'once' ? 'loop' : motion.loopMode)
      : trimStart + Math.min(scaledT, trimmedSpan);

    const sample = sampleMotionKeyframes(
      motion.keyframes,
      sampledT,
      motion.duration,
      block.easing || motion.defaultEasing,
      block.loopIndividual ? (motion.loopMode === 'once' ? 'loop' : motion.loopMode) : 'once'
    );

    for (const [boneId, pose] of Object.entries(sample.poses)) {
      let arr = boneSamples.get(boneId);
      if (!arr) {
        arr = [];
        boneSamples.set(boneId, arr);
      }
      arr.push({ pose, weight: effWeight });
    }

    if (
      Math.abs(sample.hipOffset.x) > EPS ||
      Math.abs(sample.hipOffset.y) > EPS ||
      Math.abs(sample.hipOffset.z) > EPS
    ) {
      hipXSum += sample.hipOffset.x * effWeight;
      hipYSum += sample.hipOffset.y * effWeight;
      hipZSum += sample.hipOffset.z * effWeight;
      hipWSum += effWeight;
    }
  }

  const finalPoses: Record<string, BonePoseRecord> = {};
  boneSamples.forEach((samples, boneId) => {
    if (samples.length === 1) {
      const { pose, weight } = samples[0];
      const restQ = options?.restQuaternions?.get(boneId);
      if (weight < 0.999 && restQ) {
        finalPoses[boneId] = {
          x: pose.x * weight,
          y: pose.y * weight,
          z: pose.z * weight,
          quaternion: slerpQuatTuples(restQ, pose.quaternion, weight),
        };
      } else {
        finalPoses[boneId] = {
          x: pose.x,
          y: pose.y,
          z: pose.z,
          quaternion: normalizeQuatTuple(pose.quaternion),
        };
      }
      return;
    }

    // Mezcla iterativa ponderada por SLERP entre múltiples bloques que comparten hueso
    let accQ = normalizeQuatTuple(samples[0].pose.quaternion);
    let accX = samples[0].pose.x;
    let accY = samples[0].pose.y;
    let accZ = samples[0].pose.z;
    let accW = samples[0].weight;

    for (let i = 1; i < samples.length; i++) {
      const s = samples[i];
      const sumW = accW + s.weight;
      if (sumW <= EPS) continue;
      const t = s.weight / sumW;
      accQ = slerpQuatTuples(accQ, s.pose.quaternion, t);
      accX += (s.pose.x - accX) * t;
      accY += (s.pose.y - accY) * t;
      accZ += (s.pose.z - accZ) * t;
      accW = sumW;
    }

    finalPoses[boneId] = {
      x: accX,
      y: accY,
      z: accZ,
      quaternion: accQ,
    };
  });

  const hipOffset: HipOffset3D =
    hipWSum > EPS
      ? {
          x: hipXSum / Math.max(hipWSum, 1),
          y: hipYSum / Math.max(hipWSum, 1),
          z: hipZSum / Math.max(hipWSum, 1),
        }
      : { x: 0, y: 0, z: 0 };

  return { poses: finalPoses, hipOffset, activeBlockIds };
}

/**
 * Remapea los keyframes de un movimiento importado o guardado sobre el esqueleto actualmente cargado,
 * intentando coincidencia por ID exacto, luego nombre exacto, luego nombre normalizado y finalmente
 * rol anatómico + lado. Advierte cuando no hay correspondencia segura.
 */
export function remapMotionToSkeleton(
  motion: MotionRecord,
  targetBones: BoneInfo[],
  targetRestQuats?: Map<string, [number, number, number, number]>
): RemapResult {
  const byId = new Map<string, BoneInfo>();
  const byName = new Map<string, BoneInfo>();
  const byNormName = new Map<string, BoneInfo>();
  const byRoleSide = new Map<string, BoneInfo>();

  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');

  for (const b of targetBones) {
    byId.set(b.id, b);
    byName.set(b.name.toLowerCase(), b);
    byNormName.set(norm(b.name), b);
    const cls = classifyBoneRole(b.name);
    if (cls.role !== 'other') {
      const key = `${cls.role}:${cls.side}`;
      if (!byRoleSide.has(key)) byRoleSide.set(key, b);
    }
  }

  const idMap = new Map<string, string>();
  const missingBones: string[] = [];
  const warnings: string[] = [];

  const sourceKeys = new Set<string>();
  for (const kf of motion.keyframes) {
    for (const k of Object.keys(kf.poses)) sourceKeys.add(k);
  }

  let matchedCount = 0;
  let roleFallbackCount = 0;

  sourceKeys.forEach((srcKey) => {
    const meta = motion.boneMeta?.[srcKey];
    const srcName = meta?.name ?? srcKey.replace(/^b_\d+_/, '').replace(/_\d+$/, '');

    // 1) Coincidencia exacta por ID
    const exactId = byId.get(srcKey);
    if (exactId && (!meta?.name || exactId.name.toLowerCase() === meta.name.toLowerCase())) {
      idMap.set(srcKey, exactId.id);
      matchedCount++;
      return;
    }

    // 2) Coincidencia por nombre exacto
    const exactName = byName.get(srcName.toLowerCase());
    if (exactName) {
      idMap.set(srcKey, exactName.id);
      matchedCount++;
      return;
    }

    // 3) Coincidencia por nombre normalizado
    const normMatch = byNormName.get(norm(srcName));
    if (normMatch) {
      idMap.set(srcKey, normMatch.id);
      matchedCount++;
      return;
    }

    // 4) Coincidencia anatómica por rol + lado
    const cls = meta ? { role: meta.role, side: meta.side } : classifyBoneRole(srcName);
    if (cls.role !== 'other') {
      const roleMatch = byRoleSide.get(`${cls.role}:${cls.side}`);
      if (roleMatch) {
        idMap.set(srcKey, roleMatch.id);
        matchedCount++;
        roleFallbackCount++;
        return;
      }
    }

    missingBones.push(srcName);
  });

  if (roleFallbackCount > 0) {
    warnings.push(
      `Se relacionaron ${roleFallbackCount} huesos por rol anatómico (el modelo tiene un esqueleto diferente).`
    );
  }
  if (missingBones.length > 0) {
    const preview = missingBones.slice(0, 5).join(', ');
    warnings.push(
      `No se encontraron ${missingBones.length} huesos en este modelo: ${preview}${missingBones.length > 5 ? '…' : ''}.`
    );
  }

  const nextMeta: Record<string, BoneMetaEntry> = {};
  for (const b of targetBones) {
    const cls = classifyBoneRole(b.name);
    nextMeta[b.id] = { name: b.name, role: cls.role, side: cls.side };
  }

  const usedSet = new Set<string>();
  const remappedKfs: MotionKeyframe[] = motion.keyframes.map((kf) => {
    const poses: Record<string, BonePoseRecord> = {};
    for (const [srcKey, pose] of Object.entries(kf.poses)) {
      const targetId = idMap.get(srcKey);
      if (!targetId) continue;
      usedSet.add(targetId);

      let finalQuat = normalizeQuatTuple(pose.quaternion);
      // Si se remapeó por rol y tenemos rest pose local, recomponer delta Euler sobre el reposo destino
      if (
        srcKey !== targetId &&
        targetRestQuats?.has(targetId) &&
        (Math.abs(pose.x) > 0.01 || Math.abs(pose.y) > 0.01 || Math.abs(pose.z) > 0.01)
      ) {
        const restT = targetRestQuats.get(targetId)!;
        const qRest = new THREE.Quaternion(restT[0], restT[1], restT[2], restT[3]);
        const qDelta = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(
            THREE.MathUtils.degToRad(pose.x),
            THREE.MathUtils.degToRad(pose.y),
            THREE.MathUtils.degToRad(pose.z),
            'XYZ'
          )
        );
        qRest.multiply(qDelta).normalize();
        finalQuat = [qRest.x, qRest.y, qRest.z, qRest.w];
      }

      poses[targetId] = {
        x: pose.x,
        y: pose.y,
        z: pose.z,
        quaternion: finalQuat,
      };
    }
    return {
      ...kf,
      poses,
    };
  });

  return {
    keyframes: remappedKfs,
    usedBones: Array.from(usedSet),
    boneMeta: nextMeta,
    matchedCount,
    missingBones,
    warnings,
  };
}

/**
 * Construye un paquete JSON v2 listo para descargar (movimiento individual, secuencia o biblioteca).
 */
export function buildLibraryExportV2(params: {
  exportType: 'motion' | 'sequence' | 'library';
  modelName?: string;
  categories: string[];
  motions: MotionRecord[];
  sequences: MotionSequence[];
}): LibraryExportV2 {
  return {
    schemaVersion: 2,
    exportType: params.exportType,
    exportedAt: new Date().toISOString(),
    modelName: params.modelName,
    categories: params.categories,
    motions: params.motions,
    sequences: params.sequences,
  };
}

export function downloadJSONFile(payload: unknown, baseName: string): void {
  const safe =
    baseName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/gi, '_')
      .replace(/^_+|_+$/g, '') || 'biblioteca_movimientos';
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safe}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

/**
 * Valida y convierte un texto JSON importado (soporta esquema v2 y el formato v1 original).
 */
export function validateAndParseImportJSON(rawText: string): ImportValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: 'El archivo no contiene un JSON válido.',
      warnings: [],
      categories: [],
      motions: [],
      sequences: [],
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      error: 'Formato de archivo no reconocido.',
      warnings: [],
      categories: [],
      motions: [],
      sequences: [],
    };
  }

  const obj = parsed as Record<string, unknown>;
  const warnings: string[] = [];

  // Formato v2 (movimiento individual, secuencia o biblioteca completa)
  if (obj.schemaVersion === 2 && Array.isArray(obj.motions)) {
    const motions: MotionRecord[] = [];
    for (const raw of obj.motions) {
      if (!raw || typeof raw !== 'object') continue;
      const m = raw as Partial<MotionRecord>;
      if (!m.name || !Array.isArray(m.keyframes)) {
        warnings.push('Se omitió un movimiento incompleto sin nombre o keyframes.');
        continue;
      }
      const safeKfs: MotionKeyframe[] = m.keyframes
        .filter((k) => k && typeof k.time === 'number' && k.poses && typeof k.poses === 'object')
        .map((k, idx) => ({
          id: typeof k.id === 'string' && k.id ? k.id : `kf_imp_${Date.now()}_${idx}`,
          time: Math.max(0, Number(k.time)),
          easing: k.easing ?? m.defaultEasing ?? 'easeInOut',
          label: k.label,
          hipOffset: k.hipOffset,
          poses: clonePoses(k.poses),
        }));

      motions.push({
        id: typeof m.id === 'string' && m.id ? m.id : `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: String(m.name).trim() || 'Movimiento importado',
        description: typeof m.description === 'string' ? m.description : '',
        category: typeof m.category === 'string' && m.category.trim() ? m.category.trim() : 'Personalizados',
        isPreset: false,
        basedOnPresetId: m.basedOnPresetId,
        duration: Math.max(0.5, Number(m.duration) || 4),
        speed: Math.max(0.1, Math.min(4, Number(m.speed) || 1)),
        loopMode: m.loopMode === 'once' || m.loopMode === 'pingpong' ? m.loopMode : 'loop',
        transitionIn: Math.max(0, Number(m.transitionIn) || 0.25),
        transitionOut: Math.max(0, Number(m.transitionOut) || 0.25),
        defaultEasing:
          m.defaultEasing === 'linear' ||
          m.defaultEasing === 'easeIn' ||
          m.defaultEasing === 'easeOut' ||
          m.defaultEasing === 'easeInOut'
            ? m.defaultEasing
            : 'easeInOut',
        keyframes: safeKfs,
        markers: Array.isArray(m.markers) ? m.markers : [],
        usedBones: Array.isArray(m.usedBones) ? m.usedBones.map(String) : [],
        boneMeta: m.boneMeta,
        createdAt: typeof m.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }

    const sequences: MotionSequence[] = [];
    if (Array.isArray(obj.sequences)) {
      for (const raw of obj.sequences) {
        if (!raw || typeof raw !== 'object') continue;
        const s = raw as Partial<MotionSequence>;
        if (!s.name || !Array.isArray(s.blocks)) continue;
        sequences.push({
          id: typeof s.id === 'string' && s.id ? s.id : `seq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: String(s.name).trim() || 'Secuencia importada',
          description: typeof s.description === 'string' ? s.description : '',
          loopMode: s.loopMode === 'once' || s.loopMode === 'pingpong' ? s.loopMode : 'once',
          blocks: s.blocks.map((b, idx) => ({
            ...b,
            id: typeof b.id === 'string' && b.id ? b.id : `blk_imp_${Date.now()}_${idx}`,
            type: b.type === 'pause' ? 'pause' : 'motion',
            motionName: b.motionName ?? 'Bloque',
            startTime: Math.max(0, Number(b.startTime) || 0),
            duration: Math.max(0.2, Number(b.duration) || 2),
            trimStart: Math.max(0, Number(b.trimStart) || 0),
            trimEnd: Math.max(0, Number(b.trimEnd) || 0),
            speed: Math.max(0.1, Math.min(4, Number(b.speed) || 1)),
            weight: Math.max(0, Math.min(1, Number(b.weight) || 1)),
            transitionIn: Math.max(0, Number(b.transitionIn) || 0.2),
            transitionOut: Math.max(0, Number(b.transitionOut) || 0.2),
            easing: b.easing ?? 'easeInOut',
            loopIndividual: Boolean(b.loopIndividual),
          })),
          createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const categories = Array.isArray(obj.categories)
      ? obj.categories.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : [];

    if (motions.length === 0 && sequences.length === 0) {
      return {
        ok: false,
        error: 'El archivo v2 no contiene movimientos ni secuencias válidas.',
        warnings,
        categories: [],
        motions: [],
        sequences: [],
      };
    }

    return {
      ok: true,
      warnings,
      categories,
      motions,
      sequences,
    };
  }

  // Compatibilidad con formato v1 original (ExportedMotionJSON)
  if (typeof obj.nombre === 'string' && Array.isArray(obj.keyframes)) {
    const legacy = obj as unknown as ExportedMotionJSON;
    const now = new Date().toISOString();
    const boneMeta: Record<string, BoneMetaEntry> = {};
    const usedBones: string[] = [];

    const kfs: MotionKeyframe[] = legacy.keyframes.map((k, idx) => {
      const poses: Record<string, BonePoseRecord> = {};
      for (const [bName, rot] of Object.entries(k.rotaciones ?? {})) {
        const cls = classifyBoneRole(bName);
        boneMeta[bName] = { name: bName, role: cls.role, side: cls.side };
        if (!usedBones.includes(bName)) usedBones.push(bName);
        poses[bName] = {
          x: Number(rot.x) || 0,
          y: Number(rot.y) || 0,
          z: Number(rot.z) || 0,
          quaternion: normalizeQuatTuple(rot.quaternion ?? [0, 0, 0, 1]),
        };
      }
      return {
        id: `kf_v1_${Date.now()}_${idx}`,
        time: Math.max(0, Number(k.tiempo) || 0),
        easing: 'easeInOut',
        poses,
      };
    });

    const motion: MotionRecord = {
      id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: legacy.nombre.trim() || 'Movimiento v1',
      description: 'Importado desde formato JSON anterior.',
      category: 'Personalizados',
      isPreset: false,
      duration: Math.max(0.5, Number(legacy.duracion) || 4),
      speed: 1,
      loopMode: 'loop',
      transitionIn: 0.25,
      transitionOut: 0.25,
      defaultEasing: 'easeInOut',
      keyframes: kfs,
      markers: [],
      usedBones,
      boneMeta,
      createdAt: now,
      updatedAt: now,
    };

    return {
      ok: true,
      warnings: ['Archivo importado desde el formato JSON v1 original y actualizado a v2.'],
      categories: ['Personalizados'],
      motions: [motion],
      sequences: [],
      isLegacyV1: true,
    };
  }

  return {
    ok: false,
    error: 'Versión de esquema no compatible. Usa un archivo JSON exportado desde esta app.',
    warnings: [],
    categories: [],
    motions: [],
    sequences: [],
  };
}
