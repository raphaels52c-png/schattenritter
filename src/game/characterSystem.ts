import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { VRM, VRMHumanBoneName, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { createAnimeToonMaterial, createOutlineMaterial } from './animeShaders';
import type { AnimationMode, CharacterActionState, CharacterModelSource, NPCPoseStyle } from './types';

// ---------------------------------------------------------------------------
// Utility für nicht-charakterbezogene Props (z.B. Fässer, Baumstämme, Rüstungsteile)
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
    await new Promise<void>((r) => window.setTimeout(r, 65));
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
    })();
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
      this.hips.position.y = this.restHipsY - 0.015;
      this.hips.rotation.set(0, -0.05, f * 0.035);
    }
    if (this.leftShoulder) this.leftShoulder.rotation.set(0, 0, -f * 0.08);
    if (this.rightShoulder) this.rightShoulder.rotation.set(0, 0, f * 0.08);
    if (this.leftUpperArm) this.leftUpperArm.rotation.set(-f * 0.06, 0.05, -f * 1.19);
    if (this.rightUpperArm) this.rightUpperArm.rotation.set(-f * 0.06, -0.05, f * 1.19);
    if (this.leftLowerArm) this.leftLowerArm.rotation.set(0, f * 0.32, 0);
    if (this.rightLowerArm) this.rightLowerArm.rotation.set(0, -f * 0.32, 0);
    if (this.leftUpperLeg) this.leftUpperLeg.rotation.set(-f * 0.07, 0.06, -f * 0.05);
    if (this.leftLowerLeg) this.leftLowerLeg.rotation.set(f * 0.14, 0, 0);
    if (this.leftFoot) this.leftFoot.rotation.set(-f * 0.07, 0, 0);
    if (this.rightUpperLeg) this.rightUpperLeg.rotation.set(f * 0.04, -0.08, f * 0.045);
    if (this.rightLowerLeg) this.rightLowerLeg.rotation.set(f * 0.09, 0, 0);
    if (this.rightFoot) this.rightFoot.rotation.set(-f * 0.11, 0, 0);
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
      skipSpringUpdate = false,
    } = input;

    const f = this.f;
    const ph = this.idlePhase;
    const isAttacking = actionState === 'attack1' || actionState === 'attack2' || actionState === 'attack3';

    if (moveSpeedNormalized > 0.04 && isGrounded) {
      this.walkCycle += dt * (6.2 + moveSpeedNormalized * 6.0);
    }

    const s = Math.sin(this.walkCycle);
    const c = Math.cos(this.walkCycle);
    const breath = Math.sin(elapsed * 2.05 + ph);
    const slowSway = Math.sin(elapsed * 0.72 + ph);
    const headIdleScan = Math.sin(elapsed * 0.52 + ph * 1.3) * 0.13 + Math.sin(elapsed * 0.23 + ph) * 0.07;

    // -----------------------------------------------------------------------
    // 1. ENTSPANNTE GRUNDHALTUNG (Contrapposto Idle — absolut kein "Stock im Arsch"!)
    // -----------------------------------------------------------------------
    let hipsOffsetY = -0.018 + breath * 0.008;
    let hipsShiftX = (0.012 + slowSway * 0.009) * f;
    let hipsPitch = 0.02;
    let hipsYaw = -0.06 + slowSway * 0.03;
    let hipsRoll = 0.042 + slowSway * 0.018;

    let spineLean = 0.025 + breath * 0.018;
    let spineYaw = 0.04 - slowSway * 0.02;
    let spineRoll = -0.032 - slowSway * 0.012;
    let chestLean = 0.01 + breath * 0.028;

    // Entspannte Schultern, die beim Atmen sanft mitgehen
    let leftShoulderDrop = 0.085 - breath * 0.028;
    let rightShoulderDrop = 0.085 - breath * 0.028;

    // Lockere, minimal gebeugte Knie & leicht versetzter Stand
    let leftThighFwd = 0.085;
    let leftThighOut = 0.055;
    let leftThighYaw = 0.07;
    let leftKneeBack = 0.155;
    let leftFootPitch = -0.065;

    let rightThighFwd = -0.045;
    let rightThighOut = 0.048;
    let rightThighYaw = -0.09;
    let rightKneeBack = 0.095;
    let rightFootPitch = -0.12;

    // Natürlich abgesenkte Oberarme (~68° = 1.19 rad) & leicht gebeugte Ellbogen (~18° = 0.32 rad)
    let leftArmDown = 1.19 + breath * 0.018;
    let leftArmFwd = 0.065 + slowSway * 0.035;
    let leftArmYaw = 0.07;
    let leftElbowBend = 0.32 + breath * 0.025;
    let leftElbowPitch = 0;
    let leftWristRoll = 0.08;

    let rightArmDown = hasSwordInHand ? 1.08 + breath * 0.018 : 1.19 + breath * 0.018;
    let rightArmFwd = hasSwordInHand ? 0.22 : 0.055 - slowSway * 0.03;
    let rightArmYaw = hasSwordInHand ? -0.1 : -0.07;
    let rightElbowBend = hasSwordInHand ? 0.44 : 0.32 + breath * 0.025;
    let rightElbowPitch = 0;
    let rightWristRoll = 0.08;

    let autoHeadYaw = headIdleScan;
    let headPitch = -0.015 + Math.sin(elapsed * 0.85 + ph) * 0.025;
    let headRoll = 0.035 * Math.sin(elapsed * 0.45 + ph);

    // -----------------------------------------------------------------------
    // 2. INDIVIDUELLE NPC-POSEN (wenn im Stand)
    // -----------------------------------------------------------------------
    if (moveSpeedNormalized <= 0.06 && !isAttacking && isGrounded && enemyPose === 'normal') {
      switch (poseStyle) {
        case 'guard_ready': {
          // Wachsame Hellebarden-/Speer-Wachhaltung
          hipsOffsetY = -0.022 + breath * 0.006;
          hipsYaw = -0.1;
          hipsRoll = 0.02;
          spineLean = 0.015 + breath * 0.012;
          spineYaw = 0.08;
          leftThighFwd = 0.08;
          leftThighOut = 0.095;
          leftKneeBack = 0.14;
          leftFootPitch = -0.06;
          rightThighFwd = -0.09;
          rightThighOut = 0.09;
          rightKneeBack = 0.13;
          rightFootPitch = -0.18;

          // Rechte Hand hält Hellebarde aufrecht auf Brusthöhe
          rightArmDown = 0.94;
          rightArmFwd = 0.44;
          rightArmYaw = -0.18;
          rightElbowBend = 0.88 + breath * 0.02;
          // Linke Hand ruht selbstsicher am Gürtel
          leftArmDown = 1.02;
          leftArmFwd = 0.18;
          leftArmYaw = 0.28;
          leftElbowBend = 0.72;
          autoHeadYaw = Math.sin(elapsed * 0.42 + ph) * 0.24;
          break;
        }

        case 'merchant_gesture': {
          // Lebendiger Markthändler mit gestikulierenden Händen
          const g1 = Math.sin(elapsed * 2.3 + ph);
          const g2 = Math.cos(elapsed * 1.7 + ph * 0.7);
          hipsRoll = 0.035 * g2;
          spineLean = 0.065 + g1 * 0.025;
          spineYaw = g2 * 0.09;

          rightArmDown = 0.96 - g1 * 0.08;
          rightArmFwd = 0.46 + g1 * 0.14;
          rightArmYaw = -0.22 + g2 * 0.14;
          rightElbowBend = 0.98 + g1 * 0.18;

          leftArmDown = 1.02 + g2 * 0.06;
          leftArmFwd = 0.34 - g1 * 0.1;
          leftArmYaw = 0.24 - g2 * 0.12;
          leftElbowBend = 0.86 - g2 * 0.14;

          headPitch = 0.04 + g1 * 0.04;
          autoHeadYaw = g2 * 0.18;
          break;
        }

        case 'blacksmith_work': {
          // Schmied an der Esse: rhythmischer Hammerschlag auf den Amboss!
          const cycle = (elapsed * 0.92 + ph * 0.2) % 1.0;
          // 0..0.52 = Hammer hochziehen, 0.52..0.68 = kräftiger Schlag, 0.68..1.0 = Rückprall
          let hammerLift = 0;
          if (cycle < 0.52) {
            hammerLift = THREE.MathUtils.smoothstep(cycle, 0.0, 0.52);
          } else if (cycle < 0.68) {
            hammerLift = 1 - THREE.MathUtils.smoothstep(cycle, 0.52, 0.68);
          } else {
            hammerLift = Math.sin(((cycle - 0.68) / 0.32) * Math.PI) * 0.16;
          }

          hipsOffsetY = -0.055 + hammerLift * 0.03;
          hipsYaw = -0.14 + hammerLift * 0.12;
          spineLean = 0.22 - hammerLift * 0.14;
          spineYaw = 0.16 - hammerLift * 0.32;
          leftThighFwd = 0.24;
          leftThighOut = 0.11;
          leftKneeBack = 0.34;
          leftFootPitch = -0.1;
          rightThighFwd = -0.18;
          rightThighOut = 0.1;
          rightKneeBack = 0.22;
          rightFootPitch = -0.34;

          // Rechter Arm schwingt Hammer hoch & schlägt kraftvoll herab
          rightShoulderDrop = 0.04 - hammerLift * 0.18;
          rightArmDown = THREE.MathUtils.lerp(0.95, 0.22, hammerLift);
          rightArmFwd = THREE.MathUtils.lerp(0.52, 1.48, hammerLift);
          rightArmYaw = -0.12;
          rightElbowBend = THREE.MathUtils.lerp(0.58, 1.12, hammerLift);

          // Linker Arm hält Zange/Werkstück stabil am Amboss
          leftArmDown = 0.94;
          leftArmFwd = 0.54;
          leftArmYaw = 0.28;
          leftElbowBend = 0.78;
          headPitch = 0.18 - hammerLift * 0.06;
          autoHeadYaw = 0.04;
          break;
        }

        case 'arms_crossed': {
          // Lässige Bürger-Pose mit verschränkten Armen vor der Brust
          hipsYaw = -0.09;
          hipsRoll = 0.055 + slowSway * 0.015;
          spineLean = -0.025 + breath * 0.015;
          spineRoll = -0.045;
          leftArmDown = 0.95;
          leftArmFwd = 0.52;
          leftArmYaw = 0.52;
          leftElbowBend = 1.45;
          leftElbowPitch = 0.18;

          rightArmDown = 0.98;
          rightArmFwd = 0.46;
          rightArmYaw = -0.52;
          rightElbowBend = 1.38;
          rightElbowPitch = -0.14;
          autoHeadYaw = Math.sin(elapsed * 0.48 + ph) * 0.16;
          break;
        }

        case 'royal_poise': {
          // Würdevolle königliche Haltung
          hipsOffsetY = -0.01 + breath * 0.007;
          hipsYaw = -0.04;
          hipsRoll = 0.025;
          spineLean = -0.015 + breath * 0.014;
          leftArmDown = 1.04;
          leftArmFwd = 0.14;
          leftArmYaw = 0.32;
          leftElbowBend = 0.72;
          rightArmDown = 1.12;
          rightArmFwd = 0.22 + slowSway * 0.04;
          rightArmYaw = -0.18;
          rightElbowBend = 0.58;
          headPitch = -0.03;
          autoHeadYaw = Math.sin(elapsed * 0.36 + ph) * 0.15;
          break;
        }

        case 'priestess_serene': {
          // Ruhige, anmutige Haltung mit Lichtstab rechts & Hand nahe am Herzen
          hipsRoll = 0.035 * slowSway;
          spineLean = 0.01 + breath * 0.015;
          rightArmDown = 0.96;
          rightArmFwd = 0.36;
          rightArmYaw = -0.14;
          rightElbowBend = 0.84 + breath * 0.02;

          leftArmDown = 1.02;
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
    // 3. SPRUNG- ODER FLÜSSIGER LAUF- & SPRINT-ZYKLUS
    // -----------------------------------------------------------------------
    if (!isGrounded) {
      // Athletische Sprung-Pose
      hipsOffsetY = 0.03;
      hipsYaw = 0.08;
      hipsRoll = 0;
      spineLean = 0.14;
      spineYaw = -0.08;
      leftThighFwd = 0.48;
      leftKneeBack = 0.72;
      leftFootPitch = 0.28;
      rightThighFwd = -0.22;
      rightKneeBack = 0.42;
      rightFootPitch = 0.34;
      leftArmDown = 0.78;
      leftArmFwd = 0.44;
      leftElbowBend = 0.56;
      rightArmDown = 0.82;
      rightArmFwd = 0.28;
      rightElbowBend = 0.52;
      autoHeadYaw = 0;
    } else if (moveSpeedNormalized > 0.06) {
      // Flüssiges Gehen / Laufen / Sprinten mit echter Hüft- & Schulter-Gegenrotation,
      // deutlichem Kniehub, Abrollen der Füße & gegengleichem angewinkelten Armschwung!
      const m = Math.min(1, moveSpeedNormalized);
      const sprintFactor = Math.max(0, (m - 0.55) / 0.45);

      hipsOffsetY = -0.032 * m + Math.abs(s) * (0.048 + 0.022 * sprintFactor) * m;
      hipsShiftX = -s * 0.018 * m * f;
      hipsYaw = s * (0.14 + 0.08 * sprintFactor) * m;
      hipsRoll = -c * (0.055 + 0.025 * sprintFactor) * m;
      hipsPitch = 0.04 * m;

      // Schultern & Brustkorb drehen gegengleich zur Hüfte!
      spineLean = 0.08 * m + 0.14 * sprintFactor;
      chestLean = 0.04 * m + 0.06 * sprintFactor + breath * 0.015;
      spineYaw = -s * (0.21 + 0.11 * sprintFactor) * m;
      spineRoll = c * 0.045 * m;

      leftShoulderDrop = 0.065 + s * 0.04 * m;
      rightShoulderDrop = 0.065 - s * 0.04 * m;

      // Beine: deutliches Anheben der Knie & sauberes Abrollen der Füße
      const stride = (0.56 + 0.28 * sprintFactor) * m;
      leftThighFwd = s * stride + 0.08 * m;
      leftThighOut = 0.035;
      leftThighYaw = 0.02;
      leftKneeBack = (0.14 + Math.max(0, -c) * (0.86 + 0.24 * sprintFactor) + Math.max(0, s) * 0.18) * m;
      // Ferse setzt auf (Zehen hoch) bei Vorwärtsbewegung, Zehen drücken ab bei Rückschwung
      leftFootPitch = (-Math.max(0, s) * 0.22 + Math.max(0, -s) * (0.34 + 0.16 * sprintFactor)) * m;

      rightThighFwd = -s * stride + 0.08 * m;
      rightThighOut = 0.035;
      rightThighYaw = -0.02;
      rightKneeBack = (0.14 + Math.max(0, c) * (0.86 + 0.24 * sprintFactor) + Math.max(0, -s) * 0.18) * m;
      rightFootPitch = (-Math.max(0, -s) * 0.22 + Math.max(0, s) * (0.34 + 0.16 * sprintFactor)) * m;

      // Gegengleiches Schwingen der angewinkelten Arme
      const armSwing = (0.54 + 0.34 * sprintFactor) * m;
      leftArmDown = 1.15 - 0.09 * sprintFactor;
      leftArmFwd = -s * armSwing;
      leftArmYaw = 0.08 + Math.max(0, -s) * 0.14 * m;
      leftElbowBend = 0.34 + 0.48 * m + Math.max(0, -s) * 0.34 * m;

      if (hasSwordInHand) {
        rightArmDown = 1.04 - 0.06 * sprintFactor;
        rightArmFwd = -0.32 * m + s * 0.24 * m;
        rightArmYaw = -0.14;
        rightElbowBend = 0.38 + 0.14 * m;
      } else {
        rightArmDown = 1.15 - 0.09 * sprintFactor;
        rightArmFwd = s * armSwing;
        rightArmYaw = -0.08 - Math.max(0, s) * 0.14 * m;
        rightElbowBend = 0.34 + 0.48 * m + Math.max(0, s) * 0.34 * m;
      }

      autoHeadYaw = 0;
      headPitch = -0.06 * sprintFactor;
      headRoll = 0;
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
    // 5. DYNAMISCHE 3-HIT-SCHWERTKOMBO (Oberkörper-Drehung, Schulter-Ausholen, Ausfallschritt!)
    // -----------------------------------------------------------------------
    if (isAttacking) {
      const p = attackProgress;
      autoHeadYaw = 0;
      headRoll = 0;

      if (comboStep === 1) {
        // 1. Kraftvoller Diagonalhieb von rechts-oben nach links-unten mit Ausfallschritt links
        const wind = Math.min(1, p / 0.28);
        const slash = THREE.MathUtils.smoothstep(p, 0.24, 0.68);
        hipsOffsetY = THREE.MathUtils.lerp(-0.04, -0.11, slash);
        hipsYaw = THREE.MathUtils.lerp(-0.34 * wind, 0.44, slash);
        hipsRoll = THREE.MathUtils.lerp(-0.06 * wind, 0.08, slash);
        spineYaw = THREE.MathUtils.lerp(-0.62 * wind, 0.86, slash);
        spineLean = THREE.MathUtils.lerp(-0.06 * wind, 0.28, slash);
        chestLean = 0.08 * slash;

        // Spürbarer Ausfallschritt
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
        // 2. Schneller Rückhand-Hieb von links-unten nach rechts-oben mit Ausfallschritt rechts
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
        // 3. Wuchtiger Wirbel- & Überkopf-Abwärtsschlag mit tiefem Ausfallschritt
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
    // 7. SANFTES BLENDING ALLER HUMANOID-BONES
    // -----------------------------------------------------------------------
    const alpha = Math.min(1, dt * (isAttacking || enemyPose === 'attack' ? 24 : 13));

    if (this.hips) {
      this.hips.position.y = THREE.MathUtils.lerp(this.hips.position.y, this.restHipsY + hipsOffsetY, alpha);
      this.hips.position.x = THREE.MathUtils.lerp(this.hips.position.x, this.restHipsX + hipsShiftX, alpha);
      this.lerpRot(this.hips, f * hipsPitch, hipsYaw, f * hipsRoll, alpha);
    }

    this.lerpRot(this.spine, f * spineLean, spineYaw * 0.55, f * spineRoll, alpha);
    this.lerpRot(this.chest, f * chestLean, spineYaw * 0.35, f * spineRoll * 0.5, alpha);
    this.lerpRot(this.upperChest, f * chestLean * 0.65, spineYaw * 0.15, 0, alpha);

    // Schultern
    this.lerpRot(this.leftShoulder, 0, 0, -f * leftShoulderDrop, alpha);
    this.lerpRot(this.rightShoulder, 0, 0, f * rightShoulderDrop, alpha);

    // Kopf & Hals (dezentes Umschauen oder sanftes Hinwenden zum Spieler)
    const targetHeadYaw = Math.abs(headLookYaw) > 0.01 ? headLookYaw : autoHeadYaw;
    const clampedHeadYaw = THREE.MathUtils.clamp(targetHeadYaw, -0.58, 0.58);
    const headAlpha = Math.min(1, dt * 7);
    this.lerpRot(this.neck, f * headPitch * 0.35, clampedHeadYaw * 0.36, f * headRoll * 0.3, headAlpha);
    this.lerpRot(this.head, f * headPitch * 0.65, clampedHeadYaw * 0.64, f * headRoll * 0.7, headAlpha);

    // Beine, Knie & abrollende Füße
    this.lerpRot(this.leftUpperLeg, -f * leftThighFwd, leftThighYaw, -f * leftThighOut, alpha);
    this.lerpRot(this.leftLowerLeg, f * leftKneeBack, 0, 0, alpha);
    this.lerpRot(this.leftFoot, f * leftFootPitch, 0, 0, alpha);

    this.lerpRot(this.rightUpperLeg, -f * rightThighFwd, rightThighYaw, f * rightThighOut, alpha);
    this.lerpRot(this.rightLowerLeg, f * rightKneeBack, 0, 0, alpha);
    this.lerpRot(this.rightFoot, f * rightFootPitch, 0, 0, alpha);

    // Arme, Ellenbogen & Hände
    this.lerpRot(this.leftUpperArm, -f * leftArmFwd, leftArmYaw, -f * leftArmDown, alpha);
    this.lerpRot(this.leftLowerArm, -f * leftElbowPitch, f * leftElbowBend, 0, alpha);
    this.lerpRot(this.leftHand, 0, 0, -f * leftWristRoll, alpha);

    this.lerpRot(this.rightUpperArm, -f * rightArmFwd, rightArmYaw, f * rightArmDown, alpha);
    this.lerpRot(this.rightLowerArm, -f * rightElbowPitch, -f * rightElbowBend, 0, alpha);
    this.lerpRot(this.rightHand, 0, 0, f * rightWristRoll, alpha);

    // Lebendiges Blinzeln & VRM Humanoid/SpringBone Update
    this.updateBlink(dt);
    if (skipSpringUpdate) {
      this.vrm.humanoid?.update();
      this.vrm.expressionManager?.update();
    } else {
      this.vrm.update(Math.min(0.05, dt));
    }
  }
}

// ---------------------------------------------------------------------------
// Zentraler VRM-Lader für Spieler (athletische Statur!), alle NPCs & Gegner
// ---------------------------------------------------------------------------

export interface VRMLoadOptions {
  targetHeight?: number;
  clothingTintHex?: number;
  hairTintHex?: number;
  athleticBuild?: boolean;
}

export interface VRMCharacterRig {
  vrm: VRM;
  wrapper: THREE.Group;
  animator: VRMHumanoidAnimator;
  scaleFactor: number;
  bodyMaterials: THREE.Material[];
  attachToRawBone: (boneName: VRMHumanBoneName, obj: THREE.Object3D) => void;
  attachToRightHand: (obj: THREE.Object3D) => void;
  attachToLeftHand: (obj: THREE.Object3D) => void;
  attachToHips: (obj: THREE.Object3D) => void;
  attachToHead: (obj: THREE.Object3D) => void;
  attachToUpperChest: (obj: THREE.Object3D) => void;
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
    const shaded = tint.clone().multiplyScalar(0.68);
    anyMat.shadeColorFactor.lerp(shaded, mixStrength);
  }
}

function setupVRMInstance(vrm: VRM, options: VRMLoadOptions = {}): VRMCharacterRig {
  const { targetHeight = 1.78, clothingTintHex, hairTintHex, athleticBuild = false } = options;

  // VRM 0.x (VRoid Studio) schaut standardmäßig nach -Z -> auf +Z drehen!
  VRMUtils.rotateVRM0(vrm);

  const wrapper = new THREE.Group();
  wrapper.add(vrm.scene);

  // Alle Meshes für Schatten & Frustum-Sicherheit konfigurieren + optionale Kleidungs-/Haar-Varianten
  const bodyMaterials: THREE.Material[] = [];
  const clothTint = clothingTintHex !== undefined ? new THREE.Color(clothingTintHex) : null;
  const hairTint = hairTintHex !== undefined ? new THREE.Color(hairTintHex) : null;

  vrm.scene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        bodyMaterials.push(m);
        if (clothTint && /tops|bottoms|coat|cloth|onepiece|skirt|jacket|hoodie|uniform|shirt/i.test(m.name)) {
          tintMToonMaterial(m, clothTint, 0.58);
        }
        if (hairTint && /hair/i.test(m.name)) {
          tintMToonMaterial(m, hairTint, 0.56);
        }
      }
    }
  });

  // Athletischere / breitere & muskulösere Ritter-Knappen-Statur über VRM-Raw-Bones!
  if (athleticBuild && vrm.humanoid) {
    const raw = (n: VRMHumanBoneName) => vrm.humanoid.getRawBoneNode(n);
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

    if (chest) {
      chest.scale.set(1.11, 1.02, 1.09);
      compNeckX *= 1.11;
      compNeckY *= 1.02;
      compNeckZ *= 1.09;
    }
    if (upperChest && upperChest !== chest) {
      upperChest.scale.set(1.06, 1.01, 1.05);
      compNeckX *= 1.06;
      compNeckY *= 1.01;
      compNeckZ *= 1.05;
    }
    // Kopf & Hals exakt rückkompensieren, damit Gesicht und Proportionen knackig bleiben!
    if (neck) {
      neck.scale.set(1 / compNeckX, 1 / compNeckY, 1 / compNeckZ);
    }
    // Kräftigere Oberarme, Unterarme & Beine (in T-Pose läuft der Arm entlang X -> Y/Z = Umfang!)
    if (lUA) lUA.scale.set(1.04, 1.13, 1.13);
    if (rUA) rUA.scale.set(1.04, 1.13, 1.13);
    if (lLA) lLA.scale.set(1.02, 1.08, 1.08);
    if (rLA) rLA.scale.set(1.02, 1.08, 1.08);
    if (lHand) lHand.scale.set(1 / (compNeckX * 1.06), 1 / (compNeckY * 1.18), 1 / (compNeckZ * 1.18));
    if (rHand) rHand.scale.set(1 / (compNeckX * 1.06), 1 / (compNeckY * 1.18), 1 / (compNeckZ * 1.18));
    if (lUL) lUL.scale.set(1.09, 1.0, 1.09);
    if (rUL) rUL.scale.set(1.09, 1.0, 1.09);
  }

  // Exakte proportionale Skalierung auf targetHeight & Fußsohlen exakt auf y = 0
  vrm.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const size = new THREE.Vector3();
  box.getSize(size);
  const scaleFactor = size.y > 0.1 ? targetHeight / size.y : 1.0;

  vrm.scene.scale.setScalar(scaleFactor);
  vrm.scene.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(vrm.scene);
  const center = new THREE.Vector3();
  scaledBox.getCenter(center);

  vrm.scene.position.x -= center.x;
  vrm.scene.position.z -= center.z;
  vrm.scene.position.y -= scaledBox.min.y;

  const animator = new VRMHumanoidAnimator(vrm);

  const tmpWorldScale = new THREE.Vector3();
  const attachToRawBone = (boneName: VRMHumanBoneName, obj: THREE.Object3D) => {
    const bone = vrm.humanoid?.getRawBoneNode(boneName);
    if (bone) {
      vrm.scene.updateMatrixWorld(true);
      bone.getWorldScale(tmpWorldScale);
      obj.scale.set(
        tmpWorldScale.x > 0.01 ? 1 / tmpWorldScale.x : 1 / scaleFactor,
        tmpWorldScale.y > 0.01 ? 1 / tmpWorldScale.y : 1 / scaleFactor,
        tmpWorldScale.z > 0.01 ? 1 / tmpWorldScale.z : 1 / scaleFactor
      );
      bone.add(obj);
    } else {
      wrapper.add(obj);
    }
  };

  return {
    vrm,
    wrapper,
    animator,
    scaleFactor,
    bodyMaterials,
    attachToRawBone,
    attachToRightHand: (obj) => attachToRawBone(VRMHumanBoneName.RightHand, obj),
    attachToLeftHand: (obj) => attachToRawBone(VRMHumanBoneName.LeftHand, obj),
    attachToHips: (obj) => attachToRawBone(VRMHumanBoneName.Hips, obj),
    attachToHead: (obj) => attachToRawBone(VRMHumanBoneName.Head, obj),
    attachToUpperChest: (obj) =>
      attachToRawBone(
        vrm.humanoid?.getRawBoneNode(VRMHumanBoneName.UpperChest)
          ? VRMHumanBoneName.UpperChest
          : VRMHumanBoneName.Chest,
        obj
      ),
    dispose: () => {
      VRMUtils.deepDispose(vrm.scene);
    },
  };
}

