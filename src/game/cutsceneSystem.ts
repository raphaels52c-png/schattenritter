import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  createAnimeToonMaterial,
  createCampfireFlameTexture,
  createRiverWaterMaterial,
  getSoftGlowTexture,
} from './animeShaders';
import type { AudioManager, VoicePersona } from './audioManager';
import {
  createPlainIronSword,
  loadAnimatedNPCFromGLB,
  PlayerCharacterController,
  resolveAssetUrl,
  type AnimatedNPCRig,
} from './characterSystem';
import type { AtmosphereMood, CutsceneHUDState, WorldData } from './types';
import { t as tr } from './i18n';

interface IntroGlbActors {
  childKael: AnimatedNPCRig | null;
  mother: AnimatedNPCRig | null;
  father: AnimatedNPCRig | null;
  intruderA: AnimatedNPCRig | null;
  intruderB: AnimatedNPCRig | null;
}

interface RiverGlbActors {
  youngKael: AnimatedNPCRig | null;
  bram: AnimatedNPCRig | null;
  lin: AnimatedNPCRig | null;
}

const DEFAULT_CAMERA_FOV = 58;
const NIGHTMARE_CENTER = new THREE.Vector3(-400, 0, 1800);
const RIVER_CENTER = new THREE.Vector3(-400, 0, 1600);

const DEFAULT_CUTSCENE_HUD: CutsceneHUDState = {
  kind: 'intro',
  subtitleSpeaker: '',
  subtitleText: '',
  showCabinetSlit: false,
  blackoutAlpha: 0,
  lightningFlash: 0,
  progress: 0,
};

interface CutsceneBeatSpec {
  id: string;
  voiceId: string;
  persona: VoicePersona;
  minDuration: number;
  breathPause: number;
}

interface CutsceneBeatState {
  index: number;
  elapsed: number;
  minDuration: number;
  breathPause: number;
  targetDuration: number;
  voiceState: 'idle' | 'playing' | 'ended' | 'fallback';
  voiceEndedAt: number | null;
  started: boolean;
}

const INTRO_BEATS: readonly CutsceneBeatSpec[] = [
  { id: 'act1_valley', voiceId: 'voice_intro_1', persona: 'narrator', minDuration: 8.5, breathPause: 0.45 },
  { id: 'act1_storm_raid', voiceId: '', persona: 'narrator', minDuration: 6.2, breathPause: 0.25 },
  { id: 'act2_raiders', voiceId: 'voice_intro_2', persona: 'mother', minDuration: 3.8, breathPause: 0.4 },
  { id: 'act2_hide', voiceId: 'voice_intro_3', persona: 'father', minDuration: 6.2, breathPause: 0.45 },
  { id: 'act3_whisper', voiceId: 'voice_intro_4', persona: 'kael', minDuration: 3.2, breathPause: 0.45 },
  { id: 'act3_assault', voiceId: 'voice_intro_5', persona: 'intruder', minDuration: 7.4, breathPause: 0.45 },
  { id: 'act3_search', voiceId: 'voice_intro_6', persona: 'intruder', minDuration: 6.8, breathPause: 0.35 },
  { id: 'act3_aftermath', voiceId: 'voice_intro_aftermath', persona: 'kael', minDuration: 6.5, breathPause: 0.5 },
  { id: 'act4_wake', voiceId: 'voice_intro_7', persona: 'kael', minDuration: 5.0, breathPause: 0.5 },
  { id: 'act5_rise', voiceId: 'voice_intro_8', persona: 'kael', minDuration: 4.5, breathPause: 0.55 },
];

const RIVER_BEATS: readonly CutsceneBeatSpec[] = [
  { id: 'river_drift', voiceId: 'voice_river_boot', persona: 'narrator', minDuration: 5.0, breathPause: 0.35 },
  { id: 'river_rescue', voiceId: 'voice_river_1', persona: 'npc', minDuration: 6.2, breathPause: 0.45 },
  { id: 'river_resolve', voiceId: 'voice_river_2', persona: 'kael', minDuration: 5.5, breathPause: 0.5 },
];

const FINALE_BEATS: readonly CutsceneBeatSpec[] = [
  { id: 'fin_1', voiceId: 'voice_finale_1', persona: 'narrator', minDuration: 5.2, breathPause: 0.55 },
  { id: 'fin_2', voiceId: 'voice_finale_2', persona: 'narrator', minDuration: 6.5, breathPause: 0.55 },
];

const INTRO_VOICE_IDS = INTRO_BEATS.map((b) => b.voiceId).filter(Boolean);
const RIVER_VOICE_IDS = RIVER_BEATS.map((b) => b.voiceId).filter(Boolean);
const FINALE_VOICE_IDS = FINALE_BEATS.map((b) => b.voiceId).filter(Boolean);

function estimateReadingDuration(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return THREE.MathUtils.clamp(1.8 + words / 2.6, 2.4, 9.0);
}

function createBeatState(spec: CutsceneBeatSpec, index: number): CutsceneBeatState {
  return {
    index,
    elapsed: 0,
    minDuration: spec.minDuration,
    breathPause: spec.breathPause,
    targetDuration: spec.minDuration,
    voiceState: 'idle',
    voiceEndedAt: null,
    started: false,
  };
}

function easeOutCubic(x: number): number {
  const t = THREE.MathUtils.clamp(x, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(x: number): number {
  const t = THREE.MathUtils.clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function smooth01(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function getRiverBankHeight(worldX: number, worldZ: number): number {
  const dx = worldX - RIVER_CENTER.x;
  const dz = worldZ - RIVER_CENTER.z;
  const wave = Math.sin(dz * 0.12) * 0.08 + Math.cos(dz * 0.07 + dx * 0.15) * 0.05;

  if (dx < -11.5) {
    // Far west bank rising smoothly out of the river (zero blue void!)
    const t = smooth01(-11.5, -24.0, dx);
    return THREE.MathUtils.lerp(-0.85, 2.2, t) + wave * t;
  }
  if (dx <= 1.8) {
    // Submerged riverbed beneath water plane (y = -0.05)
    return -0.85;
  }
  if (dx <= 5.5) {
    // Shallow wet gravel shoreline
    const t = smooth01(1.8, 5.5, dx);
    return THREE.MathUtils.lerp(-0.08, 0.34, t) + wave * 0.35;
  }
  // Rising forest bank
  const t = smooth01(5.5, 26.0, dx);
  return THREE.MathUtils.lerp(0.34, 2.4, t) + wave;
}

function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry) geometries.add(mesh.geometry);
    const matList = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of matList) {
      if (!m) continue;
      materials.add(m);
      const mapTex = (m as THREE.MeshBasicMaterial).map;
      if (mapTex && !mapTex.userData?.shared) textures.add(mapTex);
      const nrmTex = (m as THREE.MeshStandardMaterial).normalMap;
      if (nrmTex && !nrmTex.userData?.shared) textures.add(nrmTex);
      const rghTex = (m as THREE.MeshStandardMaterial).roughnessMap;
      if (rghTex && !rghTex.userData?.shared) textures.add(rghTex);
    }
  });

  textures.forEach((tex) => tex.dispose());
  materials.forEach((mat) => mat.dispose());
  geometries.forEach((geo) => geo.dispose());
}

interface CutsceneGlbPart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  isFoliage: boolean;
}

const cutsceneGlbCache = new Map<string, Promise<GLTF | null>>();
let sharedCutsceneGlbLoader: GLTFLoader | null = null;

function getCutsceneGlbLoader(): GLTFLoader {
  if (!sharedCutsceneGlbLoader) {
    sharedCutsceneGlbLoader = new GLTFLoader();
  }
  return sharedCutsceneGlbLoader;
}

function loadCutsceneGlbParts(
  relativePath: string,
  opts?: { tintHex?: number; tintStrength?: number; doubleSideAll?: boolean }
): Promise<CutsceneGlbPart[]> {
  const url = resolveAssetUrl(relativePath);
  let tplPromise = cutsceneGlbCache.get(url);
  if (!tplPromise) {
    tplPromise = new Promise<GLTF | null>((resolve) => {
      getCutsceneGlbLoader().load(
        url,
        (gltf) => resolve(gltf),
        undefined,
        (err) => {
          console.warn(`[Cutscene GLB] Failed to load "${url}":`, err);
          resolve(null);
        }
      );
    });
    cutsceneGlbCache.set(url, tplPromise);
  }
  return tplPromise.then((gltf) => {
    if (!gltf) return [];
    gltf.scene.updateMatrixWorld(true);
    const parts: CutsceneGlbPart[] = [];
    const tintAmt = opts?.tintStrength ?? 0;
    const tintColor = opts?.tintHex !== undefined ? new THREE.Color(opts.tintHex) : null;
    gltf.scene.traverse((obj) => {
      const srcMesh = obj as THREE.Mesh;
      if (!srcMesh.isMesh || !srcMesh.geometry) return;
      const geo = srcMesh.geometry.clone();
      geo.applyMatrix4(srcMesh.matrixWorld);
      const rawMat = Array.isArray(srcMesh.material) ? srcMesh.material[0] : srcMesh.material;
      const mat = rawMat ? rawMat.clone() : new THREE.MeshStandardMaterial({ color: 0x6b6b6b });
      const matName = (mat.name || '').toLowerCase();
      const isFoliage =
        matName.includes('foliage') ||
        matName.includes('leaf') ||
        matName.includes('pine') ||
        matName.includes('bush') ||
        (mat instanceof THREE.MeshStandardMaterial && mat.alphaTest > 0);
      if (mat instanceof THREE.MeshStandardMaterial) {
        mat.metalness = 0.0;
        mat.roughness = Math.max(mat.roughness ?? 0.9, isFoliage ? 0.85 : 0.88);
        mat.envMapIntensity = 0.42;
        if (tintColor && tintAmt > 0) {
          mat.color.lerp(tintColor, tintAmt);
        }
        if (isFoliage) {
          mat.alphaTest = 0.5;
          mat.transparent = false;
          mat.depthWrite = true;
          mat.side = THREE.DoubleSide;
        } else {
          mat.side = opts?.doubleSideAll ? THREE.DoubleSide : THREE.FrontSide;
        }
        mat.needsUpdate = true;
      }
      parts.push({ geo, mat, isFoliage });
    });
    return parts;
  });
}

function loadCutsceneGlbScene(
  relativePath: string,
  opts?: { tintHex?: number; tintStrength?: number; doubleSideAll?: boolean }
): Promise<THREE.Group | null> {
  const url = resolveAssetUrl(relativePath);
  let tplPromise = cutsceneGlbCache.get(url);
  if (!tplPromise) {
    tplPromise = new Promise<GLTF | null>((resolve) => {
      getCutsceneGlbLoader().load(
        url,
        (gltf) => resolve(gltf),
        undefined,
        (err) => {
          console.warn(`[Cutscene GLB] Failed to load "${url}":`, err);
          resolve(null);
        }
      );
    });
    cutsceneGlbCache.set(url, tplPromise);
  }
  return tplPromise.then((gltf) => {
    if (!gltf) return null;
    const cloned = gltf.scene.clone(true);
    const tintAmt = opts?.tintStrength ?? 0;
    const tintColor = opts?.tintHex !== undefined ? new THREE.Color(opts.tintHex) : null;
    cloned.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      mesh.geometry = mesh.geometry.clone();
      const applyMat = (rawMat: THREE.Material): THREE.Material => {
        const mat = rawMat.clone();
        if (mat instanceof THREE.MeshStandardMaterial) {
          mat.metalness = 0.0;
          mat.roughness = Math.max(mat.roughness ?? 0.9, 0.85);
          mat.envMapIntensity = 0.42;
          if (tintColor && tintAmt > 0) {
            mat.color.lerp(tintColor, tintAmt);
          }
          mat.side = opts?.doubleSideAll ? THREE.DoubleSide : THREE.FrontSide;
          mat.needsUpdate = true;
        }
        return mat;
      };
      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map(applyMat)
        : mesh.material
          ? applyMat(mesh.material)
          : new THREE.MeshStandardMaterial({ color: 0x6b6b6b, roughness: 0.9, metalness: 0.0 });
      mesh.castShadow = false;
      mesh.receiveShadow = true;
    });
    return cloned;
  });
}

function addInstancedGlbToGroup(
  parent: THREE.Group,
  parts: CutsceneGlbPart[],
  matrices: THREE.Matrix4[]
): void {
  if (matrices.length === 0) return;
  for (const part of parts) {
    const inst = new THREE.InstancedMesh(part.geo, part.mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]!);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = false;
    inst.receiveShadow = true;
    inst.frustumCulled = false;
    parent.add(inst);
  }
}

const cutsceneGroundTexCache = new Map<string, THREE.Texture>();
let sharedCutsceneTexLoader: THREE.TextureLoader | null = null;

function loadCutsceneGroundTex(
  relativePath: string,
  repeatX: number,
  repeatY: number,
  isSrgb: boolean
): THREE.Texture {
  const key = `${relativePath}|${repeatX}|${repeatY}|${isSrgb ? 1 : 0}`;
  const cached = cutsceneGroundTexCache.get(key);
  if (cached) return cached;
  if (!sharedCutsceneTexLoader) {
    sharedCutsceneTexLoader = new THREE.TextureLoader();
  }
  const tex = sharedCutsceneTexLoader.load(resolveAssetUrl(relativePath));
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.userData.shared = true;
  tex.needsUpdate = true;
  cutsceneGroundTexCache.set(key, tex);
  return tex;
}

function buildGrassTuftsInstanced(
  tufts: { x: number; y: number; z: number; s: number; ry: number }[],
  colorHex: number
): THREE.InstancedMesh {
  // Lightweight 3-crossed-blade curved grass tuft (18 tris per tuft, matte DoubleSide)
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const bladeCount = 3;
  for (let b = 0; b < bladeCount; b++) {
    const yaw = (b / bladeCount) * Math.PI + (b === 1 ? 0.14 : -0.08);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const halfW = 0.085;
    const midY = 0.24;
    const tipY = 0.44 + (b % 2) * 0.08;
    const lean = 0.08 * (b % 2 === 0 ? 1 : -1);
    const base = positions.length / 3;
    // Bottom pair, mid pair, tip
    positions.push(
      -halfW * cosY, 0, -halfW * sinY,
      halfW * cosY, 0, halfW * sinY,
      -halfW * 0.55 * cosY + lean * 0.4 * -sinY, midY, -halfW * 0.55 * sinY + lean * 0.4 * cosY,
      halfW * 0.55 * cosY + lean * 0.4 * -sinY, midY, halfW * 0.55 * sinY + lean * 0.4 * cosY,
      lean * -sinY, tipY, lean * cosY
    );
    uvs.push(0, 0, 1, 0, 0.2, 0.55, 0.8, 0.55, 0.5, 1);
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.25,
    side: THREE.DoubleSide,
  });
  const inst = new THREE.InstancedMesh(geo, mat, Math.max(1, tufts.length));
  const dummy = new THREE.Object3D();
  for (let i = 0; i < tufts.length; i++) {
    const it = tufts[i]!;
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(0, it.ry, 0);
    dummy.scale.set(it.s, it.s, it.s);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.count = tufts.length;
  inst.instanceMatrix.needsUpdate = true;
  inst.castShadow = false;
  inst.receiveShadow = true;
  inst.frustumCulled = false;
  return inst;
}

