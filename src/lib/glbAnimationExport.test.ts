import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { BoneInfo } from '../types/rig';
import type { MotionRecord } from '../types/motion';
import {
  buildAnimationClipsFromMotions,
  buildCompactSampleTimes,
  mergeExportAnimationClips,
  type ExportRigLike,
} from './glbAnimationExport';

function quatFromDeg(x: number, y: number, z: number): [number, number, number, number] {
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(
      THREE.MathUtils.degToRad(x),
      THREE.MathUtils.degToRad(y),
      THREE.MathUtils.degToRad(z),
      'XYZ'
    )
  );
  return [q.x, q.y, q.z, q.w];
}

function makeTestRig(boneNames: string[]): { root: THREE.Group; rig: ExportRigLike } {
  const root = new THREE.Group();
  root.name = 'Root';
  const bones: THREE.Bone[] = [];
  const boneInfo: BoneInfo[] = [];
  const idToBone = new Map<string, THREE.Bone>();
  const restQuaternions = new Map<string, THREE.Quaternion>();

  boneNames.forEach((name, idx) => {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(0, idx === 0 ? 1 : 0.3, 0);
    if (idx === 0) root.add(bone);
    else bones[idx - 1].add(bone);

    const id = `b_${idx}_${name}`;
    bones.push(bone);
    boneInfo.push({
      id,
      name,
      depth: idx,
      parentId: idx === 0 ? null : `b_${idx - 1}_${boneNames[idx - 1]}`,
    });
    idToBone.set(id, bone);
    restQuaternions.set(id, bone.quaternion.clone());
  });

  root.updateMatrixWorld(true);
  return {
    root,
    rig: { bones, boneInfo, idToBone, restQuaternions },
  };
}

function makeMotion(overrides: Partial<MotionRecord>): MotionRecord {
  const now = '2026-12-24T00:00:00.000Z';
  return {
    id: 'mot_1',
    name: 'Saludo',
    description: '',
    category: 'Personalizados',
    isPreset: false,
    duration: 2,
    speed: 1,
    loopMode: 'once',
    transitionIn: 0,
    transitionOut: 0,
    defaultEasing: 'linear',
    keyframes: [],
    markers: [],
    usedBones: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test('returns empty clips when there are no saved motions or only empty motions', () => {
  const { rig } = makeTestRig(['Cadera', 'BrazoIzq']);
  assert.deepEqual(buildAnimationClipsFromMotions([], rig), []);
  assert.deepEqual(buildAnimationClipsFromMotions([makeMotion({ keyframes: [] })], rig), []);
  assert.deepEqual(mergeExportAnimationClips([], []), []);
});

test('converts multiple saved motions into named AnimationClips and prunes rest bones', () => {
  const { rig } = makeTestRig(['Cadera', 'BrazoIzq', 'PiernaDer']);
  const m1 = makeMotion({
    id: 'm1',
    name: 'Saludo',
    duration: 2,
    keyframes: [
      {
        id: 'k1',
        time: 0,
        poses: {
          b_0_Cadera: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] },
          b_1_BrazoIzq: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] },
        },
      },
      {
        id: 'k2',
        time: 2,
        poses: {
          b_0_Cadera: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] },
          b_1_BrazoIzq: { x: -45, y: 0, z: 20, quaternion: quatFromDeg(-45, 0, 20) },
        },
      },
    ],
  });

  const m2 = makeMotion({
    id: 'm2',
    name: 'Patada',
    duration: 1.5,
    keyframes: [
      {
        id: 'k3',
        time: 0,
        poses: {
          b_2_PiernaDer: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] },
        },
      },
      {
        id: 'k4',
        time: 1.5,
        poses: {
          b_2_PiernaDer: { x: -60, y: 0, z: 0, quaternion: quatFromDeg(-60, 0, 0) },
        },
      },
    ],
  });

  const clips = buildAnimationClipsFromMotions([m1, m2], rig);
  assert.equal(clips.length, 2);
  assert.equal(clips[0].name, 'Saludo');
  assert.equal(clips[0].duration, 2);
  // Cadera stayed at rest so it was pruned; only BrazoIzq kept
  assert.equal(clips[0].tracks.length, 1);
  assert.equal(clips[0].tracks[0].name, `${rig.bones[1].uuid}.quaternion`);

  assert.equal(clips[1].name, 'Patada');
  assert.equal(clips[1].duration, 1.5);
  assert.equal(clips[1].tracks.length, 1);
  assert.equal(clips[1].tracks[0].name, `${rig.bones[2].uuid}.quaternion`);
});

