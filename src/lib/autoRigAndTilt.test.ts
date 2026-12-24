import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateAutomaticSkeleton } from './autoRigGenerator';
import {
  applyIndependentBoneTiltDelta,
  applyModelTilt,
  clampTiltDegrees,
} from './independentTilt';
import { collectModelGeometryData } from './skeletonFit';

function buildUnriggedHumanoid(rotateY = 0): THREE.Group {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();

  const addPart = (name: string, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.name = name;
    m.position.set(x, y, z);
    root.add(m);
  };

  // Torso, cabeza y visor frontal (+Z)
  addPart('Torso', 0.36, 0.56, 0.22, 0, 1.24, 0);
  addPart('Cabeza', 0.22, 0.26, 0.22, 0, 1.72, 0);
  addPart('Visor', 0.16, 0.06, 0.06, 0, 1.74, 0.12);
  // Brazos y manos
  addPart('BrazoIzq', 0.12, 0.52, 0.12, 0.28, 1.22, 0);
  addPart('BrazoDer', 0.12, 0.52, 0.12, -0.28, 1.22, 0);
  addPart('ManoIzq', 0.09, 0.12, 0.12, 0.30, 0.89, 0);
  addPart('ManoDer', 0.09, 0.12, 0.12, -0.30, 0.89, 0);
  // Piernas y pies hacia +Z
  addPart('PiernaIzq', 0.14, 0.84, 0.14, 0.10, 0.46, 0);
  addPart('PiernaDer', 0.14, 0.84, 0.14, -0.10, 0.46, 0);
  addPart('PieIzq', 0.12, 0.07, 0.24, 0.10, 0.035, 0.05);
  addPart('PieDer', 0.12, 0.07, 0.24, -0.10, 0.035, 0.05);

  if (rotateY !== 0) {
    root.rotation.y = rotateY;
  }
  root.updateMatrixWorld(true);
  return root;
}

test('generateAutomaticSkeleton creates all required Spanish bones including jaw and 10 fingers inside mesh bounds', () => {
  const model = buildUnriggedHumanoid(Math.PI); // empieza mirando hacia -Z
  const result = generateAutomaticSkeleton(model);

  const names = new Set(result.bones.map((b) => b.name));
  const required = [
    'Cadera', 'Columna', 'Pecho', 'Cuello', 'Cabeza', 'Mandíbula',
    'HombroIzq', 'BrazoIzq', 'AntebrazoIzq', 'ManoIzq',
    'PulgarIzq', 'IndiceIzq', 'MedioIzq', 'AnularIzq', 'MeniqueIzq',
    'HombroDer', 'BrazoDer', 'AntebrazoDer', 'ManoDer',
    'PulgarDer', 'IndiceDer', 'MedioDer', 'AnularDer', 'MeniqueDer',
    'MusloIzq', 'PiernaIzq', 'PieIzq',
    'MusloDer', 'PiernaDer', 'PieDer',
  ];
  for (const boneName of required) {
    assert.ok(names.has(boneName), `Falta hueso obligatorio: ${boneName}`);
  }
  assert.equal(result.report.autoCreated, true);
  assert.ok(result.convertedMeshesCount > 0, 'Debe convertir mallas regulares a SkinnedMesh');
  assert.equal(Math.abs(result.report.rotatedDegrees), 180, 'Debe girar modelo -Z hacia +Z');

  // Verificar que todos los huesos estén dentro del volumen real del modelo
  model.updateMatrixWorld(true);
  const geom = collectModelGeometryData(model);
  const expanded = geom.box.clone().expandByScalar(0.01);
  for (const b of result.bones) {
    const wp = new THREE.Vector3();
    b.getWorldPosition(wp);
    assert.ok(
      expanded.containsPoint(wp),
      `Hueso ${b.name} fuera de los límites reales: ${wp.toArray().join(', ')}`
    );
  }

  // Verificar que las mallas convertidas tengan skinWeight normalizados a 1.0
  let skinnedCount = 0;
  model.traverse((obj) => {
    const sk = obj as THREE.SkinnedMesh;
    if (!sk.isSkinnedMesh) return;
    skinnedCount++;
    const w = sk.geometry.attributes.skinWeight as THREE.BufferAttribute;
    assert.ok(w && w.count > 0);
    for (let i = 0; i < w.count; i++) {
      const sum = w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i);
      assert.ok(Math.abs(sum - 1.0) < 0.01, `Peso no normalizado en ${sk.name}[${i}]: ${sum}`);
    }
  });
  assert.ok(skinnedCount > 0);
});

