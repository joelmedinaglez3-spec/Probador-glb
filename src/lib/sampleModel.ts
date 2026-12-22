import * as THREE from 'three';

export interface SampleModelBundle {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
  name: string;
}

/**
 * Crea un maniquí articulado procedural con huesos reales (THREE.Bone),
 * materiales PBR contrastados y dos clips de animación reales (AnimationClip)
 * para probar la herramienta de inmediato antes de cargar un .glb propio.
 */
export function createSampleRiggedModel(): SampleModelBundle {
  const root = new THREE.Group();
  root.name = 'ManiquiPrueba';

  // Materiales PBR con contraste de rugosidad y metalicidad
  const armorMat = new THREE.MeshStandardMaterial({
    color: 0x3b4454,
    roughness: 0.62,
    metalness: 0.18,
  });

  const secondaryMat = new THREE.MeshStandardMaterial({
    color: 0x262d38,
    roughness: 0.72,
    metalness: 0.1,
  });

  const jointMat = new THREE.MeshStandardMaterial({
    color: 0x9aa6b5,
    roughness: 0.26,
    metalness: 0.88,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xe5a93b,
    roughness: 0.28,
    metalness: 0.55,
    emissive: 0x5c3e08,
    emissiveIntensity: 0.55,
  });

  const makeMesh = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    name: string
  ) => {
    const m = new THREE.Mesh(geometry, material);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  // Jerarquía real de huesos (THREE.Bone)
  const cadera = new THREE.Bone();
  cadera.name = 'Cadera';
  cadera.position.set(0, 0.98, 0);

  const columna = new THREE.Bone();
  columna.name = 'Columna';
  columna.position.set(0, 0.14, 0);
  cadera.add(columna);

  const pecho = new THREE.Bone();
  pecho.name = 'Pecho';
  pecho.position.set(0, 0.24, 0);
  columna.add(pecho);

  const cuello = new THREE.Bone();
  cuello.name = 'Cuello';
  cuello.position.set(0, 0.22, 0);
  pecho.add(cuello);

  const cabeza = new THREE.Bone();
  cabeza.name = 'Cabeza';
  cabeza.position.set(0, 0.1, 0);
  cuello.add(cabeza);

  // Brazo izquierdo (+X)
  const hombroIzq = new THREE.Bone();
  hombroIzq.name = 'HombroIzq';
  hombroIzq.position.set(0.14, 0.14, 0);
  pecho.add(hombroIzq);

  const brazoIzq = new THREE.Bone();
  brazoIzq.name = 'BrazoIzq';
  brazoIzq.position.set(0.11, 0, 0);
  hombroIzq.add(brazoIzq);

  const antebrazoIzq = new THREE.Bone();
  antebrazoIzq.name = 'AntebrazoIzq';
  antebrazoIzq.position.set(0, -0.29, 0);
  brazoIzq.add(antebrazoIzq);

  const manoIzq = new THREE.Bone();
  manoIzq.name = 'ManoIzq';
  manoIzq.position.set(0, -0.27, 0);
  antebrazoIzq.add(manoIzq);

  // Brazo derecho (-X)
  const hombroDer = new THREE.Bone();
  hombroDer.name = 'HombroDer';
  hombroDer.position.set(-0.14, 0.14, 0);
  pecho.add(hombroDer);

  const brazoDer = new THREE.Bone();
  brazoDer.name = 'BrazoDer';
  brazoDer.position.set(-0.11, 0, 0);
  hombroDer.add(brazoDer);

  const antebrazoDer = new THREE.Bone();
  antebrazoDer.name = 'AntebrazoDer';
  antebrazoDer.position.set(0, -0.29, 0);
  brazoDer.add(antebrazoDer);

  const manoDer = new THREE.Bone();
  manoDer.name = 'ManoDer';
  manoDer.position.set(0, -0.27, 0);
  antebrazoDer.add(manoDer);

  // Pierna izquierda (+X)
  const musloIzq = new THREE.Bone();
  musloIzq.name = 'MusloIzq';
  musloIzq.position.set(0.115, -0.06, 0);
  cadera.add(musloIzq);

  const piernaIzq = new THREE.Bone();
  piernaIzq.name = 'PiernaIzq';
  piernaIzq.position.set(0, -0.44, 0);
  musloIzq.add(piernaIzq);

  const pieIzq = new THREE.Bone();
  pieIzq.name = 'PieIzq';
  pieIzq.position.set(0, -0.43, 0);
  piernaIzq.add(pieIzq);

  // Pierna derecha (-X)
  const musloDer = new THREE.Bone();
  musloDer.name = 'MusloDer';
  musloDer.position.set(-0.115, -0.06, 0);
  cadera.add(musloDer);

  const piernaDer = new THREE.Bone();
  piernaDer.name = 'PiernaDer';
  piernaDer.position.set(0, -0.44, 0);
  musloDer.add(piernaDer);

  const pieDer = new THREE.Bone();
  pieDer.name = 'PieDer';
  pieDer.position.set(0, -0.43, 0);
  piernaDer.add(pieDer);

  // Geometrías compuestas acopladas a cada hueso
  const pelvisGeo = new THREE.CylinderGeometry(0.155, 0.125, 0.15, 16);
  const pelvisMesh = makeMesh(pelvisGeo, secondaryMat, 'PelvisMesh');
  pelvisMesh.scale.set(1.12, 1, 0.78);
  cadera.add(pelvisMesh);

  const waistRing = makeMesh(
    new THREE.TorusGeometry(0.11, 0.018, 10, 24),
    jointMat,
    'CinturaAnillo'
  );
  waistRing.rotation.x = Math.PI / 2;
  waistRing.position.set(0, 0.075, 0);
  cadera.add(waistRing);

  const abdomenMesh = makeMesh(
    new THREE.CylinderGeometry(0.125, 0.11, 0.22, 16),
    secondaryMat,
    'AbdomenMesh'
  );
  abdomenMesh.position.set(0, 0.1, 0);
  abdomenMesh.scale.set(1.12, 1, 0.74);
  columna.add(abdomenMesh);

  const chestMesh = makeMesh(
    new THREE.BoxGeometry(0.36, 0.27, 0.21),
    armorMat,
    'TorsoMesh'
  );
  chestMesh.position.set(0, 0.09, 0);
  pecho.add(chestMesh);

  const chestPlate = makeMesh(
    new THREE.BoxGeometry(0.26, 0.14, 0.04),
    secondaryMat,
    'PlacaPecho'
  );
  chestPlate.position.set(0, 0.11, 0.105);
  pecho.add(chestPlate);

  const chestAccent = makeMesh(
    new THREE.BoxGeometry(0.09, 0.025, 0.02),
    accentMat,
    'InsigniaPecho'
  );
  chestAccent.position.set(0, 0.12, 0.125);
  pecho.add(chestAccent);

  const neckMesh = makeMesh(
    new THREE.CylinderGeometry(0.048, 0.058, 0.11, 14),
    jointMat,
    'CuelloMesh'
  );
  neckMesh.position.set(0, 0.05, 0);
  cuello.add(neckMesh);

  const headMesh = makeMesh(
    new THREE.SphereGeometry(0.125, 22, 18),
    armorMat,
    'CabezaMesh'
  );
  headMesh.position.set(0, 0.115, 0);
  headMesh.scale.set(0.88, 1.06, 0.96);
  cabeza.add(headMesh);

  const visorMesh = makeMesh(
    new THREE.BoxGeometry(0.165, 0.048, 0.06),
    accentMat,
    'VisorMesh'
  );
  visorMesh.position.set(0, 0.125, 0.095);
  cabeza.add(visorMesh);

  const earGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.024, 14);
  const earL = makeMesh(earGeo, jointMat, 'SensorIzq');
  earL.rotation.z = Math.PI / 2;
  earL.position.set(0.11, 0.12, 0);
  cabeza.add(earL);
  const earR = makeMesh(earGeo, jointMat, 'SensorDer');
  earR.rotation.z = Math.PI / 2;
  earR.position.set(-0.11, 0.12, 0);
  cabeza.add(earR);

  // Función auxiliar para brazos y piernas simétricos
  const buildArm = (
    shoulder: THREE.Bone,
    upper: THREE.Bone,
    fore: THREE.Bone,
    hand: THREE.Bone,
    side: 'Izq' | 'Der'
  ) => {
    const clavicle = makeMesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.11, 12),
      jointMat,
      `Clavicula${side}`
    );
    clavicle.rotation.z = Math.PI / 2;
    clavicle.position.set(side === 'Izq' ? 0.045 : -0.045, 0, 0);
    shoulder.add(clavicle);

    const shoulderCap = makeMesh(
      new THREE.SphereGeometry(0.062, 16, 14),
      jointMat,
      `ArtHombro${side}`
    );
    upper.add(shoulderCap);

    const upperArm = makeMesh(
      new THREE.CapsuleGeometry(0.048, 0.18, 8, 14),
      armorMat,
      `BrazoMesh${side}`
    );
    upperArm.position.set(0, -0.145, 0);
    upper.add(upperArm);

    const elbowJoint = makeMesh(
      new THREE.SphereGeometry(0.044, 14, 12),
      jointMat,
      `Codo${side}`
    );
    fore.add(elbowJoint);

    const foreArm = makeMesh(
      new THREE.CapsuleGeometry(0.04, 0.17, 8, 14),
      secondaryMat,
      `AntebrazoMesh${side}`
    );
    foreArm.position.set(0, -0.135, 0);
    fore.add(foreArm);

    const wristRing = makeMesh(
      new THREE.CylinderGeometry(0.032, 0.032, 0.03, 12),
      jointMat,
      `Muneca${side}`
    );
    hand.add(wristRing);

    const palm = makeMesh(
      new THREE.BoxGeometry(0.055, 0.095, 0.085),
      armorMat,
      `ManoMesh${side}`
    );
    palm.position.set(0, -0.055, 0.01);
    hand.add(palm);
  };

  buildArm(hombroIzq, brazoIzq, antebrazoIzq, manoIzq, 'Izq');
  buildArm(hombroDer, brazoDer, antebrazoDer, manoDer, 'Der');

  const buildLeg = (
    thigh: THREE.Bone,
    shin: THREE.Bone,
    foot: THREE.Bone,
    side: 'Izq' | 'Der'
  ) => {
    const hipJoint = makeMesh(
      new THREE.SphereGeometry(0.064, 16, 14),
      jointMat,
      `ArtCadera${side}`
    );
    thigh.add(hipJoint);

    const thighMesh = makeMesh(
      new THREE.CapsuleGeometry(0.072, 0.27, 8, 16),
      armorMat,
      `MusloMesh${side}`
    );
    thighMesh.position.set(0, -0.22, 0);
    thigh.add(thighMesh);

    const kneeJoint = makeMesh(
      new THREE.SphereGeometry(0.056, 14, 12),
      jointMat,
      `Rodilla${side}`
    );
    shin.add(kneeJoint);

    const shinMesh = makeMesh(
      new THREE.CapsuleGeometry(0.058, 0.27, 8, 16),
      secondaryMat,
      `PiernaMesh${side}`
    );
    shinMesh.position.set(0, -0.215, 0);
    shin.add(shinMesh);

    const ankleJoint = makeMesh(
      new THREE.SphereGeometry(0.04, 12, 10),
      jointMat,
      `Tobillo${side}`
    );
    foot.add(ankleJoint);

    const footMesh = makeMesh(
      new THREE.BoxGeometry(0.11, 0.065, 0.23),
      armorMat,
      `PieMesh${side}`
    );
    footMesh.position.set(0, -0.04, 0.06);
    foot.add(footMesh);
  };

  buildLeg(musloIzq, piernaIzq, pieIzq, 'Izq');
  buildLeg(musloDer, piernaDer, pieDer, 'Der');

  // Posición inicial relajada para el brazo izquierdo/derecho
  brazoIzq.rotation.z = 0.08;
  brazoDer.rotation.z = -0.08;

  root.add(cadera);
  root.updateMatrixWorld(true);

  // Crear un AnimationClip real: "Respirar"
  const q = new THREE.Quaternion();
  const qTrack = (boneName: string, times: number[], eulers: [number, number, number][]) => {
    const values: number[] = [];
    for (const [x, y, z] of eulers) {
      q.setFromEuler(new THREE.Euler(x, y, z, 'XYZ'));
      values.push(q.x, q.y, q.z, q.w);
    }
    return new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values);
  };

  const respirarClip = new THREE.AnimationClip('Respirar', 3.6, [
    qTrack('Columna', [0, 1.8, 3.6], [
      [0, 0, 0],
      [-0.045, 0, 0],
      [0, 0, 0],
    ]),
    qTrack('Pecho', [0, 1.8, 3.6], [
      [0, 0, 0],
      [-0.06, 0, 0],
      [0, 0, 0],
    ]),
    qTrack('Cabeza', [0, 1.2, 2.4, 3.6], [
      [0.02, 0, 0],
      [-0.03, 0.14, 0.03],
      [-0.02, -0.1, -0.02],
      [0.02, 0, 0],
    ]),
    qTrack('BrazoIzq', [0, 1.8, 3.6], [
      [0.02, 0, 0.08],
      [-0.03, 0, 0.13],
      [0.02, 0, 0.08],
    ]),
    qTrack('BrazoDer', [0, 1.8, 3.6], [
      [0.02, 0, -0.08],
      [-0.03, 0, -0.13],
      [0.02, 0, -0.08],
    ]),
    qTrack('AntebrazoIzq', [0, 1.8, 3.6], [
      [-0.12, 0, 0],
      [-0.2, 0, 0],
      [-0.12, 0, 0],
    ]),
    qTrack('AntebrazoDer', [0, 1.8, 3.6], [
      [-0.12, 0, 0],
      [-0.2, 0, 0],
      [-0.12, 0, 0],
    ]),
  ]);

  const saludarClip = new THREE.AnimationClip('Saludar', 3.0, [
    qTrack('Pecho', [0, 0.6, 1.5, 2.4, 3.0], [
      [0, 0, 0],
      [0, 0.12, 0.06],
      [0, 0.15, 0.09],
      [0, 0.12, 0.06],
      [0, 0, 0],
    ]),
    qTrack('Cabeza', [0, 0.6, 1.5, 2.4, 3.0], [
      [0, 0, 0],
      [-0.04, 0.15, -0.07],
      [-0.05, 0.18, 0.04],
      [-0.04, 0.15, -0.07],
      [0, 0, 0],
    ]),
    qTrack('BrazoDer', [0, 0.55, 2.35, 3.0], [
      [0, 0, -0.08],
      [-0.15, 0, -2.15],
      [-0.15, 0, -2.15],
      [0, 0, -0.08],
    ]),
    qTrack('AntebrazoDer', [0, 0.55, 0.95, 1.35, 1.75, 2.15, 2.35, 3.0], [
      [-0.08, 0, 0],
      [0, 0, -0.55],
      [0, 0, -1.15],
      [0, 0, -0.35],
      [0, 0, -1.15],
      [0, 0, -0.4],
      [0, 0, -0.55],
      [-0.08, 0, 0],
    ]),
    qTrack('ManoDer', [0, 0.95, 1.35, 1.75, 2.15, 3.0], [
      [0, 0, 0],
      [0, 0, -0.25],
      [0, 0, 0.2],
      [0, 0, -0.25],
      [0, 0, 0.2],
      [0, 0, 0],
    ]),
  ]);

  const caminarClip = new THREE.AnimationClip('Caminar', 1.6, [
    qTrack('MusloIzq', [0, 0.4, 0.8, 1.2, 1.6], [
      [-0.45, 0, 0],
      [0, 0, 0],
      [0.42, 0, 0],
      [0.05, 0, 0],
      [-0.45, 0, 0],
    ]),
    qTrack('PiernaIzq', [0, 0.4, 0.8, 1.2, 1.6], [
      [0.12, 0, 0],
      [0.08, 0, 0],
      [0.45, 0, 0],
      [0.65, 0, 0],
      [0.12, 0, 0],
    ]),
    qTrack('MusloDer', [0, 0.4, 0.8, 1.2, 1.6], [
      [0.42, 0, 0],
      [0.05, 0, 0],
      [-0.45, 0, 0],
      [0, 0, 0],
      [0.42, 0, 0],
    ]),
    qTrack('PiernaDer', [0, 0.4, 0.8, 1.2, 1.6], [
      [0.45, 0, 0],
      [0.65, 0, 0],
      [0.12, 0, 0],
      [0.08, 0, 0],
      [0.45, 0, 0],
    ]),
    qTrack('BrazoIzq', [0, 0.8, 1.6], [
      [0.42, 0, 0.08],
      [-0.42, 0, 0.08],
      [0.42, 0, 0.08],
    ]),
    qTrack('BrazoDer', [0, 0.8, 1.6], [
      [-0.42, 0, -0.08],
      [0.42, 0, -0.08],
      [-0.42, 0, -0.08],
    ]),
    qTrack('AntebrazoIzq', [0, 0.8, 1.6], [
      [-0.2, 0, 0],
      [-0.45, 0, 0],
      [-0.2, 0, 0],
    ]),
    qTrack('AntebrazoDer', [0, 0.8, 1.6], [
      [-0.45, 0, 0],
      [-0.2, 0, 0],
      [-0.45, 0, 0],
    ]),
    qTrack('Columna', [0, 0.4, 0.8, 1.2, 1.6], [
      [0.04, 0.08, 0],
      [0.06, 0, 0],
      [0.04, -0.08, 0],
      [0.06, 0, 0],
      [0.04, 0.08, 0],
    ]),
  ]);

  return {
    scene: root,
    animations: [respirarClip, saludarClip, caminarClip],
    name: 'Maniquí de prueba',
  };
}
