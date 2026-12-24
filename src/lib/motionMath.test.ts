import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSampleRiggedModel } from './sampleModel';
import { discoverModelRig } from './threeUtils';
import {
  applyEasing,
  buildLibraryExportV2,
  evaluateSequenceAtTime,
  getSequenceTotalDuration,
  mapTimeWithLoopMode,
  normalizeQuatTuple,
  reflowSequenceBlocks,
  remapMotionToSkeleton,
  sampleMotionKeyframes,
  slerpQuatTuples,
  validateAndParseImportJSON,
} from './motionMath';
import {
  PRESET_DEFINITIONS,
  buildAllPresetMotions,
  buildPresetMotion,
  type RigPresetContext,
} from './motionPresets';
import type { BoneInfo } from '../types/rig';
import type { MotionRecord, SequenceBlock } from '../types/motion';

function buildSamplePresetContext(): RigPresetContext {
  const bundle = createSampleRiggedModel();
  bundle.scene.updateMatrixWorld(true);
  const rig = discoverModelRig(bundle.scene);
  const box = new THREE.Box3().setFromObject(bundle.scene);
  const size = new THREE.Vector3();
  box.getSize(size);
  return {
    bones: rig.bones,
    boneInfo: rig.boneInfo,
    boneToId: rig.boneToId,
    restPositions: rig.restPositions,
    restQuaternions: rig.restQuaternions,
    modelHeight: Math.max(size.y, 1.0),
  };
}

function makeSimpleMotion(
  id: string,
  name: string,
  boneId: string,
  angleDeg: number,
  duration = 2
): MotionRecord {
  const qEnd = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(THREE.MathUtils.degToRad(angleDeg), 0, 0, 'YXZ')
  );
  const now = new Date().toISOString();
  return {
    id,
    name,
    description: '',
    category: 'Personalizados',
    isPreset: false,
    duration,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0,
    transitionOut: 0,
    defaultEasing: 'linear',
    usedBones: [boneId],
    markers: [],
    createdAt: now,
    updatedAt: now,
    keyframes: [
      {
        id: `${id}-0`,
        time: 0,
        poses: {
          [boneId]: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] },
        },
      },
      {
        id: `${id}-1`,
        time: duration,
        poses: {
          [boneId]: {
            x: angleDeg,
            y: 0,
            z: 0,
            quaternion: normalizeQuatTuple([qEnd.x, qEnd.y, qEnd.z, qEnd.w]),
          },
        },
      },
    ],
  };
}

test('applyEasing and slerpQuatTuples keep normalized shortest-path values', () => {
  for (const easing of ['linear', 'easeIn', 'easeOut', 'easeInOut'] as const) {
    assert.equal(applyEasing(0, easing), 0);
    assert.equal(applyEasing(1, easing), 1);
    const mid = applyEasing(0.5, easing);
    assert.ok(mid >= 0 && mid <= 1);
  }
  assert.ok(applyEasing(0.25, 'easeIn') < 0.25);
  assert.ok(applyEasing(0.25, 'easeOut') > 0.25);

  const qA: [number, number, number, number] = [0, 0, 0, 1];
  const qFlipped: [number, number, number, number] = [0, 0, 0, -1]; // mismo giro que identidad
  const mid = slerpQuatTuples(qA, qFlipped, 0.5);
  const len = Math.hypot(mid[0], mid[1], mid[2], mid[3]);
  assert.ok(Math.abs(len - 1) < 1e-5);
  assert.ok(Math.abs(mid[3]) > 0.999);
});

test('mapTimeWithLoopMode handles once, loop, and pingpong accurately', () => {
  assert.equal(mapTimeWithLoopMode(3.5, 2.0, 'once'), 2.0);
  assert.ok(Math.abs(mapTimeWithLoopMode(2.5, 2.0, 'loop') - 0.5) < 1e-5);
  assert.ok(Math.abs(mapTimeWithLoopMode(2.5, 2.0, 'pingpong') - 1.5) < 1e-5);
  assert.ok(Math.abs(mapTimeWithLoopMode(4.5, 2.0, 'pingpong') - 0.5) < 1e-5);
});

