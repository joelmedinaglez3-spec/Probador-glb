import * as THREE from 'three';
import type { BoneInfo, ExportedMotionJSON } from '../types/rig';

export interface DiscoveredRig {
  bones: THREE.Bone[];
  boneInfo: BoneInfo[];
  restQuaternions: Map<string, THREE.Quaternion>;
  restEulers: Map<string, THREE.Euler>;
  restPositions: Map<string, THREE.Vector3>;
  idToBone: Map<string, THREE.Bone>;
  boneToId: Map<THREE.Bone, string>;
  hasSkinnedMesh: boolean;
  meshCount: number;
}

/**
 * Detecta renderizadores WebGL por software (SwiftShader, llvmpipe, etc.)
 * para ajustar el costo de renderizado sin alterar el contenido de la escena.
 */
export function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param) ?? '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

/**
 * Escala y centra el modelo cargado para que repose sobre y = 0 con proporciones cómodas.
 */
export function fitModelToStage(model: THREE.Object3D): {
  size: THREE.Vector3;
  center: THREE.Vector3;
  scaleFactor: number;
} {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);

  if (box.isEmpty()) {
    return {
      size: new THREE.Vector3(1, 1, 1),
      center: new THREE.Vector3(0, 0.5, 0),
      scaleFactor: 1,
    };
  }

  const rawSize = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.001);
  const targetHeight = 2.0;
  const scaleFactor = targetHeight / maxDim;

  model.scale.multiplyScalar(scaleFactor);
  model.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(model);
  const scaledCenter = scaledBox.getCenter(new THREE.Vector3());

  // Centrar en X/Z y apoyar base exactamente en y = 0
  model.position.x -= scaledCenter.x;
  model.position.z -= scaledCenter.z;
  model.position.y -= scaledBox.min.y;
  model.updateMatrixWorld(true);

  const finalBox = new THREE.Box3().setFromObject(model);
  return {
    size: finalBox.getSize(new THREE.Vector3()),
    center: finalBox.getCenter(new THREE.Vector3()),
    scaleFactor,
  };
}

/**
 * Detecta si un archivo GLB fue exportado por Probador GLB (marca extras.__probadorExported).
 * Si es así, al volver a cargarlo NO debe reescalarse ni desplazarse con fitModelToStage,
 * conservando exactamente su escala, medidas y posición de huesos.
 */
export function hasProbadorExportedMarker(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((obj) => {
    if (!found && obj.userData?.__probadorExported === true) {
      found = true;
    }
  });
  return found;
}

/**
 * Restaura como THREE.Bone reales los nodos que fueron exportados por Probador GLB
 * con la marca userData.__probadorBone === true pero sin estar referenciados por un skin
 * (por ejemplo, modelos con mallas rígidas acopladas a huesos como el Maniquí de prueba).
 * Conserva exactamente jerarquía, nombre, posición, rotación y escala.
 */
export function restoreExportedBoneNodes(root: THREE.Object3D): number {
  const toReplace: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (!(obj as THREE.Bone).isBone && obj.userData?.__probadorBone === true && obj.parent) {
      toReplace.push(obj);
    }
  });

  // Reemplazar de abajo hacia arriba (hijos antes que padres) o simplemente
  // mantener las referencias exactas en parent.children sin alterar transformaciones.
  for (const oldObj of toReplace) {
    const parent = oldObj.parent;
    if (!parent) continue;
    const bone = new THREE.Bone();
    bone.name = oldObj.name;
    bone.position.copy(oldObj.position);
    bone.quaternion.copy(oldObj.quaternion);
    bone.scale.copy(oldObj.scale);
    bone.up.copy(oldObj.up);
    bone.visible = oldObj.visible;
    bone.castShadow = oldObj.castShadow;
    bone.receiveShadow = oldObj.receiveShadow;
    bone.frustumCulled = oldObj.frustumCulled;
    bone.renderOrder = oldObj.renderOrder;
    bone.layers.mask = oldObj.layers.mask;
    bone.userData = { ...oldObj.userData };
    bone.matrixAutoUpdate = oldObj.matrixAutoUpdate;
    bone.matrix.copy(oldObj.matrix);

    const children = oldObj.children.slice();
    for (const child of children) {
      child.parent = bone;
      bone.children.push(child);
    }
    oldObj.children.length = 0;

    const idx = parent.children.indexOf(oldObj);
    if (idx !== -1) {
      parent.children[idx] = bone;
      bone.parent = parent;
    }
    oldObj.parent = null;
  }

  if (toReplace.length > 0) {
    root.updateMatrixWorld(true);
  }
  return toReplace.length;
}

/**
 * Recopila todos los huesos únicos de un modelo GLB (desde SkinnedMesh y jerarquía Bone)
 * y guarda su pose original para poder restablecerlos con exactitud.
 */
