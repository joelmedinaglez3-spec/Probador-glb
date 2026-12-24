import * as THREE from 'three';
import type { BoneInfo, BonePoseRecord, BoneRole } from '../types/rig';
import type {
  BoneMetaEntry,
  EasingType,
  HipOffset3D,
  MotionKeyframe,
  MotionRecord,
  PresetDefinition,
} from '../types/motion';
import { classifyBoneRole } from './skeletonFit';
import {
  DEFAULT_AUTO_ANIMATION_STATE,
  clampLeanDegrees,
  createAutoAnimRuntime,
  resolveAutoRigBones,
  stepAutoAnimation,
  type AutoRigMap,
  type ResolvedAutoBone,
} from './autoAnimation';
import { normalizeQuatTuple } from './motionMath';

export interface RigPresetContext {
  bones: THREE.Bone[];
  boneInfo: BoneInfo[];
  boneToId: Map<THREE.Bone, string>;
  restPositions: Map<string, THREE.Vector3>;
  restQuaternions: Map<string, THREE.Quaternion>;
  modelHeight: number;
}

interface ExtendedPresetRig {
  auto: AutoRigMap;
  leftShoulder: ResolvedAutoBone | null;
  rightShoulder: ResolvedAutoBone | null;
  leftHand: ResolvedAutoBone | null;
  rightHand: ResolvedAutoBone | null;
  jaw: ResolvedAutoBone | null;
  byId: Map<string, ResolvedAutoBone>;
  boneMetaById: Map<string, BoneMetaEntry>;
}

const ROLE_LABELS_ES: Record<BoneRole, string> = {
  root: 'Raíz',
  hips: 'Cadera',
  spine: 'Columna',
  chest: 'Pecho',
  neck: 'Cuello',
  head: 'Cabeza',
  jaw: 'Mandíbula',
  lip: 'Labio',
  tongue: 'Lengua',
  eye: 'Ojo',
  nose: 'Nariz',
  shoulder: 'Hombro',
  upperArm: 'Brazo',
  forearm: 'Antebrazo',
  hand: 'Mano',
  finger: 'Dedo',
  thigh: 'Muslo',
  shin: 'Pierna',
  foot: 'Pie',
  toe: 'Punta del pie',
  other: 'Otro',
};

