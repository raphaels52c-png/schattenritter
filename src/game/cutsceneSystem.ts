import * as THREE from 'three';
import { createAnimeToonMaterial, createOutlineMaterial } from './animeShaders';
import type { AudioManager, VoicePersona } from './audioManager';
import {
  createSculptedProfileGeometry,
  loadVRMCharacterFromUrl,
  PlayerCharacterController,
  type CutsceneActorPose,
  type VRMCharacterRig,
} from './characterSystem';
import type { AtmosphereMood, CutsceneHUDState, WorldData } from './types';
import { t as tr } from './i18n';

interface IntroVrmActors {
  childKael: VRMCharacterRig | null;
  mother: VRMCharacterRig | null;
  father: VRMCharacterRig | null;
  intruderA: VRMCharacterRig | null;
  intruderB: VRMCharacterRig | null;
}

interface RiverVrmActors {
  youngKael: VRMCharacterRig | null;
  bram: VRMCharacterRig | null;
  lin: VRMCharacterRig | null;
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
  { id: 'act1_valley', voiceId: 'voice_intro_1', persona: 'narrator', minDuration: 6.2, breathPause: 0.45 },
  { id: 'act2_raiders', voiceId: 'voice_intro_2', persona: 'mother', minDuration: 3.6, breathPause: 0.45 },
  { id: 'act2_hide', voiceId: 'voice_intro_3', persona: 'father', minDuration: 3.6, breathPause: 0.45 },
  { id: 'act3_whisper', voiceId: 'voice_intro_4', persona: 'kael', minDuration: 2.8, breathPause: 0.45 },
  { id: 'act3_assault', voiceId: 'voice_intro_5', persona: 'intruder', minDuration: 5.8, breathPause: 0.45 },
  { id: 'act3_search', voiceId: 'voice_intro_6', persona: 'intruder', minDuration: 5.4, breathPause: 0.35 },
  { id: 'act4_wake', voiceId: 'voice_intro_7', persona: 'kael', minDuration: 4.8, breathPause: 0.5 },
  { id: 'act5_helm', voiceId: 'voice_intro_8', persona: 'kael', minDuration: 4.2, breathPause: 0.55 },
];

const RIVER_BEATS: readonly CutsceneBeatSpec[] = [
  { id: 'river_rescue', voiceId: 'voice_river_1', persona: 'npc', minDuration: 5.6, breathPause: 0.45 },
  { id: 'river_resolve', voiceId: 'voice_river_2', persona: 'kael', minDuration: 4.8, breathPause: 0.5 },
];

const FINALE_BEATS: readonly CutsceneBeatSpec[] = [
  { id: 'fin_1', voiceId: 'voice_finale_1', persona: 'narrator', minDuration: 5.2, breathPause: 0.55 },
  { id: 'fin_2', voiceId: 'voice_finale_2', persona: 'narrator', minDuration: 6.5, breathPause: 0.55 },
];