export async function loadVRMCharacterFromUrl(
  relativeUrl: string,
  options: VRMLoadOptions = {}
): Promise<VRMCharacterRig | null> {
  return enqueueBackgroundVRM(async () => {
    const url = resolveAssetUrl(relativeUrl);
    const buffer = await fetchVRMArrayBuffer(url);
    return parseVRMCharacterBuffer(buffer, options);
  });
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
// 3D-Ausrüstung für den armen Ritter-Knappen ("arm, aber cool" — OHNE Leucht-Aura!):
// Zerkratzte Eisen-Schulterschützer, ausgefranster wehender Reiseumhang,
// Stoffwickel-Bänder an den Unterarmen, abgetragene Ledertasche & Schwertscheide
// ---------------------------------------------------------------------------

interface SquireCloakController {
  update: (dt: number, elapsed: number, moveSpeedNormalized: number, isAttacking: boolean, isGrounded: boolean) => void;
}

function createScratchedIronTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#787e8a');
  grad.addColorStop(0.5, '#595f6b');
  grad.addColorStop(1, '#444954');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Kampf-Kratzer & leichte Rost-/Abnutzungsspuren
  for (let i = 0; i < 42; i++) {
    const x = (i * 53) % 236;
    const y = (i * 89) % 236;
    const len = 14 + (i % 5) * 9;
    const ang = ((i % 7) - 3) * 0.25;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(218, 224, 236, 0.52)' : 'rgba(28, 30, 36, 0.55)';
    ctx.lineWidth = i % 4 === 0 ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(34, 36, 44, 0.85)';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 248, 248);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFrayedCloakTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#322f38');
  grad.addColorStop(0.65, '#29262f');
  grad.addColorStop(1, '#201d24');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);

  // Grobe Webstruktur & Wetterflecken
  for (let i = 0; i < 650; i++) {
    const x = (i * 73) % 256;
    const y = (i * 131) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(72, 68, 82, 0.16)' : 'rgba(18, 16, 22, 0.22)';
    ctx.fillRect(x, y, 10, 2);
  }
  // Geflickter Stoffflicken am unteren Umhang
  ctx.fillStyle = '#3c373d';
  ctx.fillRect(154, 352, 54, 48);
  ctx.strokeStyle = '#9c8b74';
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(154, 352, 54, 48);
  ctx.setLineDash([]);

  // Abgetragener dunkler Saum & kleine Ausfransungen am unteren Rand
  for (let x = 0; x < 256; x += 9) {
    const h = 12 + ((x * 17) % 26);
    ctx.fillStyle = 'rgba(16, 14, 19, 0.55)';
    ctx.fillRect(x, 512 - h, 4, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function attachSquireGearToVRM(rig: VRMCharacterRig): SquireCloakController {
  const isVRM0 = rig.vrm.meta?.metaVersion === '0';
  const f = isVRM0 ? -1 : 1; // VRM0: forward=-Z, back=+Z, left=-X, right=+X

  const outlineMat = createOutlineMaterial(0x18151d);
  const ironTex = createScratchedIronTexture();
  const ironArmorMat = createAnimeToonMaterial({
    map: ironTex,
    roughness: 0.44,
    rimColor: 0xffe8c4,
    rimStrength: 0.42,
  });
  const leatherMat = createAnimeToonMaterial({
    color: 0x5c3923,
    roughness: 0.82,
    rimColor: 0xffe4be,
    rimStrength: 0.22,
  });
  const wrapMat = createAnimeToonMaterial({
    color: 0x998772,
    roughness: 0.88,
    rimColor: 0xfff0d4,
    rimStrength: 0.18,
  });
  const cloakTex = createFrayedCloakTexture();
  const cloakMat = createAnimeToonMaterial({
    map: cloakTex,
    roughness: 0.9,
    rimColor: 0xd8d0c4,
    rimStrength: 0.24,
    side: THREE.DoubleSide,
  });
  const mantleMat = createAnimeToonMaterial({
    color: 0x2c2932,
    roughness: 0.88,
    rimColor: 0xdad2c8,
    rimStrength: 0.22,
  });

  // -------------------------------------------------------------------------
  // 1. ZERKRATZTE EISEN-SCHULTERSCHÜTZER (LeftUpperArm & RightUpperArm)
  // -------------------------------------------------------------------------
  const buildPauldron = (isLeft: boolean): THREE.Group => {
    const g = new THREE.Group();
    const xDir = isLeft ? f : -f; // Richtung entlang des Arms nach außen

    // Haupt-Eisenplatte (gewölbte Schale über der Schulterkappe)
    const shellGeo = new THREE.SphereGeometry(0.105, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
    const shell = new THREE.Mesh(shellGeo, ironArmorMat);
    shell.scale.set(1.18, 0.72, 1.06);
    shell.position.set(xDir * 0.045, 0.022, 0);
    shell.rotation.z = isLeft ? f * 0.28 : -f * 0.28;
    shell.castShadow = true;
    const shellOut = new THREE.Mesh(shellGeo, outlineMat);
    shellOut.scale.setScalar(1.045);
    shell.add(shellOut);
    g.add(shell);

    // Zweite, überlappende untere Eisen-Lamelle (typische Knappen-/Söldner-Rüstung)
    const lameGeo = new THREE.SphereGeometry(0.098, 12, 8, 0, Math.PI * 2, Math.PI * 0.26, Math.PI * 0.34);
    const lame = new THREE.Mesh(lameGeo, ironArmorMat);
    lame.scale.set(1.15, 0.78, 1.04);
    lame.position.set(xDir * 0.095, -0.008, 0);
    lame.rotation.z = isLeft ? f * 0.44 : -f * 0.44;
    lame.castShadow = true;
    g.add(lame);

    // Lederriemen + Nieten
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.011, 6, 14), leatherMat);
    strap.rotation.y = Math.PI / 2;
    strap.position.set(xDir * 0.08, -0.015, 0);
    g.add(strap);

    for (const rz of [-0.055, 0.055]) {
      const rivet = new THREE.Mesh(new THREE.SphereGeometry(0.01, 6, 6), ironArmorMat);
      rivet.position.set(xDir * 0.06, 0.052, rz);
      g.add(rivet);
    }
    return g;
  };

  rig.attachToRawBone(VRMHumanBoneName.LeftUpperArm, buildPauldron(true));
  rig.attachToRawBone(VRMHumanBoneName.RightUpperArm, buildPauldron(false));

  // -------------------------------------------------------------------------
  // 2. 3D-STOFFWICKEL-MANSCHETTEN & LEDERBAND AN DEN UNTERARMEN
  // -------------------------------------------------------------------------
  const buildForearmWrap = (isLeft: boolean): THREE.Group => {
    const g = new THREE.Group();
    const xDir = isLeft ? f : -f;
    const wrapGeo = new THREE.CylinderGeometry(0.047, 0.053, 0.14, 12, 1, true);
    wrapGeo.rotateZ(Math.PI / 2);
    const wrap = new THREE.Mesh(wrapGeo, wrapMat);
    wrap.position.set(xDir * 0.145, 0, 0);
    wrap.castShadow = true;
    g.add(wrap);

    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.054, 0.009, 6, 12), leatherMat);
    tie.rotation.y = Math.PI / 2;
    tie.position.set(xDir * 0.082, 0, 0);
    g.add(tie);
    return g;
  };

  rig.attachToRawBone(VRMHumanBoneName.LeftLowerArm, buildForearmWrap(true));
  rig.attachToRawBone(VRMHumanBoneName.RightLowerArm, buildForearmWrap(false));

  // -------------------------------------------------------------------------
  // 3. ABGETRAGENE LEDERTASCHE & SCHWERTSCHEIDE AN DER HÜFTE
  // -------------------------------------------------------------------------
  const hipProps = new THREE.Group();

  // Kleine abgenutzte Reisetasche an der rechten Hüfte
  const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.11, 0.115), leatherMat);
  pouch.position.set(-f * 0.175, -0.02, -f * 0.02);
  pouch.rotation.z = -f * 0.08;
  pouch.castShadow = true;
  const pouchFlap = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.05, 0.12), leatherMat);
  pouchFlap.position.set(-f * 0.18, 0.025, -f * 0.02);
  const pouchBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.026, 0.026), ironArmorMat);
  pouchBuckle.position.set(-f * 0.215, 0.01, -f * 0.02);
  hipProps.add(pouch, pouchFlap, pouchBuckle);

  // Schlichte Leder-Schwertscheide an der linken Hüfte (bleibt sichtbar, wenn das Schwert gezogen wird!)
  const scabbard = new THREE.Group();
  scabbard.position.set(f * 0.185, -0.04, -f * 0.045);
  scabbard.rotation.set(isVRM0 ? Math.PI * 0.68 : -Math.PI * 0.68, 0.14, isVRM0 ? -0.2 : 0.2);
  const scabbardBody = new THREE.Mesh(
    createSmoothedLoftGeometry(
      [
        { y: 0.08, rx: 0.044, rz: 0.019 },
        { y: 0.65, rx: 0.039, rz: 0.017 },
        { y: 1.08, rx: 0.024, rz: 0.013 },
      ],
      8
    ),
    leatherMat
  );
  scabbardBody.castShadow = true;
  const chape = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.025, 0.12, 8), ironArmorMat);
  chape.position.y = 1.06;
  const locket = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.07, 8), ironArmorMat);
  locket.scale.set(1, 1, 0.48);
  locket.position.y = 0.11;
  scabbard.add(scabbardBody, chape, locket);
  hipProps.add(scabbard);

  rig.attachToHips(hipProps);

  // -------------------------------------------------------------------------
  // 4. AUSGEFRANSTER DUNKLER REISEUMHANG + SCHULTERKRAGEN (WEHT BEIM LAUFEN!)
  // -------------------------------------------------------------------------
  const cloakAnchor = new THREE.Group();
  cloakAnchor.position.set(0, 0.125, -f * 0.01);

  // Schulterkragen / Mantel-Überwurf (deckt den Halsübergang sauber & mittelalterlich ab)
  const cowlGeo = new THREE.TorusGeometry(0.118, 0.036, 8, 18);
  cowlGeo.rotateX(Math.PI / 2);
  const cowl = new THREE.Mesh(cowlGeo, mantleMat);
  cowl.scale.set(1.22, 0.92, 1.06);
  cowl.position.set(0, 0.005, -f * 0.008);
  cowl.castShadow = true;
  cloakAnchor.add(cowl);

  // Eiserne Mantel-Fibel (Verschluss-Spange vorne an der Schulter)
  const clasp = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.014, 8), ironArmorMat);
  clasp.rotation.x = Math.PI / 2;
  clasp.position.set(f * 0.07, -0.015, f * 0.115);
  cloakAnchor.add(clasp);

  // Dynamisch wehende Umhang-Fläche mit ausgefranstem Saum (hängt vom Rücken nach unten!)
  const cloakPivot = new THREE.Group();
  cloakPivot.position.set(0, -0.01, -f * 0.11);
  cloakAnchor.add(cloakPivot);

  const segX = 8;
  const segY = 10;
  const cloakGeo = new THREE.PlaneGeometry(0.56, 1.04, segX, segY);
  const posAttr = cloakGeo.attributes.position as THREE.BufferAttribute;
  const basePositions = new Float32Array(posAttr.array.length);

  for (let i = 0; i < posAttr.count; i++) {
    const px = posAttr.getX(i); // -0.28 .. +0.28
    const py = posAttr.getY(i); // +0.52 (oben) .. -0.52 (unten)
    const t = THREE.MathUtils.clamp((0.52 - py) / 1.04, 0, 1); // 0 = Schulter, 1 = Saum

    // Nach unten hin sanft weiter + leicht nach hinten gewölbt, damit nichts in den Rücken clippt!
    const flare = 0.72 + t * 0.56;
    const x = px * flare;
    const uNorm = px / 0.28; // -1 .. +1
    // Ausgefranster, leicht zerschlissener unterer Saum
    const fray = t > 0.85 ? Math.sin(uNorm * 9.5) * 0.036 + Math.cos(uNorm * 15.0) * 0.022 : 0;
    const y = -t * 1.04 + fray;
    // Sanfte Mantel-Rundung um den Rücken + natürliche Auswärts-Krümmung
    const curveBack = -f * (0.04 + (1 - uNorm * uNorm) * 0.055 + t * 0.065);

    posAttr.setXYZ(i, x, y, curveBack);
    basePositions[i * 3] = x;
    basePositions[i * 3 + 1] = y;
    basePositions[i * 3 + 2] = curveBack;
  }
  cloakGeo.computeVertexNormals();

  const cloakMesh = new THREE.Mesh(cloakGeo, cloakMat);
  cloakMesh.castShadow = true;
  cloakMesh.receiveShadow = true;
  cloakPivot.add(cloakMesh);

  rig.attachToUpperChest(cloakAnchor);

  let currentLift = 0.08;

  return {
    update: (dt, elapsed, moveSpeedNormalized, isAttacking, isGrounded) => {
      // Umhang weht beim Laufen/Sprinten/Springen dynamisch nach HINTEN (niemals in den Rücken!)
      const targetLift =
        0.09 +
        moveSpeedNormalized * 0.52 +
        (isAttacking ? 0.28 : 0) +
        (!isGrounded ? 0.22 : 0) +
        Math.sin(elapsed * 2.4) * 0.035;
      currentLift = THREE.MathUtils.lerp(currentLift, targetLift, Math.min(1, dt * 8));
      // f * currentLift -> VRM0 (-1): negative X-Rotation schwingt -Y nach +Z (HINTEN); VRM1 (+1): nach -Z (HINTEN)
      cloakPivot.rotation.x = f * Math.max(0.08, currentLift);

      // Lebendige Stoff-Wellen in den unteren Umhang-Vertices
      const waveAmp = 0.022 + moveSpeedNormalized * 0.065 + (isAttacking ? 0.04 : 0);
      const waveFreq = 3.2 + moveSpeedNormalized * 5.8;
      for (let i = 0; i < posAttr.count; i++) {
        const bx = basePositions[i * 3];
        const by = basePositions[i * 3 + 1];
        const bz = basePositions[i * 3 + 2];
        const t = THREE.MathUtils.clamp(-by / 1.04, 0, 1);
        const w = t * t;
        const ripple = Math.sin(elapsed * waveFreq - t * 4.5 + bx * 5.2) * waveAmp * w;
        const swayX = Math.cos(elapsed * (waveFreq * 0.65) - t * 3.0) * (waveAmp * 0.45) * w;
        posAttr.setXYZ(i, bx + swayX, by, bz - f * Math.max(-0.015, ripple));
      }
      posAttr.needsUpdate = true;
    },
  };
}

