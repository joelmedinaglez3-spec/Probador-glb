import * as THREE from 'three';

export const MIN_TILT_DEG = -90;
export const MAX_TILT_DEG = 90;

export function clampTiltDegrees(rawDeg: number): number {
  if (!Number.isFinite(rawDeg)) return 0;
  return Math.max(MIN_TILT_DEG, Math.min(MAX_TILT_DEG, Math.round(rawDeg)));
}

/**
 * Aplica la inclinación independiente del modelo GLB completo (en grados) sobre el grupo pivote
 * que envuelve tanto la malla como el esqueleto, sin modificar la pose ni ningún hueso.
 * Positivo = inclina hacia enfrente (+Z); negativo = inclina hacia atrás (−Z).
 */
export function applyModelTilt(pivotGroup: THREE.Object3D, tiltDeg: number): number {
  const clamped = clampTiltDegrees(tiltDeg);
  pivotGroup.rotation.set(THREE.MathUtils.degToRad(clamped), 0, 0);
  pivotGroup.updateMatrixWorld(true);
  return clamped;
}

// Helpers reutilizables para evitar asignaciones repetidas en tiempo real
const _invModelMat = new THREE.Matrix4();
const _childModelMat = new THREE.Matrix4();
const _boneParentWorldQuat = new THREE.Quaternion();
const _modelWorldQuat = new THREE.Quaternion();
const _invModelWorldQuat = new THREE.Quaternion();
const _boneParentModelQuat = new THREE.Quaternion();
const _axisLocal = new THREE.Vector3();
const _qPitch = new THREE.Quaternion();
const _newBoneWorldMat = new THREE.Matrix4();
const _invNewBoneWorldMat = new THREE.Matrix4();
const _targetChildWorldMat = new THREE.Matrix4();
const _relChildMat = new THREE.Matrix4();

/**
 * Aplica un delta de inclinación hacia enfrente/atrás (alrededor del eje X local del modelo)
 * ÚNICAMENTE al hueso indicado, compensando cada hueso hijo directo para que ningún otro hueso
 * ni el modelo completo se muevan de posición ni de orientación.
 *
 * Funciona simultáneamente e independientemente junto con `applyModelTilt`.
 */
export function applyIndependentBoneTiltDelta(
  bone: THREE.Bone,
  modelPivot: THREE.Object3D,
  deltaDeg: number,
  boneSet: Set<THREE.Bone>
): void {
  if (!Number.isFinite(deltaDeg) || Math.abs(deltaDeg) < 1e-5) return;

  modelPivot.updateMatrixWorld(true);
  bone.updateMatrixWorld(true);

  const deltaRad = THREE.MathUtils.degToRad(deltaDeg);

  // 1) Guardar matriz exacta de cada hueso hijo directo en el espacio del modelo (pivote)
  //    para restaurar tanto posición como orientación después de inclinar solo este hueso.
  _invModelMat.copy(modelPivot.matrixWorld).invert();
  const savedChildBones: Array<{ child: THREE.Bone; matInModel: THREE.Matrix4 }> = [];
  for (const child of bone.children) {
    if ((child as THREE.Bone).isBone && boneSet.has(child as THREE.Bone)) {
      _childModelMat.multiplyMatrices(_invModelMat, child.matrixWorld);
      savedChildBones.push({
        child: child as THREE.Bone,
        matInModel: _childModelMat.clone(),
      });
    }
  }

  // 2) Convertir el eje X del modelo (1, 0, 0) al espacio local del padre del hueso
  modelPivot.getWorldQuaternion(_modelWorldQuat);
  _invModelWorldQuat.copy(_modelWorldQuat).invert();
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    bone.parent.getWorldQuaternion(_boneParentWorldQuat);
  } else {
    _boneParentWorldQuat.identity();
  }
  _boneParentModelQuat.multiplyQuaternions(_invModelWorldQuat, _boneParentWorldQuat);

  // Eje de inclinación (X del modelo) expresado en el espacio del padre del hueso
  _axisLocal.set(1, 0, 0).applyQuaternion(_boneParentModelQuat.clone().invert()).normalize();
  _qPitch.setFromAxisAngle(_axisLocal, deltaRad);

  // Rotar SOLO este hueso alrededor de su propio pivote en el eje adelante/atrás del modelo
  bone.quaternion.premultiply(_qPitch);
  bone.updateMatrixWorld(true);

  // 3) Compensar cada hueso hijo directo para que conserve exactamente su posición y orientación
  //    en el espacio del modelo (ningún otro hueso se desplaza ni gira).
  if (savedChildBones.length > 0) {
    _newBoneWorldMat.copy(bone.matrixWorld);
    _invNewBoneWorldMat.copy(_newBoneWorldMat).invert();

    for (const { child, matInModel } of savedChildBones) {
      _targetChildWorldMat.multiplyMatrices(modelPivot.matrixWorld, matInModel);
      _relChildMat.multiplyMatrices(_invNewBoneWorldMat, _targetChildWorldMat);
      _relChildMat.decompose(child.position, child.quaternion, child.scale);
      child.updateMatrixWorld(true);
    }
  }

  modelPivot.updateMatrixWorld(true);
}
