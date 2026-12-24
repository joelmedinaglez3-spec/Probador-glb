import * as THREE from 'three';
import type { BoneInfo } from '../types/rig';
import type { EasingType, MotionKeyframe, MotionRecord } from '../types/motion';
import {
  normalizeQuatTuple,
  remapMotionToSkeleton,
  sampleMotionKeyframes,
} from './motionMath';

export interface ExportRigLike {
  bones: THREE.Bone[];
  boneInfo: BoneInfo[];
  idToBone: Map<string, THREE.Bone>;
  restQuaternions: Map<string, THREE.Quaternion>;
}

export interface ExportHipsContext {
  bone: THREE.Bone;
  restPos: THREE.Vector3;
  invParentRestWorldQuat: THREE.Quaternion;
  parentRestWorldScale: number;
}

const TIME_EPS = 1e-5;
const QUAT_DIFF_EPS = 1e-4;
const POS_DIFF_EPS = 1e-4;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeClipKey(name: string): string {
  return name.trim().toLowerCase();
}

function quatDotAbs(
  a: [number, number, number, number],
  b: [number, number, number, number]
): number {
  return Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
}

function pushUniqueTime(times: number[], t: number): void {
  if (!Number.isFinite(t) || t < 0) return;
  if (times.length === 0) {
    times.push(t);
    return;
  }
  const last = times[times.length - 1];
  if (t > last + TIME_EPS) {
    times.push(t);
  }
}

/**
 * Genera tiempos compactos y estrictamente crecientes para un movimiento guardado:
 * - Segmentos lineales: solo inicio y fin.
 * - Segmentos con easing suave: pocos puntos intermedios para conservar la curva en otras apps
 *   sin inflar el tamaño del archivo .glb.
 */
export function buildCompactSampleTimes(
  keyframes: MotionKeyframe[],
  duration: number,
  defaultEasing: EasingType,
  loopMode: MotionRecord['loopMode']
): { sampleTimes: number[]; baseDuration: number; isPingPong: boolean } {
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (sorted.length === 0) {
    return { sampleTimes: [], baseDuration: 0, isPingPong: false };
  }

  const maxKfTime = sorted[sorted.length - 1].time;
  const baseDuration = Math.max(duration || 0, maxKfTime, 0.01);

  if (sorted.length === 1) {
    const dur = Math.max(duration || 0, 0);
    return {
      sampleTimes: dur > TIME_EPS ? [0, dur] : [0],
      baseDuration: dur,
      isPingPong: false,
    };
  }

  const forwardTimes: number[] = [];
  if (sorted[0].time > TIME_EPS) {
    pushUniqueTime(forwardTimes, 0);
  }

  for (let i = 0; i < sorted.length; i++) {
    const curr = sorted[i];
    pushUniqueTime(forwardTimes, Math.min(curr.time, baseDuration));

    if (i < sorted.length - 1) {
      const next = sorted[i + 1];
      const span = Math.min(next.time, baseDuration) - Math.min(curr.time, baseDuration);
      const segEasing = next.easing ?? defaultEasing;
      if (span > 0.05 && segEasing !== 'linear') {
        const steps = clamp(Math.ceil(span * 6), 2, 8);
        for (let s = 1; s < steps; s++) {
          pushUniqueTime(forwardTimes, curr.time + (span * s) / steps);
        }
      }
    }
  }

  // Asegurar cierre de duración si el último keyframe termina antes del final
  if (baseDuration - forwardTimes[forwardTimes.length - 1] > TIME_EPS) {
    const last = sorted[sorted.length - 1];
    const first = sorted[0];
    if (loopMode === 'loop' && first.time > 0.005) {
      const wrapSpan = baseDuration - last.time;
      const wrapEasing = first.easing ?? defaultEasing;
      if (wrapSpan > 0.05 && wrapEasing !== 'linear') {
        const steps = clamp(Math.ceil(wrapSpan * 6), 2, 6);
        for (let s = 1; s < steps; s++) {
          pushUniqueTime(forwardTimes, last.time + (wrapSpan * s) / steps);
        }
      }
    }
    pushUniqueTime(forwardTimes, baseDuration);
  }

  if (loopMode === 'pingpong' && forwardTimes.length >= 2) {
    const fullTimes = [...forwardTimes];
    for (let i = forwardTimes.length - 2; i >= 0; i--) {
      pushUniqueTime(fullTimes, baseDuration * 2 - forwardTimes[i]);
    }
    return { sampleTimes: fullTimes, baseDuration, isPingPong: true };
  }

  return { sampleTimes: forwardTimes, baseDuration, isPingPong: false };
}