// ---------------------------------------------------------------------------
// Schlichtes, leicht schartiges Eisenschwert (ohne permanente Leucht-Aura)
// ---------------------------------------------------------------------------

export function createPlainIronSword(): {
  group: THREE.Group;
  baseMarker: THREE.Object3D;
  tipMarker: THREE.Object3D;
} {
  const group = new THREE.Group();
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
  group.add(new THREE.Mesh(gripGeo, gripMat));

  const guardGeo = createSmoothedLoftGeometry(
    [
      { y: 0.06, rx: 0.135, rz: 0.022 },
      { y: 0.09, rx: 0.145, rz: 0.025 },
      { y: 0.11, rx: 0.115, rz: 0.019 },
    ],
    10
  );
  const guard = new THREE.Mesh(guardGeo, ironMat);
  guard.castShadow = true;
  group.add(guard);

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
  blade.castShadow = true;
  const bladeOut = new THREE.Mesh(bladeGeo, outlineMat);
  bladeOut.scale.setScalar(1.045);
  blade.add(bladeOut);
  group.add(blade);

  const baseMarker = new THREE.Object3D();
  baseMarker.position.set(0, 0.18, 0);
  group.add(baseMarker);

  const tipMarker = new THREE.Object3D();
  tipMarker.position.set(0, 1.16, 0);
  group.add(tipMarker);

  return { group, baseMarker, tipMarker };
}

