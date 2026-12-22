import * as THREE from 'three';
import type {
  AutoAnimationState,
  AutoRigBoneCounts,
} from '../types/rig';
import { MAX_AUTO_LEAN_DEG } from '../types/rig';
import { classifyBoneRole } from './skeletonFit';

export interface ResolvedAutoBone {
  id: string;
  name: string;
  bone: THREE.Bone;
  /** Rotación local de reposo */
  restQuat: THREE.Quaternion;
  /** Posición local de reposo */
  restPos: THREE.Vector3;
  /** Orientación mundial del padre en pose de reposo (inversa para convertir ejes mundo → local) */
  invParentRestWorldQuat: THREE.Quaternion;
  /** Escala mundial del padre en pose de reposo (para traslaciones exactas en metros) */
  parentRestWorldScale: number;
}

export interface AutoRigMap {
  hips: ResolvedAutoBone | null;
  spines: ResolvedAutoBone[];
  chests: ResolvedAutoBone[];
  neck: ResolvedAutoBone | null;
  head: ResolvedAutoBone | null;
  leftArm: ResolvedAutoBone | null;
  rightArm: ResolvedAutoBone | null;
  leftForearm: ResolvedAutoBone | null;
  rightForearm: ResolvedAutoBone | null;
  leftThigh: ResolvedAutoBone | null;
  rightThigh: ResolvedAutoBone | null;
  leftShin: ResolvedAutoBone | null;
  rightShin: ResolvedAutoBone | null;
  leftFoot: ResolvedAutoBone | null;
  rightFoot: ResolvedAutoBone | null;
  /** Altura aproximada del modelo (en unidades de escena) para escalar traslaciones proporcionalmente */
  modelHeight: number;
  /** Longitud aproximada de pierna para que al sentarse baje de forma realista */
  legHeight: number;
  counts: AutoRigBoneCounts;
}

export interface AutoAnimRuntime {
  leanPhase: number;
  seatedPhase: number;
  walkPhase: number;
  hipPhase: number;
  /** Pesos suavizados 0..1 para transiciones graduales al activar/detener */
  leanWeight: number;
  seatedWeight: number;
  walkWeight: number;
  hipWeight: number;
}

export interface AutoAnimFrameOutput {
  /** Rotación en ejes mundo (radianes): x = inclinación adelante/atrás, y = giro, z = balanceo lateral */
  rotationsWorldEuler: Map<string, { x: number; y: number; z: number }>;
  /** Traslación mundial aplicada únicamente a la cadera */
  hipOffsetWorld: { x: number; y: number; z: number };
  /** Ángulo efectivo de inclinación frontal (en grados, siempre <= 45) */
  effectiveLeanDeg: number;
  /** Ángulo efectivo de inclinación sentado (en grados, siempre <= 45) */
  effectiveSeatedLeanDeg: number;
  /** True si alguna animación o su retorno suave sigue activo */
  isAnimating: boolean;
}

export const DEFAULT_AUTO_ANIMATION_STATE: AutoAnimationState = {
  leanForward: {
    active: false,
    degrees: 28,
    speed: 1.0,
  },
  seatedLean: {
    active: false,
    degrees: 30,
    speed: 1.0,
  },
  walk: {
    active: false,
    speed: 1.0,
    stride: 1.0,
  },
  hipSway: {
    active: false,
    amplitude: 1.0,
    speed: 1.0,
  },
};

export function createAutoAnimRuntime(): AutoAnimRuntime {
  return {
    leanPhase: 0,
    seatedPhase: 0,
    walkPhase: 0,
    hipPhase: 0,
    leanWeight: 0,
    seatedWeight: 0,
    walkWeight: 0,
    hipWeight: 0,
  };
}

/**
 * Limita estrictamente cualquier ángulo de inclinación entre 0° y 45° (nunca > 45°).
 */
export function clampLeanDegrees(rawDegrees: number): number {
  if (!Number.isFinite(rawDegrees)) return 0;
  return Math.max(0, Math.min(MAX_AUTO_LEAN_DEG, rawDegrees));
}