/**
 * Elimina keyframes intermedios redundantes de una pista de cuaterniones manteniendo
 * fidelidad visual con interpolación LINEAR (mantiene el .glb ligero).
 */
function pruneQuaternionTrack(
  times: number[],
  values: number[]
): { times: number[]; values: number[] } {
  const n = times.length;
  if (n <= 2) return { times, values };

  const outT: number[] = [times[0]];
  const outV: number[] = [values[0], values[1], values[2], values[3]];

  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const qInterp = new THREE.Quaternion();
  const qCurr = new THREE.Quaternion();

  let keepStart = 0;
  for (let i = 1; i < n - 1; i++) {
    const prevIdx = keepStart;
    const nextIdx = i + 1;
    const t0 = times[prevIdx];
    const t1 = times[i];
    const t2 = times[nextIdx];
    const span = t2 - t0;
    const alpha = span > TIME_EPS ? (t1 - t0) / span : 0;

    qa.set(
      values[prevIdx * 4],
      values[prevIdx * 4 + 1],
      values[prevIdx * 4 + 2],
      values[prevIdx * 4 + 3]
    );
    qb.set(
      values[nextIdx * 4],
      values[nextIdx * 4 + 1],
      values[nextIdx * 4 + 2],
      values[nextIdx * 4 + 3]
    );
    qCurr.set(values[i * 4], values[i * 4 + 1], values[i * 4 + 2], values[i * 4 + 3]);

    qInterp.slerpQuaternions(qa, qb, alpha).normalize();
    const diff = 1 - Math.abs(qInterp.dot(qCurr));
    if (diff > 5e-6) {
      outT.push(t1);
      outV.push(qCurr.x, qCurr.y, qCurr.z, qCurr.w);
      keepStart = i;
    }
  }

  const last = n - 1;
  outT.push(times[last]);
  outV.push(values[last * 4], values[last * 4 + 1], values[last * 4 + 2], values[last * 4 + 3]);

  return { times: outT, values: outV };
}

/**
 * Elimina keyframes intermedios redundantes de una pista Vector3 (posición de cadera).
 */
function pruneVectorTrack(
  times: number[],
  values: number[]
): { times: number[]; values: number[] } {
  const n = times.length;
  if (n <= 2) return { times, values };

  const outT: number[] = [times[0]];
  const outV: number[] = [values[0], values[1], values[2]];

  let keepStart = 0;
  for (let i = 1; i < n - 1; i++) {
    const t0 = times[keepStart];
    const t1 = times[i];
    const t2 = times[i + 1];
    const span = t2 - t0;
    const alpha = span > TIME_EPS ? (t1 - t0) / span : 0;

    const ex = values[keepStart * 3] + (values[(i + 1) * 3] - values[keepStart * 3]) * alpha;
    const ey =
      values[keepStart * 3 + 1] + (values[(i + 1) * 3 + 1] - values[keepStart * 3 + 1]) * alpha;
    const ez =
      values[keepStart * 3 + 2] + (values[(i + 1) * 3 + 2] - values[keepStart * 3 + 2]) * alpha;

    const err = Math.hypot(
      ex - values[i * 3],
      ey - values[i * 3 + 1],
      ez - values[i * 3 + 2]
    );
    if (err > POS_DIFF_EPS * 0.5) {
      outT.push(t1);
      outV.push(values[i * 3], values[i * 3 + 1], values[i * 3 + 2]);
      keepStart = i;
    }
  }

  const last = n - 1;
  outT.push(times[last]);
  outV.push(values[last * 3], values[last * 3 + 1], values[last * 3 + 2]);
  return { times: outT, values: outV };
}

function makeUniqueClipName(rawName: string, usedNames: Set<string>): string {
  const base = rawName.trim() || 'Movimiento';
  let candidate = base;
  let counter = 2;
  while (usedNames.has(normalizeClipKey(candidate))) {
    candidate = `${base} (${counter})`;
    counter++;
  }
  usedNames.add(normalizeClipKey(candidate));
  return candidate;
}

