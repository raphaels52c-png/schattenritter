import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { VRM, VRMHumanBoneName, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { createAnimeToonMaterial, createContactShadowMesh, createOutlineMaterial } from './animeShaders';
import type { AnimationMode, CharacterActionState, CharacterModelSource, NPCPoseStyle } from './types';

export type CutsceneActorPose =
  | 'none'
  | 'cower_shield'
  | 'fall_down'
  | 'kick_door'
  | 'lunge_slash'
  | 'look_around'
  | 'equip_helm'
  | 'kneel_tend';

export type MedievalOutfitStyle =
  | 'none'
  | 'villager_child'
  | 'villager_male'
  | 'villager_female'
  | 'merchant'
  | 'noble_female'
  | 'guard'
  | 'blacksmith'
  | 'royal'
  | 'priestess'
  | 'bandit_axe_brute'
  | 'bandit_dagger_skirmisher'
  | 'bandit_armored_captain'
  | 'bandit_spear_scout'
  | 'assassin_heavy'
  | 'assassin_swift'
  | 'shadow_scout';

// ---------------------------------------------------------------------------
// Organische Anime-Geometrie-Builder (Loft & CatmullRomCurve3 — NULL Röhren/Kugeln!)
// ---------------------------------------------------------------------------

export interface LoftRing {
  y: number;
  rx: number;
  rz: number;
  ox?: number;
  oz?: number;
}

export function createSmoothedLoftGeometry(
  rings: LoftRing[],
  radialSegments = 16,
  _verticalSubdivisions = 1,
  capBottom = true,
  capTop = true
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const minY = rings[0].y;
  const maxY = rings[rings.length - 1].y;
  const spanY = Math.max(0.0001, maxY - minY);
  const cols = radialSegments + 1;

  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    const v = (ring.y - minY) / spanY;
    const ox = ring.ox ?? 0;
    const oz = ring.oz ?? 0;
    for (let s = 0; s <= radialSegments; s++) {
      const u = s / radialSegments;
      const theta = (u - 0.5) * Math.PI * 2;
      positions.push(ox + Math.sin(theta) * ring.rx, ring.y, oz + Math.cos(theta) * ring.rz);
      uvs.push(u, v);
    }
  }

  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < radialSegments; s++) {
      const a = r * cols + s;
      const b = a + 1;
      const c = (r + 1) * cols + s;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  if (capBottom && rings[0].rx > 0.003) {
    const centerIdx = positions.length / 3;
    positions.push(rings[0].ox ?? 0, rings[0].y, rings[0].oz ?? 0);
    uvs.push(0.5, 0);
    for (let s = 0; s < radialSegments; s++) indices.push(centerIdx, s + 1, s);
  }
  if (capTop && rings[rings.length - 1].rx > 0.003) {
    const lastRow = (rings.length - 1) * cols;
    const centerIdx = positions.length / 3;
    const topRing = rings[rings.length - 1];
    positions.push(topRing.ox ?? 0, topRing.y, topRing.oz ?? 0);
    uvs.push(0.5, 1);
    for (let s = 0; s < radialSegments; s++) indices.push(centerIdx, lastRow + s, lastRow + s + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createSculptedProfileGeometry(
  rings: LoftRing[],
  radialSegments = 16,
  capBottom = true,
  capTop = true
): THREE.BufferGeometry {
  return createSmoothedLoftGeometry(rings, radialSegments, 1, capBottom, capTop);
}

/** Organischer Anime-Kopf mit spitzem Kinn, Kieferlinie & Gesichtskontur (u = 0.5 exakt vorne). */
export function createOrganicAnimeHeadGeometry(): THREE.BufferGeometry {
  return createSmoothedLoftGeometry(
    [
      { y: -0.02, rx: 0.044, rz: 0.046, oz: -0.01 }, // Halsansatz
      { y: 0.005, rx: 0.028, rz: 0.032, oz: 0.022 }, // Kinn-Spitze
      { y: 0.032, rx: 0.068, rz: 0.072, oz: 0.014 }, // Kiefer / Unterwangen
      { y: 0.078, rx: 0.094, rz: 0.098, oz: 0.008 }, // Wangen / Mund
      { y: 0.122, rx: 0.104, rz: 0.108, oz: 0.004 }, // Augenpartie
      { y: 0.168, rx: 0.102, rz: 0.106, oz: 0.0 },   // Stirn
      { y: 0.205, rx: 0.082, rz: 0.088, oz: -0.005 },
      { y: 0.232, rx: 0.042, rz: 0.046, oz: -0.008 }, // Schädeldach
    ],
    14,
    1,
    true,
    true
  );
}

/** Geschwungene 3D-Anime-Haarsträhnen aus CatmullRomCurve3 (Pony, Seitensträhnen, Nacken). */
export function createSculptedAnimeHairGeometry(style: 'short' | 'long'): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const addLock = (pts: [number, number, number][], radius = 0.034) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    parts.push(new THREE.TubeGeometry(curve, 7, radius, 5, false));
  };

  // Kronen-Schale aus geschwungenen Oberkopf-Strähnen
  for (let i = -3; i <= 3; i++) {
    const ax = i * 0.034;
    const crownDrop = Math.abs(i) * 0.012;
    addLock(
      [
        [ax * 0.5, 0.242 - crownDrop * 0.4, 0.03],
        [ax * 0.95, 0.215 - crownDrop * 0.6, -0.04],
        [ax * 1.1, 0.135 - crownDrop, -0.105],
        [ax * 0.85, style === 'long' ? -0.12 : 0.01, style === 'long' ? -0.125 : -0.092],
      ],
      style === 'long' ? 0.044 : 0.04
    );
  }

  // Dynamischer Pony über der Stirn
  for (const [px, dip, r] of [
    [-0.068, 0.145, 0.028],
    [-0.025, 0.132, 0.03],
    [0.028, 0.138, 0.03],
    [0.07, 0.148, 0.028],
  ] as [number, number, number][]) {
    addLock(
      [
        [px * 0.45, 0.236, 0.02],
        [px * 0.85, 0.2, 0.092],
        [px * 1.05, dip, 0.112],
      ],
      r
    );
  }

  // Wangen-rahmende Seitensträhnen
  for (const side of [-1, 1]) {
    addLock(
      [
        [side * 0.075, 0.208, 0.02],
        [side * 0.114, 0.13, 0.055],
        [side * 0.105, style === 'long' ? 0.005 : 0.045, 0.062],
      ],
      0.03
    );
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged ?? new THREE.BoxGeometry(0.22, 0.24, 0.22);
}

/** Anatomischer mittelalterlicher Tunika-/Westen-Torso mit Kragen, Schulterbreite & Taille. */
export function createSculptedAnimeTorsoGeometry(): THREE.BufferGeometry {
  return createSmoothedLoftGeometry(
    [
      { y: -0.08, rx: 0.195, rz: 0.135 }, // Tunika-Saum über Hüfte
      { y: 0.0, rx: 0.165, rz: 0.118 },   // Hüftgelenk
      { y: 0.15, rx: 0.138, rz: 0.102 },  // Schmale Taille mit Gürtel
      { y: 0.34, rx: 0.172, rz: 0.118 },  // Brustkorb
      { y: 0.49, rx: 0.205, rz: 0.124 },  // Schultern
      { y: 0.56, rx: 0.082, rz: 0.072 },  // Kragen
      { y: 0.62, rx: 0.058, rz: 0.058 },  // Hals
    ],
    12,
    1,
    true,
    true
  );
}

/** Organischer Arm (Schulter -> Bizeps -> Ellbogen -> Unterarm -> Hand, Ursprung y = 0 Schulter). */
export function createSculptedAnimeArmGeometry(): THREE.BufferGeometry {
  return createSmoothedLoftGeometry(
    [
      { y: -0.53, rx: 0.03, rz: 0.042 },  // Handspitze
      { y: -0.45, rx: 0.034, rz: 0.04 },  // Handgelenk
      { y: -0.27, rx: 0.044, rz: 0.046 }, // Unterarm / Ärmelstulpe
      { y: -0.22, rx: 0.041, rz: 0.042 }, // Ellbogen
      { y: -0.05, rx: 0.054, rz: 0.054 }, // Oberarm / Schulterbausch
      { y: 0.01, rx: 0.046, rz: 0.048 },  // Schulterrundung
    ],
    10,
    1,
    true,
    true
  );
}

/** Organisches Bein + Waden-Stiefel mit geformter Fußspitze (Ursprung y = 0 Hüfte, Sohle bei y = -0.78). */
export function createSculptedAnimeLegBootGeometry(): THREE.BufferGeometry {
  return createSmoothedLoftGeometry(
    [
      { y: -0.78, rx: 0.056, rz: 0.112, oz: 0.042 }, // Flache Stiefelsohle (+Z nach vorn!)
      { y: -0.72, rx: 0.054, rz: 0.105, oz: 0.036 }, // Stiefelspann
      { y: -0.66, rx: 0.046, rz: 0.056, oz: 0.008 }, // Knöchel
      { y: -0.52, rx: 0.064, rz: 0.068, oz: -0.004 },// Gewölbte Wade / Stiefelstulpe
      { y: -0.37, rx: 0.056, rz: 0.058, oz: 0.004 }, // Knie
      { y: -0.15, rx: 0.076, rz: 0.078, oz: 0.0 },   // Oberschenkel
      { y: 0.01, rx: 0.074, rz: 0.076, oz: 0.0 },    // Hüftansatz
    ],
    10,
    1,
    true,
    true
  );
}

// ---------------------------------------------------------------------------
// Zentraler VRM-Buffer-Cache & Non-Blocking Sequenz-Queue (Spieler zuerst!)
// ---------------------------------------------------------------------------

const vrmBufferCache = new Map<string, Promise<ArrayBuffer>>();

let activeLoadGeneration = 0;
let resolvePlayerGate: (() => void) | null = null;
let playerLoadedGate = new Promise<void>((resolve) => {
  resolvePlayerGate = resolve;
});
let playerGateOpened = false;

export function beginNewVRMGeneration(): number {
  activeLoadGeneration += 1;
  playerGateOpened = false;
  playerLoadedGate = new Promise<void>((resolve) => {
    resolvePlayerGate = resolve;
  });
  backgroundVRMQueue = Promise.resolve();
  return activeLoadGeneration;
}

function openPlayerLoadedGate(gen: number): void {
  if (gen === activeLoadGeneration && !playerGateOpened) {
    playerGateOpened = true;
    resolvePlayerGate?.();
  }
}

let backgroundVRMQueue: Promise<void> = Promise.resolve();

function enqueueBackgroundVRM<T>(task: () => Promise<T>): Promise<T | null> {
  const capturedGen = activeLoadGeneration;
  const gateRef = playerLoadedGate;
  const result = backgroundVRMQueue.then(async () => {
    await gateRef;
    if (capturedGen !== activeLoadGeneration) return null;
    await new Promise<void>((r) => window.setTimeout(r, 15));
    if (capturedGen !== activeLoadGeneration) return null;
    return task();
  });
  backgroundVRMQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

export function resolveAssetUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL || './';
  const cleanRel = relativePath.replace(/^\/+/, '');
  return base.endsWith('/') ? `${base}${cleanRel}` : `${base}/${cleanRel}`;
}

async function fetchVRMArrayBuffer(url: string): Promise<ArrayBuffer> {
  let pending = vrmBufferCache.get(url);
  if (!pending) {
    pending = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`VRM konnte nicht geladen werden (${res.status}): ${url}`);
      const buf = await res.arrayBuffer();
      if (buf.byteLength < 12) throw new Error(`Ungültige VRM-Datei: ${url}`);
      const magic = new Uint8Array(buf, 0, 4);
      if (magic[0] !== 0x67 || magic[1] !== 0x6c || magic[2] !== 0x54 || magic[3] !== 0x46) {
        throw new Error(`Kein gültiger glTF/VRM-Header: ${url}`);
      }
      return buf;
    })().catch((err) => {
      vrmBufferCache.delete(url);
      throw err;
    });
    vrmBufferCache.set(url, pending);
  }
  const cached = await pending;
  return cached.slice(0);
}

function createVRMGLTFLoader(withDraco = false): { loader: GLTFLoader; dispose: () => void } {
  const loader = new GLTFLoader();
  let dracoLoader: DRACOLoader | null = null;
  if (withDraco) {
    dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
    loader.setDRACOLoader(dracoLoader);
  }
  loader.register((parser) => new VRMLoaderPlugin(parser));
  return {
    loader,
    dispose: () => dracoLoader?.dispose(),
  };
}

// ---------------------------------------------------------------------------
// Natürlicher VRM Humanoid Animator ("kein Stock im Arsch")
// Entspannte Contrapposto-Idle, flüssiger Lauf-/Sprint-Zyklus mit Hüft-/Schulter-
// Gegenrotation & Fußabrollen, dynamische 3-Hit-Kombo & 8 individuelle NPC-Posen!
// ---------------------------------------------------------------------------

export interface VRMAnimationInput {
  dt: number;
  elapsed: number;
  moveSpeedNormalized: number;
  actualGroundSpeed?: number;
  turnLean?: number;
  landingSquash?: number;
  isGrounded: boolean;
  verticalVelocity: number;
  actionState: CharacterActionState;
  attackProgress: number;
  comboStep: number;
  isShadowAiming: boolean;
  hasSwordInHand: boolean;
  headLookYaw?: number;
  poseStyle?: NPCPoseStyle;
  enemyPose?: 'normal' | 'windup' | 'attack' | 'stagger';
  enemyPoseProgress?: number;
  cutscenePose?: CutsceneActorPose;
  cutscenePoseProgress?: number;
  skipSpringUpdate?: boolean;
}

export class VRMHumanoidAnimator {
  public readonly vrm: VRM;
  private readonly f: -1 | 1; // VRM0: -1 (forward=-Z, left=-X), VRM1: +1 (forward=+Z, left=+X)
  private readonly idlePhase = Math.random() * Math.PI * 2;
  private walkCycle = Math.random() * Math.PI * 2;
  private blinkTimer = 1.6 + Math.random() * 3.2;
  private blinkDuration = 0.14;
  private blinkElapsed = -1;

  // Vollständige gecachte normalisierte Humanoid-Bones
  private readonly hips: THREE.Object3D | null;
  private readonly spine: THREE.Object3D | null;
  private readonly chest: THREE.Object3D | null;
  private readonly upperChest: THREE.Object3D | null;
  private readonly neck: THREE.Object3D | null;
  private readonly head: THREE.Object3D | null;
  private readonly leftShoulder: THREE.Object3D | null;
  private readonly rightShoulder: THREE.Object3D | null;
  private readonly leftUpperArm: THREE.Object3D | null;
  private readonly leftLowerArm: THREE.Object3D | null;
  private readonly leftHand: THREE.Object3D | null;
  private readonly rightUpperArm: THREE.Object3D | null;
  private readonly rightLowerArm: THREE.Object3D | null;
  private readonly rightHand: THREE.Object3D | null;
  private readonly rightThumbMetacarpal: THREE.Object3D | null;
  private readonly rightThumbProximal: THREE.Object3D | null;
  private readonly rightThumbDistal: THREE.Object3D | null;
  private readonly rightIndexProximal: THREE.Object3D | null;
  private readonly rightIndexIntermediate: THREE.Object3D | null;
  private readonly rightIndexDistal: THREE.Object3D | null;
  private readonly rightMiddleProximal: THREE.Object3D | null;
  private readonly rightMiddleIntermediate: THREE.Object3D | null;
  private readonly rightMiddleDistal: THREE.Object3D | null;
  private readonly rightRingProximal: THREE.Object3D | null;
  private readonly rightRingIntermediate: THREE.Object3D | null;
  private readonly rightRingDistal: THREE.Object3D | null;
  private readonly rightLittleProximal: THREE.Object3D | null;
  private readonly rightLittleIntermediate: THREE.Object3D | null;
  private readonly rightLittleDistal: THREE.Object3D | null;
  private readonly leftUpperLeg: THREE.Object3D | null;
  private readonly leftLowerLeg: THREE.Object3D | null;
  private readonly leftFoot: THREE.Object3D | null;
  private readonly rightUpperLeg: THREE.Object3D | null;
  private readonly rightLowerLeg: THREE.Object3D | null;
  private readonly rightFoot: THREE.Object3D | null;

  private readonly restHipsX: number;
  private readonly restHipsY: number;

  constructor(vrm: VRM) {
    this.vrm = vrm;
    this.f = vrm.meta?.metaVersion === '0' ? -1 : 1;

    const getBone = (name: VRMHumanBoneName) => vrm.humanoid?.getNormalizedBoneNode(name) ?? null;

    this.hips = getBone(VRMHumanBoneName.Hips);
    this.spine = getBone(VRMHumanBoneName.Spine);
    this.chest = getBone(VRMHumanBoneName.Chest);
    this.upperChest = getBone(VRMHumanBoneName.UpperChest);
    this.neck = getBone(VRMHumanBoneName.Neck);
    this.head = getBone(VRMHumanBoneName.Head);
    this.leftShoulder = getBone(VRMHumanBoneName.LeftShoulder);
    this.rightShoulder = getBone(VRMHumanBoneName.RightShoulder);
    this.leftUpperArm = getBone(VRMHumanBoneName.LeftUpperArm);
    this.leftLowerArm = getBone(VRMHumanBoneName.LeftLowerArm);
    this.leftHand = getBone(VRMHumanBoneName.LeftHand);
    this.rightUpperArm = getBone(VRMHumanBoneName.RightUpperArm);
    this.rightLowerArm = getBone(VRMHumanBoneName.RightLowerArm);
    this.rightHand = getBone(VRMHumanBoneName.RightHand);
    this.rightThumbMetacarpal = getBone(VRMHumanBoneName.RightThumbMetacarpal);
    this.rightThumbProximal = getBone(VRMHumanBoneName.RightThumbProximal);
    this.rightThumbDistal = getBone(VRMHumanBoneName.RightThumbDistal);
    this.rightIndexProximal = getBone(VRMHumanBoneName.RightIndexProximal);
    this.rightIndexIntermediate = getBone(VRMHumanBoneName.RightIndexIntermediate);
    this.rightIndexDistal = getBone(VRMHumanBoneName.RightIndexDistal);
    this.rightMiddleProximal = getBone(VRMHumanBoneName.RightMiddleProximal);
    this.rightMiddleIntermediate = getBone(VRMHumanBoneName.RightMiddleIntermediate);
    this.rightMiddleDistal = getBone(VRMHumanBoneName.RightMiddleDistal);
    this.rightRingProximal = getBone(VRMHumanBoneName.RightRingProximal);
    this.rightRingIntermediate = getBone(VRMHumanBoneName.RightRingIntermediate);
    this.rightRingDistal = getBone(VRMHumanBoneName.RightRingDistal);
    this.rightLittleProximal = getBone(VRMHumanBoneName.RightLittleProximal);
    this.rightLittleIntermediate = getBone(VRMHumanBoneName.RightLittleIntermediate);
    this.rightLittleDistal = getBone(VRMHumanBoneName.RightLittleDistal);
    this.leftUpperLeg = getBone(VRMHumanBoneName.LeftUpperLeg);
    this.leftLowerLeg = getBone(VRMHumanBoneName.LeftLowerLeg);
    this.leftFoot = getBone(VRMHumanBoneName.LeftFoot);
    this.rightUpperLeg = getBone(VRMHumanBoneName.RightUpperLeg);
    this.rightLowerLeg = getBone(VRMHumanBoneName.RightLowerLeg);
    this.rightFoot = getBone(VRMHumanBoneName.RightFoot);

    this.restHipsX = this.hips?.position.x ?? 0;
    this.restHipsY = this.hips?.position.y ?? 0;

    // Sofort auf entspannte Contrapposto-Standhaltung setzen (NIEMALS T-Pose auf Frame 0!)
    this.applyImmediateRelaxedPose();
  }

  private applyImmediateRelaxedPose(): void {
    const f = this.f;
    if (this.hips) {
      this.hips.position.y = this.restHipsY - 0.004;
      this.hips.rotation.set(0, 0, 0);
    }
    if (this.leftShoulder) this.leftShoulder.rotation.set(0, 0, -f * 0.08);
    if (this.rightShoulder) this.rightShoulder.rotation.set(0, 0, f * 0.08);
    if (this.leftUpperArm) this.leftUpperArm.rotation.set(-f * 0.04, 0.04, -f * 1.28);
    if (this.rightUpperArm) this.rightUpperArm.rotation.set(-f * 0.04, -0.04, f * 1.28);
    if (this.leftLowerArm) this.leftLowerArm.rotation.set(0, f * 0.24, 0);
    if (this.rightLowerArm) this.rightLowerArm.rotation.set(0, -f * 0.24, 0);
    if (this.leftUpperLeg) this.leftUpperLeg.rotation.set(-f * 0.02, 0.03, f * 0.026);
    if (this.leftLowerLeg) this.leftLowerLeg.rotation.set(f * 0.05, 0, 0);
    if (this.leftFoot) this.leftFoot.rotation.set(-f * 0.02, 0, 0);
    if (this.rightUpperLeg) this.rightUpperLeg.rotation.set(-f * 0.02, -0.03, -f * 0.026);
    if (this.rightLowerLeg) this.rightLowerLeg.rotation.set(f * 0.05, 0, 0);
    if (this.rightFoot) this.rightFoot.rotation.set(-f * 0.02, 0, 0);
    this.vrm.update(0.016);
  }

  private lerpRot(bone: THREE.Object3D | null, tx: number, ty: number, tz: number, alpha: number): void {
    if (!bone) return;
    bone.rotation.x = THREE.MathUtils.lerp(bone.rotation.x, tx, alpha);
    bone.rotation.y = THREE.MathUtils.lerp(bone.rotation.y, ty, alpha);
    bone.rotation.z = THREE.MathUtils.lerp(bone.rotation.z, tz, alpha);
  }