/**
 * Construye el mapa de huesos anatómicos del GLB cargado a partir de sus nombres,
 * guardando la orientación mundial de reposo de cada padre para que las rotaciones
 * y traslaciones funcionen correctamente aunque el rig tenga ejes locales rotados.
 */
export function resolveAutoRigBones(
  bones: THREE.Bone[],
  boneToId: Map<THREE.Bone, string>,
  restPositions: Map<string, THREE.Vector3>,
  restQuaternions: Map<string, THREE.Quaternion>,
  modelHeight = 2.0
): AutoRigMap {
  const spines: ResolvedAutoBone[] = [];
  const chests: ResolvedAutoBone[] = [];
  let hips: ResolvedAutoBone | null = null;
  let neck: ResolvedAutoBone | null = null;
  let head: ResolvedAutoBone | null = null;
  let leftArm: ResolvedAutoBone | null = null;
  let rightArm: ResolvedAutoBone | null = null;
  let leftForearm: ResolvedAutoBone | null = null;
  let rightForearm: ResolvedAutoBone | null = null;
  let leftThigh: ResolvedAutoBone | null = null;
  let rightThigh: ResolvedAutoBone | null = null;
  let leftShin: ResolvedAutoBone | null = null;
  let rightShin: ResolvedAutoBone | null = null;
  let leftFoot: ResolvedAutoBone | null = null;
  let rightFoot: ResolvedAutoBone | null = null;

  const tmpScale = new THREE.Vector3();
  const tmpParentQuat = new THREE.Quaternion();
  const boneWorldPos = new THREE.Vector3();

  // Estimar centro X para resolver lateralidad cuando un hueso no trae Izq/Der en su nombre
  let hipsCenterX = 0;
  const toResolved = (bone: THREE.Bone): ResolvedAutoBone => {
    const id = boneToId.get(bone) ?? bone.uuid;
    const restPos = restPositions.get(id)?.clone() ?? bone.position.clone();
    const restQuat = restQuaternions.get(id)?.clone() ?? bone.quaternion.clone();
    if (bone.parent) {
      bone.parent.updateWorldMatrix(true, false);
      bone.parent.getWorldQuaternion(tmpParentQuat);
      bone.parent.getWorldScale(tmpScale);
    } else {
      tmpParentQuat.identity();
      tmpScale.set(1, 1, 1);
    }
    const avgScale = (Math.abs(tmpScale.x) + Math.abs(tmpScale.y) + Math.abs(tmpScale.z)) / 3 || 1;
    return {
      id,
      name: bone.name || id,
      bone,
      restPos,
      restQuat,
      invParentRestWorldQuat: tmpParentQuat.clone().invert(),
      parentRestWorldScale: avgScale,
    };
  };

  for (const bone of bones) {
    const classified = classifyBoneRole(bone.name || '');
    if (classified.role === 'hips' && !hips) {
      bone.updateWorldMatrix(true, false);
      bone.getWorldPosition(boneWorldPos);
      hipsCenterX = boneWorldPos.x;
      hips = toResolved(bone);
    }
  }

  for (const bone of bones) {
    const classified = classifyBoneRole(bone.name || '');
    const id = boneToId.get(bone) ?? bone.uuid;
    if (hips && hips.id === id) continue;

    bone.updateWorldMatrix(true, false);
    bone.getWorldPosition(boneWorldPos);
    const resolvedSide: 'left' | 'right' =
      classified.side === 'left'
        ? 'left'
        : classified.side === 'right'
        ? 'right'
        : boneWorldPos.x >= hipsCenterX
        ? 'left'
        : 'right';

    switch (classified.role) {
      case 'spine':
        spines.push(toResolved(bone));
        break;
      case 'chest':
        chests.push(toResolved(bone));
        break;
      case 'neck':
        if (!neck) neck = toResolved(bone);
        break;
      case 'head':
        if (!head) head = toResolved(bone);
        break;
      case 'upperArm':
        if (resolvedSide === 'left' && !leftArm) leftArm = toResolved(bone);
        else if (resolvedSide === 'right' && !rightArm) rightArm = toResolved(bone);
        break;
      case 'forearm':
        if (resolvedSide === 'left' && !leftForearm) leftForearm = toResolved(bone);
        else if (resolvedSide === 'right' && !rightForearm) rightForearm = toResolved(bone);
        break;
      case 'thigh':
        if (resolvedSide === 'left' && !leftThigh) leftThigh = toResolved(bone);
        else if (resolvedSide === 'right' && !rightThigh) rightThigh = toResolved(bone);
        break;
      case 'shin':
        if (resolvedSide === 'left' && !leftShin) leftShin = toResolved(bone);
        else if (resolvedSide === 'right' && !rightShin) rightShin = toResolved(bone);
        break;
      case 'foot':
        if (resolvedSide === 'left' && !leftFoot) leftFoot = toResolved(bone);
        else if (resolvedSide === 'right' && !rightFoot) rightFoot = toResolved(bone);
        break;
      default:
        break;
    }
  }

  // Fallback si un GLB solo tiene "hips" y "chest" (o "spine" sin "chest")
  const safeHeight = Math.max(modelHeight, 0.5);
  let legHeight = safeHeight * 0.48;
  const sampleThigh = leftThigh ?? rightThigh;
  if (sampleThigh) {
    const wp = new THREE.Vector3();
    sampleThigh.bone.getWorldPosition(wp);
    if (wp.y > safeHeight * 0.15 && wp.y < safeHeight * 0.75) {
      legHeight = wp.y;
    }
  }

  const counts: AutoRigBoneCounts = {
    hips: Boolean(hips),
    spine: spines.length,
    chest: chests.length,
    neck: Boolean(neck),
    head: Boolean(head),
    arms: (leftArm ? 1 : 0) + (rightArm ? 1 : 0),
    forearms: (leftForearm ? 1 : 0) + (rightForearm ? 1 : 0),
    thighs: (leftThigh ? 1 : 0) + (rightThigh ? 1 : 0),
    shins: (leftShin ? 1 : 0) + (rightShin ? 1 : 0),
    feet: (leftFoot ? 1 : 0) + (rightFoot ? 1 : 0),
  };

  return {
    hips,
    spines,
    chests,
    neck,
    head,
    leftArm,
    rightArm,
    leftForearm,
    rightForearm,
    leftThigh,
    rightThigh,
    leftShin,
    rightShin,
    leftFoot,
    rightFoot,
    modelHeight: safeHeight,
    legHeight,
    counts,
  };
}

