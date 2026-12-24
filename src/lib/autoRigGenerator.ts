import * as THREE from 'three';
import type { SkeletonFitReport } from '../types/rig';
import {
  classifyBoneRole,
  collectModelGeometryData,
  computeAdjustedBoneWorldPositions,
  computeAnatomicalLandmarks,
  computeDistanceSkinWeights,
  detectModelFrontYaw,
  type BoneZoneData,
  type SkinWeightBoneSegment,
} from './skeletonFit';

interface AutoBoneSpec {
  name: string;
  parent: string | null;
}

const AUTO_HUMANOID_SPEC: AutoBoneSpec[] = [
  // Eje central del torso y cabeza
  { name: 'Cadera', parent: null },
  { name: 'Columna', parent: 'Cadera' },
  { name: 'Pecho', parent: 'Columna' },
  { name: 'Cuello', parent: 'Pecho' },
  { name: 'Cabeza', parent: 'Cuello' },
  { name: 'Mandíbula', parent: 'Cabeza' },

  // Brazo izquierdo y mano con 5 dedos
  { name: 'HombroIzq', parent: 'Pecho' },
  { name: 'BrazoIzq', parent: 'HombroIzq' },
  { name: 'AntebrazoIzq', parent: 'BrazoIzq' },
  { name: 'ManoIzq', parent: 'AntebrazoIzq' },
  { name: 'PulgarIzq', parent: 'ManoIzq' },
  { name: 'IndiceIzq', parent: 'ManoIzq' },
  { name: 'MedioIzq', parent: 'ManoIzq' },
  { name: 'AnularIzq', parent: 'ManoIzq' },
  { name: 'MeniqueIzq', parent: 'ManoIzq' },

  // Brazo derecho y mano con 5 dedos
  { name: 'HombroDer', parent: 'Pecho' },
  { name: 'BrazoDer', parent: 'HombroDer' },
  { name: 'AntebrazoDer', parent: 'BrazoDer' },
  { name: 'ManoDer', parent: 'AntebrazoDer' },
  { name: 'PulgarDer', parent: 'ManoDer' },
  { name: 'IndiceDer', parent: 'ManoDer' },
  { name: 'MedioDer', parent: 'ManoDer' },
  { name: 'AnularDer', parent: 'ManoDer' },
  { name: 'MeniqueDer', parent: 'ManoDer' },

  // Piernas
  { name: 'MusloIzq', parent: 'Cadera' },
  { name: 'PiernaIzq', parent: 'MusloIzq' },
  { name: 'PieIzq', parent: 'PiernaIzq' },

  { name: 'MusloDer', parent: 'Cadera' },
  { name: 'PiernaDer', parent: 'MusloDer' },
  { name: 'PieDer', parent: 'PiernaDer' },
];

export interface AutoRigGenerationResult {
  bones: THREE.Bone[];
  report: SkeletonFitReport;
  convertedMeshesCount: number;
  reweightedMeshesCount: number;
}

/**
 * Construye segmentos óseos en espacio mundo para calcular pesos de piel por distancia.
 */
function buildAutoSkeletonSegments(
  bones: THREE.Bone[],
  boneSet: Set<THREE.Bone>
): SkinWeightBoneSegment[] {
  const worldPosByBone = new Map<THREE.Bone, THREE.Vector3>();
  for (const bone of bones) {
    bone.updateWorldMatrix(true, false);
    const wp = new THREE.Vector3();
    bone.getWorldPosition(wp);
    worldPosByBone.set(bone, wp);
  }

  return bones.map((bone, boneIndex) => {
    const start = worldPosByBone.get(bone)!.clone();
    const classified = classifyBoneRole(bone.name || `Hueso_${boneIndex}`);
    const childBones = bone.children.filter(
      (c): c is THREE.Bone => (c as THREE.Bone).isBone && boneSet.has(c as THREE.Bone)
    );
    let end = start.clone();
    if (childBones.length === 1) {
      end = worldPosByBone.get(childBones[0])!.clone();
    } else if (childBones.length > 1) {
      const avg = new THREE.Vector3();
      for (const c of childBones) avg.add(worldPosByBone.get(c)!);
      avg.divideScalar(childBones.length);
      end = start.clone().lerp(avg, 0.72);
    }
    return {
      boneIndex,
      start,
      end,
      role: classified.role,
      side: classified.side,
    };
  });
}

/**
 * Garantiza que un esqueleto generado para una malla sin rig quede dentro del cuerpo
 * incluso cuando los dedos o la mandíbula son finos o asimétricos.
 */