/**
 * Convierte los movimientos guardados por el usuario (MotionRecord[]) en clips reales
 * THREE.AnimationClip listos para GLTFExporter.
 *
 * Usa `bone.uuid` como selector de pista para que GLTFExporter resuelva cada nodo
 * correctamente incluso cuando los nombres de hueso contienen `:` (Mixamo), `/`,
 * espacios o duplicados. En el .glb resultante solo quedan índices numéricos de nodo
 * glTF estándar y el nombre exacto del clip.
 */
export function buildAnimationClipsFromMotions(
  motions: MotionRecord[],
  rig: ExportRigLike | null,
  hipsContext?: ExportHipsContext | null
): THREE.AnimationClip[] {
  if (!rig || rig.bones.length === 0 || motions.length === 0) {
    return [];
  }

  const restQuatTuples = new Map<string, [number, number, number, number]>();
  rig.restQuaternions.forEach((q, id) => {
    restQuatTuples.set(id, normalizeQuatTuple([q.x, q.y, q.z, q.w]));
  });

  const usedClipNames = new Set<string>();
  const clips: THREE.AnimationClip[] = [];

  for (const motion of motions) {
    if (!motion || !Array.isArray(motion.keyframes) || motion.keyframes.length === 0) {
      continue;
    }

    const remapped = remapMotionToSkeleton(motion, rig.boneInfo, restQuatTuples);
    if (remapped.matchedCount === 0 || remapped.usedBones.length === 0) {
      continue;
    }

    const { sampleTimes, baseDuration, isPingPong } = buildCompactSampleTimes(
      remapped.keyframes,
      motion.duration,
      motion.defaultEasing,
      motion.loopMode
    );
    if (sampleTimes.length === 0) {
      continue;
    }

    const safeSpeed = clamp(Number(motion.speed) || 1, 0.1, 4);
    const outTimes = sampleTimes.map((t) => Number((t / safeSpeed).toFixed(5)));
    const clipDuration =
      sampleTimes.length === 1
        ? Number((Math.max(baseDuration, 0) / safeSpeed).toFixed(5))
        : outTimes[outTimes.length - 1];

    const sortedKfs = [...remapped.keyframes].sort((a, b) => a.time - b.time);
    const hasLoopWrapGap =
      !isPingPong &&
      motion.loopMode === 'loop' &&
      sortedKfs.length >= 2 &&
      (sortedKfs[0].time > 0.005 || sortedKfs[sortedKfs.length - 1].time < baseDuration - 0.005);

    // Muestrear todos los fotogramas de forma pura evitando que t === baseDuration vuelva a 0 por módulo
    const sampledFrames = sampleTimes.map((t) => {
      if (isPingPong) {
        return sampleMotionKeyframes(
          remapped.keyframes,
          t,
          baseDuration,
          motion.defaultEasing,
          'pingpong'
        );
      }
      if (hasLoopWrapGap && t >= sortedKfs[sortedKfs.length - 1].time + TIME_EPS) {
        return sampleMotionKeyframes(
          remapped.keyframes,
          t >= baseDuration - TIME_EPS ? 0 : t,
          baseDuration,
          motion.defaultEasing,
          'loop'
        );
      }
      return sampleMotionKeyframes(
        remapped.keyframes,
        t,
        baseDuration,
        motion.defaultEasing,
        'once'
      );
    });

    const tracks: THREE.KeyframeTrack[] = [];

    for (const boneId of remapped.usedBones) {
      const bone = rig.idToBone.get(boneId);
      const restQ = restQuatTuples.get(boneId) ?? [0, 0, 0, 1];
      if (!bone) continue;

      const rawValues: number[] = [];
      let prevQ: [number, number, number, number] | null = null;
      let differsFromRest = false;
      let hasMotion = false;
      let firstQ: [number, number, number, number] | null = null;

      for (let i = 0; i < sampledFrames.length; i++) {
        const pose = sampledFrames[i].poses[boneId];
        let q = pose ? normalizeQuatTuple(pose.quaternion) : restQ;

        if (prevQ && prevQ[0] * q[0] + prevQ[1] * q[1] + prevQ[2] * q[2] + prevQ[3] * q[3] < 0) {
          q = [-q[0], -q[1], -q[2], -q[3]];
        }

        if (1 - quatDotAbs(q, restQ) > 1e-6 || (pose && (Math.abs(pose.x) > 0.05 || Math.abs(pose.y) > 0.05 || Math.abs(pose.z) > 0.05))) {
          differsFromRest = true;
        }
        if (firstQ && 1 - quatDotAbs(q, firstQ) > 1e-6) {
          hasMotion = true;
        }
        if (!firstQ) firstQ = q;
        prevQ = q;

        rawValues.push(q[0], q[1], q[2], q[3]);
      }

      // Omitir huesos inmóviles en reposo para mantener el archivo ligero
      if (!differsFromRest && !hasMotion) continue;

      const pruned = pruneQuaternionTrack(outTimes, rawValues);
      // Asegurar que ninguna pista multi-frame pierda continuidad de signo tras podar
      for (let i = 1; i < pruned.times.length; i++) {
        const p = (i - 1) * 4;
        const c = i * 4;
        const dot =
          pruned.values[p] * pruned.values[c] +
          pruned.values[p + 1] * pruned.values[c + 1] +
          pruned.values[p + 2] * pruned.values[c + 2] +
          pruned.values[p + 3] * pruned.values[c + 3];
        if (dot < 0) {
          pruned.values[c] = -pruned.values[c];
          pruned.values[c + 1] = -pruned.values[c + 1];
          pruned.values[c + 2] = -pruned.values[c + 2];
          pruned.values[c + 3] = -pruned.values[c + 3];
        }
      }

      if (pruned.times.length >= 1) {
        tracks.push(
          new THREE.QuaternionKeyframeTrack(
            `${bone.uuid}.quaternion`,
            pruned.times,
            pruned.values
          )
        );
      }
    }

    // Pista de desplazamiento de cadera (si el movimiento mueve la cadera, p. ej. sentarse/balancear)
    if (hipsContext) {
      let hasHipOffset = false;
      const hipValues: number[] = [];
      const v = new THREE.Vector3();
      const invScale = 1 / Math.max(hipsContext.parentRestWorldScale, 1e-4);

      for (let i = 0; i < sampledFrames.length; i++) {
        const ho = sampledFrames[i].hipOffset;
        if (
          Math.abs(ho.x) > QUAT_DIFF_EPS ||
          Math.abs(ho.y) > QUAT_DIFF_EPS ||
          Math.abs(ho.z) > QUAT_DIFF_EPS
        ) {
          hasHipOffset = true;
        }
        v.set(ho.x, ho.y, ho.z)
          .applyQuaternion(hipsContext.invParentRestWorldQuat)
          .multiplyScalar(invScale)
          .add(hipsContext.restPos);
        hipValues.push(v.x, v.y, v.z);
      }

      if (hasHipOffset) {
        const prunedHip = pruneVectorTrack(outTimes, hipValues);
        tracks.push(
          new THREE.VectorKeyframeTrack(
            `${hipsContext.bone.uuid}.position`,
            prunedHip.times,
            prunedHip.values
          )
        );
      }
    }

    if (tracks.length === 0) {
      continue;
    }

    const clipName = makeUniqueClipName(motion.name, usedClipNames);
    clips.push(new THREE.AnimationClip(clipName, clipDuration, tracks));
  }

  return clips;
}

/**
 * Combina las animaciones originales del GLB con los clips guardados por el usuario.
 * Si un clip guardado tiene el mismo nombre que una animación original (p. ej. al re-exportar),
 * el clip guardado reemplaza al anterior para evitar duplicados.
 */
export function mergeExportAnimationClips(
  originalClips: THREE.AnimationClip[],
  savedClips: THREE.AnimationClip[]
): THREE.AnimationClip[] {
  if (savedClips.length === 0) {
    return originalClips.slice();
  }
  const savedKeys = new Set(savedClips.map((c) => normalizeClipKey(c.name)));
  const keptOriginal = originalClips.filter((c) => !savedKeys.has(normalizeClipKey(c.name)));
  return [...keptOriginal, ...savedClips];
}