function addBoneEuler(
  map: Map<string, { x: number; y: number; z: number }>,
  b: ResolvedAutoBone | null | undefined,
  dx = 0,
  dy = 0,
  dz = 0
) {
  if (!b) return;
  const prev = map.get(b.id);
  if (prev) {
    prev.x += dx;
    prev.y += dy;
    prev.z += dz;
  } else {
    map.set(b.id, { x: dx, y: dy, z: dz });
  }
}

function distributeTorsoLean(
  map: Map<string, { x: number; y: number; z: number }>,
  rig: AutoRigMap,
  totalRad: number
) {
  const hasSpines = rig.spines.length > 0;
  const hasChests = rig.chests.length > 0;

  if (hasSpines && hasChests) {
    const spineTotal = totalRad * 0.56;
    const chestTotal = totalRad * 0.44;
    for (const s of rig.spines) addBoneEuler(map, s, spineTotal / rig.spines.length, 0, 0);
    for (const c of rig.chests) addBoneEuler(map, c, chestTotal / rig.chests.length, 0, 0);
  } else if (hasSpines) {
    for (const s of rig.spines) addBoneEuler(map, s, totalRad / rig.spines.length, 0, 0);
  } else if (hasChests) {
    for (const c of rig.chests) addBoneEuler(map, c, totalRad / rig.chests.length, 0, 0);
  } else if (rig.hips) {
    addBoneEuler(map, rig.hips, totalRad, 0, 0);
  }

  // Compensar ligeramente cuello y cabeza para mantener mirada natural hacia el frente
  addBoneEuler(map, rig.neck, -totalRad * 0.28, 0, 0);
  addBoneEuler(map, rig.head, -totalRad * 0.22, 0, 0);
}