test('resolves Mixamo colon and slash bone names via bone UUID', () => {
  const { root, rig } = makeTestRig(['mixamorig:Hips', 'Arm/Sub']);
  const motion = makeMotion({
    name: 'Mixamo Test',
    duration: 1,
    keyframes: [
      {
        id: 'k1',
        time: 0,
        poses: {
          'b_0_mixamorig:Hips': { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] },
          'b_1_Arm/Sub': { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] },
        },
      },
      {
        id: 'k2',
        time: 1,
        poses: {
          'b_0_mixamorig:Hips': { x: 0, y: 25, z: 0, quaternion: quatFromDeg(0, 25, 0) },
          'b_1_Arm/Sub': { x: 35, y: 0, z: 0, quaternion: quatFromDeg(35, 0, 0) },
        },
      },
    ],
  });

  const clips = buildAnimationClipsFromMotions([motion], rig);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].tracks.length, 2);
  for (const track of clips[0].tracks) {
    const parsed = THREE.PropertyBinding.parseTrackName(track.name);
    const node = THREE.PropertyBinding.findNode(root, parsed.nodeName);
    assert.ok(node instanceof THREE.Bone, `Expected track ${track.name} to resolve to a Bone`);
  }
});

test('deduplicates duplicate saved clip names and replaces colliding original clips on merge', () => {
  const { rig } = makeTestRig(['BrazoIzq']);
  const makeArmWave = (id: string, name: string, deg: number) =>
    makeMotion({
      id,
      name,
      duration: 1,
      keyframes: [
        { id: `${id}_a`, time: 0, poses: { b_0_BrazoIzq: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] } } },
        { id: `${id}_b`, time: 1, poses: { b_0_BrazoIzq: { x: deg, y: 0, z: 0, quaternion: quatFromDeg(deg, 0, 0) } } },
      ],
    });

  const savedClips = buildAnimationClipsFromMotions(
    [makeArmWave('1', 'Saludo', 30), makeArmWave('2', 'Saludo', 50)],
    rig
  );
  assert.deepEqual(
    savedClips.map((c) => c.name),
    ['Saludo', 'Saludo (2)']
  );

  const originalClips = [
    new THREE.AnimationClip('Respirar', 2, []),
    new THREE.AnimationClip('saludo', 1, []),
  ];
  const merged = mergeExportAnimationClips(originalClips, savedClips);
  assert.deepEqual(
    merged.map((c) => c.name),
    ['Respirar', 'Saludo', 'Saludo (2)']
  );
});

test('handles loop end boundary without snapping to frame 0 when last keyframe equals duration', () => {
  const { rig } = makeTestRig(['BrazoIzq']);
  const targetQ = quatFromDeg(-90, 0, 0);
  const motion = makeMotion({
    name: 'LoopEnd',
    duration: 2,
    loopMode: 'loop',
    keyframes: [
      { id: 'k1', time: 0, poses: { b_0_BrazoIzq: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] } } },
      { id: 'k2', time: 2, poses: { b_0_BrazoIzq: { x: -90, y: 0, z: 0, quaternion: targetQ } } },
    ],
  });

  const [clip] = buildAnimationClipsFromMotions([motion], rig);
  const values = clip.tracks[0].values;
  const endQ = new THREE.Quaternion(
    values[values.length - 4],
    values[values.length - 3],
    values[values.length - 2],
    values[values.length - 1]
  );
  const expectedQ = new THREE.Quaternion(...targetQ);
  assert.ok(Math.abs(endQ.dot(expectedQ)) > 0.9999, 'Expected final sample to match last keyframe');
});

test('mirrors pingpong loop mode and respects easing sampling density', () => {
  const linear = buildCompactSampleTimes(
    [
      { id: 'a', time: 0, poses: {} },
      { id: 'b', time: 2, poses: {} },
    ],
    2,
    'linear',
    'once'
  );
  assert.deepEqual(linear.sampleTimes, [0, 2]);

  const eased = buildCompactSampleTimes(
    [
      { id: 'a', time: 0, poses: {} },
      { id: 'b', time: 1, poses: {} },
    ],
    1,
    'easeInOut',
    'pingpong'
  );
  assert.equal(eased.isPingPong, true);
  assert.equal(eased.sampleTimes[0], 0);
  assert.equal(eased.sampleTimes[eased.sampleTimes.length - 1], 2);
  assert.ok(eased.sampleTimes.length > 3, 'Expected intermediate samples for eased curve');
});