test('evaluateSequenceAtTime blends overlapping shared bones and preserves disjoint bones', () => {
  const mArm = makeSimpleMotion('m-arm', 'Brazo', 'arm', 60, 2);
  const mHead = makeSimpleMotion('m-head', 'Cabeza', 'head', 40, 2);
  const mArmOpp = makeSimpleMotion('m-arm-2', 'Brazo Opuesto', 'arm', 0, 2);
  const map = new Map<string, MotionRecord>([
    [mArm.id, mArm],
    [mHead.id, mHead],
    [mArmOpp.id, mArmOpp],
  ]);

  const disjointBlocks: SequenceBlock[] = [
    {
      id: 'b1',
      type: 'motion',
      motionId: 'm-arm',
      motionName: 'Brazo',
      startTime: 0,
      duration: 2,
      trimStart: 0,
      trimEnd: 0,
      speed: 1,
      weight: 1,
      transitionIn: 0,
      transitionOut: 0,
      easing: 'linear',
      loopIndividual: false,
    },
    {
      id: 'b2',
      type: 'motion',
      motionId: 'm-head',
      motionName: 'Cabeza',
      startTime: 0,
      duration: 2,
      trimStart: 0,
      trimEnd: 0,
      speed: 1,
      weight: 1,
      transitionIn: 0,
      transitionOut: 0,
      easing: 'linear',
      loopIndividual: false,
    },
  ];

  const disjointFrame = evaluateSequenceAtTime(disjointBlocks, map, 1.0);
  assert.ok(disjointFrame.poses.arm, 'Debe mantener el hueso arm');
  assert.ok(disjointFrame.poses.head, 'Debe mantener el hueso head simultáneamente');
  assert.ok(Math.abs(disjointFrame.poses.arm.x - 30) < 0.5);
  assert.ok(Math.abs(disjointFrame.poses.head.x - 20) < 0.5);

  const overlapBlocks: SequenceBlock[] = [
    disjointBlocks[0],
    {
      ...disjointBlocks[0],
      id: 'b3',
      motionId: 'm-arm-2',
      motionName: 'Brazo Opuesto',
      startTime: 0,
      duration: 2,
    },
  ];
  const overlapFrame = evaluateSequenceAtTime(overlapBlocks, map, 2.0);
  assert.ok(overlapFrame.poses.arm, 'Debe mezclar arm con SLERP ponderado');
  // 50/50 entre 60° y 0° => ~30°
  assert.ok(Math.abs(overlapFrame.poses.arm.x - 30) < 1.0);

  const reflowed = reflowSequenceBlocks([
    { ...disjointBlocks[0], startTime: 5 },
    { ...disjointBlocks[1], startTime: 9 },
  ]);
  assert.equal(reflowed[0].startTime, 0);
  assert.equal(reflowed[1].startTime, 2);
  assert.equal(getSequenceTotalDuration(reflowed), 4);
});

test('sampleMotionKeyframes interpolates accurately without drift on repeated playback', () => {
  const m = makeSimpleMotion('m1', 'Test', 'spine', 40, 2);
  const f1 = sampleMotionKeyframes(m.keyframes, 1.0, m.duration, 'linear', 'once');
  const f2 = sampleMotionKeyframes(m.keyframes, 1.0, m.duration, 'linear', 'once');
  assert.ok(Math.abs(f1.poses.spine.x - 20) < 0.5);
  assert.deepEqual(f1.poses.spine.quaternion, f2.poses.spine.quaternion);
});

test('remapMotionToSkeleton matches by role+side and reports missing bones in Spanish', () => {
  const motion = makeSimpleMotion('m-src', 'Origen', 'old_arm_id', 35, 2);
  motion.boneMeta = {
    old_arm_id: { name: 'RightUpperArm', role: 'upperArm', side: 'right' },
    missing_jaw: { name: 'MandibulaExtra', role: 'jaw', side: 'center' },
  };
  motion.keyframes[0].poses.missing_jaw = { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] };
  motion.keyframes[1].poses.missing_jaw = { x: 10, y: 0, z: 0, quaternion: [0, 0, 0, 1] };

  const targetBones: BoneInfo[] = [
    { id: 'bone_r_arm', name: 'BrazoDer', depth: 2, parentId: 'bone_chest' },
    { id: 'bone_chest', name: 'Pecho', depth: 1, parentId: null },
  ];
  const result = remapMotionToSkeleton(motion, targetBones);
  assert.equal(result.matchedCount, 1);
  assert.ok(result.keyframes[1].poses.bone_r_arm, 'Debe remapear RightUpperArm -> BrazoDer por rol y lado');
  assert.equal(result.missingBones.length, 1);
  assert.ok(result.warnings.length > 0);
});