  private updateBlink(dt: number): void {
    const em = this.vrm.expressionManager;
    if (!em) return;

    if (this.blinkElapsed >= 0) {
      this.blinkElapsed += dt;
      if (this.blinkElapsed >= this.blinkDuration) {
        em.setValue('blink', 0);
        this.blinkElapsed = -1;
        this.blinkTimer = 2.2 + Math.random() * 4.0;
      } else {
        const val = Math.sin((this.blinkElapsed / this.blinkDuration) * Math.PI);
        em.setValue('blink', val);
      }
    } else {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkElapsed = 0;
      }
    }
  }

  public update(input: VRMAnimationInput): void {
    const {
      dt,
      elapsed,
      moveSpeedNormalized,
      actualGroundSpeed,
      turnLean = 0,
      landingSquash = 0,
      isGrounded,
      actionState,
      attackProgress,
      comboStep,
      isShadowAiming,
      hasSwordInHand,
      headLookYaw = 0,
      poseStyle = 'idle_relaxed',
      enemyPose = 'normal',
      enemyPoseProgress = 0,
      cutscenePose = 'none',
      cutscenePoseProgress = 0,
      skipSpringUpdate = false,
    } = input;

    const f = this.f;
    const ph = this.idlePhase;
    const isSkill = actionState === 'skillQ' || actionState === 'skillE' || actionState === 'skillR';
    const isAttacking = actionState === 'attack1' || actionState === 'attack2' || actionState === 'attack3';

    // Schritt-Zyklus direkt an die echte Laufgeschwindigkeit koppeln -> butterweicher Gang ohne Foot-Sliding!
    const isHovering = actionState === 'hover';
    if (moveSpeedNormalized > 0.03 && isGrounded && !isHovering) {
      const cadence =
        actualGroundSpeed !== undefined
          ? Math.max(4.4, actualGroundSpeed * 1.38)
          : 6.4 + moveSpeedNormalized * 6.2;
      this.walkCycle += dt * cadence;
    }

    const s = Math.sin(this.walkCycle);
    const c = Math.cos(this.walkCycle);
    const breath = Math.sin(elapsed * 2.0 + ph);
    const slowSway = Math.sin(elapsed * 0.52 + ph);
    const glanceWave = Math.sin(elapsed * 0.38 + ph * 1.3);
    const headIdleScan = Math.sign(glanceWave) * Math.pow(Math.max(0.0001, Math.abs(glanceWave)), 1.8) * 0.16;

    // -----------------------------------------------------------------------
    // 1. NORMALE, NATÜRLICHE IDLE-POSE (Füße parallel & hüftbreit, KEINE Rabona-Stellung!)
    // -----------------------------------------------------------------------
    let hipsOffsetY = -0.004 + breath * 0.004;
    let hipsShiftX = 0;
    let hipsPitch = 0.01;
    let hipsYaw = slowSway * 0.012;
    let hipsRoll = 0;

    let spineLean = 0.014 + breath * 0.016;
    let spineYaw = -slowSway * 0.01;
    let spineRoll = 0;
    let chestLean = 0.01 + breath * 0.028;

    let leftShoulderDrop = 0.11 - breath * 0.022;
    let rightShoulderDrop = 0.11 - breath * 0.022;

    // Beide Füße exakt parallel & hüftbreit flach auf dem Boden, Knie ganz minimal locker
    let leftThighFwd = 0.02;
    let leftThighOut = 0.026;
    let leftThighYaw = 0.03;
    let leftKneeBack = 0.05;
    let leftFootPitch = -0.02;

    let rightThighFwd = 0.02;
    let rightThighOut = 0.026;
    let rightThighYaw = -0.03;
    let rightKneeBack = 0.05;
    let rightFootPitch = -0.02;

    // Arme entspannt an den Seiten (~75°) mit sanft gebeugten Ellbogen & minimaler Atembewegung
    let leftArmDown = 1.32 + breath * 0.012;
    let leftArmFwd = 0.04 + slowSway * 0.014;
    let leftArmYaw = 0.05;
    let leftElbowBend = 0.26 + breath * 0.018;
    let leftElbowPitch = 0;
    let leftWristRoll = 0.06;

    let rightArmDown = hasSwordInHand ? 1.18 + breath * 0.012 : 1.32 + breath * 0.012;
    let rightArmFwd = hasSwordInHand ? 0.2 : 0.04 - slowSway * 0.014;
    let rightArmYaw = hasSwordInHand ? -0.08 : -0.05;
    let rightElbowBend = hasSwordInHand ? 0.42 : 0.26 + breath * 0.018;
    let rightElbowPitch = 0;
    let rightWristRoll = 0.06;

    let autoHeadYaw = headIdleScan;
    let headPitch = -0.012 + Math.sin(elapsed * 0.72 + ph) * 0.02;
    let headRoll = 0.022 * Math.sin(elapsed * 0.42 + ph);

    // -----------------------------------------------------------------------
    // 2. INDIVIDUELLE NPC-POSEN (wenn im Stand)
    // -----------------------------------------------------------------------
    if (moveSpeedNormalized <= 0.05 && !isAttacking && !isSkill && isGrounded && !isHovering && enemyPose === 'normal') {
      switch (poseStyle) {
        case 'guard_ready': {
          hipsOffsetY = -0.014 + breath * 0.005;
          hipsYaw = -0.11;
          hipsRoll = 0.028;
          spineLean = 0.018 + breath * 0.014;
          spineYaw = 0.09;
          leftThighFwd = 0.12;
          leftThighOut = 0.11;
          leftKneeBack = 0.17;
          leftFootPitch = -0.05;
          rightThighFwd = -0.1;
          rightThighOut = 0.1;
          rightKneeBack = 0.14;
          rightFootPitch = -0.13;

          rightArmDown = 0.96;
          rightArmFwd = 0.44;
          rightArmYaw = -0.18;
          rightElbowBend = 0.88 + breath * 0.02;
          leftArmDown = 1.08;
          leftArmFwd = 0.18;
          leftArmYaw = 0.28;
          leftElbowBend = 0.72;
          autoHeadYaw = Math.sin(elapsed * 0.42 + ph) * 0.24;
          break;
        }
        case 'merchant_gesture': {
          const g1 = Math.sin(elapsed * 2.3 + ph);
          const g2 = Math.cos(elapsed * 1.7 + ph * 0.7);
          hipsRoll = 0.042 * g2;
          spineLean = 0.065 + g1 * 0.025;
          spineYaw = g2 * 0.095;

          rightArmDown = 0.98 - g1 * 0.08;
          rightArmFwd = 0.46 + g1 * 0.14;
          rightArmYaw = -0.22 + g2 * 0.14;
          rightElbowBend = 0.98 + g1 * 0.18;

          leftArmDown = 1.04 + g2 * 0.06;
          leftArmFwd = 0.34 - g1 * 0.1;
          leftArmYaw = 0.24 - g2 * 0.12;
          leftElbowBend = 0.86 - g2 * 0.14;

          headPitch = 0.04 + g1 * 0.04;
          autoHeadYaw = g2 * 0.18;
          break;
        }
        case 'blacksmith_work': {
          const cycle = (elapsed * 0.92 + ph * 0.2) % 1.0;
          let hammerLift = 0;
          if (cycle < 0.52) {
            hammerLift = THREE.MathUtils.smoothstep(cycle, 0.0, 0.52);
          } else if (cycle < 0.68) {
            hammerLift = 1 - THREE.MathUtils.smoothstep(cycle, 0.52, 0.68);
          } else {
            hammerLift = Math.sin(((cycle - 0.68) / 0.32) * Math.PI) * 0.16;
          }

          hipsOffsetY = -0.025 + hammerLift * 0.02;
          hipsYaw = -0.14 + hammerLift * 0.12;
          spineLean = 0.22 - hammerLift * 0.14;
          spineYaw = 0.16 - hammerLift * 0.32;
          leftThighFwd = 0.22;
          leftThighOut = 0.12;
          leftKneeBack = 0.3;
          leftFootPitch = -0.08;
          rightThighFwd = -0.16;
          rightThighOut = 0.11;
          rightKneeBack = 0.2;
          rightFootPitch = -0.24;

          rightShoulderDrop = 0.04 - hammerLift * 0.18;
          rightArmDown = THREE.MathUtils.lerp(0.95, 0.22, hammerLift);
          rightArmFwd = THREE.MathUtils.lerp(0.52, 1.48, hammerLift);
          rightArmYaw = -0.12;
          rightElbowBend = THREE.MathUtils.lerp(0.58, 1.12, hammerLift);

          leftArmDown = 0.94;
          leftArmFwd = 0.54;
          leftArmYaw = 0.28;
          leftElbowBend = 0.78;
          headPitch = 0.18 - hammerLift * 0.06;
          autoHeadYaw = 0.04;
          break;
        }
        case 'arms_crossed': {
          hipsYaw = -0.095;
          hipsRoll = 0.062 + slowSway * 0.018;
          spineLean = -0.02 + breath * 0.016;
          spineRoll = -0.048;
          leftArmDown = 0.98;
          leftArmFwd = 0.52;
          leftArmYaw = 0.52;
          leftElbowBend = 1.45;
          leftElbowPitch = 0.18;

          rightArmDown = 1.0;
          rightArmFwd = 0.46;
          rightArmYaw = -0.52;
          rightElbowBend = 1.38;
          rightElbowPitch = -0.14;
          autoHeadYaw = Math.sin(elapsed * 0.48 + ph) * 0.18;
          break;
        }
        case 'royal_poise': {
          hipsOffsetY = -0.008 + breath * 0.005;
          hipsYaw = -0.05;
          hipsRoll = 0.032;
          spineLean = -0.012 + breath * 0.016;
          leftArmDown = 1.12;
          leftArmFwd = 0.14;
          leftArmYaw = 0.3;
          leftElbowBend = 0.72;
          rightArmDown = 1.18;
          rightArmFwd = 0.22 + slowSway * 0.04;
          rightArmYaw = -0.18;
          rightElbowBend = 0.58;
          headPitch = -0.03;
          autoHeadYaw = Math.sin(elapsed * 0.36 + ph) * 0.16;
          break;
        }
        case 'priestess_serene': {
          hipsRoll = 0.04 * slowSway;
          spineLean = 0.012 + breath * 0.016;
          rightArmDown = 1.0;
          rightArmFwd = 0.36;
          rightArmYaw = -0.14;
          rightElbowBend = 0.84 + breath * 0.02;

          leftArmDown = 1.05;
          leftArmFwd = 0.38;
          leftArmYaw = 0.42;
          leftElbowBend = 1.24 + breath * 0.02;
          headRoll = 0.045 * Math.sin(elapsed * 0.5 + ph);
          break;
        }
        default:
          break;
      }
    }

    // -----------------------------------------------------------------------
    // 3. SCHWEBEMODUS [V], SPRUNG & AUSDRUCKSSTARKER GEH-/LAUF-/SPRINT-ZYKLUS!
    // -----------------------------------------------------------------------
    if (isHovering) {
      const flyTilt = Math.min(1, moveSpeedNormalized);
      const floatBob = Math.sin(elapsed * 2.5 + ph);
      const gentleDrift = Math.cos(elapsed * 1.65 + ph);

      hipsOffsetY = floatBob * 0.06;
      hipsPitch = 0.06 + flyTilt * 0.34;
      hipsYaw = 0.08 * (1 - flyTilt * 0.5);
      hipsRoll = turnLean * 0.55 + gentleDrift * 0.03;

      spineLean = -0.04 + flyTilt * 0.36;
      chestLean = -0.05 + flyTilt * 0.14 + breath * 0.02;
      spineYaw = -0.07 * (1 - flyTilt * 0.5);
      spineRoll = turnLean * 0.65;

      leftThighFwd = THREE.MathUtils.lerp(0.62, 0.26, flyTilt) + floatBob * 0.05;
      leftThighOut = 0.07;
      leftThighYaw = 0.08;
      leftKneeBack = THREE.MathUtils.lerp(1.04, 0.72, flyTilt) - floatBob * 0.04;
      leftFootPitch = 0.38;

      rightThighFwd = THREE.MathUtils.lerp(-0.14, -0.34, flyTilt) - floatBob * 0.04;
      rightThighOut = 0.06;
      rightThighYaw = -0.06;
      rightKneeBack = THREE.MathUtils.lerp(0.32, 0.44, flyTilt);
      rightFootPitch = 0.42;

      leftShoulderDrop = -0.05;
      rightShoulderDrop = -0.05;
      leftArmDown = THREE.MathUtils.lerp(0.62, 0.84, flyTilt) + floatBob * 0.05;
      leftArmFwd = THREE.MathUtils.lerp(-0.16, -0.58, flyTilt);
      leftArmYaw = -0.18;
      leftElbowBend = THREE.MathUtils.lerp(0.42, 0.28, flyTilt);
      leftWristRoll = -0.12;

      rightArmDown = THREE.MathUtils.lerp(0.62, 0.84, flyTilt) + floatBob * 0.05;
      rightArmFwd = THREE.MathUtils.lerp(-0.16, -0.58, flyTilt);
      rightArmYaw = 0.18;
      rightElbowBend = THREE.MathUtils.lerp(0.42, 0.28, flyTilt);
      rightWristRoll = -0.12;

      autoHeadYaw = -turnLean * 0.45;
      headPitch = -0.05 - flyTilt * 0.34;
      headRoll = turnLean * 0.3;
    } else if (!isGrounded) {
      hipsOffsetY = 0.03;
      hipsYaw = 0.08;
      hipsRoll = 0;
      spineLean = 0.15;
      spineYaw = -0.08;
      leftThighFwd = 0.56;
      leftKneeBack = 0.84;
      leftFootPitch = 0.3;
      rightThighFwd = -0.24;
      rightKneeBack = 0.44;
      rightFootPitch = 0.36;
      leftArmDown = 0.74;
      leftArmFwd = 0.48;
      leftElbowBend = 0.6;
      rightArmDown = 0.78;
      rightArmFwd = 0.28;
      rightElbowBend = 0.54;
      autoHeadYaw = 0;
    } else if (moveSpeedNormalized > 0.03) {
      const m = Math.min(1, moveSpeedNormalized);
      const walkPresence = THREE.MathUtils.smoothstep(m, 0.03, 0.22);
      const runFactor = THREE.MathUtils.smoothstep(m, 0.34, 0.68);
      const sprintFactor = THREE.MathUtils.smoothstep(m, 0.72, 1.0);

      // Kraftvoller Sprint mit dynamischer Vorwärtsneigung (Wuthering-Waves-Sprint!)
      const strideAmp = (0.54 + 0.42 * runFactor + 0.3 * sprintFactor) * walkPresence;
      const doubleStepBounce = Math.abs(s);
      const rawHipY = (-0.008 - doubleStepBounce * (0.018 + 0.022 * runFactor + 0.012 * sprintFactor) + (1 - doubleStepBounce) * (0.028 + 0.032 * runFactor)) * walkPresence;
      hipsOffsetY = Math.max(-0.028, rawHipY);
      hipsShiftX = -s * (0.02 + 0.012 * runFactor) * walkPresence * f;
      hipsYaw = s * (0.17 + 0.12 * runFactor + 0.09 * sprintFactor) * walkPresence;
      hipsRoll = -c * (0.062 + 0.032 * runFactor) * walkPresence + turnLean * 0.44;
      hipsPitch = (0.04 + 0.055 * runFactor + 0.11 * sprintFactor) * walkPresence;

      spineLean = (0.06 + 0.14 * runFactor + 0.26 * sprintFactor) * walkPresence;
      chestLean = (0.03 + 0.06 * runFactor + 0.11 * sprintFactor) * walkPresence + breath * 0.015;
      spineYaw = -s * (0.24 + 0.16 * runFactor + 0.11 * sprintFactor) * walkPresence;
      spineRoll = c * 0.052 * walkPresence + turnLean * 0.68;

      leftShoulderDrop = 0.08 + s * 0.065 * walkPresence;
      rightShoulderDrop = 0.08 - s * 0.065 * walkPresence;

      const kneeLiftAmp = 0.72 + 0.56 * runFactor + 0.34 * sprintFactor;
      leftThighFwd = s * strideAmp + (0.06 + 0.09 * runFactor + 0.1 * sprintFactor) * walkPresence;
      leftThighOut = 0.042;
      leftThighYaw = 0.025;
      leftKneeBack =
        (0.08 + Math.max(0, -c) * kneeLiftAmp + Math.max(0, s) * (0.18 + 0.22 * runFactor)) * walkPresence;
      leftFootPitch =
        (-Math.max(0, s) * (0.28 + 0.12 * runFactor) + Math.max(0, -s) * (0.34 + 0.28 * runFactor)) * walkPresence;

      rightThighFwd = -s * strideAmp + (0.06 + 0.09 * runFactor + 0.1 * sprintFactor) * walkPresence;
      rightThighOut = 0.042;
      rightThighYaw = -0.025;
      rightKneeBack =
        (0.08 + Math.max(0, c) * kneeLiftAmp + Math.max(0, -s) * (0.18 + 0.22 * runFactor)) * walkPresence;
      rightFootPitch =
        (-Math.max(0, -s) * (0.28 + 0.12 * runFactor) + Math.max(0, s) * (0.34 + 0.28 * runFactor)) * walkPresence;

      const armSwing = (0.52 + 0.42 * runFactor + 0.34 * sprintFactor) * walkPresence;
      leftArmDown = 1.24 - 0.1 * runFactor - 0.14 * sprintFactor;
      leftArmFwd = -s * armSwing;
      leftArmYaw = 0.1 + Math.max(0, -s) * 0.2 * walkPresence;
      leftElbowBend =
        0.38 + 0.48 * runFactor + 0.38 * sprintFactor + Math.max(0, -s) * (0.24 + 0.36 * runFactor) * walkPresence;

      if (hasSwordInHand) {
        rightArmDown = 1.06 - 0.08 * sprintFactor;
        rightArmFwd = -0.38 * walkPresence - 0.22 * sprintFactor + s * 0.3 * walkPresence;
        rightArmYaw = -0.15;
        rightElbowBend = 0.44 + 0.22 * runFactor;
      } else {
        rightArmDown = 1.24 - 0.1 * runFactor - 0.14 * sprintFactor;
        rightArmFwd = s * armSwing;
        rightArmYaw = -0.1 - Math.max(0, s) * 0.2 * walkPresence;
        rightElbowBend =
          0.38 + 0.48 * runFactor + 0.38 * sprintFactor + Math.max(0, s) * (0.24 + 0.36 * runFactor) * walkPresence;
      }

      autoHeadYaw = -turnLean * 0.48;
      headPitch = -0.05 * runFactor - 0.14 * sprintFactor;
      headRoll = turnLean * 0.32;
    }

    // Abfedern bei der Landung nach einem Sprung
    if (landingSquash > 0.005 && isGrounded && !isHovering && !isAttacking && !isSkill) {
      hipsOffsetY -= landingSquash * 0.16;
      spineLean += landingSquash * 0.18;
      leftKneeBack += landingSquash * 0.42;
      rightKneeBack += landingSquash * 0.42;
      leftThighFwd += landingSquash * 0.22;
      rightThighFwd += landingSquash * 0.22;
      leftFootPitch -= landingSquash * 0.14;
      rightFootPitch -= landingSquash * 0.14;
    }

    // -----------------------------------------------------------------------
    // 4. SCHATTEN-TELEPORTATION FOKUS-POSE (Shift)
    // -----------------------------------------------------------------------
    if (isShadowAiming) {
      hipsOffsetY = -0.13;
      hipsYaw = -0.18;
      spineLean = 0.28;
      spineYaw = 0.14;
      leftThighFwd = 0.46;
      leftThighOut = 0.08;
      leftKneeBack = 0.72;
      leftFootPitch = -0.22;
      rightThighFwd = -0.24;
      rightThighOut = 0.08;
      rightKneeBack = 0.48;
      rightFootPitch = 0.2;
      leftArmDown = 0.96;
      leftArmFwd = 0.52;
      leftElbowBend = 0.68;
      rightArmDown = 0.98;
      rightArmFwd = -0.38;
      rightElbowBend = 0.42;
      autoHeadYaw = 0;
      headPitch = -0.18;
    }

    // -----------------------------------------------------------------------
    // 5. DYNAMISCHE 3-HIT-KOMBO & Q / E / R KAMPF-SKILLS
    // -----------------------------------------------------------------------
    if (isAttacking) {
      const p = attackProgress;
      autoHeadYaw = 0;
      headRoll = 0;

      if (comboStep === 1) {
        const wind = Math.min(1, p / 0.26);
        const slash = THREE.MathUtils.smoothstep(p, 0.22, 0.66);
        hipsOffsetY = THREE.MathUtils.lerp(-0.04, -0.11, slash);
        hipsYaw = THREE.MathUtils.lerp(-0.34 * wind, 0.46, slash);
        hipsRoll = THREE.MathUtils.lerp(-0.06 * wind, 0.08, slash);
        spineYaw = THREE.MathUtils.lerp(-0.64 * wind, 0.88, slash);
        spineLean = THREE.MathUtils.lerp(-0.06 * wind, 0.28, slash);
        chestLean = 0.08 * slash;

        leftThighFwd = THREE.MathUtils.lerp(0.28, 0.62, slash);
        leftThighOut = 0.1;
        leftKneeBack = THREE.MathUtils.lerp(0.32, 0.74, slash);
        leftFootPitch = -0.1;
        rightThighFwd = THREE.MathUtils.lerp(-0.2, -0.44, slash);
        rightThighOut = 0.1;
        rightKneeBack = THREE.MathUtils.lerp(0.22, 0.28, slash);
        rightFootPitch = 0.32 * slash;

        rightShoulderDrop = THREE.MathUtils.lerp(-0.22 * wind, 0.14, slash);
        rightArmDown = THREE.MathUtils.lerp(0.08, 0.96, slash);
        rightArmFwd = THREE.MathUtils.lerp(1.68 * wind, -0.42, slash);
        rightArmYaw = THREE.MathUtils.lerp(-0.48, 1.05, slash);
        rightElbowBend = THREE.MathUtils.lerp(0.38, 0.18, slash);
        rightWristRoll = THREE.MathUtils.lerp(-0.35, 0.45, slash);

        leftArmDown = 0.86;
        leftArmFwd = THREE.MathUtils.lerp(0.45, -0.48, slash);
        leftElbowBend = 0.68;
      } else if (comboStep === 2) {
        const wind = Math.min(1, p / 0.22);
        const slash = THREE.MathUtils.smoothstep(p, 0.19, 0.66);
        hipsOffsetY = THREE.MathUtils.lerp(-0.08, -0.1, slash);
        hipsYaw = THREE.MathUtils.lerp(0.42 * wind, -0.46, slash);
        spineYaw = THREE.MathUtils.lerp(0.76 * wind, -0.92, slash);
        spineLean = THREE.MathUtils.lerp(0.22, 0.12, slash);

        rightThighFwd = THREE.MathUtils.lerp(0.22, 0.58, slash);
        rightThighOut = 0.11;
        rightKneeBack = THREE.MathUtils.lerp(0.3, 0.7, slash);
        rightFootPitch = -0.08;
        leftThighFwd = THREE.MathUtils.lerp(-0.16, -0.42, slash);
        leftThighOut = 0.09;
        leftKneeBack = 0.28;
        leftFootPitch = 0.28 * slash;

        rightShoulderDrop = THREE.MathUtils.lerp(0.14, -0.18, slash);
        rightArmDown = THREE.MathUtils.lerp(0.98, 0.18, slash);
        rightArmFwd = THREE.MathUtils.lerp(-0.22, 1.48, slash);
        rightArmYaw = THREE.MathUtils.lerp(0.98, -0.65, slash);
        rightElbowBend = 0.24;
        rightWristRoll = THREE.MathUtils.lerp(0.42, -0.35, slash);

        leftArmDown = 0.84;
        leftArmFwd = THREE.MathUtils.lerp(-0.32, 0.55, slash);
        leftElbowBend = 0.66;
      } else {
        const wind = Math.min(1, p / 0.28);
        const cleave = THREE.MathUtils.smoothstep(p, 0.26, 0.72);
        hipsOffsetY = Math.sin(Math.min(1, p / 0.64) * Math.PI) * 0.16 - cleave * 0.14;
        hipsYaw = THREE.MathUtils.lerp(-0.38 * wind, 0.48, cleave);
        spineYaw = THREE.MathUtils.lerp(-0.68 * wind, 0.94, cleave);
        spineLean = THREE.MathUtils.lerp(-0.22 * wind, 0.48, cleave);
        chestLean = THREE.MathUtils.lerp(-0.12 * wind, 0.18, cleave);

        leftThighFwd = THREE.MathUtils.lerp(0.32, 0.72, cleave);
        leftThighOut = 0.12;
        leftKneeBack = THREE.MathUtils.lerp(0.45, 0.86, cleave);
        leftFootPitch = -0.1;
        rightThighFwd = THREE.MathUtils.lerp(-0.2, -0.52, cleave);
        rightThighOut = 0.11;
        rightKneeBack = 0.34;
        rightFootPitch = 0.38 * cleave;

        rightShoulderDrop = THREE.MathUtils.lerp(-0.28 * wind, 0.16, cleave);
        rightArmDown = THREE.MathUtils.lerp(-0.4 * wind, 1.06, cleave);
        rightArmFwd = THREE.MathUtils.lerp(2.22 * wind, -0.32, cleave);
        rightArmYaw = 0.22;
        rightElbowBend = 0.18;
        rightWristRoll = THREE.MathUtils.lerp(-0.2, 0.45, cleave);

        leftShoulderDrop = THREE.MathUtils.lerp(-0.2 * wind, 0.12, cleave);
        leftArmDown = THREE.MathUtils.lerp(0.3, 0.98, cleave);
        leftArmFwd = THREE.MathUtils.lerp(1.38 * wind, -0.42, cleave);
        leftElbowBend = 0.42;
      }
    } else if (actionState === 'skillQ') {
      const p = attackProgress;
      const wind = Math.min(1, p / 0.24);
      const sweep = THREE.MathUtils.smoothstep(p, 0.22, 0.72);
      hipsOffsetY = -0.12;
      hipsYaw = THREE.MathUtils.lerp(-0.55 * wind, 0.65, sweep);
      spineYaw = THREE.MathUtils.lerp(-0.85 * wind, 1.05, sweep);
      spineLean = 0.26;
      leftThighFwd = 0.56;
      leftKneeBack = 0.68;
      rightThighFwd = -0.42;
      rightKneeBack = 0.34;
      rightArmDown = 0.18;
      rightArmFwd = THREE.MathUtils.lerp(-0.45, 1.15, sweep);
      rightArmYaw = THREE.MathUtils.lerp(-0.9, 1.25, sweep);
      rightElbowBend = 0.16;
      leftArmDown = 0.82;
      leftArmFwd = THREE.MathUtils.lerp(0.8, -0.6, sweep);
      leftElbowBend = 0.58;
      autoHeadYaw = 0;
    } else if (actionState === 'skillE') {
      const p = attackProgress;
      const thrust = THREE.MathUtils.smoothstep(p, 0.08, 0.45);
      hipsOffsetY = -0.18;
      hipsYaw = -0.32;
      spineLean = 0.48;
      spineYaw = 0.42;
      leftThighFwd = 0.74;
      leftKneeBack = 0.84;
      rightThighFwd = -0.58;
      rightKneeBack = 0.22;
      rightFootPitch = 0.42;
      rightArmDown = 0.22;
      rightArmFwd = THREE.MathUtils.lerp(0.2, 1.56, thrust);
      rightArmYaw = 0.15;
      rightElbowBend = 0.12;
      leftArmDown = 0.76;
      leftArmFwd = -0.78;
      leftElbowBend = 0.45;
      autoHeadYaw = 0;
      headPitch = -0.34;
    } else if (actionState === 'skillR') {
      if (attackProgress < 0.24) {
        // Dramatische 0.6s Cinematic Ult Charge-Pose (Klinge schräg vor der Brust geladen!)
        hipsOffsetY = -0.18;
        hipsYaw = -0.28;
        spineLean = 0.22;
        spineYaw = -0.35;
        leftThighFwd = 0.54;
        leftThighOut = 0.14;
        leftKneeBack = 0.82;
        rightThighFwd = -0.32;
        rightThighOut = 0.14;
        rightKneeBack = 0.52;
        rightShoulderDrop = -0.14;
        rightArmDown = 0.36;
        rightArmFwd = 1.08;
        rightArmYaw = -0.78;
        rightElbowBend = 1.18;
        leftArmDown = 0.62;
        leftArmFwd = 0.64;
        leftArmYaw = 0.68;
        leftElbowBend = 0.92;
        autoHeadYaw = 0.24;
        headPitch = -0.12;
      } else {
        hipsOffsetY = -0.06 + Math.sin(elapsed * 14) * 0.05;
        spineLean = 0.24;
        spineYaw = 0.45;
        leftThighFwd = 0.36;
        leftKneeBack = 0.56;
        rightThighFwd = -0.28;
        rightKneeBack = 0.48;
        rightArmDown = 0.14;
        rightArmFwd = 0.65;
        rightArmYaw = 0.62;
        rightElbowBend = 0.18;
        leftArmDown = 0.48;
        leftArmFwd = -0.45;
        leftElbowBend = 0.48;
        autoHeadYaw = 0;
      }
    }

    // -----------------------------------------------------------------------
    // 6. GEGNER-KI TELEGRAPH- & KAMPFPOSEN
    // -----------------------------------------------------------------------
    if (enemyPose === 'windup') {
      const p = enemyPoseProgress;
      hipsOffsetY = -0.06 * p;
      hipsYaw = -0.28 * p;
      spineLean = -0.22 * p;
      spineYaw = -0.58 * p;
      leftThighFwd = 0.28 * p;
      leftKneeBack = 0.42 * p;
      rightThighFwd = -0.22 * p;
      rightKneeBack = 0.24 * p;
      rightShoulderDrop = -0.2 * p;
      rightArmDown = THREE.MathUtils.lerp(1.08, -0.35, p);
      rightArmFwd = THREE.MathUtils.lerp(0.22, 2.1, p);
      rightElbowBend = 0.25;
      leftArmDown = 0.88;
      leftArmFwd = 0.6 * p;
      autoHeadYaw = 0;
    } else if (enemyPose === 'attack') {
      hipsOffsetY = -0.1;
      hipsYaw = 0.36;
      spineLean = 0.38;
      spineYaw = 0.72;
      leftThighFwd = 0.52;
      leftKneeBack = 0.65;
      rightThighFwd = -0.38;
      rightArmDown = 1.05;
      rightArmFwd = -0.36;
      rightElbowBend = 0.18;
      autoHeadYaw = 0;
    } else if (enemyPose === 'stagger') {
      hipsOffsetY = -0.05;
      spineLean = -0.3;
      rightArmDown = 0.7;
      rightArmFwd = -0.35;
      leftArmDown = 0.7;
      leftArmFwd = -0.35;
      autoHeadYaw = 0;
    }

    // -----------------------------------------------------------------------
    // 6B. CUTSCENE-POSEN (Flüssige Intro- & Helm-Aufsetz-Animationen)
    // -----------------------------------------------------------------------
    if (cutscenePose !== 'none') {
      const p = THREE.MathUtils.clamp(cutscenePoseProgress, 0, 1);
      if (cutscenePose === 'cower_shield') {
        const tremble = Math.sin(elapsed * 7.5 + ph) * 0.02;
        hipsOffsetY = -0.14;
        hipsYaw = Math.sin(elapsed * 1.4 + ph) * 0.08;
        spineLean = 0.22 + tremble;
        leftThighFwd = 0.28;
        leftKneeBack = 0.46;
        rightThighFwd = -0.12;
        rightKneeBack = 0.34;
        leftArmDown = 0.84;
        leftArmFwd = 0.88;
        leftArmYaw = 0.44;
        leftElbowBend = 1.42;
        rightArmDown = 0.88;
        rightArmFwd = 0.76;
        rightArmYaw = -0.42;
        rightElbowBend = 1.36;
        headPitch = 0.14;
        autoHeadYaw = Math.sin(elapsed * 2.1 + ph) * 0.14;
      } else if (cutscenePose === 'fall_down') {
        const recoil = THREE.MathUtils.smoothstep(p, 0.0, 0.24) * (1 - THREE.MathUtils.smoothstep(p, 0.24, 0.42));
        const collapse = THREE.MathUtils.smoothstep(p, 0.16, 0.92);
        const sideDir = ph % 2 > 1 ? 1 : -1;
        hipsOffsetY = -0.78 * collapse - 0.08 * recoil;
        hipsPitch = -1.42 * collapse - 0.25 * recoil;
        hipsRoll = sideDir * 0.26 * collapse;
        hipsYaw = sideDir * 0.18 * collapse;
        spineLean = -0.22 * recoil - 0.14 * collapse;
        chestLean = -0.08 * collapse;
        leftThighFwd = 0.34 * collapse;
        leftKneeBack = 0.32 * collapse + 0.22 * recoil;
        leftFootPitch = 0.24 * collapse;
        rightThighFwd = 0.16 * collapse;
        rightKneeBack = 0.24 * collapse + 0.18 * recoil;
        rightFootPitch = 0.28 * collapse;
        leftArmDown = THREE.MathUtils.lerp(0.84, 0.56, collapse);
        leftArmFwd = THREE.MathUtils.lerp(0.65, -0.28, collapse);
        leftArmYaw = -0.24 * collapse;
        leftElbowBend = THREE.MathUtils.lerp(1.2, 0.24, collapse);
        rightArmDown = THREE.MathUtils.lerp(0.88, 0.52, collapse);
        rightArmFwd = THREE.MathUtils.lerp(0.55, -0.22, collapse);
        rightArmYaw = 0.28 * collapse;
        rightElbowBend = THREE.MathUtils.lerp(1.1, 0.28, collapse);
        headPitch = -0.24 * recoil + 0.18 * collapse;
        autoHeadYaw = sideDir * 0.28 * collapse;
      } else if (cutscenePose === 'kick_door') {
        const chamber = THREE.MathUtils.smoothstep(p, 0.0, 0.32) * (1 - THREE.MathUtils.smoothstep(p, 0.32, 0.5));
        const thrust = THREE.MathUtils.smoothstep(p, 0.28, 0.54) * (1 - THREE.MathUtils.smoothstep(p, 0.72, 1.0));
        hipsOffsetY = 0.03 * thrust - 0.04 * chamber;
        hipsYaw = -0.22 * chamber + 0.18 * thrust;
        spineLean = -0.16 * chamber - 0.22 * thrust;
        rightThighFwd = 1.02 * chamber + 1.18 * thrust;
        rightKneeBack = 1.32 * chamber + 0.14 * thrust;
        rightFootPitch = 0.24 * thrust;
        leftThighFwd = -0.12 * (chamber + thrust);
        leftKneeBack = 0.18;
        leftArmDown = 1.04;
        leftArmFwd = -0.34 * thrust + 0.24 * chamber;
        leftElbowBend = 0.65;
        rightArmDown = 1.08;
        rightArmFwd = 0.42 * thrust - 0.22 * chamber;
        rightElbowBend = 0.58;
        autoHeadYaw = 0;
        headPitch = 0.05;
      } else if (cutscenePose === 'lunge_slash') {
        const wind = THREE.MathUtils.smoothstep(p, 0.0, 0.28) * (1 - THREE.MathUtils.smoothstep(p, 0.28, 0.42));
        const slash = THREE.MathUtils.smoothstep(p, 0.24, 0.64);
        const settle = THREE.MathUtils.smoothstep(p, 0.72, 1.0);
        const activeSlash = slash * (1 - settle * 0.45);
        hipsOffsetY = THREE.MathUtils.lerp(-0.04, -0.16, activeSlash);
        hipsYaw = -0.42 * wind + 0.56 * activeSlash;
        hipsRoll = -0.06 * wind + 0.08 * activeSlash;
        spineYaw = -0.72 * wind + 0.96 * activeSlash;
        spineLean = -0.12 * wind + 0.4 * activeSlash;
        chestLean = 0.1 * activeSlash;
        leftThighFwd = 0.24 + 0.54 * activeSlash;
        leftThighOut = 0.1;
        leftKneeBack = 0.3 + 0.58 * activeSlash;
        rightThighFwd = -0.15 - 0.38 * activeSlash;
        rightThighOut = 0.1;
        rightKneeBack = 0.24;
        rightFootPitch = 0.34 * activeSlash;
        rightShoulderDrop = -0.22 * wind + 0.14 * activeSlash;
        rightArmDown = THREE.MathUtils.lerp(0.1, 1.02, activeSlash);
        rightArmFwd = 1.72 * wind + THREE.MathUtils.lerp(0.3, -0.46, activeSlash);
        rightArmYaw = -0.46 * wind + 1.06 * activeSlash;
        rightElbowBend = THREE.MathUtils.lerp(0.36, 0.18, activeSlash);
        rightWristRoll = -0.34 * wind + 0.46 * activeSlash;
        leftArmDown = 0.86;
        leftArmFwd = 0.4 * wind - 0.52 * activeSlash;
        leftElbowBend = 0.64;
        autoHeadYaw = 0;
        headPitch = -0.14 * activeSlash;
      } else if (cutscenePose === 'look_around') {
        const scan = Math.sin(p * Math.PI * 2.2) * 0.52;
        hipsOffsetY = -0.02 + breath * 0.005;
        spineLean = 0.08;
        spineYaw = scan * 0.38;
        leftThighFwd = 0.08;
        leftThighOut = 0.06;
        leftKneeBack = 0.14;
        rightThighFwd = -0.06;
        rightThighOut = 0.06;
        rightKneeBack = 0.12;
        rightArmDown = 1.12;
        rightArmFwd = 0.24;
        rightArmYaw = -0.12;
        rightElbowBend = 0.46;
        leftArmDown = 1.24;
        leftArmFwd = 0.14;
        leftElbowBend = 0.34;
        autoHeadYaw = scan;
        headPitch = 0.06 + Math.sin(p * Math.PI * 2) * 0.05;
      } else if (cutscenePose === 'equip_helm') {
        const reach = THREE.MathUtils.smoothstep(p, 0.0, 0.24);
        const lift = THREE.MathUtils.smoothstep(p, 0.24, 0.64);
        const seat = THREE.MathUtils.smoothstep(p, 0.64, 0.86);
        const rest = THREE.MathUtils.smoothstep(p, 0.86, 1.0);

        const wReach = reach * (1 - lift);
        const wLift = lift * (1 - seat);
        const wSeat = seat * (1 - rest);
        const wRest = rest;

        hipsOffsetY = -0.015 * wReach + 0.005 * wLift - 0.01 * wSeat;
        spineLean = 0.22 * wReach - 0.05 * wLift + 0.04 * wSeat + 0.014 * wRest;
        headPitch = 0.14 * wReach - 0.1 * wLift + 0.05 * wSeat + Math.sin(wRest * Math.PI) * 0.11;
        autoHeadYaw = 0;

        leftArmDown = 1.32 * (1 - reach) + 0.72 * wReach + 0.14 * wLift + 0.38 * wSeat + 1.3 * wRest;
        rightArmDown = leftArmDown;
        leftArmFwd = 0.05 * (1 - reach) + 0.92 * wReach + 1.85 * wLift + 1.48 * wSeat + 0.06 * wRest;
        rightArmFwd = leftArmFwd;
        leftArmYaw = 0.05 * (1 - reach) + 0.22 * wReach + 0.34 * wLift + 0.42 * wSeat + 0.06 * wRest;
        rightArmYaw = -leftArmYaw;
        leftElbowBend = 0.26 * (1 - reach) + 0.52 * wReach + 1.05 * wLift + 1.42 * wSeat + 0.28 * wRest;
        rightElbowBend = leftElbowBend;
      } else if (cutscenePose === 'kneel_tend') {
        const k = THREE.MathUtils.smoothstep(p, 0.0, 1.0);
        hipsOffsetY = -0.46 * k;
        spineLean = 0.42 * k;
        chestLean = 0.16 * k;
        leftThighFwd = 0.85 * k;
        leftKneeBack = 1.45 * k;
        rightThighFwd = 0.35 * k;
        rightKneeBack = 1.25 * k;
        leftArmDown = THREE.MathUtils.lerp(1.24, 0.62, k);
        leftArmFwd = 0.82 * k;
        leftElbowBend = 0.65 * k;
        rightArmDown = THREE.MathUtils.lerp(1.24, 0.68, k);
        rightArmFwd = 0.76 * k;
        rightElbowBend = 0.72 * k;
        headPitch = 0.34 * k;
      }
    }

    // -----------------------------------------------------------------------
    // 7. SANFTES BLENDING ALLER NORMALISIERTEN HUMANOID-BONES + VRM.UPDATE(DELTA)
    // -----------------------------------------------------------------------
    const alpha = Math.min(
      1,
      dt * (cutscenePose !== 'none' ? 18 : isAttacking || isSkill || enemyPose === 'attack' ? 24 : 15)
    );

    if (this.hips) {
      this.hips.position.y = THREE.MathUtils.lerp(this.hips.position.y, this.restHipsY + hipsOffsetY, alpha);
      this.hips.position.x = THREE.MathUtils.lerp(this.hips.position.x, this.restHipsX + hipsShiftX, alpha);
      this.lerpRot(this.hips, f * hipsPitch, hipsYaw, f * hipsRoll, alpha);
    }

    this.lerpRot(this.spine, f * spineLean, spineYaw * 0.55, f * spineRoll, alpha);
    this.lerpRot(this.chest, f * chestLean, spineYaw * 0.35, f * spineRoll * 0.5, alpha);
    this.lerpRot(this.upperChest, f * chestLean * 0.65, spineYaw * 0.15, 0, alpha);

    this.lerpRot(this.leftShoulder, 0, 0, -f * leftShoulderDrop, alpha);
    this.lerpRot(this.rightShoulder, 0, 0, f * rightShoulderDrop, alpha);

    const targetHeadYaw = Math.abs(headLookYaw) > 0.01 ? headLookYaw : autoHeadYaw;
    const clampedHeadYaw = THREE.MathUtils.clamp(targetHeadYaw, -0.58, 0.58);
    const headAlpha = Math.min(1, dt * 7);
    this.lerpRot(this.neck, f * headPitch * 0.35, clampedHeadYaw * 0.36, f * headRoll * 0.3, headAlpha);
    this.lerpRot(this.head, f * headPitch * 0.65, clampedHeadYaw * 0.64, f * headRoll * 0.7, headAlpha);

    this.lerpRot(this.leftUpperLeg, -f * leftThighFwd, leftThighYaw, f * leftThighOut, alpha);
    this.lerpRot(this.leftLowerLeg, f * leftKneeBack, 0, 0, alpha);
    this.lerpRot(this.leftFoot, f * leftFootPitch, 0, 0, alpha);

    this.lerpRot(this.rightUpperLeg, -f * rightThighFwd, rightThighYaw, -f * rightThighOut, alpha);
    this.lerpRot(this.rightLowerLeg, f * rightKneeBack, 0, 0, alpha);
    this.lerpRot(this.rightFoot, f * rightFootPitch, 0, 0, alpha);

    this.lerpRot(this.leftUpperArm, -f * leftArmFwd, leftArmYaw, -f * leftArmDown, alpha);
    this.lerpRot(this.leftLowerArm, -f * leftElbowPitch, f * leftElbowBend, 0, alpha);
    this.lerpRot(this.leftHand, 0, 0, -f * leftWristRoll, alpha);

    this.lerpRot(this.rightUpperArm, -f * rightArmFwd, rightArmYaw, f * rightArmDown, alpha);
    this.lerpRot(this.rightLowerArm, -f * rightElbowPitch, -f * rightElbowBend, 0, alpha);
    this.lerpRot(this.rightHand, 0, 0, f * rightWristRoll, alpha);

    // Rechte Hand bei gezogenem Schwert sauber zur Faust um den Griff krümmen
    const grip = hasSwordInHand ? 1 : 0;
    const fingerAlpha = Math.min(1, dt * 18);
    this.lerpRot(this.rightIndexProximal, 0, 0, f * 1.06 * grip, fingerAlpha);
    this.lerpRot(this.rightIndexIntermediate, 0, 0, f * 1.24 * grip, fingerAlpha);
    this.lerpRot(this.rightIndexDistal, 0, 0, f * 0.78 * grip, fingerAlpha);

    this.lerpRot(this.rightMiddleProximal, 0, 0, f * 1.12 * grip, fingerAlpha);
    this.lerpRot(this.rightMiddleIntermediate, 0, 0, f * 1.3 * grip, fingerAlpha);
    this.lerpRot(this.rightMiddleDistal, 0, 0, f * 0.82 * grip, fingerAlpha);

    this.lerpRot(this.rightRingProximal, 0, 0, f * 1.16 * grip, fingerAlpha);
    this.lerpRot(this.rightRingIntermediate, 0, 0, f * 1.34 * grip, fingerAlpha);
    this.lerpRot(this.rightRingDistal, 0, 0, f * 0.85 * grip, fingerAlpha);

    this.lerpRot(this.rightLittleProximal, 0, 0, f * 1.2 * grip, fingerAlpha);
    this.lerpRot(this.rightLittleIntermediate, 0, 0, f * 1.36 * grip, fingerAlpha);
    this.lerpRot(this.rightLittleDistal, 0, 0, f * 0.88 * grip, fingerAlpha);

    this.lerpRot(this.rightThumbMetacarpal, -f * 0.15 * grip, -0.78 * grip, f * 0.18 * grip, fingerAlpha);
    this.lerpRot(this.rightThumbProximal, 0, -0.35 * grip, f * 0.35 * grip, fingerAlpha);
    this.lerpRot(this.rightThumbDistal, 0, -0.25 * grip, f * 0.45 * grip, fingerAlpha);

    this.updateBlink(dt);

    const safeDelta = Math.min(0.05, Math.max(0.0001, dt));
    if (skipSpringUpdate) {
      this.vrm.humanoid.update();
      this.vrm.expressionManager?.update();
      this.vrm.lookAt?.update(safeDelta);
    } else {
      this.vrm.update(safeDelta);
    }
    this.vrm.scene.updateMatrixWorld(true);
  }
}

