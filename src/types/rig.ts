export interface BoneInfo {
  id: string;
  name: string;
  depth: number;
  parentId: string | null;
}

export interface BoneEulerDeg {
  x: number;
  y: number;
  z: number;
}

export interface BonePoseRecord {
  /** Rotación relativa a la pose original en grados */
  x: number;
  y: number;
  z: number;
  /** Cuaternión local completo del hueso [x, y, z, w] */
  quaternion: [number, number, number, number];
}

export interface AnimationInfo {
  id: string;
  index: number;
  name: string;
  duration: number;
  trackCount: number;
}

export interface AnimationPlaybackState {
  activeIndex: number | null;
  status: 'stopped' | 'playing' | 'paused';
  time: number;
  duration: number;
  speed: number;
}

export interface KeyframeData {
  id: string;
  time: number;
  /** Mapa idHueso -> pose registrada */
  poses: Record<string, BonePoseRecord>;
}

export interface ExportedMotionJSON {
  nombre: string;
  modelo: string;
  duracion: number;
  exportadoEn: string;
  tiempos: number[];
  huesos: string[];
  keyframes: Array<{
    tiempo: number;
    rotaciones: Record<
      string,
      {
        x: number;
        y: number;
        z: number;
        quaternion: [number, number, number, number];
      }
    >;
  }>;
}

export interface LoadedModelSummary {
  fileName: string;
  isSample: boolean;
  bones: BoneInfo[];
  animations: AnimationInfo[];
  meshCount: number;
  hasSkinnedMesh: boolean;
  dimensions?: ModelDimensions;
  fitReport?: SkeletonFitReport | null;
  autoFitRan?: boolean;
}

export interface ModelDimensions {
  width: number;
  height: number;
  depth: number;
}

export interface SkeletonFitReport {
  dimensions: ModelDimensions;
  rotatedDegrees: number;
  frontAxisLabel: string;
  adjustedBones: number;
  reweightedMeshes: number;
  convertedMeshes: number;
  autoCreated?: boolean;
}

export type BoneRole =
  | 'root'
  | 'hips'
  | 'spine'
  | 'chest'
  | 'neck'
  | 'head'
  | 'jaw'
  | 'lip'
  | 'tongue'
  | 'eye'
  | 'nose'
  | 'shoulder'
  | 'upperArm'
  | 'forearm'
  | 'hand'
  | 'finger'
  | 'thigh'
  | 'shin'
  | 'foot'
  | 'toe'
  | 'other';

export type BoneSide = 'left' | 'right' | 'center';

export interface ClassifiedBone {
  name: string;
  role: BoneRole;
  side: BoneSide;
  subIndex: number; // e.g. spine1=1, spine2=2, finger segment, lip upper/lower
  isUpper?: boolean;
  isLower?: boolean;
}

export const MAX_AUTO_LEAN_DEG = 45;

export interface AutoLeanForwardConfig {
  active: boolean;
  /** Grados máximos de inclinación (estrictamente limitado de 0 a 45) */
  degrees: number;
  /** Multiplicador de velocidad */
  speed: number;
}

export interface AutoSeatedLeanConfig {
  active: boolean;
  /** Grados máximos de inclinación sentado (estrictamente limitado de 0 a 45) */
  degrees: number;
  /** Multiplicador de velocidad */
  speed: number;
}

export interface AutoWalkConfig {
  active: boolean;
  /** Velocidad del ciclo de caminata */
  speed: number;
  /** Amplitud del paso (muslos, piernas, pies y brazos) */
  stride: number;
}

export interface AutoHipSwayConfig {
  active: boolean;
  /** Amplitud lateral izquierda/derecha (nunca adelante/atrás) */
  amplitude: number;
  /** Velocidad del balanceo */
  speed: number;
}

export interface AutoAnimationState {
  leanForward: AutoLeanForwardConfig;
  seatedLean: AutoSeatedLeanConfig;
  walk: AutoWalkConfig;
  hipSway: AutoHipSwayConfig;
}

export interface AutoRigBoneCounts {
  hips: boolean;
  spine: number;
  chest: number;
  neck: boolean;
  head: boolean;
  arms: number;
  forearms: number;
  thighs: number;
  shins: number;
  feet: number;
}


