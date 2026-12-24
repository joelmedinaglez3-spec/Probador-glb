import type { BonePoseRecord, BoneRole, BoneSide, KeyframeData } from './rig';

export type EasingType = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
export type LoopMode = 'once' | 'loop' | 'pingpong';
export type AnimationOwner = 'none' | 'glb' | 'auto' | 'manual';

export interface HipOffset3D {
  x: number;
  y: number;
  z: number;
}

export interface MotionKeyframe extends KeyframeData {
  easing?: EasingType;
  label?: string;
  hipOffset?: HipOffset3D;
}

export interface MotionMarker {
  id: string;
  time: number;
  label: string;
  color?: string;
}

export interface BoneMetaEntry {
  name: string;
  role: BoneRole;
  side: BoneSide;
}

export interface MotionRecord {
  id: string;
  name: string;
  description: string;
  category: string;
  isPreset: boolean;
  presetKey?: string;
  basedOnPresetId?: string;
  duration: number;
  speed: number;
  loopMode: LoopMode;
  transitionIn: number;
  transitionOut: number;
  defaultEasing: EasingType;
  keyframes: MotionKeyframe[];
  markers: MotionMarker[];
  usedBones: string[];
  boneMeta?: Record<string, BoneMetaEntry>;
  createdAt: string;
  updatedAt: string;
}

export interface SequenceBlock {
  id: string;
  type: 'motion' | 'pause';
  motionId?: string;
  motionName: string;
  startTime: number;
  duration: number;
  trimStart: number;
  trimEnd: number;
  speed: number;
  weight: number;
  transitionIn: number;
  transitionOut: number;
  easing: EasingType;
  loopIndividual: boolean;
}

export interface MotionSequence {
  id: string;
  name: string;
  description: string;
  loopMode: LoopMode;
  blocks: SequenceBlock[];
  createdAt: string;
  updatedAt: string;
}

export interface LibraryExportV2 {
  schemaVersion: 2;
  exportType: 'motion' | 'sequence' | 'library';
  exportedAt: string;
  modelName?: string;
  categories: string[];
  motions: MotionRecord[];
  sequences: MotionSequence[];
}

export interface ImportValidationResult {
  ok: boolean;
  error?: string;
  warnings: string[];
  categories: string[];
  motions: MotionRecord[];
  sequences: MotionSequence[];
  isLegacyV1?: boolean;
}

export interface RemapResult {
  keyframes: MotionKeyframe[];
  usedBones: string[];
  boneMeta: Record<string, BoneMetaEntry>;
  matchedCount: number;
  missingBones: string[];
  warnings: string[];
}

export interface PresetDefinition {
  presetKey: string;
  name: string;
  description: string;
  category: string;
  defaultDuration: number;
  speed: number;
  loopMode: LoopMode;
  transitionIn: number;
  transitionOut: number;
  defaultEasing: EasingType;
  requiredRoles: BoneRole[];
  usedRoleLabels: string[];
}

export const DEFAULT_CATEGORIES = [
  'Básicos',
  'Gestos',
  'Cabeza',
  'Posturas',
  'Locomoción',
  'Expresiones',
  'Personalizados',
] as const;

export const EASING_LABELS: Record<EasingType, string> = {
  linear: 'Lineal',
  easeIn: 'Suave al inicio',
  easeOut: 'Suave al final',
  easeInOut: 'Suave inicio y final',
};

export const LOOP_MODE_LABELS: Record<LoopMode, string> = {
  once: 'Una vez',
  loop: 'Repetir',
  pingpong: 'Ida y vuelta',
};

export interface EvaluatedPoseFrame {
  poses: Record<string, BonePoseRecord>;
  hipOffset: HipOffset3D;
  activeBlockIds: string[];
}
