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

const DEFAULT_CUTSCENE_HUD: CutsceneHUDState = {
  kind: 'intro',
  subtitleSpeaker: '',
  subtitleText: '',
  showCabinetSlit: false,
  showTimeSkipCard: false,
  timeSkipTitle: '',
  timeSkipSubtitle: '',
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
  { id: 'act1', voiceId: 'voice_intro_1', persona: 'narrator', minDuration: 6.5, breathPause: 0.55 },
  { id: 'act2_mother', voiceId: 'voice_intro_2', persona: 'mother', minDuration: 3.8, breathPause: 0.5 },
  { id: 'act2_hide', voiceId: 'voice_intro_3', persona: 'father', minDuration: 3.6, breathPause: 0.5 },
  { id: 'act3_whisper', voiceId: 'voice_intro_4', persona: 'kael', minDuration: 2.5, breathPause: 0.5 },
  { id: 'act3_assault', voiceId: 'voice_intro_5', persona: 'intruder', minDuration: 6.0, breathPause: 0.5 },
  { id: 'act3_search', voiceId: 'voice_intro_6', persona: 'intruder', minDuration: 5.5, breathPause: 0.5 },
  { id: 'act4_timeskip', voiceId: 'voice_intro_7', persona: 'narrator', minDuration: 6.0, breathPause: 0.55 },
  { id: 'act5_wake', voiceId: 'voice_intro_8', persona: 'kael', minDuration: 4.2, breathPause: 0.55 },
  { id: 'act5_helm', voiceId: 'voice_intro_9', persona: 'kael', minDuration: 3.2, breathPause: 0.55 },
];

const FINALE_BEATS: readonly CutsceneBeatSpec[] = [
  { id: 'fin_1', voiceId: 'voice_finale_1', persona: 'narrator', minDuration: 5.2, breathPause: 0.55 },
  { id: 'fin_2', voiceId: 'voice_finale_2', persona: 'narrator', minDuration: 6.5, breathPause: 0.55 },
];