// ---------------------------------------------------------------------------
// Zentraler VRM-Lader für Spieler (athletische Statur!), alle NPCs & Gegner
// ---------------------------------------------------------------------------

export interface VRMLoadOptions {
  targetHeight?: number;
  clothingTintHex?: number;
  hairTintHex?: number;
  skinTintHex?: number;
  topColorHex?: number;
  bottomColorHex?: number;
  accentColorHex?: number;
  bodyWidthScale?: number;
  outfitStyle?: MedievalOutfitStyle;
  athleticBuild?: boolean;
  wearShadowHelm?: boolean;
  rimRole?: 'kael' | 'npc' | 'enemy' | 'boss';
  priority?: boolean;
}

export interface VRMCharacterRig {
  vrm: VRM;
  wrapper: THREE.Group;
  animator: VRMHumanoidAnimator;
  scaleFactor: number;
  bodyMaterials: THREE.Material[];
  setShadowCasting: (enabled: boolean) => void;
  attachToRawBone: (boneName: VRMHumanBoneName, obj: THREE.Object3D, preserveProportions?: boolean) => void;
  attachToRightHand: (obj: THREE.Object3D) => void;
  attachToLeftHand: (obj: THREE.Object3D) => void;
  attachToHips: (obj: THREE.Object3D, preserveProportions?: boolean) => void;
  attachToHead: (obj: THREE.Object3D, preserveProportions?: boolean) => void;
  attachToUpperChest: (obj: THREE.Object3D, preserveProportions?: boolean) => void;
  dispose: () => void;
}

function tintMToonMaterial(mat: THREE.Material, tint: THREE.Color, mixStrength: number): void {
  const anyMat = mat as THREE.Material & {
    color?: THREE.Color;
    shadeColorFactor?: THREE.Color;
    _isOutline?: boolean;
  };
  if (anyMat._isOutline) return;
  if (anyMat.color) {
    anyMat.color.lerp(tint, mixStrength);
  }
  if (anyMat.shadeColorFactor) {
    const shaded = tint.clone().multiplyScalar(0.66);
    anyMat.shadeColorFactor.lerp(shaded, mixStrength);
  }
}

const medievalClothRemapCache = new Map<string, THREE.CanvasTexture>();

/**
 * Ersetzt moderne/Schuluniform-Texturen (Blazer, Streifen, Karos, weiße Hemden) durch matte,
 * gewebte Mittelalter-Stoffe (Leinen, Wolle, Leder) bei 100% Erhalt des VRM-Alpha-Kanals!
 */