export class CutsceneDirector {
  private readonly scene: THREE.Scene;
  private readonly world: WorldData;
  private readonly player: PlayerCharacterController;
  private readonly audio: AudioManager;
  private readonly setAtmosphereMood: (mood: AtmosphereMood, dt: number, flash?: number) => void;

  private readonly emberGroup = new THREE.Group();
  private readonly embers: { mesh: THREE.Mesh; baseX: number; baseY: number; baseZ: number; phase: number; speed: number }[] = [];

  private readonly rainGroup = new THREE.Group();
  private readonly raindrops: { mesh: THREE.Mesh; ox: number; oy: number; oz: number; speed: number }[] = [];

  // Isolated Nightmare Diorama (created on startIntro, fully disposed on cleanup!)
  private nightmareGroup: THREE.Group | null = null;
  private nightmareCoreReady = false;
  private nightmareDoorPivot: THREE.Group | null = null;
  private nightmareCabLeftPivot: THREE.Object3D | null = null;
  private nightmareCabRightPivot: THREE.Object3D | null = null;
  private nightmareCabLeftAngle = 0;
  private nightmareCabRightAngle = 0;
  private nightmareBloodMat: THREE.MeshBasicMaterial | null = null;
  private nightmareFlamePlanes: THREE.Mesh[] = [];
  private readonly nightmareCabPos = new THREE.Vector3(NIGHTMARE_CENTER.x + 0.15, 0.08, NIGHTMARE_CENTER.z + 2.32);
  private readonly nightmareHearthPos = new THREE.Vector3(NIGHTMARE_CENTER.x + 2.75, 0.72, NIGHTMARE_CENTER.z - 0.25);

  // Isolated River Rescue Diorama (created on startRiverFlashback, fully disposed on cleanup!)
  private riverGroup: THREE.Group | null = null;
  private riverWaterTime: { value: number } | null = null;
  private riverLanternLight: THREE.PointLight | null = null;
  private riverMoonLight: THREE.PointLight | null = null;

  // Temporary cutscene lights (strictly limited to intro, removed on cleanup!)
  private hearthLight: THREE.PointLight | null = null;
  private stormDoorLight: THREE.PointLight | null = null;
  private lanternLight: THREE.PointLight | null = null;

  // Soft sprite sparks & dust/smoke puffs inside nightmare cottage (no retro octahedron diamonds!)
  private cutsceneFxGroup: THREE.Group | null = null;
  private bladeSparks: { sprite: THREE.Sprite; vel: THREE.Vector3; baseScale: number }[] = [];
  private dustPuffs: { sprite: THREE.Sprite; vel: THREE.Vector3; baseScale: number }[] = [];
  private bladeBurstAge = 999;
  private sparkSpriteTex: THREE.CanvasTexture | null = null;
  private dustSpriteTex: THREE.CanvasTexture | null = null;

  private introActors: IntroGlbActors = {
    childKael: null,
    mother: null,
    father: null,
    intruderA: null,
    intruderB: null,
  };
  private riverActors: RiverGlbActors = {
    youngKael: null,
    bram: null,
    lin: null,
  };

  private introSessionToken = 0;
  private riverSessionToken = 0;
  private finaleSessionToken = 0;

  private introActorsReady = false;
  private introLoadingStarted = false;
  private introElapsed = 0;
  private introBeat: CutsceneBeatState = createBeatState(INTRO_BEATS[0]!, 0);

  private riverActorsReady = false;
  private riverLoadingStarted = false;
  private riverElapsed = 0;
  private riverBeat: CutsceneBeatState = createBeatState(RIVER_BEATS[0]!, 0);

  private finaleElapsed = 0;
  private finaleBeat: CutsceneBeatState = createBeatState(FINALE_BEATS[0]!, 0);

  private lightningFlash = 0;
  private shakeIntensity = 0;
  private readonly triggeredCues = new Set<string>();
  private readonly riverTriggeredCues = new Set<string>();

