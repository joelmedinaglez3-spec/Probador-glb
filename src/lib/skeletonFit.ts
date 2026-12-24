import * as THREE from 'three';
import type {
  BoneRole,
  BoneSide,
  ClassifiedBone,
  ModelDimensions,
  SkeletonFitReport,
} from '../types/rig';

export interface GeometryBoundsData {
  box: THREE.Box3;
  size: THREE.Vector3;
  center: THREE.Vector3;
  dimensions: ModelDimensions;
  /** Vértices muestreados en espacio mundo (x, y, z consecutivos) */
  samples: Float32Array;
  vertexCount: number;
  meshCount: number;
  /** Nombres/centros de mallas faciales opcionales detectadas (ojo, nariz, visor, etc.) */
  faceMeshHints: Array<{ name: string; center: THREE.Vector3 }>;
}

export interface BoneZoneData {
  id: string;
  name: string;
  parentId: string | null;
  worldPos: THREE.Vector3;
  classified: ClassifiedBone;
}

export interface AnatomicalLandmarks {
  minY: number;
  maxY: number;
  height: number;
  width: number;
  depth: number;
  centerX: number;
  centerZ: number;
  torsoCenterX: number;
  torsoCenterZ: number;
  torsoHalfWidth: number;
  torsoHalfDepth: number;
  leftLegOuterX: number;
  rightLegOuterX: number;
  crotchY: number;
  hipY: number;
  waistY: number;
  chestY: number;
  shoulderY: number;
  neckY: number;
  headMinY: number;
  headMaxY: number;
  headCenterX: number;
  headCenterZ: number;
  headWidth: number;
  headDepth: number;
  headFrontZ: number;
  headBackZ: number;
  armSpanRatio: number;
  armsOutstretched: boolean;
}

export interface FitSkeletonResult {
  report: SkeletonFitReport;
  adjustedBonesCount: number;
  reweightedMeshesCount: number;
  convertedMeshesCount: number;
  rotatedRadians: number;
}

const MAX_SAMPLES = 12000;
const EPS = 1e-5;

function normalizeToken(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^(mixamorig\d*[:_.-]?|armature[:_.-]|def[:_.-]|org[:_.-]|mch[:_.-]|j_bip_[:_.-]?|bip\d*[:_.-]|valvebiped[:_.-]|rig[:_.-])/, '')
    .trim();
}

function detectSide(raw: string, norm: string): BoneSide {
  const s = norm.replace(/[:/\\]/g, '_');

  // Indicadores explícitos en inglés y español (con límites de palabra para no confundir "cadera" o "shoulder")
  if (/(^|[_\s.-])(left|izq|izquierda|izquierdo)([_\s.-]|$|\d)/.test(s)) return 'left';
  if (/(^|[_\s.-])(right|der|derecha|derecho)([_\s.-]|$|\d)/.test(s)) return 'right';
  if (/(left|izquierd)/.test(s) && !/(right|derech)/.test(s)) return 'left';
  if (/(right|derech)/.test(s) && !/(left|izquierd)/.test(s)) return 'right';

  // Sufijos y prefijos cortos comunes (.L, _L, -L, L_, .R, _R, -R, R_)
  const original = raw.trim();
  if (/(^|[_\s.-])[lL]([_\s.-]\d*|$)/.test(original) && !/(^|[_\s.-])[rR]([_\s.-]\d*|$)/.test(original)) {
    return 'left';
  }
  if (/(^|[_\s.-])[rR]([_\s.-]\d*|$)/.test(original) && !/(^|[_\s.-])[lL]([_\s.-]\d*|$)/.test(original)) {
    return 'right';
  }
  // CamelCase tipo ArmL / HandR / ShoulderIzq / MusloDer / OjoDer2
  if (/(Izq|Left)\d*$/.test(original) || /(Arm|Leg|Hand|Foot|Toe|Shoulder|Thigh|Calf|Forearm|Elbow|Knee|Wrist|Eye|Lip|Thumb|Index|Middle|Ring|Pinky)L\d*$/.test(original)) {
    return 'left';
  }
  if (/(Der|Right)\d*$/.test(original) || /(Arm|Leg|Hand|Foot|Toe|Shoulder|Thigh|Calf|Forearm|Elbow|Knee|Wrist|Eye|Lip|Thumb|Index|Middle|Ring|Pinky)R\d*$/.test(original)) {
    return 'right';
  }

  // Mixamo / VRM estilo LeftHand, RightUpLeg
  if (s.startsWith('l_') || s.startsWith('l.')) return 'left';
  if (s.startsWith('r_') || s.startsWith('r.')) return 'right';
  if (/(izq|left)/.test(s) && !/(der|right)/.test(s)) return 'left';
  if (/(derech|right)/.test(s) && !/(izq|left)/.test(s)) return 'right';

  return 'center';
}

function extractTrailingNumber(s: string): number {
  const m = s.match(/(\d+)\s*$/);
  return m ? parseInt(m[1], 10) : 0;
}

/**
 * Clasifica el rol anatómico y lateralidad de un hueso a partir de su nombre
 * (soporta español e inglés: Mixamo, Rigify, VRM, Unreal, Blender y nombres propios).
 */
export function classifyBoneRole(rawName: string): ClassifiedBone {
  const norm = normalizeToken(rawName);
  const compact = norm.replace(/[^a-z0-9]/g, '');
  const side = detectSide(rawName, norm);
  const subIndex = extractTrailingNumber(norm);
  const isUpper = /(upper|sup|superior|top|arriba)/.test(norm);
  const isLower = /(lower|inf|inferior|bottom|abajo)/.test(norm);

  // 1) Cara (antes que brazo/pierna para evitar falsos positivos como eye vs elbow)
  if (/(tongue|lengua)/.test(compact)) {
    return { name: rawName, role: 'tongue', side, subIndex };
  }
  if (/(lip|labio|mouth|boca)/.test(compact)) {
    return { name: rawName, role: 'lip', side, subIndex, isUpper, isLower };
  }
  if (/(jaw|mandibula|chin|barbilla|quijada)/.test(compact)) {
    return { name: rawName, role: 'jaw', side, subIndex };
  }
  if (/(eyeball|eyelid|eyebrow|iris|pupil|parpado|ceja|ojo)/.test(compact) || /(^|[^a-z])eye([^a-z]|$|\d|l|r|ball|lid|brow)/.test(norm) || /eye(left|right|izq|der|l|r|top|bot)?\d*$/.test(compact)) {
    return { name: rawName, role: 'eye', side, subIndex, isUpper, isLower };
  }
  if (/(nose|nariz)/.test(compact)) {
    return { name: rawName, role: 'nose', side, subIndex };
  }

  // 2) Dedos de la mano (antes que mano)
  const isToe = /(toe|dedopie|dedo_pie|punta|ball)/.test(norm) || compact.includes('toe');
  if (isToe && !/(torso|alto)/.test(compact)) {
    return { name: rawName, role: 'toe', side, subIndex };
  }
  if (
    /(finger|dedo|thumb|pulgar|index|indice|middle|medio|ring|anular|pinky|menique|little|metacarp|phalanx|falange)/.test(
      compact
    ) &&
    !compact.includes('spine')
  ) {
    // Distinguir índice 0..4 según tipo de dedo
    let fingerIdx = subIndex;
    if (/(thumb|pulgar)/.test(compact)) fingerIdx = 0;
    else if (/(index|indice)/.test(compact)) fingerIdx = 1;
    else if (/(middle|medio)/.test(compact)) fingerIdx = 2;
    else if (/(ring|anular)/.test(compact)) fingerIdx = 3;
    else if (/(pinky|menique|little)/.test(compact)) fingerIdx = 4;
    return { name: rawName, role: 'finger', side, subIndex: fingerIdx };
  }

  // 3) Raíz / Cadera / Columna / Pecho / Cuello / Cabeza
  if (/^(root|raiz|cpos|global|master|armature|skeleton)$/.test(compact) && side === 'center') {
    return { name: rawName, role: 'root', side: 'center', subIndex };
  }
  if (/(hip|cadera|pelvis|butt|glute)/.test(compact)) {
    // Hip izquierdo/derecho en algunos rigs es el muslo
    if (side !== 'center') {
      return { name: rawName, role: 'thigh', side, subIndex };
    }
    return { name: rawName, role: 'hips', side: 'center', subIndex };
  }
  if (/(upperchest|pechosuperior|chestupper|thorax|torax|ribcage|costilla|chest|pecho|torso|bust|busto)/.test(compact)) {
    return { name: rawName, role: 'chest', side: 'center', subIndex };
  }
  if (/(spine|columna|waist|cintura|abdomen|lumbar|belly|stomach|espalda|back)/.test(compact)) {
    if (subIndex >= 2) {
      return { name: rawName, role: 'chest', side: 'center', subIndex };
    }
    return { name: rawName, role: 'spine', side: 'center', subIndex };
  }
  if (/(neck|cuello)/.test(compact)) {
    return { name: rawName, role: 'neck', side: 'center', subIndex };
  }
  if (/(head|cabeza|skull|craneo|cranium)/.test(compact)) {
    return { name: rawName, role: 'head', side: 'center', subIndex };
  }

  // 4) Extremidades superiores
  if (/(shoulder|hombro|clavicle|clavicula|collar|escapula)/.test(compact)) {
    return { name: rawName, role: 'shoulder', side, subIndex };
  }
  if (/(forearm|antebrazo|lowerarm|elbow|codo|ulna|radius)/.test(compact)) {
    return { name: rawName, role: 'forearm', side, subIndex };
  }
  if (/(hand|mano|wrist|muneca|palm|palma)/.test(compact)) {
    return { name: rawName, role: 'hand', side, subIndex };
  }
  if (/(upperarm|arm|brazo|humerus|humero|bicep|tricep)/.test(compact)) {
    return { name: rawName, role: 'upperArm', side, subIndex };
  }

  // 5) Extremidades inferiores (pierna/shin antes que pie/foot para no confundir "pie" dentro de "pierna")
  if (/(thigh|muslo|upleg|upperleg|femur)/.test(compact)) {
    return { name: rawName, role: 'thigh', side, subIndex };
  }
  if (/(shin|calf|pantorrilla|lowerleg|knee|rodilla|tibia|pierna)/.test(compact)) {
    return { name: rawName, role: 'shin', side, subIndex };
  }
  if (/(foot|ankle|tobillo|heel|talon)/.test(compact) || /(^|[^a-z])pie([^a-z]|$|\d|izq|der|l|r)/.test(norm) || (/pie(izq|der|l|r)?\d*$/.test(compact) && !compact.includes('pierna'))) {
    return { name: rawName, role: 'foot', side, subIndex };
  }
  if (/(leg)/.test(compact)) {
    return { name: rawName, role: 'shin', side, subIndex };
  }

  return { name: rawName, role: 'other', side, subIndex };
}

/**
 * Lee un vértice en espacio mundo considerando deformación real de SkinnedMesh si existe pose activa.
 */
function readMeshWorldVertex(
  mesh: THREE.Mesh,
  posAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  index: number,
  out: THREE.Vector3,
  useSkinnedPose: boolean
): void {
  out.fromBufferAttribute(posAttr, index);
  if (useSkinnedPose) {
    const sk = mesh as THREE.SkinnedMesh;
    if (
      sk.isSkinnedMesh &&
      sk.skeleton &&
      sk.geometry.attributes.skinIndex &&
      sk.geometry.attributes.skinWeight &&
      sk.skeleton.bones.length > 0
    ) {
      try {
        const tmp = out.clone();
        sk.applyBoneTransform(index, tmp);
        if (Number.isFinite(tmp.x) && Number.isFinite(tmp.y) && Number.isFinite(tmp.z)) {
          out.copy(tmp);
        }
      } catch {
        // Fallback seguro al vértice base en reposo si los índices de skin son inválidos
      }
    }
  }
  out.applyMatrix4(mesh.matrixWorld);
}

/**
 * Recopila los límites reales (ancho, alto, profundidad) y una muestra de vértices
 * en espacio mundo leyendo directamente la geometría (y pose real si es SkinnedMesh).
 */
