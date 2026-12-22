import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  classifyBoneRole,
  collectModelGeometryData,
  computeAdjustedBoneWorldPositions,
  computeAnatomicalLandmarks,
  computeDistanceSkinWeights,
  detectModelFrontYaw,
  fitSkeletonToModel,
  type BoneZoneData,
} from './skeletonFit';

/**
 * Helper: builds a synthetic humanoid composed of boxes with real vertices
 * facing +Z by default (optional Y rotation to test front detection).
 */
function buildHumanoidGroup(rotateY = 0): {
  root: THREE.Group;
  bones: THREE.Bone[];
  boneToId: Map<THREE.Bone, string>;
} {
  const root = new THREE.Group();
  const body = new THREE.Group();

  const addPart = (name: string, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const geo = new THREE.BoxGeometry(w, h, d, 3, 4, 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0x888888 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    body.add(mesh);
  };

  // Torso (0.40 wide, 0.50 tall, 0.22 deep) from y=0.90 to y=1.40
  addPart('Torso', 0.40, 0.50, 0.22, 0, 1.15, 0);
  // Neck
  addPart('Neck', 0.12, 0.10, 0.12, 0, 1.45, 0);
  // Head (y=1.50 to y=1.80)
  addPart('Head', 0.22, 0.30, 0.24, 0, 1.65, 0);
  // Visor / Eyes protruding forward (+Z)
  addPart('EyesVisor', 0.16, 0.05, 0.06, 0, 1.68, 0.12);
  // Left arm (+X) T-pose
  addPart('LeftArm', 0.65, 0.10, 0.10, 0.525, 1.32, 0);
  // Right arm (-X) T-pose
  addPart('RightArm', 0.65, 0.10, 0.10, -0.525, 1.32, 0);
  // Left leg (+X)
  addPart('LeftLeg', 0.16, 0.85, 0.16, 0.12, 0.475, 0);
  // Right leg (-X)
  addPart('RightLeg', 0.16, 0.85, 0.16, -0.12, 0.475, 0);
  // Left foot pointing +Z
  addPart('LeftFoot', 0.14, 0.07, 0.28, 0.12, 0.035, 0.09);
  // Right foot pointing +Z
  addPart('RightFoot', 0.14, 0.07, 0.28, -0.12, 0.035, 0.09);

  body.rotation.y = rotateY;
  root.add(body);

  // Create intentionally FLOATING/MISALIGNED skeleton outside the mesh!
  const makeBone = (name: string, x: number, y: number, z: number, parent?: THREE.Bone) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    if (parent) parent.add(b);
    return b;
  };

  const hips = makeBone('Cadera', 2.0, 2.5, -1.5);
  const spine = makeBone('Columna', 0, 0.4, 0, hips);
  const chest = makeBone('Pecho', 0, 0.4, 0, spine);
  const neck = makeBone('Cuello', 0, 0.3, 0, chest);
  const head = makeBone('Cabeza', 0, 0.2, 0, neck);
  const jaw = makeBone('Mandibula', 0, -0.05, 0.5, head);
  const lipUpper = makeBone('LabioSuperior', 0, 0.02, 0.6, head);
  const tongue = makeBone('Lengua', 0, 0.0, 0.55, head);
  const eyeL = makeBone('OjoIzq', 0.3, 0.1, 0.6, head);
  const eyeR = makeBone('OjoDer', -0.3, 0.1, 0.6, head);
  const shoulderL = makeBone('HombroIzq', 0.4, 0.1, 0.4, chest);
  const armL = makeBone('BrazoIzq', 0.5, 0, 0, shoulderL);
  const foreL = makeBone('AntebrazoIzq', 0.4, 0, 0, armL);
  const handL = makeBone('ManoIzq', 0.4, 0, 0, foreL);
  const indexL = makeBone('DedoIndiceIzq', 0.2, 0, 0, handL);
  const shoulderR = makeBone('HombroDer', -0.4, 0.1, -0.4, chest);
  const armR = makeBone('BrazoDer', -0.5, 0, 0, shoulderR);
  const foreR = makeBone('AntebrazoDer', -0.4, 0, 0, armR);
  const handR = makeBone('ManoDer', -0.4, 0, 0, foreR);
  const thighL = makeBone('MusloIzq', 0.4, -0.4, 0.5, hips);
  const shinL = makeBone('PiernaIzq', 0, -0.5, 0, thighL);
  const footL = makeBone('PieIzq', 0, -0.5, 0, shinL);
  const thighR = makeBone('MusloDer', -0.4, -0.4, -0.5, hips);
  const shinR = makeBone('PiernaDer', 0, -0.5, 0, thighR);
  const footR = makeBone('PieDer', 0, -0.5, 0, shinR);

  root.add(hips);
  root.updateMatrixWorld(true);

  const bones = [
    hips, spine, chest, neck, head, jaw, lipUpper, tongue, eyeL, eyeR,
    shoulderL, armL, foreL, handL, indexL,
    shoulderR, armR, foreR, handR,
    thighL, shinL, footL,
    thighR, shinR, footR,
  ];
  const boneToId = new Map<THREE.Bone, string>();
  bones.forEach((b, i) => boneToId.set(b, `b_${i}_${b.name}`));

  return { root, bones, boneToId };
}

