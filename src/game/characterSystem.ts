import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { VRM, VRMHumanBoneName, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { createAnimeToonMaterial, createOutlineMaterial } from './animeShaders';
import type { AnimationMode, CharacterActionState, CharacterModelSource } from './types';

// ---------------------------------------------------------------------------
// Utility für nicht-charakterbezogene Props (z.B. Fässer, Baumstämme, Hüte)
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
    await new Promise<void>((r) => window.setTimeout(r, 90));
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
// VRM Humanoid Animator (T-Pose-Schutz, Blinken, Idle/Run/Jump/3-Hit-Kombo/KI)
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
  // Optionale Gegner-KI-Zustände
  enemyPose?: 'normal' | 'windup' | 'attack' | 'stagger';
  enemyPoseProgress?: number;
}

export class VRMHumanoidAnimator {
  public readonly vrm: VRM;
  private readonly f: -1 | 1; // VRM0: -1 (faces -Z, left=-X), VRM1: +1 (faces +Z, left=+X)
  private walkCycle = Math.random() * Math.PI * 2;
  private blinkTimer = 2.0 + Math.random() * 3.0;
  private blinkDuration = 0.14;
  private blinkElapsed = -1;

  // Gecachte normalisierte Humanoid-Bones
  private readonly hips: THREE.Object3D | null;
  private readonly spine: THREE.Object3D | null;
  private readonly chest: THREE.Object3D | null;
  private readonly neck: THREE.Object3D | null;
  private readonly head: THREE.Object3D | null;
  private readonly leftUpperArm: THREE.Object3D | null;
  private readonly leftLowerArm: THREE.Object3D | null;
  private readonly rightUpperArm: THREE.Object3D | null;
  private readonly rightLowerArm: THREE.Object3D | null;
  private readonly leftUpperLeg: THREE.Object3D | null;
  private readonly leftLowerLeg: THREE.Object3D | null;
  private readonly rightUpperLeg: THREE.Object3D | null;
  private readonly rightLowerLeg: THREE.Object3D | null;

  private readonly restHipsY: number;

  constructor(vrm: VRM) {
    this.vrm = vrm;
    this.f = vrm.meta?.metaVersion === '0' ? -1 : 1;

    const getBone = (name: VRMHumanBoneName) => vrm.humanoid?.getNormalizedBoneNode(name) ?? null;

    this.hips = getBone(VRMHumanBoneName.Hips);
    this.spine = getBone(VRMHumanBoneName.Spine);
    this.chest = getBone(VRMHumanBoneName.Chest) ?? getBone(VRMHumanBoneName.UpperChest);
    this.neck = getBone(VRMHumanBoneName.Neck);
    this.head = getBone(VRMHumanBoneName.Head);
    this.leftUpperArm = getBone(VRMHumanBoneName.LeftUpperArm);
    this.leftLowerArm = getBone(VRMHumanBoneName.LeftLowerArm);
    this.rightUpperArm = getBone(VRMHumanBoneName.RightUpperArm);
    this.rightLowerArm = getBone(VRMHumanBoneName.RightLowerArm);
    this.leftUpperLeg = getBone(VRMHumanBoneName.LeftUpperLeg);
    this.leftLowerLeg = getBone(VRMHumanBoneName.LeftLowerLeg);
    this.rightUpperLeg = getBone(VRMHumanBoneName.RightUpperLeg);
    this.rightLowerLeg = getBone(VRMHumanBoneName.RightLowerLeg);

    this.restHipsY = this.hips?.position.y ?? 0;

    // Sofort auf entspannte stehende Pose setzen (NIEMALS T-Pose auf Frame 0!)
    this.applyImmediateRelaxedPose();
  }

  private applyImmediateRelaxedPose(): void {
    const f = this.f;
    if (this.leftUpperArm) {
      this.leftUpperArm.rotation.set(-f * 0.05, 0, -f * 1.24);
    }
    if (this.rightUpperArm) {
      this.rightUpperArm.rotation.set(-f * 0.05, 0, f * 1.24);
    }
    if (this.leftLowerArm) {
      this.leftLowerArm.rotation.set(0, f * 0.2, 0);
    }
    if (this.rightLowerArm) {
      this.rightLowerArm.rotation.set(0, -f * 0.2, 0);
    }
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
        this.blinkTimer = 2.4 + Math.random() * 3.8;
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
      enemyPose = 'normal',
      enemyPoseProgress = 0,
    } = input;