export function discoverModelRig(root: THREE.Object3D): DiscoveredRig {
  const uniqueBones: THREE.Bone[] = [];
  const seen = new Set<THREE.Bone>();
  let hasSkinnedMesh = false;
  let meshCount = 0;

  const addBone = (b: THREE.Bone) => {
    if (!seen.has(b)) {
      seen.add(b);
      uniqueBones.push(b);
    }
  };

  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      meshCount++;
    }
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      hasSkinnedMesh = true;
      const skinned = obj as THREE.SkinnedMesh;
      if (skinned.skeleton && Array.isArray(skinned.skeleton.bones)) {
        for (const bone of skinned.skeleton.bones) {
          if (bone) addBone(bone);
        }
      }
    }
    if ((obj as THREE.Bone).isBone) {
      addBone(obj as THREE.Bone);
    }
  });

  // Ordenar manteniendo padres antes que hijos (recorrido top-down desde raíces)
  const boneSet = new Set(uniqueBones);
  const ordered: THREE.Bone[] = [];
  const visited = new Set<THREE.Bone>();

  const visit = (bone: THREE.Bone) => {
    if (visited.has(bone)) return;
    visited.add(bone);
    ordered.push(bone);
    for (const child of bone.children) {
      if ((child as THREE.Bone).isBone && boneSet.has(child as THREE.Bone)) {
        visit(child as THREE.Bone);
      }
    }
  };

  for (const b of uniqueBones) {
    if (!b.parent || !boneSet.has(b.parent as THREE.Bone)) {
      visit(b);
    }
  }
  for (const b of uniqueBones) {
    visit(b);
  }

  const boneToId = new Map<THREE.Bone, string>();
  const idToBone = new Map<string, THREE.Bone>();
  const restQuaternions = new Map<string, THREE.Quaternion>();
  const restEulers = new Map<string, THREE.Euler>();
  const restPositions = new Map<string, THREE.Vector3>();
  const nameCounts = new Map<string, number>();

  ordered.forEach((bone, index) => {
    const rawName = bone.name?.trim() || `Hueso_${index + 1}`;
    const count = (nameCounts.get(rawName) ?? 0) + 1;
    nameCounts.set(rawName, count);
    const id = count === 1 ? `b_${index}_${rawName}` : `b_${index}_${rawName}_${count}`;
    boneToId.set(bone, id);
    idToBone.set(id, bone);
    restQuaternions.set(id, bone.quaternion.clone());
    restEulers.set(id, bone.rotation.clone());
    restPositions.set(id, bone.position.clone());
  });

  const boneInfo: BoneInfo[] = ordered.map((bone, index) => {
    const id = boneToId.get(bone)!;
    let depth = 0;
    let curr: THREE.Object3D | null = bone.parent;
    while (curr) {
      if (boneSet.has(curr as THREE.Bone)) {
        depth++;
      }
      curr = curr.parent;
    }
    const parentBone =
      bone.parent && boneSet.has(bone.parent as THREE.Bone)
        ? (bone.parent as THREE.Bone)
        : null;

    return {
      id,
      name: bone.name?.trim() || `Hueso ${index + 1}`,
      depth: Math.min(depth, 8),
      parentId: parentBone ? boneToId.get(parentBone) ?? null : null,
    };
  });

  return {
    bones: ordered,
    boneInfo,
    restQuaternions,
    restEulers,
    restPositions,
    idToBone,
    boneToId,
    hasSkinnedMesh,
    meshCount,
  };
}

/**
 * Libera geometrías, materiales y texturas de una jerarquía Three.js.
 */
export function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      geometries.add(mesh.geometry);
    }
    if (mesh.material) {
      const matList = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of matList) {
        materials.add(m);
        for (const key of Object.keys(m)) {
          const val = (m as unknown as Record<string, unknown>)[key];
          if (val && typeof val === 'object' && (val as THREE.Texture).isTexture) {
            textures.add(val as THREE.Texture);
          }
        }
      }
    }
  });

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  textures.forEach((t) => t.dispose());
}

/**
 * Genera una textura radial suave para sombra de contacto bajo el modelo.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.06,
    size / 2,
    size / 2,
    size * 0.48
  );
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Descarga un archivo JSON con el movimiento grabado.
 */
export function downloadMotionJSON(data: ExportedMotionJSON): void {
  const safeName =
    data.nombre
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/gi, '_')
      .replace(/^_+|_+$/g, '') || 'movimiento';
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeName}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Formatea segundos con 2 decimales (ej. 1.25 s).
 */
export function formatSeconds(value: number): string {
  return `${Math.max(0, value).toFixed(2)} s`;
}

/**
 * Exporta una jerarquía Three.js (con esqueleto adaptado, pesos de piel y animaciones)
 * a un archivo binario .glb y lo descarga localmente en el navegador.
 */
export async function exportModelToGLB(
  root: THREE.Object3D,
  animations: THREE.AnimationClip[],
  originalFileName: string
): Promise<string> {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const exporter = new GLTFExporter();

  const baseName =
    originalFileName
      .replace(/\.(glb|gltf)$/i, '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/gi, '_')
      .replace(/^_+|_+$/g, '') || 'modelo';
  const outName = `${baseName}_corregido.glb`;

  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      root,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          reject(new Error('El exportador no generó un archivo binario GLB válido.'));
        }
      },
      (err) => reject(err),
      {
        binary: true,
        animations,
        onlyVisible: false,
      }
    );
  });

  const blob = new Blob([buffer], { type: 'model/gltf-binary' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = outName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);

  return outName;
}