  private lastCamera: THREE.PerspectiveCamera | null = null;
  private lastShotId = '';
  private readonly camDesiredPos = new THREE.Vector3();
  private readonly camDesiredLook = new THREE.Vector3();
  private readonly camCurrentPos = new THREE.Vector3();
  private readonly camCurrentLook = new THREE.Vector3();
  private camCurrentRoll = 0;
  private camCurrentFov = DEFAULT_CAMERA_FOV;
  private readonly camLookAt = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    world: WorldData,
    player: PlayerCharacterController,
    audio: AudioManager,
    setAtmosphereMood: (mood: AtmosphereMood, dt: number, flash?: number) => void
  ) {
    this.scene = scene;
    this.world = world;
    this.player = player;
    this.audio = audio;
    this.setAtmosphereMood = setAtmosphereMood;

    // 1. Aufsteigende glühende Funken für Titelbildschirm & Finale
    const emberGeo = new THREE.OctahedronGeometry(0.16, 0);
    const amberMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const violetMat = new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 60; i++) {
      const m = new THREE.Mesh(emberGeo, i % 3 === 0 ? violetMat : amberMat);
      m.frustumCulled = true;
      const bx = ((i * 53) % 160) - 80;
      const by = (i * 1.9) % 34;
      const bz = ((i * 71) % 180) - 90;
      m.position.set(bx, by, bz);
      this.emberGroup.add(m);
      this.embers.push({
        mesh: m,
        baseX: bx,
        baseY: by,
        baseZ: bz,
        phase: i * 0.65,
        speed: 1.5 + (i % 5) * 0.45,
      });
    }
    this.emberGroup.position.set(0, 14, 1020);
    this.emberGroup.visible = true;
    this.scene.add(this.emberGroup);

    // 2. Leichtgewichtiger Unwetter-Regen rund um das isolierte Albtraum-Tal
    const rainGeo = new THREE.BoxGeometry(0.025, 0.95, 0.025);
    const rainMat = new THREE.MeshBasicMaterial({
      color: 0xaad0f2,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    for (let i = 0; i < 100; i++) {
      const rMesh = new THREE.Mesh(rainGeo, rainMat);
      rMesh.rotation.z = 0.14;
      rMesh.frustumCulled = true;
      let ox = ((i * 37) % 26) - 13;
      const oy = (i * 0.43) % 11;
      let oz = ((i * 43) % 26) - 13;
      // Keep every rain streak strictly outside the cottage roof footprint (no rain indoors!)
      if (Math.abs(ox) < 4.5 && Math.abs(oz) < 4.1) {
        if (Math.abs(ox) >= Math.abs(oz)) {
          ox = ox >= 0 ? ox + 4.8 : ox - 4.8;
        } else {
          oz = oz >= 0 ? oz + 4.4 : oz - 4.4;
        }
      }
      rMesh.position.set(ox, oy, oz);
      this.rainGroup.add(rMesh);
      this.raindrops.push({ mesh: rMesh, ox, oy, oz, speed: 16 + (i % 4) * 2.6 });
    }
    this.rainGroup.position.copy(NIGHTMARE_CENTER);
    this.rainGroup.visible = false;
    this.scene.add(this.rainGroup);
  }

  // ---------------------------------------------------------------------------
  // ISOLATED NIGHTMARE DIORAMA (-400, 0, 1800)
  // ---------------------------------------------------------------------------

  private buildNightmareDiorama(): void {
    this.disposeNightmareDiorama();
    const nx = NIGHTMARE_CENTER.x;
    const nz = NIGHTMARE_CENTER.z;
    const root = new THREE.Group();
    this.nightmareGroup = root;
    this.nightmareCoreReady = false;
    this.nightmareFlamePlanes = [];

    const darkTimberMat = createAnimeToonMaterial({ color: 0x3a2a1e, roughness: 0.94, rimStrength: 0.05, side: THREE.DoubleSide });
    const ironMat = createAnimeToonMaterial({ color: 0x25252b, roughness: 0.72, rimStrength: 0.08 });
    const rugMat = createAnimeToonMaterial({ color: 0x572423, roughness: 0.96, rimStrength: 0.04 });

    // 1. Sharp seamless valley ground (forest_dirt PBR blended into meadow_grass outside r > 6.5m)
    const dirtBase = loadCutsceneGroundTex('assets/textures/ground/forest_dirt_base.jpg', 26, 26, true);
    const dirtNormal = loadCutsceneGroundTex('assets/textures/ground/forest_dirt_normal.png', 26, 26, false);
    const dirtRough = loadCutsceneGroundTex('assets/textures/ground/forest_dirt_rough.jpg', 26, 26, false);
    const meadowBase = loadCutsceneGroundTex('assets/textures/ground/meadow_grass_base.jpg', 1, 1, true);
    const groundMat = new THREE.MeshStandardMaterial({
      map: dirtBase,
      normalMap: dirtNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: dirtRough,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.25,
      side: THREE.DoubleSide,
    });
    groundMat.customProgramCacheKey = () => 'nightmare-ground-blend-v1';
    groundMat.onBeforeCompile = (shader) => {
      shader.uniforms.uMeadowMap = { value: meadowBase };
      shader.uniforms.uCenterXZ = { value: new THREE.Vector2(nx, nz) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vNmWorldPos;')
        .replace(
          '#include <project_vertex>',
          'vNmWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n#include <project_vertex>'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D uMeadowMap;\nuniform vec2 uCenterXZ;\nvarying vec3 vNmWorldPos;'
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float dNm = length( vNmWorldPos.xz - uCenterXZ );
          float grassMix = smoothstep( 5.8, 12.5, dNm );
          vec3 mCol = texture2D( uMeadowMap, vNmWorldPos.xz * 0.24 ).rgb * vec3( 0.86, 0.90, 0.82 );
          diffuseColor.rgb = mix( diffuseColor.rgb * vec3( 0.90, 0.88, 0.84 ), mCol, grassMix );`
        );
    };
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(110, 110), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(nx, 0, nz);
    ground.receiveShadow = true;
    root.add(ground);

    // Lightweight instanced valley grass tufts around cottage perimeter, rocks & treeline
    const nmTufts: { x: number; y: number; z: number; s: number; ry: number }[] = [];
    for (let i = 0; i < 185; i++) {
      const ang = (i * 2.39996) % (Math.PI * 2);
      const dist = 5.4 + ((i * 13) % 16) * 0.85 + Math.sin(i * 1.9) * 0.6;
      const gx = nx + Math.cos(ang) * dist;
      const gz = nz + Math.sin(ang) * dist;
      if (Math.abs(gx - nx) < 4.3 && Math.abs(gz - nz) < 3.8) continue;
      if (Math.abs(gx - nx) < 2.2 && gz >= nz - 10.5 && gz <= nz - 3.2) continue;
      nmTufts.push({ x: gx, y: 0.0, z: gz, s: 0.72 + (i % 5) * 0.16, ry: i * 1.71 });
    }
    root.add(buildGrassTuftsInstanced(nmTufts, 0x45583a));

    // 2. Real medieval house GLB (medieval_house_a.glb: native W=5.5, D=4.8, floorY=0.36, doorLocalX=-0.18, doorW=1.34, doorH=2.26)
    // Scaled (1.35, 1.25, 1.35) -> W=7.42, D=6.48, floorY=0.08m exact at y=-0.37, rotated PI so doorway faces North (-Z)
    const houseP = loadCutsceneGlbParts('assets/models/medieval_house_a.glb', {
      tintHex: 0xc9bfb0,
      tintStrength: 0.28,
      doubleSideAll: true,
    }).then((parts) => {
      if (this.nightmareGroup !== root || parts.length === 0) return;
      const houseGroup = new THREE.Group();
      for (const p of parts) {
        const m = new THREE.Mesh(p.geo, p.mat);
        m.castShadow = false;
        m.receiveShadow = true;
        houseGroup.add(m);
      }
      houseGroup.scale.set(1.35, 1.25, 1.35);
      houseGroup.position.set(nx, -0.37, nz);
      houseGroup.rotation.y = Math.PI;
      root.add(houseGroup);
    });

    // Subtle wooden interior floor backing so seams stay dark
    const floorBacking = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.08, 6.2), darkTimberMat);
    floorBacking.position.set(nx, 0.04, nz);
    root.add(floorBacking);

    // Hinged cottage door mounted at the real doorway jamb of medieval_house_a.glb
    const doorPivot = new THREE.Group();
    doorPivot.position.set(nx - 0.66, 0.08, nz - 3.12);
    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(1.81, 2.76, 0.09), darkTimberMat);
    doorLeaf.position.set(0.905, 1.38, -0.045);
    doorPivot.add(doorLeaf);
    for (const barY of [0.6, 2.1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.1, 0.12), ironMat);
      strap.position.set(0.905, barY, -0.045);
      doorPivot.add(strap);
    }
    root.add(doorPivot);
    this.nightmareDoorPivot = doorPivot;

    // 3. Real exterior nature GLBs (pine_tree, oak_tree, forest_bush, mossy_rock — ZERO cone/dodecahedron dummies!)
    const dummy = new THREE.Object3D();
    const pineMatrices: THREE.Matrix4[] = [];
    for (let i = 0; i < 32; i++) {
      const ang = (i / 32) * Math.PI * 2 + Math.sin(i * 3.1) * 0.08;
      const dist = 12.5 + ((i * 7) % 17);
      const tx = nx + Math.cos(ang) * dist;
      const tz = nz + Math.sin(ang) * dist;
      if (Math.hypot(tx - nx, tz - nz) < 10.6) continue;
      if (Math.abs(tx - nx) < 5.0 && tz >= nz - 19 && tz <= nz - 3.5) continue;
      const sc = 1.05 + (i % 4) * 0.22;
      dummy.position.set(tx, -0.14 * sc, tz);
      dummy.rotation.set(Math.sin(i * 2.1) * 0.04, i * 1.37, Math.cos(i * 1.7) * 0.04);
      dummy.scale.set(sc * 1.15, sc * 1.25, sc * 1.15);
      dummy.updateMatrix();
      pineMatrices.push(dummy.matrix.clone());
    }
    void loadCutsceneGlbParts('assets/models/pine_tree.glb', { tintHex: 0x3b4844, tintStrength: 0.28 }).then((parts) => {
      if (this.nightmareGroup === root) addInstancedGlbToGroup(root, parts, pineMatrices);
    });

    const oakMatrices: THREE.Matrix4[] = [];
    for (const [ox, oz, sc] of [
      [nx - 10.8, nz - 7.5, 1.05],
      [nx + 10.4, nz - 8.2, 1.12],
      [nx - 12.2, nz + 6.4, 1.18],
      [nx + 11.6, nz + 7.2, 1.08],
      [nx - 6.8, nz + 12.5, 1.15],
      [nx + 7.2, nz + 13.1, 1.1],
    ] as [number, number, number][]) {
      dummy.position.set(ox, -0.14 * sc, oz);
      dummy.rotation.set(0, ox * 0.4, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      oakMatrices.push(dummy.matrix.clone());
    }
    void loadCutsceneGlbParts('assets/models/oak_tree.glb', { tintHex: 0x454f3f, tintStrength: 0.25 }).then((parts) => {
      if (this.nightmareGroup === root) addInstancedGlbToGroup(root, parts, oakMatrices);
    });

    const bushMatrices: THREE.Matrix4[] = [];
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2 + 0.2;
      const dist = 7.2 + (i % 4) * 2.2;
      const bx = nx + Math.cos(ang) * dist;
      const bz = nz + Math.sin(ang) * dist;
      if (Math.abs(bx - nx) < 3.6 && bz >= nz - 14 && bz <= nz - 3.2) continue;
      const sc = 0.85 + (i % 3) * 0.2;
      dummy.position.set(bx, -0.12, bz);
      dummy.rotation.set(0, i * 2.13, 0);
      dummy.scale.set(sc, sc * 0.88, sc);
      dummy.updateMatrix();
      bushMatrices.push(dummy.matrix.clone());
    }
    void loadCutsceneGlbParts('assets/models/forest_bush.glb', { tintHex: 0x3f4739, tintStrength: 0.26 }).then((parts) => {
      if (this.nightmareGroup === root) addInstancedGlbToGroup(root, parts, bushMatrices);
    });

    const rockMatrices: THREE.Matrix4[] = [];
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + 0.45;
      const dist = 8.4 + (i % 3) * 3.1;
      const rx = nx + Math.cos(ang) * dist;
      const rz = nz + Math.sin(ang) * dist;
      if (Math.abs(rx - nx) < 3.2 && rz >= nz - 14 && rz <= nz - 3.2) continue;
      const sc = 0.85 + (i % 4) * 0.35;
      dummy.position.set(rx, -0.2 * sc, rz);
      dummy.rotation.set(Math.sin(i) * 0.1, i * 1.4, Math.cos(i) * 0.1);
      dummy.scale.set(sc * 1.1, sc, sc);
      dummy.updateMatrix();
      rockMatrices.push(dummy.matrix.clone());
    }
    void loadCutsceneGlbParts('assets/models/mossy_rock.glb', { tintHex: 0x52575e, tintStrength: 0.25 }).then((parts) => {
      if (this.nightmareGroup === root) addInstancedGlbToGroup(root, parts, rockMatrices);
    });

    // 4. Real interior GLB props (medieval_table, iron_lantern, wooden_barrel, wooden_chest)
    const tableP = loadCutsceneGlbParts('assets/models/medieval_table.glb').then((parts) => {
      if (this.nightmareGroup !== root || parts.length === 0) return;
      const g = new THREE.Group();
      for (const p of parts) g.add(new THREE.Mesh(p.geo, p.mat));
      g.position.set(nx - 2.35, 0.08, nz - 0.35);
      g.scale.set(1.4, 2.5, 2.0);
      root.add(g);
    });
    void loadCutsceneGlbParts('assets/models/iron_lantern.glb').then((parts) => {
      if (this.nightmareGroup !== root || parts.length === 0) return;
      const g = new THREE.Group();
      for (const p of parts) g.add(new THREE.Mesh(p.geo, p.mat));
      g.position.set(nx - 2.25, 0.88, nz - 0.35);
      g.scale.setScalar(0.34);
      root.add(g);
    });
    void loadCutsceneGlbParts('assets/models/wooden_barrel.glb').then((parts) => {
      if (this.nightmareGroup !== root || parts.length === 0) return;
      const g = new THREE.Group();
      for (const p of parts) g.add(new THREE.Mesh(p.geo, p.mat));
      g.position.set(nx - 2.45, 0.08, nz + 1.45);
      g.scale.setScalar(0.95);
      root.add(g);
    });
    void loadCutsceneGlbParts('assets/models/wooden_chest.glb').then((parts) => {
      if (this.nightmareGroup !== root || parts.length === 0) return;
      const g = new THREE.Group();
      for (const p of parts) g.add(new THREE.Mesh(p.geo, p.mat));
      g.position.set(nx + 2.35, 0.08, nz + 1.95);
      g.rotation.y = -Math.PI * 0.5;
      g.scale.setScalar(0.92);
      root.add(g);
    });

    // Real wooden_cabinet.glb (hollow interior + hinged child nodes door_left & door_right)
    // Local front doors face +Z -> rotated Math.PI so they face North (-Z) into the room.
    // door_left (hinge -X): -openRad opens outward; door_right (hinge +X): +openRad opens outward.
    const cabPos = this.nightmareCabPos;
    const cabP = loadCutsceneGlbScene('assets/models/wooden_cabinet.glb', { doubleSideAll: true }).then((cabRoot) => {
      if (this.nightmareGroup !== root || !cabRoot) return;
      cabRoot.position.copy(cabPos);
      cabRoot.rotation.y = Math.PI;
      cabRoot.scale.setScalar(1.16);
      this.nightmareCabLeftPivot = cabRoot.getObjectByName('door_left') ?? null;
      this.nightmareCabRightPivot = cabRoot.getObjectByName('door_right') ?? null;
      if (this.nightmareCabLeftPivot) this.nightmareCabLeftPivot.rotation.y = this.nightmareCabLeftAngle;
      if (this.nightmareCabRightPivot) this.nightmareCabRightPivot.rotation.y = this.nightmareCabRightAngle;
      root.add(cabRoot);
    });

    // Real stone_hearth.glb (firebox opens +Z -> rotated -Math.PI/2 so it faces West (-X) into the room)
    const hearthP = loadCutsceneGlbParts('assets/models/stone_hearth.glb').then((parts) => {
      if (this.nightmareGroup !== root || parts.length === 0) return;
      const g = new THREE.Group();
      for (const p of parts) {
        const m = new THREE.Mesh(p.geo, p.mat);
        m.castShadow = false;
        m.receiveShadow = true;
        g.add(m);
      }
      g.position.set(nx + 2.95, 0.08, nz - 0.25);
      g.rotation.y = -Math.PI * 0.5;
      g.scale.setScalar(1.06);
      root.add(g);
    });

    // Animated flame planes positioned cleanly INSIDE the soot-blackened firebox above cold ash stones
    const flameTex = createCampfireFlameTexture();
    const flameGeo = new THREE.PlaneGeometry(0.7, 0.86);
    flameGeo.translate(0, 0.42, 0);
    const flamesGroup = new THREE.Group();
    flamesGroup.position.set(nx + 2.86, 0.27, nz - 0.25);
    for (let k = 0; k < 3; k++) {
      const fMat = new THREE.MeshBasicMaterial({
        map: flameTex,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const plane = new THREE.Mesh(flameGeo, fMat);
      plane.rotation.y = (k / 3) * Math.PI;
      plane.renderOrder = 5;
      flamesGroup.add(plane);
      this.nightmareFlamePlanes.push(plane);
    }
    root.add(flamesGroup);

    // Flat floor rug + real wooden_bed.glb (headboard local -Z against North wall)
    const rug = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.025, 2.2), rugMat);
    rug.position.set(nx, 0.095, nz - 0.25);
    root.add(rug);
    const bedP = loadCutsceneGlbParts('assets/models/wooden_bed.glb').then((parts) => {
      if (this.nightmareGroup !== root || parts.length === 0) return;
      const g = new THREE.Group();
      for (const p of parts) {
        const m = new THREE.Mesh(p.geo, p.mat);
        m.castShadow = false;
        m.receiveShadow = true;
        g.add(m);
      }
      g.position.set(nx + 2.45, 0.08, nz - 1.9);
      g.rotation.y = 0;
      root.add(g);
    });

    // Keep blackout curtain raised until cottage & core interior GLBs finish loading (no floating door!)
    const coreFallback = window.setTimeout(() => {
      if (this.nightmareGroup === root) this.nightmareCoreReady = true;
    }, 5000);
    void Promise.all([houseP, cabP, hearthP, bedP, tableP]).then(() => {
      window.clearTimeout(coreFallback);
      if (this.nightmareGroup === root) this.nightmareCoreReady = true;
    });

    // Subtle dark burgundy floor pools beneath parents (faded in only after collapse — no bright red!)
    const bloodMat = new THREE.MeshBasicMaterial({
      color: 0x3a0b10,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const poolA = new THREE.Mesh(new THREE.CircleGeometry(0.66, 18), bloodMat);
    poolA.rotation.x = -Math.PI / 2;
    poolA.position.set(nx + 0.62, 0.105, nz - 0.85);
    poolA.scale.set(1.15, 0.86, 1);
    const poolB = new THREE.Mesh(new THREE.CircleGeometry(0.6, 18), bloodMat);
    poolB.rotation.x = -Math.PI / 2;
    poolB.position.set(nx - 0.62, 0.105, nz - 0.72);
    poolB.scale.set(0.95, 1.18, 1);
    root.add(poolA, poolB);
    this.nightmareBloodMat = bloodMat;

    this.scene.add(root);
  }

  private setNightmareDoorAngle(rad: number): void {
    if (this.nightmareDoorPivot) this.nightmareDoorPivot.rotation.y = rad;
  }

  private setNightmareCabinetOpen(leftRad: number, rightRad: number): void {
    this.nightmareCabLeftAngle = leftRad;
    this.nightmareCabRightAngle = rightRad;
    if (this.nightmareCabLeftPivot) this.nightmareCabLeftPivot.rotation.y = leftRad;
    if (this.nightmareCabRightPivot) this.nightmareCabRightPivot.rotation.y = rightRad;
  }

  private disposeNightmareDiorama(): void {
    if (!this.nightmareGroup) return;
    this.scene.remove(this.nightmareGroup);
    disposeObjectTree(this.nightmareGroup);
    this.nightmareGroup = null;
    this.nightmareCoreReady = false;
    this.nightmareDoorPivot = null;
    this.nightmareCabLeftPivot = null;
    this.nightmareCabRightPivot = null;
    this.nightmareCabLeftAngle = 0;
    this.nightmareCabRightAngle = 0;
    this.nightmareBloodMat = null;
    this.nightmareFlamePlanes = [];
  }

  // ---------------------------------------------------------------------------
  // ISOLATED RIVER RESCUE DIORAMA (-400, 0, 1600) — REAL WATER SHADER & GLBs!
  // ---------------------------------------------------------------------------

  private buildRiverDiorama(): void {
    this.disposeRiverDiorama();
    const rx = RIVER_CENTER.x;
    const rz = RIVER_CENTER.z;
    const root = new THREE.Group();
    this.riverGroup = root;

    const pebbleBase = loadCutsceneGroundTex('assets/textures/ground/river_pebbles_base.jpg', 18, 23, true);
    const pebbleNormal = loadCutsceneGroundTex('assets/textures/ground/river_pebbles_normal.png', 18, 23, false);
    const pebbleRough = loadCutsceneGroundTex('assets/textures/ground/river_pebbles_rough.jpg', 18, 23, false);
    const bankDirtBase = loadCutsceneGroundTex('assets/textures/ground/forest_dirt_base.jpg', 1, 1, true);
    const bankGrassBase = loadCutsceneGroundTex('assets/textures/ground/meadow_grass_base.jpg', 1, 1, true);
    const bankMat = new THREE.MeshStandardMaterial({
      map: pebbleBase,
      normalMap: pebbleNormal,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: pebbleRough,
      roughness: 0.85,
      metalness: 0.0,
      envMapIntensity: 0.3,
      side: THREE.DoubleSide,
    });
    bankMat.customProgramCacheKey = () => 'river-bank-blend-v1';
    bankMat.onBeforeCompile = (shader) => {
      shader.uniforms.uDirtMap = { value: bankDirtBase };
      shader.uniforms.uGrassMap = { value: bankGrassBase };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRvWorldPos;')
        .replace(
          '#include <project_vertex>',
          'vRvWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n#include <project_vertex>'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D uDirtMap;\nuniform sampler2D uGrassMap;\nvarying vec3 vRvWorldPos;'
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec2 rvXZ = vRvWorldPos.xz;
          float h = vRvWorldPos.y;
          vec3 dCol = texture2D( uDirtMap, rvXZ * 0.25 ).rgb * vec3( 0.88, 0.86, 0.82 );
          vec3 gCol = texture2D( uGrassMap, rvXZ * 0.24 ).rgb * vec3( 0.82, 0.88, 0.80 );
          diffuseColor.rgb = mix( diffuseColor.rgb * vec3( 0.88, 0.90, 0.92 ), dCol, smoothstep( 0.16, 0.52, h ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, gCol, smoothstep( 0.42, 0.92, h ) * 0.85 );`
        );
    };

    // 1. Sculpted terrain spanning BOTH riverbanks (rotated ONLY -Math.PI/2 around X -> rock-solid visible ground!)
    const terrainGeo = new THREE.PlaneGeometry(70, 90, 32, 32);
    terrainGeo.rotateX(-Math.PI / 2);
    const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const lx = posAttr.getX(i);
      const lz = posAttr.getZ(i);
      posAttr.setY(i, getRiverBankHeight(rx + lx, rz + lz));
    }
    terrainGeo.computeVertexNormals();
    const terrainMesh = new THREE.Mesh(terrainGeo, bankMat);
    terrainMesh.position.set(rx, 0, rz);
    terrainMesh.receiveShadow = true;
    root.add(terrainMesh);

    // Lightweight instanced riverbank grass tufts along both upper shores (rescue clearing kept open!)
    const rvTufts: { x: number; y: number; z: number; s: number; ry: number }[] = [];
    for (let i = 0; i < 165; i++) {
      const isNear = i < 110;
      const gx = isNear
        ? rx + 2.1 + ((i * 7) % 11) * 0.65 + Math.sin(i * 1.9) * 0.35
        : rx - 13.8 - ((i * 5) % 6) * 0.7;
      const gz = isNear ? rz - 18 + (i / 110) * 34 : rz - 18 + ((i - 110) / 55) * 34;
      if (isNear && Math.hypot(gx - (rx + 2.65), gz - rz) < 2.2) continue;
      rvTufts.push({ x: gx, y: getRiverBankHeight(gx, gz) - 0.02, z: gz, s: 0.7 + (i % 4) * 0.16, ry: i * 1.63 });
    }
    root.add(buildGrassTuftsInstanced(rvTufts, 0x3b4e38));

    // 2. Deep translucent flowing river (dual counter-flowing waves + Fresnel sky reflection + X-edge feathering, ZERO Z-fighting!)
    const waterBundle = createRiverWaterMaterial(rx - 4.8, rx + 2.0, rx - 12.8);
    this.riverWaterTime = waterBundle.timeUniform;

    const riverPlane = new THREE.Mesh(new THREE.PlaneGeometry(18, 90, 28, 36), waterBundle.material);
    riverPlane.rotation.x = -Math.PI / 2;
    riverPlane.position.set(rx - 4.8, -0.05, rz);
    riverPlane.renderOrder = 3;
    root.add(riverPlane);

    // 3. Real GLB boulders, pines & shore bushes — strict stone-free drift & camera corridor!
    const dummy = new THREE.Object3D();
    const rockMatrices: THREE.Matrix4[] = [];
    for (let i = 0; i < 22; i++) {
      const isStream = i < 6;
      const px = isStream
        ? rx - 7.8 + (i % 2) * 1.85 + Math.sin(i * 1.8) * 0.35
        : rx + 3.4 + (i % 4) * 1.15 + Math.sin(i * 2.1) * 0.35;
      const pz = isStream ? rz - 14 + i * 4.8 : rz - 18 + (i - 6) * 2.2;
      // Keep Kael's drift path & water-side camera corridor completely rock-free!
      if (px > rx - 4.4 && px < rx + 1.8 && pz > rz - 11.5 && pz < rz + 4.5) continue;
      if (Math.hypot(px - (rx + 2.65), pz - rz) < 2.1) continue;
      const s = isStream ? 1.05 + (i % 3) * 0.3 : 0.72 + (i % 4) * 0.25;
      const baseY = isStream ? -0.18 : getRiverBankHeight(px, pz) - 0.16 * s;
      dummy.position.set(px, baseY, pz);
      dummy.rotation.set(Math.sin(i * 2.1) * 0.12, i * 1.1, Math.cos(i * 1.7) * 0.1);
      dummy.scale.set(s * 1.15, s, s);
      dummy.updateMatrix();
      rockMatrices.push(dummy.matrix.clone());
    }
    void loadCutsceneGlbParts('assets/models/mossy_rock.glb', { tintHex: 0x3b464f, tintStrength: 0.25 }).then((parts) => {
      if (this.riverGroup === root) addInstancedGlbToGroup(root, parts, rockMatrices);
    });

    const bushMatrices: THREE.Matrix4[] = [];
    for (let i = 0; i < 18; i++) {
      const px = rx + 4.8 + (i % 4) * 1.4 + Math.sin(i * 1.7) * 0.4;
      const pz = rz - 16 + i * 1.9;
      if (Math.hypot(px - (rx + 3.8), pz - rz) < 2.2) continue;
      const sc = 0.85 + (i % 3) * 0.22;
      dummy.position.set(px, getRiverBankHeight(px, pz) - 0.14, pz);
      dummy.rotation.set(0, i * 2.1, 0);
      dummy.scale.set(sc, sc * 0.86, sc);
      dummy.updateMatrix();
      bushMatrices.push(dummy.matrix.clone());
    }
    void loadCutsceneGlbParts('assets/models/forest_bush.glb', { tintHex: 0x2c3b36, tintStrength: 0.28 }).then((parts) => {
      if (this.riverGroup === root) addInstancedGlbToGroup(root, parts, bushMatrices);
    });

    const pineMatrices: THREE.Matrix4[] = [];
    for (let i = 0; i < 32; i++) {
      const isFar = i >= 22;
      const tx = isFar ? rx - 14.5 - ((i * 3) % 7) : rx + 7.4 + ((i * 5) % 14);
      const tz = isFar ? rz - 18 + (i - 22) * 3.4 : rz - 20 + i * 1.95;
      if (!isFar && Math.hypot(tx - (rx + 6.5), tz - rz) < 3.4) continue;
      const sc = isFar ? 1.25 + (i % 3) * 0.22 : 1.0 + (i % 4) * 0.2;
      dummy.position.set(tx, getRiverBankHeight(tx, tz) - 0.18, tz);
      dummy.rotation.set(Math.sin(i * 2.0) * 0.035, i * 1.15, Math.cos(i * 1.6) * 0.035);
      dummy.scale.set(sc * 1.12, sc * 1.22, sc * 1.12);
      dummy.updateMatrix();
      pineMatrices.push(dummy.matrix.clone());
    }
    void loadCutsceneGlbParts('assets/models/pine_tree.glb', { tintHex: 0x28383a, tintStrength: 0.3 }).then((parts) => {
      if (this.riverGroup === root) addInstancedGlbToGroup(root, parts, pineMatrices);
    });

    // Real river_reed_cluster.glb along BOTH banks, sunk ~4.5 cm so octagonal earth mound vanishes into terrain!
    const reedMatrices: THREE.Matrix4[] = [];
    for (let i = 0; i < 26; i++) {
      const isNear = i < 15;
      const px = isNear
        ? rx + 0.55 + (i % 3) * 0.85 + Math.sin(i * 2.3) * 0.25
        : rx - 12.8 + (i % 3) * 0.95 + Math.cos(i * 1.9) * 0.25;
      const pz = isNear
        ? rz - 17.0 + i * 2.15 + Math.sin(i * 1.7) * 0.45
        : rz - 16.5 + (i - 15) * 2.85 + Math.cos(i * 2.1) * 0.45;
      if (isNear && Math.hypot(px - (rx + 2.0), pz - rz) < 2.2) continue;
      const sc = 0.78 + (i % 4) * 0.16;
      dummy.position.set(px, getRiverBankHeight(px, pz) - 0.045, pz);
      dummy.rotation.set(Math.sin(i * 1.3) * 0.04, i * 1.73, Math.cos(i * 1.9) * 0.04);
      dummy.scale.set(sc, sc * (0.9 + (i % 3) * 0.12), sc);
      dummy.updateMatrix();
      reedMatrices.push(dummy.matrix.clone());
    }
    void loadCutsceneGlbParts('assets/models/river_reed_cluster.glb', {
      doubleSideAll: true,
      tintHex: 0x263832,
      tintStrength: 0.2,
    }).then((parts) => {
      if (this.riverGroup === root) addInstancedGlbToGroup(root, parts, reedMatrices);
    });

    this.riverMoonLight = new THREE.PointLight(0x8ec5fc, 1.9, 26, 1.3);
    this.riverMoonLight.position.set(rx - 3.5, 5.2, rz - 2.0);
    this.scene.add(this.riverMoonLight);

    this.riverLanternLight = new THREE.PointLight(0xffb454, 3.4, 12.5, 1.35);
    this.riverLanternLight.position.set(rx + 6.2, 1.6, rz + 2.4);
    this.scene.add(this.riverLanternLight);

    this.scene.add(root);
  }

  private disposeRiverDiorama(): void {
    if (this.riverMoonLight) {
      this.scene.remove(this.riverMoonLight);
      this.riverMoonLight = null;
    }
    if (this.riverLanternLight) {
      this.scene.remove(this.riverLanternLight);
      this.riverLanternLight = null;
    }
    if (this.riverGroup) {
      this.scene.remove(this.riverGroup);
      disposeObjectTree(this.riverGroup);
      this.riverGroup = null;
    }
    this.riverWaterTime = null;
  }

  // ---------------------------------------------------------------------------
  // TEMPORARY INTRO LIGHTS, BLADE FLASH & DOOR SPLINTER FX
  // ---------------------------------------------------------------------------

  private ensureIntroLightsAndFx(): void {
    const nx = NIGHTMARE_CENTER.x;
    const nz = NIGHTMARE_CENTER.z;

    if (!this.hearthLight) {
      this.hearthLight = new THREE.PointLight(0xff8b3d, 0, 11.5, 1.4);
      this.hearthLight.position.copy(this.nightmareHearthPos);
      this.scene.add(this.hearthLight);
    }
    if (!this.stormDoorLight) {
      this.stormDoorLight = new THREE.PointLight(0x9cc4ff, 0, 16.5, 1.3);
      this.stormDoorLight.position.set(nx, 2.35, nz - 4.8);
      this.scene.add(this.stormDoorLight);
    }
    if (!this.lanternLight) {
      this.lanternLight = new THREE.PointLight(0xffba78, 0, 7.5, 1.8);
      this.lanternLight.position.set(
        this.world.kaelHut.lanternPos.x,
        this.world.kaelHut.lanternPos.y + 0.12,
        this.world.kaelHut.lanternPos.z
      );
      this.scene.add(this.lanternLight);
    }

    if (!this.cutsceneFxGroup) {
      const fxGroup = new THREE.Group();
      const sCanvas = document.createElement('canvas');
      sCanvas.width = 64;
      sCanvas.height = 64;
      const sCtx = sCanvas.getContext('2d')!;
      const sg = sCtx.createRadialGradient(32, 32, 1, 32, 32, 30);
      sg.addColorStop(0.0, 'rgba(255, 250, 224, 1.0)');
      sg.addColorStop(0.32, 'rgba(255, 204, 108, 0.78)');
      sg.addColorStop(0.7, 'rgba(245, 118, 36, 0.18)');
      sg.addColorStop(1.0, 'rgba(200, 60, 12, 0.0)');
      sCtx.fillStyle = sg;
      sCtx.fillRect(0, 0, 64, 64);
      this.sparkSpriteTex = new THREE.CanvasTexture(sCanvas);
      this.sparkSpriteTex.colorSpace = THREE.SRGBColorSpace;

      const dCanvas = document.createElement('canvas');
      dCanvas.width = 64;
      dCanvas.height = 64;
      const dCtx = dCanvas.getContext('2d')!;
      const dg = dCtx.createRadialGradient(32, 32, 3, 32, 32, 30);
      dg.addColorStop(0.0, 'rgba(130, 118, 104, 0.55)');
      dg.addColorStop(0.55, 'rgba(92, 82, 72, 0.24)');
      dg.addColorStop(1.0, 'rgba(60, 52, 46, 0.0)');
      dCtx.fillStyle = dg;
      dCtx.fillRect(0, 0, 64, 64);
      this.dustSpriteTex = new THREE.CanvasTexture(dCanvas);
      this.dustSpriteTex.colorSpace = THREE.SRGBColorSpace;

      this.bladeSparks = [];
      for (let i = 0; i < 16; i++) {
        const spMat = new THREE.SpriteMaterial({
          map: this.sparkSpriteTex,
          color: 0xffd78c,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const sprite = new THREE.Sprite(spMat);
        sprite.visible = false;
        fxGroup.add(sprite);
        this.bladeSparks.push({ sprite, vel: new THREE.Vector3(), baseScale: 0.18 + (i % 3) * 0.06 });
      }

      this.dustPuffs = [];
      for (let i = 0; i < 8; i++) {
        const duMat = new THREE.SpriteMaterial({
          map: this.dustSpriteTex,
          color: 0xa69888,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
        });
        const sprite = new THREE.Sprite(duMat);
        sprite.visible = false;
        fxGroup.add(sprite);
        this.dustPuffs.push({ sprite, vel: new THREE.Vector3(), baseScale: 0.42 + (i % 3) * 0.14 });
      }

      this.cutsceneFxGroup = fxGroup;
      this.bladeBurstAge = 999;
      this.scene.add(fxGroup);
    }
  }

  private removeIntroLightsAndFx(): void {
    if (this.hearthLight) {
      this.scene.remove(this.hearthLight);
      this.hearthLight = null;
    }
    if (this.stormDoorLight) {
      this.scene.remove(this.stormDoorLight);
      this.stormDoorLight = null;
    }
    if (this.lanternLight) {
      this.scene.remove(this.lanternLight);
      this.lanternLight = null;
    }
    if (this.cutsceneFxGroup) {
      this.scene.remove(this.cutsceneFxGroup);
      for (const sp of this.bladeSparks) sp.sprite.material.dispose();
      for (const du of this.dustPuffs) du.sprite.material.dispose();
      this.sparkSpriteTex?.dispose();
      this.dustSpriteTex?.dispose();
      this.sparkSpriteTex = null;
      this.dustSpriteTex = null;
      this.bladeSparks = [];
      this.dustPuffs = [];
      this.cutsceneFxGroup = null;
    }
  }

  private triggerBladeBurst(worldPos: THREE.Vector3, isWoodSplinters = false): void {
    if (!this.cutsceneFxGroup || this.bladeSparks.length === 0) return;
    this.bladeBurstAge = 0;
    const sparkColor = isWoodSplinters ? 0xc29263 : 0xffd78c;

    for (let i = 0; i < this.bladeSparks.length; i++) {
      const sp = this.bladeSparks[i]!;
      sp.sprite.position.copy(worldPos);
      sp.sprite.visible = true;
      sp.sprite.material.color.setHex(sparkColor);
      sp.sprite.material.opacity = isWoodSplinters ? 0.68 : 0.92;
      sp.sprite.scale.setScalar(sp.baseScale * (isWoodSplinters ? 1.25 : 1.0));
      const ang = (i / this.bladeSparks.length) * Math.PI * 2 + Math.random() * 0.45;
      const spd = 1.6 + Math.random() * 2.5;
      sp.vel.set(
        Math.cos(ang) * spd * (isWoodSplinters ? 0.65 : 1.0),
        0.9 + Math.random() * 2.1,
        isWoodSplinters ? 2.0 + Math.random() * 1.8 : Math.sin(ang) * spd
      );
    }
    for (let i = 0; i < this.dustPuffs.length; i++) {
      const du = this.dustPuffs[i]!;
      du.sprite.position.set(
        worldPos.x + (Math.random() - 0.5) * 0.35,
        worldPos.y + (Math.random() - 0.5) * 0.25,
        worldPos.z + (Math.random() - 0.5) * 0.35
      );
      du.sprite.visible = true;
      du.sprite.material.opacity = isWoodSplinters ? 0.48 : 0.28;
      du.sprite.scale.setScalar(du.baseScale * 0.6);
      du.vel.set((Math.random() - 0.5) * 0.8, 0.35 + Math.random() * 0.5, isWoodSplinters ? 0.8 + Math.random() * 0.6 : (Math.random() - 0.5) * 0.7);
    }
  }

  private updateBladeBurst(dt: number): void {
    if (this.bladeBurstAge > 0.65) return;
    this.bladeBurstAge += dt;
    const spP = THREE.MathUtils.clamp(this.bladeBurstAge / 0.36, 0, 1);
    const duP = THREE.MathUtils.clamp(this.bladeBurstAge / 0.6, 0, 1);

    for (const sp of this.bladeSparks) {
      sp.vel.y -= 7.8 * dt;
      sp.sprite.position.addScaledVector(sp.vel, dt);
      sp.sprite.material.opacity = Math.max(0, (1 - spP) * 0.92);
      sp.sprite.scale.setScalar(Math.max(0.02, sp.baseScale * (1 - spP * 0.65)));
      if (spP >= 1) sp.sprite.visible = false;
    }
    for (const du of this.dustPuffs) {
      du.vel.multiplyScalar(Math.max(0, 1 - dt * 2.4));
      du.sprite.position.addScaledVector(du.vel, dt);
      du.sprite.material.opacity = Math.max(0, (1 - duP) * 0.42);
      du.sprite.scale.setScalar(du.baseScale * (0.6 + duP * 1.45));
      if (duP >= 1) du.sprite.visible = false;
    }
  }

  private applySmoothCamera(
    shotId: string,
    dt: number,
    camera: THREE.PerspectiveCamera,
    followFactor = 7.5,
    desiredRoll = 0,
    desiredFov = DEFAULT_CAMERA_FOV
  ): void {
    this.lastCamera = camera;
    if (this.lastShotId !== shotId) {
      this.lastShotId = shotId;
      this.camCurrentPos.copy(this.camDesiredPos);
      this.camCurrentLook.copy(this.camDesiredLook);
      this.camCurrentRoll = desiredRoll;
      this.camCurrentFov = desiredFov;
    } else {
      const alpha = 1 - Math.exp(-followFactor * Math.min(dt, 0.08));
      this.camCurrentPos.lerp(this.camDesiredPos, alpha);
      this.camCurrentLook.lerp(this.camDesiredLook, alpha);
      this.camCurrentRoll = THREE.MathUtils.lerp(this.camCurrentRoll, desiredRoll, alpha);
      this.camCurrentFov = THREE.MathUtils.lerp(this.camCurrentFov, desiredFov, alpha);
    }

    camera.position.copy(this.camCurrentPos);
    if (this.shakeIntensity > 0.002) {
      const s = this.shakeIntensity;
      camera.position.x += (Math.random() - 0.5) * s * 0.45;
      camera.position.y += (Math.random() - 0.5) * s * 0.36;
    }
    this.camLookAt.copy(this.camCurrentLook);
    camera.lookAt(this.camLookAt);
    if (Math.abs(this.camCurrentRoll) > 0.0005) {
      camera.rotateZ(this.camCurrentRoll);
    }
    if (Math.abs(camera.fov - this.camCurrentFov) > 0.05) {
      camera.fov = this.camCurrentFov;
      camera.updateProjectionMatrix();
    }
  }

  private resetCameraFov(): void {
    this.camCurrentRoll = 0;
    this.camCurrentFov = DEFAULT_CAMERA_FOV;
    if (this.lastCamera && Math.abs(this.lastCamera.fov - DEFAULT_CAMERA_FOV) > 0.05) {
      this.lastCamera.fov = DEFAULT_CAMERA_FOV;
      this.lastCamera.updateProjectionMatrix();
    }
  }

  public setTitleEmbersVisible(visible: boolean): void {
    this.emberGroup.visible = visible;
  }

  public updateTitleScreen(dt: number, elapsed: number, camera: THREE.PerspectiveCamera): void {
    this.lastCamera = camera;
    this.setAtmosphereMood('title', dt);
    this.player.root.visible = false;
    this.emberGroup.visible = true;

    const camX = Math.sin(elapsed * 0.12) * 32;
    const camY = 26 + Math.sin(elapsed * 0.18) * 5;
    const camZ = 1090 - Math.sin(elapsed * 0.08) * 90;
    camera.position.set(camX, camY, camZ);
    this.camLookAt.set(Math.sin(elapsed * 0.09) * 22, 36, 180);
    camera.lookAt(this.camLookAt);

    this.emberGroup.position.set(camX, camY - 12, camZ - 38);
    for (const e of this.embers) {
      const cyc = (elapsed * e.speed * 0.12 + e.phase) % 1;
      e.mesh.position.set(
        e.baseX + Math.sin(elapsed * 1.4 + e.phase) * 2.4,
        e.baseY + cyc * 24,
        e.baseZ + Math.cos(elapsed * 1.1 + e.phase) * 2.0
      );
      e.mesh.rotation.y = elapsed * 2 + e.phase;
    }
  }

  private fireCue(id: string, fn: () => void, isRiver = false): void {
    const set = isRiver ? this.riverTriggeredCues : this.triggeredCues;
    if (set.has(id)) return;
    set.add(id);
    fn();
  }

  private getBeatState(mode: 'intro' | 'river' | 'finale'): CutsceneBeatState {
    if (mode === 'finale') return this.finaleBeat;
    if (mode === 'river') return this.riverBeat;
    return this.introBeat;
  }

  private getSessionToken(mode: 'intro' | 'river' | 'finale'): number {
    if (mode === 'finale') return this.finaleSessionToken;
    if (mode === 'river') return this.riverSessionToken;
    return this.introSessionToken;
  }

  private startBeatVoice(
    text: string,
    spec: CutsceneBeatSpec,
    beatIndex: number,
    mode: 'intro' | 'river' | 'finale'
  ): void {
    const state = this.getBeatState(mode);
    state.started = true;
    if (!spec.voiceId) {
      state.voiceState = 'fallback';
      state.targetDuration = spec.minDuration;
      return;
    }
    const expectedToken = this.getSessionToken(mode);
    const isCurrent = (): boolean =>
      this.getSessionToken(mode) === expectedToken && this.getBeatState(mode).index === beatIndex;

    this.audio.speak(text, spec.persona, spec.voiceId, {
      onStart: (durationSec) => {
        if (!isCurrent()) return;
        const active = this.getBeatState(mode);
        active.voiceState = 'playing';
        active.targetDuration = Math.max(active.minDuration, durationSec + active.breathPause);
      },
      onEnd: (reason) => {
        if (!isCurrent()) return;
        const active = this.getBeatState(mode);
        if (reason === 'ended') {
          active.voiceState = 'ended';
          active.voiceEndedAt = active.elapsed;
          active.targetDuration = Math.max(active.minDuration, active.elapsed + active.breathPause);
        } else {
          active.voiceState = 'fallback';
          active.targetDuration = Math.max(
            active.minDuration,
            estimateReadingDuration(text) + active.breathPause
          );
        }
      },
    });
  }

  private isBeatComplete(state: CutsceneBeatState): boolean {
    if (state.elapsed < state.minDuration) return false;
    if (state.voiceState === 'ended') {
      return state.elapsed >= (state.voiceEndedAt ?? state.elapsed) + state.breathPause;
    }
    if (state.voiceState === 'fallback') {
      return state.elapsed >= state.targetDuration;
    }
    return state.elapsed >= state.targetDuration + 1.5;
  }

  private poseGlbActor(
    rig: AnimatedNPCRig | null,
    x: number,
    y: number,
    z: number,
    yaw: number,
    moveSpeed: number,
    dt: number,
    elapsed: number,
    visible = true
  ): void {
    if (!rig) return;
    rig.wrapper.visible = visible;
    if (!visible) return;
    rig.wrapper.position.set(x, y, z);
    rig.wrapper.rotation.y = yaw;
    rig.animator.update(dt, elapsed, THREE.MathUtils.clamp(moveSpeed / 4.2, 0, 1), 0);
  }

  // ---------------------------------------------------------------------------
  // INTRO CUTSCENE (10-Beat Extended Nightmare Fragment -> Bed Wake-Up in Aschenbach)
  // ---------------------------------------------------------------------------

  public startIntro(): void {
    this.disposeIntroActors();
    this.removeIntroLightsAndFx();
    this.buildNightmareDiorama();
    this.ensureIntroLightsAndFx();

    this.introSessionToken += 1;
    const token = this.introSessionToken;

    this.emberGroup.visible = false;
    this.rainGroup.position.copy(NIGHTMARE_CENTER);
    this.rainGroup.visible = false;
    this.introElapsed = 0;
    this.introBeat = createBeatState(INTRO_BEATS[0]!, 0);
    this.lightningFlash = 0;
    this.shakeIntensity = 0;
    this.lastShotId = '';
    this.triggeredCues.clear();
    this.introActorsReady = false;
    this.introLoadingStarted = true;

    this.player.root.visible = false;
    this.player.setHelmVisible(false);
    this.player.setCutsceneMode(true);
    this.player.stopCutsceneClip(0);
    this.setNightmareDoorAngle(0);
    this.setNightmareCabinetOpen(0, 0);
    this.world.kaelHut.setDoorOpen(true);
    this.world.kaelHut.tableHelmProp.visible = false;
    this.setAtmosphereMood('nightmare_calm', 0);
    this.audio.setMusicZone('nightmare_calm');
    this.audio.stopSpeech();
    void this.audio.preloadVoices(INTRO_VOICE_IDS);

    void Promise.all([
      loadAnimatedNPCFromGLB('assets/models/npc_villager_male_animated.glb', {
        baseHeight: 1.8,
        scaleMultiplier: 1.08 / 1.8,
        topColorHex: 0x45586b,
        clothingTintHex: 0x45586b,
        rimRole: 'npc',
      }),
      loadAnimatedNPCFromGLB('assets/models/npc_villager_female_animated.glb', {
        baseHeight: 1.68,
        scaleMultiplier: 1.66 / 1.68,
        topColorHex: 0x6d3b47,
        clothingTintHex: 0x6d3b47,
        rimRole: 'npc',
      }),
      loadAnimatedNPCFromGLB('assets/models/npc_villager_male_animated.glb', {
        baseHeight: 1.8,
        scaleMultiplier: 1.84 / 1.8,
        topColorHex: 0x4a5742,
        clothingTintHex: 0x4a5742,
        rimRole: 'npc',
      }),
      loadAnimatedNPCFromGLB('assets/models/npc_villager_male_animated.glb', {
        baseHeight: 1.8,
        scaleMultiplier: 1.94 / 1.8,
        clothingTintHex: 0x0b0a10,
        tintStrength: 0.9,
        darkenFace: true,
        rimStrength: 0.04,
        rimRole: 'npc',
      }),
      loadAnimatedNPCFromGLB('assets/models/npc_villager_male_animated.glb', {
        baseHeight: 1.8,
        scaleMultiplier: 1.78 / 1.8,
        clothingTintHex: 0x0f0c14,
        tintStrength: 0.88,
        darkenFace: true,
        rimStrength: 0.04,
        rimRole: 'npc',
      }),
    ])
      .then(([childKael, mother, father, intruderA, intruderB]) => {
        if (token !== this.introSessionToken) {
          childKael?.dispose();
          mother?.dispose();
          father?.dispose();
          intruderA?.dispose();
          intruderB?.dispose();
          return;
        }
        this.introActors = { childKael, mother, father, intruderA, intruderB };
        for (const rig of [childKael, mother, father, intruderA, intruderB]) {
          if (rig) {
            rig.wrapper.visible = false;
            this.scene.add(rig.wrapper);
          }
        }
        for (const rig of [intruderA, intruderB]) {
          if (!rig) continue;
          const sword = createPlainIronSword().group;
          // npc_villager_male RightHand local axes: -X = FORWARD (+Z world), +Y = fingers outward
          // RotZ(+0.38*PI) points blade 93% forward (-X) and 37% outward (+Y); RotX(-0.18) clears chest!
          sword.position.set(0.0, 0.08, 0.02);
          sword.rotation.set(-0.18, 0, Math.PI * 0.38);
          rig.attachToRightHand(sword);
        }
        this.introActorsReady = true;
        this.introLoadingStarted = false;
      })
      .catch(() => {
        if (token === this.introSessionToken) {
          this.introActorsReady = true;
          this.introLoadingStarted = false;
        }
      });
  }

  public updateIntro(dt: number, camera: THREE.PerspectiveCamera): { done: boolean; hud: CutsceneHUDState } {
    this.lastCamera = camera;
    const nx = NIGHTMARE_CENTER.x;
    const nz = NIGHTMARE_CENTER.z;

    if ((!this.introActorsReady || !this.nightmareCoreReady) && this.introLoadingStarted) {
      this.setAtmosphereMood('nightmare_calm', dt);
      camera.position.set(nx - 4.2, 2.0, nz - 13.5);
      camera.lookAt(nx, 1.1, nz - 4.0);
      return {
        done: false,
        hud: {
          ...DEFAULT_CUTSCENE_HUD,
          kind: 'intro',
          subtitleSpeaker: tr('speaker_narrator'),
          subtitleText: tr('cs_intro_boot'),
          blackoutAlpha: 1,
          progress: 0.01,
        },
      };
    }

    this.introElapsed += dt;
    this.introBeat.elapsed += dt;
    const t = this.introElapsed;
    const beat = this.introBeat;
    const spec = INTRO_BEATS[beat.index]!;
    const localT = beat.elapsed;
    const beatP = THREE.MathUtils.clamp(localT / Math.max(0.1, beat.targetDuration), 0, 1);

    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 2.4);
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.9);
    this.updateBladeBurst(dt);
    for (let i = 0; i < this.nightmareFlamePlanes.length; i++) {
      const fp = this.nightmareFlamePlanes[i]!;
      fp.scale.set(
        0.92 + Math.sin(t * 9.5 + i * 1.7) * 0.08,
        0.88 + Math.cos(t * 12.2 + i * 2.1) * 0.14,
        1
      );
    }

    const hx = this.world.kaelHut.center.x;
    const hz = this.world.kaelHut.center.z;
    const { childKael, mother, father, intruderA, intruderB } = this.introActors;

    let subtitleSpeaker = '';
    let subtitleText = '';
    let showCabinetSlit = false;
    let blackoutAlpha = 0;

    if (this.rainGroup.visible) {
      for (const drop of this.raindrops) {
        drop.mesh.position.y -= drop.speed * dt;
        if (drop.mesh.position.y < -0.5) {
          drop.mesh.position.y = 10.5;
        }
      }
    }

    if (this.hearthLight) this.hearthLight.intensity = 0;
    if (this.stormDoorLight) this.stormDoorLight.intensity = 0;
    if (this.lanternLight) this.lanternLight.intensity = 0;

    if (beat.index === 0) {
      // Beat 0: Calm, peaceful valley (~8.5s) — slow orbit around playing child & parents
      subtitleSpeaker = tr('speaker_narrator');
      subtitleText = tr('cs_intro_1');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      this.setAtmosphereMood('nightmare_calm', dt, 0);
      this.rainGroup.visible = false;
      this.setNightmareDoorAngle(0);
      this.setNightmareCabinetOpen(0, 0);

      const playAngle = t * 0.92;
      const kx = nx + Math.sin(playAngle) * 2.1;
      const kz = nz - 7.6 + Math.cos(playAngle * 1.2) * 1.1;
      const nextKx = nx + Math.sin(playAngle + 0.08) * 2.1;
      const nextKz = nz - 7.6 + Math.cos((playAngle + 0.08) * 1.2) * 1.1;
      const kYaw = Math.atan2(nextKx - kx, nextKz - kz);
      this.poseGlbActor(childKael, kx, 0.04, kz, kYaw, 2.3, dt, t, true);
      this.poseGlbActor(mother, nx - 1.7, 0.04, nz - 4.4, Math.PI - 0.15, 0, dt, t, true);
      this.poseGlbActor(father, nx + 1.55, 0.04, nz - 4.35, Math.PI + 0.2, 0, dt, t, true);
      this.poseGlbActor(intruderA, nx, -20, nz, 0, 0, dt, t, false);
      this.poseGlbActor(intruderB, nx, -20, nz, 0, 0, dt, t, false);

      const camP = easeInOutCubic(beatP);
      const camAngle = THREE.MathUtils.lerp(-0.55, 0.45, camP);
      this.camDesiredPos.set(nx + Math.sin(camAngle) * 6.8, 1.58, nz - 12.8 + Math.cos(camAngle) * 1.3);
      this.camDesiredLook.set(nx + (kx - nx) * 0.35, 1.05, nz - 6.3);
      this.applySmoothCamera('act1_valley', dt, camera, 4.5, 0, 56);
    } else if (beat.index === 1) {
      // Beat 1: Storm rolls in + distant muffled raid SFX (~6.2s) — hooded raiders appear at treeline
      if (!beat.started) {
        this.startBeatVoice('', spec, beat.index, 'intro');
      }
      this.fireCue('act1_distant_raid', () => {
        this.lightningFlash = 0.55;
        this.audio.setMusicZone('nightmare_storm');
        this.audio.playThunderCrack();
        this.audio.playDistantRaidAmbience();
      });
      this.setAtmosphereMood('storm', dt, this.lightningFlash);
      this.rainGroup.visible = true;
      if (this.stormDoorLight) {
        this.stormDoorLight.intensity = 0.8 + this.lightningFlash * 1.8;
      }

      this.poseGlbActor(childKael, nx - 0.4, 0.04, nz - 6.2, Math.PI, 0, dt, t, true);
      this.poseGlbActor(mother, nx - 1.45, 0.04, nz - 4.7, Math.PI, 0, dt, t, true);
      this.poseGlbActor(father, nx + 1.35, 0.04, nz - 4.7, Math.PI, 0, dt, t, true);

      const emergeP = easeInOutCubic(beatP);
      this.poseGlbActor(intruderA, nx - 1.4, 0.04, THREE.MathUtils.lerp(nz - 17.5, nz - 13.8, emergeP), 0, 1.9, dt, t, true);
      this.poseGlbActor(intruderB, nx + 1.3, 0.04, THREE.MathUtils.lerp(nz - 18.2, nz - 14.4, emergeP), 0, 2.0, dt, t, true);

      this.camDesiredPos.set(nx + THREE.MathUtils.lerp(2.6, 2.1, emergeP), 1.42, THREE.MathUtils.lerp(nz - 3.9, nz - 4.3, emergeP));
      this.camDesiredLook.set(nx, 1.15, THREE.MathUtils.lerp(nz - 15.0, nz - 12.8, emergeP));
      this.applySmoothCamera('act1_storm_raid', dt, camera, 4.5, 0.035, 58);
    } else if (beat.index === 2) {
      // Beat 2: Mother warns! Exterior camera stays STRICTLY outside north wall (zero wall clipping!)
      this.rainGroup.visible = true;
      this.setAtmosphereMood('storm', dt, this.lightningFlash);
      if (this.hearthLight) {
        this.hearthLight.intensity = 3.0 + Math.sin(t * 9.4) * 0.3;
      }
      if (this.stormDoorLight) {
        this.stormDoorLight.intensity = 0.9 + this.lightningFlash * 1.9;
      }
      subtitleSpeaker = tr('speaker_mother');
      subtitleText = tr('cs_intro_2');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      const p = easeInOutCubic(beatP);
      const doorOpen = easeOutCubic(Math.min(1, localT / 0.65));
      this.setNightmareDoorAngle(-1.46 * doorOpen);

      const kx = THREE.MathUtils.lerp(nx - 0.3, nx - 0.25, p);
      const kz = THREE.MathUtils.lerp(nz - 6.2, nz - 1.2, p);
      this.poseGlbActor(childKael, kx, 0.08, kz, 0, 3.8, dt, t, true);
      this.poseGlbActor(mother, kx - 0.72, 0.08, kz - 0.85, 0.12, 3.8, dt, t, true);
      this.poseGlbActor(father, kx + 0.72, 0.08, kz - 0.75, -0.12, 3.7, dt, t, true);
      this.poseGlbActor(intruderA, nx - 0.9, 0.04, THREE.MathUtils.lerp(nz - 13.8, nz - 8.4, p), 0, 3.4, dt, t, true);
      this.poseGlbActor(intruderB, nx + 1.0, 0.04, THREE.MathUtils.lerp(nz - 14.4, nz - 9.0, p), 0, 3.5, dt, t, true);

      // Strictly outside wall (north wall is at nz - 3.55; camera stays at nz - 7.8 .. nz - 6.4)
      this.camDesiredPos.set(nx + THREE.MathUtils.lerp(2.7, 2.25, p), 1.66, THREE.MathUtils.lerp(nz - 7.8, nz - 6.4, p));
      this.camDesiredLook.set(nx, 1.12, nz - 3.0);
      this.applySmoothCamera('act2_run_ext', dt, camera, 6.0, 0.055, 60);
    } else if (beat.index === 3) {
      // Beat 3: Clean CUT inside! Rain strictly hidden indoors; Kael hides in cabinet, parents brace door
      this.rainGroup.visible = false;
      this.setAtmosphereMood('storm', dt, this.lightningFlash);
      if (this.hearthLight) {
        this.hearthLight.intensity = 3.4 + Math.sin(t * 10.2) * 0.3;
      }
      if (this.stormDoorLight) {
        this.stormDoorLight.intensity = 0.75 + this.lightningFlash * 1.5;
      }

      subtitleSpeaker = tr('speaker_father');
      subtitleText = tr('cs_intro_3');
      this.fireCue('act2_hide_creak', () => {
        this.audio.playCabinetCreak();
      });
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      const cab = this.nightmareCabPos;
      const stepInP = easeInOutCubic(Math.min(1, beatP / 0.42));
      const kx = THREE.MathUtils.lerp(nx - 0.3, cab.x, stepInP);
      const kz = THREE.MathUtils.lerp(nz - 0.1, cab.z + 0.14, stepInP);
      // Hide childKael cleanly once deep inside cabinet so ZERO body parts poke through doors!
      this.poseGlbActor(childKael, kx, cab.y, kz, beatP > 0.36 ? Math.PI : 0, beatP < 0.4 ? 2.4 : 0, dt, t, beatP < 0.45);

      if (beatP < 0.36) {
        this.setNightmareCabinetOpen(-1.42, 1.42);
      } else {
        const closeP = easeInOutCubic(Math.min(1, (beatP - 0.36) / 0.2));
        const ang = THREE.MathUtils.lerp(1.42, 0.72, closeP);
        this.setNightmareCabinetOpen(-ang, ang);
      }

      const doorCloseP = THREE.MathUtils.clamp((beatP - 0.25) / 0.22, 0, 1);
      this.setNightmareDoorAngle(THREE.MathUtils.lerp(-1.46, 0, easeInOutCubic(doorCloseP)));

      // From p >= 0.52 both parents rush to the closed door (interior face z = nz - 3.12, center x = nx + 0.245)
      if (beatP < 0.52) {
        this.poseGlbActor(mother, nx - 0.85, 0.08, nz - 0.35, 0.25, 0, dt, t, true);
        this.poseGlbActor(father, nx + 0.75, 0.08, nz + 0.85, 0.55, 0, dt, t, true);
      } else {
        const rushP = easeInOutCubic(Math.min(1, (beatP - 0.52) / 0.2));
        const mx = THREE.MathUtils.lerp(nx - 0.85, nx - 0.16, rushP);
        const fx = THREE.MathUtils.lerp(nx + 0.75, nx + 0.64, rushP);
        const mz = THREE.MathUtils.lerp(nz - 0.35, nz - 2.52, rushP);
        const fz = THREE.MathUtils.lerp(nz + 0.85, nz - 2.47, rushP);
        const isBracing = rushP >= 0.92;
        if (isBracing) {
          this.fireCue('act2_parents_brace', () => {
            mother?.playCutsceneClip('brace_door', { loop: true, fadeIn: 0.16 });
            father?.playCutsceneClip('brace_door', { loop: true, fadeIn: 0.16 });
          });
        }
        this.poseGlbActor(mother, mx, 0.08, mz, Math.PI, isBracing ? 0 : 3.2, dt, t, true);
        this.poseGlbActor(father, fx, 0.08, fz, Math.PI, isBracing ? 0 : 3.4, dt, t, true);

        if (beatP >= 0.76) {
          this.fireCue('act2_brace_thud_1', () => {
            this.shakeIntensity = 0.14;
            this.audio.playDoorBraceThud();
          });
        }
        if (beatP >= 0.9) {
          this.fireCue('act2_brace_thud_2', () => {
            this.shakeIntensity = 0.16;
            this.audio.playDoorBraceThud();
          });
        }
      }

      this.poseGlbActor(intruderA, nx, -20, nz, 0, 0, dt, t, false);
      this.poseGlbActor(intruderB, nx, -20, nz, 0, 0, dt, t, false);

      // Clear West interior side so Father (+X) never clips close to the lens
      this.camDesiredPos.set(nx - 1.95, 1.44, nz - 0.15);
      this.camDesiredLook.set(
        THREE.MathUtils.lerp(cab.x, nx, smooth01(0.45, 0.75, beatP)),
        1.14,
        THREE.MathUtils.lerp(cab.z - 0.2, nz - 2.6, smooth01(0.45, 0.75, beatP))
      );
      this.applySmoothCamera('act2_hide', dt, camera, 5.5, -0.02, 56);
    } else if (beat.index === 4 || beat.index === 5 || beat.index === 6) {
      // Beats 4-6: Wider readable cabinet POV (~38% open center view, doors ajar outward at ±0.72 rad)
      showCabinetSlit = true;
      this.rainGroup.visible = true;
      this.setNightmareCabinetOpen(-0.72, 0.72);
      this.poseGlbActor(childKael, nx, -20, nz, 0, 0, dt, t, false);
      this.setAtmosphereMood('storm', dt, this.lightningFlash);

      if (this.hearthLight) {
        this.hearthLight.intensity = 3.8 + Math.sin(t * 11.3) * 0.4 + Math.cos(t * 17.7) * 0.2;
      }
      if (this.stormDoorLight) {
        this.stormDoorLight.intensity = 1.15 + this.lightningFlash * 2.2;
      }

      const cab = this.nightmareCabPos;
      const swayX = Math.sin(t * 3.4) * 0.01 + Math.sin(t * 1.3) * 0.008;
      const swayY = Math.cos(t * 2.9) * 0.007;
      let slitFov = 56;
      let slitRoll = 0;
      let slitZ = cab.z - 0.28;

      if (beat.index === 4) {
        // Beat 4: Parents hold closed door against muffled blows; Kael whispers
        subtitleSpeaker = tr('speaker_kael_whisper');
        subtitleText = tr('cs_intro_4');
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
        }
        this.fireCue('act3_ensure_brace', () => {
          mother?.playCutsceneClip('brace_door', { loop: true, fadeIn: 0.12 });
          father?.playCutsceneClip('brace_door', { loop: true, fadeIn: 0.12 });
        });
        this.setNightmareDoorAngle(0);
        this.poseGlbActor(mother, nx - 0.16, 0.08, nz - 2.52, Math.PI, 0, dt, t, true);
        this.poseGlbActor(father, nx + 0.64, 0.08, nz - 2.47, Math.PI, 0, dt, t, true);
        this.poseGlbActor(intruderA, nx, -20, nz, 0, 0, dt, t, false);
        this.poseGlbActor(intruderB, nx, -20, nz, 0, 0, dt, t, false);
      } else if (beat.index === 5) {
        // Beat 5: Door smashes open (0.35s) -> tense confrontation -> real sword_slash & fall_collapse clips -> dark pools fade in
        subtitleSpeaker = tr('speaker_intruder');
        subtitleText = tr('cs_intro_5');
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
        }

        if (localT < 0.35) {
          this.setNightmareDoorAngle(0);
          this.poseGlbActor(mother, nx - 0.16, 0.08, nz - 2.52, Math.PI, 0, dt, t, true);
          this.poseGlbActor(father, nx + 0.64, 0.08, nz - 2.47, Math.PI, 0, dt, t, true);
        } else {
          this.fireCue('act3_smash', () => {
            this.lightningFlash = 0.65;
            this.shakeIntensity = 0.28;
            this.audio.playDoorSmash();
            this.audio.playThunderCrack();
            this.triggerBladeBurst(new THREE.Vector3(nx + 0.24, 1.35, nz - 3.05), true);
          });
          this.fireCue('act3_parents_recoil', () => {
            mother?.stopCutsceneClip(0.12);
            father?.stopCutsceneClip(0.12);
          });
          const openP = THREE.MathUtils.clamp((localT - 0.35) / 0.48, 0, 1);
          const openAngle = -1.62 * easeOutCubic(openP) + 0.14 * smooth01(0.62, 1.0, openP);
          this.setNightmareDoorAngle(openAngle);

          // Tightened advance immediately after door smash (0.38s..1.65s — zero stiff idle pause!)
          const confrontP = easeInOutCubic(THREE.MathUtils.clamp((localT - 0.38) / 1.27, 0, 1));
          const mX = THREE.MathUtils.lerp(nx - 0.16, nx - 0.62, smooth01(0.35, 1.35, localT));
          const fX = THREE.MathUtils.lerp(nx + 0.64, nx + 0.62, smooth01(0.35, 1.35, localT));
          const mZ = THREE.MathUtils.lerp(nz - 2.52, nz - 0.72, smooth01(0.35, 1.35, localT));
          const fZ = THREE.MathUtils.lerp(nz - 2.47, nz - 0.85, smooth01(0.35, 1.35, localT));

          const ax = nx + THREE.MathUtils.lerp(-0.2, 0.16, confrontP);
          const az = THREE.MathUtils.lerp(nz - 3.6, nz - 1.65, confrontP);
          const bx = nx + THREE.MathUtils.lerp(0.5, -0.28, confrontP);
          const bz = THREE.MathUtils.lerp(nz - 4.2, nz - 1.58, confrontP);

          if (localT >= 1.8) {
            this.fireCue('act3_slash_a', () => {
              intruderA?.playCutsceneClip('sword_slash', { loop: false, clampWhenFinished: true, fadeIn: 0.08 });
            });
          }
          // Clash & father collapse right at ~48% impact peak of 1.1s sword_slash clip!
          if (localT >= 2.32) {
            this.fireCue('act3_clash1', () => {
              this.lightningFlash = 0.55;
              this.shakeIntensity = 0.22;
              this.audio.playBladeClash();
              this.triggerBladeBurst(new THREE.Vector3(nx + 0.45, 1.18, nz - 0.9), false);
              father?.playCutsceneClip('fall_collapse', { loop: false, clampWhenFinished: true, fadeIn: 0.08 });
            });
          }
          if (localT >= 3.05) {
            this.fireCue('act3_slash_a_end', () => {
              intruderA?.stopCutsceneClip(0.18);
            });
          }
          if (localT >= 3.1) {
            this.fireCue('act3_slash_b', () => {
              intruderB?.playCutsceneClip('sword_slash', { loop: false, clampWhenFinished: true, fadeIn: 0.08 });
            });
          }
          if (localT >= 3.62) {
            this.fireCue('act3_clash2', () => {
              this.lightningFlash = 0.5;
              this.shakeIntensity = 0.22;
              this.audio.playBladeClash();
              this.triggerBladeBurst(new THREE.Vector3(nx - 0.48, 1.14, nz - 0.8), false);
              mother?.playCutsceneClip('fall_collapse', { loop: false, clampWhenFinished: true, fadeIn: 0.08 });
            });
          }
          if (localT >= 4.35) {
            this.fireCue('act3_slash_b_end', () => {
              intruderB?.stopCutsceneClip(0.18);
            });
          }

          const punch1 = localT >= 2.25 && localT < 2.65 ? 1 - Math.abs(localT - 2.45) / 0.2 : 0;
          const punch2 = localT >= 3.55 && localT < 3.95 ? 1 - Math.abs(localT - 3.75) / 0.2 : 0;
          slitFov = 56 - Math.max(0, Math.max(punch1, punch2)) * 5;

          if (this.nightmareBloodMat) {
            this.nightmareBloodMat.opacity = smooth01(2.9, 5.8, localT) * 0.68;
          }

          this.poseGlbActor(intruderA, ax, 0.08, az, 0.2, confrontP < 0.95 ? 3.5 : 0, dt, t, true);
          this.poseGlbActor(intruderB, bx, 0.08, bz, -0.2, confrontP < 0.95 ? 3.5 : 0, dt, t, true);
          this.poseGlbActor(father, fX, 0.08, fZ, Math.PI, 0, dt, t, true);
          this.poseGlbActor(mother, mX, 0.08, mZ, Math.PI, 0, dt, t, true);
        }
      } else {
        // Beat 6: Raiders scan room, stalk near cabinet, then depart into the storm
        subtitleSpeaker = tr('speaker_intruder');
        subtitleText = tr('cs_intro_6');
        this.setNightmareDoorAngle(-1.48);
        if (this.nightmareBloodMat) this.nightmareBloodMat.opacity = 0.68;

        this.poseGlbActor(father, nx + 0.62, 0.08, nz - 0.85, Math.PI, 0, dt, t, true);
        this.poseGlbActor(mother, nx - 0.62, 0.08, nz - 0.72, Math.PI, 0, dt, t, true);

        const zoomP = easeInOutCubic(Math.min(1, localT / 3.6));
        slitFov = THREE.MathUtils.lerp(56, 48, zoomP);
        slitRoll = THREE.MathUtils.lerp(0, 0.02, zoomP);

        this.fireCue('act3_approach', () => {
          this.audio.playHeavyBootStep();
        });
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
        }

        if (localT < 3.8) {
          const pScan = easeInOutCubic(THREE.MathUtils.clamp(localT / 1.7, 0, 1));
          // Keep Raider A in center-left aisle (clear of Father at nx+0.62 and clear of left cabinet lens!)
          this.poseGlbActor(intruderA, nx + THREE.MathUtils.lerp(0.12, -0.12, pScan), 0.08, THREE.MathUtils.lerp(nz - 1.65, nz + 0.55, pScan), 0.04, pScan < 0.85 ? 1.8 : 0, dt, t, true);
          this.poseGlbActor(intruderB, nx + 0.52, 0.08, nz - 2.05, -0.25, 0, dt, t, true);
        } else {
          this.fireCue('act3_leave', () => {
            this.audio.playHeavyBootStep();
          });
          const pOut = easeInOutCubic(THREE.MathUtils.clamp((localT - 3.8) / 2.6, 0, 1));
          this.poseGlbActor(intruderA, nx + THREE.MathUtils.lerp(-0.12, -0.18, pOut), 0.08, THREE.MathUtils.lerp(nz + 0.55, nz - 5.2, pOut), Math.PI, 3.1, dt, t, true);
          this.poseGlbActor(intruderB, nx + THREE.MathUtils.lerp(0.52, 0.28, pOut), 0.08, THREE.MathUtils.lerp(nz - 2.05, nz - 5.9, pOut), Math.PI, 3.3, dt, t, true);
        }
      }

      this.camDesiredPos.set(cab.x + swayX, cab.y + 1.02 + swayY, slitZ);
      this.camDesiredLook.set(nx, 1.12, nz - 1.65);
      this.applySmoothCamera('act3_slit', dt, camera, 10.0, slitRoll, slitFov);
    } else if (beat.index === 7) {
      // Beat 7: NEW AFTERMATH — quiet interior (no indoor rain streaks!), cabinet creaks open, child Kael kneels
      showCabinetSlit = false;
      this.rainGroup.visible = false;
      this.setAtmosphereMood('storm', dt, 0);
      this.setNightmareDoorAngle(-1.48);
      if (this.hearthLight) {
        this.hearthLight.intensity = 2.6 + Math.sin(t * 7.2) * 0.22;
      }
      if (this.nightmareBloodMat) this.nightmareBloodMat.opacity = 0.68;

      subtitleSpeaker = tr('speaker_kael_whisper');
      subtitleText = tr('cs_intro_aftermath');
      this.fireCue('act3_aftermath_creak', () => {
        this.audio.playCabinetCreak();
      });
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      const openP = easeOutCubic(Math.min(1, localT / 1.1));
      const ang = THREE.MathUtils.lerp(0.72, 1.48, openP);
      this.setNightmareCabinetOpen(-ang, ang);

      this.poseGlbActor(intruderA, nx, -20, nz, 0, 0, dt, t, false);
      this.poseGlbActor(intruderB, nx, -20, nz, 0, 0, dt, t, false);
      this.poseGlbActor(father, nx + 0.62, 0.08, nz - 0.85, Math.PI, 0, dt, t, true);
      this.poseGlbActor(mother, nx - 0.62, 0.08, nz - 0.72, Math.PI, 0, dt, t, true);

      const walkP = easeInOutCubic(smooth01(0.18, 0.56, beatP));
      const kz = THREE.MathUtils.lerp(this.nightmareCabPos.z, nz - 0.05, walkP);
      if (beatP >= 0.56) {
        this.fireCue('act3_aftermath_kneel', () => {
          childKael?.playCutsceneClip('kneel_tend', { loop: false, clampWhenFinished: true, fadeIn: 0.18 });
        });
      }
      this.poseGlbActor(
        childKael,
        nx - 0.02,
        0.08,
        kz,
        Math.PI,
        beatP >= 0.18 && beatP < 0.56 ? 1.5 : 0,
        dt,
        t,
        true
      );

      this.camDesiredPos.set(nx - 1.85, 1.15, nz + 1.4);
      this.camDesiredLook.set(nx, 0.78, nz - 0.7);
      this.applySmoothCamera('act3_aftermath', dt, camera, 5.2, 0, 54);
    } else if (beat.index === 8) {
      // Beat 8: Hard shock cut (0.85s black + boom/heartbeat) -> real wake_up_bed clip on wooden_bed.glb!
      // Bed origin in worldBuilder.ts: (hx + 2.85, 0.08, hz + 1.55), rotation.y = Math.PI
      // (headboard South +Z, open West room side -X -> wake_up_bed swings legs out to West -X!).
      showCabinetSlit = false;
      this.rainGroup.visible = false;
      subtitleSpeaker = tr('speaker_kael');
      subtitleText = tr('cs_intro_7');

      this.fireCue('act4_shock_cut', () => {
        this.audio.playShockWakeBoom();
        this.disposeIntroActors();
        this.disposeNightmareDiorama();
        this.world.kaelHut.setDoorOpen(true);
        this.world.kaelHut.tableHelmProp.visible = false;

        this.player.setHelmVisible(false);
        this.player.setSwordVisible(false);
        this.player.root.position.set(hx + 2.85, 0.08, hz + 1.55);
        this.player.root.rotation.set(0, Math.PI, 0);
        this.player.root.visible = true;
        this.setAtmosphereMood('village', 0);
        this.audio.setMusicZone('village');
      });

      if (localT >= 0.78 && !beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      if (localT >= 0.8) {
        this.fireCue('act4_wake_clip', () => {
          this.player.playCutsceneClip('wake_up_bed', {
            loop: false,
            clampWhenFinished: true,
            fadeIn: 0.04,
            timeScale: 1.0,
          });
        });
      }

      if (localT < 0.85) {
        blackoutAlpha = 1;
        subtitleText = '';
        subtitleSpeaker = '';
      } else {
        const wakeT = localT - 0.85;
        blackoutAlpha = Math.max(0, 1 - easeOutCubic(wakeT / 0.22));
        const recoil = Math.max(0, 1 - wakeT / 0.55);
        this.shakeIntensity = Math.max(this.shakeIntensity, recoil * 0.06);

        this.setAtmosphereMood('village', dt, 0);
        if (this.lanternLight) {
          this.lanternLight.intensity = 1.15 + Math.sin(t * 6.5) * 0.08;
        }

        this.player.root.visible = true;
        this.player.setSwordVisible(false);
        this.player.root.position.set(hx + 2.85, 0.08, hz + 1.55);
        this.player.root.rotation.set(0, Math.PI, 0);
        this.player.update({
          dt,
          elapsed: t,
          moveSpeedNormalized: 0,
          actualGroundSpeed: 0,
          turnLean: 0,
          landingSquash: 0,
          isGrounded: true,
          verticalVelocity: 0,
          actionState: 'idle',
          attackProgress: 0,
          comboStep: 1,
          isShadowAiming: false,
          hasAmbushBuff: false,
          isSprinting: false,
        });

        this.camDesiredPos.set(hx + 0.35, 1.06, hz + 0.7);
        this.camDesiredLook.set(hx + 2.45, 0.86, hz + 1.55);
        this.applySmoothCamera('act4_wake_bed', dt, camera, 6.5, 0, THREE.MathUtils.lerp(52, 57, Math.min(1, wakeT / 2.2)));
      }
    } else {
      // Beat 9: Brief fade -> Kael stands beside the bed facing open doorway & sunlit village square
      blackoutAlpha = localT < 0.24 ? (1 - easeOutCubic(localT / 0.24)) * 0.75 : 0;
      this.setAtmosphereMood('village', dt, 0);
      this.world.kaelHut.setDoorOpen(true);
      this.world.kaelHut.tableHelmProp.visible = false;

      if (this.lanternLight) {
        this.lanternLight.intensity = 1.15 + Math.sin(t * 6.5) * 0.08;
      }

      this.fireCue('act5_stand_up', () => {
        this.player.stopCutsceneClip(0.14);
        this.player.setSwordVisible(true);
      });

      this.player.root.visible = true;
      this.player.setSwordVisible(true);
      this.player.root.position.set(hx + 1.65, 0.08, hz + 1.15);
      this.player.root.rotation.set(0, Math.PI + 0.3, 0);
      this.player.update({
        dt,
        elapsed: t,
        moveSpeedNormalized: 0,
        actualGroundSpeed: 0,
        turnLean: 0,
        landingSquash: 0,
        isGrounded: true,
        verticalVelocity: 0,
        actionState: 'idle',
        attackProgress: 0,
        comboStep: 1,
        isShadowAiming: false,
        hasAmbushBuff: false,
        isSprinting: false,
      });

      subtitleSpeaker = tr('speaker_kael');
      subtitleText = tr('cs_intro_8');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      const pCam = easeInOutCubic(beatP);
      this.camDesiredPos.set(
        hx + THREE.MathUtils.lerp(2.25, 1.35, pCam),
        THREE.MathUtils.lerp(1.44, 1.46, pCam),
        hz + THREE.MathUtils.lerp(2.38, 2.25, pCam)
      );
      this.camDesiredLook.set(hx + 0.1, 1.25, hz - 3.2);
      this.applySmoothCamera('act5_rise', dt, camera, 5.0, 0, DEFAULT_CAMERA_FOV);
    }

    const progress = THREE.MathUtils.clamp((beat.index + beatP) / INTRO_BEATS.length, 0, 1);
    let done = false;
    if (this.isBeatComplete(beat)) {
      if (beat.index < INTRO_BEATS.length - 1) {
        const nextIdx = beat.index + 1;
        this.introBeat = createBeatState(INTRO_BEATS[nextIdx]!, nextIdx);
      } else {
        done = true;
      }
    }
    if (done) {
      this.finishIntroCleanup();
    }

    return {
      done,
      hud: {
        kind: 'intro',
        subtitleSpeaker,
        subtitleText,
        showCabinetSlit,
        blackoutAlpha,
        lightningFlash: this.lightningFlash,
        progress: done ? 1 : progress,
      },
    };
  }

  public skipIntro(): void {
    this.audio.stopSpeech();
    this.finishIntroCleanup();
  }

  private finishIntroCleanup(): void {
    this.introSessionToken += 1;
    this.audio.stopSpeech();
    this.disposeIntroActors();
    this.disposeNightmareDiorama();
    this.removeIntroLightsAndFx();
    this.rainGroup.visible = false;
    this.lightningFlash = 0;
    this.shakeIntensity = 0;
    this.resetCameraFov();
    this.world.kaelHut.setDoorOpen(true);
    this.world.kaelHut.tableHelmProp.position.copy(this.world.kaelHut.tableHelmHomePos);
    this.world.kaelHut.tableHelmProp.rotation.set(0, this.world.kaelHut.tableHelmHomeRotY, 0);
    this.world.kaelHut.tableHelmProp.visible = false;
    this.player.stopCutsceneClip(0);
    this.player.setCutsceneMode(false);
    this.player.setSwordVisible(true);
    this.player.root.visible = true;
    this.player.setHelmVisible(true);
    this.setAtmosphereMood('village', 0);
    this.audio.setMusicZone('village');
  }

  // ---------------------------------------------------------------------------
  // RIVER RESCUE MINI-FLASHBACK (3 Dramatic Shots using REAL Aschenbach GLBs!)
  // ---------------------------------------------------------------------------

  public startRiverFlashback(): void {
    this.disposeRiverActors();
    this.buildRiverDiorama();

    this.riverSessionToken += 1;
    const token = this.riverSessionToken;

    this.emberGroup.visible = false;
    this.rainGroup.visible = false;
    this.riverElapsed = 0;
    this.riverBeat = createBeatState(RIVER_BEATS[0]!, 0);
    this.lightningFlash = 0;
    this.shakeIntensity = 0;
    this.lastShotId = '';
    this.riverTriggeredCues.clear();
    this.riverActorsReady = false;
    this.riverLoadingStarted = true;

    this.player.root.visible = false;
    this.player.setCutsceneMode(true);
    this.setAtmosphereMood('river_mist', 0);
    this.audio.setMusicZone('river_flashback');
    this.audio.stopSpeech();
    void this.audio.preloadVoices(RIVER_VOICE_IDS);

    void Promise.all([
      loadAnimatedNPCFromGLB('assets/models/kael_hero_animated.glb', {
        baseHeight: 1.9,
        scaleMultiplier: 0.96,
        rimRole: 'npc',
      }),
      loadAnimatedNPCFromGLB('assets/models/npc_villager_male_animated.glb', {
        baseHeight: 1.8,
        scaleMultiplier: 1.74 / 1.8,
        topColorHex: 0x5d4734,
        clothingTintHex: 0x574332,
        hairTintHex: 0xa8a298,
        rimRole: 'npc',
      }),
      loadAnimatedNPCFromGLB('assets/models/npc_villager_female_animated.glb', {
        baseHeight: 1.68,
        scaleMultiplier: 1.66 / 1.68,
        topColorHex: 0x3f5e4d,
        clothingTintHex: 0x3f5e4d,
        hairTintHex: 0x241c1a,
        rimRole: 'npc',
      }),
    ])
      .then(([youngKael, bram, lin]) => {
        if (token !== this.riverSessionToken) {
          youngKael?.dispose();
          bram?.dispose();
          lin?.dispose();
          return;
        }
        this.riverActors = { youngKael, bram, lin };
        for (const rig of [youngKael, bram, lin]) {
          if (rig) {
            rig.wrapper.visible = false;
            this.scene.add(rig.wrapper);
          }
        }
        if (bram) {
          const lanternAnchor = new THREE.Group();
          const lanternGlow = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: getSoftGlowTexture(),
              color: 0xffc670,
              transparent: true,
              opacity: 0.72,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            })
          );
          lanternGlow.scale.set(0.32, 0.32, 1);
          lanternGlow.position.set(0, 0.08, 0);
          lanternAnchor.add(lanternGlow);
          lanternAnchor.position.set(0.02, -0.02, 0.04);
          bram.attachToRightHand(lanternAnchor);
          void loadCutsceneGlbParts('assets/models/iron_lantern.glb').then((parts) => {
            if (token !== this.riverSessionToken || parts.length === 0) return;
            for (const p of parts) {
              const lm = new THREE.Mesh(p.geo, p.mat);
              lm.scale.setScalar(0.26);
              lanternAnchor.add(lm);
            }
          });
        }
        this.riverActorsReady = true;
        this.riverLoadingStarted = false;
      })
      .catch(() => {
        if (token === this.riverSessionToken) {
          this.riverActorsReady = true;
          this.riverLoadingStarted = false;
        }
      });
  }

  public updateRiverFlashback(dt: number, camera: THREE.PerspectiveCamera): { done: boolean; hud: CutsceneHUDState } {
    this.lastCamera = camera;
    const rx = RIVER_CENTER.x;
    const rz = RIVER_CENTER.z;

    if (this.riverWaterTime) {
      this.riverWaterTime.value += dt * 1.15;
    }

    if (!this.riverActorsReady && this.riverLoadingStarted) {
      this.setAtmosphereMood('river_mist', dt);
      camera.position.set(rx + 1.5, 0.95, rz - 6.2);
      camera.lookAt(rx - 2.0, 0.12, rz - 3.5);
      return {
        done: false,
        hud: {
          ...DEFAULT_CUTSCENE_HUD,
          kind: 'river',
          subtitleSpeaker: tr('speaker_narrator'),
          subtitleText: tr('cs_river_boot'),
          blackoutAlpha: 1,
          progress: 0.02,
        },
      };
    }

    this.riverElapsed += dt;
    this.riverBeat.elapsed += dt;
    const t = this.riverElapsed;
    const beat = this.riverBeat;
    const spec = RIVER_BEATS[beat.index]!;
    const localT = beat.elapsed;
    const beatP = THREE.MathUtils.clamp(localT / Math.max(0.1, beat.targetDuration), 0, 1);

    let subtitleSpeaker = '';
    let subtitleText = '';
    let blackoutAlpha = 0;

    if (beat.index === 0) {
      // Beat 0: ~0.7s mist fade/breathing pause after Bram's nomination before voice_river_boot starts!
      this.setAtmosphereMood('river_mist', dt, 0);
      blackoutAlpha = localT < 0.5 ? 1 : Math.max(0, 1 - easeOutCubic((localT - 0.5) / 0.55));
      if (localT >= 0.7) {
        subtitleSpeaker = tr('speaker_narrator');
        subtitleText = tr('cs_river_boot');
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, 'river');
        }
      }

      const { youngKael, bram, lin } = this.riverActors;
      this.fireCue(
        'river_drift_clip',
        () => {
          youngKael?.playCutsceneClip('lying_unconscious', { loop: true, fadeIn: 0.06 });
        },
        true
      );
      const driftZ = THREE.MathUtils.lerp(rz - 5.2, rz - 2.2, easeInOutCubic(beatP));
      const driftX = rx - 2.2 + Math.sin(t * 0.7) * 0.35;
      // Water plane is at y = -0.05; slight immersion (-0.05 offset) with gentle river bobbing
      const driftY = -0.05 - 0.05 + Math.sin(t * 2.1) * 0.025;
      this.poseGlbActor(youngKael, driftX, driftY, driftZ, -0.65 + Math.sin(t * 0.5) * 0.18, 0, dt, t, true);
      this.poseGlbActor(bram, rx, -20, rz, 0, 0, dt, t, false);
      this.poseGlbActor(lin, rx, -20, rz, 0, 0, dt, t, false);

      // Oblique side medium-wide shot from near shore (no foot-frontal view, clear rock-free corridor!)
      const camP = easeInOutCubic(beatP);
      this.camDesiredPos.set(
        THREE.MathUtils.lerp(rx + 1.65, rx + 1.35, camP),
        THREE.MathUtils.lerp(0.92, 0.82, camP),
        THREE.MathUtils.lerp(rz - 6.2, rz - 3.4, camP)
      );
      this.camDesiredLook.set(driftX, 0.06, driftZ + 0.15);
      this.applySmoothCamera('river_drift', dt, camera, 5.2, 0, 48);
    } else if (beat.index === 1) {
      // Beat 1: Grounded shoreline rescue — Kael unobstructed in front, BOTH Bram & Lin behind on upland shore (+X)
      this.setAtmosphereMood('river_mist', dt, 0);
      blackoutAlpha = localT < 0.32 ? 1 - easeOutCubic(localT / 0.32) : 0;
      subtitleSpeaker = tr('npc_elder_bram_name');
      subtitleText = tr('cs_river_1');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'river');
      }

      const { youngKael, bram, lin } = this.riverActors;
      const kx = rx + 2.45;
      const ky = getRiverBankHeight(kx, rz) + 0.01;
      this.poseGlbActor(youngKael, kx, ky, rz, -0.35, 0, dt, t, true);

      const approachP = easeInOutCubic(Math.min(1, beatP / 0.42));
      const kneelP = THREE.MathUtils.clamp((beatP - 0.42) / 0.34, 0, 1);
      const kaelBodyX = kx + 0.25;
      const kaelBodyZ = rz;

      if (beatP >= 0.42) {
        this.fireCue(
          'river_rescue_kneel',
          () => {
            bram?.playCutsceneClip('kneel_tend', { loop: false, clampWhenFinished: true, fadeIn: 0.18 });
            lin?.playCutsceneClip('kneel_tend', { loop: false, clampWhenFinished: true, fadeIn: 0.18 });
          },
          true
        );
      }

      // Both rescuers stay strictly on the upland side (+X, behind Kael away from water-side camera!)
      const bx = THREE.MathUtils.lerp(rx + 8.5, rx + 3.85, approachP);
      const bz = THREE.MathUtils.lerp(rz + 2.6, rz + 0.75, approachP);
      const by = getRiverBankHeight(bx, bz);
      const bramYaw = Math.atan2(kaelBodyX - bx, kaelBodyZ - bz);
      this.poseGlbActor(bram, bx, by, bz, bramYaw, approachP < 0.96 ? 3.1 : 0, dt, t, true);

      const lx = THREE.MathUtils.lerp(rx + 8.8, rx + 4.15, approachP);
      const lz = THREE.MathUtils.lerp(rz - 0.5, rz - 0.75, approachP);
      const ly = getRiverBankHeight(lx, lz);
      const linYaw = Math.atan2(kaelBodyX - lx, kaelBodyZ - lz);
      this.poseGlbActor(lin, lx, ly, lz, linYaw, approachP < 0.96 ? 3.1 : 0, dt, t, true);

      if (this.riverLanternLight) {
        this.riverLanternLight.position.set(bx - 0.35, by + THREE.MathUtils.lerp(1.25, 0.75, kneelP), bz);
        this.riverLanternLight.intensity = 3.5 + Math.sin(t * 7.8) * 0.25 + Math.cos(t * 13.4) * 0.14;
      }

      const camP = easeInOutCubic(beatP);
      this.camDesiredPos.set(
        THREE.MathUtils.lerp(rx - 0.15, rx + 0.55, camP),
        THREE.MathUtils.lerp(1.05, 1.18, camP),
        THREE.MathUtils.lerp(rz - 4.6, rz - 2.8, camP)
      );
      this.camDesiredLook.set(rx + 2.95, ky + 0.45, rz + 0.05);
      this.applySmoothCamera('river_bank', dt, camera, 5.2, 0, 50);
    } else {
      // Beat 2: Mist fade + ~0.7s breathing pause -> heroic low angle on Kael beside poster!
      if (localT < 0.35) {
        blackoutAlpha = easeInOutCubic(localT / 0.35);
      } else if (localT < 0.85) {
        blackoutAlpha = 1 - easeOutCubic((localT - 0.35) / 0.5);
      } else {
        blackoutAlpha = 0;
      }

      if (localT >= 0.7) {
        subtitleSpeaker = tr('speaker_kael');
        subtitleText = tr('cs_river_2');
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, 'river');
        }
      }

      const posterPos = this.world.recruitmentPoster.position;
      const kx = posterPos.x + 1.45;
      const kz = posterPos.z + 1.45;
      const ky = this.world.getGroundHeight(kx, kz);

      if (localT >= 0.35) {
        this.fireCue(
          'river_back_to_village',
          () => {
            this.disposeRiverActors();
            this.disposeRiverDiorama();
            this.setAtmosphereMood('village', 0);
            this.audio.setMusicZone('village');
            this.player.stopCutsceneClip(0);
            this.player.root.position.set(kx, ky, kz);
            this.player.root.rotation.set(0, Math.PI - 0.35, 0);
            this.player.root.visible = true;
            this.player.setHelmVisible(true);
          },
          true
        );

        this.setAtmosphereMood('village', dt, 0);
        this.player.update({
          dt,
          elapsed: t,
          moveSpeedNormalized: 0,
          actualGroundSpeed: 0,
          turnLean: 0,
          landingSquash: 0,
          isGrounded: true,
          verticalVelocity: 0,
          actionState: 'idle',
          attackProgress: 0,
          comboStep: 1,
          isShadowAiming: false,
          hasAmbushBuff: false,
          isSprinting: false,
        });

        const camP = easeInOutCubic(beatP);
        this.camDesiredPos.set(
          THREE.MathUtils.lerp(posterPos.x + 0.25, posterPos.x + 0.65, camP),
          ky + THREE.MathUtils.lerp(1.15, 1.38, camP),
          THREE.MathUtils.lerp(posterPos.z + 4.1, posterPos.z + 3.35, camP)
        );
        this.camDesiredLook.set(posterPos.x + 1.35, ky + 1.35, posterPos.z + 1.2);
        this.applySmoothCamera('river_hero', dt, camera, 5.2, 0, 54);
      } else {
        this.setAtmosphereMood('river_mist', dt, 0);
      }
    }

    const progress = THREE.MathUtils.clamp((beat.index + beatP) / RIVER_BEATS.length, 0, 1);
    let done = false;
    if (this.isBeatComplete(beat)) {
      if (beat.index < RIVER_BEATS.length - 1) {
        const nextIdx = beat.index + 1;
        this.riverBeat = createBeatState(RIVER_BEATS[nextIdx]!, nextIdx);
      } else {
        done = true;
      }
    }
    if (done) {
      this.finishRiverFlashbackCleanup();
    }

    return {
      done,
      hud: {
        kind: 'river',
        subtitleSpeaker,
        subtitleText,
        showCabinetSlit: false,
        blackoutAlpha,
        lightningFlash: 0,
        progress: done ? 1 : progress,
      },
    };
  }

  public skipRiverFlashback(): void {
    this.audio.stopSpeech();
    this.finishRiverFlashbackCleanup();
  }

  private finishRiverFlashbackCleanup(): void {
    this.riverSessionToken += 1;
    this.audio.stopSpeech();
    this.disposeRiverActors();
    this.disposeRiverDiorama();
    this.resetCameraFov();
    this.player.stopCutsceneClip(0);
    this.player.setCutsceneMode(false);
    this.player.setSwordVisible(true);
    this.player.root.visible = true;
    this.player.setHelmVisible(true);
    this.setAtmosphereMood('village', 0);
    this.audio.setMusicZone('village');
  }

  // ---------------------------------------------------------------------------
  // FINALE CUTSCENE (Unchanged behavior before Sunhold's South Gate)
  // ---------------------------------------------------------------------------

  public startFinale(): void {
    this.finaleSessionToken += 1;
    this.finaleElapsed = 0;
    this.finaleBeat = createBeatState(FINALE_BEATS[0]!, 0);
    this.triggeredCues.clear();
    this.lastShotId = '';
    this.rainGroup.visible = false;
    this.emberGroup.visible = true;
    this.emberGroup.position.set(0, 12, 370);

    this.player.root.visible = true;
    this.player.setHelmVisible(true);
    this.player.setCutsceneMode(true);
    this.player.root.position.set(0, this.world.getGroundHeight(0, 422), 422);
    this.player.root.rotation.set(0, Math.PI, 0);

    this.setAtmosphereMood('city', 0);
    this.audio.setCombatActive(false);
    this.audio.setMusicZone('finale');
    this.audio.stopSpeech();
    void this.audio.preloadVoices(FINALE_VOICE_IDS);
  }

  public updateFinale(dt: number, camera: THREE.PerspectiveCamera): { done: boolean; hud: CutsceneHUDState } {
    this.lastCamera = camera;
    this.finaleElapsed += dt;
    this.finaleBeat.elapsed += dt;
    const t = this.finaleElapsed;
    const beat = this.finaleBeat;
    const spec = FINALE_BEATS[beat.index]!;
    const localT = beat.elapsed;
    const beatP = THREE.MathUtils.clamp(localT / Math.max(0.1, beat.targetDuration), 0, 1);

    this.setAtmosphereMood('city', dt);

    const kPos = this.player.root.position;
    this.player.update({
      dt,
      elapsed: t,
      moveSpeedNormalized: 0,
      actualGroundSpeed: 0,
      turnLean: 0,
      landingSquash: 0,
      isGrounded: true,
      verticalVelocity: 0,
      actionState: 'idle',
      attackProgress: 0,
      comboStep: 1,
      isShadowAiming: false,
      hasAmbushBuff: false,
      isSprinting: false,
    });

    this.emberGroup.position.set(0, 14, 370);
    for (const e of this.embers) {
      const cyc = (t * e.speed * 0.14 + e.phase) % 1;
      e.mesh.position.set(e.baseX * 1.4, e.baseY + cyc * 32, e.baseZ * 1.4);
    }

    const subtitleSpeaker = tr('speaker_narrator');
    let subtitleText = tr('cs_finale_1');
    let blackoutAlpha = 0;

    if (beat.index === 0) {
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'finale');
      }
      const p1 = easeInOutCubic(beatP);
      this.camDesiredPos.set(
        THREE.MathUtils.lerp(kPos.x - 2.4, kPos.x + 2.0, p1),
        kPos.y + THREE.MathUtils.lerp(1.85, 2.65, p1),
        THREE.MathUtils.lerp(kPos.z + 7.0, kPos.z + 3.0, p1)
      );
      this.camDesiredLook.set(0, THREE.MathUtils.lerp(8.5, 14.5, p1), 372);
      this.applySmoothCamera('fin_hero', dt, camera, 5.2);
    } else {
      subtitleText = tr('cs_finale_2');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'finale');
      }
      const eased = easeInOutCubic(beatP);
      this.camDesiredPos.set(
        THREE.MathUtils.lerp(kPos.x + 2.0, 14.0, eased),
        THREE.MathUtils.lerp(kPos.y + 2.65, 24.5, eased),
        THREE.MathUtils.lerp(kPos.z + 3.0, 396.0, eased)
      );
      this.camDesiredLook.set(0, THREE.MathUtils.lerp(14.5, 18.5, eased), THREE.MathUtils.lerp(372, 345, eased));
      this.applySmoothCamera('fin_gate', dt, camera, 4.5);
      const fadeStart = Math.max(0, beat.targetDuration - 1.4);
      blackoutAlpha = localT > fadeStart ? THREE.MathUtils.clamp((localT - fadeStart) / 1.4, 0, 1) : 0;
    }

    const progress = THREE.MathUtils.clamp((beat.index + beatP) / FINALE_BEATS.length, 0, 1);
    let done = false;
    if (this.isBeatComplete(beat)) {
      if (beat.index < FINALE_BEATS.length - 1) {
        const nextIdx = beat.index + 1;
        this.finaleBeat = createBeatState(FINALE_BEATS[nextIdx]!, nextIdx);
      } else {
        done = true;
      }
    }
    if (done) {
      this.finaleSessionToken += 1;
      this.audio.stopSpeech();
    }

    return {
      done,
      hud: {
        kind: 'finale',
        subtitleSpeaker,
        subtitleText,
        showCabinetSlit: false,
        blackoutAlpha,
        lightningFlash: 0,
        progress: done ? 1 : progress,
      },
    };
  }

  public skipFinale(): void {
    this.finaleSessionToken += 1;
    this.player.setCutsceneMode(false);
    this.audio.stopSpeech();
  }

  private disposeIntroActors(): void {
    for (const key of ['childKael', 'mother', 'father', 'intruderA', 'intruderB'] as const) {
      const rig = this.introActors[key];
      if (rig) {
        this.scene.remove(rig.wrapper);
        rig.dispose();
        this.introActors[key] = null;
      }
    }
  }

  private disposeRiverActors(): void {
    for (const key of ['youngKael', 'bram', 'lin'] as const) {
      const rig = this.riverActors[key];
      if (rig) {
        this.scene.remove(rig.wrapper);
        rig.dispose();
        this.riverActors[key] = null;
      }
    }
  }

  public dispose(): void {
    this.introSessionToken += 1;
    this.riverSessionToken += 1;
    this.finaleSessionToken += 1;
    this.audio.stopSpeech();
    this.player.stopCutsceneClip(0);
    this.player.setCutsceneMode(false);
    this.player.setSwordVisible(true);
    this.disposeIntroActors();
    this.disposeRiverActors();
    this.disposeNightmareDiorama();
    this.disposeRiverDiorama();
    this.removeIntroLightsAndFx();
    this.scene.remove(this.emberGroup);
    this.scene.remove(this.rainGroup);
  }
}