function ensureBoneInsideNearSurface(
  target: THREE.Vector3,
  samples: Float32Array,
  box: THREE.Box3,
  maxAllowedDist: number,
  isFootBone = false
): THREE.Vector3 {
  if (samples.length >= 3) {
    let bestD = Infinity;
    let bx = target.x;
    let by = target.y;
    let bz = target.z;
    for (let i = 0; i < samples.length; i += 3) {
      const dx = samples[i] - target.x;
      const dy = samples[i + 1] - target.y;
      const dz = samples[i + 2] - target.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD) {
        bestD = d2;
        bx = samples[i];
        by = samples[i + 1];
        bz = samples[i + 2];
      }
    }
    if (Math.sqrt(bestD) > maxAllowedDist) {
      target.lerp(new THREE.Vector3(bx, by, bz), 0.78);
    }
  }
  const size = box.getSize(new THREE.Vector3());
  const mx = size.x * 0.014;
  const myBottom = size.y * (isFootBone ? 0.005 : 0.016);
  const myTop = size.y * 0.016;
  const mz = size.z * 0.014;
  target.x = THREE.MathUtils.clamp(target.x, box.min.x + mx, box.max.x - mx);
  target.y = THREE.MathUtils.clamp(target.y, box.min.y + myBottom, box.max.y - myTop);
  target.z = THREE.MathUtils.clamp(target.z, box.min.z + mz, box.max.z - mz);
  return target;
}

/**
 * Genera automáticamente un esqueleto humanoide completo para cualquier modelo GLB sin huesos:
 * 1) Lee vértices reales y detecta el frente.
 * 2) Gira modelo hacia +Z (la cámara), centrado en X/Z y apoyado en y = 0.
 * 3) Crea cadera, columna, pecho, cuello, cabeza, mandíbula, hombros, brazos, antebrazos,
 *    manos con 5 dedos por lado, muslos, piernas y pies dentro de la malla real.
 * 4) Convierte las mallas a SkinnedMesh y asigna pesos de piel normalizados por distancia.
 */