export function collectModelGeometryData(
  root: THREE.Object3D,
  useSkinnedPose = true
): GeometryBoundsData {
  root.updateMatrixWorld(true);

  const box = new THREE.Box3();
  const meshEntries: Array<{
    mesh: THREE.Mesh;
    posAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    count: number;
    hasValidSkin: boolean;
  }> = [];
  const faceMeshHints: Array<{ name: string; center: THREE.Vector3 }> = [];

  let totalVertices = 0;
  const tmpVec = new THREE.Vector3();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if (mesh.userData?.__isRigHelper) return;
    const posAttr = mesh.geometry.attributes.position as
      | THREE.BufferAttribute
      | THREE.InterleavedBufferAttribute
      | undefined;
    if (!posAttr || posAttr.count === 0) return;

    let hasValidSkin = false;
    if (useSkinnedPose) {
      const sk = mesh as THREE.SkinnedMesh;
      if (
        sk.isSkinnedMesh &&
        sk.skeleton &&
        sk.geometry.attributes.skinIndex &&
        sk.geometry.attributes.skinWeight &&
        sk.skeleton.bones.length > 0
      ) {
        sk.skeleton.update();
        hasValidSkin = true;
      }
    }

    meshEntries.push({ mesh, posAttr, count: posAttr.count, hasValidSkin });
    totalVertices += posAttr.count;

    // Expandir Box3 usando vértices reales en espacio mundo
    const mBox = new THREE.Box3();
    for (let i = 0; i < posAttr.count; i++) {
      readMeshWorldVertex(mesh, posAttr, i, tmpVec, hasValidSkin);
      if (Number.isFinite(tmpVec.x) && Number.isFinite(tmpVec.y) && Number.isFinite(tmpVec.z)) {
        mBox.expandByPoint(tmpVec);
        box.expandByPoint(tmpVec);
      }
    }

    const lowName = (mesh.name || '').toLowerCase();
    if (
      /(eye|ojo|visor|face|cara|nose|nariz|mouth|boca|lip|labio|jaw|mandibula|tongue|lengua|teeth|diente)/.test(
        lowName
      ) &&
      !mBox.isEmpty()
    ) {
      faceMeshHints.push({
        name: mesh.name,
        center: mBox.getCenter(new THREE.Vector3()),
      });
    }
  });

  if (box.isEmpty()) {
    box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
  }

  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  // Muestreo uniforme para análisis veloz de frente y centroides
  const step = Math.max(1, Math.ceil(totalVertices / MAX_SAMPLES));
  const coords: number[] = [];

  for (const { mesh, posAttr, count, hasValidSkin } of meshEntries) {
    for (let i = 0; i < count; i += step) {
      readMeshWorldVertex(mesh, posAttr, i, tmpVec, hasValidSkin);
      if (Number.isFinite(tmpVec.x) && Number.isFinite(tmpVec.y) && Number.isFinite(tmpVec.z)) {
        coords.push(tmpVec.x, tmpVec.y, tmpVec.z);
      }
    }
  }

  return {
    box,
    size,
    center,
    dimensions: {
      width: Number(size.x.toFixed(3)),
      height: Number(size.y.toFixed(3)),
      depth: Number(size.z.toFixed(3)),
    },
    samples: new Float32Array(coords),
    vertexCount: totalVertices,
    meshCount: meshEntries.length,
    faceMeshHints,
  };
}

/**
 * Calcula estadísticas de una banda vertical de vértices [minY, maxY].
 */
function sampleBandStats(
  samples: Float32Array,
  yMin: number,
  yMax: number,
  xFilter?: (x: number, z: number) => boolean
): {
  count: number;
  meanX: number;
  meanY: number;
  meanZ: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
} {
  let count = 0;
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < samples.length; i += 3) {
    const x = samples[i];
    const y = samples[i + 1];
    const z = samples[i + 2];
    if (y < yMin || y > yMax) continue;
    if (xFilter && !xFilter(x, z)) continue;
    count++;
    sx += x;
    sy += y;
    sz += z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  if (count === 0) {
    return {
      count: 0,
      meanX: 0,
      meanY: (yMin + yMax) * 0.5,
      meanZ: 0,
      minX: 0,
      maxX: 0,
      minY: yMin,
      maxY: yMax,
      minZ: 0,
      maxZ: 0,
    };
  }

  return {
    count,
    meanX: sx / count,
    meanY: sy / count,
    meanZ: sz / count,
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
  };
}

/**
 * Detecta el ángulo de rotación en el eje Y (en radianes) necesario para que
 * el frente del modelo quede viendo hacia la cámara (+Z).
 */
export function detectModelFrontYaw(
  geom: GeometryBoundsData,
  bones: BoneZoneData[]
): { yawRad: number; frontAxisLabel: string } {
  const { box, size, samples, faceMeshHints } = geom;
  const H = Math.max(size.y, EPS);
  const minY = box.min.y;

  // Votos acumulados sobre vector "frente" en el plano XZ
  let fwdX = 0;
  let fwdZ = 0;
  let strongGeometryVote = false;

  // Señal 1: Mallas faciales explícitas (visor, ojos, nariz, boca, etc.)
  // Usar columna central basada en las piernas para que un brazo levantado nunca desvíe el centro de la cabeza
  const legRefBand = sampleBandStats(samples, minY + 0.1 * H, minY + 0.35 * H);
  const centralAxisX =
    legRefBand.count >= 6 ? (legRefBand.minX + legRefBand.maxX) * 0.5 : (box.min.x + box.max.x) * 0.5;
  const centralAxisZ =
    legRefBand.count >= 6 ? legRefBand.meanZ : (box.min.z + box.max.z) * 0.5;
  const headProbeBand = sampleBandStats(
    samples,
    minY + 0.72 * H,
    minY + 0.92 * H,
    (x, z) =>
      Math.abs(x - centralAxisX) <= Math.max(H * 0.115, 0.11) &&
      Math.abs(z - centralAxisZ) <= Math.max(H * 0.25, 0.2)
  );
  const headBand = headProbeBand.count >= 6
    ? headProbeBand
    : sampleBandStats(samples, minY + 0.78 * H, minY + H);
  if (faceMeshHints.length > 0 && headBand.count > 0) {
    const headRefX = (headBand.minX + headBand.maxX) * 0.5;
    const headRefZ = (headBand.minZ + headBand.maxZ) * 0.5;
    for (const hint of faceMeshHints) {
      const dx = hint.center.x - headRefX;
      const dz = hint.center.z - headRefZ;
      const len = Math.hypot(dx, dz);
      if (len > H * 0.015) {
        fwdX += (dx / len) * 5.0;
        fwdZ += (dz / len) * 5.0;
        strongGeometryVote = true;
      }
    }
  }

  // Señal 2: Huesos faciales relativos al centro de la cabeza (peso auxiliar cuando no hay mallas faciales claras)
  const headBone = bones.find((b) => b.classified.role === 'head');
  const faceBones = bones.filter((b) =>
    ['eye', 'nose', 'jaw', 'lip', 'tongue'].includes(b.classified.role)
  );
  if (faceBones.length > 0 && headBand.count > 0 && !strongGeometryVote) {
    const refX = headBone ? headBone.worldPos.x : headBand.meanX;
    const refZ = headBone ? headBone.worldPos.z : headBand.meanZ;
    let avgDx = 0;
    let avgDz = 0;
    for (const fb of faceBones) {
      avgDx += fb.worldPos.x - refX;
      avgDz += fb.worldPos.z - refZ;
    }
    avgDx /= faceBones.length;
    avgDz /= faceBones.length;
    const len = Math.hypot(avgDx, avgDz);
    if (len > H * 0.01) {
      fwdX += (avgDx / len) * 2.4;
      fwdZ += (avgDz / len) * 2.4;
    }
  }

  // Señal 3: Orientación del cuerpo por ancho de hombros (X vs Z)
  const shoulderBand = sampleBandStats(samples, minY + 0.56 * H, minY + 0.84 * H);
  const spanX = shoulderBand.count > 0 ? shoulderBand.maxX - shoulderBand.minX : size.x;
  const spanZ = shoulderBand.count > 0 ? shoulderBand.maxZ - shoulderBand.minZ : size.z;
  const isSideways = spanZ > spanX * 1.18;

  // Señal 4: Protrusión de los pies / dedos del pie respecto a los tobillos/pierna baja
  const ankleBand = sampleBandStats(samples, minY + 0.10 * H, minY + 0.22 * H);
  const footBand = sampleBandStats(samples, minY, minY + 0.08 * H);
  if (footBand.count >= 8 && ankleBand.count >= 8) {
    const dxFoot = footBand.meanX - ankleBand.meanX;
    const dzFoot = footBand.meanZ - ankleBand.meanZ;
    const extPosZ = footBand.maxZ - ankleBand.meanZ;
    const extNegZ = ankleBand.meanZ - footBand.minZ;
    const extPosX = footBand.maxX - ankleBand.meanX;
    const extNegX = ankleBand.meanX - footBand.minX;

    if (isSideways) {
      const asymX = extPosX - extNegX;
      const ratio = Math.max(extPosX, extNegX) / Math.max(Math.min(extPosX, extNegX), EPS);
      if (ratio > 1.2 || Math.abs(dxFoot) > H * 0.018) {
        const dir = asymX >= 0 ? 1 : -1;
        fwdX += dir * 4.5;
        strongGeometryVote = true;
      }
    } else {
      const asymZ = extPosZ - extNegZ;
      const ratio = Math.max(extPosZ, extNegZ) / Math.max(Math.min(extPosZ, extNegZ), EPS);
      if (ratio > 1.2 || Math.abs(dzFoot) > H * 0.018) {
        const dir = asymZ >= 0 ? 1 : -1;
        fwdZ += dir * 4.5;
        strongGeometryVote = true;
      }
    }
  }

  // Señal 5: Huesos toe/foot relativos al tobillo/pierna (solo cuando la geometría no fue concluyente)
  const toeBones = bones.filter((b) => b.classified.role === 'toe');
  const footBones = bones.filter((b) => b.classified.role === 'foot');
  if (toeBones.length > 0 && footBones.length > 0 && !strongGeometryVote) {
    let sumDx = 0;
    let sumDz = 0;
    for (const tb of toeBones) {
      const matchFoot =
        footBones.find((fb) => fb.classified.side === tb.classified.side) ?? footBones[0];
      sumDx += tb.worldPos.x - matchFoot.worldPos.x;
      sumDz += tb.worldPos.z - matchFoot.worldPos.z;
    }
    const len = Math.hypot(sumDx, sumDz);
    if (len > H * 0.01) {
      fwdX += (sumDx / len) * 2.5;
      fwdZ += (sumDz / len) * 2.5;
    }
  }

  // Señal 6: Quiralidad izquierda-derecha de los huesos (solo si la geometría no fue concluyente)
  // En Three.js mirando a +Z con +Y arriba: Left (+X) - Right (-X) = +X; (+X) × (+Y) = +Z
  if (!strongGeometryVote) {
    const pairs: Array<[BoneRole, number]> = [
      ['shoulder', 1.8],
      ['upperArm', 2.0],
      ['thigh', 1.6],
      ['hand', 1.5],
      ['foot', 1.2],
    ];
    let chiX = 0;
    let chiZ = 0;
    let chiCount = 0;
    for (const [role, weight] of pairs) {
      const left = bones.find((b) => b.classified.role === role && b.classified.side === 'left');
      const right = bones.find((b) => b.classified.role === role && b.classified.side === 'right');
      if (left && right) {
        const lx = left.worldPos.x - right.worldPos.x;
        const lz = left.worldPos.z - right.worldPos.z;
        const len = Math.hypot(lx, lz);
        if (len > H * 0.04) {
          // (lx, 0, lz) x (0, 1, 0) = (-lz, 0, lx)
          chiX += (-lz / len) * weight;
          chiZ += (lx / len) * weight;
          chiCount++;
        }
      }
    }
    if (chiCount > 0) {
      fwdX += chiX;
      fwdZ += chiZ;
    }
  }

  // Señal 7: Asimetría sutil de pecho respecto a columna baja si todavía no hay votos claros
  if (Math.hypot(fwdX, fwdZ) < 0.8) {
    const torsoCenter = sampleBandStats(samples, minY + 0.45 * H, minY + 0.58 * H);
    const chestBand = sampleBandStats(samples, minY + 0.62 * H, minY + 0.78 * H);
    if (torsoCenter.count > 0 && chestBand.count > 0) {
      if (isSideways) {
        const diff = (chestBand.maxX - torsoCenter.meanX) - (torsoCenter.meanX - chestBand.minX);
        if (Math.abs(diff) > H * 0.01) fwdX += diff > 0 ? 1.5 : -1.5;
      } else {
        const diff = (chestBand.maxZ - torsoCenter.meanZ) - (torsoCenter.meanZ - chestBand.minZ);
        if (Math.abs(diff) > H * 0.01) fwdZ += diff > 0 ? 1.5 : -1.5;
      }
    }
  }

  // Fallback limpio si el modelo es completamente simétrico
  if (Math.hypot(fwdX, fwdZ) < 0.2) {
    if (isSideways) {
      fwdX = 1;
      fwdZ = 0;
    } else {
      fwdX = 0;
      fwdZ = 1;
    }
  }

  // Calcular ángulo actual del vector frente respecto a +Z
  const currentAngle = Math.atan2(fwdX, fwdZ);
  let rawYaw = -currentAngle;

  // Normalizar a [-PI, PI]
  while (rawYaw > Math.PI) rawYaw -= Math.PI * 2;
  while (rawYaw < -Math.PI) rawYaw += Math.PI * 2;

  // Ajustar a múltiplos limpios de 90° cuando está cerca de un eje cardinal (±25°)
  const step90 = Math.PI / 2;
  const nearest90 = Math.round(rawYaw / step90) * step90;
  const yawRad =
    Math.abs(rawYaw - nearest90) < THREE.MathUtils.degToRad(25) ? nearest90 : rawYaw;

  const deg = Math.round(THREE.MathUtils.radToDeg(yawRad));
  let frontAxisLabel = '+Z';
  if (Math.abs(deg) >= 160) frontAxisLabel = '−Z → +Z';
  else if (deg >= 70 && deg <= 110) frontAxisLabel = '−X → +Z';
  else if (deg <= -70 && deg >= -110) frontAxisLabel = '+X → +Z';
  else if (Math.abs(deg) > 10) frontAxisLabel = `${deg > 0 ? '+' : ''}${deg}° → +Z`;

  return { yawRad: Math.abs(yawRad) < 0.02 ? 0 : yawRad, frontAxisLabel };
}