// ---------------------------------------------------------------------------
// Spieler-Charakter-Controller (Größerer, athletischer Ritter-Knappe + Drag & Drop!)
// ---------------------------------------------------------------------------

interface GenericBoneRig {
  spine?: THREE.Bone;
  leftUpperArm?: THREE.Bone;
  rightUpperArm?: THREE.Bone;
  leftForeArm?: THREE.Bone;
  rightForeArm?: THREE.Bone;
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
  isGrounded: boolean;
  verticalVelocity: number;
  actionState: CharacterActionState;
  attackProgress: number;
  comboStep: number;
  isShadowAiming: boolean;
  hasAmbushBuff: boolean;
}

export class PlayerCharacterController {
  public readonly root = new THREE.Group();
  public modelSource: CharacterModelSource = 'loading';
  public modelName = 'Lädt Ritter-Knappen...';
  public animationMode: AnimationMode = 'vrm';

  private visualRoot = new THREE.Group();
  private vrmRig: VRMCharacterRig | null = null;
  private squireCloak: SquireCloakController | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private clipActions: {
    idle?: THREE.AnimationAction;
    run?: THREE.AnimationAction;
    attack?: THREE.AnimationAction;
    fallbackFirst?: THREE.AnimationAction;
  } = {};
  private currentClipAction: THREE.AnimationAction | null = null;
  private genericBoneRig: GenericBoneRig | null = null;