function createMedievalClothRemapTexture(
  origTex: THREE.Texture | null | undefined,
  targetHex: number,
  grainKind: 'linen' | 'wool' | 'leather'
): THREE.CanvasTexture {
  const cacheKey = `${origTex?.uuid ?? 'none'}|${targetHex.toString(16)}|${grainKind}`;
  const cached = medievalClothRemapCache.get(cacheKey);
  if (cached) return cached;

  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const tr = (targetHex >> 16) & 0xff;
  const tg = (targetHex >> 8) & 0xff;
  const tb = targetHex & 0xff;

  let hasImage = false;
  if (origTex && origTex.image) {
    try {
      ctx.drawImage(origTex.image as CanvasImageSource, 0, 0, size, size);
      hasImage = true;
    } catch {
      hasImage = false;
    }
  }
  if (!hasImage) {
    ctx.fillStyle = '#d4d0c8';
    ctx.fillRect(0, 0, size, size);
  }

  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const a = d[idx + 3];
      if (a < 4) continue;

      const lum = (0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2]) / 255;
      // Ursprüngliche Muster/Streifen/Farbkontraste stark glätten -> einheitlicher Stoffton
      const baseShade = 0.8 + lum * 0.22;

      let grain = 0;
      if (grainKind === 'linen') {
        const warp = x % 4 === 0 ? 0.036 : -0.016;
        const weft = y % 4 === 0 ? 0.03 : -0.016;
        const fold = Math.sin(x * 0.12) * 0.03;
        grain = warp + weft + fold;
      } else if (grainKind === 'wool') {
        const twill = (x + y) % 5 === 0 ? 0.042 : -0.022;
        const slub = Math.sin(x * 0.28 + y * 0.19) * 0.026;
        grain = twill + slub;
      } else {
        const pebble = Math.sin(x * 0.44 + y * 0.21) * Math.cos(y * 0.37 - x * 0.18) * 0.07;
        const crease = Math.sin(y * 0.11) * 0.028;
        grain = pebble + crease;
      }

      const mult = Math.max(0.32, Math.min(1.18, baseShade + grain));
      d[idx] = Math.min(255, Math.max(0, Math.round(tr * mult)));
      d[idx + 1] = Math.min(255, Math.max(0, Math.round(tg * mult)));
      d[idx + 2] = Math.min(255, Math.max(0, Math.round(tb * mult)));
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.flipY = origTex ? origTex.flipY : false;
  tex.wrapS = origTex ? origTex.wrapS : THREE.RepeatWrapping;
  tex.wrapT = origTex ? origTex.wrapT : THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  medievalClothRemapCache.set(cacheKey, tex);
  return tex;
}

/**
 * Verschmilzt redundante statische VRoid-SkinnedMesh-Primitives (z.B. 114 Hair-Strähnen mit gleichem Material
 * & Skeleton ohne MorphTargets) zu 1-2 Draw-Calls — senkt VRM Draw-Calls um ~85% bei voller SpringBone-Physik!
 */
function mergeVRMStaticSkinnedPrimitives(root: THREE.Object3D, shadowMeshes: THREE.Mesh[]): void {
  const groups = new Map<string, THREE.SkinnedMesh[]>();

  root.traverse((obj) => {
    const sk = obj as THREE.SkinnedMesh;
    if (!sk.isSkinnedMesh || !sk.visible || !sk.parent) return;
    if (!sk.skeleton || Array.isArray(sk.material) || !sk.material) return;
    if (Object.keys(sk.geometry.morphAttributes).length > 0) return;
    if (
      sk.position.lengthSq() > 1e-6 ||
      Math.abs(sk.quaternion.w - 1) > 1e-4 ||
      Math.abs(sk.scale.x - 1) > 1e-4
    ) {
      return;
    }

    const attrKeys = Object.keys(sk.geometry.attributes).sort().join(',');
    const bindTag = sk.bindMatrix.elements.slice(0, 16).map((v) => v.toFixed(3)).join(',');
    const key = [
      sk.parent.uuid,
      sk.skeleton.uuid,
      sk.material.uuid,
      sk.bindMode,
      attrKeys,
      sk.geometry.index ? 'I' : 'N',
      bindTag,
    ].join('|');

    const bucket = groups.get(key);
    if (bucket) bucket.push(sk);
    else groups.set(key, [sk]);
  });

  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const first = list[0];
    const parent = first.parent!;
    const clones = list.map((m) => m.geometry.clone());
    const mergedGeo = mergeGeometries(clones, false);
    clones.forEach((g) => g.dispose());
    if (!mergedGeo) continue;

    mergedGeo.computeBoundingBox();
    mergedGeo.computeBoundingSphere();
    if (mergedGeo.boundingSphere) {
      mergedGeo.boundingSphere.radius = Math.max(mergedGeo.boundingSphere.radius * 1.45, 1.35);
    }

    const mergedMesh = new THREE.SkinnedMesh(mergedGeo, first.material);
    mergedMesh.name = `${first.name || 'Merged'}_Batched`;
    mergedMesh.castShadow = first.castShadow;
    mergedMesh.receiveShadow = first.receiveShadow;
    mergedMesh.frustumCulled = true;
    mergedMesh.bind(first.skeleton, first.bindMatrix.clone());

    parent.add(mergedMesh);
    for (const oldMesh of list) {
      parent.remove(oldMesh);
      const idx = shadowMeshes.indexOf(oldMesh);
      if (idx >= 0) shadowMeshes.splice(idx, 1);
    }
    shadowMeshes.push(mergedMesh);
  }
}

const FOOT_SOLE_OFFSET = 0.05;

function setupVRMInstance(vrm: VRM, options: VRMLoadOptions = {}): VRMCharacterRig {
  const {
    targetHeight = 1.78,
    clothingTintHex,
    hairTintHex,
    skinTintHex,
    topColorHex,
    bottomColorHex,
    accentColorHex,
    bodyWidthScale = 1.0,
    outfitStyle = 'none',
    athleticBuild = false,
    wearShadowHelm = false,
    rimRole = wearShadowHelm ? 'kael' : 'npc',
  } = options;

  // VRM 0.x (VRoid Studio) schaut standardmäßig nach -Z -> auf +Z drehen!
  VRMUtils.rotateVRM0(vrm);

  const wrapper = new THREE.Group();
  wrapper.add(vrm.scene);

  const bodyMaterials: THREE.Material[] = [];
  const shadowMeshes: THREE.Mesh[] = [];
  const clothTint = clothingTintHex !== undefined ? new THREE.Color(clothingTintHex) : null;
  const hairTint = hairTintHex !== undefined ? new THREE.Color(hairTintHex) : null;
  const skinTint = skinTintHex !== undefined ? new THREE.Color(skinTintHex) : null;
  const remapMedievalClothes = wearShadowHelm || outfitStyle !== 'none';

  let rawMinY = Infinity;
  let rawMaxY = -Infinity;

  vrm.scene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      if (mesh.geometry) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
        if (mesh.geometry.boundingSphere && (mesh as THREE.SkinnedMesh).isSkinnedMesh) {
          mesh.geometry.boundingSphere.radius = Math.max(mesh.geometry.boundingSphere.radius * 1.45, 1.35);
        }
      }
      mesh.frustumCulled = true;

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const isOutlineOnlyMesh =
        mats.length > 0 &&
        mats.every((m) => Boolean((m as THREE.Material & { _isOutline?: boolean })?._isOutline));
      const isNeckAccessoryMesh =
        remapMedievalClothes &&
        mats.length > 0 &&
        mats.every((m) => /accessoryneck|ribbon|necktie|\btie\b/i.test(m?.name ?? ''));

      if (
        isOutlineOnlyMesh ||
        isNeckAccessoryMesh ||
        (wearShadowHelm && /hair|face|head|eye|brow|lash|mouth|tooth/i.test(mesh.name))
      ) {
        mesh.visible = false;
      } else {
        shadowMeshes.push(mesh);
      }

      if (mesh.geometry && mesh.visible) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const bb = mesh.geometry.boundingBox;
        if (bb && Number.isFinite(bb.min.y) && Number.isFinite(bb.max.y)) {
          rawMinY = Math.min(rawMinY, bb.min.y);
          rawMaxY = Math.max(rawMaxY, bb.max.y);
        }
      }

      for (const m of mats) {
        if (!m) continue;
        bodyMaterials.push(m);
        const mAny = m as THREE.Material & {
          _isOutline?: boolean;
          map?: THREE.Texture | null;
          color?: THREE.Color;
          shadeColorFactor?: THREE.Color;
          shadeMultiplyTexture?: THREE.Texture | null;
          alphaTest?: number;
          alphaToCoverage?: boolean;
          shadingToonyFactor?: number;
          shadingShiftFactor?: number;
          parametricRimColorFactor?: THREE.Color;
          parametricRimFresnelPowerFactor?: number;
          parametricRimLiftFactor?: number;
          rimLightingMixFactor?: number;
          matcapFactor?: THREE.Color;
        };

        if (mAny._isOutline) {
          m.visible = false;
          continue;
        }
        if (remapMedievalClothes && /accessoryneck|ribbon|necktie|\btie\b/i.test(m.name)) {
          m.visible = false;
          continue;
        }

        const isHair = /hair/i.test(m.name);
        const isSkin = /face.*skin|face_00|body.*skin/i.test(m.name);

        // Wuthering Waves MToon-Shading: weiche Cel-Schattenverläufe + markantes Silhouette-Rim-Light!
        if (typeof mAny.shadingToonyFactor === 'number') {
          mAny.shadingToonyFactor = isSkin ? 0.52 : isHair ? 0.58 : 0.64;
        }
        if (typeof mAny.shadingShiftFactor === 'number') {
          mAny.shadingShiftFactor = -0.06;
        }
        if (mAny.parametricRimColorFactor && mAny.parametricRimColorFactor.isColor) {
          const rimColHex =
            rimRole === 'kael'
              ? 0xbec0da
              : rimRole === 'boss'
                ? 0xf0abfc
                : rimRole === 'enemy'
                  ? 0xa494b8
                  : isHair
                    ? 0xffebb8
                    : isSkin
                      ? 0xffd6b8
                      : 0xe8cfa8;
          mAny.parametricRimColorFactor.setHex(rimColHex);
          mAny.parametricRimFresnelPowerFactor = rimRole === 'kael' ? 2.8 : rimRole === 'boss' ? 2.4 : 2.9;
          mAny.parametricRimLiftFactor = rimRole === 'kael' ? 0.18 : rimRole === 'boss' ? 0.24 : 0.16;
          mAny.rimLightingMixFactor = rimRole === 'npc' ? 0.6 : 0.48;
        }

        // Haar- & Stirn-Clipping-Fix
        if (isHair) {
          m.polygonOffset = true;
          m.polygonOffsetFactor = -1.8;
          m.polygonOffsetUnits = -2.6;
          mAny.alphaTest = 0.34;
          mAny.alphaToCoverage = true;
          if (mAny.matcapFactor && mAny.matcapFactor.isColor) {
            mAny.matcapFactor.multiplyScalar(0.55);
          }
        } else if (/face.*skin|face_00/i.test(m.name)) {
          m.polygonOffset = true;
          m.polygonOffsetFactor = 1.4;
          m.polygonOffsetUnits = 1.8;
        }

        // Schulkleidung komplett durch matte Mittelalter-Stoffe ersetzen (Alpha-Maske bleibt erhalten!)
        if (remapMedievalClothes) {
          if (wearShadowHelm && /face|eye|brow|lash|mouth|tooth|hair/i.test(m.name)) {
            m.visible = false;
            m.transparent = true;
            m.opacity = 0;
          } else if (/bottoms|pants|skirt/i.test(m.name)) {
            const targetBot = wearShadowHelm
              ? (bottomColorHex ?? 0x1d1715)
              : (bottomColorHex ??
                (clothingTintHex !== undefined
                  ? new THREE.Color(clothingTintHex).multiplyScalar(0.72).getHex()
                  : 0x3a2f26));
            const remapped = createMedievalClothRemapTexture(mAny.map, targetBot, 'wool');
            mAny.map = remapped;
            if ('shadeMultiplyTexture' in mAny) {
              mAny.shadeMultiplyTexture = remapped;
            }
            mAny.color?.setHex(0xffffff);
            mAny.shadeColorFactor?.setHex(targetBot).multiplyScalar(0.65);
          } else if (/shoes|boots/i.test(m.name)) {
            const targetShoe = wearShadowHelm ? 0x241710 : 0x322116;
            const remapped = createMedievalClothRemapTexture(mAny.map, targetShoe, 'leather');
            mAny.map = remapped;
            if ('shadeMultiplyTexture' in mAny) {
              mAny.shadeMultiplyTexture = remapped;
            }
            mAny.color?.setHex(0xffffff);
            mAny.shadeColorFactor?.setHex(targetShoe).multiplyScalar(0.62);
          } else if (
            /tops|coat|onepiece|jacket|hoodie|uniform|shirt|robe|dress/i.test(m.name) ||
            (/cloth/i.test(m.name) && !/face|skin|hair|eye/i.test(m.name))
          ) {
            const targetTop = wearShadowHelm
              ? (topColorHex ?? 0x262128)
              : (topColorHex ?? clothingTintHex ?? 0x5c4738);
            const remapped = createMedievalClothRemapTexture(mAny.map, targetTop, 'linen');
            mAny.map = remapped;
            if ('shadeMultiplyTexture' in mAny) {
              mAny.shadeMultiplyTexture = remapped;
            }
            mAny.color?.setHex(0xffffff);
            mAny.shadeColorFactor?.setHex(targetTop).multiplyScalar(0.68);
          }
        } else if (clothTint && /tops|bottoms|coat|cloth|onepiece|skirt|jacket|hoodie|uniform|shirt/i.test(m.name)) {
          tintMToonMaterial(m, clothTint, 0.58);
        }

        if (skinTint && isSkin) {
          tintMToonMaterial(m, skinTint, 0.24);
        }
        if (hairTint && isHair) {
          tintMToonMaterial(m, hairTint, 0.65);
        }
        m.needsUpdate = true;
      }
    }
  });

  // Statische Multi-Primitive-SkinnedMeshes mergen (-85% Draw-Calls!)
  mergeVRMStaticSkinnedPrimitives(vrm.scene, shadowMeshes);

  // Athletische V-Form und/oder individuelle Statur-Variation (ohne Beinlänge/Bodenkontakt zu verändern!)
  const hasWidthVar = Math.abs(bodyWidthScale - 1.0) > 0.01;
  if ((athleticBuild || hasWidthVar) && vrm.humanoid) {
    const raw = (n: VRMHumanBoneName) => vrm.humanoid.getRawBoneNode(n);
    const spine = raw(VRMHumanBoneName.Spine);
    const chest = raw(VRMHumanBoneName.Chest);
    const upperChest = raw(VRMHumanBoneName.UpperChest);
    const neck = raw(VRMHumanBoneName.Neck);
    const lUA = raw(VRMHumanBoneName.LeftUpperArm);
    const rUA = raw(VRMHumanBoneName.RightUpperArm);
    const lLA = raw(VRMHumanBoneName.LeftLowerArm);
    const rLA = raw(VRMHumanBoneName.RightLowerArm);
    const lHand = raw(VRMHumanBoneName.LeftHand);
    const rHand = raw(VRMHumanBoneName.RightHand);
    const lUL = raw(VRMHumanBoneName.LeftUpperLeg);
    const rUL = raw(VRMHumanBoneName.RightUpperLeg);

    let compNeckX = 1;
    let compNeckY = 1;
    let compNeckZ = 1;

    const wX = bodyWidthScale;
    const wZ = THREE.MathUtils.lerp(1.0, bodyWidthScale, 0.78);

    if (spine) {
      const sx = (athleticBuild ? 0.91 : 1.0) * THREE.MathUtils.lerp(1.0, wX, 0.75);
      const sy = athleticBuild ? 1.03 : 1.0;
      const sz = (athleticBuild ? 0.94 : 1.0) * THREE.MathUtils.lerp(1.0, wZ, 0.72);
      spine.scale.set(sx, sy, sz);
      compNeckX *= sx;
      compNeckY *= sy;
      compNeckZ *= sz;
    }
    if (chest) {
      const sx = (athleticBuild ? 1.07 : 1.0) * wX;
      const sy = athleticBuild ? 1.03 : 1.0;
      const sz = (athleticBuild ? 1.01 : 1.0) * wZ;
      chest.scale.set(sx, sy, sz);
      compNeckX *= sx;
      compNeckY *= sy;
      compNeckZ *= sz;
    }
    if (upperChest && upperChest !== chest) {
      const sx = (athleticBuild ? 1.06 : 1.0) * THREE.MathUtils.lerp(1.0, wX, 0.55);
      const sy = athleticBuild ? 1.02 : 1.0;
      const sz = THREE.MathUtils.lerp(1.0, wZ, 0.55);
      upperChest.scale.set(sx, sy, sz);
      compNeckX *= sx;
      compNeckY *= sy;
      compNeckZ *= sz;
    }
    if (neck) {
      neck.scale.set(1 / compNeckX, 1 / compNeckY, 1 / compNeckZ);
    }

    const armThick = THREE.MathUtils.lerp(1.0, wX, 0.7);
    const armSy = athleticBuild ? 1.02 : 1.0;
    if (lUA) lUA.scale.set(athleticBuild ? 0.98 : 1.0, armSy, (athleticBuild ? 1.02 : 1.0) * armThick);
    if (rUA) rUA.scale.set(athleticBuild ? 0.98 : 1.0, armSy, (athleticBuild ? 1.02 : 1.0) * armThick);
    if (lLA) lLA.scale.set(athleticBuild ? 0.96 : 1.0, 1.0, armThick);
    if (rLA) rLA.scale.set(athleticBuild ? 0.96 : 1.0, 1.0, armThick);
    if (lHand) lHand.scale.set(1 / (compNeckX * 0.96), 1 / (compNeckY * armSy), 1 / (compNeckZ * armThick));
    if (rHand) rHand.scale.set(1 / (compNeckX * 0.96), 1 / (compNeckY * armSy), 1 / (compNeckZ * armThick));

    const legThick = (athleticBuild ? 1.06 : 1.0) * THREE.MathUtils.lerp(1.0, wX, 0.68);
    if (lUL) lUL.scale.set(legThick, 1.0, legThick);
    if (rUL) rUL.scale.set(legThick, 1.0, legThick);
  }

  // Exakte proportionale Skalierung + footOffset = 0.05 -> Stiefelsohlen stehen IMMER voll sichtbar auf dem Pflaster!
  const rawHeight = Number.isFinite(rawMaxY - rawMinY) && rawMaxY - rawMinY > 0.2 ? rawMaxY - rawMinY : 1.75;
  const safeMinY = Number.isFinite(rawMinY) ? rawMinY : 0;
  const scaleFactor = targetHeight / rawHeight;

  vrm.scene.scale.setScalar(scaleFactor);
  vrm.scene.position.set(0, -safeMinY * scaleFactor + FOOT_SOLE_OFFSET, 0);
  vrm.scene.updateMatrixWorld(true);

  const animator = new VRMHumanoidAnimator(vrm);

  const normScale = targetHeight / 1.78;
  const tmpWorldScale = new THREE.Vector3();
  const attachToRawBone = (boneName: VRMHumanBoneName, obj: THREE.Object3D, preserveProportions = false) => {
    const bone = vrm.humanoid?.getRawBoneNode(boneName);
    if (bone) {
      vrm.scene.updateMatrixWorld(true);
      bone.getWorldScale(tmpWorldScale);
      if (preserveProportions) {
        const isTorsoBone =
          boneName === VRMHumanBoneName.UpperChest ||
          boneName === VRMHumanBoneName.Chest ||
          boneName === VRMHumanBoneName.Spine;
        const isHipBone = boneName === VRMHumanBoneName.Hips;
        const widthMult = isTorsoBone
          ? THREE.MathUtils.lerp(1.0, bodyWidthScale, 0.92)
          : isHipBone
            ? THREE.MathUtils.lerp(1.0, bodyWidthScale, 0.65)
            : 1.0;
        const depthMult = isTorsoBone
          ? THREE.MathUtils.lerp(1.0, bodyWidthScale, 0.72)
          : isHipBone
            ? THREE.MathUtils.lerp(1.0, bodyWidthScale, 0.5)
            : 1.0;
        obj.scale.set(
          (normScale * widthMult) / Math.max(0.01, tmpWorldScale.x),
          normScale / Math.max(0.01, tmpWorldScale.y),
          (normScale * depthMult) / Math.max(0.01, tmpWorldScale.z)
        );
      } else {
        obj.scale.set(
          tmpWorldScale.x > 0.01 ? 1 / tmpWorldScale.x : 1 / scaleFactor,
          tmpWorldScale.y > 0.01 ? 1 / tmpWorldScale.y : 1 / scaleFactor,
          tmpWorldScale.z > 0.01 ? 1 / tmpWorldScale.z : 1 / scaleFactor
        );
      }
      bone.add(obj);
    } else {
      wrapper.add(obj);
    }
  };

  let lastShadowState = true;
  const setShadowCasting = (enabled: boolean) => {
    if (lastShadowState === enabled) return;
    lastShadowState = enabled;
    for (const m of shadowMeshes) {
      m.castShadow = enabled;
    }
  };

  const rig: VRMCharacterRig = {
    vrm,
    wrapper,
    animator,
    scaleFactor,
    bodyMaterials,
    setShadowCasting,
    attachToRawBone,
    attachToRightHand: (obj) => attachToRawBone(VRMHumanBoneName.RightHand, obj),
    attachToLeftHand: (obj) => attachToRawBone(VRMHumanBoneName.LeftHand, obj),
    attachToHips: (obj, preserveProportions = false) =>
      attachToRawBone(VRMHumanBoneName.Hips, obj, preserveProportions),
    attachToHead: (obj, preserveProportions = false) =>
      attachToRawBone(VRMHumanBoneName.Head, obj, preserveProportions),
    attachToUpperChest: (obj, preserveProportions = false) =>
      attachToRawBone(
        vrm.humanoid?.getRawBoneNode(VRMHumanBoneName.UpperChest)
          ? VRMHumanBoneName.UpperChest
          : VRMHumanBoneName.Chest,
        obj,
        preserveProportions
      ),
    dispose: () => {
      VRMUtils.deepDispose(vrm.scene);
    },
  };

  if (outfitStyle !== 'none' && !wearShadowHelm) {
    attachMedievalOutfitToVRM(rig, outfitStyle, {
      topColorHex: topColorHex ?? clothingTintHex ?? 0x5c4738,
      bottomColorHex: bottomColorHex ?? 0x3a2f26,
      accentColorHex: accentColorHex ?? 0x8b6a3e,
    });
  }

  return rig;
}

export async function loadVRMCharacterFromUrl(
  relativeUrl: string,
  options: VRMLoadOptions = {}
): Promise<VRMCharacterRig | null> {
  const task = async () => {
    const url = resolveAssetUrl(relativeUrl);
    const buffer = await fetchVRMArrayBuffer(url);
    return parseVRMCharacterBuffer(buffer, options);
  };
  if (options.priority) {
    return task();
  }
  return enqueueBackgroundVRM(task);
}

export async function parseVRMCharacterBuffer(
  buffer: ArrayBuffer,
  options: VRMLoadOptions = {}
): Promise<VRMCharacterRig> {
  const { loader, dispose } = createVRMGLTFLoader(false);
  try {
    const gltf: GLTF = await new Promise((resolve, reject) => {
      loader.parse(buffer, '', resolve, reject);
    });
    const vrm = gltf.userData.vrm as VRM | undefined;
    if (!vrm) {
      throw new Error('Die Datei enthält keine gültigen VRM-Metadaten.');
    }
    return setupVRMInstance(vrm, options);
  } finally {
    dispose();
  }
}

// ---------------------------------------------------------------------------
// Gepuffertes GLB-Rigging & SkeletonUtils.clone() für animierte Dorf-NPCs
// ---------------------------------------------------------------------------

export interface CutsceneClipOptions {
  loop?: boolean;
  clampWhenFinished?: boolean;
  fadeIn?: number;
  timeScale?: number;
}

export interface AnimatedNPCGLBOptions {
  baseHeight: number;
  scaleMultiplier?: number;
  clothingTintHex?: number;
  topColorHex?: number;
  hairTintHex?: number;
  tintStrength?: number;
  darkenFace?: boolean;
  rimStrength?: number;
  rimRole?: 'npc';
}

export interface AnimatedNPCRig {
  wrapper: THREE.Group;
  setShadowCasting: (enabled: boolean) => void;
  attachToRightHand: (obj: THREE.Object3D) => void;
  playCutsceneClip: (name: string, options?: CutsceneClipOptions) => boolean;
  stopCutsceneClip: (fadeOut?: number) => void;
  animator: {
    update: (
      dt: number,
      elapsed: number,
      moveSpeedNormalized: number,
      headLookYaw?: number,
      poseStyle?: NPCPoseStyle,
      skipSpringUpdate?: boolean
    ) => void;
  };
  dispose: () => void;
}

const animatedNpcGltfCache = new Map<string, Promise<GLTF | null>>();
let sharedNpcGltfLoader: GLTFLoader | null = null;