test('classifyBoneRole handles Spanish and English rig names without collisions', () => {
  assert.deepEqual(
    { role: classifyBoneRole('Cadera').role, side: classifyBoneRole('Cadera').side },
    { role: 'hips', side: 'center' }
  );
  assert.deepEqual(
    { role: classifyBoneRole('mixamorig:Hips').role, side: classifyBoneRole('mixamorig:Hips').side },
    { role: 'hips', side: 'center' }
  );
  assert.deepEqual(
    { role: classifyBoneRole('LeftEye').role, side: classifyBoneRole('LeftEye').side },
    { role: 'eye', side: 'left' }
  );
  assert.deepEqual(
    { role: classifyBoneRole('RightElbow').role, side: classifyBoneRole('RightElbow').side },
    { role: 'forearm', side: 'right' }
  );
  assert.deepEqual(
    { role: classifyBoneRole('AntebrazoIzq').role, side: classifyBoneRole('AntebrazoIzq').side },
    { role: 'forearm', side: 'left' }
  );
  assert.deepEqual(
    { role: classifyBoneRole('Mandibula').role, side: classifyBoneRole('Mandibula').side },
    { role: 'jaw', side: 'center' }
  );
  assert.deepEqual(
    { role: classifyBoneRole('LabioSuperior').role, isUpper: classifyBoneRole('LabioSuperior').isUpper },
    { role: 'lip', isUpper: true }
  );
  assert.deepEqual(
    { role: classifyBoneRole('Lengua').role },
    { role: 'tongue' }
  );
  assert.deepEqual(
    { role: classifyBoneRole('DedoPulgarDer').role, side: classifyBoneRole('DedoPulgarDer').side },
    { role: 'finger', side: 'right' }
  );
  assert.deepEqual(
    { role: classifyBoneRole('mixamorig:RightUpLeg').role, side: classifyBoneRole('mixamorig:RightUpLeg').side },
    { role: 'thigh', side: 'right' }
  );
  assert.deepEqual(
    { role: classifyBoneRole('Pie_L').role, side: classifyBoneRole('Pie_L').side },
    { role: 'foot', side: 'left' }
  );
  assert.deepEqual(
    { role: classifyBoneRole('LeftToeBase').role, side: classifyBoneRole('LeftToeBase').side },
    { role: 'toe', side: 'left' }
  );
});