const INTRO_VOICE_IDS = INTRO_BEATS.map((b) => b.voiceId);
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

  // Temporäre Cutscene-Lichter (strikt auf Intro begrenzt, im Cleanup sofort entfernt!)
  private hearthLight: THREE.PointLight | null = null;
  private stormDoorLight: THREE.PointLight | null = null;
  private lanternLight: THREE.PointLight | null = null;

  // Temporäre 3D Klingenblitze & Funken im Elternhaus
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
  private introSessionToken = 0;
  private finaleSessionToken = 0;
  private introActorsReady = false;
  private introLoadingStarted = false;
  private introElapsed = 0;
  private introBeat: CutsceneBeatState = createBeatState(INTRO_BEATS[0]!, 0);

  private finaleElapsed = 0;
  private finaleBeat: CutsceneBeatState = createBeatState(FINALE_BEATS[0]!, 0);
  private lightningFlash = 0;
  private shakeIntensity = 0;
  private readonly triggeredCues = new Set<string>();

  private lastShotId = '';
  private readonly camDesiredPos = new THREE.Vector3();
  private readonly camDesiredLook = new THREE.Vector3();
  private readonly camCurrentPos = new THREE.Vector3();
  private readonly camCurrentLook = new THREE.Vector3();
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

    // 2. Leichtgewichtiger Unwetter-Regen rund um das Elternhaus (Akt 2 & 3)
    const rainGeo = new THREE.BoxGeometry(0.025, 0.95, 0.025);
    const rainMat = new THREE.MeshBasicMaterial({
      color: 0xaad0f2,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    for (let i = 0; i < 90; i++) {
      const rMesh = new THREE.Mesh(rainGeo, rainMat);
      rMesh.rotation.z = 0.14;
      rMesh.frustumCulled = true;
      const ox = ((i * 37) % 24) - 12;
      const oy = (i * 0.43) % 11;
      const oz = ((i * 43) % 24) - 12;
      rMesh.position.set(ox, oy, oz);
      this.rainGroup.add(rMesh);
      this.raindrops.push({ mesh: rMesh, ox, oy, oz, speed: 15 + (i % 4) * 2.5 });
    }
    this.rainGroup.position.copy(this.world.kaelHut.center);
    this.rainGroup.visible = false;
    this.scene.add(this.rainGroup);
  }

  private ensureIntroLightsAndFx(): void {
    const hx = this.world.kaelHut.center.x;
    const hz = this.world.kaelHut.center.z;

    if (!this.hearthLight) {
      this.hearthLight = new THREE.PointLight(0xff8b3d, 0, 11.5, 1.4);
      this.hearthLight.position.copy(this.world.kaelHut.hearthPos);
      this.scene.add(this.hearthLight);
    }
    if (!this.stormDoorLight) {
      this.stormDoorLight = new THREE.PointLight(0x9cc4ff, 0, 16.0, 1.3);
      this.stormDoorLight.position.set(hx, 2.35, hz - 4.8);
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

  private applySmoothCamera(shotId: string, dt: number, camera: THREE.PerspectiveCamera, followFactor = 7.5): void {
    if (this.lastShotId !== shotId) {
      this.lastShotId = shotId;
      this.camCurrentPos.copy(this.camDesiredPos);
      this.camCurrentLook.copy(this.camDesiredLook);
    } else {
      const alpha = 1 - Math.exp(-followFactor * Math.min(dt, 0.08));
      this.camCurrentPos.lerp(this.camDesiredPos, alpha);
      this.camCurrentLook.lerp(this.camDesiredLook, alpha);
    }

    camera.position.copy(this.camCurrentPos);
    if (this.shakeIntensity > 0.002) {
      const s = this.shakeIntensity;
      camera.position.x += (Math.random() - 0.5) * s * 0.45;
      camera.position.y += (Math.random() - 0.5) * s * 0.38;
    }
    this.camLookAt.copy(this.camCurrentLook);
    camera.lookAt(this.camLookAt);
  }

  public setTitleEmbersVisible(visible: boolean): void {
    this.emberGroup.visible = visible;
  }

  public updateTitleScreen(dt: number, elapsed: number, camera: THREE.PerspectiveCamera): void {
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

  public startIntro(): void {
    this.disposeIntroActors();
    this.removeIntroLightsAndFx();
    this.ensureIntroLightsAndFx();

    this.introSessionToken += 1;
    const token = this.introSessionToken;

    this.emberGroup.visible = false;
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
    this.world.kaelHut.setEra('parents');
    this.world.kaelHut.setDoorAngle(0);
    this.world.kaelHut.setCabinetOpen(0, 0);
    this.world.kaelHut.tableHelmProp.visible = false;
    this.setAtmosphereMood('daylight', 0);
    this.audio.setMusicZone('intro_village');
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

  private fireCue(id: string, fn: () => void): void {
    if (this.triggeredCues.has(id)) return;
    this.triggeredCues.add(id);
    fn();
  }

  private startBeatVoice(
    text: string,
    spec: CutsceneBeatSpec,
    beatIndex: number,
    isFinale: boolean
  ): void {
    const state = isFinale ? this.finaleBeat : this.introBeat;
    const expectedToken = isFinale ? this.finaleSessionToken : this.introSessionToken;
    const isCurrent = (): boolean =>
      (isFinale ? this.finaleSessionToken : this.introSessionToken) === expectedToken &&
      (isFinale ? this.finaleBeat : this.introBeat).index === beatIndex;

    state.started = true;
    this.audio.speak(text, spec.persona, spec.voiceId, {
      onStart: (durationSec) => {
        if (!isCurrent()) return;
        const active = isFinale ? this.finaleBeat : this.introBeat;
        active.voiceState = 'playing';
        active.targetDuration = Math.max(active.minDuration, durationSec + active.breathPause);
      },
      onEnd: (reason) => {
        if (!isCurrent()) return;
        const active = isFinale ? this.finaleBeat : this.introBeat;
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

  public updateIntro(dt: number, camera: THREE.PerspectiveCamera): { done: boolean; hud: CutsceneHUDState } {
    if (!this.introActorsReady && this.introLoadingStarted) {
      this.setAtmosphereMood('daylight', dt);
      const hutX = this.world.kaelHut.center.x;
      const hutZ = this.world.kaelHut.center.z;
      camera.position.set(hutX - 4.2, 2.2, hutZ - 14.0);
      camera.lookAt(hutX, 1.2, hutZ - 4.0);
      return {
        done: false,
        hud: {
          ...DEFAULT_CUTSCENE_HUD,
          kind: 'intro',
          subtitleSpeaker: tr('speaker_narrator'),
          subtitleText: tr('cs_intro_boot'),
          timeSkipTitle: tr('cutscene_timeskip_title'),
          timeSkipSubtitle: tr('cutscene_timeskip_subtitle'),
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

    const hutCenter = this.world.kaelHut.center;
    const hx = hutCenter.x;
    const hz = hutCenter.z;
    const { childKael, mother, father, intruderA, intruderB } = this.introActors;

    let subtitleSpeaker = '';
    let subtitleText = '';
    let showCabinetSlit = false;
    let showTimeSkipCard = false;
    let blackoutAlpha = 0;

    if (this.rainGroup.visible) {
      for (const drop of this.raindrops) {
        drop.mesh.position.y -= drop.speed * dt;
        if (drop.mesh.position.y < -0.5) {
          drop.mesh.position.y = 10.5;
        }
      }
    }

    // Standardmäßig Lichter drosseln, je nach Akt hochfahren
    if (this.hearthLight) this.hearthLight.intensity = 0;
    if (this.stormDoorLight) this.stormDoorLight.intensity = 0;
    if (this.lanternLight) this.lanternLight.intensity = 0;

    if (beat.index === 0) {
      // AKT 1: Behütete Kindheit vor dem Elternhaus im warmen Tageslicht
      this.setAtmosphereMood('daylight', dt, 0);
      this.rainGroup.visible = false;
      this.world.kaelHut.setEra('parents');
      this.world.kaelHut.setDoorAngle(0);
      this.world.kaelHut.setCabinetOpen(0, 0);
      subtitleSpeaker = tr('speaker_narrator');
      subtitleText = tr('cs_intro_1');

      this.fireCue('act1_open', () => {
        this.audio.setMusicZone('intro_village');
      });
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, false);
      }

      const playAngle = t * 1.28;
      const kx = hx + Math.sin(playAngle) * 2.15;
      const kz = hz - 7.6 + Math.cos(playAngle * 1.35) * 1.25;
      const nextKx = hx + Math.sin(playAngle + 0.08) * 2.15;
      const nextKz = hz - 7.6 + Math.cos((playAngle + 0.08) * 1.35) * 1.25;
      const ky = this.world.getGroundHeight(kx, kz);
      const kYaw = Math.atan2(nextKx - kx, nextKz - kz);
      this.poseActor(childKael, kx, ky, kz, kYaw, 2.7, dt, t, true);

      this.poseActor(mother, hx - 1.7, 0.04, hz - 4.4, Math.PI - 0.15, 0, dt, t, true);
      this.poseActor(father, hx + 1.55, 0.04, hz - 4.35, Math.PI + 0.2, 0, dt, t, true);
      this.poseActor(intruderA, hx, -20, hz, 0, 0, dt, t, false);
      this.poseActor(intruderB, hx, -20, hz, 0, 0, dt, t, false);

      const camP = easeInOutCubic(beatP);
      const camAngle = THREE.MathUtils.lerp(-0.42, 0.38, camP);
      this.camDesiredPos.set(hx + Math.sin(camAngle) * 6.8, 1.92, hz - 13.8 + Math.cos(camAngle) * 1.4);
      this.camDesiredLook.set(hx + (kx - hx) * 0.4, 0.98, hz - 6.6);
      this.applySmoothCamera('act1', dt, camera, 5.5);
    } else if (beat.index === 1 || beat.index === 2) {
      // AKT 2: Plötzliches Unwetter, Flucht ins Haus & Verstecken im Holzkasten an der Südwand
      this.rainGroup.visible = true;
      this.world.kaelHut.setEra('parents');
      if (this.hearthLight) {
        this.hearthLight.intensity = 3.2 + Math.sin(t * 9.4) * 0.35 + Math.cos(t * 15.1) * 0.2;
      }
      if (this.stormDoorLight) {
        this.stormDoorLight.intensity = 0.8 + this.lightningFlash * 5.2;
      }

      this.fireCue('act2_storm', () => {
        this.lightningFlash = 1.2;
        this.audio.setMusicZone('intro_storm');
        this.audio.playThunderCrack();
      });
      this.setAtmosphereMood('storm', dt, this.lightningFlash);

      if (beat.index === 1) {
        subtitleSpeaker = tr('speaker_mother');
        subtitleText = tr('cs_intro_2');
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, false);
        }
        const p = easeInOutCubic(beatP);
        const doorOpen = easeOutCubic(Math.min(1, localT / 0.8));
        this.world.kaelHut.setDoorAngle(-1.46 * doorOpen);

        const kx = THREE.MathUtils.lerp(hx + 0.5, hx - 0.35, p);
        const kz = THREE.MathUtils.lerp(hz - 7.2, hz + 0.55, p);
        this.poseActor(childKael, kx, 0.08, kz, 0, 4.1, dt, t, true);
        this.poseActor(mother, kx - 0.85, 0.08, kz - 0.25, 0.15, 4.1, dt, t, true);
        this.poseActor(father, kx + 0.85, 0.08, kz - 0.15, -0.15, 4.0, dt, t, true);

        this.camDesiredPos.set(hx + THREE.MathUtils.lerp(2.4, 2.2, p), 1.82, THREE.MathUtils.lerp(hz - 6.6, hz - 3.9, p));
        this.camDesiredLook.set(kx, 1.02, kz);
        this.applySmoothCamera('act2_run', dt, camera, 6.0);
      } else {
        subtitleSpeaker = tr('speaker_father');
        subtitleText = tr('cs_intro_3');
        this.fireCue('act2_hide', () => {
          this.audio.playCabinetCreak();
        });
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, false);
        }
        const p = beatP;
        const cab = this.world.kaelHut.cabinetPos;
        const stepInP = easeInOutCubic(Math.min(1, p / 0.65));
        const kx = THREE.MathUtils.lerp(hx - 0.35, cab.x, stepInP);
        const kz = THREE.MathUtils.lerp(hz + 0.55, cab.z - 0.08, stepInP);
        this.poseActor(childKael, kx, cab.y, kz, p > 0.58 ? Math.PI : 0, p < 0.62 ? 2.4 : 0, dt, t, p < 0.9);
        this.poseActor(mother, hx - 0.85, 0.08, hz - 0.1, 0.25, 0, dt, t, true);
        this.poseActor(father, hx + 0.78, 0.08, hz + 1.05, 0.6, 0, dt, t, true);

        if (p < 0.55) {
          this.world.kaelHut.setCabinetOpen(1.42, -1.42);
        } else {
          const closeP = easeInOutCubic((p - 0.55) / 0.42);
          const ang = THREE.MathUtils.lerp(1.42, 0.22, closeP);
          this.world.kaelHut.setCabinetOpen(ang, -ang);
        }

        // Haustür schwingt wieder zu, bevor der Schlag folgt
        const doorCloseP = THREE.MathUtils.clamp((p - 0.68) / 0.28, 0, 1);
        this.world.kaelHut.setDoorAngle(THREE.MathUtils.lerp(-1.46, 0, easeInOutCubic(doorCloseP)));

        this.camDesiredPos.set(hx + 1.45, 1.56, hz + 0.35);
        this.camDesiredLook.set(cab.x, 1.06, cab.z - 0.35);
        this.applySmoothCamera('act2_hide', dt, camera, 6.5);
      }
    } else if (beat.index === 3 || beat.index === 4 || beat.index === 5) {
      // AKT 3: First-Person-POV durch den vertikalen Kastenschlitz — freie Sicht auf Raummitte & Haustür!
      showCabinetSlit = true;
      this.rainGroup.visible = true;
      this.world.kaelHut.setEra('parents');
      this.world.kaelHut.setCabinetOpen(0.22, -0.22);
      this.poseActor(childKael, hx, -20, hz, 0, 0, dt, t, false);
      this.setAtmosphereMood('storm', dt, this.lightningFlash);

      if (this.hearthLight) {
        this.hearthLight.intensity = 3.8 + Math.sin(t * 11.3) * 0.45 + Math.cos(t * 17.7) * 0.25;
      }
      if (this.stormDoorLight) {
        this.stormDoorLight.intensity = 1.15 + this.lightningFlash * 6.5;
      }

      const cab = this.world.kaelHut.cabinetPos;
      const swayX = Math.sin(t * 1.45) * 0.015;
      const swayY = Math.cos(t * 1.1) * 0.01;
      this.camDesiredPos.set(cab.x + swayX, cab.y + 0.98 + swayY, cab.z + 0.24);
      this.camDesiredLook.set(hx, 1.14, hz - 1.6);

      if (beat.index === 3) {
        // Anspannende Stille vor dem Türtritt
        subtitleSpeaker = tr('speaker_kael_whisper');
        subtitleText = tr('cs_intro_4');
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, false);
        }
        this.world.kaelHut.setDoorAngle(0);
        this.poseActor(mother, hx - 0.58, 0.08, hz - 0.85, Math.PI, 0, dt, t, true, 0, 'cower_shield', 1);
        this.poseActor(father, hx + 0.62, 0.08, hz - 0.95, Math.PI, 0, dt, t, true, 0, 'cower_shield', 1);
        this.poseActor(intruderA, hx, -20, hz, 0, 0, dt, t, false);
        this.poseActor(intruderB, hx, -20, hz, 0, 0, dt, t, false);
      } else if (beat.index === 4) {
        // Türtritt + wuchtige, flüssige Ermordung in der Raummitte
        subtitleSpeaker = tr('speaker_intruder');
        subtitleText = tr('cs_intro_5');
        this.fireCue('act3_voice', () => {
          this.audio.playHeavyBootStep();
        });
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, false);
        }

        if (localT < 1.4) {
          const kickP = THREE.MathUtils.clamp(localT / 0.85, 0, 1);
          if (localT >= 0.32) {
            this.fireCue('act3_smash', () => {
              this.lightningFlash = 1.35;
              this.shakeIntensity = 0.24;
              this.audio.playDoorSmash();
              this.audio.playThunderCrack();
            });
            const openP = THREE.MathUtils.clamp((localT - 0.32) / 0.56, 0, 1);
            const openAngle = -1.62 * easeOutCubic(openP) + 0.14 * THREE.MathUtils.smoothstep(openP, 0.62, 1.0);
            this.world.kaelHut.setDoorAngle(openAngle);
          } else {
            this.world.kaelHut.setDoorAngle(0);
          }

          const rushP = easeInOutCubic(THREE.MathUtils.clamp((localT - 0.7) / 0.7, 0, 1));
          this.poseActor(
            intruderA,
            hx + THREE.MathUtils.lerp(-0.15, -0.35, rushP),
            0.08,
            THREE.MathUtils.lerp(hz - 4.05, hz - 3.05, rushP),
            0,
            rushP > 0 ? 3.2 : 0,
            dt,
            t,
            true,
            0,
            localT < 0.95 ? 'kick_door' : 'none',
            kickP,
            true
          );
          this.poseActor(
            intruderB,
            hx + THREE.MathUtils.lerp(0.45, 0.62, rushP),
            0.08,
            THREE.MathUtils.lerp(hz - 4.85, hz - 3.65, rushP),
            0,
            3.4,
            dt,
            t,
            true,
            0,
            'none',
            0,
            true
          );
          this.poseActor(mother, hx - 0.62, 0.08, hz - 0.75, Math.PI, 0, dt, t, true, 0, 'cower_shield', 1);
          this.poseActor(father, hx + 0.62, 0.08, hz - 0.85, Math.PI, 0, dt, t, true, 0, 'cower_shield', 1);
        } else {
          this.world.kaelHut.setDoorAngle(-1.48);

          const advanceP = easeInOutCubic(THREE.MathUtils.clamp((localT - 1.4) / 1.15, 0, 1));
          const ax = hx + THREE.MathUtils.lerp(-0.35, 0.12, advanceP);
          const az = THREE.MathUtils.lerp(hz - 3.05, hz - 1.55, advanceP);
          const bx = hx + THREE.MathUtils.lerp(0.62, -0.24, advanceP);
          const bz = THREE.MathUtils.lerp(hz - 3.65, hz - 1.48, advanceP);

          const strikeA = THREE.MathUtils.clamp((localT - 2.55) / 1.05, 0, 1);
          const strikeB = THREE.MathUtils.clamp((localT - 3.75) / 1.05, 0, 1);

          if (localT >= 2.92) {
            this.fireCue('act3_clash1', () => {
              this.lightningFlash = 1.15;
              this.shakeIntensity = 0.22;
              this.audio.playBladeClash();
              this.triggerBladeBurst(new THREE.Vector3(hx + 0.45, 1.18, hz - 0.9), 0.45);
            });
          }
          if (localT >= 4.12) {
            this.fireCue('act3_clash2', () => {
              this.lightningFlash = 1.05;
              this.shakeIntensity = 0.22;
              this.audio.playBladeClash();
              this.triggerBladeBurst(new THREE.Vector3(hx - 0.48, 1.14, hz - 0.8), -0.52);
            });
          }

          const fatherFallP = localT >= 2.92 ? THREE.MathUtils.clamp((localT - 2.92) / 1.15, 0, 1) : 0;
          const motherFallP = localT >= 4.12 ? THREE.MathUtils.clamp((localT - 4.12) / 1.15, 0, 1) : 0;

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
            localT >= 2.55 && localT < 3.85 ? 'lunge_slash' : 'none',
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
            localT >= 3.75 && localT < 5.1 ? 'lunge_slash' : 'none',
            strikeB,
            true
          );

          this.poseActor(
            father,
            hx + 0.62,
            0.08,
            hz - 0.85,
            Math.PI,
            0,
            dt,
            t,
            true,
            0,
            localT >= 2.92 ? 'fall_down' : 'cower_shield',
            localT >= 2.92 ? fatherFallP : 1
          );
          this.poseActor(
            mother,
            hx - 0.62,
            0.08,
            hz - 0.75,
            Math.PI,
            0,
            dt,
            t,
            true,
            0,
            localT >= 4.12 ? 'fall_down' : 'cower_shield',
            localT >= 4.12 ? motherFallP : 1
          );
        }
      } else {
        // Bedrohliche Suche direkt vor dem Kastenschlitz + geordneter Abzug durch die offene Tür
        subtitleSpeaker = tr('speaker_intruder');
        subtitleText = tr('cs_intro_6');
        this.world.kaelHut.setDoorAngle(-1.48);

        // Eltern bleiben dramatisch niedergestreckt am Boden liegen
        this.poseActor(father, hx + 0.62, 0.08, hz - 0.85, Math.PI, 0, dt, t, true, 0, 'fall_down', 1);
        this.poseActor(mother, hx - 0.62, 0.08, hz - 0.75, Math.PI, 0, dt, t, true, 0, 'fall_down', 1);

        this.fireCue('act3_approach', () => {
          this.audio.playHeavyBootStep();
        });
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, false);
        }

        if (localT < 3.0) {
          const pScan = easeInOutCubic(THREE.MathUtils.clamp(localT / 1.55, 0, 1));
          const ax = hx + THREE.MathUtils.lerp(0.12, -0.22, pScan);
          const az = THREE.MathUtils.lerp(hz - 1.55, hz + 1.05, pScan);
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
          this.poseActor(intruderB, hx + 0.55, 0.08, hz - 1.8, -0.35, 0, dt, t, true, 0, 'look_around', lookScanP, true);
        } else {
          this.fireCue('act3_leave', () => {
            this.audio.playHeavyBootStep();
          });
          const pOut = easeInOutCubic(THREE.MathUtils.clamp((localT - 3.0) / 2.4, 0, 1));
          this.poseActor(
            intruderA,
            hx + THREE.MathUtils.lerp(-0.22, -0.28, pOut),
            0.08,
            THREE.MathUtils.lerp(hz + 1.05, hz - 5.2, pOut),
            Math.PI,
            3.1,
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
            hx + THREE.MathUtils.lerp(0.55, 0.25, pOut),
            0.08,
            THREE.MathUtils.lerp(hz - 1.8, hz - 5.9, pOut),
            Math.PI,
            3.3,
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

      this.applySmoothCamera('act3_slit', dt, camera, 10.0);
    } else if (beat.index === 6) {
      // AKT 4: Schwarzblende, 10.000-Jahre-Zeitsprung & klares Storytelling (ferne Zeit, anderes Dorf)
      const inBlack = localT < 0.9 ? easeInOutCubic(localT / 0.9) : 1;
      blackoutAlpha = inBlack;
      showTimeSkipCard = localT >= 0.6;
      showCabinetSlit = false;
      this.rainGroup.visible = false;
      subtitleSpeaker = tr('speaker_narrator');
      subtitleText = tr('cs_intro_7');

      this.fireCue('act4_timeskip', () => {
        this.audio.playTimeSkipBoom();
        this.disposeIntroActors();
        this.world.kaelHut.setEra('kael');
        this.world.kaelHut.setDoorOpen(true);
        this.world.kaelHut.tableHelmProp.position.copy(this.world.kaelHut.tableHelmHomePos);
        this.world.kaelHut.tableHelmProp.rotation.set(0, this.world.kaelHut.tableHelmHomeRotY, 0);
        this.world.kaelHut.tableHelmProp.visible = true;

        // Erwachsenen Kael bereitstellen — streng mit dem Rücken zur Kamera vor dem Helm-Tisch!
        this.player.setHelmVisible(false);
        this.player.root.position.set(hx + 1.56, 0.08, hz - 0.58);
        this.player.root.rotation.set(0, Math.PI, 0);
        this.player.root.visible = true;
      });
      if (!beat.started) {
        this.startBeatVoice(subtitleText, spec, beat.index, false);
      }
    } else {
      // AKT 5: Erwachen in Kaels Hütte & flüssiges Helm-Aufsetzen (Beat 7: voice_intro_8, Beat 8: voice_intro_9)
      const isHelmBeat = beat.index === 8;
      blackoutAlpha = isHelmBeat ? 0 : Math.max(0, 1 - easeOutCubic(localT / 1.3));
      this.setAtmosphereMood('village', dt, 0);
      this.world.kaelHut.setEra('kael');
      this.world.kaelHut.setDoorOpen(true);

      if (this.lanternLight) {
        this.lanternLight.intensity = 2.6 + Math.sin(t * 6.5) * 0.16;
      }

      this.player.root.visible = true;
      this.player.root.position.set(hx + 1.56, 0.08, hz - 0.58);
      this.player.root.rotation.set(0, Math.PI, 0);

      this.fireCue('act5_wake', () => {
        this.audio.setMusicZone('village');
      });

      const tableHelm = this.world.kaelHut.tableHelmProp;
      const homePos = this.world.kaelHut.tableHelmHomePos;
      const homeRotY = this.world.kaelHut.tableHelmHomeRotY;

      let equipP: number;
      if (!isHelmBeat) {
        subtitleSpeaker = tr('speaker_kael');
        subtitleText = tr('cs_intro_8');
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, false);
        }
        const reachSpan = Math.max(1.2, beat.targetDuration - 0.5);
        equipP = THREE.MathUtils.clamp((localT - 0.5) / reachSpan, 0, 1) * 0.85;
      } else {
        subtitleSpeaker = tr('speaker_kael');
        subtitleText = tr('cs_intro_9');
        this.fireCue('act5_helm', () => {
          tableHelm.visible = false;
          this.player.setHelmVisible(true);
          this.audio.playHelmetEquip();
        });
        if (!beat.started) {
          this.startBeatVoice(subtitleText, spec, beat.index, false);
        }
        equipP = 0.85 + 0.15 * THREE.MathUtils.clamp(localT / Math.max(0.8, beat.targetDuration * 0.6), 0, 1);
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

      if (!isHelmBeat) {
        if (equipP < 0.24) {
          tableHelm.visible = true;
          tableHelm.position.copy(homePos);
          tableHelm.rotation.set(0, homeRotY, 0);
        } else {
          tableHelm.visible = true;
          const arcP = easeInOutCubic((equipP - 0.24) / 0.61);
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
        }
      } else {
        tableHelm.visible = false;
      }

      // STRIKTE RÜCKEN- / ÜBER-SCHULTER-KAMERA: Kaels Gesicht bleibt verborgen!
      const act5CamP = isHelmBeat ? 0.57 + beatP * 0.43 : beatP * 0.57;
      const pCam = easeInOutCubic(THREE.MathUtils.clamp(act5CamP, 0, 1));
      this.camDesiredPos.set(
        hx + THREE.MathUtils.lerp(2.18, 1.96, pCam),
        THREE.MathUtils.lerp(1.56, 1.5, pCam),
        THREE.MathUtils.lerp(hz + 1.05, hz + 0.55, pCam)
      );
      this.camDesiredLook.set(hx + 1.56, THREE.MathUtils.lerp(1.28, 1.36, pCam), hz - 1.15);
      this.applySmoothCamera('act5_equip', dt, camera, 6.0);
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
        showTimeSkipCard,
        timeSkipTitle: tr('cutscene_timeskip_title'),
        timeSkipSubtitle: tr('cutscene_timeskip_subtitle'),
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
    this.removeIntroLightsAndFx();
    this.rainGroup.visible = false;
    this.lightningFlash = 0;
    this.shakeIntensity = 0;
    this.world.kaelHut.setEra('kael');
    this.world.kaelHut.setCabinetOpen(0, 0);
    this.world.kaelHut.setDoorOpen(true);
    this.world.kaelHut.tableHelmProp.position.copy(this.world.kaelHut.tableHelmHomePos);
    this.world.kaelHut.tableHelmProp.rotation.set(0, this.world.kaelHut.tableHelmHomeRotY, 0);
    this.world.kaelHut.tableHelmProp.visible = false;
    this.player.root.visible = true;
    this.player.setHelmVisible(true);
    this.setAtmosphereMood('village', 0);
    this.audio.setMusicZone('village');
  }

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
        this.startBeatVoice(subtitleText, spec, beat.index, true);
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
        this.startBeatVoice(subtitleText, spec, beat.index, true);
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
        showTimeSkipCard: false,
        timeSkipTitle: '',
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

  public dispose(): void {
    this.introSessionToken += 1;
    this.finaleSessionToken += 1;
    this.audio.stopSpeech();
    this.disposeIntroActors();
    this.removeIntroLightsAndFx();
    this.scene.remove(this.emberGroup);
    this.scene.remove(this.rainGroup);
  }
}