function getSharedNpcGltfLoader(): GLTFLoader {
  if (!sharedNpcGltfLoader) {
    sharedNpcGltfLoader = new GLTFLoader();
  }
  return sharedNpcGltfLoader;
}

function loadAnimatedNpcTemplate(relativeUrl: string): Promise<GLTF | null> {
  const url = resolveAssetUrl(relativeUrl);
  const existing = animatedNpcGltfCache.get(url);
  if (existing) return existing;

  const promise = new Promise<GLTF | null>((resolve) => {
    getSharedNpcGltfLoader().load(
      url,
      (gltf) => resolve(gltf),
      undefined,
      (err) => {
        console.warn(`[NPC GLB] Konnte "${url}" nicht laden:`, err);
        resolve(null);
      }
    );
  });
  animatedNpcGltfCache.set(url, promise);
  return promise;
}

export async function loadAnimatedNPCFromGLB(
  relativeUrl: string,
  options: AnimatedNPCGLBOptions
): Promise<AnimatedNPCRig | null> {
  const gltf = await loadAnimatedNpcTemplate(relativeUrl);
  if (!gltf) return null;

  // Zwingend SkeletonUtils.clone() verwenden, damit SkinnedMesh-Bone-Bindings intakt bleiben!
  const cloned = SkeletonUtils.clone(gltf.scene);
  const wrapper = new THREE.Group();
  wrapper.userData.noMerge = true;

  const clonedMaterials: THREE.Material[] = [];
  const shadowMeshes: THREE.Mesh[] = [];
  const tintHex = options.clothingTintHex ?? options.topColorHex;
  const tintAmount = options.tintStrength ?? 0.24;
  const bodyTintColor =
    tintHex !== undefined
      ? new THREE.Color(0xffffff).lerp(new THREE.Color(tintHex), tintAmount)
      : new THREE.Color(0xffffff);

  cloned.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      if (mesh.geometry) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
        if (mesh.geometry.boundingSphere && (mesh as THREE.SkinnedMesh).isSkinnedMesh) {
          mesh.geometry.boundingSphere.radius = Math.max(mesh.geometry.boundingSphere.radius * 1.45, 1.35);
        }
      }
      mesh.frustumCulled = true;
      shadowMeshes.push(mesh);

      const convertMat = (oldMat: THREE.Material): THREE.MeshToonMaterial => {
        const std = oldMat as THREE.MeshStandardMaterial;
        const isFace = /face/i.test(oldMat.name ?? '');
        const faceColor = options.darkenFace ? 0x26212b : 0xffffff;
        const baseColor = isFace ? faceColor : bodyTintColor.getHex();
        const toon = createAnimeToonMaterial({
          color: std.map ? baseColor : (std.color ?? new THREE.Color(baseColor)),
          map: std.map ?? null,
          normalMap: std.normalMap ?? null,
          roughness: 0.96,
          rimColor: options.darkenFace ? 0x4b5870 : 0xffe4b8,
          rimStrength: options.rimStrength ?? 0.16,
          side: THREE.FrontSide,
          transparent: std.transparent,
          opacity: std.opacity ?? 1,
          alphaTest: std.alphaTest ?? 0,
        });
        toon.name = `${oldMat.name || 'npc_mat'}_inst`;
        clonedMaterials.push(toon);
        return toon;
      };

      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map(convertMat)
        : convertMat(mesh.material);
    }
  });

  // Skalierung (Erwachsene 0.93–1.06x, Kinder proportional) & saubere Bodenhaftung min.y = 0
  cloned.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(cloned);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);
  const baseScale = rawSize.y > 0.01 ? options.baseHeight / rawSize.y : 1.0;
  const finalScale = baseScale * (options.scaleMultiplier ?? 1.0);
  cloned.scale.setScalar(finalScale);
  cloned.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(cloned);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);
  const baseClonedY = -scaledBox.min.y;
  cloned.position.set(-scaledCenter.x, baseClonedY, -scaledCenter.z);

  wrapper.add(cloned);

  // Soft ground contact shadow under feet (hidden during fall_collapse / lying_unconscious)
  const contactShadow = createContactShadowMesh(
    0.42 * (options.scaleMultiplier ?? 1.0),
    0.34 * (options.scaleMultiplier ?? 1.0),
    0.42
  );
  wrapper.add(contactShadow);

  // Knochen für Sockets & dezenten Kopf-Blick sammeln
  let rightHandBone: THREE.Bone | undefined;
  let headBone: THREE.Bone | undefined;
  cloned.traverse((o) => {
    const b = o as THREE.Bone;
    if (!b.isBone) return;
    if (!rightHandBone && /(right|r[._-]).*hand(?!.*thumb|.*index|.*middle|.*ring|.*pinky|.*end)/i.test(b.name)) {
      rightHandBone = b;
    } else if (!headBone && /head(?!.*end|.*top)/i.test(b.name)) {
      headBone = b;
    }
  });

  // AnimationMixer pro Instanz mit zeitversetztem Start, sanftem Crossfade & vollständiger Clip-Map
  const mixer = new THREE.AnimationMixer(cloned);
  const clipMap = new Map<string, THREE.AnimationAction>();
  let idleAction: THREE.AnimationAction | null = null;
  let walkAction: THREE.AnimationAction | null = null;
  let attackAction: THREE.AnimationAction | null = null;
  let idleDuration = 0;

  for (const clip of gltf.animations ?? []) {
    const lower = clip.name.toLowerCase();
    const action = mixer.clipAction(clip);
    if (!clipMap.has(lower)) {
      clipMap.set(lower, action);
    }
    if (!idleAction && /^idle$|idle|stand|breath|wait/.test(lower)) {
      idleAction = action;
      idleDuration = clip.duration;
    } else if (!walkAction && /^walk$|walk/.test(lower)) {
      walkAction = action;
    } else if (!attackAction && /^attack$|attack|slash|swing|sword|hit|combo/.test(lower)) {
      attackAction = action;
    }
  }
  if (!idleAction && gltf.animations && gltf.animations.length > 0) {
    const firstKey = gltf.animations[0].name.toLowerCase();
    idleAction = clipMap.get(firstKey) ?? mixer.clipAction(gltf.animations[0]);
    idleDuration = gltf.animations[0].duration;
  }

  let currentAction: THREE.AnimationAction | null = idleAction;
  let cutsceneAction: THREE.AnimationAction | null = null;
  let cutsceneClipLower = '';
  if (idleAction) {
    idleAction.reset().setEffectiveWeight(1).play();
    if (idleDuration > 0.05) {
      mixer.setTime(Math.random() * idleDuration);
    }
  }

  // Head-look state (ohne per-frame Allokationen)
  const headYawQuat = new THREE.Quaternion();
  const upAxis = new THREE.Vector3(0, 1, 0);
  let smoothedHeadYaw = 0;

  const stopCutsceneClip = (fadeOut = 0.16): void => {
    if (!cutsceneAction) {
      cloned.position.y = baseClonedY;
      cloned.rotation.set(0, 0, 0);
      return;
    }
    const prev = cutsceneAction;
    cutsceneAction = null;
    cutsceneClipLower = '';
    contactShadow.visible = true;
    cloned.position.y = baseClonedY;
    cloned.rotation.set(0, 0, 0);
    if (fadeOut > 0) {
      prev.fadeOut(fadeOut);
    } else {
      prev.stop();
    }
    if (idleAction) {
      idleAction.reset().setEffectiveTimeScale(1).setEffectiveWeight(1);
      if (fadeOut > 0) {
        idleAction.fadeIn(fadeOut);
      }
      idleAction.play();
      currentAction = idleAction;
    } else {
      currentAction = null;
    }
  };

  return {
    wrapper,
    setShadowCasting: (enabled: boolean) => {
      for (const m of shadowMeshes) {
        m.castShadow = enabled;
        m.receiveShadow = enabled;
      }
    },
    attachToRightHand: (obj: THREE.Object3D) => {
      if (!rightHandBone) {
        obj.position.set(0.28, 0.9, 0.2);
        wrapper.add(obj);
        return;
      }
      const invScale = Math.abs(finalScale) > 0.01 ? 1 / finalScale : 1;
      obj.scale.multiplyScalar(invScale);
      rightHandBone.add(obj);
    },
    playCutsceneClip: (name: string, options: CutsceneClipOptions = {}) => {
      const action = clipMap.get(name.toLowerCase());
      if (!action) {
        console.warn(`[NPC GLB] Cutscene-Clip "${name}" fehlt in "${relativeUrl}"`, Array.from(clipMap.keys()));
        return false;
      }
      const loop = options.loop ?? false;
      const clampWhenFinished = options.clampWhenFinished ?? !loop;
      const fadeIn = options.fadeIn ?? 0.14;
      const timeScale = options.timeScale ?? 1.0;

      const prev = cutsceneAction ?? currentAction;
      if (prev && prev !== action) {
        if (fadeIn > 0) prev.fadeOut(fadeIn);
        else prev.stop();
      }

      cloned.position.y = baseClonedY;
      cloned.rotation.set(0, 0, 0);
      action.reset();
      action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
      action.clampWhenFinished = clampWhenFinished;
      action.setEffectiveTimeScale(timeScale);
      action.setEffectiveWeight(1);
      if (fadeIn > 0 && prev && prev !== action) {
        action.fadeIn(fadeIn);
      }
      action.play();
      cutsceneAction = action;
      cutsceneClipLower = name.toLowerCase();
      contactShadow.visible = cutsceneClipLower !== 'fall_collapse' && cutsceneClipLower !== 'lying_unconscious';
      currentAction = action;
      return true;
    },
    stopCutsceneClip,
    animator: {
      update: (dt: number, _elapsed: number, moveSpeedNormalized: number, headLookYaw = 0) => {
        if (cutsceneAction !== null) {
          mixer.update(dt);
          return;
        }
        const wantsWalk = moveSpeedNormalized > 0.08 && walkAction !== null;
        const nextAction = wantsWalk ? walkAction : idleAction;
        if (nextAction && nextAction !== currentAction) {
          if (currentAction) currentAction.fadeOut(0.18);
          nextAction.reset().fadeIn(0.18).play();
          currentAction = nextAction;
        }
        if (walkAction && wantsWalk) {
          walkAction.timeScale = THREE.MathUtils.clamp(moveSpeedNormalized * 1.45, 0.75, 1.35);
        }
        mixer.update(dt);
        cloned.position.y = baseClonedY;
        cloned.rotation.set(0, 0, 0);

        if (headBone) {
          smoothedHeadYaw = THREE.MathUtils.lerp(smoothedHeadYaw, headLookYaw, Math.min(1, dt * 6));
          if (Math.abs(smoothedHeadYaw) > 0.002) {
            headYawQuat.setFromAxisAngle(upAxis, smoothedHeadYaw * 0.65);
            headBone.quaternion.premultiply(headYawQuat);
          }
        }
      },
    },
    dispose: () => {
      cutsceneAction = null;
      cutsceneClipLower = '';
      currentAction = null;
      clipMap.clear();
      mixer.stopAllAction();
      mixer.uncacheRoot(cloned);
      contactShadow.geometry.dispose();
      (contactShadow.material as THREE.Material).dispose();
      for (const m of clonedMaterials) m.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// 3D-Ausrüstung für Kael (dunkler gotischer Stahlhelm ohne Hörner, nahtloser
// Kragen, geschichtete Leder-/Eisenrüstung, gekreuzte Gurte, zerfranster Umhang)
// + Modulare Mittelalter-Kleidung für alle NPCs, Dorfbewohner, Wachen & Banditen!
// ---------------------------------------------------------------------------

interface SquireCloakController {
  update: (
    dt: number,
    elapsed: number,
    moveSpeedNormalized: number,
    isAttacking: boolean,
    isGrounded: boolean,
    isHovering: boolean
  ) => void;
  setHelmVisible: (visible: boolean) => void;
  getHelmWorldPose: (outPos: THREE.Vector3, outQuat: THREE.Quaternion) => boolean;
}

let cachedIronTex: THREE.CanvasTexture | null = null;
let cachedLeatherTex: THREE.CanvasTexture | null = null;
let cachedCloakTex: THREE.CanvasTexture | null = null;

function createScratchedIronTexture(): THREE.CanvasTexture {
  if (cachedIronTex) return cachedIronTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, '#6a707c');
  grad.addColorStop(0.45, '#4b505c');
  grad.addColorStop(1, '#31353f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 180; i++) {
    const x = (i * 97) % 490;
    const y = (i * 151) % 490;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(205,215,228,0.06)' : 'rgba(18,20,26,0.14)';
    ctx.beginPath();
    ctx.arc(x, y, 7 + (i % 7) * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 72; i++) {
    const x = (i * 67) % 480;
    const y = (i * 113) % 480;
    const len = 22 + (i % 6) * 13;
    const ang = ((i % 7) - 3) * 0.24;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(216, 224, 236, 0.42)' : 'rgba(16, 18, 24, 0.64)';
    ctx.lineWidth = i % 4 === 0 ? 2.4 : 1.3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(22, 24, 30, 0.9)';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, 498, 498);
  ctx.strokeStyle = 'rgba(160, 170, 186, 0.36)';
  ctx.lineWidth = 3;
  ctx.strokeRect(22, 22, 468, 468);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedIronTex = tex;
  return tex;
}

function createStitchedLeatherTexture(): THREE.CanvasTexture {
  if (cachedLeatherTex) return cachedLeatherTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, '#623f26');
  grad.addColorStop(0.5, '#4b2f1c');
  grad.addColorStop(1, '#362012');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 950; i++) {
    const x = (i * 83) % 512;
    const y = (i * 139) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(210,165,120,0.075)' : 'rgba(20,10,5,0.16)';
    ctx.fillRect(x, y, 7 + (i % 6) * 2, 3);
  }
  ctx.strokeStyle = '#c8b28e';
  ctx.lineWidth = 3.5;
  ctx.setLineDash([12, 10]);
  ctx.strokeRect(24, 24, 464, 464);
  ctx.setLineDash([]);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedLeatherTex = tex;
  return tex;
}

function createFrayedCloakTexture(): THREE.CanvasTexture {
  if (cachedCloakTex) return cachedCloakTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#322f38');
  grad.addColorStop(0.6, '#26232b');
  grad.addColorStop(1, '#1b1820');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  for (let x = 0; x < 512; x += 64) {
    const fGrad = ctx.createLinearGradient(x, 0, x + 64, 0);
    fGrad.addColorStop(0, 'rgba(0,0,0,0.22)');
    fGrad.addColorStop(0.5, 'rgba(170,162,184,0.07)');
    fGrad.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.fillStyle = fGrad;
    ctx.fillRect(x, 0, 64, 512);
  }
  for (let i = 0; i < 1200; i++) {
    const x = (i * 73) % 512;
    const y = (i * 131) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(78, 74, 88, 0.14)' : 'rgba(12, 10, 16, 0.24)';
    ctx.fillRect(x, y, 14, 2);
  }
  ctx.fillStyle = '#3c363e';
  ctx.fillRect(306, 336, 108, 86);
  ctx.strokeStyle = '#9c8b72';
  ctx.lineWidth = 3.5;
  ctx.setLineDash([7, 7]);
  ctx.strokeRect(306, 336, 108, 86);
  ctx.setLineDash([]);

  ctx.strokeStyle = '#5c4c39';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(0, 470);
  ctx.lineTo(512, 470);
  ctx.stroke();

  for (let x = 0; x < 512; x += 14) {
    const h = 16 + ((x * 17) % 30);
    ctx.fillStyle = 'rgba(12, 10, 16, 0.65)';
    ctx.fillRect(x, 512 - h, 6, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedCloakTex = tex;
  return tex;
}

function buildShadowKnightHelmGroup(
  f: number,
  darkSteelMat: THREE.Material,
  matteMailMat: THREE.Material,
  outlineMat: THREE.Material
): { helmGroup: THREE.Group; forwardAnchor: THREE.Object3D } {
  const helmGroup = new THREE.Group();
  helmGroup.position.set(0, 0.112, -f * 0.008);

  // Anker mit einheitlicher +Z Blickrichtung (für exakte Helm-Übergabe in Akt 5)
  const forwardAnchor = new THREE.Object3D();
  forwardAnchor.rotation.y = f < 0 ? Math.PI : 0;
  helmGroup.add(forwardAnchor);

  // Eigene Skalierungsgruppe für Helm-Meshes, damit attachToRawBone() den +12%-Scale nicht überschreibt!
  const helmVisuals = new THREE.Group();
  helmVisuals.scale.setScalar(1.12);
  helmGroup.add(helmVisuals);

  // 0a. Tief verschatteter Innenraum im Visier
  const innerShadow = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.094, 0),
    new THREE.MeshBasicMaterial({ color: 0x050308 })
  );
  innerShadow.scale.set(0.95, 1.06, 1.05);
  innerShadow.position.set(0, 0.005, f * 0.01);
  helmVisuals.add(innerShadow);

  // 0b. Schlanke, sauber facettierte gotische Schaller-/Armet-Helmkalotte (OHNE Hörner & Clipping!)
  const skullLoftRaw = createSmoothedLoftGeometry(
    [
      { y: -0.058, rx: 0.100, rz: 0.118, oz: -f * 0.018 },
      { y: -0.004, rx: 0.106, rz: 0.122, oz: -f * 0.012 },
      { y: 0.054, rx: 0.098, rz: 0.116, oz: -f * 0.008 },
      { y: 0.098, rx: 0.072, rz: 0.100, oz: -f * 0.006 },
      { y: 0.128, rx: 0.025, rz: 0.072, oz: -f * 0.004 },
    ],
    8,
    0,
    true,
    true
  );
  const skullGeo = skullLoftRaw.toNonIndexed();
  skullLoftRaw.dispose();
  skullGeo.computeVertexNormals();

  const skullMesh = new THREE.Mesh(skullGeo, darkSteelMat);
  skullMesh.castShadow = false;
  const skullOut = new THREE.Mesh(skullGeo, outlineMat);
  skullOut.scale.setScalar(1.022);
  skullMesh.add(skullOut);
  helmVisuals.add(skullMesh);

  // Geschwungener, scharf gekanteter Scheitelkamm
  const crestRaw = createSmoothedLoftGeometry(
    [
      { y: 0.096, rx: 0.009, rz: 0.088, oz: -f * 0.008 },
      { y: 0.126, rx: 0.008, rz: 0.086, oz: -f * 0.006 },
      { y: 0.144, rx: 0.004, rz: 0.068, oz: -f * 0.01 },
    ],
    6,
    0,
    true,
    true
  );
  const crestGeo = crestRaw.toNonIndexed();
  crestRaw.dispose();
  crestGeo.computeVertexNormals();
  const crest = new THREE.Mesh(crestGeo, darkSteelMat);
  crest.castShadow = false;
  helmVisuals.add(crest);

  // Schräger gotischer Nackenschirm (schützt Hals/Nacken ohne Spalt)
  const napeTailRaw = createSmoothedLoftGeometry(
    [
      { y: -0.098, rx: 0.102, rz: 0.060, oz: -f * 0.108 },
      { y: -0.052, rx: 0.100, rz: 0.052, oz: -f * 0.086 },
      { y: -0.002, rx: 0.094, rz: 0.040, oz: -f * 0.062 },
    ],
    6,
    0,
    true,
    true
  );
  const napeTailGeo = napeTailRaw.toNonIndexed();
  napeTailRaw.dispose();
  napeTailGeo.computeVertexNormals();
  const napeTail = new THREE.Mesh(napeTailGeo, darkSteelMat);
  napeTail.castShadow = false;
  helmVisuals.add(napeTail);

  // Gekantetes Stirn- & Brauenvisier (V-Kiel ohne klobige Kegel-Spitze)
  const browShieldRaw = createSmoothedLoftGeometry(
    [
      { y: 0.016, rx: 0.096, rz: 0.042, oz: f * 0.090 },
      { y: 0.048, rx: 0.090, rz: 0.036, oz: f * 0.080 },
      { y: 0.076, rx: 0.072, rz: 0.026, oz: f * 0.062 },
    ],
    6,
    0,
    true,
    true
  );
  const browShieldGeo = browShieldRaw.toNonIndexed();
  browShieldRaw.dispose();
  browShieldGeo.computeVertexNormals();
  const browShield = new THREE.Mesh(browShieldGeo, darkSteelMat);
  browShield.castShadow = false;
  helmVisuals.add(browShield);

  // Kantiger Untervisier- & Kinnschutz (Bevor), sauber an Wangen und Gorget abschließend
  const bevorRaw = createSmoothedLoftGeometry(
    [
      { y: -0.104, rx: 0.088, rz: 0.074, oz: f * 0.036 },
      { y: -0.058, rx: 0.092, rz: 0.070, oz: f * 0.068 },
      { y: -0.012, rx: 0.088, rz: 0.060, oz: f * 0.086 },
      { y: 0.004, rx: 0.074, rz: 0.044, oz: f * 0.092 },
    ],
    6,
    0,
    true,
    true
  );
  const bevorGeo = bevorRaw.toNonIndexed();
  bevorRaw.dispose();
  bevorGeo.computeVertexNormals();
  const bevor = new THREE.Mesh(bevorGeo, darkSteelMat);
  bevor.castShadow = false;
  helmVisuals.add(bevor);

  // Schmaler Mittelsteg (Nasal-Rippe) + seitliche Wangenschienen
  const centerKeel = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.092, 0.026), darkSteelMat);
  centerKeel.position.set(0, -0.024, f * 0.122);
  centerKeel.rotation.x = -f * 0.16;
  helmVisuals.add(centerKeel);

  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.104, 0.102), darkSteelMat);
    cheek.position.set(side * 0.090, -0.038, f * 0.036);
    cheek.rotation.y = side * f * 0.34;
    cheek.rotation.z = -side * 0.08;
    cheek.castShadow = false;
    helmVisuals.add(cheek);

    // Subtile Atem-Schlitze am unteren Visier
    for (let v = 0; v < 2; v++) {
      const vent = new THREE.Mesh(
        new THREE.BoxGeometry(0.018, 0.005, 0.008),
        new THREE.MeshBasicMaterial({ color: 0x09080d })
      );
      vent.position.set(side * (0.034 + v * 0.022), -0.038 - v * 0.01, f * 0.12 - v * f * 0.006);
      vent.rotation.y = side * f * -0.32;
      helmVisuals.add(vent);
    }

    // Schmaler dunkler Augenschlitz mit sehr dezentem tiefem Glimmen
    const slitSlot = new THREE.Mesh(
      new THREE.BoxGeometry(0.056, 0.011, 0.016),
      new THREE.MeshBasicMaterial({ color: 0x040308 })
    );
    slitSlot.position.set(side * 0.028, 0.01, f * 0.114);
    slitSlot.rotation.y = side * f * -0.24;
    slitSlot.rotation.z = -side * 0.11;
    helmVisuals.add(slitSlot);

    const eyeGlint = new THREE.Mesh(
      new THREE.BoxGeometry(0.02, 0.0045, 0.006),
      new THREE.MeshBasicMaterial({ color: 0x8e56d6 })
    );
    eyeGlint.position.set(side * 0.03, 0.01, f * 0.116);
    eyeGlint.rotation.y = side * f * -0.24;
    eyeGlint.rotation.z = -side * 0.12;
    helmVisuals.add(eyeGlint);
  }

  // Schlanker dunkler Ketten-Kinnschutz ohne Übergröße für bündige Übergabe an Halsberge & Tisch
  const headCoif = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.070, 0.052, 10), matteMailMat);
  headCoif.position.set(0, -0.083, -f * 0.004);
  helmVisuals.add(headCoif);

  return { helmGroup, forwardAnchor };
}