/**
 * Calcula referencias anatómicas reales del cuerpo a partir de los vértices alineados (+Z frente, Y arriba).
 * Robusto ante poses asimétricas (un brazo levantado sobre la cabeza o mano en la cintura).
 */
export function computeAnatomicalLandmarks(geom: GeometryBoundsData): AnatomicalLandmarks {
  const { box, size, samples } = geom;
  const minY = box.min.y;
  const maxY = box.max.y;
  const rawH = Math.max(size.y, EPS);
  const W = Math.max(size.x, EPS);
  const D = Math.max(size.z, EPS);

  // 1) Centro X del torso robusto ante poses asimétricas y densidad desigual de vértices
  //    Usa el punto medio espacial (min+max)/2 de las piernas bajas (sin brazos levantados ni manos en cintura)
  const lowLegBand = sampleBandStats(samples, minY + 0.1 * rawH, minY + 0.34 * rawH);
  const midLegBand = sampleBandStats(samples, minY + 0.18 * rawH, minY + 0.38 * rawH);
  const legMidX =
    lowLegBand.count >= 6
      ? (lowLegBand.minX + lowLegBand.maxX) * 0.5
      : midLegBand.count >= 6
      ? (midLegBand.minX + midLegBand.maxX) * 0.5
      : (box.min.x + box.max.x) * 0.5;

  // Refinar con el punto medio de la columna/pelvis dentro de una ventana angosta centrada en las piernas
  const refLegHalfW =
    lowLegBand.count >= 6
      ? Math.max((lowLegBand.maxX - lowLegBand.minX) * 0.5, rawH * 0.08)
      : rawH * 0.14;
  const pelvisCenterBand = sampleBandStats(
    samples,
    minY + 0.42 * rawH,
    minY + 0.62 * rawH,
    (x) => Math.abs(x - legMidX) <= Math.max(refLegHalfW * 1.15, rawH * 0.13)
  );
  const torsoCenterX =
    pelvisCenterBand.count >= 6
      ? THREE.MathUtils.lerp(legMidX, (pelvisCenterBand.minX + pelvisCenterBand.maxX) * 0.5, 0.5)
      : legMidX;

  const pelvisZs: number[] = [];
  for (let i = 0; i < samples.length; i += 3) {
    const x = samples[i];
    const y = samples[i + 1];
    const z = samples[i + 2];
    if (
      y >= minY + 0.38 * rawH &&
      y <= minY + 0.62 * rawH &&
      Math.abs(x - torsoCenterX) <= Math.max(refLegHalfW * 1.35, rawH * 0.15)
    ) {
      pelvisZs.push(z);
    }
  }
  pelvisZs.sort((a, b) => a - b);
  const torsoCenterZ =
    pelvisZs.length >= 6
      ? pelvisZs[Math.floor(pelvisZs.length * 0.5)]
      : (box.min.z + box.max.z) * 0.5;

  // 2) Estimar altura real de la cabeza ignorando manos levantadas muy por fuera del eje central
  let bodyTopY = maxY;
  const centralTopBand = sampleBandStats(
    samples,
    minY + 0.55 * rawH,
    maxY + 1e-4,
    (x) => Math.abs(x - torsoCenterX) < Math.max(rawH * 0.17, 0.14)
  );
  if (centralTopBand.count >= 8 && centralTopBand.maxY > minY + 0.72 * rawH) {
    bodyTopY = centralTopBand.maxY;
  }
  const H = Math.max(bodyTopY - minY, rawH * 0.72, EPS);

  // Detectar estrechamiento del cuello entre 0.74*H y 0.90*H (relativo a bodyTopY)
  let neckY = minY + 0.82 * H;
  let minNeckWidth = Infinity;
  const slices = 12;
  for (let s = 0; s <= slices; s++) {
    const y = minY + (0.74 + (0.16 * s) / slices) * H;
    const band = sampleBandStats(
      samples,
      y - H * 0.018,
      y + H * 0.018,
      (x) => Math.abs(x - torsoCenterX) < Math.min(W * 0.25, H * 0.16)
    );
    if (band.count >= 4) {
      const w = band.maxX - band.minX;
      if (w > EPS && w < minNeckWidth) {
        minNeckWidth = w;
        neckY = y;
      }
    }
  }

  // Detectar zona de entrepierna (donde el cuerpo se divide en dos columnas de vértices)
  let crotchY = minY + 0.47 * H;
  for (let s = 0; s <= 14; s++) {
    const frac = 0.34 + (0.24 * s) / 14;
    const y = minY + frac * H;
    let centerHits = 0;
    let totalHits = 0;
    for (let i = 0; i < samples.length; i += 3) {
      const x = samples[i];
      const vy = samples[i + 1];
      if (Math.abs(vy - y) > H * 0.02) continue;
      if (Math.abs(x - torsoCenterX) > H * 0.28) continue;
      totalHits++;
      if (Math.abs(x - torsoCenterX) < Math.max(W * 0.035, H * 0.022)) centerHits++;
    }
    if (totalHits >= 8 && centerHits <= Math.max(1, totalHits * 0.06)) {
      crotchY = y + H * 0.02;
    }
  }

  const hipY = THREE.MathUtils.clamp(crotchY + 0.03 * H, minY + 0.45 * H, minY + 0.57 * H);
  const shoulderY = THREE.MathUtils.clamp(neckY - 0.04 * H, minY + 0.72 * H, minY + 0.84 * H);
  const chestY = hipY + (shoulderY - hipY) * 0.62;
  const waistY = hipY + (shoulderY - hipY) * 0.28;

  // Ancho real de las piernas en la zona pura de pantorrilla/rodilla (nunca incluye manos bajadas)
  const legOuterBand = sampleBandStats(
    samples,
    minY + 0.1 * H,
    minY + 0.35 * H
  );
  const leftLegOuterX =
    legOuterBand.count >= 6
      ? Math.max(legOuterBand.maxX - torsoCenterX, H * 0.08)
      : Math.max(refLegHalfW, H * 0.1);
  const rightLegOuterX =
    legOuterBand.count >= 6
      ? Math.max(torsoCenterX - legOuterBand.minX, H * 0.08)
      : Math.max(refLegHalfW, H * 0.1);

  // Ancho real del torso (usa la envoltura del torso sin incluir brazos bajados, codos ni manos en cintura)
  const torsoHalfWidth = (() => {
    const legHalfRef = Math.min(leftLegOuterX, rightLegOuterX);
    const maxTorsoProbe = Math.max(legHalfRef * 1.15, H * 0.115);
    const band = sampleBandStats(
      samples,
      waistY - H * 0.03,
      chestY + H * 0.04,
      (x) => Math.abs(x - torsoCenterX) <= maxTorsoProbe
    );
    if (band.count >= 8) {
      const sideMin = Math.min(band.maxX - torsoCenterX, torsoCenterX - band.minX);
      const sideMax = Math.max(band.maxX - torsoCenterX, torsoCenterX - band.minX);
      const est = sideMin >= H * 0.06 ? sideMin : sideMax;
      return THREE.MathUtils.clamp(est, H * 0.065, Math.max(H * 0.145, legHalfRef * 1.05));
    }
    return Math.min(Math.max(legHalfRef, H * 0.075), W * 0.32);
  })();

  const torsoDepthBand = sampleBandStats(
    samples,
    waistY - H * 0.06,
    chestY + H * 0.06,
    (x) => Math.abs(x - torsoCenterX) <= torsoHalfWidth * 1.02
  );
  const torsoHalfDepth =
    torsoDepthBand.count >= 6
      ? Math.max((torsoDepthBand.maxZ - torsoDepthBand.minZ) * 0.5, H * 0.05)
      : Math.max(D * 0.35, H * 0.06);

  const torsoCenterZRefined =
    torsoDepthBand.count >= 6 ? torsoDepthBand.meanZ : torsoCenterZ;

  // Detectar si los brazos están extendidos (T-pose / A-pose / levantados)
  const armSpanBand = sampleBandStats(samples, shoulderY - H * 0.18, maxY + 1e-4);
  const armSpanX = armSpanBand.count > 0 ? armSpanBand.maxX - armSpanBand.minX : W;
  const armSpanRatio = armSpanX / H;
  const armsOutstretched = armSpanRatio > 0.56 || armSpanX > torsoHalfWidth * 3.1;

  // Cabeza (estrictamente dentro del eje central, sin manos levantadas)
  const headMinY = Math.min(neckY + H * 0.01, bodyTopY - H * 0.08);
  const headBand = sampleBandStats(
    samples,
    headMinY,
    bodyTopY + 1e-4,
    (x) => Math.abs(x - torsoCenterX) < Math.min(Math.max(torsoHalfWidth * 1.35, H * 0.12), H * 0.17)
  );
  const headMaxY = headBand.count > 0 ? headBand.maxY : bodyTopY;
  const headCenterX = headBand.count > 0 ? (headBand.minX + headBand.maxX) * 0.5 : torsoCenterX;
  const headCenterZ = headBand.count > 0 ? (headBand.minZ + headBand.maxZ) * 0.5 : torsoCenterZRefined;
  const headWidth = headBand.count > 0 ? Math.max(headBand.maxX - headBand.minX, H * 0.08) : H * 0.12;
  const headDepth = headBand.count > 0 ? Math.max(headBand.maxZ - headBand.minZ, H * 0.08) : Math.max(D * 0.45, H * 0.1);
  const headFrontZ = headBand.count > 0 ? headBand.maxZ : headCenterZ + headDepth * 0.5;
  const headBackZ = headBand.count > 0 ? headBand.minZ : headCenterZ - headDepth * 0.5;

  return {
    minY,
    maxY: headMaxY,
    height: H,
    width: W,
    depth: D,
    centerX: (box.min.x + box.max.x) * 0.5,
    centerZ: (box.min.z + box.max.z) * 0.5,
    torsoCenterX,
    torsoCenterZ: torsoCenterZRefined,
    torsoHalfWidth,
    torsoHalfDepth,
    leftLegOuterX,
    rightLegOuterX,
    crotchY,
    hipY,
    waistY,
    chestY,
    shoulderY,
    neckY,
    headMinY,
    headMaxY,
    headCenterX,
    headCenterZ,
    headWidth,
    headDepth,
    headFrontZ,
    headBackZ,
    armSpanRatio,
    armsOutstretched,
  };
}