export const PRESET_DEFINITIONS: PresetDefinition[] = [
  {
    presetKey: 'idle_breathe',
    name: 'Reposo natural y respiración',
    description: 'Postura relajada con respiración suave en torso, pecho y leve vaivén de brazos.',
    category: 'Básicos',
    defaultDuration: 3.6,
    speed: 1,
    loopMode: 'loop',
    transitionIn: 0.35,
    transitionOut: 0.35,
    defaultEasing: 'easeInOut',
    requiredRoles: ['spine', 'chest', 'head'],
    usedRoleLabels: ['Columna', 'Pecho', 'Cuello', 'Cabeza', 'Hombros', 'Brazos'],
  },
  {
    presetKey: 'wave_hand',
    name: 'Saludar con la mano',
    description: 'Levanta el brazo derecho y realiza un saludo amistoso de lado a lado.',
    category: 'Gestos',
    defaultDuration: 3.0,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.25,
    transitionOut: 0.3,
    defaultEasing: 'easeInOut',
    requiredRoles: ['upperArm', 'forearm', 'hand'],
    usedRoleLabels: ['Brazo', 'Antebrazo', 'Mano', 'Pecho', 'Cabeza'],
  },
  {
    presetKey: 'point_directions',
    name: 'Señalar izquierda, derecha y enfrente',
    description: 'Señala sucesivamente hacia la izquierda, derecha y al frente acompañando con la mirada.',
    category: 'Gestos',
    defaultDuration: 4.8,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.25,
    transitionOut: 0.3,
    defaultEasing: 'easeInOut',
    requiredRoles: ['upperArm', 'forearm', 'head'],
    usedRoleLabels: ['Brazos', 'Antebrazos', 'Manos', 'Pecho', 'Cabeza'],
  },
  {
    presetKey: 'hands_on_waist',
    name: 'Colocar las manos en la cintura',
    description: 'Lleva ambos brazos y antebrazos hacia los costados apoyando las manos en la cintura.',
    category: 'Posturas',
    defaultDuration: 3.2,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.3,
    transitionOut: 0.3,
    defaultEasing: 'easeInOut',
    requiredRoles: ['upperArm', 'forearm'],
    usedRoleLabels: ['Hombros', 'Brazos', 'Antebrazos', 'Manos', 'Pecho'],
  },
  {
    presetKey: 'cross_arms',
    name: 'Cruzar los brazos',
    description: 'Cruza los brazos frente al pecho con postura segura y respiración sutil.',
    category: 'Posturas',
    defaultDuration: 3.4,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.3,
    transitionOut: 0.3,
    defaultEasing: 'easeInOut',
    requiredRoles: ['upperArm', 'forearm'],
    usedRoleLabels: ['Brazos', 'Antebrazos', 'Manos', 'Pecho', 'Cabeza'],
  },
  {
    presetKey: 'look_around',
    name: 'Mirar a izquierda y derecha',
    description: 'Gira cuello, cabeza y ligeramente el pecho para observar ambos lados.',
    category: 'Cabeza',
    defaultDuration: 3.8,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.25,
    transitionOut: 0.25,
    defaultEasing: 'easeInOut',
    requiredRoles: ['neck', 'head'],
    usedRoleLabels: ['Cuello', 'Cabeza', 'Pecho'],
  },
  {
    presetKey: 'nod_and_shake',
    name: 'Asentir y negar con la cabeza',
    description: 'Realiza un gesto claro de afirmación seguido de un movimiento de negación.',
    category: 'Cabeza',
    defaultDuration: 3.6,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.2,
    transitionOut: 0.25,
    defaultEasing: 'easeInOut',
    requiredRoles: ['head'],
    usedRoleLabels: ['Cuello', 'Cabeza'],
  },
  {
    presetKey: 'sit_stand',
    name: 'Sentarse y levantarse',
    description: 'Desciende la cadera manteniendo los pies apoyados, permanece sentado y se levanta.',
    category: 'Posturas',
    defaultDuration: 4.2,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.3,
    transitionOut: 0.35,
    defaultEasing: 'easeInOut',
    requiredRoles: ['hips', 'thigh', 'shin'],
    usedRoleLabels: ['Cadera', 'Muslos', 'Piernas', 'Pies', 'Brazos', 'Antebrazos'],
  },
  {
    presetKey: 'sit_cross_legs',
    name: 'Sentarse y cruzar las piernas',
    description: 'Adopta postura sentada, cruza la pierna derecha sobre la izquierda y regresa.',
    category: 'Posturas',
    defaultDuration: 4.8,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.35,
    transitionOut: 0.35,
    defaultEasing: 'easeInOut',
    requiredRoles: ['hips', 'thigh', 'shin'],
    usedRoleLabels: ['Cadera', 'Muslos', 'Piernas', 'Pies', 'Brazos', 'Columna'],
  },
  {
    presetKey: 'walk_cycle',
    name: 'Caminar',
    description: 'Ciclo de caminata en el lugar reutilizando la animación automática de pasos y brazos.',
    category: 'Locomoción',
    defaultDuration: 1.6,
    speed: 1,
    loopMode: 'loop',
    transitionIn: 0.25,
    transitionOut: 0.25,
    defaultEasing: 'linear',
    requiredRoles: ['thigh', 'shin'],
    usedRoleLabels: ['Cadera', 'Muslos', 'Piernas', 'Pies', 'Brazos', 'Antebrazos'],
  },
  {
    presetKey: 'stretch',
    name: 'Estirarse',
    description: 'Eleva ambos brazos sobre la cabeza abriendo el pecho y regresa relajando los hombros.',
    category: 'Básicos',
    defaultDuration: 4.0,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.3,
    transitionOut: 0.35,
    defaultEasing: 'easeInOut',
    requiredRoles: ['spine', 'chest', 'upperArm'],
    usedRoleLabels: ['Columna', 'Pecho', 'Hombros', 'Brazos', 'Antebrazos', 'Cabeza'],
  },
  {
    presetKey: 'lean_bow',
    name: 'Inclinarse y enderezarse',
    description: 'Inclina suavemente el torso al frente hasta 36° (límite 45°) y regresa erguido.',
    category: 'Básicos',
    defaultDuration: 3.4,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.25,
    transitionOut: 0.3,
    defaultEasing: 'easeInOut',
    requiredRoles: ['spine', 'chest'],
    usedRoleLabels: ['Columna', 'Pecho', 'Cuello', 'Cabeza', 'Brazos'],
  },
  {
    presetKey: 'hip_sway',
    name: 'Balancear las caderas',
    description: 'Desplazamiento lateral izquierda/derecha de cadera (sin mover adelante/atrás) tipo pasarela.',
    category: 'Locomoción',
    defaultDuration: 2.4,
    speed: 1,
    loopMode: 'loop',
    transitionIn: 0.25,
    transitionOut: 0.25,
    defaultEasing: 'linear',
    requiredRoles: ['hips'],
    usedRoleLabels: ['Cadera', 'Columna', 'Pecho', 'Cuello', 'Muslos'],
  },
  {
    presetKey: 'simple_dance',
    name: 'Baile sencillo',
    description: 'Secuencia rítmica combinando balanceo lateral de caderas, brazos alternados y rebote suave.',
    category: 'Locomoción',
    defaultDuration: 4.0,
    speed: 1,
    loopMode: 'loop',
    transitionIn: 0.25,
    transitionOut: 0.25,
    defaultEasing: 'easeInOut',
    requiredRoles: ['hips', 'upperArm', 'forearm'],
    usedRoleLabels: ['Cadera', 'Columna', 'Pecho', 'Brazos', 'Antebrazos', 'Muslos', 'Piernas'],
  },
  {
    presetKey: 'blow_kiss',
    name: 'Mandar un beso',
    description: 'Acerca la mano derecha a la boca, inclina la cabeza y proyecta el brazo hacia el frente.',
    category: 'Expresiones',
    defaultDuration: 3.4,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0.25,
    transitionOut: 0.3,
    defaultEasing: 'easeInOut',
    requiredRoles: ['upperArm', 'forearm', 'hand', 'head'],
    usedRoleLabels: ['Brazo', 'Antebrazo', 'Mano', 'Cabeza', 'Pecho', 'Mandíbula'],
  },
];