const INTRO_VOICE_IDS = INTRO_BEATS.map((b) => b.voiceId);
const RIVER_VOICE_IDS = RIVER_BEATS.map((b) => b.voiceId);
const FINALE_VOICE_IDS = FINALE_BEATS.map((b) => b.voiceId);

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
  grad.addColorStop(0.0, '#0d2233');
  grad.addColorStop(0.35, '#17384f');
  grad.addColorStop(0.68, '#1e4a63');
  grad.addColorStop(1.0, '#133144');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Flowing current streaks (tile vertically)
  for (let i = 0; i < 48; i++) {
    const x = (i * 47 + 13) % 256;
    const y = (i * 73) % 256;
    const len = 36 + (i % 5) * 18;
    const alpha = 0.12 + (i % 4) * 0.05;
    ctx.strokeStyle = i % 3 === 0 ? `rgba(186, 230, 253, ${alpha})` : `rgba(56, 118, 148, ${alpha + 0.08})`;
    ctx.lineWidth = i % 4 === 0 ? 3.5 : 2.0;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.sin(i * 1.7) * 8, y + len);
    ctx.stroke();
    if (y + len > 256) {
      ctx.beginPath();
      ctx.moveTo(x, y - 256);
      ctx.lineTo(x + Math.sin(i * 1.7) * 8, y - 256 + len);
      ctx.stroke();
    }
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

  for (let i = 0; i < 36; i++) {
    const cx = 64 + Math.sin(i * 1.9) * 28;
    const cy = (i * 23) % 256;
    const rx = 18 + (i % 4) * 8;
    const ry = 22 + (i % 3) * 12;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, ry);
    g.addColorStop(0, 'rgba(224, 242, 254, 0.55)');
    g.addColorStop(0.6, 'rgba(186, 230, 253, 0.2)');
    g.addColorStop(1, 'rgba(186, 230, 253, 0)');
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
  private readonly nightmareCabPos = new THREE.Vector3(NIGHTMARE_CENTER.x - 0.2, 0.08, NIGHTMARE_CENTER.z + 2.74);
  private readonly nightmareHearthPos = new THREE.Vector3(NIGHTMARE_CENTER.x + 2.95, 1.15, NIGHTMARE_CENTER.z - 0.35);

  // Isolated River Rescue Diorama (created on startRiverFlashback, fully disposed on cleanup!)
  private riverGroup: THREE.Group | null = null;
  private riverWaterTex: THREE.CanvasTexture | null = null;
  private riverFoamTex: THREE.CanvasTexture | null = null;
  private riverLanternLight: THREE.PointLight | null = null;
  private riverMoonLight: THREE.PointLight | null = null;

  // Temporäre Cutscene-Lichter (strikt auf Intro begrenzt, im Cleanup sofort entfernt!)
  private hearthLight: THREE.PointLight | null = null;
  private stormDoorLight: THREE.PointLight | null = null;
  private lanternLight: THREE.PointLight | null = null;

  // Temporäre 3D Klingenblitze & Funken im Albtraum-Haus
  private cutsceneFxGroup: THREE.Group | null = null;
  private bladeFlashMesh: THREE.Mesh | null = null;
  private bladeFlashMat: THREE.MeshBasicMaterial | null = null;
  private bladeSparks: { mesh: THREE.Mesh; vel: THREE.Vector3 }[] = [];
  private bladeBurstAge = 999;

  private introActors: IntroVrmActors = {
    childKael: null,
    mother: null,
    father: null,
    intruderA: null,
    intruderB: null,
  };
  private riverActors: RiverVrmActors = {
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

  private readonly helmMidPos = new THREE.Vector3();
  private readonly helmWorkPos = new THREE.Vector3();
  private readonly helmTargetPos = new THREE.Vector3();
  private readonly helmStartQuat = new THREE.Quaternion();
  private readonly helmTargetQuat = new THREE.Quaternion();
  private readonly helmWorkQuat = new THREE.Quaternion();
  private readonly helmEuler = new THREE.Euler(0, 0, 0, 'YXZ');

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
      opacity: 0.46,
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

    const groundMat = createAnimeToonMaterial({ color: 0x2c3629, roughness: 0.96 });
    const hillMat = createAnimeToonMaterial({ color: 0x222b23, roughness: 0.96 });
    const trunkMat = createAnimeToonMaterial({ color: 0x3b2c22, roughness: 0.94 });
    const pineMat = createAnimeToonMaterial({ color: 0x1a2c24, roughness: 0.92 });
    const woodMat = createAnimeToonMaterial({ color: 0x6b5038, roughness: 0.9 });
    const darkTimberMat = createAnimeToonMaterial({ color: 0x3d2d20, roughness: 0.92 });
    const roofMat = createAnimeToonMaterial({ color: 0x2d241f, roughness: 0.94 });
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

    // Slanted roof/ceiling slabs (keeps interior dark and enclosed)
    const roofL = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.24, 8.2), roofMat);
    roofL.position.set(nx - 2.3, 4.25, nz);
    roofL.rotation.z = 0.42;
    const roofR = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.24, 8.2), roofMat);
    roofR.position.set(nx + 2.3, 4.25, nz);
    roofR.rotation.z = -0.42;
    const gableN = new THREE.Mesh(new THREE.ConeGeometry(4.6, 2.1, 4), darkTimberMat);
    gableN.position.set(nx, 4.65, nz - 3.55);
    gableN.rotation.y = Math.PI * 0.25;
    gableN.scale.set(1.35, 1, 0.08);
    const gableS = gableN.clone();
    gableS.position.set(nx, 4.65, nz + 3.55);
    root.add(roofL, roofR, gableN, gableS);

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
  }

  // ---------------------------------------------------------------------------
  // ISOLATED RIVER RESCUE DIORAMA (-400, 0, 1600)
  // ---------------------------------------------------------------------------

  private buildRiverDiorama(): void {
    this.disposeRiverDiorama();
    const rx = RIVER_CENTER.x;
    const rz = RIVER_CENTER.z;
    const root = new THREE.Group();

    const waterTex = createRiverWaterTexture();
    const foamTex = createRiverFoamTexture();
    this.riverWaterTex = waterTex;
    this.riverFoamTex = foamTex;

    const waterMat = new THREE.MeshBasicMaterial({ map: waterTex });
    const foamMat = new THREE.MeshBasicMaterial({
      map: foamTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const bankMat = createAnimeToonMaterial({ color: 0x3b4046, roughness: 0.96 });
    const rockMat = createAnimeToonMaterial({ color: 0x4b5563, roughness: 0.92 });
    const reedMat = createAnimeToonMaterial({ color: 0x475943, roughness: 0.94 });
    const trunkMat = createAnimeToonMaterial({ color: 0x30251e, roughness: 0.95 });
    const pineMat = createAnimeToonMaterial({ color: 0x162428, roughness: 0.92 });

    // Flowing river strip
    const riverPlane = new THREE.Mesh(new THREE.PlaneGeometry(18, 64), waterMat);
    riverPlane.rotation.x = -Math.PI / 2;
    riverPlane.position.set(rx - 6.5, -0.08, rz);
    root.add(riverPlane);

    // Foaming shore edge
    const foamPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 58), foamMat);
    foamPlane.rotation.x = -Math.PI / 2;
    foamPlane.position.set(rx + 2.4, -0.04, rz);
    root.add(foamPlane);

    // Sloped rocky gravel bank (x: rx + 2.0 .. rx + 18.0)
    const bankPlane = new THREE.Mesh(new THREE.PlaneGeometry(24, 64), bankMat);
    bankPlane.rotation.x = -Math.PI / 2;
    bankPlane.rotation.y = 0.085;
    bankPlane.position.set(rx + 12.2, 0.72, rz);
    bankPlane.receiveShadow = true;
    root.add(bankPlane);

    // 18 wet river rocks along shore
    const rockGeo = new THREE.DodecahedronGeometry(0.45, 0);
    for (let i = 0; i < 18; i++) {
      const rock = new THREE.Mesh(rockGeo, rockMat);
      const px = rx + 2.0 + (i % 5) * 0.95 + Math.sin(i * 2.1) * 0.35;
      const pz = rz - 14 + i * 1.65;
      const s = 0.55 + (i % 4) * 0.28;
      rock.scale.set(s * 1.2, s * 0.6, s);
      rock.position.set(px, 0.06 + (px - rx - 2.0) * 0.075, pz);
      rock.rotation.set(i * 0.4, i * 1.1, i * 0.2);
      root.add(rock);
    }

    // 22 reed stalks along the shore edge
    const reedGeo = new THREE.CylinderGeometry(0.02, 0.032, 1.35, 5);
    for (let i = 0; i < 22; i++) {
      const reed = new THREE.Mesh(reedGeo, reedMat);
      const px = rx + 2.15 + Math.sin(i * 1.7) * 0.45;
      const pz = rz - 13 + i * 1.25;
      reed.position.set(px, 0.55, pz);
      reed.rotation.z = Math.sin(i * 2.3) * 0.16;
      reed.rotation.x = Math.cos(i * 1.9) * 0.12;
      root.add(reed);
    }

    // 22 dark pine trees behind the bank + 10 far-bank silhouettes across the river
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 2.8, 6);
    const coneLowGeo = new THREE.ConeGeometry(2.1, 4.3, 6);
    const coneHighGeo = new THREE.ConeGeometry(1.5, 3.5, 6);
    for (let i = 0; i < 32; i++) {
      const isFar = i >= 22;
      const tx = isFar ? rx - 17.5 - ((i * 3) % 7) : rx + 7.2 + ((i * 5) % 14);
      const tz = isFar ? rz - 16 + (i - 22) * 3.8 : rz - 18 + i * 1.8;
      if (!isFar && Math.hypot(tx - (rx + 6.5), tz - rz) < 3.2) continue;
      const sc = isFar ? 1.15 + (i % 3) * 0.22 : 0.88 + (i % 4) * 0.2;
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 1.4;
      const t1 = new THREE.Mesh(coneLowGeo, pineMat);
      t1.position.y = 3.8;
      const t2 = new THREE.Mesh(coneHighGeo, pineMat);
      t2.position.y = 6.1;
      tree.add(trunk, t1, t2);
      tree.position.set(tx, isFar ? 0.0 : 0.35 + (tx - rx - 7.0) * 0.06, tz);
      tree.scale.setScalar(sc);
      tree.rotation.y = i * 0.9;
      root.add(tree);
    }

    this.riverMoonLight = new THREE.PointLight(0x8ec5fc, 2.1, 24, 1.3);
    this.riverMoonLight.position.set(rx - 3.5, 5.2, rz - 2.0);
    this.scene.add(this.riverMoonLight);

    this.riverLanternLight = new THREE.PointLight(0xffb454, 3.6, 12.5, 1.35);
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
  // TEMPORARY INTRO LIGHTS & BLADE FX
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
      this.stormDoorLight = new THREE.PointLight(0x9cc4ff, 0, 17.5, 1.25);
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

  private triggerBladeBurst(worldPos: THREE.Vector3, tiltZ = 0.55): void {
    if (!this.cutsceneFxGroup || !this.bladeFlashMesh || !this.bladeFlashMat) return;
    this.bladeBurstAge = 0;
    this.bladeFlashMesh.position.copy(worldPos);
    this.bladeFlashMesh.rotation.set(0.28, 0.2, tiltZ);
    this.bladeFlashMesh.scale.setScalar(0.8);
    this.bladeFlashMesh.visible = true;
    this.bladeFlashMat.opacity = 0.95;

    for (let i = 0; i < this.bladeSparks.length; i++) {
      const sp = this.bladeSparks[i];
      sp.mesh.position.copy(worldPos);
      sp.mesh.visible = true;
      sp.mesh.scale.setScalar(1.0);
      const ang = (i / this.bladeSparks.length) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 2.4 + Math.random() * 3.0;
      sp.vel.set(Math.cos(ang) * spd, 1.4 + Math.random() * 2.6, Math.sin(ang) * spd);
    }
  }

  private updateBladeBurst(dt: number): void {
    if (!this.bladeFlashMesh || !this.bladeFlashMat || this.bladeBurstAge > 0.45) return;
    this.bladeBurstAge += dt;
    const p = THREE.MathUtils.clamp(this.bladeBurstAge / 0.36, 0, 1);
    this.bladeFlashMesh.scale.setScalar(0.8 + p * 0.85);
    this.bladeFlashMesh.rotation.z += dt * 4.5;
    this.bladeFlashMat.opacity = (1 - p) * 0.95;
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
      camera.position.x += (Math.random() - 0.5) * s * 0.48;
      camera.position.y += (Math.random() - 0.5) * s * 0.4;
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
    const expectedToken = this.getSessionToken(mode);
    const isCurrent = (): boolean =>
      this.getSessionToken(mode) === expectedToken && this.getBeatState(mode).index === beatIndex;

    state.started = true;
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
    // Watchdog: verhindert Hängenbleiben falls Browser-Audio eingefroren ist
    return state.elapsed >= state.targetDuration + 1.5;
  }

  private poseActor(
    rig: VRMCharacterRig | null,
    x: number,
    y: number,
    z: number,
    yaw: number,
    moveSpeed: number,
    dt: number,
    elapsed: number,
    visible = true,
    attackProgress = 0,
    cutscenePose: CutsceneActorPose = 'none',
    cutscenePoseProgress = 0,
    hasSwordInHand = false
  ): void {
    if (!rig) return;
    rig.wrapper.visible = visible;
    if (!visible) return;
    rig.wrapper.position.set(x, y, z);
    rig.wrapper.rotation.y = yaw;
    rig.animator.update({
      dt,
      elapsed,
      moveSpeedNormalized: THREE.MathUtils.clamp(moveSpeed / 5.5, 0, 1),
      actualGroundSpeed: moveSpeed,
      isGrounded: true,
      verticalVelocity: 0,
      actionState: attackProgress > 0 ? 'attack1' : moveSpeed > 3.2 ? 'run' : moveSpeed > 0.2 ? 'walk' : 'idle',
      attackProgress,
      comboStep: 1,
      isShadowAiming: false,
      hasSwordInHand,
      cutscenePose,
      cutscenePoseProgress,
    });
  }

  // ---------------------------------------------------------------------------
  // INTRO CUTSCENE (8-Beat Nightmare Fragment -> Hard Shock Wake-Up in Kael's Hut)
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
    this.setNightmareDoorAngle(0);
    this.setNightmareCabinetOpen(0, 0);
    this.world.kaelHut.setDoorOpen(true);
    this.world.kaelHut.tableHelmProp.visible = false;
    this.setAtmosphereMood('nightmare_calm', 0);
    this.audio.setMusicZone('nightmare_calm');
    this.audio.stopSpeech();
    void this.audio.preloadVoices(INTRO_VOICE_IDS);

    void Promise.all([
      loadVRMCharacterFromUrl('models/player.vrm', {
        targetHeight: 1.08,
        bodyWidthScale: 0.92,
        outfitStyle: 'villager_child',
        topColorHex: 0x45586b,
        bottomColorHex: 0x352e27,
        accentColorHex: 0x8b7355,
        wearShadowHelm: false,
        rimRole: 'npc',
        priority: true,
      }),
      loadVRMCharacterFromUrl('models/npc_female.vrm', {
        targetHeight: 1.66,
        bodyWidthScale: 0.94,
        outfitStyle: 'villager_female',
        topColorHex: 0x6d3b47,
        bottomColorHex: 0x4b3830,
        accentColorHex: 0xb09d82,
        clothingTintHex: 0x6d3b47,
        rimRole: 'npc',
        priority: true,
      }),
      loadVRMCharacterFromUrl('models/npc_male.vrm', {
        targetHeight: 1.84,
        bodyWidthScale: 1.06,
        outfitStyle: 'villager_male',
        topColorHex: 0x4a5742,
        bottomColorHex: 0x322b24,
        accentColorHex: 0x6e5134,
        clothingTintHex: 0x4a5742,
        rimRole: 'npc',
        priority: true,
      }),
      loadVRMCharacterFromUrl('models/npc_male.vrm', {
        targetHeight: 1.94,
        bodyWidthScale: 1.12,
        outfitStyle: 'assassin_heavy',
        topColorHex: 0x1a1720,
        bottomColorHex: 0x131118,
        accentColorHex: 0x4a212a,
        clothingTintHex: 0x191620,
        rimRole: 'enemy',
        priority: true,
      }),
      loadVRMCharacterFromUrl('models/enemy_raider.vrm', {
        targetHeight: 1.76,
        bodyWidthScale: 0.98,
        outfitStyle: 'assassin_swift',
        topColorHex: 0x1f1b26,
        bottomColorHex: 0x15131b,
        accentColorHex: 0x3d2432,
        clothingTintHex: 0x1d1924,
        rimRole: 'enemy',
        priority: true,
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
        ] as [VRMCharacterRig | null, boolean][]) {
          if (!rig) continue;
          const isVRM0 = rig.vrm.meta?.metaVersion === '0';
          const sword = createAssassinBlade(heavy);
          sword.position.set(isVRM0 ? 0.04 : -0.04, -0.01, 0.01);
          sword.rotation.set(isVRM0 ? -Math.PI * 0.5 : Math.PI * 0.5, 0, 0);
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

    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 2.1);
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.85);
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
      // Beat 0: Low sweeping orbit in calm misty valley -> abrupt mood snap into storm!
      subtitleSpeaker = tr('speaker_narrator');
      subtitleText = tr('cs_intro_1');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      this.setNightmareDoorAngle(0);
      this.setNightmareCabinetOpen(0, 0);

      const turningDark = beatP >= 0.68;
      if (turningDark) {
        this.fireCue('act1_turn', () => {
          this.lightningFlash = 0.7;
          this.audio.setMusicZone('nightmare_storm');
          this.audio.playThunderCrack();
        });
        this.setAtmosphereMood('storm', dt, this.lightningFlash);
        this.rainGroup.visible = true;
      } else {
        this.setAtmosphereMood('nightmare_calm', dt, 0);
        this.rainGroup.visible = false;
      }

      const playAngle = t * 1.25;
      const kx = nx + Math.sin(playAngle) * 2.1;
      const kz = nz - 7.6 + Math.cos(playAngle * 1.35) * 1.2;
      const nextKx = nx + Math.sin(playAngle + 0.08) * 2.1;
      const nextKz = nz - 7.6 + Math.cos((playAngle + 0.08) * 1.35) * 1.2;
      const kYaw = Math.atan2(nextKx - kx, nextKz - kz);
      this.poseActor(childKael, kx, 0.04, kz, kYaw, turningDark ? 0.4 : 2.6, dt, t, true);
      this.poseActor(mother, nx - 1.7, 0.04, nz - 4.4, Math.PI - 0.15, 0, dt, t, true);
      this.poseActor(father, nx + 1.55, 0.04, nz - 4.35, Math.PI + 0.2, 0, dt, t, true);

      if (turningDark) {
        const emergeP = THREE.MathUtils.clamp((beatP - 0.68) / 0.32, 0, 1);
        this.poseActor(intruderA, nx - 1.3, 0.04, THREE.MathUtils.lerp(nz - 16.5, nz - 14.2, emergeP), 0, 2.2, dt, t, true, 0, 'none', 0, true);
        this.poseActor(intruderB, nx + 1.1, 0.04, THREE.MathUtils.lerp(nz - 17.2, nz - 14.8, emergeP), 0, 2.2, dt, t, true, 0, 'none', 0, true);
      } else {
        this.poseActor(intruderA, nx, -20, nz, 0, 0, dt, t, false);
        this.poseActor(intruderB, nx, -20, nz, 0, 0, dt, t, false);
      }

      const camP = easeInOutCubic(beatP);
      const camAngle = THREE.MathUtils.lerp(-0.48, 0.36, camP);
      this.camDesiredPos.set(nx + Math.sin(camAngle) * 6.5, turningDark ? 1.28 : 1.42, nz - 12.8 + Math.cos(camAngle) * 1.2);
      this.camDesiredLook.set(nx + (kx - nx) * 0.4, 0.96, nz - 6.6);
      this.applySmoothCamera('act1_valley', dt, camera, 5.5, turningDark ? 0.03 : 0, turningDark ? 60 : 58);
    } else if (beat.index === 1) {
      // Beat 1: Dynamic pursuit shot with Dutch angle as family flees raiders inside
      this.rainGroup.visible = true;
      this.setAtmosphereMood('storm', dt, this.lightningFlash);
      if (this.hearthLight) {
        this.hearthLight.intensity = 3.2 + Math.sin(t * 9.4) * 0.35 + Math.cos(t * 15.1) * 0.2;
      }
      if (this.stormDoorLight) {
        this.stormDoorLight.intensity = 1.0 + this.lightningFlash * 5.8;
      }
      this.fireCue('act2_storm_flash', () => {
        this.lightningFlash = 1.1;
        this.audio.setMusicZone('nightmare_storm');
        this.audio.playThunderCrack();
      });

      subtitleSpeaker = tr('speaker_mother');
      subtitleText = tr('cs_intro_2');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      const p = easeInOutCubic(beatP);
      const doorOpen = easeOutCubic(Math.min(1, localT / 0.72));
      this.setNightmareDoorAngle(-1.46 * doorOpen);

      const kx = THREE.MathUtils.lerp(nx + 0.5, nx - 0.35, p);
      const kz = THREE.MathUtils.lerp(nz - 7.2, nz + 0.55, p);
      this.poseActor(childKael, kx, 0.08, kz, 0, 4.2, dt, t, true);
      this.poseActor(mother, kx - 0.85, 0.08, kz - 0.25, 0.15, 4.2, dt, t, true);
      this.poseActor(father, kx + 0.85, 0.08, kz - 0.15, -0.15, 4.1, dt, t, true);
      this.poseActor(intruderA, nx - 0.8, 0.04, THREE.MathUtils.lerp(nz - 14.2, nz - 8.2, p), 0, 3.8, dt, t, true, 0, 'none', 0, true);
      this.poseActor(intruderB, nx + 0.9, 0.04, THREE.MathUtils.lerp(nz - 14.8, nz - 8.9, p), 0, 3.9, dt, t, true, 0, 'none', 0, true);

      this.camDesiredPos.set(nx + THREE.MathUtils.lerp(2.6, 2.0, p), 1.62, THREE.MathUtils.lerp(nz - 6.8, nz - 4.0, p));
      this.camDesiredLook.set(kx, 1.02, kz);
      this.applySmoothCamera('act2_run', dt, camera, 6.5, 0.075, 62);
    } else if (beat.index === 2) {
      // Beat 2: Tight claustrophobic over-the-shoulder shot as Kael hides in cabinet
      this.rainGroup.visible = true;
      this.setAtmosphereMood('storm', dt, this.lightningFlash);
      if (this.hearthLight) {
        this.hearthLight.intensity = 3.4 + Math.sin(t * 10.2) * 0.35;
      }
      if (this.stormDoorLight) {
        this.stormDoorLight.intensity = 0.75 + this.lightningFlash * 4.8;
      }

      subtitleSpeaker = tr('speaker_father');
      subtitleText = tr('cs_intro_3');
      this.fireCue('act2_hide_creak', () => {
        this.audio.playCabinetCreak();
      });
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      const p = beatP;
      const cab = this.nightmareCabPos;
      const stepInP = easeInOutCubic(Math.min(1, p / 0.65));
      const kx = THREE.MathUtils.lerp(nx - 0.35, cab.x, stepInP);
      const kz = THREE.MathUtils.lerp(nz + 0.55, cab.z - 0.08, stepInP);
      this.poseActor(childKael, kx, cab.y, kz, p > 0.58 ? Math.PI : 0, p < 0.62 ? 2.4 : 0, dt, t, p < 0.9);
      this.poseActor(mother, nx - 0.85, 0.08, nz - 0.1, 0.25, 0, dt, t, true);
      this.poseActor(father, nx + 0.78, 0.08, nz + 1.05, 0.6, 0, dt, t, true);
      this.poseActor(intruderA, nx, -20, nz, 0, 0, dt, t, false);
      this.poseActor(intruderB, nx, -20, nz, 0, 0, dt, t, false);

      if (p < 0.55) {
        this.setNightmareCabinetOpen(1.42, -1.42);
      } else {
        const closeP = easeInOutCubic((p - 0.55) / 0.42);
        const ang = THREE.MathUtils.lerp(1.42, 0.2, closeP);
        this.setNightmareCabinetOpen(ang, -ang);
      }

      const doorCloseP = THREE.MathUtils.clamp((p - 0.68) / 0.28, 0, 1);
      this.setNightmareDoorAngle(THREE.MathUtils.lerp(-1.46, 0, easeInOutCubic(doorCloseP)));

      this.camDesiredPos.set(nx + 1.05, 1.32, nz + 0.92);
      this.camDesiredLook.set(cab.x, 1.02, cab.z);
      this.applySmoothCamera('act2_hide', dt, camera, 7.0, -0.045, 52);
    } else if (beat.index === 3 || beat.index === 4 || beat.index === 5) {
      // Beats 3-5: First-person POV through the cabinet slit
      showCabinetSlit = true;
      this.rainGroup.visible = true;
      this.setNightmareCabinetOpen(0.2, -0.2);
      this.poseActor(childKael, nx, -20, nz, 0, 0, dt, t, false);
      this.setAtmosphereMood('storm', dt, this.lightningFlash);

      if (this.hearthLight) {
        this.hearthLight.intensity = 3.8 + Math.sin(t * 11.3) * 0.45 + Math.cos(t * 17.7) * 0.25;
      }
      if (this.stormDoorLight) {
        this.stormDoorLight.intensity = 1.2 + this.lightningFlash * 7.5;
      }

      const cab = this.nightmareCabPos;
      const swayX = Math.sin(t * 3.8) * 0.012 + Math.sin(t * 1.4) * 0.01;
      const swayY = Math.cos(t * 3.1) * 0.008;
      let slitFov = 56;
      let slitRoll = 0;
      let slitZ = cab.z + 0.24;

      if (beat.index === 3) {
        subtitleSpeaker = tr('speaker_kael_whisper');
        subtitleText = tr('cs_intro_4');
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
        }
        this.setNightmareDoorAngle(0);
        this.poseActor(mother, nx - 0.58, 0.08, nz - 0.85, Math.PI, 0, dt, t, true, 0, 'cower_shield', 1);
        this.poseActor(father, nx + 0.62, 0.08, nz - 0.95, Math.PI, 0, dt, t, true, 0, 'cower_shield', 1);
        this.poseActor(intruderA, nx, -20, nz, 0, 0, dt, t, false);
        this.poseActor(intruderB, nx, -20, nz, 0, 0, dt, t, false);
      } else if (beat.index === 4) {
        subtitleSpeaker = tr('speaker_intruder');
        subtitleText = tr('cs_intro_5');
        this.fireCue('act3_boot', () => {
          this.audio.playHeavyBootStep();
        });
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
        }

        if (localT < 1.35) {
          const kickP = THREE.MathUtils.clamp(localT / 0.82, 0, 1);
          if (localT >= 0.3) {
            this.fireCue('act3_smash', () => {
              this.lightningFlash = 1.45;
              this.shakeIntensity = 0.34;
              this.audio.playDoorSmash();
              this.audio.playThunderCrack();
            });
            const openP = THREE.MathUtils.clamp((localT - 0.3) / 0.52, 0, 1);
            const openAngle = -1.62 * easeOutCubic(openP) + 0.14 * THREE.MathUtils.smoothstep(openP, 0.62, 1.0);
            this.setNightmareDoorAngle(openAngle);
          } else {
            this.setNightmareDoorAngle(0);
          }

          const rushP = easeInOutCubic(THREE.MathUtils.clamp((localT - 0.66) / 0.69, 0, 1));
          this.poseActor(
            intruderA,
            nx + THREE.MathUtils.lerp(-0.15, -0.35, rushP),
            0.08,
            THREE.MathUtils.lerp(nz - 4.05, nz - 3.05, rushP),
            0,
            rushP > 0 ? 3.4 : 0,
            dt,
            t,
            true,
            0,
            localT < 0.92 ? 'kick_door' : 'none',
            kickP,
            true
          );
          this.poseActor(
            intruderB,
            nx + THREE.MathUtils.lerp(0.45, 0.62, rushP),
            0.08,
            THREE.MathUtils.lerp(nz - 4.85, nz - 3.65, rushP),
            0,
            3.5,
            dt,
            t,
            true,
            0,
            'none',
            0,
            true
          );
          this.poseActor(mother, nx - 0.62, 0.08, nz - 0.75, Math.PI, 0, dt, t, true, 0, 'cower_shield', 1);
          this.poseActor(father, nx + 0.62, 0.08, nz - 0.85, Math.PI, 0, dt, t, true, 0, 'cower_shield', 1);
        } else {
          this.setNightmareDoorAngle(-1.48);

          const advanceP = easeInOutCubic(THREE.MathUtils.clamp((localT - 1.35) / 1.0, 0, 1));
          const ax = nx + THREE.MathUtils.lerp(-0.35, 0.12, advanceP);
          const az = THREE.MathUtils.lerp(nz - 3.05, nz - 1.55, advanceP);
          const bx = nx + THREE.MathUtils.lerp(0.62, -0.24, advanceP);
          const bz = THREE.MathUtils.lerp(nz - 3.65, nz - 1.48, advanceP);

          const strikeA = THREE.MathUtils.clamp((localT - 2.35) / 0.95, 0, 1);
          const strikeB = THREE.MathUtils.clamp((localT - 3.55) / 0.95, 0, 1);

          if (localT >= 2.65) {
            this.fireCue('act3_clash1', () => {
              this.lightningFlash = 1.2;
              this.shakeIntensity = 0.26;
              this.audio.playBladeClash();
              this.triggerBladeBurst(new THREE.Vector3(nx + 0.45, 1.18, nz - 0.9), 0.45);
            });
          }
          if (localT >= 3.85) {
            this.fireCue('act3_clash2', () => {
              this.lightningFlash = 1.1;
              this.shakeIntensity = 0.26;
              this.audio.playBladeClash();
              this.triggerBladeBurst(new THREE.Vector3(nx - 0.48, 1.14, nz - 0.8), -0.52);
            });
          }

          // Momentary FOV punch around both slashes
          const punch1 = localT >= 2.6 && localT < 3.0 ? 1 - Math.abs(localT - 2.75) / 0.25 : 0;
          const punch2 = localT >= 3.8 && localT < 4.2 ? 1 - Math.abs(localT - 3.95) / 0.25 : 0;
          slitFov = 56 - Math.max(0, Math.max(punch1, punch2)) * 6;

          const fatherFallP = localT >= 2.65 ? THREE.MathUtils.clamp((localT - 2.65) / 1.1, 0, 1) : 0;
          const motherFallP = localT >= 3.85 ? THREE.MathUtils.clamp((localT - 3.85) / 1.1, 0, 1) : 0;

          this.poseActor(
            intruderA,
            ax,
            0.08,
            az,
            0.22,
            advanceP < 1 ? 3.2 : 0,
            dt,
            t,
            true,
            0,
            localT >= 2.35 && localT < 3.55 ? 'lunge_slash' : 'none',
            strikeA,
            true
          );
          this.poseActor(
            intruderB,
            bx,
            0.08,
            bz,
            -0.2,
            advanceP < 1 ? 3.2 : 0,
            dt,
            t,
            true,
            0,
            localT >= 3.55 && localT < 4.8 ? 'lunge_slash' : 'none',
            strikeB,
            true
          );
          this.poseActor(
            father,
            nx + 0.62,
            0.08,
            nz - 0.85,
            Math.PI,
            0,
            dt,
            t,
            true,
            0,
            localT >= 2.65 ? 'fall_down' : 'cower_shield',
            localT >= 2.65 ? fatherFallP : 1
          );
          this.poseActor(
            mother,
            nx - 0.62,
            0.08,
            nz - 0.75,
            Math.PI,
            0,
            dt,
            t,
            true,
            0,
            localT >= 3.85 ? 'fall_down' : 'cower_shield',
            localT >= 3.85 ? motherFallP : 1
          );
        }
      } else {
        // Beat 5: Claustrophobic pressure zoom while intruderA looms right in front of the cabinet
        subtitleSpeaker = tr('speaker_intruder');
        subtitleText = tr('cs_intro_6');
        this.setNightmareDoorAngle(-1.48);

        this.poseActor(father, nx + 0.62, 0.08, nz - 0.85, Math.PI, 0, dt, t, true, 0, 'fall_down', 1);
        this.poseActor(mother, nx - 0.62, 0.08, nz - 0.75, Math.PI, 0, dt, t, true, 0, 'fall_down', 1);

        const zoomP = easeInOutCubic(Math.min(1, localT / 3.4));
        slitFov = THREE.MathUtils.lerp(56, 45, zoomP);
        slitZ = THREE.MathUtils.lerp(cab.z + 0.24, cab.z + 0.06, zoomP);
        slitRoll = THREE.MathUtils.lerp(0, 0.025, zoomP);

        this.fireCue('act3_approach', () => {
          this.audio.playHeavyBootStep();
        });
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
        }

        if (localT < 3.2) {
          const pScan = easeInOutCubic(THREE.MathUtils.clamp(localT / 1.5, 0, 1));
          const ax = nx + THREE.MathUtils.lerp(0.12, -0.22, pScan);
          const az = THREE.MathUtils.lerp(nz - 1.55, nz + 1.15, pScan);
          const lookScanP = THREE.MathUtils.clamp((localT - 1.2) / 1.8, 0, 1);
          this.poseActor(
            intruderA,
            ax,
            0.08,
            az,
            0.06,
            pScan < 0.85 ? 1.9 : 0,
            dt,
            t,
            true,
            0,
            localT >= 1.1 ? 'look_around' : 'none',
            lookScanP,
            true
          );
          this.poseActor(intruderB, nx + 0.55, 0.08, nz - 1.8, -0.35, 0, dt, t, true, 0, 'look_around', lookScanP, true);
        } else {
          this.fireCue('act3_leave', () => {
            this.audio.playHeavyBootStep();
          });
          const pOut = easeInOutCubic(THREE.MathUtils.clamp((localT - 3.2) / 2.2, 0, 1));
          this.poseActor(
            intruderA,
            nx + THREE.MathUtils.lerp(-0.22, -0.28, pOut),
            0.08,
            THREE.MathUtils.lerp(nz + 1.15, nz - 5.2, pOut),
            Math.PI,
            3.2,
            dt,
            t,
            true,
            0,
            'none',
            0,
            true
          );
          this.poseActor(
            intruderB,
            nx + THREE.MathUtils.lerp(0.55, 0.25, pOut),
            0.08,
            THREE.MathUtils.lerp(nz - 1.8, nz - 5.9, pOut),
            Math.PI,
            3.4,
            dt,
            t,
            true,
            0,
            'none',
            0,
            true
          );
        }
      }

      this.camDesiredPos.set(cab.x + swayX, cab.y + 0.98 + swayY, slitZ);
      this.camDesiredLook.set(nx, 1.14, nz - 1.6);
      this.applySmoothCamera('act3_slit', dt, camera, 10.0, slitRoll, slitFov);
    } else if (beat.index === 6) {
      // Beat 6: Hard shock cut (0.85s black + boom/heartbeat, NO timeskip card!) -> gasp awake in Kael's hut
      showCabinetSlit = false;
      this.rainGroup.visible = false;
      subtitleSpeaker = tr('speaker_kael');
      subtitleText = tr('cs_intro_7');

      this.fireCue('act4_shock_cut', () => {
        this.audio.playShockWakeBoom();
        this.disposeIntroActors();
        this.disposeNightmareDiorama();
        this.world.kaelHut.setDoorOpen(true);
        this.world.kaelHut.tableHelmProp.position.copy(this.world.kaelHut.tableHelmHomePos);
        this.world.kaelHut.tableHelmProp.rotation.set(0, this.world.kaelHut.tableHelmHomeRotY, 0);
        this.world.kaelHut.tableHelmProp.visible = true;

        this.player.setHelmVisible(false);
        this.player.root.position.set(hx + 1.56, 0.08, hz - 0.58);
        this.player.root.rotation.set(0, Math.PI, 0);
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
        const recoil = Math.max(0, 1 - wakeT / 0.6);
        this.shakeIntensity = Math.max(this.shakeIntensity, recoil * 0.08);
        const exhaleFov = THREE.MathUtils.lerp(49, 57, easeOutCubic(Math.min(1, wakeT / 1.8)));

        this.setAtmosphereMood('village', dt, 0);
        if (this.lanternLight) {
          this.lanternLight.intensity = 2.6 + Math.sin(t * 6.5) * 0.16;
        }

        this.player.root.visible = true;
        this.player.root.position.set(hx + 1.56, 0.08, hz - 0.58);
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
          cutscenePose: 'equip_helm',
          cutscenePoseProgress: 0,
        });

        this.camDesiredPos.set(hx + 2.04, 1.46 + recoil * 0.04, hz + 0.62);
        this.camDesiredLook.set(hx + 1.56, 1.32, hz - 1.05);
        this.applySmoothCamera('act4_wake', dt, camera, 8.5, 0, exhaleFov);
      }
    } else {
      // Beat 7: Pulls back to strict behind-the-back over-shoulder shot + smooth equip_helm animation
      blackoutAlpha = 0;
      this.setAtmosphereMood('village', dt, 0);
      this.world.kaelHut.setDoorOpen(true);

      if (this.lanternLight) {
        this.lanternLight.intensity = 2.6 + Math.sin(t * 6.5) * 0.16;
      }

      this.player.root.visible = true;
      this.player.root.position.set(hx + 1.56, 0.08, hz - 0.58);
      this.player.root.rotation.set(0, Math.PI, 0);

      subtitleSpeaker = tr('speaker_kael');
      subtitleText = tr('cs_intro_8');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'intro');
      }

      const equipP = THREE.MathUtils.clamp(localT / Math.max(1.2, beat.targetDuration * 0.85), 0, 1);
      if (equipP >= 0.62) {
        this.fireCue('act5_helm', () => {
          this.world.kaelHut.tableHelmProp.visible = false;
          this.player.setHelmVisible(true);
          this.audio.playHelmetEquip();
        });
      }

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
        cutscenePose: 'equip_helm',
        cutscenePoseProgress: equipP,
      });

      const tableHelm = this.world.kaelHut.tableHelmProp;
      const homePos = this.world.kaelHut.tableHelmHomePos;
      const homeRotY = this.world.kaelHut.tableHelmHomeRotY;
      if (equipP < 0.18) {
        tableHelm.visible = true;
        tableHelm.position.copy(homePos);
        tableHelm.rotation.set(0, homeRotY, 0);
      } else if (equipP < 0.62) {
        tableHelm.visible = true;
        const arcP = easeInOutCubic((equipP - 0.18) / 0.44);
        const hasTarget = this.player.getHelmWorldPose(this.helmTargetPos, this.helmTargetQuat);
        if (hasTarget) {
          this.helmMidPos.set(
            homePos.x - 0.05,
            Math.max(homePos.y, this.helmTargetPos.y) + 0.22,
            (homePos.z + this.helmTargetPos.z) * 0.5 - 0.05
          );
          const inv = 1 - arcP;
          this.helmWorkPos
            .set(0, 0, 0)
            .addScaledVector(homePos, inv * inv)
            .addScaledVector(this.helmMidPos, 2 * inv * arcP)
            .addScaledVector(this.helmTargetPos, arcP * arcP);
          tableHelm.position.copy(this.helmWorkPos);

          this.helmEuler.set(0, homeRotY, 0);
          this.helmStartQuat.setFromEuler(this.helmEuler);
          this.helmWorkQuat.slerpQuaternions(this.helmStartQuat, this.helmTargetQuat, arcP);
          tableHelm.quaternion.copy(this.helmWorkQuat);
        }
      } else {
        tableHelm.visible = false;
      }

      const pCam = easeInOutCubic(beatP);
      this.camDesiredPos.set(
        hx + THREE.MathUtils.lerp(2.18, 1.96, pCam),
        THREE.MathUtils.lerp(1.56, 1.5, pCam),
        THREE.MathUtils.lerp(hz + 1.05, hz + 0.58, pCam)
      );
      this.camDesiredLook.set(hx + 1.56, THREE.MathUtils.lerp(1.28, 1.36, pCam), hz - 1.15);
      this.applySmoothCamera('act5_equip', dt, camera, 5.5, 0, DEFAULT_CAMERA_FOV);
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
    this.player.root.visible = true;
    this.player.setHelmVisible(true);
    this.setAtmosphereMood('village', 0);
    this.audio.setMusicZone('village');
  }

  // ---------------------------------------------------------------------------
  // RIVER RESCUE MINI-FLASHBACK (~10–12s, Isolated Riverbank -> Ashenbrook Poster)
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
      loadVRMCharacterFromUrl('models/player.vrm', {
        targetHeight: 1.56,
        bodyWidthScale: 0.96,
        outfitStyle: 'villager_male',
        topColorHex: 0x3b4452,
        bottomColorHex: 0x262930,
        accentColorHex: 0x62574c,
        wearShadowHelm: false,
        rimRole: 'npc',
        priority: true,
      }),
      loadVRMCharacterFromUrl('models/npc_male.vrm', {
        targetHeight: 1.74,
        bodyWidthScale: 1.02,
        outfitStyle: 'merchant',
        topColorHex: 0x5d4734,
        bottomColorHex: 0x3a2f27,
        accentColorHex: 0x8d6c45,
        clothingTintHex: 0x574332,
        hairTintHex: 0xa8a298,
        rimRole: 'npc',
        priority: true,
      }),
      loadVRMCharacterFromUrl('models/npc_female.vrm', {
        targetHeight: 1.66,
        bodyWidthScale: 0.92,
        outfitStyle: 'villager_female',
        topColorHex: 0x3f5e4d,
        bottomColorHex: 0x3b352c,
        accentColorHex: 0x9c896d,
        clothingTintHex: 0x3f5e4d,
        hairTintHex: 0x241c1a,
        rimRole: 'npc',
        priority: true,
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
          const isVRM0 = bram.vrm.meta?.metaVersion === '0';
          const lantern = createHandheldLantern();
          lantern.position.set(isVRM0 ? 0.03 : -0.03, -0.02, 0.04);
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
      this.riverWaterTex.offset.y -= dt * 0.55;
    }
    if (this.riverFoamTex) {
      this.riverFoamTex.offset.y -= dt * 0.32;
    }

    if (!this.riverActorsReady && this.riverLoadingStarted) {
      this.setAtmosphereMood('river_mist', dt);
      camera.position.set(rx + 0.5, 1.1, rz - 9.0);
      camera.lookAt(rx + 3.4, 0.3, rz);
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
      // Beat 0: Misty riverbank rescue (Bram & Lin rush to unconscious young Kael with lantern)
      this.setAtmosphereMood('river_mist', dt, 0);
      blackoutAlpha = Math.max(0, 1 - localT / 0.55);
      subtitleSpeaker = tr('npc_elder_bram_name');
      subtitleText = tr('cs_river_1');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'river');
      }

      const { youngKael, bram, lin } = this.riverActors;
      this.poseActor(youngKael, rx + 3.35, 0.16, rz, -1.2, 0, dt, t, true, 0, 'fall_down', 1);

      const approachP = easeInOutCubic(Math.min(1, beatP / 0.48));
      const kneelP = THREE.MathUtils.clamp((beatP - 0.48) / 0.34, 0, 1);

      const bx = THREE.MathUtils.lerp(rx + 8.6, rx + 4.35, approachP);
      const bz = THREE.MathUtils.lerp(rz + 3.2, rz + 0.75, approachP);
      const bramYaw = Math.atan2(rx + 3.35 - bx, rz - bz);
      this.poseActor(
        bram,
        bx,
        0.16 + (bx - (rx + 3.35)) * 0.08,
        bz,
        bramYaw,
        approachP < 0.96 ? 3.1 : 0,
        dt,
        t,
        true,
        0,
        beatP >= 0.48 ? 'kneel_tend' : 'none',
        kneelP
      );

      const lx = THREE.MathUtils.lerp(rx + 8.9, rx + 4.55, approachP);
      const lz = THREE.MathUtils.lerp(rz - 2.6, rz - 0.85, approachP);
      const linYaw = Math.atan2(rx + 3.35 - lx, rz - lz);
      this.poseActor(
        lin,
        lx,
        0.16 + (lx - (rx + 3.35)) * 0.08,
        lz,
        linYaw,
        approachP < 0.96 ? 3.1 : 0,
        dt,
        t,
        true,
        0,
        beatP >= 0.48 ? 'kneel_tend' : 'none',
        kneelP
      );

      if (this.riverLanternLight) {
        this.riverLanternLight.position.set(bx - 0.35, THREE.MathUtils.lerp(1.25, 0.75, kneelP), bz);
        this.riverLanternLight.intensity = 3.5 + Math.sin(t * 7.8) * 0.28 + Math.cos(t * 13.4) * 0.16;
      }

      const camP = easeInOutCubic(beatP);
      this.camDesiredPos.set(
        THREE.MathUtils.lerp(rx + 1.0, rx + 2.15, camP),
        THREE.MathUtils.lerp(0.85, 1.08, camP),
        THREE.MathUtils.lerp(rz - 7.8, rz - 2.6, camP)
      );
      this.camDesiredLook.set(rx + 3.6, 0.45, rz + 0.1);
      this.applySmoothCamera('river_bank', dt, camera, 5.2, 0, 52);
    } else {
      // Beat 1: Soft fade back to Ashenbrook poster — heroic low angle on adult Kael (18)
      subtitleSpeaker = tr('speaker_kael');
      subtitleText = tr('cs_river_2');
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, 'river');
      }

      if (localT < 0.3) {
        blackoutAlpha = easeInOutCubic(localT / 0.3);
      } else if (localT < 0.75) {
        blackoutAlpha = 1 - easeOutCubic((localT - 0.3) / 0.45);
      } else {
        blackoutAlpha = 0;
      }

      const posterPos = this.world.recruitmentPoster.position;
      const kx = posterPos.x + 1.45;
      const kz = posterPos.z + 1.45;
      const ky = this.world.getGroundHeight(kx, kz);

      if (localT >= 0.28) {
        this.fireCue(
          'river_back_to_village',
          () => {
            this.disposeRiverActors();
            this.disposeRiverDiorama();
            this.setAtmosphereMood('village', 0);
            this.audio.setMusicZone('village');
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
