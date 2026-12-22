import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  clampLeanDegrees,
  createAutoAnimRuntime,
  DEFAULT_AUTO_ANIMATION_STATE,
  resolveAutoRigBones,
  stepAutoAnimation,
} from './autoAnimation';
import { MAX_AUTO_LEAN_DEG } from '../types/rig';

function makeTestRig() {
  const names = [
    'Cadera', 'Columna', 'Pecho', 'Cuello', 'Cabeza',
    'BrazoIzq', 'AntebrazoIzq', 'BrazoDer', 'AntebrazoDer',
    'MusloIzq', 'PiernaIzq', 'PieIzq',
    'MusloDer', 'PiernaDer', 'PieDer',
  ];
  const root = new THREE.Group();
  const bones: THREE.Bone[] = [];
  const boneToId = new Map<THREE.Bone, string>();
  const restPos = new Map<string, THREE.Vector3>();
  const restQuat = new Map<string, THREE.Quaternion>();

  const hips = new THREE.Bone();
  hips.name = 'Cadera';
  hips.position.set(0, 1.0, 0);
  root.add(hips);

  const add = (name: string, parent: THREE.Bone, x: number, y: number, z: number) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };

  const spine = add('Columna', hips, 0, 0.15, 0);
  const chest = add('Pecho', spine, 0, 0.25, 0);
  const neck = add('Cuello', chest, 0, 0.22, 0);
  const head = add('Cabeza', neck, 0, 0.12, 0);
  const armL = add('BrazoIzq', chest, 0.25, 0.15, 0);
  const foreL = add('AntebrazoIzq', armL, 0, -0.28, 0);
  const armR = add('BrazoDer', chest, -0.25, 0.15, 0);
  const foreR = add('AntebrazoDer', armR, 0, -0.28, 0);
  const thighL = add('MusloIzq', hips, 0.12, -0.05, 0);
  const shinL = add('PiernaIzq', thighL, 0, -0.44, 0);
  const footL = add('PieIzq', shinL, 0, -0.43, 0);
  const thighR = add('MusloDer', hips, -0.12, -0.05, 0);
  const shinR = add('PiernaDer', thighR, 0, -0.44, 0);
  const footR = add('PieDer', shinR, 0, -0.43, 0);

  bones.push(hips, spine, chest, neck, head, armL, foreL, armR, foreR, thighL, shinL, footL, thighR, shinR, footR);
  assert.equal(bones.length, names.length);

  root.updateMatrixWorld(true);
  bones.forEach((b, i) => {
    const id = `b_${i}_${b.name}`;
    boneToId.set(b, id);
    restPos.set(id, b.position.clone());
    restQuat.set(id, b.quaternion.clone());
  });

  return resolveAutoRigBones(bones, boneToId, restPos, restQuat, 2.0);
}

test('clampLeanDegrees strictly enforces 0 to 45 maximum', () => {
  assert.equal(clampLeanDegrees(-20), 0);
  assert.equal(clampLeanDegrees(0), 0);
  assert.equal(clampLeanDegrees(30), 30);
  assert.equal(clampLeanDegrees(45), 45);
  assert.equal(clampLeanDegrees(90), MAX_AUTO_LEAN_DEG);
  assert.equal(clampLeanDegrees(999), MAX_AUTO_LEAN_DEG);
});

test('resolveAutoRigBones maps all required Spanish bones', () => {
  const rig = makeTestRig();
  assert.ok(rig.hips);
  assert.equal(rig.spines.length, 1);
  assert.equal(rig.chests.length, 1);
  assert.ok(rig.neck);
  assert.ok(rig.head);
  assert.ok(rig.leftArm && rig.rightArm);
  assert.ok(rig.leftForearm && rig.rightForearm);
  assert.ok(rig.leftThigh && rig.rightThigh);
  assert.ok(rig.leftShin && rig.rightShin);
  assert.ok(rig.leftFoot && rig.rightFoot);
});

test('leanForward never exceeds 45 degrees even if higher value is supplied', () => {
  const rig = makeTestRig();
  const runtime = createAutoAnimRuntime();
  const state = {
    ...DEFAULT_AUTO_ANIMATION_STATE,
    leanForward: { active: true, degrees: 80, speed: 2.0 },
  };

  let maxObserved = 0;
  for (let i = 0; i < 200; i++) {
    const frame = stepAutoAnimation(rig, state, runtime, 0.03);
    assert.ok(frame.effectiveLeanDeg <= 45 + 1e-6, `Exceeded 45°: ${frame.effectiveLeanDeg}`);
    maxObserved = Math.max(maxObserved, frame.effectiveLeanDeg);
  }
  assert.ok(maxObserved > 35, `Expected lean to reach near 45°, got ${maxObserved}`);
});

