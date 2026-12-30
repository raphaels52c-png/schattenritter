import * as THREE from 'three';
import { createAnimeToonMaterial, createOutlineMaterial } from './animeShaders';
import type { AudioManager, VoicePersona } from './audioManager';
import {
  createSculptedProfileGeometry,
  loadAnimatedNPCFromGLB,
  PlayerCharacterController,
  type AnimatedNPCRig,
  type GLBCutscenePose,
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
  { id: 'act3_assault', voiceId: 'voice_intro_5', persona: 'intruder', minDuration: 9.2, breathPause: 0.45 },
  { id: 'act3_search', voiceId: 'voice_intro_6', persona: 'intruder', minDuration: 6.8, breathPause: 0.35 },
  { id: 'act3_aftermath', voiceId: 'voice_intro_aftermath', persona: 'kael', minDuration: 6.5, breathPause: 0.5 },
  { id: 'act4_wake', voiceId: 'voice_intro_7', persona: 'kael', minDuration: 5.0, breathPause: 0.5 },
  { id: 'act5_rise', voiceId: 'voice_intro_8', persona: 'kael', minDuration: 4.5, breathPause: 0.55 },
];

const RIVER_BEATS: readonly CutsceneBeatSpec[] = [
  { id: 'river_drift', voiceId: 'voice_river_boot', persona: 'narrator', minDuration: 4.3, breathPause: 0.35 },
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
      if (mapTex) textures.add(mapTex);
    }
  });

  textures.forEach((tex) => tex.dispose());
  materials.forEach((mat) => mat.dispose());
  geometries.forEach((geo) => geo.dispose());
}

function createAssassinBlade(isHeavy: boolean): THREE.Group {
  const group = new THREE.Group();
  const gripMat = createAnimeToonMaterial({ color: 0x1c1518, roughness: 0.8 });
  const bladeMat = createAnimeToonMaterial({
    color: 0x9aa4b4,
    roughness: 0.28,
    rimColor: 0xffe4e6,
    rimStrength: 0.65,
  });
  const outlineMat = createOutlineMaterial(0x0c090e);

  const grip = new THREE.Mesh(
    createSculptedProfileGeometry(
      [
        { y: -0.14, rx: 0.02, rz: 0.02 },
        { y: 0.07, rx: 0.018, rz: 0.018 },
      ],
      7
    ),
    gripMat
  );
  const guard = new THREE.Mesh(new THREE.BoxGeometry(isHeavy ? 0.2 : 0.15, 0.028, 0.036), bladeMat);
  guard.position.y = 0.075;

  const bladeGeo = createSculptedProfileGeometry(
    [
      { y: 0.09, rx: isHeavy ? 0.04 : 0.028, rz: 0.01 },
      { y: 0.48, rx: isHeavy ? 0.036 : 0.025, rz: 0.009, oz: 0.022 },
      { y: isHeavy ? 0.94 : 0.78, rx: 0.024, rz: 0.007, oz: 0.055 },
      { y: isHeavy ? 1.1 : 0.92, rx: 0.003, rz: 0.002, oz: 0.085 },
    ],
    6
  );
  const blade = new THREE.Mesh(bladeGeo, bladeMat);
  const out = new THREE.Mesh(bladeGeo, outlineMat);
  out.scale.setScalar(1.05);
  blade.add(out);
  group.add(grip, guard, blade);
  return group;
}

function createRaiderHoodCloak(isHeavy: boolean): THREE.Group {
  const group = new THREE.Group();
  const cloakMat = createAnimeToonMaterial({
    color: isHeavy ? 0x121017 : 0x18141e,
    roughness: 0.94,
    side: THREE.DoubleSide,
  });
  const mantle = new THREE.Mesh(
    new THREE.ConeGeometry(isHeavy ? 0.42 : 0.36, isHeavy ? 1.15 : 1.02, 8, 1, true),
    cloakMat
  );
  mantle.position.set(0, 1.05, -0.05);
  mantle.scale.set(1.12, 1.0, 0.86);
  const hood = new THREE.Mesh(new THREE.SphereGeometry(isHeavy ? 0.21 : 0.19, 10, 8), cloakMat);
  hood.position.set(0, isHeavy ? 1.72 : 1.59, -0.02);
  hood.scale.set(0.95, 1.12, 1.08);
  group.add(mantle, hood);
  return group;
}

function createHandheldLantern(): THREE.Group {
  const group = new THREE.Group();
  const ironMat = createAnimeToonMaterial({ color: 0x26262e, roughness: 0.65 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });

  const bail = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.01, 6, 12, Math.PI), ironMat);
  bail.position.y = 0.02;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.06, 6), ironMat);
  cap.position.y = -0.04;
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 6), glowMat);
  core.position.y = -0.13;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.035, 6), ironMat);
  base.position.y = -0.21;

  group.add(bail, cap, core, base);
  return group;
}

function createRiverWaterTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0.0, '#0a1922');
  grad.addColorStop(0.38, '#132a36');
  grad.addColorStop(0.68, '#17313d');
  grad.addColorStop(1.0, '#0c1f29');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle muted wave ripples (no bright cyan speed streaks!)
  for (let i = 0; i < 40; i++) {
    const x = (i * 53 + 17) % 256;
    const y = (i * 61) % 256;
    const rx = 20 + (i % 4) * 10;
    const ry = 6 + (i % 3) * 4;
    const alpha = 0.08 + (i % 3) * 0.035;
    ctx.fillStyle = i % 2 === 0 ? `rgba(72, 108, 124, ${alpha})` : `rgba(28, 54, 66, ${alpha + 0.06})`;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1.5, 4.0);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRiverFoamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 256);

  for (let i = 0; i < 30; i++) {
    const cx = 64 + Math.sin(i * 1.9) * 26;
    const cy = (i * 27) % 256;
    const rx = 16 + (i % 4) * 7;
    const ry = 20 + (i % 3) * 10;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, ry);
    g.addColorStop(0, 'rgba(220, 232, 238, 0.42)');
    g.addColorStop(0.6, 'rgba(182, 204, 214, 0.14)');
    g.addColorStop(1, 'rgba(182, 204, 214, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 5);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGravelBankTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#383d3f';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 240; i++) {
    const x = (i * 71 + 19) % 256;
    const y = (i * 43 + 11) % 256;
    const r = 2 + (i % 5) * 1.8;
    const tone = 42 + (i % 6) * 7;
    ctx.fillStyle =
      i % 7 === 0 ? `rgb(${tone - 4}, ${tone + 6}, ${tone - 2})` : `rgb(${tone}, ${tone + 2}, ${tone + 4})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.2, r * 0.85, (i % 5) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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
  private nightmareDoorPivot: THREE.Group | null = null;
  private nightmareCabLeftPivot: THREE.Group | null = null;
  private nightmareCabRightPivot: THREE.Group | null = null;
  private nightmareBloodMat: THREE.MeshBasicMaterial | null = null;
  private readonly nightmareCabPos = new THREE.Vector3(NIGHTMARE_CENTER.x - 0.2, 0.08, NIGHTMARE_CENTER.z + 2.74);
  private readonly nightmareHearthPos = new THREE.Vector3(NIGHTMARE_CENTER.x + 2.95, 1.15, NIGHTMARE_CENTER.z - 0.35);

  // Isolated River Rescue Diorama (created on startRiverFlashback, fully disposed on cleanup!)
  private riverGroup: THREE.Group | null = null;
  private riverWaterTex: THREE.CanvasTexture | null = null;
  private riverFoamTex: THREE.CanvasTexture | null = null;
  private riverLanternLight: THREE.PointLight | null = null;
  private riverMoonLight: THREE.PointLight | null = null;

  // Temporary cutscene lights (strictly limited to intro, removed on cleanup!)
  private hearthLight: THREE.PointLight | null = null;
  private stormDoorLight: THREE.PointLight | null = null;
  private lanternLight: THREE.PointLight | null = null;

  // Temporary 3D blade flash & wood splinter FX inside nightmare cottage
  private cutsceneFxGroup: THREE.Group | null = null;
  private bladeFlashMesh: THREE.Mesh | null = null;
  private bladeFlashMat: THREE.MeshBasicMaterial | null = null;
  private bladeSparks: { mesh: THREE.Mesh; vel: THREE.Vector3 }[] = [];
  private bladeBurstAge = 999;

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
      const ox = ((i * 37) % 26) - 13;
      const oy = (i * 0.43) % 11;
      const oz = ((i * 43) % 26) - 13;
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

    const groundMat = createAnimeToonMaterial({ color: 0x2c3629, roughness: 0.96, side: THREE.DoubleSide });
    const hillMat = createAnimeToonMaterial({ color: 0x222b23, roughness: 0.96 });
    const trunkMat = createAnimeToonMaterial({ color: 0x3b2c22, roughness: 0.94 });
    const pineMat = createAnimeToonMaterial({ color: 0x1a2c24, roughness: 0.92 });
    const woodMat = createAnimeToonMaterial({ color: 0x6b5038, roughness: 0.9, side: THREE.DoubleSide });
    const darkTimberMat = createAnimeToonMaterial({ color: 0x3d2d20, roughness: 0.92, side: THREE.DoubleSide });
    const roofMat = createAnimeToonMaterial({ color: 0x2a211c, roughness: 0.94, side: THREE.DoubleSide });
    const stoneMat = createAnimeToonMaterial({ color: 0x52525b, roughness: 0.92 });
    const ironMat = createAnimeToonMaterial({ color: 0x27272e, roughness: 0.72 });
    const rugMat = createAnimeToonMaterial({ color: 0x5f2726, roughness: 0.95 });
    const quiltMat = createAnimeToonMaterial({ color: 0x4d2c31, roughness: 0.94 });
    const candleMat = createAnimeToonMaterial({ color: 0xeadec6, roughness: 0.85 });
    const flameOuterMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
    const flameInnerMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    // 1. Dark valley ground
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(110, 110), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(nx, 0, nz);
    ground.receiveShadow = true;
    root.add(ground);

    // 2. Surrounding hill mounds
    const hillGeo = new THREE.ConeGeometry(1, 1, 7);
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + 0.15;
      const dist = 34 + (i % 3) * 8;
      const mound = new THREE.Mesh(hillGeo, hillMat);
      const radius = 14 + (i % 4) * 3.5;
      const height = 9 + (i % 3) * 5;
      mound.scale.set(radius, height, radius);
      mound.position.set(nx + Math.cos(ang) * dist, height * 0.42, nz + Math.sin(ang) * dist);
      root.add(mound);
    }

    // 3. Dark valley pine ring (keep front yard & treeline approach corridor open!)
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 2.8, 6);
    const coneLowGeo = new THREE.ConeGeometry(2.15, 4.4, 6);
    const coneHighGeo = new THREE.ConeGeometry(1.55, 3.6, 6);
    for (let i = 0; i < 38; i++) {
      const ang = (i / 38) * Math.PI * 2 + Math.sin(i * 3.1) * 0.08;
      const dist = 13.5 + ((i * 7) % 19);
      const tx = nx + Math.cos(ang) * dist;
      const tz = nz + Math.sin(ang) * dist;
      if (Math.hypot(tx - nx, tz - nz) < 11.2) continue;
      if (Math.abs(tx - nx) < 5.2 && tz >= nz - 18 && tz <= nz - 4) continue;
      const sc = 0.85 + (i % 4) * 0.22;
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 1.4;
      const tier1 = new THREE.Mesh(coneLowGeo, pineMat);
      tier1.position.y = 3.9;
      const tier2 = new THREE.Mesh(coneHighGeo, pineMat);
      tier2.position.y = 6.2;
      tree.add(trunk, tier1, tier2);
      tree.position.set(tx, 0, tz);
      tree.scale.setScalar(sc);
      tree.rotation.y = i * 1.1;
      root.add(tree);
    }

    // 4. Lightweight cottage shell (8.4 x 3.6 x 7.2) with north doorway opening (2.3 x 2.6)
    const floor = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.16, 7.2), woodMat);
    floor.position.set(nx, 0.0, nz);
    floor.receiveShadow = true;
    root.add(floor);

    const stoop = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.08, 1.6), darkTimberMat);
    stoop.position.set(nx, 0.04, nz - 4.2);
    root.add(stoop);

    // West, East, South walls
    const westWall = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.6, 7.2), woodMat);
    westWall.position.set(nx - 4.1, 1.88, nz);
    const eastWall = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.6, 7.2), woodMat);
    eastWall.position.set(nx + 4.1, 1.88, nz);
    const southWall = new THREE.Mesh(new THREE.BoxGeometry(8.48, 3.6, 0.28), woodMat);
    southWall.position.set(nx, 1.88, nz + 3.55);
    // North wall left/right + lintel around door opening (-1.15 .. +1.15, top 2.68)
    const northWallL = new THREE.Mesh(new THREE.BoxGeometry(3.05, 3.6, 0.28), woodMat);
    northWallL.position.set(nx - 2.68, 1.88, nz - 3.55);
    const northWallR = new THREE.Mesh(new THREE.BoxGeometry(3.05, 3.6, 0.28), woodMat);
    northWallR.position.set(nx + 2.68, 1.88, nz - 3.55);
    const northLintel = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.02, 0.3), darkTimberMat);
    northLintel.position.set(nx, 3.17, nz - 3.55);
    root.add(westWall, eastWall, southWall, northWallL, northWallR, northLintel);

    // Corner beams for silhouette framing
    for (const sx of [-4.08, 4.08]) {
      for (const sz of [-3.52, 3.52]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.7, 0.32), darkTimberMat);
        beam.position.set(nx + sx, 1.9, nz + sz);
        root.add(beam);
      }
    }

    // Properly constructed solid ceiling + triangular gables + pitched roof (zero winding/skew artifacts!)
    const ceilingSlab = new THREE.Mesh(new THREE.BoxGeometry(8.25, 0.14, 7.1), darkTimberMat);
    ceilingSlab.position.set(nx, 3.62, nz);
    root.add(ceilingSlab);

    const gableShape = new THREE.Shape();
    gableShape.moveTo(-4.25, 0);
    gableShape.lineTo(4.25, 0);
    gableShape.lineTo(0, 2.05);
    gableShape.closePath();
    const gableGeo = new THREE.ShapeGeometry(gableShape);
    const gableN = new THREE.Mesh(gableGeo, darkTimberMat);
    gableN.position.set(nx, 3.65, nz - 3.55);
    const gableS = new THREE.Mesh(gableGeo, darkTimberMat);
    gableS.position.set(nx, 3.65, nz + 3.55);
    root.add(gableN, gableS);

    const roofPitch = Math.atan2(2.05, 4.2);
    const roofL = new THREE.Mesh(new THREE.BoxGeometry(4.95, 0.22, 8.2), roofMat);
    roofL.position.set(nx - 2.15, 4.68, nz);
    roofL.rotation.z = roofPitch;
    const roofR = new THREE.Mesh(new THREE.BoxGeometry(4.95, 0.22, 8.2), roofMat);
    roofR.position.set(nx + 2.15, 4.68, nz);
    roofR.rotation.z = -roofPitch;
    const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 8.3), darkTimberMat);
    ridgeBeam.position.set(nx, 5.7, nz);
    root.add(roofL, roofR, ridgeBeam);

    // Hinged cottage door (opens inward toward +Z)
    const doorPivot = new THREE.Group();
    doorPivot.position.set(nx - 1.14, 0.08, nz - 3.4);
    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(2.26, 2.55, 0.1), darkTimberMat);
    doorLeaf.position.set(1.13, 1.275, -0.05);
    doorPivot.add(doorLeaf);
    for (const barY of [0.55, 1.95]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.12, 0.13), ironMat);
      strap.position.set(1.13, barY, -0.05);
      doorPivot.add(strap);
    }
    root.add(doorPivot);
    this.nightmareDoorPivot = doorPivot;

    // South-wall double-door wooden cabinet (clear view toward center & north door!)
    const cabPos = this.nightmareCabPos;
    const cabW = 1.48;
    const cabH = 2.1;
    const cabD = 0.9;
    const cabBack = new THREE.Mesh(new THREE.BoxGeometry(cabW, cabH, 0.1), darkTimberMat);
    cabBack.position.set(cabPos.x, cabPos.y + cabH / 2, cabPos.z + cabD / 2 - 0.04);
    const cabTop = new THREE.Mesh(new THREE.BoxGeometry(cabW + 0.08, 0.12, cabD + 0.06), darkTimberMat);
    cabTop.position.set(cabPos.x, cabPos.y + cabH, cabPos.z);
    const cabBase = new THREE.Mesh(new THREE.BoxGeometry(cabW, 0.08, cabD), darkTimberMat);
    cabBase.position.set(cabPos.x, cabPos.y + 0.04, cabPos.z);
    root.add(cabBack, cabTop, cabBase);
    for (const s of [-1, 1]) {
      const cabSide = new THREE.Mesh(new THREE.BoxGeometry(0.1, cabH, cabD), darkTimberMat);
      cabSide.position.set(cabPos.x + s * (cabW / 2 - 0.05), cabPos.y + cabH / 2, cabPos.z);
      root.add(cabSide);
    }

    const cabLeftPivot = new THREE.Group();
    cabLeftPivot.position.set(cabPos.x - 0.66, cabPos.y, cabPos.z - cabD / 2 + 0.04);
    const cabDoorL = new THREE.Mesh(new THREE.BoxGeometry(0.65, cabH - 0.14, 0.08), woodMat);
    cabDoorL.position.set(0.325, cabH / 2, 0);
    const cabHandleL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.11), ironMat);
    cabHandleL.position.set(0.58, 1.05, -0.02);
    cabLeftPivot.add(cabDoorL, cabHandleL);
    root.add(cabLeftPivot);
    this.nightmareCabLeftPivot = cabLeftPivot;

    const cabRightPivot = new THREE.Group();
    cabRightPivot.position.set(cabPos.x + 0.66, cabPos.y, cabPos.z - cabD / 2 + 0.04);
    const cabDoorR = new THREE.Mesh(new THREE.BoxGeometry(0.65, cabH - 0.14, 0.08), woodMat);
    cabDoorR.position.set(-0.325, cabH / 2, 0);
    const cabHandleR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.11), ironMat);
    cabHandleR.position.set(-0.58, 1.05, -0.02);
    cabRightPivot.add(cabDoorR, cabHandleR);
    root.add(cabRightPivot);
    this.nightmareCabRightPivot = cabRightPivot;

    // Stone hearth on East wall
    const hearthBase = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.24, 1.95), stoneMat);
    hearthBase.position.set(nx + 3.48, 0.2, nz - 0.35);
    const hearthHood = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.5, 1.65), stoneMat);
    hearthHood.position.set(nx + 3.58, 2.45, nz - 0.35);
    for (const zSide of [-0.68, 0.68]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.15, 0.36), stoneMat);
      pillar.position.set(nx + 3.55, 0.82, nz - 0.35 + zSide);
      root.add(pillar);
    }
    const fireOuter = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.65, 6), flameOuterMat);
    fireOuter.position.set(nx + 3.38, 0.62, nz - 0.35);
    const fireInner = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.42, 6), flameInnerMat);
    fireInner.position.set(nx + 3.36, 0.56, nz - 0.35);
    root.add(hearthBase, hearthHood, fireOuter, fireInner);

    // Simple silhouette props: center rug, West table + candle, SE bed
    const rug = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.025, 2.6), rugMat);
    rug.position.set(nx, 0.095, nz - 0.25);
    const tableTop = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.1, 1.75), woodMat);
    tableTop.position.set(nx - 2.95, 0.86, nz - 0.45);
    root.add(rug, tableTop);
    for (const lx of [-0.4, 0.4]) {
      for (const lz of [-0.72, 0.72]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.76, 0.09), darkTimberMat);
        leg.position.set(nx - 2.95 + lx, 0.46, nz - 0.45 + lz);
        root.add(leg);
      }
    }
    const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.18, 7), candleMat);
    candle.position.set(nx - 2.85, 1.0, nz - 0.4);
    const candleFlame = new THREE.Mesh(new THREE.OctahedronGeometry(0.05, 0), flameInnerMat);
    candleFlame.position.set(nx - 2.85, 1.13, nz - 0.4);
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.36, 2.1), darkTimberMat);
    bed.position.set(nx + 2.65, 0.26, nz + 2.2);
    const quilt = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.14, 1.9), quiltMat);
    quilt.position.set(nx + 2.65, 0.48, nz + 2.2);
    root.add(candle, candleFlame, bed, quilt);

    // Subtle dark burgundy floor pools beneath parents (faded in only after collapse — no bright red!)
    const bloodMat = new THREE.MeshBasicMaterial({
      color: 0x3a0b10,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const poolA = new THREE.Mesh(new THREE.CircleGeometry(0.68, 18), bloodMat);
    poolA.rotation.x = -Math.PI / 2;
    poolA.position.set(nx + 0.62, 0.105, nz - 0.85);
    poolA.scale.set(1.18, 0.88, 1);
    const poolB = new THREE.Mesh(new THREE.CircleGeometry(0.62, 18), bloodMat);
    poolB.rotation.x = -Math.PI / 2;
    poolB.position.set(nx - 0.62, 0.105, nz - 0.72);
    poolB.scale.set(0.95, 1.2, 1);
    root.add(poolA, poolB);
    this.nightmareBloodMat = bloodMat;

    this.nightmareGroup = root;
    this.scene.add(root);
  }

  private setNightmareDoorAngle(rad: number): void {
    if (this.nightmareDoorPivot) this.nightmareDoorPivot.rotation.y = rad;
  }

  private setNightmareCabinetOpen(leftRad: number, rightRad: number): void {
    if (this.nightmareCabLeftPivot) this.nightmareCabLeftPivot.rotation.y = leftRad;
    if (this.nightmareCabRightPivot) this.nightmareCabRightPivot.rotation.y = rightRad;
  }

  private disposeNightmareDiorama(): void {
    if (!this.nightmareGroup) return;
    this.scene.remove(this.nightmareGroup);
    disposeObjectTree(this.nightmareGroup);
    this.nightmareGroup = null;
    this.nightmareDoorPivot = null;
    this.nightmareCabLeftPivot = null;
    this.nightmareCabRightPivot = null;
    this.nightmareBloodMat = null;
  }

  // ---------------------------------------------------------------------------
  // ISOLATED RIVER RESCUE DIORAMA (-400, 0, 1600) — SCULPTED SOLID TERRAIN!
  // ---------------------------------------------------------------------------

  private buildRiverDiorama(): void {
    this.disposeRiverDiorama();
    const rx = RIVER_CENTER.x;
    const rz = RIVER_CENTER.z;
    const root = new THREE.Group();

    const waterTex = createRiverWaterTexture();
    const foamTex = createRiverFoamTexture();
    const gravelTex = createGravelBankTexture();
    this.riverWaterTex = waterTex;
    this.riverFoamTex = foamTex;

    const waterMat = new THREE.MeshBasicMaterial({ map: waterTex, side: THREE.DoubleSide });
    const foamMat = new THREE.MeshBasicMaterial({
      map: foamTex,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const bankMat = createAnimeToonMaterial({
      color: 0xffffff,
      map: gravelTex,
      roughness: 0.96,
      side: THREE.DoubleSide,
    });
    const rockMat = createAnimeToonMaterial({ color: 0x3b434d, roughness: 0.92 });
    const reedMat = createAnimeToonMaterial({ color: 0x3c4d3a, roughness: 0.94 });
    const trunkMat = createAnimeToonMaterial({ color: 0x30251e, roughness: 0.95 });
    const pineMat = createAnimeToonMaterial({ color: 0x162428, roughness: 0.92 });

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

    // 2. Dark muted flowing river surface at y = -0.05
    const riverPlane = new THREE.Mesh(new THREE.PlaneGeometry(18, 90), waterMat);
    riverPlane.rotation.x = -Math.PI / 2;
    riverPlane.position.set(rx - 4.8, -0.05, rz);
    root.add(riverPlane);

    // 3. Subtle foaming edge right along the east wet gravel shore
    const foamPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 84), foamMat);
    foamPlane.rotation.x = -Math.PI / 2;
    foamPlane.position.set(rx + 2.05, -0.02, rz);
    root.add(foamPlane);

    // 4. Wet river boulders (embedded slightly -0.08 so ZERO floating!)
    const rockGeo = new THREE.DodecahedronGeometry(0.45, 0);
    for (let i = 0; i < 24; i++) {
      const isStream = i < 6;
      const px = isStream
        ? rx - 6.2 + (i % 3) * 2.5 + Math.sin(i * 1.8) * 0.4
        : rx + 1.8 + (i % 5) * 1.15 + Math.sin(i * 2.1) * 0.35;
      const pz = isStream ? rz - 10 + i * 3.1 : rz - 18 + (i - 6) * 2.1;
      const s = isStream ? 0.85 + (i % 3) * 0.3 : 0.55 + (i % 4) * 0.25;
      const baseY = isStream ? -0.06 : getRiverBankHeight(px, pz) - 0.08;
      const rock = new THREE.Mesh(rockGeo, rockMat);
      rock.scale.set(s * 1.25, s * 0.65, s);
      rock.position.set(px, baseY + s * 0.22, pz);
      rock.rotation.set(i * 0.4, i * 1.1, i * 0.2);
      root.add(rock);
    }

    // 5. Reed stalks grounded along shoreline edge
    const reedGeo = new THREE.CylinderGeometry(0.02, 0.032, 1.35, 5);
    for (let i = 0; i < 24; i++) {
      const px = rx + 2.0 + Math.sin(i * 1.7) * 0.45;
      const pz = rz - 14 + i * 1.25;
      const gy = getRiverBankHeight(px, pz);
      const reed = new THREE.Mesh(reedGeo, reedMat);
      reed.position.set(px, gy + 0.52, pz);
      reed.rotation.z = Math.sin(i * 2.3) * 0.16;
      reed.rotation.x = Math.cos(i * 1.9) * 0.12;
      root.add(reed);
    }

    // 6. Dark pines grounded cleanly on BOTH east bank and far west bank
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 2.8, 6);
    const coneLowGeo = new THREE.ConeGeometry(2.1, 4.3, 6);
    const coneHighGeo = new THREE.ConeGeometry(1.5, 3.5, 6);
    for (let i = 0; i < 34; i++) {
      const isFar = i >= 22;
      const tx = isFar ? rx - 14.5 - ((i * 3) % 7) : rx + 7.2 + ((i * 5) % 14);
      const tz = isFar ? rz - 18 + (i - 22) * 3.4 : rz - 20 + i * 1.9;
      if (!isFar && Math.hypot(tx - (rx + 6.5), tz - rz) < 3.4) continue;
      const gy = getRiverBankHeight(tx, tz) - 0.15;
      const sc = isFar ? 1.15 + (i % 3) * 0.2 : 0.88 + (i % 4) * 0.2;
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 1.4;
      const t1 = new THREE.Mesh(coneLowGeo, pineMat);
      t1.position.y = 3.8;
      const t2 = new THREE.Mesh(coneHighGeo, pineMat);
      t2.position.y = 6.1;
      tree.add(trunk, t1, t2);
      tree.position.set(tx, gy, tz);
      tree.scale.setScalar(sc);
      tree.rotation.y = i * 0.9;
      root.add(tree);
    }

    this.riverMoonLight = new THREE.PointLight(0x8ec5fc, 1.9, 26, 1.3);
    this.riverMoonLight.position.set(rx - 3.5, 5.2, rz - 2.0);
    this.scene.add(this.riverMoonLight);

    this.riverLanternLight = new THREE.PointLight(0xffb454, 3.4, 12.5, 1.35);
    this.riverLanternLight.position.set(rx + 6.2, 1.6, rz + 2.4);
    this.scene.add(this.riverLanternLight);

    this.riverGroup = root;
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
    this.riverWaterTex?.dispose();
    this.riverWaterTex = null;
    this.riverFoamTex?.dispose();
    this.riverFoamTex = null;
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
      this.lanternLight = new THREE.PointLight(0xffaa55, 0, 9.0, 1.5);
      this.lanternLight.position.copy(this.world.kaelHut.lanternPos);
      this.scene.add(this.lanternLight);
    }

    if (!this.cutsceneFxGroup) {
      const fxGroup = new THREE.Group();
      this.bladeFlashMat = new THREE.MeshBasicMaterial({
        color: 0xf8fafc,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flashGeo = new THREE.RingGeometry(0.45, 1.15, 18, 1, -0.45, Math.PI * 0.92);
      this.bladeFlashMesh = new THREE.Mesh(flashGeo, this.bladeFlashMat);
      this.bladeFlashMesh.visible = false;
      fxGroup.add(this.bladeFlashMesh);

      const sparkGeo = new THREE.OctahedronGeometry(0.055, 0);
      const sparkMat = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.bladeSparks = [];
      for (let i = 0; i < 14; i++) {
        const mesh = new THREE.Mesh(sparkGeo, sparkMat);
        mesh.visible = false;
        fxGroup.add(mesh);
        this.bladeSparks.push({ mesh, vel: new THREE.Vector3() });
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
      this.bladeFlashMesh?.geometry.dispose();
      this.bladeFlashMat?.dispose();
      if (this.bladeSparks.length > 0) {
        this.bladeSparks[0].mesh.geometry.dispose();
        (this.bladeSparks[0].mesh.material as THREE.Material).dispose();
      }
      this.bladeSparks = [];
      this.bladeFlashMesh = null;
      this.bladeFlashMat = null;
      this.cutsceneFxGroup = null;
    }
  }

  private triggerBladeBurst(worldPos: THREE.Vector3, tiltZ = 0.55, isWoodSplinters = false): void {
    if (!this.cutsceneFxGroup || !this.bladeFlashMesh || !this.bladeFlashMat) return;
    this.bladeBurstAge = 0;
    this.bladeFlashMesh.position.copy(worldPos);
    this.bladeFlashMesh.rotation.set(0.28, 0.2, tiltZ);
    this.bladeFlashMesh.scale.setScalar(isWoodSplinters ? 0.45 : 0.8);
    this.bladeFlashMesh.visible = !isWoodSplinters;
    this.bladeFlashMat.opacity = isWoodSplinters ? 0 : 0.9;

    if (this.bladeSparks.length > 0) {
      const mat = this.bladeSparks[0].mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(isWoodSplinters ? 0x8b6239 : 0xfef08a);
    }

    for (let i = 0; i < this.bladeSparks.length; i++) {
      const sp = this.bladeSparks[i];
      sp.mesh.position.copy(worldPos);
      sp.mesh.visible = true;
      sp.mesh.scale.setScalar(isWoodSplinters ? 1.35 : 1.0);
      const ang = (i / this.bladeSparks.length) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 2.0 + Math.random() * 2.8;
      sp.vel.set(Math.cos(ang) * spd * (isWoodSplinters ? 0.65 : 1), 1.2 + Math.random() * 2.4, isWoodSplinters ? 2.4 + Math.random() * 2.2 : Math.sin(ang) * spd);
    }
  }

  private updateBladeBurst(dt: number): void {
    if (!this.bladeFlashMesh || !this.bladeFlashMat || this.bladeBurstAge > 0.48) return;
    this.bladeBurstAge += dt;
    const p = THREE.MathUtils.clamp(this.bladeBurstAge / 0.38, 0, 1);
    this.bladeFlashMesh.scale.setScalar(0.8 + p * 0.85);
    this.bladeFlashMesh.rotation.z += dt * 4.5;
    this.bladeFlashMat.opacity = Math.min(this.bladeFlashMat.opacity, (1 - p) * 0.9);
    if (p >= 1) this.bladeFlashMesh.visible = false;

    for (const sp of this.bladeSparks) {
      sp.vel.y -= 9.5 * dt;
      sp.mesh.position.addScaledVector(sp.vel, dt);
      sp.mesh.scale.setScalar(Math.max(0.01, 1 - p));
      if (p >= 1) sp.mesh.visible = false;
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
    visible = true,
    cutscenePose: GLBCutscenePose = 'none',
    cutscenePoseProgress = 0
  ): void {
    if (!rig) return;
    rig.wrapper.visible = visible;
    if (!visible) return;
    rig.wrapper.position.set(x, y, z);
    rig.wrapper.rotation.y = yaw;
    rig.setCutscenePose(cutscenePose, cutscenePoseProgress, elapsed);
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
    this.player.setCutsceneBodyTilt(0, 0);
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
        clothingTintHex: 0x141218,
        tintStrength: 0.78,
        rimRole: 'npc',
      }),
      loadAnimatedNPCFromGLB('assets/models/npc_villager_male_animated.glb', {
        baseHeight: 1.8,
        scaleMultiplier: 1.78 / 1.8,
        clothingTintHex: 0x1a1720,
        tintStrength: 0.76,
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
        for (const [rig, heavy] of [
          [intruderA, true],
          [intruderB, false],
        ] as [AnimatedNPCRig | null, boolean][]) {
          if (!rig) continue;
          const cloak = createRaiderHoodCloak(heavy);
          rig.wrapper.add(cloak);
          const sword = createAssassinBlade(heavy);
          sword.position.set(0.01, 0.08, 0.03);
          sword.rotation.set(0.18, 0, -Math.PI * 0.48);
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

    if (!this.introActorsReady && this.introLoadingStarted) {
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
      // Beat 3: Clean CUT inside! Kael hides deep in cabinet (zero hand clipping!), parents brace closed door
      this.rainGroup.visible = true;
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
        this.setNightmareCabinetOpen(1.42, -1.42);
      } else {
        const closeP = easeInOutCubic(Math.min(1, (beatP - 0.36) / 0.2));
        const ang = THREE.MathUtils.lerp(1.42, 0.72, closeP);
        this.setNightmareCabinetOpen(ang, -ang);
      }

      const doorCloseP = THREE.MathUtils.clamp((beatP - 0.25) / 0.22, 0, 1);
      this.setNightmareDoorAngle(THREE.MathUtils.lerp(-1.46, 0, easeInOutCubic(doorCloseP)));

      // From p >= 0.52 both parents rush to the closed door & brace against heavy thuds!
      if (beatP < 0.52) {
        this.poseGlbActor(mother, nx - 0.85, 0.08, nz - 0.35, 0.25, 0, dt, t, true);
        this.poseGlbActor(father, nx + 0.75, 0.08, nz + 0.85, 0.55, 0, dt, t, true);
      } else {
        const rushP = easeInOutCubic(Math.min(1, (beatP - 0.52) / 0.2));
        const mz = THREE.MathUtils.lerp(nz - 0.35, nz - 2.95, rushP);
        const fz = THREE.MathUtils.lerp(nz + 0.85, nz - 2.95, rushP);
        const isBracing = rushP >= 0.92;
        this.poseGlbActor(mother, nx - 0.48, 0.08, mz, Math.PI, isBracing ? 0 : 3.2, dt, t, true, isBracing ? 'brace_door' : 'none', 1);
        this.poseGlbActor(father, nx + 0.52, 0.08, fz, Math.PI, isBracing ? 0 : 3.4, dt, t, true, isBracing ? 'brace_door' : 'none', 1);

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

      this.camDesiredPos.set(nx + 1.3, 1.36, nz + 0.55);
      this.camDesiredLook.set(
        THREE.MathUtils.lerp(cab.x, nx, smooth01(0.45, 0.75, beatP)),
        1.12,
        THREE.MathUtils.lerp(cab.z - 0.2, nz - 2.4, smooth01(0.45, 0.75, beatP))
      );
      this.applySmoothCamera('act2_hide', dt, camera, 5.5, -0.025, 54);
    } else if (beat.index === 4 || beat.index === 5 || beat.index === 6) {
      // Beats 4-6: Wider readable cabinet POV (~38% open center view, doors ajar at ±0.72 rad)
      showCabinetSlit = true;
      this.rainGroup.visible = true;
      this.setNightmareCabinetOpen(0.72, -0.72);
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
      let slitZ = cab.z - 0.34;

      if (beat.index === 4) {
        // Beat 4: Parents hold closed door against muffled blows; Kael whispers
        subtitleSpeaker = tr('speaker_kael_whisper');
        subtitleText = tr('cs_intro_4');
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
        }
        this.setNightmareDoorAngle(0);
        this.poseGlbActor(mother, nx - 0.48, 0.08, nz - 2.95, Math.PI, 0, dt, t, true, 'brace_door', 1);
        this.poseGlbActor(father, nx + 0.52, 0.08, nz - 2.95, Math.PI, 0, dt, t, true, 'brace_door', 1);
        this.poseGlbActor(intruderA, nx, -20, nz, 0, 0, dt, t, false);
        this.poseGlbActor(intruderB, nx, -20, nz, 0, 0, dt, t, false);
      } else if (beat.index === 5) {
        // Beat 5: Door smashes open (0.35s) -> tense confrontation -> deliberate slashes -> dark pools fade in
        subtitleSpeaker = tr('speaker_intruder');
        subtitleText = tr('cs_intro_5');
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
        }

        if (localT < 0.35) {
          this.setNightmareDoorAngle(0);
          this.poseGlbActor(mother, nx - 0.48, 0.08, nz - 2.95, Math.PI, 0, dt, t, true, 'brace_door', 1);
          this.poseGlbActor(father, nx + 0.52, 0.08, nz - 2.95, Math.PI, 0, dt, t, true, 'brace_door', 1);
        } else {
          this.fireCue('act3_smash', () => {
            this.lightningFlash = 0.65;
            this.shakeIntensity = 0.28;
            this.audio.playDoorSmash();
            this.audio.playThunderCrack();
            this.triggerBladeBurst(new THREE.Vector3(nx, 1.35, nz - 3.35), 0.2, true);
          });
          const openP = THREE.MathUtils.clamp((localT - 0.35) / 0.48, 0, 1);
          const openAngle = -1.62 * easeOutCubic(openP) + 0.14 * smooth01(0.62, 1.0, openP);
          this.setNightmareDoorAngle(openAngle);

          // Step-in & tense confrontation (0.4s..3.2s)
          const confrontP = easeInOutCubic(THREE.MathUtils.clamp((localT - 0.45) / 2.2, 0, 1));
          const mZ = THREE.MathUtils.lerp(nz - 2.95, nz - 0.72, smooth01(0.35, 1.4, localT));
          const fZ = THREE.MathUtils.lerp(nz - 2.95, nz - 0.85, smooth01(0.35, 1.4, localT));

          const ax = nx + THREE.MathUtils.lerp(-0.2, 0.16, confrontP);
          const az = THREE.MathUtils.lerp(nz - 3.8, nz - 1.65, confrontP);
          const bx = nx + THREE.MathUtils.lerp(0.5, -0.28, confrontP);
          const bz = THREE.MathUtils.lerp(nz - 4.5, nz - 1.58, confrontP);

          if (localT >= 4.2) {
            this.fireCue('act3_clash1', () => {
              this.lightningFlash = 0.55;
              this.shakeIntensity = 0.22;
              this.audio.playBladeClash();
              this.triggerBladeBurst(new THREE.Vector3(nx + 0.45, 1.18, nz - 0.9), 0.45, false);
            });
          }
          if (localT >= 5.8) {
            this.fireCue('act3_clash2', () => {
              this.lightningFlash = 0.5;
              this.shakeIntensity = 0.22;
              this.audio.playBladeClash();
              this.triggerBladeBurst(new THREE.Vector3(nx - 0.48, 1.14, nz - 0.8), -0.52, false);
            });
          }

          const punch1 = localT >= 4.15 && localT < 4.55 ? 1 - Math.abs(localT - 4.35) / 0.2 : 0;
          const punch2 = localT >= 5.75 && localT < 6.15 ? 1 - Math.abs(localT - 5.95) / 0.2 : 0;
          slitFov = 56 - Math.max(0, Math.max(punch1, punch2)) * 5;

          const strikeA = THREE.MathUtils.clamp((localT - 3.7) / 0.95, 0, 1);
          const strikeB = THREE.MathUtils.clamp((localT - 5.3) / 0.95, 0, 1);
          const fatherFallP = localT >= 4.2 ? THREE.MathUtils.clamp((localT - 4.2) / 1.1, 0, 1) : 0;
          const motherFallP = localT >= 5.8 ? THREE.MathUtils.clamp((localT - 5.8) / 1.1, 0, 1) : 0;

          if (this.nightmareBloodMat) {
            this.nightmareBloodMat.opacity = smooth01(4.8, 7.6, localT) * 0.68;
          }

          this.poseGlbActor(
            intruderA,
            ax,
            0.08,
            az,
            0.2,
            confrontP < 0.95 ? 2.8 : 0,
            dt,
            t,
            true,
            localT >= 3.7 && localT < 4.9 ? 'attack_slash' : 'none',
            strikeA
          );
          this.poseGlbActor(
            intruderB,
            bx,
            0.08,
            bz,
            -0.2,
            confrontP < 0.95 ? 2.8 : 0,
            dt,
            t,
            true,
            localT >= 5.3 && localT < 6.5 ? 'attack_slash' : 'none',
            strikeB
          );
          this.poseGlbActor(
            father,
            nx + 0.62,
            0.08,
            fZ,
            Math.PI,
            0,
            dt,
            t,
            true,
            localT >= 4.2 ? 'fall_down' : 'none',
            fatherFallP
          );
          this.poseGlbActor(
            mother,
            nx - 0.62,
            0.08,
            mZ,
            Math.PI,
            0,
            dt,
            t,
            true,
            localT >= 5.8 ? 'fall_down' : 'none',
            motherFallP
          );
        }
      } else {
        // Beat 6: Raiders scan room, stalk near cabinet, then depart into the storm
        subtitleSpeaker = tr('speaker_intruder');
        subtitleText = tr('cs_intro_6');
        this.setNightmareDoorAngle(-1.48);
        if (this.nightmareBloodMat) this.nightmareBloodMat.opacity = 0.68;

        this.poseGlbActor(father, nx + 0.62, 0.08, nz - 0.85, Math.PI, 0, dt, t, true, 'fall_down', 1);
        this.poseGlbActor(mother, nx - 0.62, 0.08, nz - 0.72, Math.PI, 0, dt, t, true, 'fall_down', 1);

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
          this.poseGlbActor(intruderA, nx + THREE.MathUtils.lerp(0.16, -0.18, pScan), 0.08, THREE.MathUtils.lerp(nz - 1.65, nz + 1.05, pScan), 0.05, pScan < 0.85 ? 1.8 : 0, dt, t, true);
          this.poseGlbActor(intruderB, nx + 0.55, 0.08, nz - 1.85, -0.3, 0, dt, t, true);
        } else {
          this.fireCue('act3_leave', () => {
            this.audio.playHeavyBootStep();
          });
          const pOut = easeInOutCubic(THREE.MathUtils.clamp((localT - 3.8) / 2.6, 0, 1));
          this.poseGlbActor(intruderA, nx + THREE.MathUtils.lerp(-0.18, -0.25, pOut), 0.08, THREE.MathUtils.lerp(nz + 1.05, nz - 5.2, pOut), Math.PI, 3.1, dt, t, true);
          this.poseGlbActor(intruderB, nx + THREE.MathUtils.lerp(0.55, 0.25, pOut), 0.08, THREE.MathUtils.lerp(nz - 1.85, nz - 5.9, pOut), Math.PI, 3.3, dt, t, true);
        }
      }

      this.camDesiredPos.set(cab.x + swayX, cab.y + 1.02 + swayY, slitZ);
      this.camDesiredLook.set(nx, 1.12, nz - 1.65);
      this.applySmoothCamera('act3_slit', dt, camera, 10.0, slitRoll, slitFov);
    } else if (beat.index === 7) {
      // Beat 7: NEW AFTERMATH — silence + rain, cabinet creaks open, child Kael kneels between fallen parents
      showCabinetSlit = false;
      this.rainGroup.visible = true;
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
      this.setNightmareCabinetOpen(ang, -ang);

      this.poseGlbActor(intruderA, nx, -20, nz, 0, 0, dt, t, false);
      this.poseGlbActor(intruderB, nx, -20, nz, 0, 0, dt, t, false);
      this.poseGlbActor(father, nx + 0.62, 0.08, nz - 0.85, Math.PI, 0, dt, t, true, 'fall_down', 1);
      this.poseGlbActor(mother, nx - 0.62, 0.08, nz - 0.72, Math.PI, 0, dt, t, true, 'fall_down', 1);

      const walkP = easeInOutCubic(smooth01(0.18, 0.56, beatP));
      const kneelP = smooth01(0.56, 0.82, beatP);
      const kz = THREE.MathUtils.lerp(this.nightmareCabPos.z, nz - 0.25, walkP);
      this.poseGlbActor(
        childKael,
        nx,
        0.08,
        kz,
        Math.PI,
        beatP >= 0.18 && beatP < 0.56 ? 1.5 : 0,
        dt,
        t,
        true,
        beatP >= 0.56 ? 'kneel_tend' : 'none',
        kneelP
      );

      this.camDesiredPos.set(nx - 1.85, 1.15, nz + 1.4);
      this.camDesiredLook.set(nx, 0.78, nz - 0.7);
      this.applySmoothCamera('act3_aftermath', dt, camera, 5.2, 0, 54);
    } else if (beat.index === 8) {
      // Beat 8: Hard shock cut (0.85s black + boom/heartbeat) -> Kael wakes IN HIS BED (kCot at hx+2.85, 0.44, hz+1.55)!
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
        this.player.root.position.set(hx + 2.85, 0.5, hz + 0.85);
        this.player.root.rotation.set(0, Math.PI, 0);
        this.player.setCutsceneBodyTilt(-Math.PI * 0.45, 0);
        this.player.root.visible = true;
        this.setAtmosphereMood('village', 0);
        this.audio.setMusicZone('village');
      });

      if (localT >= 0.78 && !beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      if (localT < 0.85) {
        blackoutAlpha = 1;
        subtitleText = '';
        subtitleSpeaker = '';
      } else {
        const wakeT = localT - 0.85;
        blackoutAlpha = Math.max(0, 1 - easeOutCubic(wakeT / 0.22));
        const sitP = easeOutCubic(Math.min(1, wakeT / 1.4));
        const recoil = Math.max(0, 1 - wakeT / 0.55);
        this.shakeIntensity = Math.max(this.shakeIntensity, recoil * 0.06);

        this.setAtmosphereMood('village', dt, 0);
        if (this.lanternLight) {
          this.lanternLight.intensity = 2.4 + Math.sin(t * 6.5) * 0.14;
        }

        const px = THREE.MathUtils.lerp(hx + 2.85, hx + 2.15, sitP);
        const py = THREE.MathUtils.lerp(0.5, 0.12, sitP);
        const pz = THREE.MathUtils.lerp(hz + 0.85, hz + 1.48, sitP);
        this.player.root.visible = true;
        this.player.root.position.set(px, py, pz);
        this.player.root.rotation.set(0, THREE.MathUtils.lerp(Math.PI, Math.PI + 0.55, sitP), 0);
        this.player.setCutsceneBodyTilt(THREE.MathUtils.lerp(-Math.PI * 0.45, 0, sitP), 0);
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

        this.camDesiredPos.set(hx + 0.35, 1.02, hz + 0.78);
        this.camDesiredLook.set(hx + 2.35, 0.85, hz + 1.52);
        this.applySmoothCamera('act4_wake_bed', dt, camera, 6.5, 0, THREE.MathUtils.lerp(52, 57, sitP));
      }
    } else {
      // Beat 9: Kael stands beside the bed facing open doorway & sunlit village square (NO table helm blob!)
      blackoutAlpha = 0;
      this.setAtmosphereMood('village', dt, 0);
      this.world.kaelHut.setDoorOpen(true);
      this.world.kaelHut.tableHelmProp.visible = false;

      if (this.lanternLight) {
        this.lanternLight.intensity = 2.4 + Math.sin(t * 6.5) * 0.14;
      }

      this.player.root.visible = true;
      this.player.root.position.set(hx + 1.65, 0.08, hz + 1.15);
      this.player.root.rotation.set(0, Math.PI + 0.3, 0);
      this.player.setCutsceneBodyTilt(0, 0);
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
    this.player.setCutsceneBodyTilt(0, 0);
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
          const lantern = createHandheldLantern();
          lantern.position.set(0.02, -0.02, 0.04);
          bram.attachToRightHand(lantern);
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

    if (this.riverWaterTex) {
      this.riverWaterTex.offset.y -= dt * 0.24;
    }
    if (this.riverFoamTex) {
      this.riverFoamTex.offset.y -= dt * 0.16;
    }

    if (!this.riverActorsReady && this.riverLoadingStarted) {
      this.setAtmosphereMood('river_mist', dt);
      camera.position.set(rx - 2.4, 1.0, rz - 8.8);
      camera.lookAt(rx - 1.5, 0.2, rz);
      return {
        done: false,
        hud: {
          ...DEFAULT_CUTSCENE_HUD,
          kind: 'river',
          subtitleSpeaker: tr('speaker_narrator'),
          subtitleText: tr('cs_river_boot'),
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
      // Beat 0: Unconscious Kael drifts downstream past wet dark boulders in the mist
      this.setAtmosphereMood('river_mist', dt, 0);
      blackoutAlpha = Math.max(0, 1 - localT / 0.45);
      subtitleSpeaker = tr('speaker_narrator');
      subtitleText = tr('cs_river_boot');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'river');
      }

      const { youngKael, bram, lin } = this.riverActors;
      const driftZ = THREE.MathUtils.lerp(rz - 5.2, rz - 2.2, easeInOutCubic(beatP));
      const driftX = rx - 2.2 + Math.sin(t * 0.7) * 0.35;
      this.poseGlbActor(youngKael, driftX, -0.04, driftZ, -0.65 + Math.sin(t * 0.5) * 0.22, 0, dt, t, true, 'lying_drift', 1);
      this.poseGlbActor(bram, rx, -20, rz, 0, 0, dt, t, false);
      this.poseGlbActor(lin, rx, -20, rz, 0, 0, dt, t, false);

      const camP = easeInOutCubic(beatP);
      this.camDesiredPos.set(
        THREE.MathUtils.lerp(rx - 3.6, rx - 2.6, camP),
        THREE.MathUtils.lerp(0.52, 0.6, camP),
        THREE.MathUtils.lerp(rz - 8.5, rz - 3.0, camP)
      );
      this.camDesiredLook.set(driftX + 0.2, 0.08, driftZ + 0.3);
      this.applySmoothCamera('river_drift', dt, camera, 5.2, 0, 50);
    } else if (beat.index === 1) {
      // Beat 1: Grounded shoreline rescue — real Bram & Lin rush down, Bram kneels & tends, Lin holds lantern close
      this.setAtmosphereMood('river_mist', dt, 0);
      blackoutAlpha = localT < 0.32 ? 1 - easeOutCubic(localT / 0.32) : 0;
      subtitleSpeaker = tr('npc_elder_bram_name');
      subtitleText = tr('cs_river_1');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'river');
      }

      const { youngKael, bram, lin } = this.riverActors;
      const kx = rx + 2.85;
      const ky = getRiverBankHeight(kx, rz);
      this.poseGlbActor(youngKael, kx, ky, rz, -1.15, 0, dt, t, true, 'lying_drift', 1);

      const approachP = easeInOutCubic(Math.min(1, beatP / 0.42));
      const kneelP = THREE.MathUtils.clamp((beatP - 0.42) / 0.34, 0, 1);

      const bx = THREE.MathUtils.lerp(rx + 8.4, rx + 3.95, approachP);
      const bz = THREE.MathUtils.lerp(rz + 3.2, rz + 0.72, approachP);
      const by = getRiverBankHeight(bx, bz);
      const bramYaw = Math.atan2(kx - bx, rz - bz);
      this.poseGlbActor(
        bram,
        bx,
        by,
        bz,
        bramYaw,
        approachP < 0.96 ? 3.1 : 0,
        dt,
        t,
        true,
        beatP >= 0.42 ? 'kneel_tend' : 'none',
        kneelP
      );

      const lx = THREE.MathUtils.lerp(rx + 8.8, rx + 4.15, approachP);
      const lz = THREE.MathUtils.lerp(rz - 2.6, rz - 0.78, approachP);
      const ly = getRiverBankHeight(lx, lz);
      const linYaw = Math.atan2(kx - lx, rz - lz);
      this.poseGlbActor(
        lin,
        lx,
        ly,
        lz,
        linYaw,
        approachP < 0.96 ? 3.1 : 0,
        dt,
        t,
        true,
        beatP >= 0.42 ? 'kneel_tend' : 'none',
        kneelP
      );

      if (this.riverLanternLight) {
        this.riverLanternLight.position.set(bx - 0.35, by + THREE.MathUtils.lerp(1.25, 0.75, kneelP), bz);
        this.riverLanternLight.intensity = 3.5 + Math.sin(t * 7.8) * 0.25 + Math.cos(t * 13.4) * 0.14;
      }

      const camP = easeInOutCubic(beatP);
      this.camDesiredPos.set(
        THREE.MathUtils.lerp(rx + 0.75, rx + 1.85, camP),
        THREE.MathUtils.lerp(0.85, 1.05, camP),
        THREE.MathUtils.lerp(rz - 6.8, rz - 2.9, camP)
      );
      this.camDesiredLook.set(rx + 3.45, ky + 0.45, rz + 0.05);
      this.applySmoothCamera('river_bank', dt, camera, 5.2, 0, 52);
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
            this.player.setCutsceneBodyTilt(0, 0);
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
    this.player.setCutsceneBodyTilt(0, 0);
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
    this.disposeIntroActors();
    this.disposeRiverActors();
    this.disposeNightmareDiorama();
    this.disposeRiverDiorama();
    this.removeIntroLightsAndFx();
    this.scene.remove(this.emberGroup);
    this.scene.remove(this.rainGroup);
  }
}