export function generateAutomaticSkeleton(root: THREE.Object3D): AutoRigGenerationResult {
  root.updateMatrixWorld(true);

  // Paso 1: leer vértices reales y detectar el frente del modelo sin esqueleto
  const initialGeom = collectModelGeometryData(root);
  const { yawRad, frontAxisLabel } = detectModelFrontYaw(initialGeom, []);

  // Paso 2: orientar el modelo hacia la cámara (+Z), centrado y con base en y = 0
  if (Math.abs(yawRad) > 0.01) {
    const qRot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    root.quaternion.premultiply(qRot);
    root.updateMatrixWorld(true);
  }
  const alignedPreCenter = collectModelGeometryData(root);
  const preCenter = alignedPreCenter.box.getCenter(new THREE.Vector3());
  root.position.x -= preCenter.x;
  root.position.z -= preCenter.z;
  root.position.y -= alignedPreCenter.box.min.y;
  root.updateMatrixWorld(true);

  // Paso 3: leer geometría alineada y calcular referencias anatómicas
  const geom = collectModelGeometryData(root);
  const lm = computeAnatomicalLandmarks(geom);

  // Construir zonas temporales para reutilizar el posicionamiento anatómico basado en vértices
  const tempZones: BoneZoneData[] = AUTO_HUMANOID_SPEC.map((spec) => {
    const classified = classifyBoneRole(spec.name);
    const sideDir = classified.side === 'left' ? 1 : classified.side === 'right' ? -1 : 0;
    return {
      id: spec.name,
      name: spec.name,
      parentId: spec.parent,
      worldPos: new THREE.Vector3(
        lm.torsoCenterX + sideDir * lm.torsoHalfWidth,
        lm.hipY,
        lm.torsoCenterZ
      ),
      classified,
    };
  });

  const targetWorldPos = computeAdjustedBoneWorldPositions(geom, tempZones);
  const maxSurfaceGap = Math.max(geom.size.y * 0.06, 0.04);

  // Afinar ligeramente la separación de los 5 dedos respecto a cada mano dentro de la malla
  for (const side of ['Izq', 'Der'] as const) {
    const handPos = targetWorldPos.get(`Mano${side}`);
    if (!handPos) continue;
    const fingerNames = [
      `Pulgar${side}`,
      `Indice${side}`,
      `Medio${side}`,
      `Anular${side}`,
      `Menique${side}`,
    ];
    fingerNames.forEach((fname, idx) => {
      const fp = targetWorldPos.get(fname);
      if (!fp) return;
      // Garantizar ligera separación ordenada de pulgar a meñique para poder seleccionarlos
      const spreadZ = (2 - idx) * Math.max(geom.size.z * 0.02, geom.size.y * 0.008);
      const minReach = Math.max(geom.size.y * 0.015, 0.01);
      if (fp.distanceTo(handPos) < minReach) {
        const dirX = side === 'Izq' ? 1 : -1;
        fp.copy(handPos).add(new THREE.Vector3(dirX * minReach, -minReach * 0.35, spreadZ));
      } else {
        fp.z = THREE.MathUtils.lerp(fp.z, handPos.z + spreadZ, 0.28);
      }
      ensureBoneInsideNearSurface(fp, geom.samples, geom.box, maxSurfaceGap);
    });
  }

  // Asegurar que todos los demás huesos queden firmemente dentro de la superficie real
  for (const spec of AUTO_HUMANOID_SPEC) {
    const pos = targetWorldPos.get(spec.name);
    if (!pos) continue;
    const isFoot = spec.name === 'PieIzq' || spec.name === 'PieDer';
    ensureBoneInsideNearSurface(pos, geom.samples, geom.box, maxSurfaceGap, isFoot);
  }

  // Paso 4: crear jerarquía real THREE.Bone respetando matrices mundiales
  const boneByName = new Map<string, THREE.Bone>();
  const bones: THREE.Bone[] = [];

  for (const spec of AUTO_HUMANOID_SPEC) {
    const bone = new THREE.Bone();
    bone.name = spec.name;
    boneByName.set(spec.name, bone);
    bones.push(bone);

    const parentObj: THREE.Object3D = spec.parent ? boneByName.get(spec.parent)! : root;
    parentObj.add(bone);
    parentObj.updateMatrixWorld(true);

    const wp = targetWorldPos.get(spec.name) ?? new THREE.Vector3(lm.torsoCenterX, lm.hipY, lm.torsoCenterZ);
    const localPos = parentObj.worldToLocal(wp.clone());
    bone.position.copy(localPos);
    bone.quaternion.identity();
    bone.scale.set(1, 1, 1);
    bone.updateMatrixWorld(true);
  }

  root.updateMatrixWorld(true);
  const boneSet = new Set(bones);

  // Paso 5: convertir todas las mallas regulares en SkinnedMesh con pesos por distancia
  const regularMeshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh || mesh.userData?.__isRigHelper) {
      return;
    }
    if (!mesh.geometry?.attributes?.position || mesh.geometry.attributes.position.count === 0) {
      return;
    }
    regularMeshes.push(mesh);
  });

  const sharedSkeleton = new THREE.Skeleton(bones);
  sharedSkeleton.calculateInverses();
  const segments = buildAutoSkeletonSegments(bones, boneSet);
  const tmpV = new THREE.Vector3();

  let convertedMeshesCount = 0;
  for (const mesh of regularMeshes) {
    const parent = mesh.parent;
    if (!parent) continue;

    const posAttr = mesh.geometry.attributes.position as
      | THREE.BufferAttribute
      | THREE.InterleavedBufferAttribute;
    const count = posAttr.count;
    const geo = mesh.geometry.clone();

    const worldVerts = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
      worldVerts[i * 3] = tmpV.x;
      worldVerts[i * 3 + 1] = tmpV.y;
      worldVerts[i * 3 + 2] = tmpV.z;
    }

    const { skinIndices, skinWeights } = computeDistanceSkinWeights(worldVerts, segments, lm);
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

    const skinned = new THREE.SkinnedMesh(geo, mesh.material);
    skinned.name = mesh.name || `Malla_${convertedMeshesCount + 1}`;
    skinned.position.copy(mesh.position);
    skinned.quaternion.copy(mesh.quaternion);
    skinned.scale.copy(mesh.scale);
    skinned.castShadow = mesh.castShadow;
    skinned.receiveShadow = mesh.receiveShadow;
    skinned.userData = { ...mesh.userData };
    skinned.updateMatrixWorld(true);

    // Conservar posibles hijos no-mesh
    const savedChildren = [...mesh.children];
    for (const child of savedChildren) {
      skinned.add(child);
    }

    parent.add(skinned);
    parent.remove(mesh);
    skinned.updateMatrixWorld(true);
    skinned.bind(sharedSkeleton, skinned.matrixWorld);
    convertedMeshesCount++;
  }

  // Asegurar que las matrices inversas de enlace queden exactamente en pose de reposo
  sharedSkeleton.calculateInverses();
  sharedSkeleton.update();

  return {
    bones,
    convertedMeshesCount,
    reweightedMeshesCount: convertedMeshesCount,
    report: {
      dimensions: geom.dimensions,
      rotatedDegrees: Math.round(THREE.MathUtils.radToDeg(yawRad)),
      frontAxisLabel,
      adjustedBones: bones.length,
      reweightedMeshes: convertedMeshesCount,
      convertedMeshes: convertedMeshesCount,
      autoCreated: true,
    },
  };
}
