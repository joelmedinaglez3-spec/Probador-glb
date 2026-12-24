import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createSampleRiggedModel } from './sampleModel';
import { generateAutomaticSkeleton } from './autoRigGenerator';
import {
  collectModelGeometryData,
  moveBoneToWorldPositionPreserveMeshes,
  recalculateModelSkinWeights,
} from './skeletonFit';
import {
  discoverModelRig,
  fitModelToStage,
  hasProbadorExportedMarker,
  restoreExportedBoneNodes,
} from './threeUtils';

class NodeFileReader {
  result: ArrayBuffer | null = null;
  onload: ((ev: { target: NodeFileReader }) => void) | null = null;
  onloadend: ((ev: { target: NodeFileReader }) => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;

  readAsArrayBuffer(blob: Blob): void {
    blob
      .arrayBuffer()
      .then((buf) => {
        this.result = buf;
        this.onload?.({ target: this });
        this.onloadend?.({ target: this });
      })
      .catch((err) => this.onerror?.(err));
  }
}

async function roundTripGLB(
  root: THREE.Object3D,
  animations: THREE.AnimationClip[] = []
): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> {
  const prevFR = (globalThis as Record<string, unknown>).FileReader;
  (globalThis as Record<string, unknown>).FileReader = NodeFileReader;
  try {
    const exporter = new GLTFExporter();
    const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        root,
        (res) => resolve(res as ArrayBuffer),
        reject,
        { binary: true, animations, onlyVisible: false }
      );
    });
    const loader = new GLTFLoader();
    return await new Promise((resolve, reject) => {
      loader.parse(buf, '', resolve, reject);
    });
  } finally {
    if (prevFR === undefined) {
      delete (globalThis as Record<string, unknown>).FileReader;
    } else {
      (globalThis as Record<string, unknown>).FileReader = prevFR;
    }
  }
}

test('sample mannequin preserves all 19 bones and moved ManoIzq across GLB round-trip', async () => {
  const sample = createSampleRiggedModel();
  fitModelToStage(sample.scene);
  const rigBefore = discoverModelRig(sample.scene);
  assert.equal(rigBefore.bones.length, 19);

  const mano = rigBefore.bones.find((b) => b.name === 'ManoIzq');
  assert.ok(mano, 'ManoIzq must exist in sample model');

  const wpOrig = mano.getWorldPosition(new THREE.Vector3());
  const target = wpOrig.clone().add(new THREE.Vector3(0.42, 0.28, -0.17));
  moveBoneToWorldPositionPreserveMeshes(mano, target, new Set(rigBefore.bones));
  mano.rotateX(-0.35);
  sample.scene.updateMatrixWorld(true);

  const movedLocalPos = mano.position.clone();
  const movedWorldPos = mano.getWorldPosition(new THREE.Vector3());
  const movedQuat = mano.quaternion.clone();

  for (const b of rigBefore.bones) {
    b.userData.__probadorBone = true;
  }

  const loaded = await roundTripGLB(sample.scene, sample.animations);
  fitModelToStage(loaded.scene);
  const restoredCount = restoreExportedBoneNodes(loaded.scene);
  assert.equal(restoredCount, 19);

  const rigAfter = discoverModelRig(loaded.scene);
  assert.equal(rigAfter.bones.length, rigBefore.bones.length);

  const manoAfter = rigAfter.bones.find((b) => b.name === 'ManoIzq');
  assert.ok(manoAfter, 'ManoIzq must remain a real THREE.Bone after reload');
  assert.equal(manoAfter.isBone, true);

  const afterLocalPos = manoAfter.position.clone();
  const afterWorldPos = manoAfter.getWorldPosition(new THREE.Vector3());
  const afterQuat = manoAfter.quaternion.clone();

  assert.ok(
    movedLocalPos.distanceTo(afterLocalPos) < 1e-5,
    `local diff too large: ${movedLocalPos.distanceTo(afterLocalPos)}`
  );
  assert.ok(
    movedWorldPos.distanceTo(afterWorldPos) < 1e-5,
    `world diff too large: ${movedWorldPos.distanceTo(afterWorldPos)}`
  );
  assert.ok(
    Math.abs(movedQuat.dot(afterQuat)) > 0.999999,
    `quat mismatch: dot=${movedQuat.dot(afterQuat)}`
  );

  // Confirm animation clips still bind to the restored bones
  assert.equal(loaded.animations.length, 3);
  const mixer = new THREE.AnimationMixer(loaded.scene);
  const action = mixer.clipAction(loaded.animations[0]);
  action.play();
  mixer.update(0.9);
  loaded.scene.updateMatrixWorld(true);
  // ManoIzq position should remain unchanged because Respirar animates quaternion only
  assert.ok(manoAfter.position.distanceTo(movedLocalPos) < 1e-5);
});