    const f = this.f;
    const isAttacking = actionState === 'attack1' || actionState === 'attack2' || actionState === 'attack3';

    if (moveSpeedNormalized > 0.05 && isGrounded) {
      this.walkCycle += dt * (6.8 + moveSpeedNormalized * 5.2);
    }

    const s = Math.sin(this.walkCycle);
    const c = Math.cos(this.walkCycle);
    const breath = Math.sin(elapsed * 2.2);

    // Ziel-Pose (alle Winkel in anatomischer Richtung -> werden mit f auf VRM0/VRM1 gemappt!)
    let hipsOffsetY = breath * 0.008;
    let spineLean = 0.02 + breath * 0.015;
    let spineYaw = 0;
    let chestLean = breath * 0.018;

    let leftThighFwd = 0;
    let leftKneeBack = 0.03;
    let rightThighFwd = 0;
    let rightKneeBack = 0.03;

    // Entspannte hängende Arme (armDown ~ 1.24 rad = ~71° nach unten)
    let leftArmDown = 1.24;
    let leftArmFwd = 0.05;
    let leftArmTwist = 0;
    let leftElbowBend = 0.18;

    let rightArmDown = hasSwordInHand ? 1.12 : 1.24;
    let rightArmFwd = hasSwordInHand ? 0.16 : 0.05;
    let rightArmTwist = 0;
    let rightElbowBend = hasSwordInHand ? 0.34 : 0.18;

    if (!isGrounded) {
      // Sprung-Pose
      spineLean = 0.12;
      leftThighFwd = 0.42;
      leftKneeBack = 0.65;
      rightThighFwd = -0.18;
      rightKneeBack = 0.38;
      leftArmDown = 0.85;
      leftArmFwd = 0.38;
      leftElbowBend = 0.45;
      rightArmDown = 0.85;
      rightArmFwd = 0.25;
      rightElbowBend = 0.45;
    } else if (moveSpeedNormalized > 0.06) {
      // Flüssiges Laufen / Rennen
      const m = moveSpeedNormalized;
      hipsOffsetY = Math.abs(Math.sin(this.walkCycle)) * 0.045 * m - 0.02 * m;
      spineLean = 0.16 * m;
      spineYaw = -s * 0.14 * m;

      leftThighFwd = s * 0.68 * m;
      leftKneeBack = Math.max(0.05, -c) * 0.85 * m;
      rightThighFwd = -s * 0.68 * m;
      rightKneeBack = Math.max(0.05, c) * 0.85 * m;

      leftArmDown = 1.18;
      leftArmFwd = -s * 0.62 * m;
      leftElbowBend = 0.3 + 0.38 * m;

      rightArmDown = hasSwordInHand ? 1.08 : 1.18;
      rightArmFwd = hasSwordInHand ? -0.32 * m + s * 0.22 * m : s * 0.62 * m;
      rightElbowBend = hasSwordInHand ? 0.28 : 0.3 + 0.38 * m;
    }

    if (isShadowAiming) {
      // Geduckte Fokus-Pose für Schatten-Teleportation
      hipsOffsetY = -0.12;
      spineLean = 0.26;
      leftThighFwd = 0.38;
      leftKneeBack = 0.62;
      rightThighFwd = -0.16;
      rightKneeBack = 0.42;
      leftArmDown = 1.0;
      leftArmFwd = 0.45;
      leftElbowBend = 0.55;
      rightArmDown = 1.0;
      rightArmFwd = -0.35;
      rightElbowBend = 0.35;
    }