export function createTableHelmetProp(): THREE.Group {
  const ironTex = createScratchedIronTexture();
  const darkSteelMat = createAnimeToonMaterial({
    color: 0x2f3440,
    map: ironTex,
    roughness: 0.88,
    rimColor: 0x9aa4c4,
    rimStrength: 0.26,
  });
  const matteMailMat = createAnimeToonMaterial({
    color: 0x222028,
    map: ironTex,
    roughness: 0.92,
    rimColor: 0x8f88a8,
    rimStrength: 0.2,
    side: THREE.DoubleSide,
  });
  const outlineMat = createOutlineMaterial(0x120f18);
  const { helmGroup } = buildShadowKnightHelmGroup(1, darkSteelMat, matteMailMat, outlineMat);
  // Ursprung genau im Helm-Zentrum (identisch 1:1 zu getHelmWorldPose!)
  helmGroup.position.set(0, 0, 0);
  return helmGroup;
}

/**
 * Mittelalterliche 3D-Kleidung & Rüstungsteile für alle NPCs, Dorfbewohner, Wachen und Banditen.
 */
function attachMedievalOutfitToVRM(
  rig: VRMCharacterRig,
  style: MedievalOutfitStyle,
  colors: { topColorHex: number; bottomColorHex: number; accentColorHex: number }
): void {
  const isVRM0 = rig.vrm.meta?.metaVersion === '0';
  const f = isVRM0 ? -1 : 1;

  const leatherTex = createStitchedLeatherTexture();
  const ironTex = createScratchedIronTexture();

  const accentClothMat = createAnimeToonMaterial({
    color: colors.accentColorHex,
    roughness: 0.88,
    rimColor: 0xffe4b8,
    rimStrength: 0.24,
    side: THREE.DoubleSide,
  });
  const leatherMat = createAnimeToonMaterial({
    color: 0x5c3a22,
    map: leatherTex,
    roughness: 0.86,
    rimColor: 0xd8bc98,
    rimStrength: 0.22,
  });
  const darkLeatherMat = createAnimeToonMaterial({
    color: 0x2d1d14,
    map: leatherTex,
    roughness: 0.88,
    rimColor: 0xbda68a,
    rimStrength: 0.18,
  });
  const ironMat = createAnimeToonMaterial({
    color: 0x3b404c,
    map: ironTex,
    roughness: 0.72,
    rimColor: 0xbec8dc,
    rimStrength: 0.3,
  });
  const goldMat = createAnimeToonMaterial({
    color: 0xd9a83c,
    roughness: 0.38,
    rimColor: 0xfff2ba,
    rimStrength: 0.45,
  });

  const addBelt = (hipGroup: THREE.Group, beltMat: THREE.Material, buckleMat: THREE.Material, withPouch = true) => {
    const beltGeo = createSmoothedLoftGeometry(
      [
        { y: -0.02, rx: 0.16, rz: 0.118 },
        { y: 0.026, rx: 0.156, rz: 0.114 },
      ],
      12
    );
    const belt = new THREE.Mesh(beltGeo, beltMat);
    hipGroup.add(belt);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.038, 0.018), buckleMat);
    buckle.position.set(0, 0.003, f * 0.116);
    hipGroup.add(buckle);
    if (withPouch) {
      const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.082, 0.072), darkLeatherMat);
      pouch.position.set(-f * 0.156, -0.018, f * 0.024);
      pouch.rotation.z = -f * 0.08;
      hipGroup.add(pouch);
    }
  };

  const addHood = (headGroup: THREE.Group, hoodMat: THREE.Material, maskToo = false) => {
    const hoodGeo = createSmoothedLoftGeometry(
      [
        { y: -0.04, rx: 0.122, rz: 0.128, oz: -f * 0.018 },
        { y: 0.04, rx: 0.125, rz: 0.134, oz: -f * 0.02 },
        { y: 0.14, rx: 0.118, rz: 0.132, oz: -f * 0.024 },
        { y: 0.21, rx: 0.084, rz: 0.108, oz: -f * 0.034 },
        { y: 0.236, rx: 0.025, rz: 0.058, oz: -f * 0.056 },
      ],
      10,
      1,
      false,
      true
    );
    headGroup.add(new THREE.Mesh(hoodGeo, hoodMat));

    if (maskToo) {
      const maskGeo = createSmoothedLoftGeometry(
        [
          { y: -0.015, rx: 0.086, rz: 0.092, oz: f * 0.015 },
          { y: 0.032, rx: 0.098, rz: 0.104, oz: f * 0.018 },
          { y: 0.072, rx: 0.094, rz: 0.102, oz: f * 0.015 },
        ],
        10
      );
      headGroup.add(new THREE.Mesh(maskGeo, darkLeatherMat));
    }
  };

  const chestGroup = new THREE.Group();
  const hipGroup = new THREE.Group();
  const headGroup = new THREE.Group();

  switch (style) {
    case 'villager_child':
    case 'villager_female': {
      addBelt(hipGroup, leatherMat, ironMat, false);
      break;
    }
    case 'villager_male': {
      addBelt(hipGroup, darkLeatherMat, ironMat, true);
      break;
    }
    case 'merchant': {
      addBelt(hipGroup, leatherMat, goldMat, true);
      const pouch2 = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.082, 0.072), leatherMat);
      pouch2.position.set(f * 0.156, -0.018, f * 0.024);
      pouch2.rotation.z = f * 0.08;
      hipGroup.add(pouch2);
      break;
    }
    case 'noble_female': {
      addBelt(hipGroup, accentClothMat, goldMat, false);
      break;
    }
    case 'guard': {
      addBelt(hipGroup, darkLeatherMat, ironMat, true);
      break;
    }
    case 'blacksmith': {
      addBelt(hipGroup, darkLeatherMat, ironMat, true);
      break;
    }
    case 'royal': {
      const circlet = new THREE.Mesh(new THREE.CylinderGeometry(0.102, 0.102, 0.035, 12, 1, true), goldMat);
      circlet.position.set(0, 0.19, 0);
      headGroup.add(circlet);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const spire = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.052, 4), goldMat);
        spire.position.set(Math.cos(a) * 0.1, 0.226, Math.sin(a) * 0.1);
        headGroup.add(spire);
      }
      addBelt(hipGroup, accentClothMat, goldMat, false);
      break;
    }
    case 'priestess': {
      addBelt(hipGroup, accentClothMat, goldMat, false);
      break;
    }
    case 'bandit_axe_brute': {
      addHood(headGroup, darkLeatherMat, false);
      addBelt(hipGroup, leatherMat, ironMat, true);
      break;
    }
    case 'bandit_dagger_skirmisher': {
      const maskGeo = createSmoothedLoftGeometry(
        [
          { y: -0.02, rx: 0.088, rz: 0.092, oz: f * 0.014 },
          { y: 0.032, rx: 0.102, rz: 0.105, oz: f * 0.018 },
          { y: 0.072, rx: 0.095, rz: 0.1, oz: f * 0.014 },
        ],
        10
      );
      headGroup.add(new THREE.Mesh(maskGeo, darkLeatherMat));
      addBelt(hipGroup, darkLeatherMat, ironMat, true);
      break;
    }
    case 'bandit_armored_captain': {
      const helmGeo = createSmoothedLoftGeometry(
        [
          { y: 0.07, rx: 0.11, rz: 0.118 },
          { y: 0.145, rx: 0.106, rz: 0.114 },
          { y: 0.215, rx: 0.072, rz: 0.086 },
          { y: 0.242, rx: 0.022, rz: 0.026 },
        ],
        10,
        1,
        true,
        true
      );
      headGroup.add(new THREE.Mesh(helmGeo, ironMat));
      const nasal = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.085, 0.022), ironMat);
      nasal.position.set(0, 0.075, f * 0.112);
      headGroup.add(nasal);
      addBelt(hipGroup, darkLeatherMat, ironMat, true);
      break;
    }
    case 'bandit_spear_scout': {
      addHood(headGroup, leatherMat, false);
      const quiver = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.4, 7), darkLeatherMat);
      quiver.position.set(-f * 0.09, 0.02, -f * 0.135);
      quiver.rotation.z = f * 0.36;
      chestGroup.add(quiver);
      addBelt(hipGroup, darkLeatherMat, ironMat, true);
      break;
    }
    case 'assassin_heavy':
    case 'assassin_swift':
    case 'shadow_scout': {
      addHood(headGroup, darkLeatherMat, true);
      addBelt(hipGroup, darkLeatherMat, ironMat, true);
      break;
    }
    default:
      break;
  }

  if (chestGroup.children.length > 0) rig.attachToUpperChest(chestGroup, true);
  if (hipGroup.children.length > 0) rig.attachToHips(hipGroup, true);
  if (headGroup.children.length > 0) rig.attachToHead(headGroup, true);
}