test('applyModelTilt and applyIndependentBoneTiltDelta operate simultaneously without moving child bones', () => {
  const pivot = new THREE.Group();
  const root = new THREE.Group();
  pivot.add(root);

  const hips = new THREE.Bone();
  hips.name = 'Cadera';
  hips.position.set(0, 1.0, 0);
  const chest = new THREE.Bone();
  chest.name = 'Pecho';
  chest.position.set(0, 0.35, 0);
  const neck = new THREE.Bone();
  neck.name = 'Cuello';
  neck.position.set(0, 0.3, 0);
  const leftArm = new THREE.Bone();
  leftArm.name = 'BrazoIzq';
  leftArm.position.set(0.25, 0.25, 0);

  hips.add(chest);
  chest.add(neck);
  chest.add(leftArm);
  root.add(hips);
  const boneSet = new Set([hips, chest, neck, leftArm]);

  pivot.updateMatrixWorld(true);

  const readLocalToPivot = (obj: THREE.Object3D) => {
    const inv = pivot.matrixWorld.clone().invert();
    const mat = new THREE.Matrix4().multiplyMatrices(inv, obj.matrixWorld);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    mat.decompose(p, q, s);
    return { p, q };
  };

  const neckBefore = readLocalToPivot(neck);
  const armBefore = readLocalToPivot(leftArm);
  const hipsBefore = readLocalToPivot(hips);

  // 1) Inclinar el modelo completo 25° hacia enfrente
  applyModelTilt(pivot, 25);
  assert.ok(Math.abs(pivot.rotation.x - THREE.MathUtils.degToRad(25)) < 1e-4);
  // Verificar que los huesos NO cambiaron su pose local dentro del modelo
  assert.ok(readLocalToPivot(chest).q.angleTo(new THREE.Quaternion()) < 1e-4);

  // 2) Inclinar SOLO Pecho +35° mientras el modelo sigue inclinado 25°
  applyIndependentBoneTiltDelta(chest, pivot, 35, boneSet);

  const neckAfter = readLocalToPivot(neck);
  const armAfter = readLocalToPivot(leftArm);
  const hipsAfter = readLocalToPivot(hips);
  const chestAfter = readLocalToPivot(chest);

  // Pecho SÍ debe haberse inclinado ~35° dentro del modelo
  assert.ok(
    Math.abs(chestAfter.q.angleTo(new THREE.Quaternion()) - THREE.MathUtils.degToRad(35)) < 1e-3,
    'Pecho debe inclinarse ~35°'
  );
  // Cuello, BrazoIzq y Cadera NO deben haberse movido ni rotado respecto al modelo
  assert.ok(neckAfter.p.distanceTo(neckBefore.p) < 1e-4, 'Cuello no debe desplazarse');
  assert.ok(neckAfter.q.angleTo(neckBefore.q) < 1e-4, 'Cuello no debe rotar');
  assert.ok(armAfter.p.distanceTo(armBefore.p) < 1e-4, 'BrazoIzq no debe desplazarse');
  assert.ok(armAfter.q.angleTo(armBefore.q) < 1e-4, 'BrazoIzq no debe rotar');
  assert.ok(hipsAfter.p.distanceTo(hipsBefore.p) < 1e-4, 'Cadera no debe desplazarse');
  assert.ok(hipsAfter.q.angleTo(hipsBefore.q) < 1e-4, 'Cadera no debe rotar');

  // 3) Regresar Pecho a 0° manteniendo el modelo en 25°
  applyIndependentBoneTiltDelta(chest, pivot, -35, boneSet);
  assert.ok(readLocalToPivot(chest).q.angleTo(new THREE.Quaternion()) < 1e-4);
  assert.ok(Math.abs(pivot.rotation.x - THREE.MathUtils.degToRad(25)) < 1e-4);

  // 4) Regresar el modelo completo a 0°
  applyModelTilt(pivot, 0);
  assert.equal(pivot.rotation.x, 0);
  assert.equal(clampTiltDegrees(140), 90);
  assert.equal(clampTiltDegrees(-140), -90);
});