    // 3-Hit-Schwertkombo des Spielers
    if (isAttacking) {
      const p = attackProgress;
      if (comboStep === 1) {
        // 1. Diagonalhieb von oben-rechts nach unten-links
        const wind = Math.min(1, p / 0.26);
        const slash = THREE.MathUtils.smoothstep(p, 0.22, 0.68);
        spineYaw = THREE.MathUtils.lerp(-0.55 * wind, 0.72, slash);
        spineLean = 0.15 + slash * 0.14;
        rightArmDown = THREE.MathUtils.lerp(0.15, 0.92, slash);
        rightArmFwd = THREE.MathUtils.lerp(1.55 * wind, -0.35, slash);
        rightArmTwist = THREE.MathUtils.lerp(-0.4, 0.95, slash);
        rightElbowBend = 0.22;
        leftArmDown = 0.95;
        leftArmFwd = -0.25;
        leftElbowBend = 0.55;
      } else if (comboStep === 2) {
        // 2. Rückhand-Hieb von links-unten nach rechts-oben
        const wind = Math.min(1, p / 0.22);
        const slash = THREE.MathUtils.smoothstep(p, 0.2, 0.66);
        spineYaw = THREE.MathUtils.lerp(0.7 * wind, -0.78, slash);
        spineLean = 0.14;
        rightArmDown = THREE.MathUtils.lerp(0.95, 0.25, slash);
        rightArmFwd = THREE.MathUtils.lerp(-0.15, 1.38, slash);
        rightArmTwist = THREE.MathUtils.lerp(0.9, -0.55, slash);
        rightElbowBend = 0.25;
        leftArmDown = 0.9;
        leftArmFwd = 0.35;
        leftElbowBend = 0.55;
      } else {
        // 3. Kraftvoller Wirbel- & Abwärtsschlag
        const wind = Math.min(1, p / 0.28);
        const cleave = THREE.MathUtils.smoothstep(p, 0.26, 0.72);
        spineYaw = THREE.MathUtils.lerp(-0.65 * wind, 0.85, cleave);
        spineLean = THREE.MathUtils.lerp(-0.18 * wind, 0.42, cleave);
        hipsOffsetY = Math.sin(Math.min(1, p / 0.68) * Math.PI) * 0.14;
        rightArmDown = THREE.MathUtils.lerp(-0.35 * wind, 1.05, cleave);
        rightArmFwd = THREE.MathUtils.lerp(2.15 * wind, -0.22, cleave);
        rightArmTwist = 0.15;
        rightElbowBend = 0.18;
        leftArmDown = THREE.MathUtils.lerp(0.4, 1.0, cleave);
        leftArmFwd = THREE.MathUtils.lerp(1.2 * wind, -0.35, cleave);
      }
    }

    // Gegner-KI Spezialposen (klare Aushol-Telegraph-Animation!)
    if (enemyPose === 'windup') {
      const p = enemyPoseProgress;
      spineLean = -0.18 * p;
      spineYaw = -0.52 * p;
      rightArmDown = THREE.MathUtils.lerp(1.1, -0.35, p);
      rightArmFwd = THREE.MathUtils.lerp(0.2, 2.05, p);
      rightElbowBend = 0.25;
      leftArmDown = 0.92;
      leftArmFwd = 0.55 * p;
    } else if (enemyPose === 'attack') {
      spineLean = 0.34;
      spineYaw = 0.62;
      rightArmDown = 1.05;
      rightArmFwd = -0.32;
      rightElbowBend = 0.18;
    } else if (enemyPose === 'stagger') {
      spineLean = -0.26;
      rightArmDown = 0.75;
      rightArmFwd = -0.3;
      leftArmDown = 0.75;
      leftArmFwd = -0.3;
    }

    const alpha = Math.min(1, dt * (isAttacking || enemyPose === 'attack' ? 24 : 13));

    if (this.hips) {
      this.hips.position.y = THREE.MathUtils.lerp(this.hips.position.y, this.restHipsY + hipsOffsetY, alpha);
    }

    this.lerpRot(this.spine, f * spineLean, spineYaw * 0.6, 0, alpha);
    this.lerpRot(this.chest, f * chestLean, spineYaw * 0.4, 0, alpha);

    // Kopf sanft Richtung Blickziel / Spieler drehen
    const clampedHeadYaw = THREE.MathUtils.clamp(headLookYaw, -0.55, 0.55);
    this.lerpRot(this.neck, 0, clampedHeadYaw * 0.35, 0, Math.min(1, dt * 8));
    this.lerpRot(this.head, -f * 0.02, clampedHeadYaw * 0.65, 0, Math.min(1, dt * 8));

    // Beine & Knie
    this.lerpRot(this.leftUpperLeg, -f * leftThighFwd, 0, 0, alpha);
    this.lerpRot(this.leftLowerLeg, f * leftKneeBack, 0, 0, alpha);
    this.lerpRot(this.rightUpperLeg, -f * rightThighFwd, 0, 0, alpha);
    this.lerpRot(this.rightLowerLeg, f * rightKneeBack, 0, 0, alpha);