/**
 * Calcula el centroide de los K vértices más cercanos a un punto objetivo,
 * filtrando opcionalmente por un predicado de zona anatómica.
 */
function findNearestVertexCentroid(
  samples: Float32Array,
  target: THREE.Vector3,
  k: number,
  filter?: (x: number, y: number, z: number) => boolean
): THREE.Vector3 | null {
  if (samples.length < 3) return null;

  const bestDists: number[] = [];
  const bestIdx: number[] = [];
  let maxBestDist = Infinity;

  for (let i = 0; i < samples.length; i += 3) {
    const x = samples[i];
    const y = samples[i + 1];
    const z = samples[i + 2];
    if (filter && !filter(x, y, z)) continue;

    const dx = x - target.x;
    const dy = y - target.y;
    const dz = z - target.z;
    const d2 = dx * dx + dy * dy + dz * dz;

    if (bestDists.length < k) {
      bestDists.push(d2);
      bestIdx.push(i);
      if (bestDists.length === k) {
        maxBestDist = Math.max(...bestDists);
      }
    } else if (d2 < maxBestDist) {
      let maxSlot = 0;
      for (let j = 1; j < k; j++) {
        if (bestDists[j] > bestDists[maxSlot]) maxSlot = j;
      }
      bestDists[maxSlot] = d2;
      bestIdx[maxSlot] = i;
      maxBestDist = Math.max(...bestDists);
    }
  }

  if (bestIdx.length === 0) return null;
  const out = new THREE.Vector3();
  for (const idx of bestIdx) {
    out.x += samples[idx];
    out.y += samples[idx + 1];
    out.z += samples[idx + 2];
  }
  out.divideScalar(bestIdx.length);
  return out;
}

interface ArmVoxel {
  sx: number;
  sy: number;
  sz: number;
  count: number;
  x: number;
  y: number;
  z: number;
  dist: number;
  parent: number;
}

interface ArmChainResult {
  shoulder: THREE.Vector3;
  upperArm: THREE.Vector3;
  forearm: THREE.Vector3;
  hand: THREE.Vector3;
  tip: THREE.Vector3;
  /** Vértices muestreados pertenecientes al brazo para evitar que el ajuste final los jale al torso */
  armSamples: Float32Array;
}

/**
 * Traza la cadena real de un brazo (izquierdo +X o derecho -X) usando distancia geodésica
 * sobre voxels de los vértices reales del brazo.
 * Soporta brazos caídos, T-pose, A-pose, brazos levantados sobre la cabeza y brazos flexionados
 * con la mano apoyada en la cintura.
 */
function traceArmChain(
  samples: Float32Array,
  lm: AnatomicalLandmarks,
  boxMaxY: number,
  side: 'left' | 'right'
): ArmChainResult {
  const dir = side === 'left' ? 1 : -1;
  const H = lm.height;
  const cellSize = THREE.MathUtils.clamp(H * 0.028, 0.018, 0.075);
  const yLow = lm.minY + H * 0.16;
  const yHigh = Math.max(boxMaxY, lm.headMaxY) + 1e-4;
  const headRadius = Math.max(lm.headWidth, lm.headDepth) * 0.56;

  // Colectar solo vértices pertenecientes al brazo del lado indicado (excluyendo torso, cabeza y piernas)
  const voxelMap = new Map<string, ArmVoxel>();
  const armRaw: number[] = [];

  const legOuter = side === 'left' ? lm.leftLegOuterX : lm.rightLegOuterX;
  const torsoTol = Math.max(H * 0.008, 0.006);

  for (let i = 0; i < samples.length; i += 3) {
    const x = samples[i];
    const y = samples[i + 1];
    const z = samples[i + 2];
    if (y < yLow || y > yHigh) continue;

    const relX = (x - lm.torsoCenterX) * dir;
    if (relX < lm.torsoHalfWidth * 0.65) continue;

    // Zona por encima del cuello: incluir brazos levantados, excluir el cilindro central de la cabeza
    if (y > lm.neckY + H * 0.01) {
      const dh = Math.hypot(x - lm.headCenterX, z - lm.headCenterZ);
      if (dh <= headRadius * 1.04) continue;
    } else if (y >= lm.hipY - H * 0.02) {
      // Zona torso/cintura: excluir estrictamente la caja real del torso para evitar fugas por la pared del pecho
      const inTorsoX = relX <= lm.torsoHalfWidth + torsoTol;
      const inTorsoZ = Math.abs(z - lm.torsoCenterZ) <= lm.torsoHalfDepth + torsoTol;
      if (inTorsoX && inTorsoZ) continue;
      // En el borde mismo del torso sin sobresalir ni en X ni en Z, omitir
      if (relX < lm.torsoHalfWidth * 0.99) continue;
    } else {
      // Debajo de la cadera: excluir estrictamente la columna real de la pierna de ese lado
      if (relX <= legOuter + torsoTol) continue;
    }

    armRaw.push(x, y, z);

    const ix = Math.round(x / cellSize);
    const iy = Math.round(y / cellSize);
    const iz = Math.round(z / cellSize);
    const key = `${ix},${iy},${iz}`;
    let v = voxelMap.get(key);
    if (!v) {
      v = { sx: 0, sy: 0, sz: 0, count: 0, x: 0, y: 0, z: 0, dist: Infinity, parent: -1 };
      voxelMap.set(key, v);
    }
    v.sx += x;
    v.sy += y;
    v.sz += z;
    v.count++;
  }

  const voxels = Array.from(voxelMap.values());
  for (const v of voxels) {
    v.x = v.sx / v.count;
    v.y = v.sy / v.count;
    v.z = v.sz / v.count;
  }

  const shoulderAnchor = new THREE.Vector3(
    lm.torsoCenterX + dir * lm.torsoHalfWidth * 0.96,
    lm.shoulderY,
    lm.torsoCenterZ
  );

  // Fallback si el brazo está totalmente pegado al cuerpo con poquísimos vértices externos
  if (voxels.length < 4) {
    const armX = lm.torsoCenterX + dir * (lm.torsoHalfWidth + H * 0.032);
    const sampleFallback = (t: number): THREE.Vector3 => {
      const yTarget = lm.shoulderY - t * (lm.shoulderY - lm.hipY + H * 0.06);
      const near = findNearestVertexCentroid(
        samples,
        new THREE.Vector3(armX, yTarget, lm.torsoCenterZ),
        18,
        (x, y) =>
          (x - lm.torsoCenterX) * dir > lm.torsoHalfWidth * 0.55 &&
          Math.abs(y - yTarget) < H * 0.09
      );
      return near ?? new THREE.Vector3(armX, yTarget, lm.torsoCenterZ);
    };
    const upperArm = sampleFallback(0.16);
    const shoulder = new THREE.Vector3(
      THREE.MathUtils.lerp(lm.torsoCenterX + dir * lm.torsoHalfWidth * 0.55, upperArm.x, 0.38),
      THREE.MathUtils.lerp(lm.shoulderY, upperArm.y, 0.3),
      THREE.MathUtils.lerp(lm.torsoCenterZ, upperArm.z, 0.45)
    );
    return {
      shoulder,
      upperArm,
      forearm: sampleFallback(0.52),
      hand: sampleFallback(0.86),
      tip: sampleFallback(0.98),
      armSamples: new Float32Array(armRaw),
    };
  }

  // Semilla: voxel más cercano al hombro real (penalizando altura alejada del hombro)
  let seedIdx = 0;
  let bestSeedScore = Infinity;
  for (let i = 0; i < voxels.length; i++) {
    const v = voxels[i];
    const relX = (v.x - lm.torsoCenterX) * dir;
    const dx = Math.max(0, relX - lm.torsoHalfWidth * 0.92);
    const dy = v.y - lm.shoulderY;
    const dz = v.z - lm.torsoCenterZ;
    // Priorizar el punto de unión del brazo cerca de la altura del hombro
    const score = dx * dx + dy * dy * 1.9 + dz * dz;
    if (score < bestSeedScore) {
      bestSeedScore = score;
      seedIdx = i;
    }
  }

  // Dijkstra geodésico sobre la malla de voxels del brazo (con puenteo automático si la mano está separada o la malla es escasa)
  const visited = new Uint8Array(voxels.length);
  voxels[seedIdx].dist = 0;
  // Adyacencia 26-vecinos estricta (√3 ≈ 1.732): evita atajar en diagonal por el interior de un codo flexionado
  const maxNeighborDist = cellSize * 1.95;
  const maxNeighborDist2 = maxNeighborDist * maxNeighborDist;
  const maxBridgeDist = Math.max(H * 0.16, cellSize * 5.0);

  let reachedCount = 0;
  while (reachedCount < voxels.length) {
    // Seleccionar voxel no visitado con menor distancia geodésica
    let u = -1;
    let bestD = Infinity;
    for (let i = 0; i < voxels.length; i++) {
      if (!visited[i] && voxels[i].dist < bestD) {
        bestD = voxels[i].dist;
        u = i;
      }
    }

    // Si hay un grupo desconectado (ej. mano separada del antebrazo), conectar al voxel alcanzado más cercano
    if (u === -1) {
      let bridgeFrom = -1;
      let bridgeTo = -1;
      let bridgeD = Infinity;
      for (let i = 0; i < voxels.length; i++) {
        if (!visited[i]) continue;
        const vi = voxels[i];
        for (let j = 0; j < voxels.length; j++) {
          if (visited[j]) continue;
          const vj = voxels[j];
          const d = Math.hypot(vi.x - vj.x, vi.y - vj.y, vi.z - vj.z);
          if (d < bridgeD) {
            bridgeD = d;
            bridgeFrom = i;
            bridgeTo = j;
          }
        }
      }
      if (bridgeTo >= 0 && bridgeFrom >= 0 && bridgeD <= maxBridgeDist) {
        voxels[bridgeTo].dist = voxels[bridgeFrom].dist + bridgeD;
        voxels[bridgeTo].parent = bridgeFrom;
        u = bridgeTo;
      } else {
        break;
      }
    }

    visited[u] = 1;
    reachedCount++;
    const vu = voxels[u];

    for (let v = 0; v < voxels.length; v++) {
      if (visited[v]) continue;
      const vv = voxels[v];
      const dx = vv.x - vu.x;
      const dy = vv.y - vu.y;
      const dz = vv.z - vu.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > maxNeighborDist2) continue;
      const nd = vu.dist + Math.sqrt(d2);
      if (nd < vv.dist) {
        vv.dist = nd;
        vv.parent = u;
      }
    }
  }

  // Encontrar la punta real del brazo (mayor distancia geodésica desde el hombro)
  // En mano-en-cintura: la mano está más lejos geodésicamente que el codo aunque esté más cerca en línea recta!
  let tipIdx = seedIdx;
  let maxGeoDist = 0;
  for (let i = 0; i < voxels.length; i++) {
    if (visited[i] && voxels[i].dist > maxGeoDist) {
      maxGeoDist = voxels[i].dist;
      tipIdx = i;
    }
  }

  // Reconstruir polilínea de centroide desde el hombro hasta la punta
  const pathIndices: number[] = [];
  let cur = tipIdx;
  const guard = new Set<number>();
  while (cur !== -1 && !guard.has(cur)) {
    guard.add(cur);
    pathIndices.push(cur);
    cur = voxels[cur].parent;
  }
  pathIndices.reverse();

  // Convertir a puntos y refinar cada nodo con los vértices cercanos de su misma sección geodésica
  const rawPts = pathIndices.map((idx) => new THREE.Vector3(voxels[idx].x, voxels[idx].y, voxels[idx].z));

  // Si la polilínea es muy corta, interpolar entre hombro y punta
  const armPoints = rawPts.length >= 2 ? rawPts : [shoulderAnchor.clone(), rawPts[0] ?? shoulderAnchor.clone()];

  // Suavizado ligero conservando los extremos exactos del brazo (evita zig-zag entre voxels)
  const smoothPts = armPoints.map((p, i) => {
    if (i === 0 || i === armPoints.length - 1) return p.clone();
    return armPoints[i - 1]
      .clone()
      .multiplyScalar(0.25)
      .addScaledVector(p, 0.5)
      .addScaledVector(armPoints[i + 1], 0.25);
  });

  // Calcular longitud acumulada del brazo
  const cumLen: number[] = [0];
  let totalLen = 0;
  for (let i = 1; i < smoothPts.length; i++) {
    totalLen += smoothPts[i].distanceTo(smoothPts[i - 1]);
    cumLen.push(totalLen);
  }

  const armSamples = new Float32Array(armRaw);

  const samplePolylineAt = (t: number): THREE.Vector3 => {
    if (totalLen <= EPS) return smoothPts[0].clone();
    const targetLen = THREE.MathUtils.clamp(t, 0, 1) * totalLen;
    let p = smoothPts[smoothPts.length - 1].clone();
    for (let i = 1; i < cumLen.length; i++) {
      if (cumLen[i] >= targetLen) {
        const segLen = Math.max(cumLen[i] - cumLen[i - 1], EPS);
        const alpha = (targetLen - cumLen[i - 1]) / segLen;
        p = smoothPts[i - 1].clone().lerp(smoothPts[i], alpha);
        break;
      }
    }
    // Centrar dentro de los vértices reales del brazo cercanos a este punto (sin saltar al torso)
    if (armSamples.length >= 9) {
      const localArmCentroid = findNearestVertexCentroid(armSamples, p, 16);
      if (localArmCentroid && localArmCentroid.distanceTo(p) <= cellSize * 2.2) {
        p.lerp(localArmCentroid, 0.65);
      }
    }
    return p;
  };

  // Usar centroides en las fracciones geodésicas del brazo
  const upperArm = samplePolylineAt(0.14);
  const hand = samplePolylineAt(0.86);
  const tip = samplePolylineAt(0.98);

  // Para el antebrazo/codo: si hay una zona claramente sobresaliente fuera de la recta hombro→mano
  // (brazo flexionado, ej. mano en la cintura), ubicar el codo exactamente en ese vértice real
  let forearm = samplePolylineAt(0.5);
  const chord = hand.clone().sub(upperArm);
  const chordLen = chord.length();
  const bendThreshold = Math.max(H * 0.075, chordLen * 0.28);
  const tmpV = new THREE.Vector3();
  const chordDir = chordLen > EPS ? chord.clone().divideScalar(chordLen) : new THREE.Vector3(0, -1, 0);

  let maxPerp = 0;
  let bestElbowVoxel: THREE.Vector3 | null = null;
  for (let i = 0; i < voxels.length; i++) {
    if (!visited[i]) continue;
    const v = voxels[i];
    tmpV.set(v.x, v.y, v.z);
    // Solo considerar voxels proyectados entre el hombro y la mano (no punta más allá de la mano)
    const proj = tmpV.clone().sub(upperArm).dot(chordDir);
    if (proj < -H * 0.04 || proj > chordLen + H * 0.04) continue;
    const d = pointToSegmentDistance(tmpV, upperArm, hand);
    if (d > maxPerp) {
      maxPerp = d;
      bestElbowVoxel = tmpV.clone();
    }
  }
  if (bestElbowVoxel && maxPerp >= bendThreshold) {
    forearm = bestElbowVoxel;
    if (armSamples.length >= 9) {
      const localElbow = findNearestVertexCentroid(armSamples, forearm, 14);
      if (localElbow && localElbow.distanceTo(forearm) <= cellSize * 2.2) {
        forearm.lerp(localElbow, 0.55);
      }
    }
  }

  // Hombro: conecta limpiamente pecho con el inicio real del brazo
  const shoulder = new THREE.Vector3(
    THREE.MathUtils.lerp(lm.torsoCenterX + dir * lm.torsoHalfWidth * 0.55, upperArm.x, 0.38),
    THREE.MathUtils.lerp(lm.shoulderY, upperArm.y, 0.32),
    THREE.MathUtils.lerp(lm.torsoCenterZ, upperArm.z, 0.45)
  );

  return { shoulder, upperArm, forearm, hand, tip, armSamples };
}