test('collectModelGeometryData reads real width, height, and depth bounds', () => {
  const { root } = buildHumanoidGroup(0);
  const geom = collectModelGeometryData(root);

  // Arms extend from -0.85 to +0.85 => width ~ 1.70
  assert.ok(Math.abs(geom.dimensions.width - 1.7) < 0.05, `Expected width ~1.7, got ${geom.dimensions.width}`);
  // Height from 0 to 1.80
  assert.ok(Math.abs(geom.dimensions.height - 1.8) < 0.05, `Expected height ~1.8, got ${geom.dimensions.height}`);
  // Depth from foot back (-0.05) to foot front (+0.23) => ~0.28
  assert.ok(geom.dimensions.depth >= 0.24 && geom.dimensions.depth <= 0.35, `Unexpected depth ${geom.dimensions.depth}`);
  assert.ok(geom.samples.length > 300);
});

test('detectModelFrontYaw rotates backward (-Z) and sideways (+X) models to face +Z', () => {
  // Facing +Z (0°)
  const front0 = buildHumanoidGroup(0);
  const r0 = detectModelFrontYaw(collectModelGeometryData(front0.root), []);
  assert.equal(Math.round(THREE.MathUtils.radToDeg(r0.yawRad)), 0);

  // Facing -Z (180°)
  const back = buildHumanoidGroup(Math.PI);
  const rBack = detectModelFrontYaw(collectModelGeometryData(back.root), []);
  assert.equal(Math.abs(Math.round(THREE.MathUtils.radToDeg(rBack.yawRad))), 180);

  // Facing +X (+90° rotated around Y) -> needs -90° to face +Z
  const side = buildHumanoidGroup(Math.PI / 2);
  const rSide = detectModelFrontYaw(collectModelGeometryData(side.root), []);
  assert.equal(Math.round(THREE.MathUtils.radToDeg(rSide.yawRad)), -90);
});

test('fitSkeletonToModel pulls every floating bone inside the real mesh bounds and rotates together', () => {
  const { root, bones, boneToId } = buildHumanoidGroup(Math.PI);
  const restPos = new Map<string, THREE.Vector3>();
  const restQ = new Map<string, THREE.Quaternion>();
  const restE = new Map<string, THREE.Euler>();

  const result = fitSkeletonToModel(root, bones, boneToId, restPos, restQ, restE);

  assert.equal(Math.abs(result.report.rotatedDegrees), 180);
  assert.ok(result.adjustedBonesCount >= 15, `Expected many adjusted bones, got ${result.adjustedBonesCount}`);

  const finalGeom = collectModelGeometryData(root);
  const wp = new THREE.Vector3();

  for (const bone of bones) {
    bone.getWorldPosition(wp);
    assert.ok(
      finalGeom.box.containsPoint(wp),
      `Bone ${bone.name} at (${wp.x.toFixed(2)}, ${wp.y.toFixed(2)}, ${wp.z.toFixed(2)}) floated outside box min=(${finalGeom.box.min.x.toFixed(2)},${finalGeom.box.min.y.toFixed(2)},${finalGeom.box.min.z.toFixed(2)}) max=(${finalGeom.box.max.x.toFixed(2)},${finalGeom.box.max.y.toFixed(2)},${finalGeom.box.max.z.toFixed(2)})`
    );
  }

  // Verify torso center axis alignment
  const chest = bones.find((b) => b.name === 'Pecho')!;
  chest.getWorldPosition(wp);
  assert.ok(Math.abs(wp.x) < 0.08, `Chest should sit on center X axis, got ${wp.x}`);

  // Verify left arm is on +X, right arm is on -X after rotation to +Z
  const handL = bones.find((b) => b.name === 'ManoIzq')!;
  const handR = bones.find((b) => b.name === 'ManoDer')!;
  const wpL = new THREE.Vector3();
  const wpR = new THREE.Vector3();
  handL.getWorldPosition(wpL);
  handR.getWorldPosition(wpR);
  assert.ok(wpL.x > 0.35, `Left hand should be on +X, got ${wpL.x}`);
  assert.ok(wpR.x < -0.35, `Right hand should be on -X, got ${wpR.x}`);

  // Verify finger stays right next to its parent hand
  const indexL = bones.find((b) => b.name === 'DedoIndiceIzq')!;
  const wpIdx = new THREE.Vector3();
  indexL.getWorldPosition(wpIdx);
  assert.ok(wpIdx.distanceTo(wpL) < 0.35, `Finger should stay near hand, distance=${wpIdx.distanceTo(wpL)}`);

  // Verify face bones stay in the head band (y >= 1.48)
  for (const faceName of ['Mandibula', 'LabioSuperior', 'Lengua', 'OjoIzq', 'OjoDer']) {
    const fb = bones.find((b) => b.name === faceName)!;
    fb.getWorldPosition(wp);
    assert.ok(wp.y >= 1.48 && wp.y <= 1.8, `Face bone ${faceName} y=${wp.y} out of head zone`);
  }
});