const _eulerW = new THREE.Euler(0, 0, 0, 'YXZ');
const _qWorldDelta = new THREE.Quaternion();
const _qParentWorld = new THREE.Quaternion();
const _qLocalDelta = new THREE.Quaternion();
const _qFinal = new THREE.Quaternion();
const _qRelative = new THREE.Quaternion();
const _eulerRel = new THREE.Euler(0, 0, 0, 'YXZ');

function deg(n: number): number {
  return THREE.MathUtils.degToRad(n);
}

function makeResolved(bone: THREE.Bone, ctx: RigPresetContext): ResolvedAutoBone {
  const id = ctx.boneToId.get(bone) ?? bone.uuid;
  const restPos = ctx.restPositions.get(id)?.clone() ?? bone.position.clone();
  const restQuat = ctx.restQuaternions.get(id)?.clone() ?? bone.quaternion.clone();
  const tmpParentQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3(1, 1, 1);
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    bone.parent.getWorldQuaternion(tmpParentQuat);
    bone.parent.getWorldScale(tmpScale);
  }
  return {
    id,
    name: bone.name || id,
    bone,
    restQuat,
    restPos,
    invParentRestWorldQuat: tmpParentQuat.clone().invert(),
    parentRestWorldScale: Math.max(Math.abs(tmpScale.x), 1e-4),
  };
}

function buildExtendedRig(ctx: RigPresetContext): ExtendedPresetRig {
  const auto = resolveAutoRigBones(
    ctx.bones,
    ctx.boneToId,
    ctx.restPositions,
    ctx.restQuaternions,
    ctx.modelHeight
  );
  const byId = new Map<string, ResolvedAutoBone>();
  const boneMetaById = new Map<string, BoneMetaEntry>();

  let leftShoulder: ResolvedAutoBone | null = null;
  let rightShoulder: ResolvedAutoBone | null = null;
  let leftHand: ResolvedAutoBone | null = null;
  let rightHand: ResolvedAutoBone | null = null;
  let jaw: ResolvedAutoBone | null = null;

  for (const bone of ctx.bones) {
    const id = ctx.boneToId.get(bone) ?? bone.uuid;
    const res = makeResolved(bone, ctx);
    byId.set(id, res);
    const cls = classifyBoneRole(bone.name);
    boneMetaById.set(id, {
      name: bone.name || id,
      role: cls.role,
      side: cls.side,
    });

    if (cls.role === 'shoulder') {
      if (cls.side === 'left' && !leftShoulder) leftShoulder = res;
      else if (cls.side === 'right' && !rightShoulder) rightShoulder = res;
    } else if (cls.role === 'hand') {
      if (cls.side === 'left' && !leftHand) leftHand = res;
      else if (cls.side === 'right' && !rightHand) rightHand = res;
    } else if (cls.role === 'jaw' && !jaw) {
      jaw = res;
    }
  }

  return { auto, leftShoulder, rightShoulder, leftHand, rightHand, jaw, byId, boneMetaById };
}

function worldEulerToBonePose(
  entry: ResolvedAutoBone,
  ex: number,
  ey: number,
  ez: number
): BonePoseRecord {
  _eulerW.set(ex, ey, ez, 'YXZ');
  _qWorldDelta.setFromEuler(_eulerW);
  _qParentWorld.copy(entry.invParentRestWorldQuat).invert();
  _qLocalDelta.copy(entry.invParentRestWorldQuat).multiply(_qWorldDelta).multiply(_qParentWorld);
  _qFinal.copy(_qLocalDelta).multiply(entry.restQuat).normalize();
  _qRelative.copy(entry.restQuat).invert().multiply(_qFinal).normalize();
  _eulerRel.setFromQuaternion(_qRelative, 'YXZ');

  return {
    x: Number(THREE.MathUtils.radToDeg(_eulerRel.x).toFixed(2)),
    y: Number(THREE.MathUtils.radToDeg(_eulerRel.y).toFixed(2)),
    z: Number(THREE.MathUtils.radToDeg(_eulerRel.z).toFixed(2)),
    quaternion: normalizeQuatTuple([_qFinal.x, _qFinal.y, _qFinal.z, _qFinal.w]),
  };
}

function makePoseMap(
  rig: ExtendedPresetRig,
  worldMap: Map<string, { x: number; y: number; z: number }>,
  allTrackIds: string[]
): Record<string, BonePoseRecord> {
  const poses: Record<string, BonePoseRecord> = {};
  for (const id of allTrackIds) {
    const entry = rig.byId.get(id);
    if (!entry) continue;
    const e = worldMap.get(id);
    if (e) {
      poses[id] = worldEulerToBonePose(entry, e.x, e.y, e.z);
    } else {
      poses[id] = worldEulerToBonePose(entry, 0, 0, 0);
    }
  }
  return poses;
}