interface FootBoundsInfo {
  minY: number;
  maxY: number;
  minX: number;
  maxX: number;
  meanX: number;
  minZ: number;
  maxZ: number;
  meanZ: number;
  hasVertices: boolean;
}

/**
 * Obtiene los límites reales de la suela/pie para un lado (izquierdo +X o derecho -X),
 * soportando pies asimétricos o ligeramente levantados.
 */
function computeSideFootBounds(
  samples: Float32Array,
  lm: AnatomicalLandmarks,
  side: 'left' | 'right'
): FootBoundsInfo {
  const dir = side === 'left' ? 1 : -1;
  const sideMinFilter = (x: number) => (x - lm.torsoCenterX) * dir > lm.height * 0.005;

  // Buscar el mínimo Y real en la mitad inferior de esa pierna
  let sideMinY = Infinity;
  const lowerYMax = lm.hipY - (lm.hipY - lm.minY) * 0.55;
  for (let i = 0; i < samples.length; i += 3) {
    const x = samples[i];
    const y = samples[i + 1];
    if (y > lowerYMax) continue;
    if (!sideMinFilter(x)) continue;
    if (y < sideMinY) sideMinY = y;
  }

  if (!Number.isFinite(sideMinY)) {
    sideMinY = lm.minY;
  }

  const footBandHeight = Math.max(lm.height * 0.075, 0.04);
  let footBand = sampleBandStats(samples, sideMinY, sideMinY + footBandHeight, sideMinFilter);
  if (footBand.count < 4) {
    footBand = sampleBandStats(
      samples,
      sideMinY,
      sideMinY + Math.max(lm.height * 0.12, 0.06),
      (x) => (x - lm.torsoCenterX) * dir >= -0.01
    );
  }

  if (footBand.count >= 4) {
    return {
      minY: footBand.minY,
      maxY: Math.max(footBand.maxY, footBand.minY + lm.height * 0.02),
      minX: footBand.minX,
      maxX: footBand.maxX,
      meanX: footBand.meanX,
      minZ: footBand.minZ,
      maxZ: footBand.maxZ,
      meanZ: footBand.meanZ,
      hasVertices: true,
    };
  }

  const fallbackX = lm.torsoCenterX + dir * Math.max(lm.torsoHalfWidth * 0.55, lm.height * 0.055);
  return {
    minY: sideMinY,
    maxY: sideMinY + lm.height * 0.055,
    minX: fallbackX - lm.height * 0.03,
    maxX: fallbackX + lm.height * 0.03,
    meanX: fallbackX,
    minZ: lm.torsoCenterZ - lm.height * 0.04,
    maxZ: lm.torsoCenterZ + lm.height * 0.08,
    meanZ: lm.torsoCenterZ + lm.height * 0.02,
    hasVertices: false,
  };
}

/**
 * Muestrea una pierna (izquierda +X o derecha -X) usando la suela real de ese lado.
 * t = 0 es muslo superior, t = 1 es la suela del pie.
 */
function sampleLegAtFraction(
  samples: Float32Array,
  lm: AnatomicalLandmarks,
  side: 'left' | 'right',
  t: number,
  footBounds: FootBoundsInfo
): THREE.Vector3 {
  const dir = side === 'left' ? 1 : -1;
  const legBottomY = footBounds.minY;
  const targetY = lm.hipY - t * (lm.hipY - legBottomY);

  // Para el pie: ubicarlo dentro del pie real justo sobre la suela (nunca por debajo)
  if (t >= 0.88) {
    const footThickness = Math.max(footBounds.maxY - footBounds.minY, lm.height * 0.02);
    const soleMinOffset = Math.max(lm.height * 0.006, 0.004);
    const soleClearance = THREE.MathUtils.clamp(
      footThickness * 0.34,
      soleMinOffset,
      Math.max(soleMinOffset, footThickness - soleMinOffset)
    );
    const ankleBand = sampleBandStats(
      samples,
      footBounds.maxY,
      footBounds.maxY + lm.height * 0.12,
      (x) => (x - lm.torsoCenterX) * dir > lm.height * 0.005
    );
    const x =
      ankleBand.count >= 4
        ? THREE.MathUtils.lerp(footBounds.meanX, ankleBand.meanX, 0.6)
        : footBounds.meanX;
    // En vista lateral, el tobillo/pie queda ligeramente atrás del centro del zapato, alineado bajo la pantorrilla
    const z =
      ankleBand.count >= 4
        ? THREE.MathUtils.lerp(footBounds.meanZ, ankleBand.meanZ, 0.65)
        : THREE.MathUtils.lerp(footBounds.minZ, footBounds.maxZ, 0.38);
    const y = THREE.MathUtils.clamp(
      footBounds.minY + soleClearance,
      footBounds.minY + soleMinOffset,
      footBounds.maxY - soleMinOffset * 0.5
    );
    return new THREE.Vector3(x, y, z);
  }

  const bandHalf = lm.height * 0.065;
  const legOuter = side === 'left' ? lm.leftLegOuterX : lm.rightLegOuterX;
  const maxLegRelX = t < 0.35 ? legOuter + lm.height * 0.015 : Infinity;
  const band = sampleBandStats(
    samples,
    targetY - bandHalf,
    targetY + bandHalf,
    (x) => {
      const relX = (x - lm.torsoCenterX) * dir;
      return relX > lm.height * 0.005 && relX <= maxLegRelX;
    }
  );

  if (band.count >= 4) {
    return new THREE.Vector3(band.meanX, targetY, band.meanZ);
  }

  const fallbackX = lm.torsoCenterX + dir * Math.max(lm.torsoHalfWidth * 0.55, lm.height * 0.055);
  const near = findNearestVertexCentroid(
    samples,
    new THREE.Vector3(fallbackX, targetY, lm.torsoCenterZ),
    16,
    (x) => (x - lm.torsoCenterX) * dir >= -0.01
  );
  return near ?? new THREE.Vector3(fallbackX, targetY, lm.torsoCenterZ);
}

/**
 * Mantiene cualquier punto estrictamente dentro de la caja real del modelo con margen interior.
 */
function clampInsideBox(
  p: THREE.Vector3,
  box: THREE.Box3,
  marginRatio = 0.025,
  minYMarginRatio?: number
): THREE.Vector3 {
  const size = box.getSize(new THREE.Vector3());
  const mx = size.x * marginRatio;
  const myBottom = size.y * (minYMarginRatio ?? marginRatio);
  const myTop = size.y * marginRatio;
  const mz = size.z * marginRatio;
  p.x = THREE.MathUtils.clamp(p.x, box.min.x + mx, box.max.x - mx);
  p.y = THREE.MathUtils.clamp(p.y, box.min.y + myBottom, box.max.y - myTop);
  p.z = THREE.MathUtils.clamp(p.z, box.min.z + mz, box.max.z - mz);
  return p;
}

/**
 * Calcula las nuevas posiciones mundiales ideales para cada hueso del esqueleto
 * basándose en su nombre, su rol anatómico, su altura y la pose real de los vértices.
 * Garantiza que ningún hueso quede flotando fuera de la malla, que brazos levantados o
 * flexionados con mano en cintura se sigan exactamente y que los pies queden en las suelas.
 */