test('seatedLean lowers hips, bends thighs forward and knees back, and returns smoothly when standing up', () => {
  const rig = makeTestRig();
  const runtime = createAutoAnimRuntime();
  const state = {
    ...DEFAULT_AUTO_ANIMATION_STATE,
    seatedLean: { active: true, degrees: 60, speed: 1.5 },
  };

  let frame = stepAutoAnimation(rig, state, runtime, 0.03);
  for (let i = 0; i < 120; i++) {
    frame = stepAutoAnimation(rig, state, runtime, 0.03);
    assert.ok(frame.effectiveSeatedLeanDeg <= 45 + 1e-6);
  }

  assert.ok(frame.hipOffsetWorld.y < -0.2, `Expected hip drop, got y=${frame.hipOffsetWorld.y}`);
  const leftThigh = frame.rotationsWorldEuler.get(rig.leftThigh!.id)!;
  const leftShin = frame.rotationsWorldEuler.get(rig.leftShin!.id)!;
  assert.ok(leftThigh.x < -0.5, `Expected thigh pitched forward (-X), got ${leftThigh.x}`);
  assert.ok(leftShin.x > 0.5, `Expected shin bent back (+X), got ${leftShin.x}`);

  // Stand back up
  const standState = { ...state, seatedLean: { ...state.seatedLean, active: false } };
  for (let i = 0; i < 100; i++) {
    frame = stepAutoAnimation(rig, standState, runtime, 0.03);
  }
  assert.equal(frame.isAnimating, false);
  assert.equal(frame.hipOffsetWorld.y, 0);
});

test('walk alternates opposite legs and arms in place without forward drift', () => {
  const rig = makeTestRig();
  const runtime = createAutoAnimRuntime();
  const state = {
    ...DEFAULT_AUTO_ANIMATION_STATE,
    walk: { active: true, speed: 1.2, stride: 1.0 },
  };

  let sawOpposite = false;
  for (let i = 0; i < 100; i++) {
    const frame = stepAutoAnimation(rig, state, runtime, 0.03);
    assert.equal(frame.hipOffsetWorld.z, 0, 'Walking in place must never drift along Z');
    const lThigh = frame.rotationsWorldEuler.get(rig.leftThigh!.id)?.x ?? 0;
    const rThigh = frame.rotationsWorldEuler.get(rig.rightThigh!.id)?.x ?? 0;
    const lArm = frame.rotationsWorldEuler.get(rig.leftArm!.id)?.x ?? 0;
    if (Math.abs(lThigh) > 0.3 && Math.sign(lThigh) === -Math.sign(rThigh) && Math.sign(lArm) === -Math.sign(lThigh)) {
      sawOpposite = true;
    }
  }
  assert.ok(sawOpposite, 'Expected opposite leg and arm swing during walk cycle');
});

test('hipSway moves strictly left/right (never forward/back) and combines cleanly with leanForward', () => {
  const rig = makeTestRig();
  const runtime = createAutoAnimRuntime();
  const state = {
    ...DEFAULT_AUTO_ANIMATION_STATE,
    hipSway: { active: true, amplitude: 1.3, speed: 1.5 },
    leanForward: { active: true, degrees: 30, speed: 1.0 },
  };

  let minX = 0;
  let maxX = 0;
  let maxLean = 0;
  for (let i = 0; i < 150; i++) {
    const frame = stepAutoAnimation(rig, state, runtime, 0.03);
    assert.equal(frame.hipOffsetWorld.z, 0, 'Hip sway must NEVER move forward or backward (Z must be 0)');
    minX = Math.min(minX, frame.hipOffsetWorld.x);
    maxX = Math.max(maxX, frame.hipOffsetWorld.x);
    maxLean = Math.max(maxLean, frame.effectiveLeanDeg);
    assert.ok(frame.effectiveLeanDeg <= 45 + 1e-6);
  }
  assert.ok(minX < -0.1 && maxX > 0.1, `Expected pronounced left/right hip sway, got [${minX}, ${maxX}]`);
  assert.ok(maxLean > 15, `Expected leanForward to combine with hipSway, got ${maxLean}`);
});
