import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createSampleRiggedModel } from './sampleModel';
import { generateAutomaticSkeleton } from './autoRigGenerator';
import {
  moveBoneToWorldPositionPreserveMeshes,
  recalculateModelSkinWeights,
} from './skeletonFit';
import {
  discoverModelRig,
  fitModelToStage,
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