test('skinned humanoid preserves all 30 bones and moved ManoIzq across GLB round-trip', async () => {
  const root = new THREE.Group();
  const addPart = (name: string, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial());
    m.name = name;
    m.position.set(x, y, z);
    root.add(m);
  };
  addPart('Torso', 0.36, 0.5, 0.2, 0, 1.15, 0);
  addPart('Head', 0.2, 0.24, 0.2, 0, 1.56, 0);
  addPart('ArmL', 0.1, 0.52, 0.1, 0.25, 1.15, 0);
  addPart('ArmR', 0.1, 0.52, 0.1, -0.25, 1.15, 0);
  addPart('HandL', 0.09, 0.12, 0.12, 0.3, 0.89, 0);
  addPart('HandR', 0.09, 0.12, 0.12, -0.3, 0.89, 0);
  addPart('LegL', 0.12, 0.88, 0.14, 0.1, 0.44, 0);
  addPart('LegR', 0.12, 0.88, 0.14, -0.1, 0.44, 0);

  fitModelToStage(root);
  generateAutomaticSkeleton(root);
  const rigBefore = discoverModelRig(root);
  assert.ok(rigBefore.bones.length >= 20);

  const mano = rigBefore.bones.find((b) => b.name === 'ManoIzq');
  assert.ok(mano, 'ManoIzq must exist in skinned humanoid');

  const target = mano.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0.35, 0.2, 0.15));
  moveBoneToWorldPositionPreserveMeshes(mano, target, new Set(rigBefore.bones));
  root.updateMatrixWorld(true);
  recalculateModelSkinWeights(root, rigBefore.bones, rigBefore.boneToId);

  const movedLocalPos = mano.position.clone();
  const movedWorldPos = mano.getWorldPosition(new THREE.Vector3());

  for (const b of rigBefore.bones) {
    b.userData.__probadorBone = true;
  }

  const loaded = await roundTripGLB(root);
  fitModelToStage(loaded.scene);
  restoreExportedBoneNodes(loaded.scene);
  const rigAfter = discoverModelRig(loaded.scene);
  assert.equal(rigAfter.bones.length, rigBefore.bones.length);

  const manoAfter = rigAfter.bones.find((b) => b.name === 'ManoIzq');
  assert.ok(manoAfter);
  assert.ok(movedLocalPos.distanceTo(manoAfter.position) < 1e-5);
  assert.ok(movedWorldPos.distanceTo(manoAfter.getWorldPosition(new THREE.Vector3())) < 1e-5);
});

test('real 19-bone SkinnedMesh GLB preserves exact scale, dimensions, and ManoIzq even when arm stretches wide', async () => {
  const root = new THREE.Group();
  root.name = 'RealCharacterRoot';
  const arm = new THREE.Group();
  arm.name = 'Armature';
  arm.scale.setScalar(0.01);
  arm.rotation.x = Math.PI / 2;
  root.add(arm);

  const mkB = (name: string, x: number, y: number, z: number, parent: THREE.Object3D) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  const hips = mkB('Cadera', 0, 0, -98, arm);
  const spine = mkB('Columna', 0, 14, 0, hips);
  const chest = mkB('Pecho', 0, 24, 0, spine);
  const neck = mkB('Cuello', 0, 22, 0, chest);
  const head = mkB('Cabeza', 0, 10, 0, neck);
  const shL = mkB('HombroIzq', 14, 14, 0, chest);
  const uArmL = mkB('BrazoIzq', 11, 0, 0, shL);
  const fArmL = mkB('AntebrazoIzq', 0, -29, 0, uArmL);
  const handL = mkB('ManoIzq', 0, -27, 0, fArmL);
  const shR = mkB('HombroDer', -14, 14, 0, chest);
  const uArmR = mkB('BrazoDer', -11, 0, 0, shR);
  const fArmR = mkB('AntebrazoDer', 0, -29, 0, uArmR);
  const handR = mkB('ManoDer', 0, -27, 0, fArmR);
  const thighL = mkB('MusloIzq', 11, -6, 0, hips);
  const shinL = mkB('PiernaIzq', 0, -44, 0, thighL);
  const footL = mkB('PieIzq', 0, -43, 0, shinL);
  const thighR = mkB('MusloDer', -11, -6, 0, hips);
  const shinR = mkB('PiernaDer', 0, -44, 0, thighR);
  const footR = mkB('PieDer', 0, -43, 0, shinR);
  const all19 = [
    hips, spine, chest, neck, head,
    shL, uArmL, fArmL, handL,
    shR, uArmR, fArmR, handR,
    thighL, shinL, footL,
    thighR, shinR, footR,
  ];

  const geo = new THREE.BoxGeometry(0.4, 1.8, 0.2).toNonIndexed();
  geo.translate(0, 0.9, 0);
  const vc = geo.attributes.position.count;
  const si = new Uint16Array(vc * 4);
  const sw = new Float32Array(vc * 4);
  for (let i = 0; i < vc; i++) {
    if (geo.attributes.position.getX(i) > 0.15) {
      si[i * 4] = 8; // ManoIzq
      sw[i * 4] = 1;
    } else {
      si[i * 4] = 0; // Cadera
      sw[i * 4] = 1;
    }
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  mesh.name = 'RealBody';
  root.add(mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(all19));

  // Initial load scales raw height 1.8 -> 2.0
  fitModelToStage(root);
  const rigBefore = discoverModelRig(root);
  assert.equal(rigBefore.bones.length, 19);

  // Stretch left arm wide so width > height (previously caused fitModelToStage to shrink model on reload!)
  uArmL.rotation.z = Math.PI / 2;
  const mano = rigBefore.bones.find((b) => b.name === 'ManoIzq')!;
  const target = mano.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(2.2, 0.1, 0));
  moveBoneToWorldPositionPreserveMeshes(mano, target, new Set(rigBefore.bones));
  root.updateMatrixWorld(true);

  const dimsBefore = collectModelGeometryData(root).dimensions;
  const wpBefore = mano.getWorldPosition(new THREE.Vector3());
  assert.ok(dimsBefore.width > dimsBefore.height, `Expected deformed width > height, got ${JSON.stringify(dimsBefore)}`);

  // Export with Probador markers
  root.userData.__probadorExported = true;
  for (const b of rigBefore.bones) b.userData.__probadorBone = true;

  const loaded = await roundTripGLB(root);
  restoreExportedBoneNodes(loaded.scene);
  assert.equal(hasProbadorExportedMarker(loaded.scene), true);

  // Skip fitModelToStage just like mountModel does when marker is present
  const rigAfter = discoverModelRig(loaded.scene);
  const dimsAfter = collectModelGeometryData(loaded.scene).dimensions;
  const manoAfter = rigAfter.bones.find((b) => b.name === 'ManoIzq')!;
  const wpAfter = manoAfter.getWorldPosition(new THREE.Vector3());

  assert.equal(rigAfter.bones.length, 19);
  assert.equal(dimsAfter.width, dimsBefore.width);
  assert.equal(dimsAfter.height, dimsBefore.height);
  assert.equal(dimsAfter.depth, dimsBefore.depth);
  assert.ok(wpBefore.distanceTo(wpAfter) < 1e-5, `ManoIzq moved: ${wpBefore.distanceTo(wpAfter)}`);
});