/**
 * Avanza un paso temporal (dt en segundos) de las 4 animaciones automáticas combinables
 * y devuelve las rotaciones y la traslación de cadera suavizadas para este cuadro.
 *
 * Garantías matemáticas:
 * - Inclinarse hacia enfrente y sentada: estrictamente entre 0° y 45°.
 * - Mover caderas: estrictamente izquierda/derecha (offset Z === 0 siempre).
 * - Combinación limpia: Mover caderas se combina suavemente con cualquiera de las inclinaciones.
 */
export function stepAutoAnimation(
  rig: AutoRigMap,
  state: AutoAnimationState,
  runtime: AutoAnimRuntime,
  dtRaw: number
): AutoAnimFrameOutput {
  const dt = Math.min(Math.max(dtRaw, 0), 0.05);
  const blendSmooth = 1 - Math.exp(-7.5 * dt);
  const fastReturn = 1 - Math.exp(-6.0 * dt);

  // Actualizar envolventes suaves (0..1)
  runtime.leanWeight += ((state.leanForward.active ? 1 : 0) - runtime.leanWeight) * (state.leanForward.active ? blendSmooth : fastReturn);
  runtime.seatedWeight += ((state.seatedLean.active ? 1 : 0) - runtime.seatedWeight) * (state.seatedLean.active ? blendSmooth : fastReturn);
  runtime.walkWeight += ((state.walk.active ? 1 : 0) - runtime.walkWeight) * (state.walk.active ? blendSmooth : fastReturn);
  runtime.hipWeight += ((state.hipSway.active ? 1 : 0) - runtime.hipWeight) * (state.hipSway.active ? blendSmooth : fastReturn);

  // Evitar colas numéricas infinitas cuando vuelven a cero
  if (!state.leanForward.active && runtime.leanWeight < 0.002) {
    runtime.leanWeight = 0;
    runtime.leanPhase = 0;
  }
  if (!state.seatedLean.active && runtime.seatedWeight < 0.002) {
    runtime.seatedWeight = 0;
    runtime.seatedPhase = 0;
  }
  if (!state.walk.active && runtime.walkWeight < 0.002) {
    runtime.walkWeight = 0;
    runtime.walkPhase = 0;
  }
  if (!state.hipSway.active && runtime.hipWeight < 0.002) {
    runtime.hipWeight = 0;
    runtime.hipPhase = 0;
  }

  const rotationsWorldEuler = new Map<string, { x: number; y: number; z: number }>();
  let hipX = 0;
  let hipY = 0;
  const hipZ = 0; // Garantizado: nunca adelantar ni atrasar la cadera

  let effectiveLeanDeg = 0;
  let effectiveSeatedLeanDeg = 0;

  // 1) Inclinarse hacia enfrente (va y regresa suavemente desde 0 hasta máx 45°)
  if (runtime.leanWeight > 0) {
    const speed = Math.max(0.15, Math.min(3.0, state.leanForward.speed));
    if (state.leanForward.active) {
      runtime.leanPhase += dt * speed * 1.65;
    }
    const maxDeg = clampLeanDegrees(state.leanForward.degrees);
    // Onda suave 0 -> 1 -> 0 (sin tirones en los extremos)
    const wave = (1 - Math.cos(runtime.leanPhase)) * 0.5;
    effectiveLeanDeg = Math.min(MAX_AUTO_LEAN_DEG, wave * maxDeg * runtime.leanWeight);
    const leanRad = THREE.MathUtils.degToRad(effectiveLeanDeg);

    distributeTorsoLean(rotationsWorldEuler, rig, leanRad);

    // Los brazos caen suavemente al frente acompañando la gravedad
    addBoneEuler(rotationsWorldEuler, rig.leftArm, -leanRad * 0.42, 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.rightArm, -leanRad * 0.42, 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.leftForearm, -leanRad * 0.14, 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.rightForearm, -leanRad * 0.14, 0, 0);

    // Ligero equilibrio vertical al agacharse (sin mover Z)
    hipY -= Math.sin(leanRad) * rig.legHeight * 0.04;
  }

  // 2) Inclinarse adelante sentada (baja cadera, dobla muslos y piernas, inclina hasta máx 45°)
  if (runtime.seatedWeight > 0) {
    const w = runtime.seatedWeight;
    const speed = Math.max(0.15, Math.min(3.0, state.seatedLean.speed));
    if (state.seatedLean.active) {
      runtime.seatedPhase += dt * speed * 1.45;
    }

    const maxSeatedDeg = clampLeanDegrees(state.seatedLean.degrees);
    // Mantiene la postura sentada y realiza una inclinación suave 0.25..1.0 del máximo configurado
    const leanWave = 0.25 + 0.75 * ((1 - Math.cos(runtime.seatedPhase)) * 0.5);
    effectiveSeatedLeanDeg = Math.min(MAX_AUTO_LEAN_DEG, leanWave * maxSeatedDeg * w);
    const seatedLeanRad = THREE.MathUtils.degToRad(effectiveSeatedLeanDeg);

    // Descenso de cadera realista y proporcional a la longitud de la pierna (mantiene pies sobre el piso)
    hipY -= rig.legHeight * 0.29 * w;

    // Flexión de muslos hacia adelante (-X), rodillas hacia atrás (+X), pies nivelados (-X = -6°)
    const thighBend = THREE.MathUtils.degToRad(66 * w);
    const shinBend = THREE.MathUtils.degToRad(72 * w);
    const footLevel = THREE.MathUtils.degToRad(6 * w);

    addBoneEuler(rotationsWorldEuler, rig.leftThigh, -thighBend, 0, THREE.MathUtils.degToRad(-2.5 * w));
    addBoneEuler(rotationsWorldEuler, rig.rightThigh, -thighBend, 0, THREE.MathUtils.degToRad(2.5 * w));
    addBoneEuler(rotationsWorldEuler, rig.leftShin, shinBend, 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.rightShin, shinBend, 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.leftFoot, -footLevel, 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.rightFoot, -footLevel, 0, 0);

    // Evitar superar 45° combinados de inclinación del torso si ambas inclinaciones coinciden
    const remainingAllowed = Math.max(0, MAX_AUTO_LEAN_DEG - effectiveLeanDeg);
    const safeSeatedDeg = Math.min(effectiveSeatedLeanDeg, remainingAllowed);
    const safeSeatedRad = THREE.MathUtils.degToRad(safeSeatedDeg);
    distributeTorsoLean(rotationsWorldEuler, rig, safeSeatedRad);

    // Brazos descansando cómodamente hacia adelante/regazo al sentarse
    addBoneEuler(rotationsWorldEuler, rig.leftArm, THREE.MathUtils.degToRad(-26 * w) - safeSeatedRad * 0.25, 0, THREE.MathUtils.degToRad(-4 * w));
    addBoneEuler(rotationsWorldEuler, rig.rightArm, THREE.MathUtils.degToRad(-26 * w) - safeSeatedRad * 0.25, 0, THREE.MathUtils.degToRad(4 * w));
    addBoneEuler(rotationsWorldEuler, rig.leftForearm, THREE.MathUtils.degToRad(-38 * w), 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.rightForearm, THREE.MathUtils.degToRad(-38 * w), 0, 0);
  }

  // 3) Caminar en el lugar (alternando muslos, piernas, pies y brazos en fase opuesta)
  if (runtime.walkWeight > 0) {
    const w = runtime.walkWeight;
    const speed = Math.max(0.2, Math.min(3.0, state.walk.speed));
    const stride = Math.max(0.15, Math.min(1.8, state.walk.stride));

    if (state.walk.active) {
      runtime.walkPhase += dt * speed * 4.5;
    }

    const s = Math.sin(runtime.walkPhase);
    const c = Math.cos(runtime.walkPhase);

    // Muslos opuestos: negativo = pierna adelante (+Z), positivo = pierna atrás (-Z)
    const thighAmp = THREE.MathUtils.degToRad(32 * stride) * w;
    addBoneEuler(rotationsWorldEuler, rig.leftThigh, -s * thighAmp, 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.rightThigh, s * thighAmp, 0, 0);

    // Rodillas: solo doblan hacia atrás (+X >= 0), pico al levantar la pierna
    const leftKnee = (0.14 + Math.max(0, -c) * 0.62) * stride * w;
    const rightKnee = (0.14 + Math.max(0, c) * 0.62) * stride * w;
    addBoneEuler(rotationsWorldEuler, rig.leftShin, THREE.MathUtils.degToRad(leftKnee * 58), 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.rightShin, THREE.MathUtils.degToRad(rightKnee * 58), 0, 0);

    // Pies con balanceo natural talón-punta
    const footAmp = THREE.MathUtils.degToRad(16 * stride) * w;
    addBoneEuler(rotationsWorldEuler, rig.leftFoot, s * footAmp * 0.65 - leftKnee * 0.16, 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.rightFoot, -s * footAmp * 0.65 - rightKnee * 0.16, 0, 0);

    // Brazos opuestos a las piernas
    const armAmp = THREE.MathUtils.degToRad(26 * stride) * w;
    addBoneEuler(rotationsWorldEuler, rig.leftArm, s * armAmp, 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.rightArm, -s * armAmp, 0, 0);

    const elbowL = (12 + Math.max(0, -s) * 22) * stride * w;
    const elbowR = (12 + Math.max(0, s) * 22) * stride * w;
    addBoneEuler(rotationsWorldEuler, rig.leftForearm, THREE.MathUtils.degToRad(-elbowL), 0, 0);
    addBoneEuler(rotationsWorldEuler, rig.rightForearm, THREE.MathUtils.degToRad(-elbowR), 0, 0);

    // Rebote vertical sutil (2x por ciclo) y leve contragiro natural del torso
    hipY += Math.abs(Math.sin(runtime.walkPhase)) * rig.legHeight * 0.035 * stride * w;
    addBoneEuler(rotationsWorldEuler, rig.hips, 0, s * THREE.MathUtils.degToRad(5.5 * stride) * w, 0);
    for (const sp of rig.spines) {
      addBoneEuler(rotationsWorldEuler, sp, 0, -s * (THREE.MathUtils.degToRad(5.0 * stride) * w) / Math.max(rig.spines.length, 1), 0);
    }
    for (const ch of rig.chests) {
      addBoneEuler(rotationsWorldEuler, ch, 0, -s * (THREE.MathUtils.degToRad(4.0 * stride) * w) / Math.max(rig.chests.length, 1), 0);
    }
  }

  // 4) Mover caderas (IZQUIERDA y DERECHA pronunciado tipo modelaje, NUNCA adelante/atrás)
  if (runtime.hipWeight > 0) {
    const w = runtime.hipWeight;
    const speed = Math.max(0.2, Math.min(3.0, state.hipSway.speed));
    const amp = Math.max(0.15, Math.min(1.8, state.hipSway.amplitude));

    if (state.hipSway.active) {
      runtime.hipPhase += dt * speed * 3.1;
    }

    const sway = Math.sin(runtime.hipPhase);
    // Traslación estrictamente lateral ±X (Z se mantiene SIEMPRE en 0)
    hipX += sway * rig.legHeight * 0.145 * amp * w;

    // Balanceo de cadera en eje Z (inclinación lateral de pasarela, nunca X adelante/atrás)
    const hipRoll = -sway * THREE.MathUtils.degToRad(13.5 * amp) * w;
    addBoneEuler(rotationsWorldEuler, rig.hips, 0, 0, hipRoll);

    // Contra-inclinación lateral en columna, pecho y cuello para postura elegante y natural
    const spineCounter = -hipRoll * 0.65;
    if (rig.spines.length > 0) {
      for (const s of rig.spines) {
        addBoneEuler(rotationsWorldEuler, s, 0, 0, spineCounter / rig.spines.length);
      }
    }
    const chestCounter = -hipRoll * 0.48;
    if (rig.chests.length > 0) {
      for (const c of rig.chests) {
        addBoneEuler(rotationsWorldEuler, c, 0, 0, chestCounter / rig.chests.length);
      }
    }
    addBoneEuler(rotationsWorldEuler, rig.neck, 0, 0, hipRoll * 0.25);

    // Leve ajuste lateral de muslos para que las piernas mantengan la base estable sobre el piso
    const legCounterZ = sway * THREE.MathUtils.degToRad(9.5 * amp) * w;
    addBoneEuler(rotationsWorldEuler, rig.leftThigh, 0, 0, legCounterZ);
    addBoneEuler(rotationsWorldEuler, rig.rightThigh, 0, 0, legCounterZ);
  }

  const isAnimating =
    runtime.leanWeight > 0 ||
    runtime.seatedWeight > 0 ||
    runtime.walkWeight > 0 ||
    runtime.hipWeight > 0;

  return {
    rotationsWorldEuler,
    hipOffsetWorld: { x: hipX, y: hipY, z: hipZ },
    effectiveLeanDeg,
    effectiveSeatedLeanDeg,
    isAnimating,
  };
}