  private swordGroup: THREE.Group | null = null;
  private swordInHand = false;
  private combatStanceTimer = 0;

  // Schwert-Trail
  private trailMesh: THREE.Mesh | null = null;
  private trailMaterial: THREE.MeshBasicMaterial | null = null;
  private readonly trailSegments = 16;
  private trailHistory: { base: THREE.Vector3; tip: THREE.Vector3 }[] = [];
  private trailActive = false;
  private trailFade = 0;

  private bladeBaseMarker = new THREE.Object3D();
  private bladeTipMarker = new THREE.Object3D();
  private tmpBase = new THREE.Vector3();
  private tmpTip = new THREE.Vector3();
  private walkCycle = 0;

  constructor(scene: THREE.Scene) {
    this.root.name = 'PlayerRoot';
    this.root.add(this.visualRoot);
    this.createSwordTrail(scene);
  }

  public async initialize(): Promise<CharacterModelSource> {
    const gen = activeLoadGeneration;
    try {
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
        // Kael ist ca. 1.07x größer (1.91m) und athletischer/breiter gebaut als normale Bürger!
        this.vrmRig = setupVRMInstance(vrm, {
          targetHeight: isCustom ? 1.84 : 1.91,
          athleticBuild: !isCustom,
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
        this.bladeBaseMarker = sword.baseMarker;
        this.bladeTipMarker = sword.tipMarker;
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
    this.currentClipAction = null;
    this.genericBoneRig = null;
    this.swordGroup = null;
    this.swordInHand = false;
    this.visualRoot.clear();
  }

  private attachSwordToHip(): void {
    if (!this.vrmRig || !this.swordGroup) return;
    this.vrmRig.attachToHips(this.swordGroup);
    const isVRM0 = this.vrmRig.vrm.meta?.metaVersion === '0';
    this.swordGroup.position.set(isVRM0 ? -0.185 : 0.185, -0.04, isVRM0 ? 0.045 : -0.045);
    this.swordGroup.rotation.set(isVRM0 ? Math.PI * 0.68 : -Math.PI * 0.68, 0.14, isVRM0 ? -0.2 : 0.2);
    this.swordInHand = false;
  }

  private attachSwordToHand(): void {
    if (!this.vrmRig || !this.swordGroup) return;
    this.vrmRig.attachToRightHand(this.swordGroup);
    const isVRM0 = this.vrmRig.vrm.meta?.metaVersion === '0';
    this.swordGroup.position.set(isVRM0 ? 0.045 : -0.045, -0.01, 0.01);
    this.swordGroup.rotation.set(isVRM0 ? -Math.PI * 0.5 : Math.PI * 0.5, 0, isVRM0 ? -Math.PI * 0.1 : Math.PI * 0.1);
    this.swordInHand = true;
  }

  private setupGenericGLB(gltf: GLTF, label: string, isCustom: boolean): void {
    const model = gltf.scene;
    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;

        const convert = (oldMat: THREE.Material): THREE.MeshToonMaterial => {
          const std = oldMat as THREE.MeshStandardMaterial;
          return createAnimeToonMaterial({
            color: std.map ? 0xffffff : std.color ?? 0xd4d4d8,
            map: std.map ?? null,
            normalMap: std.normalMap ?? null,
            rimColor: 0xffe4b8,
            rimStrength: 0.36,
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
    const scale = size.y > 0.01 ? 1.88 / size.y : 1.0;
    model.scale.setScalar(scale);
    model.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(model);
    const center = new THREE.Vector3();
    scaledBox.getCenter(center);
    model.position.set(-center.x, -scaledBox.min.y, -center.z);

    this.visualRoot.add(model);
    this.modelSource = isCustom ? 'custom' : 'glb';
    this.modelName = label;

    if (gltf.animations && gltf.animations.length > 0) {
      this.animationMode = 'clips';
      this.mixer = new THREE.AnimationMixer(model);
      for (const clip of gltf.animations) {
        const lower = clip.name.toLowerCase();
        if (!this.clipActions.idle && /idle|stand|breath|wait/.test(lower)) this.clipActions.idle = this.mixer.clipAction(clip);
        else if (!this.clipActions.run && /run|walk|jog|move|sprint/.test(lower)) this.clipActions.run = this.mixer.clipAction(clip);
        else if (!this.clipActions.attack && /attack|slash|swing|sword|hit|combo/.test(lower)) this.clipActions.attack = this.mixer.clipAction(clip);
      }
      this.clipActions.fallbackFirst = this.mixer.clipAction(gltf.animations[0]);
      const startAction = this.clipActions.idle ?? this.clipActions.fallbackFirst;
      startAction.play();
      this.currentClipAction = startAction;
    } else {
      const bones: THREE.Bone[] = [];
      model.traverse((o) => {
        if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone);
      });
      if (bones.length > 0) {
        const find = (re: RegExp) => bones.find((b) => re.test(b.name));
        const rig: GenericBoneRig = {
          spine: find(/spine(?!2)|waist/i),
          leftUpperArm: find(/(left|l[._-]).*(upper.?arm|arm$)/i),
          rightUpperArm: find(/(right|r[._-]).*(upper.?arm|arm$)/i),
          leftForeArm: find(/(left|l[._-]).*(fore.?arm|lower.?arm)/i),
          rightForeArm: find(/(right|r[._-]).*(fore.?arm|lower.?arm)/i),
          rightHand: find(/(right|r[._-]).*hand/i),
          leftThigh: find(/(left|l[._-]).*(up.?leg|thigh)/i),
          rightThigh: find(/(right|r[._-]).*(up.?leg|thigh)/i),
          leftShin: find(/(left|l[._-]).*(leg$|shin|calf)/i),
          rightShin: find(/(right|r[._-]).*(leg$|shin|calf)/i),
          restRotations: new Map(),
        };
        if (rig.leftUpperArm) rig.leftUpperArm.rotation.z -= 1.18;
        if (rig.rightUpperArm) rig.rightUpperArm.rotation.z += 1.18;
        for (const b of bones) rig.restRotations.set(b, b.rotation.clone());
        this.genericBoneRig = rig;
        this.animationMode = 'bones';
      } else {
        this.animationMode = 'procedural';
      }
    }

    const sword = createPlainIronSword();
    this.swordGroup = sword.group;
    this.bladeBaseMarker = sword.baseMarker;
    this.bladeTipMarker = sword.tipMarker;
    if (this.genericBoneRig?.rightHand) {
      this.swordGroup.scale.setScalar(1 / scale);
      this.genericBoneRig.rightHand.add(this.swordGroup);
    } else {
      this.swordGroup.position.set(0.32, 0.92, 0.22);
      this.visualRoot.add(this.swordGroup);
    }
  }

  // -------------------------------------------------------------------------
  // Schwert-Trail
  // -------------------------------------------------------------------------

  private createSwordTrail(scene: THREE.Scene): void {
    const vertexCount = this.trailSegments * 2;
    const positions = new Float32Array(vertexCount * 3);
    const colors = new Float32Array(vertexCount * 3);
    const indices: number[] = [];
    for (let i = 0; i < this.trailSegments - 1; i++) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);

    this.trailMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.trailMesh = new THREE.Mesh(geo, this.trailMaterial);
    this.trailMesh.frustumCulled = false;
    this.trailMesh.renderOrder = 6;
    scene.add(this.trailMesh);
  }

  public resetTrail(): void {
    this.trailHistory.length = 0;
    this.trailActive = false;
    this.trailFade = 0;
    if (this.trailMaterial) this.trailMaterial.opacity = 0;
  }

  private updateSwordTrail(dt: number, isAttacking: boolean, comboStep: number, hasAmbushBuff: boolean): void {
    if (!this.trailMesh || !this.trailMaterial) return;
    this.root.updateMatrixWorld(true);
    this.bladeBaseMarker.getWorldPosition(this.tmpBase);
    this.bladeTipMarker.getWorldPosition(this.tmpTip);

    if (isAttacking) {
      this.trailActive = true;
      this.trailFade = 1.0;
      this.trailHistory.unshift({ base: this.tmpBase.clone(), tip: this.tmpTip.clone() });
      if (this.trailHistory.length > this.trailSegments) this.trailHistory.pop();
    } else if (this.trailActive) {
      this.trailFade = Math.max(0, this.trailFade - dt * 6.8);
      if (this.trailFade <= 0.01) {
        this.trailActive = false;
        this.trailHistory.length = 0;
      }
    }

    if (this.trailHistory.length < 2) {
      this.trailMaterial.opacity = 0;
      return;
    }

    const posAttr = this.trailMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = this.trailMesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const tipColor = hasAmbushBuff
      ? new THREE.Color(1.45, 0.55, 2.15)
      : comboStep === 3
        ? new THREE.Color(1.55, 1.48, 1.32)
        : new THREE.Color(1.28, 1.36, 1.52);
    const baseColor = hasAmbushBuff ? new THREE.Color(0.28, 0.1, 0.55) : new THREE.Color(0.35, 0.4, 0.5);

    const last = this.trailHistory[this.trailHistory.length - 1];
    for (let i = 0; i < this.trailSegments; i++) {
      const sample = this.trailHistory[i] ?? last;
      const t = 1 - i / (this.trailSegments - 1);
      const fade = t * t * this.trailFade;
      posAttr.setXYZ(i * 2, sample.base.x, sample.base.y, sample.base.z);
      posAttr.setXYZ(i * 2 + 1, sample.tip.x, sample.tip.y, sample.tip.z);
      colAttr.setXYZ(i * 2, baseColor.r * fade * 0.4, baseColor.g * fade * 0.4, baseColor.b * fade * 0.4);
      colAttr.setXYZ(i * 2 + 1, tipColor.r * fade, tipColor.g * fade, tipColor.b * fade);
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.trailMaterial.opacity = 0.78 * this.trailFade;
  }

  // -------------------------------------------------------------------------
  // Haupt-Update-Loop
  // -------------------------------------------------------------------------

  public update(params: CharacterUpdateParams): void {
    const { dt, elapsed, moveSpeedNormalized, isGrounded, actionState, attackProgress, comboStep, isShadowAiming, hasAmbushBuff } =
      params;

    const isAttacking = actionState === 'attack1' || actionState === 'attack2' || actionState === 'attack3';

    if (this.vrmRig) {
      if (isAttacking || hasAmbushBuff) {
        this.combatStanceTimer = 2.8;
        if (!this.swordInHand) this.attachSwordToHand();
      } else if (this.combatStanceTimer > 0) {
        this.combatStanceTimer = Math.max(0, this.combatStanceTimer - dt);
        if (this.combatStanceTimer <= 0 && this.swordInHand) {
          this.attachSwordToHip();
        }
      }

      // Bei Kombo 3 (Wirbelschlag) ganze Figur dynamisch wirbeln
      if (isAttacking && comboStep === 3) {
        const spin = THREE.MathUtils.smoothstep(attackProgress, 0.06, 0.58) * Math.PI * 2;
        this.visualRoot.rotation.y = spin;
      } else {
        this.visualRoot.rotation.y = THREE.MathUtils.lerp(this.visualRoot.rotation.y, 0, Math.min(1, dt * 16));
      }

      this.vrmRig.animator.update({
        dt,
        elapsed,
        moveSpeedNormalized,
        isGrounded,
        verticalVelocity: params.verticalVelocity,
        actionState,
        attackProgress,
        comboStep,
        isShadowAiming,
        hasSwordInHand: this.swordInHand,
      });

      this.squireCloak?.update(dt, elapsed, moveSpeedNormalized, isAttacking, isGrounded);
    } else if (this.animationMode === 'clips' && this.mixer) {
      let desired = this.clipActions.idle ?? this.clipActions.fallbackFirst;
      if (isAttacking && this.clipActions.attack) desired = this.clipActions.attack;
      else if (moveSpeedNormalized > 0.12 && this.clipActions.run) desired = this.clipActions.run;
      if (desired && desired !== this.currentClipAction) {
        desired.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
        if (this.currentClipAction) this.currentClipAction.crossFadeTo(desired, 0.16, false);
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

    this.updateSwordTrail(dt, isAttacking && attackProgress > 0.14 && attackProgress < 0.86, comboStep, hasAmbushBuff);
  }
}