test('19-bone rig where only 6 bones are bound to SkinnedMesh keeps all 19 bones after export/reload', async () => {
  const root = new THREE.Group();
  const arm = new THREE.Group();
  root.add(arm);
  const mkB = (name: string, x: number, y: number, z: number, parent: THREE.Object3D) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  const b1 = mkB('Cadera', 0, 0.98, 0, arm);
  const b2 = mkB('Columna', 0, 0.14, 0, b1);
  const b3 = mkB('Pecho', 0, 0.24, 0, b2);
  const b4 = mkB('Cuello', 0, 0.22, 0, b3);
  const b5 = mkB('Cabeza', 0, 0.1, 0, b4);
  const b6 = mkB('HombroIzq', 0.14, 0.14, 0, b3);
  const b7 = mkB('BrazoIzq', 0.11, 0, 0, b6);
  const b8 = mkB('AntebrazoIzq', 0, -0.29, 0, b7);
  mkB('ManoIzq', 0, -0.27, 0, b8);
  const b10 = mkB('HombroDer', -0.14, 0.14, 0, b3);
  const b11 = mkB('BrazoDer', -0.11, 0, 0, b10);
  const b12 = mkB('AntebrazoDer', 0, -0.29, 0, b11);
  mkB('ManoDer', 0, -0.27, 0, b12);
  const b14 = mkB('MusloIzq', 0.11, -0.06, 0, b1);
  const b15 = mkB('PiernaIzq', 0, -0.44, 0, b14);
  mkB('PieIzq', 0, -0.43, 0, b15);
  const b17 = mkB('MusloDer', -0.11, -0.06, 0, b1);
  const b18 = mkB('PiernaDer', 0, -0.44, 0, b17);
  mkB('PieDer', 0, -0.43, 0, b18);

  const geo = new THREE.BoxGeometry(0.4, 1.8, 0.2).toNonIndexed();
  const vc = geo.attributes.position.count;
  const si = new Uint16Array(vc * 4);
  const sw = new Float32Array(vc * 4);
  for (let i = 0; i < vc; i++) sw[i * 4] = 1;
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  root.add(mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([b1, b2, b3, b4, b5, b6])); // only 6 bound!

  const rigBefore = discoverModelRig(root);
  assert.equal(rigBefore.bones.length, 19);

  root.userData.__probadorExported = true;
  for (const b of rigBefore.bones) b.userData.__probadorBone = true;

  const loaded = await roundTripGLB(root);
  restoreExportedBoneNodes(loaded.scene);
  const rigAfter = discoverModelRig(loaded.scene);
  assert.equal(rigAfter.bones.length, 19);
  assert.ok(rigAfter.bones.find((b) => b.name === 'ManoIzq'));
});