export function computeAdjustedBoneWorldPositions(
  geom: GeometryBoundsData,
  bones: BoneZoneData[]
): Map<string, THREE.Vector3> {
  const lm = computeAnatomicalLandmarks(geom);
  const { samples, box } = geom;
  const result = new Map<string, THREE.Vector3>();

  // Trazar cadenas reales de brazos siguiendo la pose actual (levantados, doblados o mano en cintura)
  const armTargets = {
    left: traceArmChain(samples, lm, box.max.y, 'left'),
    right: traceArmChain(samples, lm, box.max.y, 'right'),
  };

  // Calcular límites reales de cada pie/suela por separado
  const footBounds = {
    left: computeSideFootBounds(samples, lm, 'left'),
    right: computeSideFootBounds(samples, lm, 'right'),
  };

  // Precalcular puntos base de piernas
  const legTargets = {
    left: {
      thigh: sampleLegAtFraction(samples, lm, 'left', 0.05, footBounds.left),
      shin: sampleLegAtFraction(samples, lm, 'left', 0.52, footBounds.left),
      foot: sampleLegAtFraction(samples, lm, 'left', 0.94, footBounds.left),
    },
    right: {
      thigh: sampleLegAtFraction(samples, lm, 'right', 0.05, footBounds.right),
      shin: sampleLegAtFraction(samples, lm, 'right', 0.52, footBounds.right),
      foot: sampleLegAtFraction(samples, lm, 'right', 0.94, footBounds.right),
    },
  };

  // Detectar punta real del pie hacia adelante (+Z) apoyada en la suela de ese lado
  const calcToePos = (side: 'left' | 'right'): THREE.Vector3 => {
    const fb = footBounds[side];
    const footBase = legTargets[side].foot;
    const soleMinOffset = Math.max(lm.height * 0.006, 0.004);
    const footThickness = Math.max(fb.maxY - fb.minY, lm.height * 0.02);
    const toeY = THREE.MathUtils.clamp(
      fb.minY + Math.min(footThickness * 0.28, lm.height * 0.02),
      fb.minY + soleMinOffset,
      fb.maxY - soleMinOffset * 0.5
    );
    if (fb.hasVertices) {
      const toeZ = THREE.MathUtils.lerp(fb.meanZ, fb.maxZ, 0.65);
      return new THREE.Vector3(fb.meanX, toeY, toeZ);
    }
    return new THREE.Vector3(footBase.x, toeY, footBase.z + lm.depth * 0.14);
  };

  const toeTargets = {
    left: calcToePos('left'),
    right: calcToePos('right'),
  };

  // Función de centro de torso en una altura Y dada
  const torsoAxisAtY = (y: number): THREE.Vector3 => {
    const band = sampleBandStats(
      samples,
      y - lm.height * 0.045,
      y + lm.height * 0.045,
      (x) => Math.abs(x - lm.torsoCenterX) <= lm.torsoHalfWidth * 1.05
    );
    if (band.count >= 4) {
      return new THREE.Vector3(lm.torsoCenterX, y, band.meanZ);
    }
    return new THREE.Vector3(lm.torsoCenterX, y, lm.torsoCenterZ);
  };

  // Altura de la cabeza (real, sin confundir manos levantadas)
  const headH = Math.max(lm.headMaxY - lm.headMinY, lm.height * 0.09);

  // Ordenar: padres/principales primero, dedos después
  const nonFingerBones = bones.filter((b) => b.classified.role !== 'finger');
  const fingerBones = bones.filter((b) => b.classified.role === 'finger');

  // Contadores de múltiples huesos spine/chest para repartirlos escalonadamente
  const spineBones = nonFingerBones.filter((b) => b.classified.role === 'spine');
  const chestBones = nonFingerBones.filter((b) => b.classified.role === 'chest');
  const spineOrder = new Map<string, number>();
  spineBones.forEach((b, i) => spineOrder.set(b.id, i));
  const chestOrder = new Map<string, number>();
  chestBones.forEach((b, i) => chestOrder.set(b.id, i));

  for (const bone of nonFingerBones) {
    const { role, side, isUpper, isLower } = bone.classified;
    const resolvedSide: 'left' | 'right' =
      side === 'left'
        ? 'left'
        : side === 'right'
        ? 'right'
        : bone.worldPos.x >= lm.torsoCenterX
        ? 'left'
        : 'right';
    const dir = resolvedSide === 'left' ? 1 : -1;

    let target: THREE.Vector3;

    switch (role) {
      case 'root': {
        target = new THREE.Vector3(lm.torsoCenterX, lm.minY + Math.max(lm.height * 0.012, 0.006), lm.torsoCenterZ);
        break;
      }
      case 'hips': {
        target = torsoAxisAtY(lm.hipY);
        break;
      }
      case 'spine': {
        const idx = spineOrder.get(bone.id) ?? 0;
        const t = spineBones.length > 1 ? idx / (spineBones.length - 1) : 0.45;
        const y = THREE.MathUtils.lerp(lm.hipY + lm.height * 0.05, lm.waistY + lm.height * 0.04, t);
        target = torsoAxisAtY(y);
        break;
      }
      case 'chest': {
        const idx = chestOrder.get(bone.id) ?? 0;
        const t = chestBones.length > 1 ? idx / (chestBones.length - 1) : 0.55;
        const y = THREE.MathUtils.lerp(lm.chestY - lm.height * 0.04, lm.shoulderY - lm.height * 0.02, t);
        target = torsoAxisAtY(y);
        break;
      }
      case 'neck': {
        target = torsoAxisAtY(lm.neckY);
        target.x = THREE.MathUtils.lerp(lm.torsoCenterX, lm.headCenterX, 0.5);
        target.z = THREE.MathUtils.lerp(lm.torsoCenterZ, lm.headCenterZ, 0.5);
        break;
      }
      case 'head': {
        const y = lm.headMinY + headH * 0.32;
        const headSlice = sampleBandStats(
          samples,
          y - headH * 0.14,
          y + headH * 0.14,
          (x) => Math.abs(x - lm.headCenterX) < lm.headWidth * 0.75
        );
        target = new THREE.Vector3(
          lm.headCenterX,
          y,
          headSlice.count >= 4 ? headSlice.meanZ : lm.headCenterZ
        );
        break;
      }
      case 'eye': {
        const eyeY = lm.headMinY + headH * 0.56;
        const eyeOffsetX = side === 'center' ? 0 : dir * lm.headWidth * 0.19;
        const eyeZ = lm.headFrontZ - lm.headDepth * 0.16;
        target = new THREE.Vector3(lm.headCenterX + eyeOffsetX, eyeY, eyeZ);
        break;
      }
      case 'nose': {
        target = new THREE.Vector3(
          lm.headCenterX,
          lm.headMinY + headH * 0.44,
          lm.headFrontZ - lm.headDepth * 0.12
        );
        break;
      }
      case 'lip': {
        const lipFrac = isUpper ? 0.31 : isLower ? 0.23 : 0.27;
        const lipOffsetX = side === 'center' ? 0 : dir * lm.headWidth * 0.08;
        target = new THREE.Vector3(
          lm.headCenterX + lipOffsetX,
          lm.headMinY + headH * lipFrac,
          lm.headFrontZ - lm.headDepth * 0.16
        );
        break;
      }
      case 'tongue': {
        target = new THREE.Vector3(
          lm.headCenterX,
          lm.headMinY + headH * 0.25,
          lm.headFrontZ - lm.headDepth * 0.28
        );
        break;
      }
      case 'jaw': {
        target = new THREE.Vector3(
          lm.headCenterX,
          lm.headMinY + headH * 0.2,
          lm.headFrontZ - lm.headDepth * 0.3
        );
        break;
      }
      case 'shoulder': {
        target = armTargets[resolvedSide].shoulder.clone();
        break;
      }
      case 'upperArm': {
        target = armTargets[resolvedSide].upperArm.clone();
        break;
      }
      case 'forearm': {
        target = armTargets[resolvedSide].forearm.clone();
        break;
      }
      case 'hand': {
        target = armTargets[resolvedSide].hand.clone();
        break;
      }
      case 'thigh': {
        target = legTargets[resolvedSide].thigh.clone();
        break;
      }
      case 'shin': {
        target = legTargets[resolvedSide].shin.clone();
        break;
      }
      case 'foot': {
        target = legTargets[resolvedSide].foot.clone();
        break;
      }
      case 'toe': {
        target = toeTargets[resolvedSide].clone();
        break;
      }
      default: {
        const clampedOrig = clampInsideBox(bone.worldPos.clone(), box, 0.04);
        const zoneFilter = (x: number, y: number) => {
          const sameHeight = Math.abs(y - clampedOrig.y) < lm.height * 0.12;
          if (!sameHeight) return false;
          if (side === 'left') return x >= lm.torsoCenterX - 0.02;
          if (side === 'right') return x <= lm.torsoCenterX + 0.02;
          return true;
        };
        const nearest = findNearestVertexCentroid(samples, clampedOrig, 24, zoneFilter);
        target = nearest ?? clampedOrig;
        break;
      }
    }

    // Ajuste final de seguridad respetando estrictamente la zona anatómica de cada hueso
    if (role === 'hips' || role === 'spine' || role === 'chest' || role === 'neck' || role === 'head') {
      const localFilter = (x: number, y: number) =>
        Math.abs(y - target.y) < lm.height * 0.09 &&
        Math.abs(x - target.x) < lm.torsoHalfWidth * 1.15;
      const localCentroid = findNearestVertexCentroid(samples, target, 18, localFilter);
      if (localCentroid) {
        if (role === 'head') {
          target.z = THREE.MathUtils.lerp(target.z, localCentroid.z, 0.7);
          target.x = THREE.MathUtils.lerp(target.x, lm.headCenterX, 0.85);
        } else {
          target.z = THREE.MathUtils.lerp(target.z, localCentroid.z, 0.72);
          target.x = THREE.MathUtils.lerp(target.x, lm.torsoCenterX, 0.85);
        }
      }
    } else if (role === 'shoulder') {
      // Garantizar que el hombro quede estrictamente dentro del torso superior/unión del hombro (nunca flotando)
      const shFilter = (x: number, y: number) => {
        const relX = (x - lm.torsoCenterX) * dir;
        return (
          relX >= lm.torsoHalfWidth * 0.2 &&
          relX <= lm.torsoHalfWidth * 1.08 &&
          y >= lm.chestY - lm.height * 0.02 &&
          y <= lm.shoulderY + lm.height * 0.03
        );
      };
      const shTarget = new THREE.Vector3(
        lm.torsoCenterX + dir * lm.torsoHalfWidth * 0.62,
        THREE.MathUtils.lerp(lm.chestY, lm.shoulderY, 0.72),
        lm.torsoCenterZ
      );
      const localShoulder = findNearestVertexCentroid(samples, shTarget, 18, shFilter);
      if (localShoulder) {
        target.copy(localShoulder);
        const relX = THREE.MathUtils.clamp(
          (target.x - lm.torsoCenterX) * dir,
          lm.torsoHalfWidth * 0.35,
          lm.torsoHalfWidth * 0.92
        );
        target.x = lm.torsoCenterX + dir * relX;
      } else {
        target.copy(shTarget);
      }
      target.y = THREE.MathUtils.clamp(target.y, lm.chestY, lm.shoulderY + lm.height * 0.01);
      target.z = THREE.MathUtils.clamp(
        target.z,
        lm.torsoCenterZ - lm.torsoHalfDepth * 0.7,
        lm.torsoCenterZ + lm.torsoHalfDepth * 0.7
      );
    } else if (role === 'upperArm' || role === 'forearm' || role === 'hand') {
      // Mantener el brazo estrictamente dentro de SUS propios vértices (nunca jalar mano en cintura al torso ni mano alzada a la cabeza)
      const armSamples = armTargets[resolvedSide].armSamples;
      if (armSamples.length >= 12) {
        const localArm = findNearestVertexCentroid(armSamples, target, 12);
        if (localArm && localArm.distanceTo(target) < lm.height * 0.09) {
          target.lerp(localArm, 0.45);
        }
      }
    } else if (role === 'thigh' || role === 'shin') {
      const legOuter = resolvedSide === 'left' ? lm.leftLegOuterX : lm.rightLegOuterX;
      const localFilter = (x: number, y: number) => {
        const relX = (x - lm.torsoCenterX) * dir;
        return (
          Math.abs(y - target.y) < lm.height * 0.1 &&
          relX >= -lm.height * 0.01 &&
          (role === 'thigh' ? relX <= legOuter + lm.height * 0.015 : true)
        );
      };
      const localCentroid = findNearestVertexCentroid(samples, target, 18, localFilter);
      if (localCentroid) {
        target.lerp(localCentroid, 0.72);
      }
      if (role === 'thigh') {
        const maxXRel = legOuter * 0.92;
        if ((target.x - lm.torsoCenterX) * dir > maxXRel) {
          target.x = lm.torsoCenterX + dir * maxXRel;
        }
      }
    } else if (role === 'foot' || role === 'toe') {
      // Garantizar que pie y punta permanezcan estrictamente dentro de la suela real de su lado
      const fb = footBounds[resolvedSide];
      const soleMinOffset = Math.max(lm.height * 0.006, 0.004);
      target.y = THREE.MathUtils.clamp(
        target.y,
        fb.minY + soleMinOffset,
        fb.maxY - soleMinOffset * 0.5
      );
      if (fb.hasVertices) {
        const padX = Math.max(fb.maxX - fb.minX, 0.01) * 0.08;
        const padZ = Math.max(fb.maxZ - fb.minZ, 0.01) * 0.08;
        target.x = THREE.MathUtils.clamp(target.x, fb.minX + padX, fb.maxX - padX);
        target.z = THREE.MathUtils.clamp(target.z, fb.minZ + padZ, fb.maxZ - padZ);
      }
    } else if (['eye', 'lip', 'nose', 'tongue', 'jaw'].includes(role)) {
      const headSlice = sampleBandStats(
        samples,
        target.y - headH * 0.1,
        target.y + headH * 0.1,
        (x) => Math.abs(x - lm.headCenterX) < lm.headWidth * 0.75
      );
      if (headSlice.count >= 4) {
        const marginZ = Math.max(headSlice.maxZ - headSlice.minZ, 0.02) * 0.1;
        const marginX = Math.max(headSlice.maxX - headSlice.minX, 0.02) * 0.1;
        target.x = THREE.MathUtils.clamp(target.x, headSlice.minX + marginX, headSlice.maxX - marginX);
        target.z = THREE.MathUtils.clamp(target.z, headSlice.minZ + marginZ, headSlice.maxZ - marginZ * 0.85);
      }
    }

    const minYMargin = role === 'foot' || role === 'toe' || role === 'root' ? 0.005 : 0.02;
    clampInsideBox(target, box, 0.016, minYMargin);
    result.set(bone.id, target);
  }

  // Posicionar dedos directamente junto a su mano correspondiente
  for (const fb of fingerBones) {
    const resolvedSide: 'left' | 'right' =
      fb.classified.side === 'left'
        ? 'left'
        : fb.classified.side === 'right'
        ? 'right'
        : fb.worldPos.x >= lm.torsoCenterX
        ? 'left'
        : 'right';

    const handBone = nonFingerBones.find(
      (b) => b.classified.role === 'hand' && b.classified.side === resolvedSide
    );
    const handPos = (handBone && result.get(handBone.id)) || armTargets[resolvedSide].hand;
    const tipPos = armTargets[resolvedSide].tip;

    // Dirección de la mano hacia la punta de los dedos
    const fingerDir = tipPos.clone().sub(handPos);
    const len = fingerDir.length();
    if (len < EPS) {
      fingerDir.set(resolvedSide === 'left' ? 1 : -1, -0.1, 0).normalize();
    } else {
      fingerDir.normalize();
    }

    const spreadFrac = (Math.min(Math.max(fb.classified.subIndex, 0), 4) - 2) * 0.012 * lm.height;
    const reach = Math.min(Math.max(len * 0.55, lm.height * 0.018), lm.height * 0.065);
    const target = handPos
      .clone()
      .addScaledVector(fingerDir, reach)
      .add(new THREE.Vector3(0, 0, spreadFrac));

    // Ajustar al centroide de los vértices más cercanos de la mano real (no del torso)
    const armSamples = armTargets[resolvedSide].armSamples;
    const fingerSource = armSamples.length >= 12 ? armSamples : samples;
    const nearest = findNearestVertexCentroid(fingerSource, target, 12, (x) =>
      resolvedSide === 'left' ? x >= lm.torsoCenterX : x <= lm.torsoCenterX
    );
    if (nearest && nearest.distanceTo(handPos) < lm.height * 0.16) {
      target.lerp(nearest, 0.82);
    }

    clampInsideBox(target, box, 0.014, 0.014);
    result.set(fb.id, target);
  }

  return result;
}