test('exports hip position track only when hipOffset is non-zero', () => {
  const { rig } = makeTestRig(['Cadera']);
  const hipsCtx = {
    bone: rig.bones[0],
    restPos: rig.bones[0].position.clone(),
    invParentRestWorldQuat: new THREE.Quaternion(),
    parentRestWorldScale: 1,
  };

  const withOffset = makeMotion({
    name: 'Sentarse',
    duration: 2,
    keyframes: [
      {
        id: 'a',
        time: 0,
        hipOffset: { x: 0, y: 0, z: 0 },
        poses: { b_0_Cadera: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] } },
      },
      {
        id: 'b',
        time: 2,
        hipOffset: { x: 0, y: -0.35, z: 0 },
        poses: { b_0_Cadera: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] } },
      },
    ],
  });

  const [clip] = buildAnimationClipsFromMotions([withOffset], rig, hipsCtx);
  assert.equal(clip.tracks.length, 1);
  assert.equal(clip.tracks[0].name, `${rig.bones[0].uuid}.position`);
  const endY = clip.tracks[0].values[clip.tracks[0].values.length - 2];
  assert.ok(Math.abs(endY - 0.65) < 1e-4, `Expected hip end Y=0.65, got ${endY}`);
});

test('GLTFExporter serializes saved AnimationClips cleanly into valid binary GLB', async () => {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const { root, rig } = makeTestRig(['mixamorig:Hips', 'BrazoIzq']);

  // Add a minimal SkinnedMesh so export resembles a real rigged GLB
  const geo = new THREE.BoxGeometry(0.4, 0.8, 0.2);
  const count = geo.attributes.position.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    skinWeights[i * 4] = 1;
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
  const skeleton = new THREE.Skeleton(rig.bones);
  mesh.add(rig.bones[0]);
  mesh.bind(skeleton);
  root.add(mesh);
  root.updateMatrixWorld(true);

  const savedMotion = makeMotion({
    name: 'Mi Saludo GLB',
    duration: 2,
    defaultEasing: 'easeInOut',
    keyframes: [
      {
        id: 'k1',
        time: 0,
        poses: {
          b_1_BrazoIzq: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] },
        },
      },
      {
        id: 'k2',
        time: 1,
        poses: {
          b_1_BrazoIzq: { x: -55, y: 0, z: 30, quaternion: quatFromDeg(-55, 0, 30) },
        },
      },
      {
        id: 'k3',
        time: 2,
        poses: {
          b_1_BrazoIzq: { x: 0, y: 0, z: 0, quaternion: [0, 0, 0, 1] },
        },
      },
    ],
  });

  const clips = buildAnimationClipsFromMotions([savedMotion], rig);
  assert.equal(clips.length, 1);

  const prevFileReader = (globalThis as Record<string, unknown>).FileReader;
  class NodeFileReader {
    result: ArrayBuffer | null = null;
    onloadend: (() => void) | null = null;
    readAsArrayBuffer(blob: Blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = buf;
        this.onloadend?.();
      });
    }
  }
  (globalThis as Record<string, unknown>).FileReader = NodeFileReader;

  let glbBuffer: ArrayBuffer;
  try {
    const exporter = new GLTFExporter();
    glbBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        root,
        (res) => {
          if (res instanceof ArrayBuffer) resolve(res);
          else reject(new Error('Expected binary GLB'));
        },
        reject,
        { binary: true, animations: clips, onlyVisible: false }
      );
    });
  } finally {
    if (prevFileReader === undefined) {
      delete (globalThis as Record<string, unknown>).FileReader;
    } else {
      (globalThis as Record<string, unknown>).FileReader = prevFileReader;
    }
  }

  // Verify GLB binary magic header ('glTF'), version 2, and JSON chunk animations
  const view = new DataView(glbBuffer);
  assert.equal(view.getUint32(0, true), 0x46546c67); // 'glTF'
  assert.equal(view.getUint32(4, true), 2);
  const jsonLen = view.getUint32(12, true);
  const jsonText = new TextDecoder().decode(new Uint8Array(glbBuffer, 20, jsonLen));
  const gltf = JSON.parse(jsonText);

  assert.equal(gltf.animations.length, 1);
  assert.equal(gltf.animations[0].name, 'Mi Saludo GLB');
  assert.equal(gltf.animations[0].channels.length, 1);
  assert.equal(gltf.animations[0].channels[0].target.path, 'rotation');
  assert.equal(gltf.animations[0].samplers[0].interpolation, 'LINEAR');
  assert.ok(glbBuffer.byteLength < 20_000, `Expected compact GLB, got ${glbBuffer.byteLength} bytes`);
});
