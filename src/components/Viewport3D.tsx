import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type {
  AnimationInfo,
  AnimationPlaybackState,
  AutoAnimationState,
  AutoRigBoneCounts,
  BoneEulerDeg,
  BonePoseRecord,
  LoadedModelSummary,
  SkeletonFitReport,
} from '../types/rig';
import type {
  AnimationOwner,
  BoneMetaEntry,
  HipOffset3D,
  MotionRecord,
} from '../types/motion';
import {
  buildAnimationClipsFromMotions,
  mergeExportAnimationClips,
} from '../lib/glbAnimationExport';
import type { RigPresetContext } from '../lib/motionPresets';
import { classifyBoneRole } from '../lib/skeletonFit';
import {
  createContactShadowTexture,
  detectSoftwareWebGL,
  discoverModelRig,
  disposeObject3D,
  exportModelToGLB,
  fitModelToStage,
  hasProbadorExportedMarker,
  restoreExportedBoneNodes,
  type DiscoveredRig,
} from '../lib/threeUtils';
import {
  collectModelGeometryData,
  fitSkeletonToModel,
  moveBoneToWorldPositionPreserveMeshes,
  recalculateModelSkinWeights,
} from '../lib/skeletonFit';
import {
  applyAutoAnimFrame,
  createAutoAnimRuntime,
  resolveAutoRigBones,
  stepAutoAnimation,
  type AutoAnimRuntime,
  type AutoRigMap,
} from '../lib/autoAnimation';
import { generateAutomaticSkeleton } from '../lib/autoRigGenerator';
import {
  applyIndependentBoneTiltDelta,
  applyModelTilt,
  clampTiltDegrees,
} from '../lib/independentTilt';
import { createSampleRiggedModel } from '../lib/sampleModel';

export interface Viewport3DHandle {
  loadFile: (file: File) => Promise<void>;
  loadSample: () => void;
  setBoneRotation: (boneId: string, eulerDeg: BoneEulerDeg) => void;
  getBoneRotation: (boneId: string) => BoneEulerDeg;
  resetBone: (boneId: string) => void;
  resetAllBones: () => void;
  captureAllBonePoses: () => Record<string, BonePoseRecord>;
  applyInterpolatedPose: (
    fromPoses: Record<string, BonePoseRecord>,
    toPoses: Record<string, BonePoseRecord>,
    alpha: number
  ) => void;
  applySinglePose: (poses: Record<string, BonePoseRecord>) => void;
  playAnimation: (index: number) => void;
  pauseAnimation: () => void;
  stopAnimation: () => void;
  seekAnimation: (time: number) => void;
  setAnimationSpeed: (speed: number) => void;
  resetCamera: () => void;
  fitSkeleton: () => SkeletonFitReport | null;
  saveManualRigAdjustment: () => SkeletonFitReport | null;
  discardManualRigAdjustment: () => void;
  exportCorrectedGLB: (
    fileName: string,
    savedMotions?: MotionRecord[]
  ) => Promise<{
    fileName: string;
    exportedClipCount: number;
    savedClipCount: number;
    exportedBoneCount: number;
  }>;
  setModelTilt: (tiltDeg: number) => void;
  setBoneIndependentTilt: (boneId: string, tiltDeg: number) => void;
  resetBoneIndependentTilt: (boneId: string) => void;
  getBoneIndependentTilt: (boneId: string) => number;
  applyEvaluatedPose: (
    poses: Record<string, BonePoseRecord>,
    hipOffset?: HipOffset3D,
    resetUncontrolled?: boolean
  ) => void;
  captureCurrentFrameWithHip: () => {
    poses: Record<string, BonePoseRecord>;
    hipOffset: HipOffset3D;
    boneMeta: Record<string, BoneMetaEntry>;
  };
  getRigPresetContext: () => RigPresetContext | null;
  clearAutoRuntime: () => void;
}

interface Viewport3DProps {
  showSkeleton: boolean;
  selectedBoneId: string | null;
  isTimelinePlaying: boolean;
  animationOwner?: AnimationOwner;
  autoAnimState: AutoAnimationState;
  onModelLoaded: (summary: LoadedModelSummary) => void;
  onModelError: (message: string) => void;
  onLoadingChange: (loading: boolean) => void;
  onAnimationStateChange: (state: AnimationPlaybackState) => void;
  onFileDropped: (file: File) => void;
  onManualBoneEdit?: () => void;
  onBoneSelectFromViewport?: (boneId: string) => void;
  onManualBonePositionChanged?: (dirty: boolean) => void;
  onAutoRigCountsChange?: (counts: AutoRigBoneCounts | null) => void;
}

// Helpers reutilizables para evitar recolección de basura por cuadro
const _qDelta = new THREE.Quaternion();
const _qInvRest = new THREE.Quaternion();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qOut = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'XYZ');
const _worldPos = new THREE.Vector3();
const _worldQuat = new THREE.Quaternion();
const _camTargetGoal = new THREE.Vector3();
const _camPosGoal = new THREE.Vector3();

function computeRelativeEulerDeg(
  bone: THREE.Bone,
  restQuat: THREE.Quaternion
): BoneEulerDeg {
  _qInvRest.copy(restQuat).invert();
  _qDelta.copy(_qInvRest).multiply(bone.quaternion);
  _euler.setFromQuaternion(_qDelta, 'XYZ');
  return {
    x: Math.round(THREE.MathUtils.radToDeg(_euler.x)),
    y: Math.round(THREE.MathUtils.radToDeg(_euler.y)),
    z: Math.round(THREE.MathUtils.radToDeg(_euler.z)),
  };
}