/**
 * Distancia más corta de un punto P al segmento AB en 3D.
 */
export function pointToSegmentDistance(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3
): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const apx = p.x - a.x;
  const apy = p.y - a.y;
  const apz = p.z - a.z;
  const abLen2 = abx * abx + aby * aby + abz * abz;
  if (abLen2 <= EPS) {
    return Math.hypot(apx, apy, apz);
  }
  const t = THREE.MathUtils.clamp((apx * abx + apy * aby + apz * abz) / abLen2, 0, 1);
  const cx = a.x + abx * t;
  const cy = a.y + aby * t;
  const cz = a.z + abz * t;
  return Math.hypot(p.x - cx, p.y - cy, p.z - cz);
}

export interface SkinWeightBoneSegment {
  boneIndex: number;
  start: THREE.Vector3;
  end: THREE.Vector3;
  role: BoneRole;
  side: BoneSide;
}

/**
 * Calcula pesos de piel (máximo 4 influencias normalizadas por vértice) por distancia
 * a segmentos de huesos corregidos, con aislamiento anatómico por lado y zona corporal.
 */
export function computeDistanceSkinWeights(
  worldVertices: Float32Array,
  segments: SkinWeightBoneSegment[],
  lm: AnatomicalLandmarks
): { skinIndices: Uint16Array; skinWeights: Float32Array } {
  const vCount = Math.floor(worldVertices.length / 3);
  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);

  // Filtrar huesos raíz puramente estructurales si hay huesos reales del cuerpo
  const activeSegments = segments.some((s) => s.role !== 'root')
    ? segments.filter((s) => s.role !== 'root')
    : segments;

  if (activeSegments.length === 0) {
    return { skinIndices, skinWeights };
  }

  const p = new THREE.Vector3();
  const topIdx = [0, 0, 0, 0];
  const topDist = [Infinity, Infinity, Infinity, Infinity];
  const crossMargin = Math.max(lm.height * 0.015, 0.015);
  const isArmRole = (r: BoneRole) =>
    r === 'shoulder' || r === 'upperArm' || r === 'forearm' || r === 'hand' || r === 'finger';
  const isLegRole = (r: BoneRole) => r === 'thigh' || r === 'shin' || r === 'foot' || r === 'toe';
  const isFaceRole = (r: BoneRole) =>
    r === 'eye' || r === 'lip' || r === 'tongue' || r === 'jaw' || r === 'nose';
  const isTorsoRole = (r: BoneRole) => r === 'hips' || r === 'spine' || r === 'chest' || r === 'neck';

  for (let i = 0; i < vCount; i++) {
    p.set(worldVertices[i * 3], worldVertices[i * 3 + 1], worldVertices[i * 3 + 2]);

    const vRelX = p.x - lm.torsoCenterX;
    const isLeftSide = vRelX > crossMargin;
    const isRightSide = vRelX < -crossMargin;
    const isInHead = p.y >= lm.headMinY - lm.height * 0.02;
    const isInLowerBody = p.y < lm.hipY + lm.height * 0.02;
    const isFarOutArm =
      Math.abs(vRelX) > lm.torsoHalfWidth * 1.12 &&
      p.y >= lm.hipY - lm.height * 0.16;

    topIdx[0] = activeSegments[0].boneIndex;
    topIdx[1] = activeSegments[0].boneIndex;
    topIdx[2] = activeSegments[0].boneIndex;
    topIdx[3] = activeSegments[0].boneIndex;
    topDist[0] = Infinity;
    topDist[1] = Infinity;
    topDist[2] = Infinity;
    topDist[3] = Infinity;

    for (let s = 0; s < activeSegments.length; s++) {
      const seg = activeSegments[s];
      let d = pointToSegmentDistance(p, seg.start, seg.end);

      // Aislamiento estricto izquierda/derecha para evitar deformaciones cruzadas
      if (seg.side === 'left' && isRightSide) {
        d = d * 6.0 + lm.height * 0.45;
      } else if (seg.side === 'right' && isLeftSide) {
        d = d * 6.0 + lm.height * 0.45;
      }

      // Aislamiento por zona corporal
      if (isFaceRole(seg.role) && !isInHead) {
        d = d * 5.0 + lm.height * 0.5;
      }
      if (seg.role === 'head' && !isInHead && p.y < lm.neckY - lm.height * 0.04) {
        d = d * 2.5 + lm.height * 0.18;
      }
      if (isLegRole(seg.role) && !isInLowerBody) {
        d = d * 3.8 + lm.height * 0.25;
      }
      if (isArmRole(seg.role) && seg.role !== 'shoulder' && !isFarOutArm && Math.abs(vRelX) < lm.torsoHalfWidth * 0.85) {
        d = d * 3.2 + lm.height * 0.2;
      }
      if (isTorsoRole(seg.role) && isFarOutArm) {
        d = d * 3.0 + lm.height * 0.18;
      }
      if (isTorsoRole(seg.role) && p.y < lm.crotchY - lm.height * 0.06) {
        d = d * 2.8 + lm.height * 0.22;
      }

      // Insertar en top-4 más cercanos
      if (d < topDist[3]) {
        let pos = 3;
        while (pos > 0 && d < topDist[pos - 1]) {
          topDist[pos] = topDist[pos - 1];
          topIdx[pos] = topIdx[pos - 1];
          pos--;
        }
        topDist[pos] = d;
        topIdx[pos] = seg.boneIndex;
      }
    }

    // Decaimiento inverso a la 4ta potencia para movimientos firmes y transiciones limpias
    const minD = Math.max(topDist[0], EPS);
    let wSum = 0;
    const rawW = [0, 0, 0, 0];
    for (let k = 0; k < 4; k++) {
      if (!Number.isFinite(topDist[k])) {
        rawW[k] = 0;
        continue;
      }
      const ratio = Math.max(topDist[k], minD) / minD;
      // Si un hueso secundario está mucho más lejos (> 3.2x), su influencia se desvanece a 0
      if (k > 0 && ratio > 3.2) {
        rawW[k] = 0;
      } else {
        rawW[k] = 1 / Math.pow(ratio, 4);
      }
      wSum += rawW[k];
    }

    if (wSum <= EPS) {
      rawW[0] = 1;
      rawW[1] = 0;
      rawW[2] = 0;
      rawW[3] = 0;
      wSum = 1;
    }

    const base = i * 4;
    for (let k = 0; k < 4; k++) {
      skinIndices[base + k] = topIdx[k];
      skinWeights[base + k] = rawW[k] / wSum;
    }
  }

  return { skinIndices, skinWeights };
}

/**
 * Construye los segmentos de huesos a partir de un THREE.Skeleton para el cálculo de pesos.
 */