function addDeg(
  map: Map<string, { x: number; y: number; z: number }>,
  entry: ResolvedAutoBone | null | undefined,
  dx: number,
  dy: number,
  dz: number
): void {
  if (!entry) return;
  const cur = map.get(entry.id) ?? { x: 0, y: 0, z: 0 };
  cur.x += deg(dx);
  cur.y += deg(dy);
  cur.z += deg(dz);
  map.set(entry.id, cur);
}

function distributeTorsoDeg(
  map: Map<string, { x: number; y: number; z: number }>,
  rig: AutoRigMap,
  dx: number,
  dy: number,
  dz: number
): void {
  if (rig.spines.length > 0 && rig.chests.length > 0) {
    for (const s of rig.spines) {
      addDeg(map, s, (dx * 0.45) / rig.spines.length, (dy * 0.45) / rig.spines.length, (dz * 0.45) / rig.spines.length);
    }
    for (const c of rig.chests) {
      addDeg(map, c, (dx * 0.55) / rig.chests.length, (dy * 0.55) / rig.chests.length, (dz * 0.55) / rig.chests.length);
    }
  } else if (rig.spines.length > 0) {
    for (const s of rig.spines) {
      addDeg(map, s, dx / rig.spines.length, dy / rig.spines.length, dz / rig.spines.length);
    }
  } else if (rig.chests.length > 0) {
    for (const c of rig.chests) {
      addDeg(map, c, dx / rig.chests.length, dy / rig.chests.length, dz / rig.chests.length);
    }
  }
}

interface RawPresetKeyframe {
  time: number;
  label?: string;
  easing?: EasingType;
  hipOffset?: HipOffset3D;
  rotations: Map<string, { x: number; y: number; z: number }>;
}

function compileAutoSampledKeyframes(
  rig: ExtendedPresetRig,
  mode: 'walk' | 'lean_bow' | 'hip_sway',
  duration: number,
  sampleCount: number
): RawPresetKeyframe[] {
  const state = structuredClone(DEFAULT_AUTO_ANIMATION_STATE);
  const runtime = createAutoAnimRuntime();

  if (mode === 'walk') {
    state.walk.active = true;
    state.walk.speed = 1.0;
    state.walk.stride = 1.0;
    runtime.walkWeight = 1;
  } else if (mode === 'lean_bow') {
    state.leanForward.active = true;
    state.leanForward.degrees = clampLeanDegrees(36);
    state.leanForward.speed = 1.0;
    runtime.leanWeight = 1;
  } else {
    state.hipSway.active = true;
    state.hipSway.amplitude = 1.0;
    state.hipSway.speed = 1.0;
    runtime.hipWeight = 1;
  }

  const out: RawPresetKeyframe[] = [];
  const stepDt = duration / sampleCount;

  // Fijamos la fase exacta para que los ciclos loop cierren perfectamente (t=0 == t=duration)
  for (let i = 0; i <= sampleCount; i++) {
    const t = i * stepDt;
    const norm = t / duration;
    if (mode === 'walk') {
      runtime.walkPhase = norm * Math.PI * 2;
      runtime.walkWeight = 1;
    } else if (mode === 'lean_bow') {
      runtime.leanPhase = norm * Math.PI * 2;
      runtime.leanWeight = 1;
    } else {
      runtime.hipPhase = norm * Math.PI * 2;
      runtime.hipWeight = 1;
    }

    const frame = stepAutoAnimation(rig.auto, state, runtime, 0);
    // Garantía explícita para balanceo de caderas: Z = 0 siempre
    const hipOffset: HipOffset3D = {
      x: Number(frame.hipOffsetWorld.x.toFixed(4)),
      y: Number(frame.hipOffsetWorld.y.toFixed(4)),
      z: mode === 'hip_sway' ? 0 : Number(frame.hipOffsetWorld.z.toFixed(4)),
    };

    out.push({
      time: Number(t.toFixed(3)),
      easing: 'linear',
      hipOffset,
      rotations: frame.rotationsWorldEuler,
      label: i === 0 ? 'Inicio' : i === sampleCount ? 'Fin' : undefined,
    });
  }

  return out;
}

function getMissingRoles(def: PresetDefinition, rig: ExtendedPresetRig): string[] {
  const present = new Set<BoneRole>();
  rig.boneMetaById.forEach((meta) => present.add(meta.role));
  return def.requiredRoles
    .filter((role) => !present.has(role))
    .map((role) => ROLE_LABELS_ES[role] || role);
}