test('validateAndParseImportJSON validates v2 export and legacy v1 format', () => {
  const m = makeSimpleMotion('m-exp', 'Saludo propio', 'arm', 45, 2);
  const payload = buildLibraryExportV2({
    exportType: 'library',
    modelName: 'Maniquí',
    categories: ['Gestos'],
    motions: [m],
    sequences: [
      {
        id: 'seq-1',
        name: 'Secuencia Demo',
        description: 'Prueba',
        loopMode: 'once',
        blocks: [
          {
            id: 'blk-1',
            type: 'motion',
            motionId: m.id,
            motionName: m.name,
            startTime: 0,
            duration: 2,
            trimStart: 0,
            trimEnd: 0,
            speed: 1,
            weight: 1,
            transitionIn: 0.2,
            transitionOut: 0.2,
            easing: 'easeInOut',
            loopIndividual: false,
          },
        ],
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
      },
    ],
  });

  const parsedV2 = validateAndParseImportJSON(JSON.stringify(payload));
  assert.equal(parsedV2.ok, true);
  assert.equal(parsedV2.motions.length, 1);
  assert.equal(parsedV2.sequences.length, 1);

  const legacyV1 = {
    nombre: 'Movimiento V1',
    modelo: 'Antiguo',
    duracion: 2,
    exportadoEn: new Date().toISOString(),
    tiempos: [0, 1],
    huesos: ['Cabeza'],
    keyframes: [
      { tiempo: 0, rotaciones: { Cabeza: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] } } },
      { tiempo: 1, rotaciones: { Cabeza: { x: 15, y: 0, z: 0, quaternion: [0.13, 0, 0, 0.991] } } },
    ],
  };
  const parsedV1 = validateAndParseImportJSON(JSON.stringify(legacyV1));
  assert.equal(parsedV1.ok, true);
  assert.equal(parsedV1.isLegacyV1, true);
  assert.equal(parsedV1.motions[0].name, 'Movimiento V1');

  const bad = validateAndParseImportJSON('{ roto');
  assert.equal(bad.ok, false);
});

test('All 15 preset motions compile cleanly on Maniquí de prueba with normalized quaternions and constraints', () => {
  assert.equal(PRESET_DEFINITIONS.length, 15, 'Deben existir exactamente 15 movimientos predeterminados');
  const ctx = buildSamplePresetContext();
  const presets = buildAllPresetMotions(ctx);
  assert.equal(presets.length, 15);

  for (const p of presets) {
    assert.ok(p.keyframes.length >= 2, `Preset ${p.presetKey} debe tener al menos 2 keyframes`);
    assert.ok(p.usedBones.length > 0, `Preset ${p.presetKey} debe animar huesos reales`);
    for (const kf of p.keyframes) {
      assert.ok(Number.isFinite(kf.time), `Tiempo inválido en ${p.presetKey}`);
      if (p.presetKey === 'hip_sway' && kf.hipOffset) {
        assert.equal(kf.hipOffset.z, 0, 'Balancear las caderas nunca debe mover Z');
      }
      for (const pose of Object.values(kf.poses)) {
        const [qx, qy, qz, qw] = pose.quaternion;
        const len = Math.hypot(qx, qy, qz, qw);
        assert.ok(Number.isFinite(len) && Math.abs(len - 1) < 1e-4, `Cuaternión no normalizado en ${p.presetKey}`);
      }
    }
  }

  // Verificar que un movimiento que requiere mandíbula o manos avisa en un esqueleto mínimo
  const emptyCtx: RigPresetContext = {
    bones: [],
    boneInfo: [],
    boneToId: new Map(),
    restPositions: new Map(),
    restQuaternions: new Map(),
    modelHeight: 1.8,
  };
  const warned = buildPresetMotion('wave_hand', emptyCtx);
  assert.ok(warned.missingRoles.length > 0, 'Debe informar roles faltantes si el esqueleto no los tiene');
});