function buildSkeletonSegments(
  skeleton: THREE.Skeleton,
  boneToId: Map<THREE.Bone, string>,
  boneSet: Set<THREE.Bone>
): SkinWeightBoneSegment[] {
  const worldPosByBone = new Map<THREE.Bone, THREE.Vector3>();
  for (const bone of skeleton.bones) {
    bone.updateWorldMatrix(true, false);
    const wp = new THREE.Vector3();
    bone.getWorldPosition(wp);
    worldPosByBone.set(bone, wp);
  }

  return skeleton.bones.map((bone, boneIndex) => {
    const start = worldPosByBone.get(bone)!.clone();
    const classified = classifyBoneRole(bone.name || boneToId.get(bone) || `Hueso_${boneIndex}`);
    const childBones = bone.children.filter(
      (c): c is THREE.Bone => (c as THREE.Bone).isBone && boneSet.has(c as THREE.Bone)
    );
    let end = start.clone();
    if (childBones.length === 1) {
      end = worldPosByBone.get(childBones[0])!.clone();
    } else if (childBones.length > 1) {
      // Hacia el promedio de los hijos directos para torso/cadera/pecho
      const avg = new THREE.Vector3();
      for (const c of childBones) avg.add(worldPosByBone.get(c)!);
      avg.divideScalar(childBones.length);
      end = start.clone().lerp(avg, 0.75);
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
 * Recalcula los pesos de piel y matrices inversas de enlace de todos los SkinnedMesh del modelo
 * usando las posiciones actuales de los huesos corregidos.
 */
export function recalculateModelSkinWeights(
  root: THREE.Object3D,
  bones: THREE.Bone[],
  boneToId: Map<THREE.Bone, string>
): number {
  root.updateMatrixWorld(true);
  const geom = collectModelGeometryData(root);
  const lm = computeAnatomicalLandmarks(geom);
  const boneSet = new Set(bones);
  const tmpV = new THREE.Vector3();

  let reweightedCount = 0;

  root.traverse((obj) => {
    const skinned = obj as THREE.SkinnedMesh;
    if (!skinned.isSkinnedMesh || !skinned.skeleton || !skinned.geometry) return;
    const posAttr = skinned.geometry.attributes.position as THREE.BufferAttribute | undefined;
    if (!posAttr || posAttr.count === 0) return;

    // Actualizar matrices inversas de enlace para que la malla no se deforme en pose de reposo
    skinned.bindMatrix.copy(skinned.matrixWorld);
    skinned.bindMatrixInverse.copy(skinned.matrixWorld).invert();
    skinned.skeleton.calculateInverses();

    // Coordenadas reales de cada vértice en espacio mundo
    const worldVerts = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(skinned.matrixWorld);
      worldVerts[i * 3] = tmpV.x;
      worldVerts[i * 3 + 1] = tmpV.y;
      worldVerts[i * 3 + 2] = tmpV.z;
    }

    const segments = buildSkeletonSegments(skinned.skeleton, boneToId, boneSet);
    const { skinIndices, skinWeights } = computeDistanceSkinWeights(worldVerts, segments, lm);

    skinned.geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    skinned.geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
    skinned.geometry.attributes.skinIndex.needsUpdate = true;
    skinned.geometry.attributes.skinWeight.needsUpdate = true;

    skinned.skeleton.update();
    reweightedCount++;
  });

  return reweightedCount;
}

/**
 * Si un modelo tiene huesos y mallas sueltas (sin SkinnedMesh y sin ser hijas directas de un hueso),
 * las convierte a SkinnedMesh vinculadas al esqueleto para que al mover un hueso se mueva la malla.
 */
function convertLooseMeshesToSkinned(
  root: THREE.Object3D,
  bones: THREE.Bone[],
  boneToId: Map<THREE.Bone, string>
): number {
  if (bones.length === 0) return 0;

  let hasSkinned = false;
  let hasBoneParentedMesh = false;
  const boneSet = new Set(bones);
  const looseMeshes: THREE.Mesh[] = [];

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData?.__isRigHelper) return;
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      hasSkinned = true;
      return;
    }
    let cur: THREE.Object3D | null = mesh.parent;
    let underBone = false;
    while (cur && cur !== root) {
      if (boneSet.has(cur as THREE.Bone)) {
        underBone = true;
        break;
      }
      cur = cur.parent;
    }
    if (underBone) {
      hasBoneParentedMesh = true;
    } else {
      looseMeshes.push(mesh);
    }
  });

  // No convertir modelos compuestos rígidos cuyos meshes ya cuelgan de cada hueso (ej. Maniquí de prueba)
  if (hasSkinned || hasBoneParentedMesh || looseMeshes.length === 0) {
    return 0;
  }

  root.updateMatrixWorld(true);
  const sharedSkeleton = new THREE.Skeleton(bones);
  sharedSkeleton.calculateInverses();
  const geomData = collectModelGeometryData(root);
  const lm = computeAnatomicalLandmarks(geomData);
  const segments = buildSkeletonSegments(sharedSkeleton, boneToId, boneSet);
  const tmpV = new THREE.Vector3();

  let converted = 0;
  for (const mesh of looseMeshes) {
    const parent = mesh.parent;
    if (!parent || !mesh.geometry) continue;
    const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
    if (!posAttr || posAttr.count === 0) continue;

    const geo = mesh.geometry.clone();
    const worldVerts = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
      worldVerts[i * 3] = tmpV.x;
      worldVerts[i * 3 + 1] = tmpV.y;
      worldVerts[i * 3 + 2] = tmpV.z;
    }
    const { skinIndices, skinWeights } = computeDistanceSkinWeights(worldVerts, segments, lm);
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

    const skinned = new THREE.SkinnedMesh(geo, mesh.material);
    skinned.name = mesh.name;
    skinned.position.copy(mesh.position);
    skinned.quaternion.copy(mesh.quaternion);
    skinned.scale.copy(mesh.scale);
    skinned.castShadow = mesh.castShadow;
    skinned.receiveShadow = mesh.receiveShadow;
    skinned.updateMatrixWorld(true);

    parent.add(skinned);
    parent.remove(mesh);
    skinned.updateMatrixWorld(true);
    skinned.bind(sharedSkeleton, skinned.matrixWorld);
    converted++;
  }

  return converted;
}

/**
 * Mueve un único hueso a una nueva posición en espacio mundo preservando la posición
 * visual en pantalla de TODAS sus mallas rígidas descendientes (no-SkinnedMesh)
 * sin alterar la forma visible del modelo.
 */
export function moveBoneToWorldPositionPreserveMeshes(
  bone: THREE.Bone,
  targetWorldPos: THREE.Vector3,
  boneSet: Set<THREE.Bone>
): void {
  const parent = bone.parent;
  if (!parent) return;

  bone.updateMatrixWorld(true);

  // Guardar matrices mundiales de TODAS las mallas rígidas descendientes (hijos, nietos, etc.)
  const savedRigidMeshes: Array<{ mesh: THREE.Object3D; worldMat: THREE.Matrix4 }> = [];
  bone.traverse((obj) => {
    if (obj === bone) return;
    if ((obj as THREE.Mesh).isMesh && !(obj as THREE.SkinnedMesh).isSkinnedMesh && !obj.userData?.__isRigHelper) {
      savedRigidMeshes.push({
        mesh: obj,
        worldMat: obj.matrixWorld.clone(),
      });
    }
  });

  // También guardar cualquier hijo directo no-hueso (por si es un Group con mallas)
  for (const child of bone.children) {
    if (!boneSet.has(child as THREE.Bone) && !(child as THREE.Mesh).isMesh && !child.userData?.__isRigHelper) {
      savedRigidMeshes.push({
        mesh: child,
        worldMat: child.matrixWorld.clone(),
      });
    }
  }

  // Calcular posición local respecto al padre
  parent.updateMatrixWorld(true);
  const localPos = parent.worldToLocal(targetWorldPos.clone());
  bone.position.copy(localPos);
  bone.updateMatrixWorld(true);

  // Restaurar matrices mundiales de las mallas rígidas (de padre a hijo según orden de traverse)
  const invParentMat = new THREE.Matrix4();
  const relMat = new THREE.Matrix4();
  for (const { mesh, worldMat } of savedRigidMeshes) {
    if (!mesh.parent) continue;
    mesh.parent.updateWorldMatrix(true, false);
    invParentMat.copy(mesh.parent.matrixWorld).invert();
    relMat.multiplyMatrices(invParentMat, worldMat);
    relMat.decompose(mesh.position, mesh.quaternion, mesh.scale);
    mesh.updateMatrixWorld(true);
  }
}

/**
 * Ejecuta el proceso completo "Ajustar esqueleto al modelo":
 * 1) Lee vértices reales y calcula límites (ancho, alto, profundidad).
 * 2) Detecta el frente y gira modelo + esqueleto juntos hacia la cámara (+Z).
 * 3) Reubica cada hueso dentro de la malla sobre los centroides de vértices de su zona.
 * 4) Recalcula matrices inversas de enlace y pesos de piel por distancia.
 */
export function fitSkeletonToModel(
  root: THREE.Object3D,
  bones: THREE.Bone[],
  boneToId: Map<THREE.Bone, string>,
  restPositions: Map<string, THREE.Vector3>,
  restQuaternions: Map<string, THREE.Quaternion>,
  restEulers: Map<string, THREE.Euler>
): FitSkeletonResult {
  // Paso 0: asegurar pose limpia de los huesos antes de leer límites
  root.updateMatrixWorld(true);
  const boneSet = new Set(bones);

  // Paso 1: leer vértices reales y límites del modelo
  const initialGeom = collectModelGeometryData(root);

  // Construir lista de huesos actuales para detección de frente y clasificación
  const buildBoneZones = (): BoneZoneData[] => {
    root.updateMatrixWorld(true);
    return bones.map((bone) => {
      const id = boneToId.get(bone) ?? bone.uuid;
      const wp = new THREE.Vector3();
      bone.getWorldPosition(wp);
      const parentBone =
        bone.parent && boneSet.has(bone.parent as THREE.Bone) ? (bone.parent as THREE.Bone) : null;
      return {
        id,
        name: bone.name || id,
        parentId: parentBone ? boneToId.get(parentBone) ?? null : null,
        worldPos: wp,
        classified: classifyBoneRole(bone.name || id),
      };
    });
  };

  // Paso 2: detectar frente y girar MODELO Y ESQUELETO JUNTOS (rotando root)
  const preZones = buildBoneZones();
  const { yawRad, frontAxisLabel } = detectModelFrontYaw(initialGeom, preZones);

  if (Math.abs(yawRad) > 0.01) {
    const qRot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    root.quaternion.premultiply(qRot);
    root.updateMatrixWorld(true);

    // Re-centrar X/Z y apoyar base exactamente en y = 0 manteniendo juntos modelo y esqueleto
    const postRotGeom = collectModelGeometryData(root);
    const postCenter = postRotGeom.box.getCenter(new THREE.Vector3());
    root.position.x -= postCenter.x;
    root.position.z -= postCenter.z;
    root.position.y -= postRotGeom.box.min.y;
    root.updateMatrixWorld(true);
  }

  // Re-leer vértices ya alineados hacia +Z
  const alignedGeom = collectModelGeometryData(root);
  const alignedZones = buildBoneZones();

  // Paso 3: reubicar cada hueso dentro de la malla sobre los centroides cercanos
  let adjustedBonesCount = 0;
  if (bones.length > 0) {
    // Guardar las matrices mundiales originales de TODAS las mallas rígidas (no-SkinnedMesh)
    // ANTES de mover ningún hueso, para que jamás se desplacen ni se hundan los pies/manos
    const rigidMeshes: Array<{ mesh: THREE.Object3D; worldMat: THREE.Matrix4 }> = [];
    root.traverse((obj) => {
      if (
        (obj as THREE.Mesh).isMesh &&
        !(obj as THREE.SkinnedMesh).isSkinnedMesh &&
        !obj.userData?.__isRigHelper
      ) {
        rigidMeshes.push({
          mesh: obj,
          worldMat: obj.matrixWorld.clone(),
        });
      }
    });

    const targets = computeAdjustedBoneWorldPositions(alignedGeom, alignedZones);

    // Aplicar de forma top-down (bones ya está ordenado padres antes que hijos)
    for (const bone of bones) {
      const id = boneToId.get(bone);
      if (!id) continue;
      const targetPos = targets.get(id);
      if (!targetPos) continue;

      const currentWorld = new THREE.Vector3();
      bone.getWorldPosition(currentWorld);
      const boneMovedDist = currentWorld.distanceTo(targetPos);

      // Si es un modelo rígido (con mallas hijas directas de cada hueso) y el hueso ya está
      // dentro de la malla y muy cerca del centroide de su zona, preservar su pivote exacto
      const isBoneParentedRigid = rigidMeshes.length > 0;
      const isAlreadyInside = alignedGeom.box.containsPoint(currentWorld);
      if (isBoneParentedRigid && isAlreadyInside && boneMovedDist < alignedGeom.size.y * 0.14) {
        continue;
      }

      if (boneMovedDist > 0.002) {
        adjustedBonesCount++;
      }

      const parent = bone.parent;
      if (!parent) continue;
      parent.updateWorldMatrix(true, false);
      const localPos = parent.worldToLocal(targetPos.clone());
      bone.position.copy(localPos);
      bone.updateMatrixWorld(true);
    }

    // Restaurar exactamente las matrices mundiales de TODAS las mallas rígidas
    const invParentMat = new THREE.Matrix4();
    const relMat = new THREE.Matrix4();
    for (const { mesh, worldMat } of rigidMeshes) {
      if (!mesh.parent) continue;
      mesh.parent.updateWorldMatrix(true, false);
      invParentMat.copy(mesh.parent.matrixWorld).invert();
      relMat.multiplyMatrices(invParentMat, worldMat);
      relMat.decompose(mesh.position, mesh.quaternion, mesh.scale);
      mesh.updateMatrixWorld(true);
    }

    root.updateMatrixWorld(true);

    // Actualizar pose de reposo con los huesos ya ajustados
    for (const bone of bones) {
      const id = boneToId.get(bone);
      if (!id) continue;
      restPositions.set(id, bone.position.clone());
      restQuaternions.set(id, bone.quaternion.clone());
      restEulers.set(id, bone.rotation.clone());
    }
  }

  // Paso 4: convertir mallas sueltas sin skin si aplica y recalcular pesos de piel por distancia
  const convertedMeshesCount = convertLooseMeshesToSkinned(root, bones, boneToId);
  const reweightedMeshesCount = recalculateModelSkinWeights(root, bones, boneToId);

  return {
    report: {
      dimensions: alignedGeom.dimensions,
      rotatedDegrees: Math.round(THREE.MathUtils.radToDeg(yawRad)),
      frontAxisLabel,
      adjustedBones: adjustedBonesCount,
      reweightedMeshes: reweightedMeshesCount,
      convertedMeshes: convertedMeshesCount,
    },
    adjustedBonesCount,
    reweightedMeshesCount,
    convertedMeshesCount,
    rotatedRadians: yawRad,
  };
}