    // Arme & Ellenbogen (Euler 'XYZ': Rz senkt Arm aus T-Pose, Ry dreht, Rx schwingt vor/zurück)
    this.lerpRot(this.leftUpperArm, -f * leftArmFwd, leftArmTwist, -f * leftArmDown, alpha);
    this.lerpRot(this.leftLowerArm, 0, f * leftElbowBend, 0, alpha);
    this.lerpRot(this.rightUpperArm, -f * rightArmFwd, rightArmTwist, f * rightArmDown, alpha);
    this.lerpRot(this.rightLowerArm, 0, -f * rightElbowBend, 0, alpha);

    // Lebendiges Blinzeln & VRM SpringBone-Haar-/Kleidungsphysik aktualisieren
    this.updateBlink(dt);
    this.vrm.update(Math.min(0.05, dt));
  }
}

// ---------------------------------------------------------------------------
// Zentraler VRM-Lader für Spieler, alle NPCs und alle Gegner
// ---------------------------------------------------------------------------

export interface VRMLoadOptions {
  targetHeight?: number;
  clothingTintHex?: number;
  darkOutfitBoost?: number;
  onTintApplied?: boolean;
}

export interface VRMCharacterRig {
  vrm: VRM;
  wrapper: THREE.Group;
  animator: VRMHumanoidAnimator;
  scaleFactor: number;
  bodyMaterials: THREE.Material[];
  attachToRightHand: (obj: THREE.Object3D) => void;
  attachToHips: (obj: THREE.Object3D) => void;
  attachToHead: (obj: THREE.Object3D) => void;
  dispose: () => void;
}

function setupVRMInstance(vrm: VRM, options: VRMLoadOptions = {}): VRMCharacterRig {
  const { targetHeight = 1.78, clothingTintHex } = options;

  // VRM 0.x (VRoid Studio) schaut standardmäßig nach -Z -> auf +Z drehen!
  VRMUtils.rotateVRM0(vrm);

  const wrapper = new THREE.Group();
  wrapper.add(vrm.scene);

  // Alle Meshes für Schatten & Frustum-Sicherheit konfigurieren + optionale dezente Kleidungs-Variante
  const bodyMaterials: THREE.Material[] = [];
  const tintColor = clothingTintHex !== undefined ? new THREE.Color(clothingTintHex) : null;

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
        // Nur Kleidung leicht variieren (z.B. rote Gilden-Tunika / lila Königsrobe), NIEMALS Haut, Gesicht oder Augen!
        if (tintColor && /tops|bottoms|coat|cloth|onepiece|skirt|jacket|hoodie|uniform|shirt/i.test(m.name)) {
          const anyMat = m as THREE.MeshStandardMaterial & { color?: THREE.Color };
          if (anyMat.color) {
            anyMat.color.lerp(tintColor, 0.55);
          }
        }
      }
    }
  });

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

  const attachToRawBone = (boneName: VRMHumanBoneName, obj: THREE.Object3D) => {
    const bone = vrm.humanoid?.getRawBoneNode(boneName);
    if (bone) {
      // Gegen die vrm.scene-Skalierung kompensieren, damit Schwerter/Hüte maßstabsgetreu bleiben
      obj.scale.setScalar(1 / scaleFactor);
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
    attachToRightHand: (obj) => attachToRawBone(VRMHumanBoneName.RightHand, obj),
    attachToHips: (obj) => attachToRawBone(VRMHumanBoneName.Hips, obj),
    attachToHead: (obj) => attachToRawBone(VRMHumanBoneName.Head, obj),
    dispose: () => {
      VRMUtils.deepDispose(vrm.scene);
    },
  };
}