function attachSquireGearToVRM(rig: VRMCharacterRig): SquireCloakController {
  const isVRM0 = rig.vrm.meta?.metaVersion === '0';
  const f = isVRM0 ? -1 : 1;

  const outlineMat = createOutlineMaterial(0x14101a);
  const ironTex = createScratchedIronTexture();
  const leatherTex = createStitchedLeatherTexture();
  const ironArmorMat = createAnimeToonMaterial({
    color: 0x555b68,
    map: ironTex,
    roughness: 0.62,
    rimColor: 0xb4b8d0,
    rimStrength: 0.34,
  });
  const darkSteelMat = createAnimeToonMaterial({
    color: 0x2f3440,
    map: ironTex,
    roughness: 0.88,
    rimColor: 0x9aa4c4,
    rimStrength: 0.26,
  });
  const matteMailMat = createAnimeToonMaterial({
    color: 0x222028,
    map: ironTex,
    roughness: 0.92,
    rimColor: 0x8f88a8,
    rimStrength: 0.2,
    side: THREE.DoubleSide,
  });
  const soleMat = createAnimeToonMaterial({
    color: 0x1e1819,
    roughness: 0.72,
    rimColor: 0xa69b94,
    rimStrength: 0.2,
  });
  const leatherMat = createAnimeToonMaterial({
    map: leatherTex,
    roughness: 0.86,
    rimColor: 0xdcc4a2,
    rimStrength: 0.28,
  });
  const darkLeatherMat = createAnimeToonMaterial({
    color: 0x352014,
    map: leatherTex,
    roughness: 0.88,
    rimColor: 0xcab296,
    rimStrength: 0.24,
  });
  const wrapMat = createAnimeToonMaterial({
    color: 0x8a7b66,
    roughness: 0.9,
    rimColor: 0xeadac0,
    rimStrength: 0.2,
  });
  const cloakTex = createFrayedCloakTexture();
  const cloakMat = createAnimeToonMaterial({
    map: cloakTex,
    roughness: 0.92,
    rimColor: 0xb0a4ce,
    rimStrength: 0.32,
    side: THREE.DoubleSide,
  });
  const mantleMat = createAnimeToonMaterial({
    color: 0x201d26,
    roughness: 0.9,
    rimColor: 0xbdb4cc,
    rimStrength: 0.26,
    side: THREE.DoubleSide,
  });

  // -------------------------------------------------------------------------
  // 0. SCHMALER, KANTIGER MATTE-STAHL GOTISCHER RITTERHELM (KEIN PLAYMOBIL-GLANZ!)
  //    Plus dunkle Hinterkopf-Haarsilhouette wenn der Helm vorübergehend abgenommen ist
  // -------------------------------------------------------------------------
  const { helmGroup, forwardAnchor: helmForwardAnchor } = buildShadowKnightHelmGroup(
    f,
    darkSteelMat,
    matteMailMat,
    outlineMat
  );
  rig.attachToHead(helmGroup);

  const shadowNapeCap = new THREE.Group();
  shadowNapeCap.position.set(0, 0.104, 0);
  const darkHairMat = createAnimeToonMaterial({
    color: 0x16141d,
    roughness: 0.78,
    rimColor: 0x8f84b6,
    rimStrength: 0.36,
  });
  const crownGeo = new THREE.DodecahedronGeometry(0.09, 1);
  const crownSilhouette = new THREE.Mesh(crownGeo, darkHairMat);
  crownSilhouette.scale.set(0.96, 1.04, 1.02);
  crownSilhouette.position.set(0, 0.012, -f * 0.012);
  crownSilhouette.castShadow = false;
  shadowNapeCap.add(crownSilhouette);
  for (let s = -2; s <= 2; s++) {
    const lock = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.1, 5), darkHairMat);
    lock.position.set(s * 0.03, -0.048 - (Math.abs(s) % 2) * 0.014, -f * 0.075);
    lock.rotation.x = -f * 0.26;
    lock.rotation.z = s * 0.14;
    shadowNapeCap.add(lock);
  }
  shadowNapeCap.visible = false;
  rig.attachToHead(shadowNapeCap);

  // Schlanker dunkler Halskragen + eng anliegende Stahl-Halsberge (kein klobiger schwarzer Ring)
  {
    const gorgetGroup = new THREE.Group();
    const neckCoif = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.072, 0.105, 10), matteMailMat);
    neckCoif.position.set(0, 0.132, -f * 0.002);
    gorgetGroup.add(neckCoif);

    const gorgetPlateGeo = createSmoothedLoftGeometry(
      [
        { y: 0.054, rx: 0.132, rz: 0.102, oz: f * 0.004 },
        { y: 0.088, rx: 0.102, rz: 0.088, oz: f * 0.002 },
        { y: 0.118, rx: 0.068, rz: 0.068, oz: 0 },
      ],
      10,
      1,
      true,
      true
    );
    const gorgetPlate = new THREE.Mesh(gorgetPlateGeo, darkSteelMat);
    gorgetGroup.add(gorgetPlate);
    rig.attachToUpperChest(gorgetGroup);
  }

  // -------------------------------------------------------------------------
  // 1. ZWEILAGIGE EISEN-SCHULTERSCHÜTZER
  // -------------------------------------------------------------------------
  const buildPauldron = (isLeft: boolean): THREE.Group => {
    const g = new THREE.Group();
    const xDir = isLeft ? f : -f;

    const shellGeo = new THREE.SphereGeometry(0.084, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const shell = new THREE.Mesh(shellGeo, darkSteelMat);
    shell.scale.set(1.08, 0.68, 0.98);
    shell.position.set(xDir * 0.036, 0.02, 0);
    shell.rotation.z = isLeft ? f * 0.3 : -f * 0.3;
    shell.castShadow = false;
    const shellOut = new THREE.Mesh(shellGeo, outlineMat);
    shellOut.scale.setScalar(1.03);
    shell.add(shellOut);
    g.add(shell);

    const lame = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.074, 0.038, 10, 1, true), ironArmorMat);
    lame.position.set(xDir * 0.06, -0.02, 0);
    lame.rotation.z = Math.PI / 2 - (isLeft ? f * 0.28 : -f * 0.28);
    g.add(lame);

    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.009, 6, 12), leatherMat);
    strap.rotation.y = Math.PI / 2;
    strap.position.set(xDir * 0.056, -0.008, 0);
    g.add(strap);

    return g;
  };

  rig.attachToRawBone(VRMHumanBoneName.LeftUpperArm, buildPauldron(true));
  rig.attachToRawBone(VRMHumanBoneName.RightUpperArm, buildPauldron(false));

  // -------------------------------------------------------------------------
  // 2. LEDER- & EISEN-ARMSCHIENEN + STOFFWICKEL AN BEIDEN UNTERARMEN
  // -------------------------------------------------------------------------
  const buildForearmWrap = (isLeft: boolean): THREE.Group => {
    const g = new THREE.Group();
    const xDir = isLeft ? f : -f;
    const wrapGeo = new THREE.CylinderGeometry(0.044, 0.049, 0.145, 10, 1, true);
    wrapGeo.rotateZ(Math.PI / 2);
    const wrap = new THREE.Mesh(wrapGeo, wrapMat);
    wrap.position.set(xDir * 0.14, 0, 0);
    g.add(wrap);

    const bracerGeo = new THREE.CylinderGeometry(0.047, 0.052, 0.105, 10, 1, true);
    bracerGeo.rotateZ(Math.PI / 2);
    const bracer = new THREE.Mesh(bracerGeo, darkLeatherMat);
    bracer.position.set(xDir * 0.155, 0, 0);
    g.add(bracer);

    const ironVambrace = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.036, 0.055), darkSteelMat);
    ironVambrace.position.set(xDir * 0.155, 0.025, 0);
    g.add(ironVambrace);

    for (const ox of [0.1, 0.16, 0.21]) {
      const tie = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.007, 6, 10), leatherMat);
      tie.rotation.y = Math.PI / 2;
      tie.position.set(xDir * ox, 0, 0);
      g.add(tie);
    }
    return g;
  };

  rig.attachToRawBone(VRMHumanBoneName.LeftLowerArm, buildForearmWrap(true));
  rig.attachToRawBone(VRMHumanBoneName.RightLowerArm, buildForearmWrap(false));

  // -------------------------------------------------------------------------
  // 2B. ABGETRAGENE LEDERSTIEFEL + EISERNE SCHIENBEINSCHIENEN
  // -------------------------------------------------------------------------
  const buildBootCuff = (): THREE.Group => {
    const g = new THREE.Group();
    const cuffGeo = new THREE.CylinderGeometry(0.066, 0.056, 0.175, 10, 1, false);
    const cuff = new THREE.Mesh(cuffGeo, darkLeatherMat);
    cuff.position.set(0, -0.22, 0);
    cuff.castShadow = false;
    g.add(cuff);
    const greave = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.15, 0.028), darkSteelMat);
    greave.position.set(0, -0.215, f * 0.058);
    g.add(greave);
    for (const by of [-0.16, -0.26]) {
      const belt = new THREE.Mesh(new THREE.TorusGeometry(0.064, 0.008, 6, 10), leatherMat);
      belt.rotation.x = Math.PI / 2;
      belt.position.set(0, by, 0);
      g.add(belt);
    }
    return g;
  };
  rig.attachToRawBone(VRMHumanBoneName.LeftLowerLeg, buildBootCuff());
  rig.attachToRawBone(VRMHumanBoneName.RightLowerLeg, buildBootCuff());

  const buildBootFootArmor = (): THREE.Group => {
    const g = new THREE.Group();
    const vamp = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.19), darkLeatherMat);
    vamp.position.set(0, -0.02, f * 0.048);
    vamp.castShadow = false;
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.02, 0.205), soleMat);
    sole.position.set(0, -0.048, f * 0.046);
    g.add(vamp, sole);
    return g;
  };
  rig.attachToRawBone(VRMHumanBoneName.LeftFoot, buildBootFootArmor());
  rig.attachToRawBone(VRMHumanBoneName.RightFoot, buildBootFootArmor());

  // -------------------------------------------------------------------------
  // 2C. GESCHICHTETE LEDER- & EISENRÜSTUNG + GEKREUZTE BRUSTGURTE
  // -------------------------------------------------------------------------
  const chestHarness = new THREE.Group();
  const jerkinGeo = createSmoothedLoftGeometry(
    [
      { y: -0.21, rx: 0.162, rz: 0.115 },
      { y: -0.09, rx: 0.175, rz: 0.124 },
      { y: 0.04, rx: 0.184, rz: 0.122 },
      { y: 0.095, rx: 0.145, rz: 0.105 },
    ],
    12,
    1,
    true,
    true
  );
  const jerkin = new THREE.Mesh(jerkinGeo, darkLeatherMat);
  jerkin.castShadow = false;
  chestHarness.add(jerkin);

  // Geschichtete matte Eisen-Brustlamellen (Brigantine)
  for (let pIdx = 0; pIdx < 3; pIdx++) {
    const py = 0.03 - pIdx * 0.068;
    const plateGeo = createSmoothedLoftGeometry(
      [
        { y: py - 0.032, rx: 0.168 - pIdx * 0.008, rz: 0.028, oz: f * 0.105 },
        { y: py + 0.028, rx: 0.176 - pIdx * 0.008, rz: 0.026, oz: f * 0.108 },
      ],
      8,
      0,
      true,
      true
    );
    const plate = new THREE.Mesh(plateGeo, darkSteelMat);
    chestHarness.add(plate);
  }
  const backPlate = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.024), darkSteelMat);
  backPlate.position.set(0, -0.02, -f * 0.115);
  chestHarness.add(backPlate);

  // Gekreuzte Leder-Brustgurte vorne & hinten + Mittelschnalle
  for (const sideZ of [f * 0.132, -f * 0.132]) {
    for (const dir of [-1, 1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.34, 0.014), leatherMat);
      strap.position.set(0, -0.04, sideZ);
      strap.rotation.z = dir * 0.56;
      chestHarness.add(strap);
    }
  }
  const chestBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.052, 0.02), ironArmorMat);
  chestBuckle.position.set(0, -0.04, f * 0.138);
  chestHarness.add(chestBuckle);
  rig.attachToUpperChest(chestHarness);

  // -------------------------------------------------------------------------
  // 3. GÜRTEL, HÜFTTASSETS, TASCHEN & SAUBER BEFESTIGTE SCHWERTSCHEIDE
  // -------------------------------------------------------------------------
  const hipProps = new THREE.Group();

  const waistBelt = new THREE.Mesh(
    createSmoothedLoftGeometry(
      [
        { y: -0.025, rx: 0.178, rz: 0.134 },
        { y: 0.045, rx: 0.172, rz: 0.128 },
      ],
      12
    ),
    darkLeatherMat
  );
  hipProps.add(waistBelt);

  // Doppelte abgenutzte Ledertaschen an der rechten Hüfte & Gürtel-Schnalle vorne
  const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.115, 0.12), leatherMat);
  pouch.position.set(-f * 0.185, -0.02, -f * 0.01);
  pouch.rotation.z = -f * 0.08;
  pouch.castShadow = false;
  const pouchFlap = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.052, 0.124), darkLeatherMat);
  pouchFlap.position.set(-f * 0.19, 0.025, -f * 0.01);
  const pouchBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.028, 0.028), ironArmorMat);
  pouchBuckle.position.set(-f * 0.225, 0.008, -f * 0.01);

  const smallPouch = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.085, 0.072), darkLeatherMat);
  smallPouch.position.set(-f * 0.16, -0.025, f * 0.088);
  smallPouch.rotation.y = f * 0.45;
  const beltBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.052, 0.022), ironArmorMat);
  beltBuckle.position.set(0, 0.012, f * 0.138);

  // Oberschenkel-Tassets aus gehärtetem Leder & Eisen
  for (const side of [-1, 1]) {
    const tasset = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.024), darkSteelMat);
    tasset.position.set(side * 0.12, -0.09, f * 0.11);
    tasset.rotation.x = f * 0.14;
    tasset.rotation.y = side * f * 0.24;
    hipProps.add(tasset);
  }
  hipProps.add(pouch, pouchFlap, pouchBuckle, smallPouch, beltBuckle);

  // CLIPPING-FREIE Schwertscheide mit zwei Leder-Trageriemen am linken Gürtel!
  const frogStrapFront = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.18, 0.012), leatherMat);
  frogStrapFront.position.set(f * 0.205, -0.04, f * 0.055);
  frogStrapFront.rotation.z = f * 0.18;
  const frogStrapBack = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.2, 0.012), leatherMat);
  frogStrapBack.position.set(f * 0.205, -0.05, -f * 0.025);
  frogStrapBack.rotation.z = f * 0.18;
  hipProps.add(frogStrapFront, frogStrapBack);

  const scabbard = new THREE.Group();
  scabbard.position.set(f * 0.228, -0.04, f * 0.025);
  scabbard.rotation.set(isVRM0 ? Math.PI * 0.81 : -Math.PI * 0.81, isVRM0 ? -0.26 : 0.26, isVRM0 ? -0.34 : 0.34);
  const scabbardBody = new THREE.Mesh(
    createSmoothedLoftGeometry(
      [
        { y: 0.08, rx: 0.044, rz: 0.019 },
        { y: 0.65, rx: 0.039, rz: 0.017 },
        { y: 1.08, rx: 0.024, rz: 0.013 },
      ],
      8
    ),
    darkLeatherMat
  );
  scabbardBody.castShadow = false;
  const chape = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.025, 0.12, 8), ironArmorMat);
  chape.position.y = 1.06;
  const locket = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.075, 8), ironArmorMat);
  locket.scale.set(1, 1, 0.48);
  locket.position.y = 0.11;
  const hangerRing = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.008, 6, 12), leatherMat);
  hangerRing.rotation.x = Math.PI / 2;
  hangerRing.position.y = 0.24;
  scabbard.add(scabbardBody, chape, locket, hangerRing);
  hipProps.add(scabbard);

  rig.attachToHips(hipProps);

  // -------------------------------------------------------------------------
  // 4. MEHRSEGMENTIGER REISEUMHANG MIT SAUBEREM FALTENWURF (OHNE CLIPPING!)
  // -------------------------------------------------------------------------
  const cloakAnchor = new THREE.Group();
  cloakAnchor.position.set(0, 0.124, -f * 0.012);

  const cowlGeo = new THREE.TorusGeometry(0.124, 0.038, 8, 18);
  cowlGeo.rotateX(Math.PI / 2);
  const cowl = new THREE.Mesh(cowlGeo, mantleMat);
  cowl.scale.set(1.24, 0.92, 1.08);
  cowl.position.set(0, 0.006, -f * 0.008);
  cowl.castShadow = false;
  cloakAnchor.add(cowl);

  const clasp = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.014, 8), ironArmorMat);
  clasp.rotation.x = Math.PI / 2;
  clasp.position.set(f * 0.072, -0.014, f * 0.118);
  cloakAnchor.add(clasp);

  const cloakPivot = new THREE.Group();
  cloakPivot.position.set(0, -0.012, -f * 0.128);
  cloakAnchor.add(cloakPivot);

  const segX = 12;
  const segY = 14;
  const cloakLen = 1.06;
  const cloakGeo = new THREE.PlaneGeometry(0.52, cloakLen, segX, segY);
  const posAttr = cloakGeo.attributes.position as THREE.BufferAttribute;
  const basePositions = new Float32Array(posAttr.array.length);

  for (let i = 0; i < posAttr.count; i++) {
    const px = posAttr.getX(i);
    const py = posAttr.getY(i);
    const t = THREE.MathUtils.clamp((cloakLen * 0.5 - py) / cloakLen, 0, 1);
    const uNorm = px / 0.26;

    const flare = 0.72 + Math.pow(Math.max(0.0001, t), 1.35) * 0.52;
    const x = px * flare;
    const fray = t > 0.84 ? Math.sin(uNorm * 10.5) * 0.036 + Math.cos(uNorm * 16.0) * 0.02 : 0;
    const y = -t * cloakLen + fray;
    const pleats = Math.sin(uNorm * Math.PI * 3.5) * 0.018 * (0.25 + t * 0.75);
    const curveBack = -f * (0.045 + (1 - uNorm * uNorm) * 0.048 + t * 0.075 + pleats);

    posAttr.setXYZ(i, x, y, curveBack);
    basePositions[i * 3] = x;
    basePositions[i * 3 + 1] = y;
    basePositions[i * 3 + 2] = curveBack;
  }
  cloakGeo.computeVertexNormals();

  const cloakMesh = new THREE.Mesh(cloakGeo, cloakMat);
  cloakMesh.castShadow = false;
  cloakMesh.receiveShadow = false;
  cloakPivot.add(cloakMesh);

  rig.attachToUpperChest(cloakAnchor);

  let currentLift = 0.1;
  let midBend = 0.04;
  let tailBend = 0.06;

  return {
    update: (dt, elapsed, moveSpeedNormalized, isAttacking, isGrounded, isHovering) => {
      const targetLift = isHovering
        ? 0.28 + moveSpeedNormalized * 0.62 + Math.sin(elapsed * 3.6) * 0.06
        : 0.09 +
          moveSpeedNormalized * 0.56 +
          (isAttacking ? 0.3 : 0) +
          (!isGrounded ? 0.24 : 0) +
          Math.sin(elapsed * 2.4) * 0.035;

      currentLift = THREE.MathUtils.lerp(currentLift, targetLift, Math.min(1, dt * 8.5));
      midBend = THREE.MathUtils.lerp(midBend, currentLift * 0.55, Math.min(1, dt * 6.0));
      tailBend = THREE.MathUtils.lerp(tailBend, midBend * 0.85, Math.min(1, dt * 4.5));
      cloakPivot.rotation.x = f * Math.max(0.08, currentLift);

      const waveAmp = isHovering
        ? 0.055 + moveSpeedNormalized * 0.075
        : 0.022 + moveSpeedNormalized * 0.07 + (isAttacking ? 0.045 : 0);
      const waveFreq = isHovering ? 5.2 + moveSpeedNormalized * 5.0 : 3.2 + moveSpeedNormalized * 6.0;

      for (let i = 0; i < posAttr.count; i++) {
        const bx = basePositions[i * 3];
        const by = basePositions[i * 3 + 1];
        const bz = basePositions[i * 3 + 2];
        const t = THREE.MathUtils.clamp(-by / cloakLen, 0, 1);
        const w = t * t;
        const segBend =
          t < 0.35
            ? 0
            : t < 0.7
              ? (t - 0.35) * midBend * 0.14
              : (t - 0.35) * midBend * 0.14 + (t - 0.7) * tailBend * 0.24;
        const ripple = Math.sin(elapsed * waveFreq - t * 5.2 + bx * 6.0) * waveAmp * w;
        const swayX = Math.cos(elapsed * (waveFreq * 0.65) - t * 3.2) * (waveAmp * 0.48) * w;
        posAttr.setXYZ(i, bx + swayX, by + segBend * 0.18, bz - f * (segBend + Math.max(-0.015, ripple)));
      }
      posAttr.needsUpdate = true;
    },
    setHelmVisible: (visible: boolean) => {
      helmGroup.visible = visible;
      shadowNapeCap.visible = !visible;
    },
    getHelmWorldPose: (outPos: THREE.Vector3, outQuat: THREE.Quaternion) => {
      rig.vrm.scene.updateMatrixWorld(true);
      helmForwardAnchor.getWorldPosition(outPos);
      helmForwardAnchor.getWorldQuaternion(outQuat);
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// Schlichtes, leicht schartiges Eisenschwert (ohne permanente Leucht-Aura)
// Lädt das generierte GLB `assets/models/medieval_sword.glb` asynchron nach
// und ersetzt die prozedurale Platzhalter-Geometrie nahtlos im Waffen-Slot.
// ---------------------------------------------------------------------------

interface MedievalSwordAsset {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
}

let cachedMedievalSwordPromise: Promise<MedievalSwordAsset | null> | null = null;

function extractFirstMeshFromObject(root: THREE.Object3D): THREE.Mesh | null {
  const stack: THREE.Object3D[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if ((node as THREE.Mesh).isMesh) {
      return node as THREE.Mesh;
    }
    for (let i = node.children.length - 1; i >= 0; i--) {
      stack.push(node.children[i]);
    }
  }
  return null;
}

function loadMedievalSwordAsset(): Promise<MedievalSwordAsset | null> {
  if (cachedMedievalSwordPromise) return cachedMedievalSwordPromise;
  const url = resolveAssetUrl('assets/models/medieval_sword.glb');
  const loader = new GLTFLoader();
  cachedMedievalSwordPromise = new Promise<MedievalSwordAsset | null>((resolve) => {
    loader.load(
      url,
      (gltf) => {
        const mesh = extractFirstMeshFromObject(gltf.scene);
        if (!mesh || !mesh.geometry) {
          console.warn('medieval_sword.glb enthält kein gültiges Mesh:', url);
          cachedMedievalSwordPromise = null;
          resolve(null);
          return;
        }
        const geo = mesh.geometry.clone();
        // Ausrichtung in den lokalen Schwert-Space (Griffmitte bei (0,0,0), Klinge nach +Y):
        // GLB hat Spitze bei Y=0.0, Parierstange Y=0.70..0.75, Griffmitte Y≈0.845, Knauf Y=1.0
        geo.translate(0, -0.845, 0);
        geo.rotateZ(Math.PI);
        geo.scale(1.3, 1.3, 1.3);
        geo.computeBoundingBox();
        geo.computeBoundingSphere();

        const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const mat = rawMat
          ? rawMat.clone()
          : new THREE.MeshStandardMaterial({ color: 0x626774, roughness: 0.5, metalness: 0.75 });
        if (mat instanceof THREE.MeshStandardMaterial) {
          mat.envMapIntensity = 1.0;
        }
        resolve({ geo, mat });
      },
      undefined,
      (err) => {
        console.warn('medieval_sword.glb konnte nicht geladen werden, nutze Platzhalter:', err);
        cachedMedievalSwordPromise = null;
        resolve(null);
      }
    );
  });
  return cachedMedievalSwordPromise;
}

export function createPlainIronSword(): {
  group: THREE.Group;
  baseMarker: THREE.Object3D;
  tipMarker: THREE.Object3D;
} {
  const group = new THREE.Group();
  const placeholderGroup = new THREE.Group();
  group.add(placeholderGroup);

  const outlineMat = createOutlineMaterial(0x1b161f);
  const gripMat = createAnimeToonMaterial({ color: 0x4b3322, roughness: 0.84, rimStrength: 0.22 });
  const ironMat = createAnimeToonMaterial({ color: 0x626774, roughness: 0.36, rimColor: 0xfff3d6, rimStrength: 0.44 });

  const bc = document.createElement('canvas');
  bc.width = 128;
  bc.height = 512;
  const bCtx = bc.getContext('2d')!;
  const grad = bCtx.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0, '#c8d0dc');
  grad.addColorStop(0.46, '#87909f');
  grad.addColorStop(0.55, '#adb6c4');
  grad.addColorStop(1, '#dce2ec');
  bCtx.fillStyle = grad;
  bCtx.fillRect(0, 0, 128, 512);
  // Kleine Scharten & Kampfspuren an der Klinge
  bCtx.strokeStyle = 'rgba(38, 42, 52, 0.58)';
  bCtx.lineWidth = 3;
  for (const ny of [92, 178, 282, 376, 438]) {
    bCtx.beginPath();
    bCtx.moveTo(0, ny);
    bCtx.lineTo(24, ny + 8);
    bCtx.stroke();
  }
  const bladeTex = new THREE.CanvasTexture(bc);
  bladeTex.colorSpace = THREE.SRGBColorSpace;
  const bladeMat = createAnimeToonMaterial({ map: bladeTex, roughness: 0.34, rimColor: 0xfff8e6, rimStrength: 0.48 });

  const gripGeo = createSmoothedLoftGeometry(
    [
      { y: -0.22, rx: 0.03, rz: 0.03 },
      { y: -0.18, rx: 0.02, rz: 0.022 },
      { y: -0.05, rx: 0.017, rz: 0.019 },
      { y: 0.06, rx: 0.021, rz: 0.023 },
    ],
    10
  );
  placeholderGroup.add(new THREE.Mesh(gripGeo, gripMat));

  const guardGeo = createSmoothedLoftGeometry(
    [
      { y: 0.06, rx: 0.135, rz: 0.022 },
      { y: 0.09, rx: 0.145, rz: 0.025 },
      { y: 0.11, rx: 0.115, rz: 0.019 },
    ],
    10
  );
  const guard = new THREE.Mesh(guardGeo, ironMat);
  guard.castShadow = false;
  placeholderGroup.add(guard);

  const bladeGeo = createSmoothedLoftGeometry(
    [
      { y: 0.11, rx: 0.042, rz: 0.012 },
      { y: 0.56, rx: 0.037, rz: 0.01 },
      { y: 0.96, rx: 0.029, rz: 0.008 },
      { y: 1.15, rx: 0.004, rz: 0.003 },
    ],
    6
  );
  const blade = new THREE.Mesh(bladeGeo, bladeMat);
  blade.castShadow = false;
  const bladeOut = new THREE.Mesh(bladeGeo, outlineMat);
  bladeOut.scale.setScalar(1.045);
  blade.add(bladeOut);
  placeholderGroup.add(blade);

  const baseMarker = new THREE.Object3D();
  baseMarker.position.set(0, 0.18, 0);
  group.add(baseMarker);

  const tipMarker = new THREE.Object3D();
  tipMarker.position.set(0, 1.16, 0);
  group.add(tipMarker);

  void loadMedievalSwordAsset().then((asset) => {
    if (!asset || !placeholderGroup.parent) return;
    const hiSword = new THREE.Mesh(asset.geo.clone(), asset.mat.clone());
    hiSword.castShadow = false;
    hiSword.receiveShadow = true;
    hiSword.userData.noMerge = true;

    placeholderGroup.removeFromParent();
    gripGeo.dispose();
    guardGeo.dispose();
    bladeGeo.dispose();
    gripMat.dispose();
    ironMat.dispose();
    bladeMat.dispose();
    outlineMat.dispose();
    bladeTex.dispose();

    group.add(hiSword);
  });

  return { group, baseMarker, tipMarker };
}

// ---------------------------------------------------------------------------
// Spieler-Charakter-Controller (Größerer, athletischer Ritter-Knappe + Drag & Drop!)
// ---------------------------------------------------------------------------

interface GenericBoneRig {
  hips?: THREE.Bone;
  spine?: THREE.Bone;
  chest?: THREE.Bone;
  upperChest?: THREE.Bone;
  head?: THREE.Bone;
  leftUpperArm?: THREE.Bone;
  rightUpperArm?: THREE.Bone;
  leftForeArm?: THREE.Bone;
  rightForeArm?: THREE.Bone;
  leftHand?: THREE.Bone;
  rightHand?: THREE.Bone;
  leftThigh?: THREE.Bone;
  rightThigh?: THREE.Bone;
  leftShin?: THREE.Bone;
  rightShin?: THREE.Bone;
  restRotations: Map<THREE.Bone, THREE.Euler>;
}

export interface CharacterUpdateParams {
  dt: number;
  elapsed: number;
  moveSpeedNormalized: number;
  actualGroundSpeed?: number;
  turnLean?: number;
  landingSquash?: number;
  isGrounded: boolean;
  verticalVelocity: number;
  actionState: CharacterActionState;
  attackProgress: number;
  comboStep: number;
  isShadowAiming: boolean;
  hasAmbushBuff: boolean;
  isSprinting?: boolean;
  cutscenePose?: CutsceneActorPose;
  cutscenePoseProgress?: number;
}

export type SlashArcKind = 'combo1' | 'combo2' | 'combo3' | 'skillQ' | 'skillE' | 'skillR';

interface ActiveSlashArc {
  group: THREE.Group;
  outerMesh: THREE.Mesh;
  coreMesh: THREE.Mesh;
  outerMaterial: THREE.ShaderMaterial;
  coreMaterial: THREE.ShaderMaterial;
  age: number;
  lifetime: number;
  spinSpeed: number;
  followPlayer: boolean;
  localOffsetY: number;
}

function createCurvedCrescentGeometry(innerR: number, outerR: number, arcRad: number, segs = 32): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const u = i / segs; // 0 .. 1 entlang der Sichel
    const theta = (u - 0.5) * arcRad;
    // Schmale, rasiermesserscharf spitz zulaufende Enden
    const taper = Math.pow(Math.max(0.0001, Math.sin(u * Math.PI)), 0.72);
    const width = (outerR - innerR) * taper;
    const rOut = outerR;
    const rIn = outerR - width;

    const sx = Math.sin(theta);
    const cz = Math.cos(theta);

    positions.push(sx * rIn, 0, cz * rIn);
    uvs.push(u, 0);

    positions.push(sx * rOut, 0, cz * rOut);
    uvs.push(u, 1);

    if (i < segs) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function createSlashArcMaterial(
  edgeHex: number,
  coreHex: number,
  reverse = false,
  sharpness = 1.0,
  alphaScale = 1.0
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uEdgeColor: { value: new THREE.Color(edgeHex) },
      uCoreColor: { value: new THREE.Color(coreHex) },
      uReverse: { value: reverse ? 1.0 : 0.0 },
      uSharpness: { value: sharpness },
      uAlphaScale: { value: alphaScale },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uProgress;
      uniform vec3 uEdgeColor;
      uniform vec3 uCoreColor;
      uniform float uReverse;
      uniform float uSharpness;
      uniform float uAlphaScale;
      varying vec2 vUv;

      void main() {
        float u = mix(vUv.x, 1.0 - vUv.x, uReverse);
        float v = vUv.y; // 0 = innen, 1 = scharfe äußere Klingenkante

        // Rasiermesserscharfe Kopf- & Schweif-Ausbreitung entlang der Sichel
        float head = clamp(uProgress * 1.85, 0.0, 1.25);
        float tail = clamp(uProgress * 1.5 - 0.45, 0.0, 1.12);
        float alongMask = smoothstep(tail, tail + 0.22, u) * (1.0 - smoothstep(head - 0.06, head + 0.03, u));

        float radialIn = mix(0.18, 0.48, clamp((uSharpness - 1.0) * 0.6, 0.0, 1.0));
        float radialFade = smoothstep(radialIn, 0.72, v) * (1.0 - smoothstep(0.955, 1.0, v));
        float razorEdge = smoothstep(0.78, 0.965, v);
        float fadeOut = 1.0 - smoothstep(0.54, 1.0, uProgress);

        vec3 col = mix(uCoreColor, uEdgeColor, razorEdge);
        float alpha = alongMask * radialFade * fadeOut * (0.64 + 0.36 * razorEdge) * uAlphaScale;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

function createGroundShadowAuraSystem(): {
  group: THREE.Group;
  intensityUniform: { value: number };
  timeUniform: { value: number };
  wispRing: THREE.Mesh;
} {
  const group = new THREE.Group();
  group.name = 'KaelGroundShadowAura';

  const timeUniform = { value: 0 };
  const intensityUniform = { value: 0.24 };

  const auraMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uIntensity: intensityUniform,
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float angle = atan(p.y, p.x);

        float swirlA = sin(angle * 4.0 - uTime * 2.6 + r * 5.0) * 0.5 + 0.5;
        float swirlB = cos(angle * 7.0 + uTime * 1.9 - r * 7.5) * 0.5 + 0.5;
        float edgeRing = smoothstep(0.28, 0.56, r) * (1.0 - smoothstep(0.68, 0.98, r));
        float innerGlow = (1.0 - smoothstep(0.0, 0.72, r)) * 0.45;

        float mask = (edgeRing * (0.52 + 0.48 * swirlA * swirlB) + innerGlow) * uIntensity;
        if (mask < 0.01) discard;

        vec3 darkViolet = vec3(0.24, 0.09, 0.46);
        vec3 crimsonEdge = vec3(0.62, 0.22, 0.88);
        vec3 col = mix(darkViolet, crimsonEdge, swirlA * 0.65);
        gl_FragColor = vec4(col, clamp(mask, 0.0, 0.72));
      }
    `,
  });

  const groundPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.75), auraMat);
  groundPlane.rotation.x = -Math.PI * 0.5;
  groundPlane.position.y = 0.035;
  groundPlane.renderOrder = 2;
  group.add(groundPlane);

  // Zweiter subtiler Boden-Wirbel-Schattenring
  const wispGeo = createCurvedCrescentGeometry(0.48, 0.78, Math.PI * 1.65, 24);
  const wispMat = createSlashArcMaterial(0x9333ea, 0x3b0764, false, 1.0, 0.52);
  wispMat.uniforms.uProgress.value = 0.42;
  const wispRing = new THREE.Mesh(wispGeo, wispMat);
  wispRing.position.y = 0.065;
  wispRing.renderOrder = 2;
  group.add(wispRing);

  return { group, intensityUniform, timeUniform, wispRing };
}

export class PlayerCharacterController {
  public readonly root = new THREE.Group();
  public modelSource: CharacterModelSource = 'loading';
  public modelName = 'Lädt Schattenritter...';
  public animationMode: AnimationMode = 'vrm';

  private readonly scene: THREE.Scene;
  private visualRoot = new THREE.Group();
  private vrmRig: VRMCharacterRig | null = null;
  private squireCloak: SquireCloakController | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private clipActions: {
    idle?: THREE.AnimationAction;
    walk?: THREE.AnimationAction;
    run?: THREE.AnimationAction;
    attack?: THREE.AnimationAction;
    fallbackFirst?: THREE.AnimationAction;
  } = {};
  private currentClipAction: THREE.AnimationAction | null = null;
  private allClipActions = new Map<string, THREE.AnimationAction>();
  private cutsceneClipAction: THREE.AnimationAction | null = null;
  private genericBoneRig: GenericBoneRig | null = null;
  private genericModelScale = 1.0;

  private swordGroup: THREE.Group | null = null;
  private swordInHand = false;
  private combatStanceTimer = 0;
  private cutsceneMode = false;

  // Zweischichtige rasiermesserscharfe Energie-Sicheln (Äußere Schatten-Aura + weißglühender Kern)
  private readonly crescentNormalGeo = createCurvedCrescentGeometry(1.05, 2.32, Math.PI * 0.92, 32);
  private readonly crescentWideGeo = createCurvedCrescentGeometry(1.42, 3.85, Math.PI * 1.5, 36);
  private readonly crescentRingGeo = createCurvedCrescentGeometry(1.28, 3.35, Math.PI * 1.82, 40);

  private readonly crescentCoreNormalGeo = createCurvedCrescentGeometry(1.94, 2.34, Math.PI * 0.9, 32);
  private readonly crescentCoreWideGeo = createCurvedCrescentGeometry(3.25, 3.88, Math.PI * 1.48, 36);
  private readonly crescentCoreRingGeo = createCurvedCrescentGeometry(2.82, 3.38, Math.PI * 1.78, 40);

  private readonly activeArcs: ActiveSlashArc[] = [];
  private readonly groundAura = createGroundShadowAuraSystem();

  private walkCycle = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.name = 'PlayerRoot';
    this.root.add(this.visualRoot);
    this.root.add(this.groundAura.group);
  }

  public async initialize(): Promise<CharacterModelSource> {
    const gen = activeLoadGeneration;
    try {
      const heroGlbOk = await this.tryLoadUrl(
        resolveAssetUrl('assets/models/kael_hero_animated.glb'),
        'Kael (Hero Mixamo GLB)'
      );
      if (heroGlbOk) return this.modelSource;

      const builtInOk = await this.tryLoadUrl(resolveAssetUrl('models/player.vrm'), 'Kael (Ritter-Knappe VRM)');
      if (builtInOk) return this.modelSource;

      for (const candidate of ['player.vrm', 'player.glb']) {
        const customOk = await this.tryLoadUrl(resolveAssetUrl(candidate), candidate);
        if (customOk) return this.modelSource;
      }

      return this.modelSource;
    } finally {
      openPlayerLoadedGate(gen);
    }
  }

  public async loadCustomFile(file: File): Promise<{ ok: boolean; message: string }> {
    try {
      const buffer = await file.arrayBuffer();
      const ok = await this.loadFromArrayBuffer(buffer, file.name, true);
      if (!ok) {
        return { ok: false, message: 'Ungültige Datei — bitte eine .vrm- oder .glb-Datei wählen.' };
      }
      return { ok: true, message: `3D-Charakter "${file.name}" erfolgreich geladen!` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unbekannter Fehler';
      return { ok: false, message: `Modell konnte nicht geladen werden: ${msg}` };
    }
  }

  private async tryLoadUrl(url: string, label: string): Promise<boolean> {
    try {
      const res = await fetch(url);
      if (!res.ok) return false;
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('text/html')) return false;
      const buffer = await res.arrayBuffer();
      return await this.loadFromArrayBuffer(buffer, label, false);
    } catch {
      return false;
    }
  }

  private async loadFromArrayBuffer(buffer: ArrayBuffer, label: string, isCustom: boolean): Promise<boolean> {
    if (buffer.byteLength < 12) return false;
    const header = new Uint8Array(buffer, 0, 4);
    const isGlb = header[0] === 0x67 && header[1] === 0x6c && header[2] === 0x54 && header[3] === 0x46;
    if (!isGlb) return false;

    const { loader, dispose } = createVRMGLTFLoader(isCustom);
    try {
      const gltf: GLTF = await new Promise((resolve, reject) => {
        loader.parse(buffer.slice(0), '', resolve, reject);
      });

      this.clearCurrentModel();

      const vrm = gltf.userData.vrm as VRM | undefined;
      if (vrm) {
        this.vrmRig = setupVRMInstance(vrm, {
          targetHeight: isCustom ? 1.84 : 1.96,
          athleticBuild: !isCustom,
          wearShadowHelm: !isCustom,
          rimRole: 'kael',
        });
        this.visualRoot.add(this.vrmRig.wrapper);

        if (!isCustom) {
          this.squireCloak = attachSquireGearToVRM(this.vrmRig);
        }

        this.animationMode = 'vrm';
        this.modelSource = isCustom ? 'custom' : 'vrm';
        this.modelName = label;

        const sword = createPlainIronSword();
        this.swordGroup = sword.group;
        this.attachSwordToHip();
        return true;
      }

      this.setupGenericGLB(gltf, label, isCustom);
      return true;
    } finally {
      dispose();
    }
  }

  private clearCurrentModel(): void {
    this.resetTrail();
    if (this.vrmRig) {
      this.vrmRig.dispose();
      this.vrmRig = null;
    }
    this.squireCloak = null;
    this.mixer = null;
    this.clipActions = {};
    this.allClipActions.clear();
    this.cutsceneClipAction = null;
    this.currentClipAction = null;
    this.genericBoneRig = null;
    this.genericModelScale = 1.0;
    this.swordGroup = null;
    this.swordInHand = false;
    this.visualRoot.clear();
  }

  private attachSwordToHip(): void {
    if (!this.swordGroup) return;
    if (this.vrmRig) {
      this.vrmRig.attachToHips(this.swordGroup);
      const isVRM0 = this.vrmRig.vrm.meta?.metaVersion === '0';
      const f = isVRM0 ? -1 : 1;
      this.swordGroup.position.set(f * 0.228, -0.04, f * 0.025);
      this.swordGroup.rotation.set(
        isVRM0 ? Math.PI * 0.81 : -Math.PI * 0.81,
        isVRM0 ? -0.26 : 0.26,
        isVRM0 ? -0.34 : 0.34
      );
      this.swordGroup.scale.setScalar(1.0);
      this.swordInHand = false;
      return;
    }
    if (this.genericBoneRig?.hips) {
      this.genericBoneRig.hips.add(this.swordGroup);
      const inv = 1 / Math.max(0.001, this.genericModelScale);
      this.swordGroup.scale.setScalar(inv);
      this.swordGroup.position.set(0.17 * inv, -0.04 * inv, 0.02 * inv);
      this.swordGroup.rotation.set(-Math.PI * 0.78, 0.22, 0.28);
      this.swordInHand = false;
    }
  }

  private attachSwordToHand(): void {
    if (!this.swordGroup) return;
    if (this.vrmRig) {
      this.vrmRig.attachToRightHand(this.swordGroup);
      const isVRM0 = this.vrmRig.vrm.meta?.metaVersion === '0';
      this.swordGroup.position.set(isVRM0 ? 0.064 : -0.064, -0.028, isVRM0 ? 0.002 : -0.002);
      this.swordGroup.rotation.set(isVRM0 ? -Math.PI * 0.5 : Math.PI * 0.5, 0, isVRM0 ? -Math.PI * 0.1 : Math.PI * 0.1);
      this.swordGroup.scale.setScalar(1.0);
      this.swordInHand = true;
      return;
    }
    if (this.genericBoneRig?.rightHand) {
      this.genericBoneRig.rightHand.add(this.swordGroup);
      const inv = 1 / Math.max(0.001, this.genericModelScale);
      this.swordGroup.scale.setScalar(inv);
      // Mixamo RightHand (No Fingers): +Y entlang Handfläche, +X vorwärts (Daumenseite), +Z Handinnenfläche
      this.swordGroup.position.set(0.005 * inv, 0.085 * inv, 0.032 * inv);
      this.swordGroup.rotation.set(0.18, 0, -Math.PI * 0.48);
      this.swordInHand = true;
    }
  }

  private setupGenericGLB(gltf: GLTF, label: string, isCustom: boolean): void {
    const model = gltf.scene;
    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (mesh.geometry) {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
          if (mesh.geometry.boundingSphere && (mesh as THREE.SkinnedMesh).isSkinnedMesh) {
            mesh.geometry.boundingSphere.radius = Math.max(mesh.geometry.boundingSphere.radius * 1.45, 1.35);
          }
        }
        mesh.frustumCulled = true;

        const convert = (oldMat: THREE.Material): THREE.MeshToonMaterial => {
          const std = oldMat as THREE.MeshStandardMaterial;
          return createAnimeToonMaterial({
            color: std.map ? 0xffffff : std.color ?? 0xd4d4d8,
            map: std.map ?? null,
            normalMap: std.normalMap ?? null,
            roughness: 0.96,
            rimColor: 0xffe4b8,
            rimStrength: 0.16,
            side: std.side ?? THREE.FrontSide,
            transparent: std.transparent,
            opacity: std.opacity ?? 1,
            alphaTest: std.alphaTest ?? 0,
          });
        };
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material);
      }
    });

    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    box.getSize(size);
    const scale = size.y > 0.01 ? 1.9 / size.y : 1.0;
    model.scale.setScalar(scale);
    model.updateMatrixWorld(true);
    this.genericModelScale = scale;

    const scaledBox = new THREE.Box3().setFromObject(model);
    const center = new THREE.Vector3();
    scaledBox.getCenter(center);
    model.position.set(-center.x, -scaledBox.min.y, -center.z);

    this.visualRoot.add(model);
    this.modelSource = isCustom ? 'custom' : 'glb';
    this.modelName = label;

    // Knochen-Rig immer sammeln (auch mit Clips!), damit Sockets (RightHand, Hips, Head, Chest, LeftHand) funktionieren
    const bones: THREE.Bone[] = [];
    model.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone);
    });
    const hasClips = Boolean(gltf.animations && gltf.animations.length > 0);
    if (bones.length > 0) {
      const find = (re: RegExp) => bones.find((b) => re.test(b.name));
      const rig: GenericBoneRig = {
        hips: find(/hips|pelvis/i),
        spine: find(/spine(?![12])|waist/i),
        chest: find(/spine1|chest(?!.*upper)/i),
        upperChest: find(/spine2|upper.?chest/i),
        head: find(/head(?!.*end|.*top)/i),
        leftUpperArm: find(/(left|l[._-]).*(upper.?arm|arm$)/i),
        rightUpperArm: find(/(right|r[._-]).*(upper.?arm|arm$)/i),
        leftForeArm: find(/(left|l[._-]).*(fore.?arm|lower.?arm)/i),
        rightForeArm: find(/(right|r[._-]).*(fore.?arm|lower.?arm)/i),
        leftHand: find(/(left|l[._-]).*hand(?!.*thumb|.*index|.*middle|.*ring|.*pinky|.*end)/i),
        rightHand: find(/(right|r[._-]).*hand(?!.*thumb|.*index|.*middle|.*ring|.*pinky|.*end)/i),
        leftThigh: find(/(left|l[._-]).*(up.?leg|thigh)/i),
        rightThigh: find(/(right|r[._-]).*(up.?leg|thigh)/i),
        leftShin: find(/(left|l[._-]).*(leg$|shin|calf)/i),
        rightShin: find(/(right|r[._-]).*(leg$|shin|calf)/i),
        restRotations: new Map(),
      };
      if (!hasClips) {
        if (rig.leftUpperArm) rig.leftUpperArm.rotation.z -= 1.18;
        if (rig.rightUpperArm) rig.rightUpperArm.rotation.z += 1.18;
      }
      for (const b of bones) rig.restRotations.set(b, b.rotation.clone());
      this.genericBoneRig = rig;
    }

    if (hasClips) {
      this.animationMode = 'clips';
      this.mixer = new THREE.AnimationMixer(model);
      this.allClipActions.clear();
      this.cutsceneClipAction = null;
      for (const clip of gltf.animations) {
        const lower = clip.name.toLowerCase();
        const action = this.mixer.clipAction(clip);
        if (!this.allClipActions.has(lower)) this.allClipActions.set(lower, action);
        if (!this.clipActions.idle && /^idle$|idle|stand|breath|wait/.test(lower)) this.clipActions.idle = action;
        else if (!this.clipActions.walk && /^walk$|walk/.test(lower)) this.clipActions.walk = action;
        else if (!this.clipActions.run && /^run$|run|sprint|jog/.test(lower)) this.clipActions.run = action;
        else if (!this.clipActions.attack && /^attack$|attack|slash|swing|sword|hit|combo/.test(lower)) this.clipActions.attack = action;
      }
      this.clipActions.fallbackFirst =
        this.allClipActions.get(gltf.animations[0].name.toLowerCase()) ?? this.mixer.clipAction(gltf.animations[0]);
      const startAction = this.clipActions.idle ?? this.clipActions.fallbackFirst;
      startAction.play();
      this.currentClipAction = startAction;
    } else if (this.genericBoneRig) {
      this.animationMode = 'bones';
    } else {
      this.animationMode = 'procedural';
    }

    const sword = createPlainIronSword();
    this.swordGroup = sword.group;
    if (this.genericBoneRig?.hips) {
      this.attachSwordToHip();
    } else if (this.genericBoneRig?.rightHand) {
      this.attachSwordToHand();
    } else {
      this.swordGroup.position.set(0.32, 0.92, 0.22);
      this.visualRoot.add(this.swordGroup);
    }
  }

  // -------------------------------------------------------------------------
  // Scharfe zweischichtige Energie-Sichel VFX (Äußere Schatten-Aura + weißglühender Kern!)
  // -------------------------------------------------------------------------

  public triggerSlashArc(kind: SlashArcKind, playerPos: THREE.Vector3, playerYaw: number, hasAmbushBuff: boolean): void {
    const isViolet = hasAmbushBuff || kind === 'skillQ' || kind === 'skillE' || kind === 'skillR';
    const outerEdgeHex =
      kind === 'skillR'
        ? 0xf0abfc
        : isViolet
          ? 0xc084fc
          : kind === 'combo3'
            ? 0xfbbf24
            : 0xa855f7;
    const outerCoreHex =
      kind === 'skillR'
        ? 0x701a75
        : isViolet
          ? 0x4c1d95
          : kind === 'combo3'
            ? 0x7c2d12
            : 0x3b0764;

    const coreEdgeHex = kind === 'combo3' ? 0xfffbeb : 0xffffff;
    const coreInnerHex = kind === 'skillR' ? 0xf5d0fe : isViolet ? 0xe9d5ff : 0xf1f5f9;

    const outerGeo =
      kind === 'skillQ'
        ? this.crescentWideGeo
        : kind === 'skillR'
          ? this.crescentRingGeo
          : this.crescentNormalGeo;

    const coreGeo =
      kind === 'skillQ'
        ? this.crescentCoreWideGeo
        : kind === 'skillR'
          ? this.crescentCoreRingGeo
          : this.crescentCoreNormalGeo;

    const reverse = kind === 'combo2';
    const outerMaterial = createSlashArcMaterial(outerEdgeHex, outerCoreHex, reverse, 1.0, 0.92);
    const coreMaterial = createSlashArcMaterial(coreEdgeHex, coreInnerHex, reverse, 1.85, 1.0);

    const group = new THREE.Group();
    const outerMesh = new THREE.Mesh(outerGeo, outerMaterial);
    outerMesh.renderOrder = 8;
    const coreMesh = new THREE.Mesh(coreGeo, coreMaterial);
    coreMesh.position.y = 0.012;
    coreMesh.renderOrder = 9;
    group.add(outerMesh, coreMesh);

    const offsetY = kind === 'combo3' ? 1.15 : kind === 'skillR' ? 1.2 : 1.26;
    group.position.set(playerPos.x, playerPos.y + offsetY, playerPos.z);
    group.rotation.order = 'YXZ';
    group.rotation.y = playerYaw;

    let lifetime = 0.25;
    let spinSpeed = 0;

    if (kind === 'combo1') {
      group.rotation.z = -0.48;
      group.rotation.x = 0.14;
      spinSpeed = 1.8;
    } else if (kind === 'combo2') {
      group.rotation.z = 0.44;
      group.rotation.x = -0.12;
      spinSpeed = -1.9;
    } else if (kind === 'combo3') {
      group.scale.setScalar(1.36);
      group.rotation.z = -0.14;
      spinSpeed = 3.1;
      lifetime = 0.34;
    } else if (kind === 'skillQ') {
      group.scale.setScalar(1.26);
      group.rotation.z = -0.08;
      spinSpeed = 4.2;
      lifetime = 0.42;
    } else if (kind === 'skillE') {
      group.scale.set(0.66, 1.0, 1.98);
      group.rotation.z = Math.PI * 0.48;
      spinSpeed = 0;
      lifetime = 0.28;
    } else if (kind === 'skillR') {
      group.scale.setScalar(1.48);
      group.rotation.z = (Math.random() - 0.5) * 0.52;
      spinSpeed = 10.5;
      lifetime = 0.4;
    }

    this.scene.add(group);
    this.activeArcs.push({
      group,
      outerMesh,
      coreMesh,
      outerMaterial,
      coreMaterial,
      age: 0,
      lifetime,
      spinSpeed,
      followPlayer: kind !== 'skillE',
      localOffsetY: offsetY,
    });
  }

  public resetTrail(): void {
    for (const arc of this.activeArcs) {
      this.scene.remove(arc.group);
      arc.outerMaterial.dispose();
      arc.coreMaterial.dispose();
    }
    this.activeArcs.length = 0;
  }

  private updateSlashArcs(dt: number): void {
    for (let i = this.activeArcs.length - 1; i >= 0; i--) {
      const arc = this.activeArcs[i];
      arc.age += dt;
      if (arc.age >= arc.lifetime) {
        this.scene.remove(arc.group);
        arc.outerMaterial.dispose();
        arc.coreMaterial.dispose();
        this.activeArcs.splice(i, 1);
        continue;
      }
      const p = arc.age / arc.lifetime;
      arc.outerMaterial.uniforms.uProgress.value = p;
      arc.coreMaterial.uniforms.uProgress.value = Math.min(1, p * 1.1);
      arc.group.rotation.y += arc.spinSpeed * dt;
      if (arc.followPlayer) {
        arc.group.position.set(this.root.position.x, this.root.position.y + arc.localOffsetY, this.root.position.z);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Haupt-Update-Loop
  // -------------------------------------------------------------------------

  public update(params: CharacterUpdateParams): void {
    const {
      dt,
      elapsed,
      moveSpeedNormalized,
      actualGroundSpeed,
      turnLean = 0,
      landingSquash = 0,
      isGrounded,
      actionState,
      attackProgress,
      comboStep,
      isShadowAiming,
      hasAmbushBuff,
      isSprinting = false,
      cutscenePose,
      cutscenePoseProgress,
    } = params;

    const isAttacking = actionState === 'attack1' || actionState === 'attack2' || actionState === 'attack3';
    const isSkill = actionState === 'skillQ' || actionState === 'skillE' || actionState === 'skillR';
    const isHovering = actionState === 'hover';

    // Subtile bodennahe Schatten-Aura dynamisch an Sprint, Ambush, Schweben & Combat anpassen
    this.groundAura.timeUniform.value = elapsed;
    const targetAura =
      actionState === 'skillR'
        ? 0.92
        : isShadowAiming || hasAmbushBuff || isHovering
          ? 0.62
          : isSkill || isAttacking
            ? 0.48
            : isSprinting
              ? 0.36
              : 0.16;
    this.groundAura.intensityUniform.value = THREE.MathUtils.lerp(
      this.groundAura.intensityUniform.value,
      targetAura,
      Math.min(1, dt * 10)
    );
    this.groundAura.wispRing.rotation.y += dt * (isSprinting || isSkill ? 5.2 : 1.35);
    const auraMat = this.groundAura.wispRing.material as THREE.ShaderMaterial;
    auraMat.uniforms.uAlphaScale.value = THREE.MathUtils.clamp(targetAura * 1.15, 0.18, 0.95);
    this.groundAura.group.visible = !this.cutsceneMode && (isGrounded || isHovering || isSkill);

    if (this.vrmRig) {
      if (isAttacking || isSkill || hasAmbushBuff) {
        this.combatStanceTimer = 3.0;
        if (!this.swordInHand) this.attachSwordToHand();
      } else if (this.combatStanceTimer > 0) {
        this.combatStanceTimer = Math.max(0, this.combatStanceTimer - dt);
        if (this.combatStanceTimer <= 0 && this.swordInHand) {
          this.attachSwordToHip();
        }
      }

      // Dynamische Körperdrehung bei Kombo 3, Q-Rundumschlag und R-Klingensturm
      if (actionState === 'skillR') {
        if (attackProgress < 0.24) {
          this.visualRoot.rotation.y = THREE.MathUtils.lerp(this.visualRoot.rotation.y, 0.22, Math.min(1, dt * 14));
        } else {
          this.visualRoot.rotation.y += dt * 16.5;
        }
      } else if (actionState === 'skillQ') {
        this.visualRoot.rotation.y = THREE.MathUtils.smoothstep(attackProgress, 0.14, 0.72) * Math.PI * 2;
      } else if (isAttacking && comboStep === 3) {
        this.visualRoot.rotation.y = THREE.MathUtils.smoothstep(attackProgress, 0.06, 0.58) * Math.PI * 2;
      } else {
        this.visualRoot.rotation.y = THREE.MathUtils.lerp(this.visualRoot.rotation.y, 0, Math.min(1, dt * 16));
      }

      // Sanfte Körper-Kurvenneigung beim Laufen, Sprinten & im Schwebemodus
      const targetBankZ =
        (isGrounded || isHovering) && !isAttacking && !isSkill
          ? -turnLean * (isHovering ? 0.68 : isSprinting ? 0.54 : 0.4)
          : 0;
      this.visualRoot.rotation.z = THREE.MathUtils.lerp(this.visualRoot.rotation.z, targetBankZ, Math.min(1, dt * 10));

      this.vrmRig.animator.update({
        dt,
        elapsed,
        moveSpeedNormalized,
        actualGroundSpeed,
        turnLean,
        landingSquash,
        isGrounded,
        verticalVelocity: params.verticalVelocity,
        actionState,
        attackProgress,
        comboStep,
        isShadowAiming,
        hasSwordInHand: this.swordInHand,
        cutscenePose,
        cutscenePoseProgress,
      });

      this.squireCloak?.update(dt, elapsed, moveSpeedNormalized, isAttacking || isSkill, isGrounded, isHovering);
    } else if (this.animationMode === 'clips' && this.mixer) {
      if (this.cutsceneClipAction !== null) {
        this.visualRoot.rotation.set(0, 0, 0);
        this.visualRoot.position.set(0, 0, 0);
        this.mixer.update(dt);
        this.updateSlashArcs(dt);
        return;
      }
      if (this.genericBoneRig) {
        if (isAttacking || isSkill || hasAmbushBuff) {
          this.combatStanceTimer = 3.0;
          if (!this.swordInHand) this.attachSwordToHand();
        } else if (this.combatStanceTimer > 0) {
          this.combatStanceTimer = Math.max(0, this.combatStanceTimer - dt);
          if (this.combatStanceTimer <= 0 && this.swordInHand) {
            this.attachSwordToHip();
          }
        }
      }

      const targetBankZ =
        (isGrounded || isHovering) && !isAttacking && !isSkill
          ? -turnLean * (isHovering ? 0.68 : isSprinting ? 0.54 : 0.4)
          : 0;
      this.visualRoot.rotation.z = THREE.MathUtils.lerp(this.visualRoot.rotation.z, targetBankZ, Math.min(1, dt * 10));
      this.visualRoot.rotation.y = THREE.MathUtils.lerp(this.visualRoot.rotation.y, 0, Math.min(1, dt * 16));

      let desired = this.clipActions.idle ?? this.clipActions.fallbackFirst;
      if ((isAttacking || isSkill) && this.clipActions.attack) {
        desired = this.clipActions.attack;
      } else if (moveSpeedNormalized > 0.12) {
        if (isSprinting) {
          desired = this.clipActions.run ?? this.clipActions.walk ?? desired;
        } else {
          desired = this.clipActions.walk ?? this.clipActions.run ?? desired;
        }
      }

      if (desired && desired !== this.currentClipAction) {
        const fadeDur = 0.16;
        if (this.currentClipAction) this.currentClipAction.fadeOut(fadeDur);
        desired.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(fadeDur).play();
        this.currentClipAction = desired;
      }
      this.mixer.update(dt);
    } else if (this.animationMode === 'bones' && this.genericBoneRig) {
      if (moveSpeedNormalized > 0.05 && isGrounded) this.walkCycle += dt * (7 + moveSpeedNormalized * 5);
      const s = Math.sin(this.walkCycle);
      const r = this.genericBoneRig;
      if (r.leftThigh) r.leftThigh.rotation.x = (r.restRotations.get(r.leftThigh)?.x ?? 0) + s * 0.6 * moveSpeedNormalized;
      if (r.rightThigh) r.rightThigh.rotation.x = (r.restRotations.get(r.rightThigh)?.x ?? 0) - s * 0.6 * moveSpeedNormalized;
    } else {
      if (moveSpeedNormalized > 0.05 && isGrounded) this.walkCycle += dt * (7 + moveSpeedNormalized * 5);
      this.visualRoot.position.y = isGrounded ? Math.abs(Math.sin(this.walkCycle)) * 0.07 * moveSpeedNormalized : 0.04;
    }

    this.updateSlashArcs(dt);
  }

  public setHelmVisible(visible: boolean): void {
    this.squireCloak?.setHelmVisible(visible);
  }

  public setCutsceneMode(active: boolean): void {
    this.cutsceneMode = active;
    this.groundAura.group.visible = !active;
  }

  public setSwordVisible(visible: boolean): void {
    if (this.swordGroup) {
      this.swordGroup.visible = visible;
    }
  }

  public playCutsceneClip(name: string, options: CutsceneClipOptions = {}): boolean {
    if (!this.mixer) return false;
    const action = this.allClipActions.get(name.toLowerCase());
    if (!action) {
      console.warn(`[Player] Cutscene-Clip "${name}" nicht gefunden:`, Array.from(this.allClipActions.keys()));
      return false;
    }
    const loop = options.loop ?? false;
    const clampWhenFinished = options.clampWhenFinished ?? !loop;
    const fadeIn = options.fadeIn ?? 0.14;
    const timeScale = options.timeScale ?? 1.0;

    const prev = this.cutsceneClipAction ?? this.currentClipAction;
    if (prev && prev !== action) {
      if (fadeIn > 0) prev.fadeOut(fadeIn);
      else prev.stop();
    }
    this.visualRoot.rotation.set(0, 0, 0);
    this.visualRoot.position.set(0, 0, 0);
    action.reset();
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = clampWhenFinished;
    action.setEffectiveTimeScale(timeScale);
    action.setEffectiveWeight(1);
    if (fadeIn > 0 && prev && prev !== action) {
      action.fadeIn(fadeIn);
    }
    action.play();
    this.cutsceneClipAction = action;
    this.currentClipAction = action;
    return true;
  }

  public stopCutsceneClip(fadeOut = 0.15): void {
    this.visualRoot.rotation.set(0, 0, 0);
    this.visualRoot.position.set(0, 0, 0);
    if (!this.cutsceneClipAction) return;
    const prev = this.cutsceneClipAction;
    this.cutsceneClipAction = null;
    if (fadeOut > 0) {
      prev.fadeOut(fadeOut);
    } else {
      prev.stop();
    }
    const idle = this.clipActions.idle ?? this.clipActions.fallbackFirst;
    if (idle && this.mixer) {
      idle.reset().setEffectiveTimeScale(1).setEffectiveWeight(1);
      if (fadeOut > 0) {
        idle.fadeIn(fadeOut);
      }
      idle.play();
      this.currentClipAction = idle;
    } else {
      this.currentClipAction = null;
    }
  }

  public getHelmWorldPose(outPos: THREE.Vector3, outQuat: THREE.Quaternion): boolean {
    return this.squireCloak?.getHelmWorldPose(outPos, outQuat) ?? false;
  }

  public getVrmRig(): VRMCharacterRig | null {
    return this.vrmRig;
  }
}