export const Viewport3D = forwardRef<Viewport3DHandle, Viewport3DProps>(
  (
    {
      showSkeleton,
      selectedBoneId,
      isTimelinePlaying,
      animationOwner = 'none',
      autoAnimState,
      onModelLoaded,
      onModelError,
      onLoadingChange,
      onAnimationStateChange,
      onFileDropped,
      onBoneSelectFromViewport,
      onManualBonePositionChanged,
      onAutoRigCountsChange,
    },
    ref
  ) => {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [contextLost, setContextLost] = useState(false);
    const [isDraggingFile, setIsDraggingFile] = useState(false);
    const [isDraggingBone, setIsDraggingBone] = useState(false);

    // Refs mutables para el bucle WebGL sin reiniciar la escena en cambios de React
    const callbacksRef = useRef({
      onModelLoaded,
      onModelError,
      onLoadingChange,
      onAnimationStateChange,
      onBoneSelectFromViewport,
      onManualBonePositionChanged,
      onAutoRigCountsChange,
    });
    callbacksRef.current = {
      onModelLoaded,
      onModelError,
      onLoadingChange,
      onAnimationStateChange,
      onBoneSelectFromViewport,
      onManualBonePositionChanged,
      onAutoRigCountsChange,
    };

    const showSkeletonRef = useRef(showSkeleton);
    showSkeletonRef.current = showSkeleton;

    const selectedBoneIdRef = useRef<string | null>(selectedBoneId);
    selectedBoneIdRef.current = selectedBoneId;

    const isTimelinePlayingRef = useRef(isTimelinePlaying);
    isTimelinePlayingRef.current = isTimelinePlaying;

    const animationOwnerRef = useRef<AnimationOwner>(animationOwner);
    animationOwnerRef.current = animationOwner;

    const autoAnimStateRef = useRef<AutoAnimationState>(autoAnimState);
    autoAnimStateRef.current = autoAnimState;

    const engineRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      controls: OrbitControls;
      modelPivot: THREE.Group;
      modelRoot: THREE.Object3D | null;
      boneTiltsDeg: Map<string, number>;
      rig: DiscoveredRig | null;
      skeletonHelper: THREE.SkeletonHelper | null;
      jointHandlesGroup: THREE.Group;
      jointHandles: Map<string, THREE.Mesh>;
      jointGeo: THREE.SphereGeometry;
      jointMatDefault: THREE.MeshBasicMaterial;
      jointMatSelected: THREE.MeshBasicMaterial;
      selectedHitSphere: THREE.Mesh;
      boneMarker: THREE.Group;
      mixer: THREE.AnimationMixer | null;
      clips: THREE.AnimationClip[];
      actions: THREE.AnimationAction[];
      activeClipIndex: number | null;
      animStatus: 'stopped' | 'playing' | 'paused';
      animSpeed: number;
      defaultCamPos: THREE.Vector3;
      defaultCamTarget: THREE.Vector3;
      camTransitionActive: boolean;
      shadowPlane: THREE.Mesh;
      lastFitReport: SkeletonFitReport | null;
      hasUnsavedBoneMove: boolean;
      autoRig: AutoRigMap | null;
      autoRuntime: AutoAnimRuntime;
      autoWasActive: boolean;
      requestRender: () => void;
      updateBoneMarker: () => void;
      rebuildSkeletonOverlay: () => void;
      syncJointHandles: () => void;
      refreshAutoRig: (heightHint?: number) => void;
      emitAnimState: (force?: boolean) => void;
      lastAnimEmit: number;
    } | null>(null);

    const mountModel = (
      root: THREE.Object3D,
      clips: THREE.AnimationClip[],
      fileName: string,
      isSample: boolean
    ) => {
      const eng = engineRef.current;
      if (!eng) return;

      // Detener animaciones previas
      if (eng.mixer) {
        eng.mixer.stopAllAction();
        if (eng.modelRoot) {
          eng.mixer.uncacheRoot(eng.modelRoot);
        }
        eng.mixer = null;
      }
      eng.actions = [];
      eng.clips = clips;
      eng.activeClipIndex = null;
      eng.animStatus = 'stopped';

      // Eliminar skeletonHelper y modelo anterior
      if (eng.skeletonHelper) {
        eng.scene.remove(eng.skeletonHelper);
        eng.skeletonHelper.geometry.dispose();
        const mat = eng.skeletonHelper.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
        eng.skeletonHelper = null;
      }

      if (eng.modelRoot) {
        eng.modelPivot.remove(eng.modelRoot);
        disposeObject3D(eng.modelRoot);
        eng.modelRoot = null;
      }
      eng.modelPivot.rotation.set(0, 0, 0);
      eng.boneTiltsDeg.clear();

      // Activar sombras y ajustar mapas de entorno
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          const mats = Array.isArray(mesh.material)
            ? mesh.material
            : [mesh.material];
          mats.forEach((m) => {
            if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              (m as THREE.MeshStandardMaterial).envMapIntensity = 0.85;
            }
          });
        }
      });

      // Restaurar nodos exportados por Probador GLB sin skin para no perder ningún hueso
      restoreExportedBoneNodes(root);

      // Si el archivo fue exportado por Probador GLB, conservar EXACTAMENTE su escala,
      // medidas y posición sin reescalarlo ni re-centrarlo.
      const isProbadorExport = !isSample && hasProbadorExportedMarker(root);
      const fitted = isProbadorExport
        ? (() => {
            const g = collectModelGeometryData(root);
            return { size: g.size, center: g.center, scaleFactor: 1 };
          })()
        : fitModelToStage(root);
      eng.modelPivot.add(root);
      eng.modelRoot = root;

      // Ajustar tamaño de sombra de contacto según la base del modelo
      const baseSpan = Math.max(fitted.size.x, fitted.size.z, 1.0) * 1.4;
      eng.shadowPlane.scale.set(baseSpan, baseSpan, 1);

      // Descubrir huesos y poses originales
      let rig = discoverModelRig(root);
      eng.lastFitReport = null;
      eng.hasUnsavedBoneMove = false;
      callbacksRef.current.onManualBonePositionChanged?.(false);

      // Si es un GLB real sin esqueleto, crear uno completo automáticamente.
      // Si ya trae esqueleto, respetarlo exactamente tal como viene; el ajuste automático
      // solo corre cuando el usuario pulsa "Ajustar esqueleto al modelo".
      let fitReport: SkeletonFitReport | null = null;
      let autoFitRan = false;
      if (!isSample) {
        if (rig.bones.length === 0 && rig.meshCount > 0) {
          const autoResult = generateAutomaticSkeleton(root);
          rig = discoverModelRig(root);
          rig.hasSkinnedMesh = true;
          fitReport = autoResult.report;
          autoFitRan = true;
        }
      }
      eng.rig = rig;
      eng.lastFitReport = fitReport;

      // Leer límites reales después de posible rotación/ajuste
      const finalGeom = collectModelGeometryData(root);
      const finalSize = finalGeom.size;
      const finalCenter = finalGeom.center;
      const finalBaseSpan = Math.max(finalSize.x, finalSize.z, 1.0) * 1.4;
      eng.shadowPlane.scale.set(finalBaseSpan, finalBaseSpan, 1);

      // Reconstruir SkeletonHelper y puntos interactivos de huesos
      eng.rebuildSkeletonOverlay();

      // Resolver mapa de huesos para Animación automática
      eng.autoRuntime = createAutoAnimRuntime();
      eng.autoWasActive = false;
      eng.refreshAutoRig(finalSize.y);

      // Preparar AnimationMixer y AnimationActions
      if (clips.length > 0) {
        const mixer = new THREE.AnimationMixer(root);
        eng.mixer = mixer;
        eng.actions = clips.map((clip) => {
          const action = mixer.clipAction(clip);
          action.loop = THREE.LoopRepeat;
          action.clampWhenFinished = false;
          return action;
        });
      }

      // Calcular encuadre óptimo de cámara mirando el frente (+Z) del modelo
      const dist = Math.max(finalSize.y * 1.85, finalSize.x * 1.9, finalSize.z * 1.9, 2.8);
      eng.defaultCamTarget.set(0, Math.max(finalCenter.y, 0.55), 0);
      eng.defaultCamPos.set(dist * 0.4, eng.defaultCamTarget.y + dist * 0.18, dist);
      eng.controls.target.copy(eng.defaultCamTarget);
      eng.camera.position.copy(eng.defaultCamPos);
      eng.controls.minDistance = Math.max(0.4, finalSize.y * 0.25);
      eng.controls.maxDistance = Math.max(16, dist * 5);
      eng.controls.update();
      eng.camTransitionActive = false;

      eng.updateBoneMarker();
      eng.syncJointHandles();
      eng.emitAnimState(true);
      eng.requestRender();

      const animInfo: AnimationInfo[] = clips.map((clip, index) => ({
        id: `anim_${index}_${clip.name}`,
        index,
        name: clip.name?.trim() || `Animación ${index + 1}`,
        duration: Number(clip.duration.toFixed(3)),
        trackCount: clip.tracks.length,
      }));

      callbacksRef.current.onModelLoaded({
        fileName,
        isSample,
        bones: rig.boneInfo,
        animations: animInfo,
        meshCount: rig.meshCount,
        hasSkinnedMesh: rig.hasSkinnedMesh,
        dimensions: finalGeom.dimensions,
        fitReport,
        autoFitRan,
      });
    };

    const loadSample = () => {
      callbacksRef.current.onLoadingChange(true);
      try {
        const sample = createSampleRiggedModel();
        mountModel(sample.scene, sample.animations, sample.name, true);
      } catch (err) {
        callbacksRef.current.onModelError(
          err instanceof Error
            ? `No se pudo crear el modelo de prueba: ${err.message}`
            : 'No se pudo crear el modelo de prueba.'
        );
      } finally {
        callbacksRef.current.onLoadingChange(false);
      }
    };

    const loadFile = async (file: File) => {
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.glb') && !lower.endsWith('.gltf')) {
        callbacksRef.current.onModelError(
          'Selecciona un archivo válido con extensión .glb o .gltf.'
        );
        return;
      }

      callbacksRef.current.onLoadingChange(true);
      try {
        const buffer = await file.arrayBuffer();
        const loader = new GLTFLoader();
        await new Promise<void>((resolve, reject) => {
          loader.parse(
            buffer,
            '',
            (gltf) => {
              mountModel(gltf.scene, gltf.animations ?? [], file.name, false);
              resolve();
            },
            (err) => {
              reject(err);
            }
          );
        });
      } catch (err) {
        console.error('Error al cargar GLB:', err);
        callbacksRef.current.onModelError(
          'No se pudo leer el archivo .glb. Verifica que el modelo no esté dañado y no dependa de archivos externos.'
        );
      } finally {
        callbacksRef.current.onLoadingChange(false);
      }
    };

    // Sincronizar visibilidad de SkeletonHelper y puntos interactivos
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      if (eng.skeletonHelper) {
        eng.skeletonHelper.visible = showSkeleton;
      }
      eng.jointHandlesGroup.visible = showSkeleton;
      eng.requestRender();
    }, [showSkeleton]);

    // Sincronizar marcador 3D del hueso seleccionado
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.updateBoneMarker();
      eng.syncJointHandles();
      eng.requestRender();
    }, [selectedBoneId]);

    // Iniciar o detener el bucle cuando el timeline está reproduciendo
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.requestRender();
    }, [isTimelinePlaying]);

    // Despertar el bucle cuando cambia cualquier botón o slider de Animación automática
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      const anyActive =
        autoAnimState.leanForward.active ||
        autoAnimState.seatedLean.active ||
        autoAnimState.walk.active ||
        autoAnimState.hipSway.active;
      if (anyActive && eng.animStatus === 'playing') {
        eng.animStatus = 'paused';
        if (eng.activeClipIndex !== null && eng.actions[eng.activeClipIndex]) {
          eng.actions[eng.activeClipIndex].paused = true;
        }
        eng.emitAnimState(true);
      }
      eng.requestRender();
    }, [autoAnimState]);

    // Exponer API imperativa al componente padre
    useImperativeHandle(ref, () => ({
      loadFile,
      loadSample,
      setBoneRotation: (boneId, eulerDeg) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        const bone = eng.rig.idToBone.get(boneId);
        const restQ = eng.rig.restQuaternions.get(boneId);
        if (!bone || !restQ) return;

        // Si había una animación del GLB activa, la pausamos al editar huesos manualmente
        if (eng.animStatus === 'playing') {
          eng.animStatus = 'paused';
          if (eng.activeClipIndex !== null && eng.actions[eng.activeClipIndex]) {
            eng.actions[eng.activeClipIndex].paused = true;
          }
          eng.emitAnimState(true);
        }

        _euler.set(
          THREE.MathUtils.degToRad(eulerDeg.x),
          THREE.MathUtils.degToRad(eulerDeg.y),
          THREE.MathUtils.degToRad(eulerDeg.z),
          'XYZ'
        );
        _qDelta.setFromEuler(_euler);
        bone.quaternion.copy(restQ).multiply(_qDelta);
        bone.updateMatrixWorld(true);
        eng.updateBoneMarker();
        eng.requestRender();
      },
      getBoneRotation: (boneId) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return { x: 0, y: 0, z: 0 };
        const bone = eng.rig.idToBone.get(boneId);
        const restQ = eng.rig.restQuaternions.get(boneId);
        if (!bone || !restQ) return { x: 0, y: 0, z: 0 };
        return computeRelativeEulerDeg(bone, restQ);
      },
      resetBone: (boneId) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        const bone = eng.rig.idToBone.get(boneId);
        const restQ = eng.rig.restQuaternions.get(boneId);
        const restP = eng.rig.restPositions.get(boneId);
        if (!bone || !restQ) return;
        bone.quaternion.copy(restQ);
        if (restP) bone.position.copy(restP);
        eng.boneTiltsDeg.delete(boneId);
        bone.updateMatrixWorld(true);
        eng.updateBoneMarker();
        eng.syncJointHandles();
        eng.requestRender();
      },
      resetAllBones: () => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        if (eng.mixer) {
          eng.mixer.stopAllAction();
        }
        eng.activeClipIndex = null;
        eng.animStatus = 'stopped';
        eng.boneTiltsDeg.clear();
        eng.rig.bones.forEach((bone) => {
          const id = eng.rig!.boneToId.get(bone);
          if (!id) return;
          const restQ = eng.rig!.restQuaternions.get(id);
          const restP = eng.rig!.restPositions.get(id);
          if (restQ) bone.quaternion.copy(restQ);
          if (restP) bone.position.copy(restP);
        });
        eng.modelRoot?.updateMatrixWorld(true);
        eng.updateBoneMarker();
        eng.syncJointHandles();
        eng.emitAnimState(true);
        eng.requestRender();
      },
      captureAllBonePoses: () => {
        const eng = engineRef.current;
        const result: Record<string, BonePoseRecord> = {};
        if (!eng || !eng.rig) return result;
        eng.rig.bones.forEach((bone) => {
          const id = eng.rig!.boneToId.get(bone);
          const restQ = id ? eng.rig!.restQuaternions.get(id) : null;
          if (!id || !restQ) return;
          const deg = computeRelativeEulerDeg(bone, restQ);
          result[id] = {
            x: deg.x,
            y: deg.y,
            z: deg.z,
            quaternion: [
              Number(bone.quaternion.x.toFixed(6)),
              Number(bone.quaternion.y.toFixed(6)),
              Number(bone.quaternion.z.toFixed(6)),
              Number(bone.quaternion.w.toFixed(6)),
            ],
          };
        });
        return result;
      },
      applySinglePose: (poses) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        eng.rig.bones.forEach((bone) => {
          const id = eng.rig!.boneToId.get(bone);
          if (!id) return;
          const pose = poses[id];
          if (pose) {
            bone.quaternion.set(
              pose.quaternion[0],
              pose.quaternion[1],
              pose.quaternion[2],
              pose.quaternion[3]
            );
          }
        });
        eng.modelRoot?.updateMatrixWorld(true);
        eng.updateBoneMarker();
        eng.requestRender();
      },
      applyInterpolatedPose: (fromPoses, toPoses, alpha) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        const t = THREE.MathUtils.clamp(alpha, 0, 1);
        eng.rig.bones.forEach((bone) => {
          const id = eng.rig!.boneToId.get(bone);
          if (!id) return;
          const a = fromPoses[id];
          const b = toPoses[id];
          if (a && b) {
            _qA.set(a.quaternion[0], a.quaternion[1], a.quaternion[2], a.quaternion[3]);
            _qB.set(b.quaternion[0], b.quaternion[1], b.quaternion[2], b.quaternion[3]);
            _qOut.slerpQuaternions(_qA, _qB, t);
            bone.quaternion.copy(_qOut);
          } else if (a) {
            bone.quaternion.set(a.quaternion[0], a.quaternion[1], a.quaternion[2], a.quaternion[3]);
          } else if (b) {
            bone.quaternion.set(b.quaternion[0], b.quaternion[1], b.quaternion[2], b.quaternion[3]);
          }
        });
        eng.modelRoot?.updateMatrixWorld(true);
        eng.updateBoneMarker();
        eng.requestRender();
      },
      applyEvaluatedPose: (poses, hipOffset, resetUncontrolled = true) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        eng.rig.bones.forEach((bone) => {
          const id = eng.rig!.boneToId.get(bone);
          if (!id) return;
          const pose = poses[id];
          if (pose) {
            _qOut.set(
              pose.quaternion[0],
              pose.quaternion[1],
              pose.quaternion[2],
              pose.quaternion[3]
            );
            if (_qOut.lengthSq() > 1e-8) {
              _qOut.normalize();
              bone.quaternion.copy(_qOut);
            }
          } else if (resetUncontrolled) {
            const restQ = eng.rig!.restQuaternions.get(id);
            if (restQ) bone.quaternion.copy(restQ);
          }
        });
        if (eng.autoRig?.hips) {
          const hipEntry = eng.autoRig.hips;
          if (
            hipOffset &&
            (Math.abs(hipOffset.x) > 1e-5 ||
              Math.abs(hipOffset.y) > 1e-5 ||
              Math.abs(hipOffset.z) > 1e-5)
          ) {
            const v = new THREE.Vector3(hipOffset.x, hipOffset.y, hipOffset.z);
            v.applyQuaternion(hipEntry.invParentRestWorldQuat);
            v.divideScalar(Math.max(hipEntry.parentRestWorldScale, 1e-4));
            hipEntry.bone.position.copy(hipEntry.restPos).add(v);
          } else if (resetUncontrolled) {
            hipEntry.bone.position.copy(hipEntry.restPos);
          }
        }
        eng.modelRoot?.updateMatrixWorld(true);
        eng.updateBoneMarker();
        eng.syncJointHandles();
        eng.requestRender();
      },
      captureCurrentFrameWithHip: () => {
        const eng = engineRef.current;
        const poses: Record<string, BonePoseRecord> = {};
        const boneMeta: Record<string, BoneMetaEntry> = {};
        let hipOffset: HipOffset3D = { x: 0, y: 0, z: 0 };
        if (!eng || !eng.rig) return { poses, hipOffset, boneMeta };
        eng.rig.bones.forEach((bone) => {
          const id = eng.rig!.boneToId.get(bone);
          const restQ = id ? eng.rig!.restQuaternions.get(id) : null;
          if (!id || !restQ) return;
          const deg = computeRelativeEulerDeg(bone, restQ);
          _qOut.copy(bone.quaternion).normalize();
          poses[id] = {
            x: deg.x,
            y: deg.y,
            z: deg.z,
            quaternion: [
              Number(_qOut.x.toFixed(6)),
              Number(_qOut.y.toFixed(6)),
              Number(_qOut.z.toFixed(6)),
              Number(_qOut.w.toFixed(6)),
            ],
          };
          const cls = classifyBoneRole(bone.name);
          boneMeta[id] = {
            name: bone.name || id,
            role: cls.role,
            side: cls.side,
          };
        });
        if (eng.autoRig?.hips) {
          const hipEntry = eng.autoRig.hips;
          const localDelta = hipEntry.bone.position.clone().sub(hipEntry.restPos);
          const parentWorldQ = hipEntry.invParentRestWorldQuat.clone().invert();
          localDelta.multiplyScalar(hipEntry.parentRestWorldScale);
          localDelta.applyQuaternion(parentWorldQ);
          hipOffset = {
            x: Number(localDelta.x.toFixed(4)),
            y: Number(localDelta.y.toFixed(4)),
            z: Number(localDelta.z.toFixed(4)),
          };
        }
        return { poses, hipOffset, boneMeta };
      },
      getRigPresetContext: () => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return null;
        return {
          bones: eng.rig.bones,
          boneInfo: eng.rig.boneInfo,
          boneToId: eng.rig.boneToId,
          restPositions: eng.rig.restPositions,
          restQuaternions: eng.rig.restQuaternions,
          modelHeight: eng.autoRig?.modelHeight ?? 2.0,
        };
      },
      clearAutoRuntime: () => {
        const eng = engineRef.current;
        if (!eng) return;
        eng.autoRuntime.leanWeight = 0;
        eng.autoRuntime.seatedWeight = 0;
        eng.autoRuntime.walkWeight = 0;
        eng.autoRuntime.hipWeight = 0;
        eng.autoRuntime.leanPhase = 0;
        eng.autoRuntime.seatedPhase = 0;
        eng.autoRuntime.walkPhase = 0;
        eng.autoRuntime.hipPhase = 0;
        eng.autoWasActive = false;
      },
      playAnimation: (index) => {
        const eng = engineRef.current;
        if (!eng || !eng.mixer || !eng.actions[index]) return;

        // Si estaba reproduciendo otro clip, detenerlo primero
        if (eng.activeClipIndex !== null && eng.activeClipIndex !== index) {
          eng.actions[eng.activeClipIndex].stop();
          // Restablecer pose base antes del nuevo clip
          eng.rig?.bones.forEach((bone) => {
            const id = eng.rig!.boneToId.get(bone);
            const restQ = id ? eng.rig!.restQuaternions.get(id) : null;
            if (restQ) bone.quaternion.copy(restQ);
          });
        }

        const action = eng.actions[index];
        if (eng.activeClipIndex === index && eng.animStatus === 'paused') {
          action.paused = false;
        } else {
          action.reset();
          action.paused = false;
          action.setEffectiveTimeScale(eng.animSpeed);
          action.play();
        }
        eng.activeClipIndex = index;
        eng.animStatus = 'playing';
        eng.emitAnimState(true);
        eng.requestRender();
      },
      pauseAnimation: () => {
        const eng = engineRef.current;
        if (!eng || eng.activeClipIndex === null) return;
        const action = eng.actions[eng.activeClipIndex];
        if (!action) return;
        action.paused = true;
        eng.animStatus = 'paused';
        eng.emitAnimState(true);
        eng.requestRender();
      },
      stopAnimation: () => {
        const eng = engineRef.current;
        if (!eng) return;
        if (eng.mixer) {
          eng.mixer.stopAllAction();
        }
        eng.activeClipIndex = null;
        eng.animStatus = 'stopped';
        // Volver suavemente a pose original
        eng.rig?.bones.forEach((bone) => {
          const id = eng.rig!.boneToId.get(bone);
          const restQ = id ? eng.rig!.restQuaternions.get(id) : null;
          const restP = id ? eng.rig!.restPositions.get(id) : null;
          if (restQ) bone.quaternion.copy(restQ);
          if (restP) bone.position.copy(restP);
        });
        eng.modelRoot?.updateMatrixWorld(true);
        eng.updateBoneMarker();
        eng.emitAnimState(true);
        eng.requestRender();
      },
      seekAnimation: (time) => {
        const eng = engineRef.current;
        if (!eng || !eng.mixer || eng.activeClipIndex === null) return;
        const action = eng.actions[eng.activeClipIndex];
        const clip = eng.clips[eng.activeClipIndex];
        if (!action || !clip) return;
        const clamped = THREE.MathUtils.clamp(time, 0, Math.max(clip.duration, 0.001));
        if (!action.isRunning()) {
          action.play();
        }
        action.time = clamped;
        const wasPaused = action.paused;
        action.paused = false;
        eng.mixer.update(0);
        action.paused = wasPaused || eng.animStatus !== 'playing';
        eng.modelRoot?.updateMatrixWorld(true);
        eng.updateBoneMarker();
        eng.emitAnimState(true);
        eng.requestRender();
      },
      setAnimationSpeed: (speed) => {
        const eng = engineRef.current;
        if (!eng) return;
        eng.animSpeed = speed;
        if (eng.activeClipIndex !== null && eng.actions[eng.activeClipIndex]) {
          eng.actions[eng.activeClipIndex].setEffectiveTimeScale(speed);
        }
        eng.emitAnimState(true);
      },
      resetCamera: () => {
        const eng = engineRef.current;
        if (!eng) return;
        _camPosGoal.copy(eng.defaultCamPos);
        _camTargetGoal.copy(eng.defaultCamTarget);
        eng.camTransitionActive = true;
        eng.requestRender();
      },
      fitSkeleton: () => {
        const eng = engineRef.current;
        if (!eng || !eng.modelRoot || !eng.rig) return null;

        // Detener cualquier animación antes de ajustar
        if (eng.mixer) {
          eng.mixer.stopAllAction();
        }
        eng.activeClipIndex = null;
        eng.animStatus = 'stopped';
        eng.boneTiltsDeg.clear();

        // Si el modelo actual no tiene huesos, generarle uno automáticamente
        let fitReport: SkeletonFitReport;
        if (eng.rig.bones.length === 0) {
          const autoResult = generateAutomaticSkeleton(eng.modelRoot);
          eng.rig = discoverModelRig(eng.modelRoot);
          eng.rig.hasSkinnedMesh = true;
          fitReport = autoResult.report;
        } else {
          // Restablecer rotaciones guardadas antes de re-evaluar vértices
          eng.rig.bones.forEach((bone) => {
            const id = eng.rig!.boneToId.get(bone);
            const restQ = id ? eng.rig!.restQuaternions.get(id) : null;
            if (restQ) bone.quaternion.copy(restQ);
          });
          eng.modelRoot.updateMatrixWorld(true);

          const fitResult = fitSkeletonToModel(
            eng.modelRoot,
            eng.rig.bones,
            eng.rig.boneToId,
            eng.rig.restPositions,
            eng.rig.restQuaternions,
            eng.rig.restEulers
          );
          fitReport = fitResult.report;
          if (fitResult.convertedMeshesCount > 0) {
            eng.rig.hasSkinnedMesh = true;
          }
        }
        eng.lastFitReport = fitReport;
        eng.hasUnsavedBoneMove = false;
        callbacksRef.current.onManualBonePositionChanged?.(false);

        // Re-ajustar sombra y cámara para el modelo alineado al frente (+Z)
        const geom = collectModelGeometryData(eng.modelRoot);
        const baseSpan = Math.max(geom.size.x, geom.size.z, 1.0) * 1.4;
        eng.shadowPlane.scale.set(baseSpan, baseSpan, 1);

        const dist = Math.max(geom.size.y * 1.85, geom.size.x * 1.9, geom.size.z * 1.9, 2.8);
        eng.defaultCamTarget.set(0, Math.max(geom.center.y, 0.55), 0);
        eng.defaultCamPos.set(dist * 0.4, eng.defaultCamTarget.y + dist * 0.18, dist);
        _camPosGoal.copy(eng.defaultCamPos);
        _camTargetGoal.copy(eng.defaultCamTarget);
        eng.camTransitionActive = true;

        eng.rebuildSkeletonOverlay();
        eng.autoRuntime = createAutoAnimRuntime();
        eng.autoWasActive = false;
        eng.refreshAutoRig(geom.size.y);
        eng.updateBoneMarker();
        eng.syncJointHandles();
        eng.emitAnimState(true);
        eng.requestRender();

        return fitReport;
      },
      saveManualRigAdjustment: () => {
        const eng = engineRef.current;
        if (!eng || !eng.modelRoot || !eng.rig || eng.rig.bones.length === 0) return null;

        eng.modelRoot.updateMatrixWorld(true);

        // Guardar nuevas posiciones/rotaciones como pose de reposo
        for (const bone of eng.rig.bones) {
          const id = eng.rig.boneToId.get(bone);
          if (!id) continue;
          eng.rig.restPositions.set(id, bone.position.clone());
          eng.rig.restQuaternions.set(id, bone.quaternion.clone());
          eng.rig.restEulers.set(id, bone.rotation.clone());
        }

        // Recalcular pesos de piel e inversas de enlace para que la malla siga a los nuevos huesos
        const reweighted = recalculateModelSkinWeights(
          eng.modelRoot,
          eng.rig.bones,
          eng.rig.boneToId
        );
        const geom = collectModelGeometryData(eng.modelRoot);

        const report: SkeletonFitReport = {
          dimensions: geom.dimensions,
          rotatedDegrees: eng.lastFitReport?.rotatedDegrees ?? 0,
          frontAxisLabel: eng.lastFitReport?.frontAxisLabel ?? '+Z',
          adjustedBones: eng.rig.bones.length,
          reweightedMeshes: reweighted,
          convertedMeshes: eng.lastFitReport?.convertedMeshes ?? 0,
        };
        eng.lastFitReport = report;
        eng.hasUnsavedBoneMove = false;
        callbacksRef.current.onManualBonePositionChanged?.(false);

        eng.rebuildSkeletonOverlay();
        eng.refreshAutoRig(geom.size.y);
        eng.updateBoneMarker();
        eng.syncJointHandles();
        eng.requestRender();

        return report;
      },
      discardManualRigAdjustment: () => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        eng.rig.bones.forEach((bone) => {
          const id = eng.rig!.boneToId.get(bone);
          if (!id) return;
          const restP = eng.rig!.restPositions.get(id);
          const restQ = eng.rig!.restQuaternions.get(id);
          if (restP) bone.position.copy(restP);
          if (restQ) bone.quaternion.copy(restQ);
        });
        eng.modelRoot?.updateMatrixWorld(true);
        eng.hasUnsavedBoneMove = false;
        callbacksRef.current.onManualBonePositionChanged?.(false);
        eng.updateBoneMarker();
        eng.syncJointHandles();
        eng.requestRender();
      },
      exportCorrectedGLB: async (fileName: string, savedMotions?: MotionRecord[]) => {
        const eng = engineRef.current;
        if (!eng || !eng.modelRoot) {
          throw new Error('No hay ningún modelo cargado para exportar.');
        }

        // Guardar la posición, rotación y escala EXACTA de cada hueso tal como está en pantalla
        // antes de detener el mixer (stopAllAction puede restaurar el estado previo en Three.js).
        const snapshotBones = (eng.rig?.bones ?? []).map((bone) => ({
          bone,
          position: bone.position.clone(),
          quaternion: bone.quaternion.clone(),
          scale: bone.scale.clone(),
          hadMarker: Object.prototype.hasOwnProperty.call(bone.userData, '__probadorBone'),
          prevMarker: bone.userData.__probadorBone,
        }));

        const hadExportedMarker = Object.prototype.hasOwnProperty.call(
          eng.modelRoot.userData,
          '__probadorExported'
        );
        const prevExportedMarker = eng.modelRoot.userData.__probadorExported;

        const wasPlaying = eng.animStatus === 'playing';
        const prevClipIdx = eng.activeClipIndex;
        const prevPivotRotX = eng.modelPivot.rotation.x;
        if (eng.mixer) {
          eng.mixer.stopAllAction();
        }
        eng.activeClipIndex = null;
        eng.animStatus = 'stopped';
        eng.modelPivot.rotation.x = 0;

        eng.modelRoot.userData.__probadorExported = true;
        for (const snap of snapshotBones) {
          snap.bone.position.copy(snap.position);
          snap.bone.quaternion.copy(snap.quaternion);
          snap.bone.scale.copy(snap.scale);
          snap.bone.userData.__probadorBone = true;
        }
        eng.modelPivot.updateMatrixWorld(true);

        eng.modelRoot.traverse((obj) => {
          const sk = obj as THREE.SkinnedMesh;
          if (sk.isSkinnedMesh && sk.skeleton) {
            sk.skeleton.update();
          }
        });

        try {
          const savedClips = buildAnimationClipsFromMotions(
            savedMotions ?? [],
            eng.rig,
            eng.autoRig?.hips ?? null
          );
          const clipsToExport = mergeExportAnimationClips(eng.clips, savedClips);
          const exportedName = await exportModelToGLB(
            eng.modelRoot,
            clipsToExport,
            fileName
          );
          return {
            fileName: exportedName,
            exportedClipCount: clipsToExport.length,
            savedClipCount: savedClips.length,
            exportedBoneCount: snapshotBones.length,
          };
        } finally {
          eng.modelPivot.rotation.x = prevPivotRotX;
          if (hadExportedMarker) {
            eng.modelRoot.userData.__probadorExported = prevExportedMarker;
          } else {
            delete eng.modelRoot.userData.__probadorExported;
          }
          for (const snap of snapshotBones) {
            snap.bone.position.copy(snap.position);
            snap.bone.quaternion.copy(snap.quaternion);
            snap.bone.scale.copy(snap.scale);
            if (snap.hadMarker) {
              snap.bone.userData.__probadorBone = snap.prevMarker;
            } else {
              delete snap.bone.userData.__probadorBone;
            }
          }
          eng.modelPivot.updateMatrixWorld(true);
          if (wasPlaying && prevClipIdx !== null && eng.actions[prevClipIdx]) {
            eng.actions[prevClipIdx].reset().play();
            eng.activeClipIndex = prevClipIdx;
            eng.animStatus = 'playing';
          }
          eng.updateBoneMarker();
          eng.syncJointHandles();
          eng.emitAnimState(true);
          eng.requestRender();
        }
      },
      setModelTilt: (tiltDeg: number) => {
        const eng = engineRef.current;
        if (!eng) return;
        applyModelTilt(eng.modelPivot, tiltDeg);
        eng.updateBoneMarker();
        eng.syncJointHandles();
        eng.requestRender();
      },
      setBoneIndependentTilt: (boneId: string, tiltDeg: number) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        const bone = eng.rig.idToBone.get(boneId);
        if (!bone) return;

        // Pausar clip GLB si estaba reproduciendo para apreciar el ajuste independiente
        if (eng.animStatus === 'playing') {
          eng.animStatus = 'paused';
          if (eng.activeClipIndex !== null && eng.actions[eng.activeClipIndex]) {
            eng.actions[eng.activeClipIndex].paused = true;
          }
          eng.emitAnimState(true);
        }

        const nextDeg = clampTiltDegrees(tiltDeg);
        const prevDeg = eng.boneTiltsDeg.get(boneId) ?? 0;
        const deltaDeg = nextDeg - prevDeg;
        if (Math.abs(deltaDeg) > 1e-4) {
          const boneSet = new Set(eng.rig.bones);
          applyIndependentBoneTiltDelta(bone, eng.modelPivot, deltaDeg, boneSet);
        }
        if (nextDeg === 0) {
          eng.boneTiltsDeg.delete(boneId);
        } else {
          eng.boneTiltsDeg.set(boneId, nextDeg);
        }
        eng.updateBoneMarker();
        eng.syncJointHandles();
        eng.requestRender();
      },
      resetBoneIndependentTilt: (boneId: string) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        const bone = eng.rig.idToBone.get(boneId);
        if (!bone) return;
        const prevDeg = eng.boneTiltsDeg.get(boneId) ?? 0;
        if (Math.abs(prevDeg) > 1e-4) {
          const boneSet = new Set(eng.rig.bones);
          applyIndependentBoneTiltDelta(bone, eng.modelPivot, -prevDeg, boneSet);
        }
        eng.boneTiltsDeg.delete(boneId);
        eng.updateBoneMarker();
        eng.syncJointHandles();
        eng.requestRender();
      },
      getBoneIndependentTilt: (boneId: string) => {
        const eng = engineRef.current;
        if (!eng) return 0;
        return eng.boneTiltsDeg.get(boneId) ?? 0;
      },
    }));

    // Inicialización única de WebGL y escena Three.js
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareWebGL();
      const width = Math.max(container.clientWidth, 1);
      const height = Math.max(container.clientHeight, 1);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0d1117);
      scene.fog = new THREE.FogExp2(0x0d1117, 0.052);

      // Grupo pivote en el origen del piso para inclinar el modelo GLB completo sin alterar los huesos
      const modelPivot = new THREE.Group();
      modelPivot.name = '__ModelTiltPivot';
      scene.add(modelPivot);

      const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 120);
      camera.position.set(1.9, 1.65, 3.7);

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
      );
      renderer.setSize(width, height);
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.touchAction = 'none';
      container.appendChild(renderer.domElement);

      // Entorno PBR procedural para reflejos metálicos realistas
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      pmrem.dispose();

      // Iluminación de estudio de 3 puntos (cálida clave + fría relleno + recorte)
      const hemi = new THREE.HemisphereLight(0xbcd4f5, 0x1a1d24, 0.95);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
      keyLight.position.set(3.8, 6.2, 4.2);
      keyLight.castShadow = !isSoftwareGl;
      if (!isSoftwareGl) {
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.near = 0.5;
        keyLight.shadow.camera.far = 20;
        keyLight.shadow.camera.left = -3.2;
        keyLight.shadow.camera.right = 3.2;
        keyLight.shadow.camera.top = 3.6;
        keyLight.shadow.camera.bottom = -1.5;
        keyLight.shadow.bias = -0.0005;
        keyLight.shadow.normalBias = 0.025;
      }
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x9bc4f7, 1.05);
      rimLight.position.set(-4.2, 3.8, -4.5);
      scene.add(rimLight);

      // Piso calibrado y sombra de contacto suave
      const floorGeo = new THREE.CircleGeometry(14, 64);
      const floorMat = new THREE.MeshStandardMaterial({
        color: 0x10151d,
        roughness: 0.92,
        metalness: 0.06,
      });
      const floor = new THREE.Mesh(floorGeo, floorMat);
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = -0.004;
      floor.receiveShadow = true;
      scene.add(floor);

      const grid = new THREE.GridHelper(12, 24, 0x334155, 0x1d2533);
      grid.position.y = 0;
      const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
      gridMats.forEach((m) => {
        m.transparent = true;
        m.opacity = 0.55;
      });
      scene.add(grid);

      const shadowTex = createContactShadowTexture();
      const shadowMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.65,
      });
      const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMat);
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = 0.002;
      scene.add(shadowPlane);

      // Marcador 3D para resaltar el hueso seleccionado
      const boneMarker = new THREE.Group();
      boneMarker.visible = false;
      boneMarker.renderOrder = 1000;

      const markerSphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.036, 16, 12),
        new THREE.MeshBasicMaterial({
          color: 0xe5a93b,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: 0.95,
        })
      );
      markerSphere.renderOrder = 1000;
      boneMarker.add(markerSphere);

      const markerRing = new THREE.Mesh(
        new THREE.RingGeometry(0.052, 0.068, 24),
        new THREE.MeshBasicMaterial({
          color: 0xfef3c7,
          side: THREE.DoubleSide,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: 0.85,
        })
      );
      markerRing.renderOrder = 1001;
      boneMarker.add(markerRing);

      const markerAxes = new THREE.AxesHelper(0.18);
      const axesMat = markerAxes.material as THREE.LineBasicMaterial;
      axesMat.depthTest = false;
      axesMat.depthWrite = false;
      axesMat.transparent = true;
      axesMat.opacity = 0.95;
      markerAxes.renderOrder = 1002;
      boneMarker.add(markerAxes);

      // Esfera invisible amplia para agarrar fácilmente el hueso seleccionado con ratón o dedo
      const selectedHitSphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 12, 10),
        new THREE.MeshBasicMaterial({
          visible: false,
        })
      );
      selectedHitSphere.userData.__isRigHelper = true;
      boneMarker.add(selectedHitSphere);

      scene.add(boneMarker);

      // Grupo de puntos interactivos para seleccionar y arrastrar huesos directamente en 3D
      const jointHandlesGroup = new THREE.Group();
      jointHandlesGroup.renderOrder = 998;
      jointHandlesGroup.userData.__isRigHelper = true;
      scene.add(jointHandlesGroup);

      const jointGeo = new THREE.SphereGeometry(0.022, 10, 8);
      const jointMatDefault = new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.78,
      });
      const jointMatSelected = new THREE.MeshBasicMaterial({
        color: 0xe5a93b,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 1,
      });

      // OrbitControls
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.08;
      controls.enablePan = true;
      controls.enableZoom = true;
      controls.maxPolarAngle = Math.PI * 0.495;
      controls.target.set(0, 1.0, 0);
      controls.update();

      let frameId = 0;
      let renderBusy = false;
      let renderDirty = false;
      let disposed = false;
      let lastTime = performance.now();

      function afterDraw(cb: () => void) {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (!gl || typeof gl.fenceSync !== 'function') {
          frameId = window.setTimeout(cb, 80);
          return;
        }
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      const updateBoneMarker = () => {
        const eng = engineRef.current;
        const selId = selectedBoneIdRef.current;
        if (!eng || !eng.rig || !selId) {
          boneMarker.visible = false;
          return;
        }
        const bone = eng.rig.idToBone.get(selId);
        if (!bone) {
          boneMarker.visible = false;
          return;
        }
        bone.updateWorldMatrix(true, false);
        bone.getWorldPosition(_worldPos);
        bone.getWorldQuaternion(_worldQuat);
        boneMarker.position.copy(_worldPos);
        markerAxes.quaternion.copy(_worldQuat);
        markerRing.lookAt(camera.position);
        boneMarker.visible = true;
      };

      const syncJointHandles = () => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        const selId = selectedBoneIdRef.current;
        eng.jointHandles.forEach((handle, id) => {
          const bone = eng.rig?.idToBone.get(id);
          if (!bone) return;
          bone.updateWorldMatrix(true, false);
          bone.getWorldPosition(_worldPos);
          handle.position.copy(_worldPos);
          const isSel = id === selId;
          handle.material = isSel ? eng.jointMatSelected : eng.jointMatDefault;
          handle.scale.setScalar(isSel ? 1.5 : 1.0);
        });
      };

      const rebuildSkeletonOverlay = () => {
        const eng = engineRef.current;
        if (!eng) return;

        // Reemplazar SkeletonHelper
        if (eng.skeletonHelper) {
          eng.scene.remove(eng.skeletonHelper);
          eng.skeletonHelper.geometry.dispose();
          const mat = eng.skeletonHelper.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
          eng.skeletonHelper = null;
        }

        // Limpiar puntos anteriores
        while (eng.jointHandlesGroup.children.length > 0) {
          eng.jointHandlesGroup.remove(eng.jointHandlesGroup.children[0]);
        }
        eng.jointHandles.clear();

        if (!eng.modelRoot || !eng.rig || eng.rig.bones.length === 0) return;

        const helper = new THREE.SkeletonHelper(eng.modelRoot);
        const hMat = helper.material as THREE.LineBasicMaterial;
        hMat.depthTest = false;
        hMat.depthWrite = false;
        hMat.transparent = true;
        hMat.opacity = 0.92;
        helper.renderOrder = 999;
        helper.visible = showSkeletonRef.current;
        eng.scene.add(helper);
        eng.skeletonHelper = helper;

        // Crear un punto arrastrable/clicable por cada hueso
        for (const bone of eng.rig.bones) {
          const id = eng.rig.boneToId.get(bone);
          if (!id) continue;
          const handle = new THREE.Mesh(eng.jointGeo, eng.jointMatDefault);
          handle.renderOrder = 999;
          handle.userData.__isRigHelper = true;
          handle.userData.boneId = id;
          eng.jointHandlesGroup.add(handle);
          eng.jointHandles.set(id, handle);
        }
        eng.jointHandlesGroup.visible = showSkeletonRef.current;
        syncJointHandles();
      };

      const refreshAutoRig = (heightHint = 2.0) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig || eng.rig.bones.length === 0) {
          if (eng) eng.autoRig = null;
          callbacksRef.current.onAutoRigCountsChange?.(null);
          return;
        }
        eng.autoRig = resolveAutoRigBones(
          eng.rig.bones,
          eng.rig.boneToId,
          eng.rig.restPositions,
          eng.rig.restQuaternions,
          heightHint
        );
        callbacksRef.current.onAutoRigCountsChange?.(eng.autoRig.counts);
      };

      const emitAnimState = (force = false) => {
        const eng = engineRef.current;
        if (!eng) return;
        const now = performance.now();
        if (!force && now - eng.lastAnimEmit < 60) return;
        eng.lastAnimEmit = now;

        const idx = eng.activeClipIndex;
        const clip = idx !== null ? eng.clips[idx] : null;
        const action = idx !== null ? eng.actions[idx] : null;
        callbacksRef.current.onAnimationStateChange({
          activeIndex: idx,
          status: eng.animStatus,
          time: action ? action.time : 0,
          duration: clip ? clip.duration : 0,
          speed: eng.animSpeed,
        });
      };

      const performFrame = () => {
        if (disposed) return;
        const eng = engineRef.current;
        const now = performance.now();
        const delta = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;

        let needsMore = false;

        if (eng) {
          // Avanzar AnimationMixer cuando está reproduciendo clip GLB
          if (eng.mixer && eng.animStatus === 'playing') {
            eng.mixer.update(delta);
            eng.modelRoot?.updateMatrixWorld(true);
            emitAnimState(false);
            needsMore = true;
          }

          // Avanzar Animación automática combinable en tiempo real
          const autoCfg = autoAnimStateRef.current;
          const anyAutoRequested =
            autoCfg.leanForward.active ||
            autoCfg.seatedLean.active ||
            autoCfg.walk.active ||
            autoCfg.hipSway.active;
          const anyAutoRunning =
            anyAutoRequested ||
            eng.autoRuntime.leanWeight > 0 ||
            eng.autoRuntime.seatedWeight > 0 ||
            eng.autoRuntime.walkWeight > 0 ||
            eng.autoRuntime.hipWeight > 0;

          const ownerAllowsAuto =
            animationOwnerRef.current !== 'manual' &&
            animationOwnerRef.current !== 'glb';

          if (
            eng.autoRig &&
            anyAutoRunning &&
            ownerAllowsAuto &&
            !isTimelinePlayingRef.current &&
            eng.animStatus !== 'playing'
          ) {
            const frame = stepAutoAnimation(eng.autoRig, autoCfg, eng.autoRuntime, delta);
            applyAutoAnimFrame(eng.autoRig, frame);
            eng.modelRoot?.updateMatrixWorld(true);
            eng.autoWasActive = frame.isAnimating;
            if (frame.isAnimating || anyAutoRequested) {
              needsMore = true;
            }
          } else if (eng.autoRig && eng.autoWasActive && !anyAutoRunning && ownerAllowsAuto) {
            eng.autoWasActive = false;
            const zeroFrame = stepAutoAnimation(eng.autoRig, autoCfg, eng.autoRuntime, delta);
            applyAutoAnimFrame(eng.autoRig, zeroFrame);
            eng.modelRoot?.updateMatrixWorld(true);
          }

          // Interpolación suave de reseteo de cámara
          if (eng.camTransitionActive) {
            const factor = 1 - Math.exp(-8 * Math.max(delta, 0.016));
            camera.position.lerp(_camPosGoal, factor);
            controls.target.lerp(_camTargetGoal, factor);
            if (
              camera.position.distanceTo(_camPosGoal) < 0.01 &&
              controls.target.distanceTo(_camTargetGoal) < 0.01
            ) {
              camera.position.copy(_camPosGoal);
              controls.target.copy(_camTargetGoal);
              eng.camTransitionActive = false;
            } else {
              needsMore = true;
            }
          }

          if (controls.enableDamping) {
            const changed = controls.update();
            if (changed) needsMore = true;
          } else {
            controls.update();
          }

          updateBoneMarker();
          if (eng.jointHandlesGroup.visible) {
            syncJointHandles();
          }
        }

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || needsMore)) {
            requestRender();
          }
        };

        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      };

      const requestRender = () => {
        if (disposed) return;
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        renderDirty = false;
        frameId = requestAnimationFrame(performFrame);
      };

      controls.addEventListener('start', () => {
        if (engineRef.current) {
          engineRef.current.camTransitionActive = false;
        }
      });

      controls.addEventListener('change', () => {
        requestRender();
      });

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
        requestRender();
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener(
        'webglcontextrestored',
        handleContextRestored
      );

      // Interacción: arrastrar el punto del hueso seleccionado o tocar cualquier hueso para elegirlo
      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      const dragPlane = new THREE.Plane();
      const dragHitPoint = new THREE.Vector3();
      const camDir = new THREE.Vector3();
      const dragOffset = new THREE.Vector3();
      let draggingBoneId: string | null = null;
      let draggingPointerId: number | null = null;
      let lastHoverCheck = 0;

      const updatePointerNdc = (e: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
      };

      const startBoneDrag = (boneId: string, e: PointerEvent, hitWorldPoint: THREE.Vector3) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;
        const bone = eng.rig.idToBone.get(boneId);
        if (!bone) return;

        // Pausar animación si estaba corriendo para mover el punto libremente
        if (eng.animStatus === 'playing') {
          eng.animStatus = 'paused';
          if (eng.activeClipIndex !== null && eng.actions[eng.activeClipIndex]) {
            eng.actions[eng.activeClipIndex].paused = true;
          }
          eng.emitAnimState(true);
        }

        bone.updateWorldMatrix(true, false);
        bone.getWorldPosition(_worldPos);
        camera.getWorldDirection(camDir);
        dragPlane.setFromNormalAndCoplanarPoint(camDir, _worldPos);
        dragOffset.copy(_worldPos).sub(hitWorldPoint);

        draggingBoneId = boneId;
        draggingPointerId = e.pointerId;
        controls.enabled = false;
        renderer.domElement.style.cursor = 'grabbing';
        setIsDraggingBone(true);

        try {
          renderer.domElement.setPointerCapture(e.pointerId);
        } catch {
          // Algunos navegadores sintetizados no admiten setPointerCapture
        }
      };

      const handlePointerDown = (e: PointerEvent) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        const eng = engineRef.current;
        if (!eng || !eng.rig || eng.rig.bones.length === 0) return;

        updatePointerNdc(e);
        raycaster.setFromCamera(pointerNdc, camera);

        // 1) Priorizar agarre del hueso actualmente seleccionado (esfera amplia)
        const selId = selectedBoneIdRef.current;
        if (selId && boneMarker.visible) {
          const hitSel = raycaster.intersectObject(selectedHitSphere, false);
          if (hitSel.length > 0) {
            e.stopPropagation();
            startBoneDrag(selId, e, hitSel[0].point);
            return;
          }
        }

        // 2) Permitir tocar cualquier otro punto del esqueleto para seleccionarlo y arrastrarlo
        if (eng.jointHandlesGroup.visible && eng.jointHandlesGroup.children.length > 0) {
          const hits = raycaster.intersectObjects(eng.jointHandlesGroup.children, false);
          if (hits.length > 0) {
            const hitBoneId = hits[0].object.userData.boneId as string | undefined;
            if (hitBoneId) {
              e.stopPropagation();
              if (hitBoneId !== selId) {
                callbacksRef.current.onBoneSelectFromViewport?.(hitBoneId);
              }
              startBoneDrag(hitBoneId, e, hits[0].point);
            }
          }
        }
      };

      const handlePointerMove = (e: PointerEvent) => {
        const eng = engineRef.current;
        if (!eng || !eng.rig) return;

        if (draggingBoneId && draggingPointerId === e.pointerId) {
          e.preventDefault();
          updatePointerNdc(e);
          raycaster.setFromCamera(pointerNdc, camera);
          if (raycaster.ray.intersectPlane(dragPlane, dragHitPoint)) {
            const bone = eng.rig.idToBone.get(draggingBoneId);
            if (bone) {
              dragHitPoint.add(dragOffset);
              const boneSet = new Set(eng.rig.bones);
              moveBoneToWorldPositionPreserveMeshes(bone, dragHitPoint, boneSet);

              // Refrescar SkinnedMesh inverses al vuelo para que la malla no salte mientras mueves el punto
              eng.modelRoot?.updateMatrixWorld(true);
              eng.modelRoot?.traverse((obj) => {
                const sk = obj as THREE.SkinnedMesh;
                if (sk.isSkinnedMesh && sk.skeleton) {
                  sk.bindMatrix.copy(sk.matrixWorld);
                  sk.bindMatrixInverse.copy(sk.matrixWorld).invert();
                  sk.skeleton.calculateInverses();
                  sk.skeleton.update();
                }
              });

              if (!eng.hasUnsavedBoneMove) {
                eng.hasUnsavedBoneMove = true;
                callbacksRef.current.onManualBonePositionChanged?.(true);
              }
              updateBoneMarker();
              syncJointHandles();
              requestRender();
            }
          }
          return;
        }

        // Hover cursor throttled
        const now = performance.now();
        if (now - lastHoverCheck < 65) return;
        lastHoverCheck = now;

        updatePointerNdc(e);
        raycaster.setFromCamera(pointerNdc, camera);
        if (selectedBoneIdRef.current && boneMarker.visible) {
          if (raycaster.intersectObject(selectedHitSphere, false).length > 0) {
            renderer.domElement.style.cursor = 'grab';
            return;
          }
        }
        if (eng.jointHandlesGroup.visible && eng.jointHandlesGroup.children.length > 0) {
          if (raycaster.intersectObjects(eng.jointHandlesGroup.children, false).length > 0) {
            renderer.domElement.style.cursor = 'pointer';
            return;
          }
        }
        renderer.domElement.style.cursor = 'default';
      };

      const endBoneDrag = (e: PointerEvent) => {
        if (!draggingBoneId || (draggingPointerId !== null && draggingPointerId !== e.pointerId)) {
          return;
        }
        try {
          renderer.domElement.releasePointerCapture(e.pointerId);
        } catch {
          // noop
        }
        draggingBoneId = null;
        draggingPointerId = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = 'grab';
        setIsDraggingBone(false);
        requestRender();
      };

      renderer.domElement.addEventListener('pointerdown', handlePointerDown, { capture: true });
      renderer.domElement.addEventListener('pointermove', handlePointerMove);
      renderer.domElement.addEventListener('pointerup', endBoneDrag);
      renderer.domElement.addEventListener('pointercancel', endBoneDrag);

      engineRef.current = {
        scene,
        camera,
        renderer,
        controls,
        modelPivot,
        modelRoot: null,
        boneTiltsDeg: new Map(),
        rig: null,
        skeletonHelper: null,
        jointHandlesGroup,
        jointHandles: new Map(),
        jointGeo,
        jointMatDefault,
        jointMatSelected,
        selectedHitSphere,
        boneMarker,
        mixer: null,
        clips: [],
        actions: [],
        activeClipIndex: null,
        animStatus: 'stopped',
        animSpeed: 1,
        defaultCamPos: new THREE.Vector3(1.9, 1.65, 3.7),
        defaultCamTarget: new THREE.Vector3(0, 1.0, 0),
        camTransitionActive: false,
        shadowPlane,
        lastFitReport: null,
        hasUnsavedBoneMove: false,
        autoRig: null,
        autoRuntime: createAutoAnimRuntime(),
        autoWasActive: false,
        requestRender,
        updateBoneMarker,
        rebuildSkeletonOverlay,
        syncJointHandles,
        refreshAutoRig,
        emitAnimState,
        lastAnimEmit: 0,
      };

      // Pre-compilar shaders en GPU real
      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      // Cargar el maniquí de prueba articulado al iniciar
      loadSample();

      const resizeObserver = new ResizeObserver(() => {
        if (disposed) return;
        const w = Math.max(container.clientWidth, 1);
        const h = Math.max(container.clientHeight, 1);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      });
      resizeObserver.observe(container);

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        controls.dispose();
        renderer.domElement.removeEventListener('pointerdown', handlePointerDown, { capture: true });
        renderer.domElement.removeEventListener('pointermove', handlePointerMove);
        renderer.domElement.removeEventListener('pointerup', endBoneDrag);
        renderer.domElement.removeEventListener('pointercancel', endBoneDrag);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener(
          'webglcontextrestored',
          handleContextRestored
        );
        if (engineRef.current?.modelRoot) {
          engineRef.current.modelPivot.remove(engineRef.current.modelRoot);
          disposeObject3D(engineRef.current.modelRoot);
        }
        jointGeo.dispose();
        jointMatDefault.dispose();
        jointMatSelected.dispose();
        selectedHitSphere.geometry.dispose();
        (selectedHitSphere.material as THREE.Material).dispose();
        floorGeo.dispose();
        floorMat.dispose();
        shadowPlane.geometry.dispose();
        shadowMat.dispose();
        shadowTex.dispose();
        envTex.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
        engineRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleDragOver = (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isDraggingFile) setIsDraggingFile(true);
    };

    const handleDragLeave = (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.currentTarget === e.target) {
        setIsDraggingFile(false);
      }
    };

    const handleDrop = (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDraggingFile(false);
      const file = e.dataTransfer.files?.[0];
      if (file) {
        onFileDropped(file);
      }
    };

    return (
      <div
        className="relative w-full h-full overflow-hidden bg-[#0d1117]"
        data-testid="viewport-3d"
        data-bone-dragging={isDraggingBone ? 'true' : 'false'}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Contenedor dedicado para el canvas WebGL */}
        <div ref={mountRef} className="w-full h-full" />

        {/* Aviso al arrastrar un archivo .glb sobre el visor */}
        {isDraggingFile && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#0d1117]/85 border-2 border-dashed border-[#e5a93b]">
            <div className="text-center px-6">
              <p className="text-base font-semibold text-[#e6edf3]">
                Suelta el archivo .glb aquí
              </p>
              <p className="mt-1 text-sm text-[#8b949e]">
                Se cargará de forma local en tu navegador
              </p>
            </div>
          </div>
        )}

        {/* Respaldo si se pierde el contexto WebGL */}
        {contextLost && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0d1117] px-6 text-center">
            <div className="max-w-sm">
              <p className="text-base font-semibold text-[#e6edf3]">
                El visor 3D se pausó temporalmente
              </p>
              <p className="mt-2 text-sm text-[#8b949e]">
                Tu navegador reinició el contexto gráfico. Recarga la página si la imagen no vuelve automáticamente.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }
);

Viewport3D.displayName = 'Viewport3D';