/**
 * Lädt eine echte VRoid/VRM-Datei für NPCs & Gegner über die sequenzielle Non-Blocking-Queue
 * (startet sauber NACH dem Spieler-Charakter, ohne die Framerate zu blockieren).
 */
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
  grad.addColorStop(0, '#cdd5e0');
  grad.addColorStop(0.46, '#8d96a5');
  grad.addColorStop(0.55, '#b1bac9');
  grad.addColorStop(1, '#e1e7f0');
  bCtx.fillStyle = grad;
  bCtx.fillRect(0, 0, 128, 512);
  bCtx.strokeStyle = 'rgba(42, 46, 56, 0.5)';
  bCtx.lineWidth = 3;
  for (const ny of [100, 195, 305, 390]) {
    bCtx.beginPath();
    bCtx.moveTo(0, ny);
    bCtx.lineTo(22, ny + 7);
    bCtx.stroke();
  }
  const bladeTex = new THREE.CanvasTexture(bc);
  bladeTex.colorSpace = THREE.SRGBColorSpace;
  const bladeMat = createAnimeToonMaterial({ map: bladeTex, roughness: 0.32, rimColor: 0xfff8e6, rimStrength: 0.5 });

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
      { y: 0.06, rx: 0.13, rz: 0.022 },
      { y: 0.09, rx: 0.138, rz: 0.024 },
      { y: 0.11, rx: 0.112, rz: 0.018 },
    ],
    10
  );
  const guard = new THREE.Mesh(guardGeo, ironMat);
  guard.castShadow = true;
  group.add(guard);

  const bladeGeo = createSmoothedLoftGeometry(
    [
      { y: 0.11, rx: 0.04, rz: 0.012 },
      { y: 0.56, rx: 0.036, rz: 0.01 },
      { y: 0.94, rx: 0.028, rz: 0.008 },
      { y: 1.12, rx: 0.004, rz: 0.003 },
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
  tipMarker.position.set(0, 1.14, 0);
  group.add(tipMarker);

  return { group, baseMarker, tipMarker };
}

// ---------------------------------------------------------------------------
// Spieler-Charakter-Controller (VRoid VRM + Custom GLB/VRM Drag & Drop!)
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
  public modelName = 'Lädt VRoid-Modell...';
  public animationMode: AnimationMode = 'vrm';

  private visualRoot = new THREE.Group();
  private vrmRig: VRMCharacterRig | null = null;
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

  /**
   * Lädt den echten CC0 VRoid-Studio 3D-Anime-Charakter (./models/player.vrm).
   * Eigene .vrm- oder .glb-Modelle können jederzeit live per Drag & Drop oder Button geladen werden.
   */
  public async initialize(): Promise<CharacterModelSource> {
    const gen = activeLoadGeneration;
    try {
      const builtInOk = await this.tryLoadUrl(resolveAssetUrl('models/player.vrm'), 'Kael (VRoid VRM)');
      if (builtInOk) return this.modelSource;

      for (const candidate of ['player.vrm', 'player.glb']) {
        const customOk = await this.tryLoadUrl(resolveAssetUrl(candidate), candidate);
        if (customOk) return this.modelSource;
      }

      return this.modelSource;
    } finally {
      // Spieler geladen -> jetzt dürfen NPCs & Gegner 1-für-1 gestreamt werden!
      openPlayerLoadedGate(gen);
    }
  }

  /**
   * Ermöglicht Live-Drag-&-Drop oder Dateiauswahl beliebiger .vrm- oder .glb-Modelle direkt im Spiel!
   */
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
        this.vrmRig = setupVRMInstance(vrm, { targetHeight: 1.78 });
        this.visualRoot.add(this.vrmRig.wrapper);

        this.animationMode = 'vrm';
        this.modelSource = isCustom ? 'custom' : 'vrm';
        this.modelName = label;

        // Schlichtes Eisenschwert anbinden (an der Hüfte im Ruhezustand, in der Hand im Kampf)
        const sword = createPlainIronSword();
        this.swordGroup = sword.group;
        this.bladeBaseMarker = sword.baseMarker;
        this.bladeTipMarker = sword.tipMarker;
        this.attachSwordToHip();
        return true;
      }

      // Standard-GLB (ohne VRM-Extension)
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
    // An der linken Hüfte schräg nach hinten eingesteckt
    this.swordGroup.position.set(isVRM0 ? -0.18 : 0.18, -0.02, isVRM0 ? 0.04 : -0.04);
    this.swordGroup.rotation.set(isVRM0 ? Math.PI * 0.68 : -Math.PI * 0.68, 0.15, isVRM0 ? -0.2 : 0.2);
    this.swordInHand = false;
  }

  private attachSwordToHand(): void {
    if (!this.vrmRig || !this.swordGroup) return;
    this.vrmRig.attachToRightHand(this.swordGroup);
    const isVRM0 = this.vrmRig.vrm.meta?.metaVersion === '0';
    // Griff sitzt sauber in der rechten Handfläche, Klinge zeigt nach vorne
    this.swordGroup.position.set(isVRM0 ? 0.04 : -0.04, -0.01, 0.01);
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
    const scale = size.y > 0.01 ? 1.78 / size.y : 1.0;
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
        if (rig.leftUpperArm) rig.leftUpperArm.rotation.z -= 1.12;
        if (rig.rightUpperArm) rig.rightUpperArm.rotation.z += 1.12;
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
      // Schwert im Kampf in die Hand ziehen, sonst an der linken Hüfte tragen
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