test('computeDistanceSkinWeights isolates left/right sides and normalizes weights to 1.0', () => {
  const { root, bones, boneToId } = buildHumanoidGroup(0);
  const geom = collectModelGeometryData(root);
  const lm = computeAnatomicalLandmarks(geom);

  const zones: BoneZoneData[] = bones.map((b) => {
    const wp = new THREE.Vector3();
    b.getWorldPosition(wp);
    return {
      id: boneToId.get(b)!,
      name: b.name,
      parentId: null,
      worldPos: wp,
      classified: classifyBoneRole(b.name),
    };
  });
  const adjusted = computeAdjustedBoneWorldPositions(geom, zones);

  const segments = bones.map((b, idx) => {
    const p = adjusted.get(boneToId.get(b)!)!;
    const c = classifyBoneRole(b.name);
    return {
      boneIndex: idx,
      start: p,
      end: p,
      role: c.role,
      side: c.side,
    };
  });

  const leftArmBoneIdx = bones.findIndex((b) => b.name === 'AntebrazoIzq');
  const rightArmBoneIdx = bones.findIndex((b) => b.name === 'AntebrazoDer');

  // Test two vertices: one on left forearm (+0.6, 1.32, 0), one on right forearm (-0.6, 1.32, 0)
  const testVerts = new Float32Array([0.6, 1.32, 0, -0.6, 1.32, 0]);
  const { skinIndices, skinWeights } = computeDistanceSkinWeights(testVerts, segments, lm);

  // Sum to 1.0
  const sum0 = skinWeights[0] + skinWeights[1] + skinWeights[2] + skinWeights[3];
  const sum1 = skinWeights[4] + skinWeights[5] + skinWeights[6] + skinWeights[7];
  assert.ok(Math.abs(sum0 - 1) < 1e-4, `Expected weight sum 1, got ${sum0}`);
  assert.ok(Math.abs(sum1 - 1) < 1e-4, `Expected weight sum 1, got ${sum1}`);

  // Left vertex must be dominated by left arm bones (never right arm)
  for (let k = 0; k < 4; k++) {
    if (skinWeights[k] > 0.01) {
      assert.notEqual(skinIndices[k], rightArmBoneIdx, 'Left arm vertex must not be weighted to right arm bone');
    }
  }
  assert.ok(
    [skinIndices[0], skinIndices[1], skinIndices[2], skinIndices[3]].includes(leftArmBoneIdx) ||
      classifyBoneRole(bones[skinIndices[0]].name).side === 'left',
    'Left arm vertex should belong to left arm bone'
  );

  // Right vertex must never receive left arm weight
  for (let k = 0; k < 4; k++) {
    if (skinWeights[4 + k] > 0.01) {
      assert.notEqual(skinIndices[4 + k], leftArmBoneIdx, 'Right arm vertex must not be weighted to left arm bone');
    }
  }
});