export function buildPresetMotion(
  presetKey: string,
  ctx: RigPresetContext
): MotionRecord & { missingRoles: string[] } {
  const def =
    PRESET_DEFINITIONS.find((p) => p.presetKey === presetKey) ?? PRESET_DEFINITIONS[0];
  const rig = buildExtendedRig(ctx);
  const a = rig.auto;
  const missingRoles = getMissingRoles(def, rig);

  let rawKeyframes: RawPresetKeyframe[] = [];

  const kf = (
    time: number,
    build: (m: Map<string, { x: number; y: number; z: number }>) => void,
    opts?: { label?: string; easing?: EasingType; hipOffset?: HipOffset3D }
  ): RawPresetKeyframe => {
    const rotations = new Map<string, { x: number; y: number; z: number }>();
    build(rotations);
    return {
      time: Number(time.toFixed(3)),
      label: opts?.label,
      easing: opts?.easing ?? def.defaultEasing,
      hipOffset: opts?.hipOffset ?? { x: 0, y: 0, z: 0 },
      rotations,
    };
  };

  switch (def.presetKey) {
    case 'idle_breathe': {
      rawKeyframes = [
        kf(0.0, (m) => {
          addDeg(m, a.leftArm, 0, 0, 4);
          addDeg(m, a.rightArm, 0, 0, -4);
        }, { label: 'Reposo' }),
        kf(1.8, (m) => {
          distributeTorsoDeg(m, a, -3.5, 0, 0);
          addDeg(m, a.neck, 2, 0, 0);
          addDeg(m, a.head, 1.5, 0, 0);
          addDeg(m, rig.leftShoulder, 0, 0, 2.5);
          addDeg(m, rig.rightShoulder, 0, 0, -2.5);
          addDeg(m, a.leftArm, -3, 0, 7);
          addDeg(m, a.rightArm, -3, 0, -7);
          addDeg(m, a.leftForearm, -6, 0, 0);
          addDeg(m, a.rightForearm, -6, 0, 0);
        }, { label: 'Inhalar', hipOffset: { x: 0, y: a.legHeight * 0.012, z: 0 } }),
        kf(3.6, (m) => {
          addDeg(m, a.leftArm, 0, 0, 4);
          addDeg(m, a.rightArm, 0, 0, -4);
        }, { label: 'Exhalar' }),
      ];
      break;
    }

    case 'wave_hand': {
      const raiseBase = (m: Map<string, { x: number; y: number; z: number }>, waveZ: number) => {
        distributeTorsoDeg(m, a, -2, -4, 3);
        addDeg(m, a.head, -2, 6, -4);
        addDeg(m, rig.rightShoulder, 0, 0, -8);
        // Brazo derecho arriba hacia el costado derecho (-Z en regla de la mano derecha)
        addDeg(m, a.rightArm, -28, 0, -108);
        addDeg(m, a.rightForearm, -18, 0, -42 + waveZ);
        addDeg(m, rig.rightHand, 0, 0, waveZ * 0.8);
      };
      rawKeyframes = [
        kf(0.0, () => {}, { label: 'Inicio' }),
        kf(0.55, (m) => raiseBase(m, 14), { label: 'Levantar' }),
        kf(1.0, (m) => raiseBase(m, -18), { label: 'Saludo 1' }),
        kf(1.45, (m) => raiseBase(m, 18), { label: 'Saludo 2' }),
        kf(1.9, (m) => raiseBase(m, -18), { label: 'Saludo 3' }),
        kf(2.35, (m) => raiseBase(m, 10), { label: 'Saludo 4' }),
        kf(3.0, () => {}, { label: 'Bajar' }),
      ];
      break;
    }

    case 'point_directions': {
      rawKeyframes = [
        kf(0.0, () => {}, { label: 'Inicio' }),
        kf(0.8, (m) => {
          distributeTorsoDeg(m, a, 0, 12, 0);
          addDeg(m, a.neck, 0, 14, 0);
          addDeg(m, a.head, 0, 18, 0);
          addDeg(m, a.leftArm, -8, 0, 86);
          addDeg(m, a.leftForearm, -4, 0, 6);
        }, { label: 'Izquierda' }),
        kf(1.5, (m) => {
          addDeg(m, a.leftArm, -6, 0, 52);
        }),
        kf(2.3, (m) => {
          distributeTorsoDeg(m, a, 0, -12, 0);
          addDeg(m, a.neck, 0, -14, 0);
          addDeg(m, a.head, 0, -18, 0);
          addDeg(m, a.rightArm, -8, 0, -86);
          addDeg(m, a.rightForearm, -4, 0, -6);
        }, { label: 'Derecha' }),
        kf(3.1, (m) => {
          addDeg(m, a.rightArm, -18, 0, -42);
        }),
        kf(3.9, (m) => {
          distributeTorsoDeg(m, a, 4, 0, 0);
          addDeg(m, a.head, -2, 0, 0);
          addDeg(m, a.rightArm, -88, 0, -4);
          addDeg(m, a.rightForearm, -6, 0, 0);
        }, { label: 'Enfrente' }),
        kf(4.8, () => {}, { label: 'Fin' }),
      ];
      break;
    }

    case 'hands_on_waist': {
      const poseWaist = (m: Map<string, { x: number; y: number; z: number }>, breathe = 0) => {
        distributeTorsoDeg(m, a, -2 + breathe, 0, 0);
        addDeg(m, rig.leftShoulder, 0, 0, 4);
        addDeg(m, rig.rightShoulder, 0, 0, -4);
        addDeg(m, a.leftArm, -8, 0, 46);
        addDeg(m, a.rightArm, -8, 0, -46);
        addDeg(m, a.leftForearm, -48, 0, -64);
        addDeg(m, a.rightForearm, -48, 0, 64);
        addDeg(m, rig.leftHand, 0, 0, 18);
        addDeg(m, rig.rightHand, 0, 0, -18);
      };
      rawKeyframes = [
        kf(0.0, () => {}, { label: 'Inicio' }),
        kf(0.7, (m) => poseWaist(m, 0), { label: 'En cintura' }),
        kf(1.6, (m) => poseWaist(m, -2.5), { label: 'Sostener' }),
        kf(2.4, (m) => poseWaist(m, 0)),
        kf(3.2, () => {}, { label: 'Reposo' }),
      ];
      break;
    }

    case 'cross_arms': {
      const poseCross = (m: Map<string, { x: number; y: number; z: number }>, nod = 0) => {
        distributeTorsoDeg(m, a, -3, 0, 0);
        addDeg(m, a.head, nod, 0, 0);
        addDeg(m, a.leftArm, -54, -18, 12);
        addDeg(m, a.rightArm, -62, 18, -12);
        addDeg(m, a.leftForearm, -42, -30, -56);
        addDeg(m, a.rightForearm, -38, 30, 58);
        addDeg(m, rig.leftHand, 0, -12, 0);
        addDeg(m, rig.rightHand, 0, 12, 0);
      };
      rawKeyframes = [
        kf(0.0, () => {}, { label: 'Inicio' }),
        kf(0.75, (m) => poseCross(m, 0), { label: 'Cruzados' }),
        kf(1.7, (m) => poseCross(m, 3), { label: 'Sostener' }),
        kf(2.55, (m) => poseCross(m, -2)),
        kf(3.4, () => {}, { label: 'Reposo' }),
      ];
      break;
    }

    case 'look_around': {
      rawKeyframes = [
        kf(0.0, () => {}, { label: 'Centro' }),
        kf(0.95, (m) => {
          distributeTorsoDeg(m, a, 0, 8, 0);
          addDeg(m, a.neck, 0, 18, 0);
          addDeg(m, a.head, -2, 34, 0);
        }, { label: 'Izquierda' }),
        kf(1.8, (m) => {
          addDeg(m, a.neck, 0, 2, 0);
          addDeg(m, a.head, 0, 0, 0);
        }, { label: 'Centro' }),
        kf(2.8, (m) => {
          distributeTorsoDeg(m, a, 0, -8, 0);
          addDeg(m, a.neck, 0, -18, 0);
          addDeg(m, a.head, -2, -34, 0);
        }, { label: 'Derecha' }),
        kf(3.8, () => {}, { label: 'Fin' }),
      ];
      break;
    }

    case 'nod_and_shake': {
      rawKeyframes = [
        kf(0.0, () => {}, { label: 'Inicio' }),
        kf(0.45, (m) => {
          addDeg(m, a.neck, 10, 0, 0);
          addDeg(m, a.head, 18, 0, 0);
        }, { label: 'Sí 1' }),
        kf(0.9, (m) => {
          addDeg(m, a.neck, -4, 0, 0);
          addDeg(m, a.head, -10, 0, 0);
        }),
        kf(1.35, (m) => {
          addDeg(m, a.neck, 8, 0, 0);
          addDeg(m, a.head, 16, 0, 0);
        }, { label: 'Sí 2' }),
        kf(1.85, () => {}, { label: 'Centro' }),
        kf(2.3, (m) => {
          addDeg(m, a.neck, 0, 14, 0);
          addDeg(m, a.head, 0, 26, 0);
        }, { label: 'No 1' }),
        kf(2.75, (m) => {
          addDeg(m, a.neck, 0, -14, 0);
          addDeg(m, a.head, 0, -26, 0);
        }, { label: 'No 2' }),
        kf(3.15, (m) => {
          addDeg(m, a.neck, 0, 10, 0);
          addDeg(m, a.head, 0, 18, 0);
        }),
        kf(3.6, () => {}, { label: 'Fin' }),
      ];
      break;
    }

    case 'sit_stand': {
      const sitPose = (m: Map<string, { x: number; y: number; z: number }>, lean = 8) => {
        // Reutiliza los ángulos sentados calibrados de autoAnimation.ts (pies apoyados)
        addDeg(m, a.leftThigh, -66, 0, 2.5);
        addDeg(m, a.rightThigh, -66, 0, -2.5);
        addDeg(m, a.leftShin, 72, 0, 0);
        addDeg(m, a.rightShin, 72, 0, 0);
        addDeg(m, a.leftFoot, -6, 0, 0);
        addDeg(m, a.rightFoot, -6, 0, 0);
        distributeTorsoDeg(m, a, clampLeanDegrees(lean), 0, 0);
        addDeg(m, a.neck, -lean * 0.25, 0, 0);
        addDeg(m, a.leftArm, -26, 0, 4);
        addDeg(m, a.rightArm, -26, 0, -4);
        addDeg(m, a.leftForearm, -42, 0, 0);
        addDeg(m, a.rightForearm, -42, 0, 0);
      };
      rawKeyframes = [
        kf(0.0, () => {}, { label: 'De pie' }),
        kf(1.1, (m) => sitPose(m, 14), {
          label: 'Sentarse',
          hipOffset: { x: 0, y: -a.legHeight * 0.29, z: 0 },
        }),
        kf(2.4, (m) => sitPose(m, 6), {
          label: 'Sentado',
          hipOffset: { x: 0, y: -a.legHeight * 0.29, z: 0 },
        }),
        kf(3.2, (m) => sitPose(m, 18), {
          label: 'Impulso',
          hipOffset: { x: 0, y: -a.legHeight * 0.26, z: 0 },
        }),
        kf(4.2, () => {}, { label: 'Levantarse' }),
      ];
      break;
    }

    case 'sit_cross_legs': {
      const sitBase = (m: Map<string, { x: number; y: number; z: number }>, crossAmt: number) => {
        addDeg(m, a.leftThigh, -66, 0, 2.5);
        addDeg(m, a.leftShin, 72, 0, 0);
        addDeg(m, a.leftFoot, -6, 0, 0);

        addDeg(m, a.rightThigh, -66 - 16 * crossAmt, 14 * crossAmt, 16 * crossAmt);
        addDeg(m, a.rightShin, 72 + 10 * crossAmt, -8 * crossAmt, -10 * crossAmt);
        addDeg(m, a.rightFoot, -6 + 10 * crossAmt, 0, 0);

        distributeTorsoDeg(m, a, 6, 0, -3 * crossAmt);
        addDeg(m, a.leftArm, -28, 0, 5);
        addDeg(m, a.rightArm, -30, 0, -5);
        addDeg(m, a.leftForearm, -46, -12 * crossAmt, 0);
        addDeg(m, a.rightForearm, -46, 12 * crossAmt, 0);
      };
      const hipDrop = { x: 0, y: -a.legHeight * 0.29, z: 0 };
      rawKeyframes = [
        kf(0.0, () => {}, { label: 'De pie' }),
        kf(1.0, (m) => sitBase(m, 0), { label: 'Sentarse', hipOffset: hipDrop }),
        kf(1.9, (m) => sitBase(m, 1), { label: 'Cruzar pierna', hipOffset: hipDrop }),
        kf(3.0, (m) => sitBase(m, 1), { label: 'Sostener', hipOffset: hipDrop }),
        kf(3.8, (m) => sitBase(m, 0), { label: 'Descruzar', hipOffset: hipDrop }),
        kf(4.8, () => {}, { label: 'Levantarse' }),
      ];
      break;
    }

    case 'walk_cycle': {
      rawKeyframes = compileAutoSampledKeyframes(rig, 'walk', def.defaultDuration, 12);
      break;
    }

    case 'stretch': {
      const stretchPose = (m: Map<string, { x: number; y: number; z: number }>, sideZ = 0) => {
        distributeTorsoDeg(m, a, -10, 0, sideZ);
        addDeg(m, a.neck, -8, 0, -sideZ * 0.4);
        addDeg(m, a.head, -10, 0, -sideZ * 0.3);
        addDeg(m, rig.leftShoulder, 0, 0, 10);
        addDeg(m, rig.rightShoulder, 0, 0, -10);
        addDeg(m, a.leftArm, -162, 0, 12);
        addDeg(m, a.rightArm, -162, 0, -12);
        addDeg(m, a.leftForearm, -12, 0, -6);
        addDeg(m, a.rightForearm, -12, 0, 6);
      };
      rawKeyframes = [
        kf(0.0, () => {}, { label: 'Inicio' }),
        kf(1.0, (m) => stretchPose(m, 0), {
          label: 'Estirar arriba',
          hipOffset: { x: 0, y: a.legHeight * 0.03, z: 0 },
        }),
        kf(1.8, (m) => stretchPose(m, 8), {
          label: 'Lado izq.',
          hipOffset: { x: 0, y: a.legHeight * 0.025, z: 0 },
        }),
        kf(2.6, (m) => stretchPose(m, -8), {
          label: 'Lado der.',
          hipOffset: { x: 0, y: a.legHeight * 0.025, z: 0 },
        }),
        kf(4.0, () => {}, { label: 'Relajar' }),
      ];
      break;
    }

    case 'lean_bow': {
      rawKeyframes = compileAutoSampledKeyframes(rig, 'lean_bow', def.defaultDuration, 10);
      break;
    }

    case 'hip_sway': {
      rawKeyframes = compileAutoSampledKeyframes(rig, 'hip_sway', def.defaultDuration, 12);
      break;
    }

    case 'simple_dance': {
      const step = (
        m: Map<string, { x: number; y: number; z: number }>,
        dir: number,
        bounce: number
      ) => {
        addDeg(m, a.hips, 0, dir * 8, -dir * 11);
        distributeTorsoDeg(m, a, 2, -dir * 7, dir * 9);
        addDeg(m, a.head, -2, dir * 6, -dir * 5);
        addDeg(m, a.leftArm, dir > 0 ? -78 : -22, 0, dir > 0 ? 36 : 14);
        addDeg(m, a.rightArm, dir > 0 ? -22 : -78, 0, dir > 0 ? -14 : -36);
        addDeg(m, a.leftForearm, dir > 0 ? -46 : -68, 0, 0);
        addDeg(m, a.rightForearm, dir > 0 ? -68 : -46, 0, 0);
        addDeg(m, a.leftThigh, -8 * bounce, 0, dir * 6);
        addDeg(m, a.rightThigh, -8 * bounce, 0, dir * 6);
        addDeg(m, a.leftShin, 16 * bounce, 0, 0);
        addDeg(m, a.rightShin, 16 * bounce, 0, 0);
      };
      const hipShift = a.legHeight * 0.085;
      rawKeyframes = [
        kf(0.0, (m) => step(m, 0, 0), { label: 'Inicio' }),
        kf(0.65, (m) => step(m, 1, 1), {
          label: 'Paso izq.',
          hipOffset: { x: hipShift, y: -a.legHeight * 0.04, z: 0 },
        }),
        kf(1.3, (m) => step(m, 0, 0.2), {
          hipOffset: { x: 0, y: 0, z: 0 },
        }),
        kf(2.0, (m) => step(m, -1, 1), {
          label: 'Paso der.',
          hipOffset: { x: -hipShift, y: -a.legHeight * 0.04, z: 0 },
        }),
        kf(2.7, (m) => step(m, 0, 0.2), {
          hipOffset: { x: 0, y: 0, z: 0 },
        }),
        kf(3.35, (m) => step(m, 1, 0.8), {
          label: 'Giro',
          hipOffset: { x: hipShift * 0.7, y: -a.legHeight * 0.03, z: 0 },
        }),
        kf(4.0, (m) => step(m, 0, 0), { label: 'Fin' }),
      ];
      break;
    }

    case 'blow_kiss': {
      rawKeyframes = [
        kf(0.0, () => {}, { label: 'Inicio' }),
        kf(0.8, (m) => {
          distributeTorsoDeg(m, a, -2, -5, 3);
          addDeg(m, a.head, 4, 8, -8);
          addDeg(m, rig.jaw, 8, 0, 0);
          addDeg(m, a.rightArm, -68, 12, -22);
          addDeg(m, a.rightForearm, -88, 12, 34);
          addDeg(m, rig.rightHand, -12, 0, -12);
        }, { label: 'A la boca' }),
        kf(1.45, (m) => {
          distributeTorsoDeg(m, a, 2, -4, 2);
          addDeg(m, a.head, 2, 6, -6);
          addDeg(m, rig.jaw, 4, 0, 0);
          addDeg(m, a.rightArm, -74, 10, -18);
          addDeg(m, a.rightForearm, -78, 10, 26);
          addDeg(m, rig.rightHand, -8, 0, -8);
        }),
        kf(2.15, (m) => {
          distributeTorsoDeg(m, a, 5, 0, -2);
          addDeg(m, a.head, -3, 0, 4);
          addDeg(m, rig.jaw, 0, 0, 0);
          addDeg(m, a.rightArm, -86, 0, -8);
          addDeg(m, a.rightForearm, -10, 0, 0);
          addDeg(m, rig.rightHand, 16, 0, 0);
        }, { label: 'Enviar beso' }),
        kf(3.4, () => {}, { label: 'Fin' }),
      ];
      break;
    }
  }

  // Reunir únicamente los huesos que realmente intervienen en este movimiento
  const usedIdSet = new Set<string>();
  for (const rkf of rawKeyframes) {
    rkf.rotations.forEach((val, id) => {
      if (Math.abs(val.x) > 1e-4 || Math.abs(val.y) > 1e-4 || Math.abs(val.z) > 1e-4) {
        usedIdSet.add(id);
      }
    });
  }
  const usedIds = Array.from(usedIdSet);

  const keyframes: MotionKeyframe[] = rawKeyframes.map((rkf, idx) => ({
    id: `preset-${def.presetKey}-kf-${idx}`,
    time: rkf.time,
    easing: rkf.easing,
    label: rkf.label,
    hipOffset: rkf.hipOffset,
    poses: makePoseMap(rig, rkf.rotations, usedIds),
  }));

  const boneMeta: Record<string, BoneMetaEntry> = {};
  for (const id of usedIds) {
    const meta = rig.boneMetaById.get(id);
    if (meta) boneMeta[id] = meta;
  }

  const now = new Date().toISOString();
  return {
    id: `preset:${def.presetKey}`,
    name: def.name,
    description: def.description,
    category: def.category,
    isPreset: true,
    presetKey: def.presetKey,
    duration: def.defaultDuration,
    speed: def.speed,
    loopMode: def.loopMode,
    transitionIn: def.transitionIn,
    transitionOut: def.transitionOut,
    defaultEasing: def.defaultEasing,
    keyframes,
    markers: [],
    usedBones: usedIds,
    boneMeta,
    createdAt: now,
    updatedAt: now,
    missingRoles,
  };
}

export function buildAllPresetMotions(
  ctx: RigPresetContext
): Array<MotionRecord & { missingRoles: string[] }> {
  return PRESET_DEFINITIONS.map((def) => buildPresetMotion(def.presetKey, ctx));
}