// Helpers reutilizables para evitar basura en memoria en el bucle de render
const _eulerW = new THREE.Euler(0, 0, 0, 'YXZ');
const _qWorldDelta = new THREE.Quaternion();
const _qParentWorld = new THREE.Quaternion();
const _qLocalDelta = new THREE.Quaternion();
const _vWorldOffset = new THREE.Vector3();

/**
 * Aplica la salida de `stepAutoAnimation` sobre los huesos reales del modelo
 * respetando sus poses de reposo y convirtiendo cada eje mundial a local.
 */
export function applyAutoAnimFrame(rig: AutoRigMap, frame: AutoAnimFrameOutput): void {
  const allBones: Array<ResolvedAutoBone | null> = [
    rig.hips,
    ...rig.spines,
    ...rig.chests,
    rig.neck,
    rig.head,
    rig.leftArm,
    rig.rightArm,
    rig.leftForearm,
    rig.rightForearm,
    rig.leftThigh,
    rig.rightThigh,
    rig.leftShin,
    rig.rightShin,
    rig.leftFoot,
    rig.rightFoot,
  ];

  // Restablecer cada hueso controlado a su pose base antes de aplicar la suma suavizada
  for (const entry of allBones) {
    if (!entry) continue;
    entry.bone.quaternion.copy(entry.restQuat);
    if (entry === rig.hips) {
      entry.bone.position.copy(entry.restPos);
    }
  }

  // Aplicar rotaciones en espacio mundo convertidas al espacio local de cada padre
  frame.rotationsWorldEuler.forEach((degOrRad, boneId) => {
    const entry = allBones.find((b) => b?.id === boneId);
    if (!entry) return;
    if (Math.abs(degOrRad.x) < 1e-5 && Math.abs(degOrRad.y) < 1e-5 && Math.abs(degOrRad.z) < 1e-5) {
      return;
    }
    _eulerW.set(degOrRad.x, degOrRad.y, degOrRad.z, 'YXZ');
    _qWorldDelta.setFromEuler(_eulerW);
    _qParentWorld.copy(entry.invParentRestWorldQuat).invert();
    _qLocalDelta
      .copy(entry.invParentRestWorldQuat)
      .multiply(_qWorldDelta)
      .multiply(_qParentWorld);
    entry.bone.quaternion.copy(_qLocalDelta).multiply(entry.restQuat);
  });

  // Aplicar traslación mundial en la cadera (X lateral, Y descenso/rebote, Z = 0)
  if (rig.hips) {
    const { x, y, z } = frame.hipOffsetWorld;
    if (Math.abs(x) > 1e-5 || Math.abs(y) > 1e-5 || Math.abs(z) > 1e-5) {
      _vWorldOffset.set(x, y, z);
      _vWorldOffset.applyQuaternion(rig.hips.invParentRestWorldQuat);
      _vWorldOffset.divideScalar(Math.max(rig.hips.parentRestWorldScale, 1e-4));
      rig.hips.bone.position.copy(rig.hips.restPos).add(_vWorldOffset);
    }
  }
}
