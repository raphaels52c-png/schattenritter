import * as THREE from 'three';
import type { AudioManager } from './audioManager';
import { loadVRMCharacterFromUrl, PlayerCharacterController, type VRMCharacterRig } from './characterSystem';
import type { AtmosphereMood, CutsceneHUDState, WorldData } from './types';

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
  timeSkipTitle: '10.000 Jahre später...',
  blackoutAlpha: 0,
  lightningFlash: 0,
  progress: 0,
};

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

  private introActors: IntroVrmActors = {
    childKael: null,
    mother: null,
    father: null,
    intruderA: null,
    intruderB: null,
  };
  private introSessionToken = 0;
  private introActorsReady = false;
  private introLoadingStarted = false;
  private introElapsed = 0;
  private readonly introDuration = 37.5;
  private finaleElapsed = 0;
  private readonly finaleDuration = 11.5;
  private lightningFlash = 0;
  private readonly triggeredCues = new Set<string>();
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

    // 1. Aufsteigende glühende Funken für Titelbildschirm & Prolog-Abschluss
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

    // 2. Leichtgewichtiger Unwetter-Regen rund um Kaels Elternhütte (Akt 2 & 3)
    const rainGeo = new THREE.BoxGeometry(0.025, 0.95, 0.025);
    const rainMat = new THREE.MeshBasicMaterial({
      color: 0x9ec5e8,
      transparent: true,
      opacity: 0.42,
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
    this.introSessionToken += 1;
    const token = this.introSessionToken;

    this.emberGroup.visible = false;
    this.rainGroup.visible = false;
    this.introElapsed = 0;
    this.lightningFlash = 0;
    this.triggeredCues.clear();
    this.introActorsReady = false;
    this.introLoadingStarted = true;

    this.player.root.visible = false;
    this.player.setHelmVisible(false);
    this.world.kaelHut.setDoorOpen(false);
    this.world.kaelHut.cabinetDoorPivot.rotation.y = 0;
    this.world.kaelHut.tableHelmProp.visible = false;
    this.setAtmosphereMood('daylight', 0);
    this.audio.setMusicZone('intro_village');
    this.audio.stopSpeech();

    void Promise.all([
      loadVRMCharacterFromUrl('models/player.vrm', {
        targetHeight: 1.08,
        wearShadowHelm: false,
        clothingTintHex: 0x3b4f6b,
        rimRole: 'npc',
        priority: true,
      }),
      loadVRMCharacterFromUrl('models/npc_female.vrm', {
        targetHeight: 1.66,
        clothingTintHex: 0x6d3b47,
        rimRole: 'npc',
        priority: true,
      }),
      loadVRMCharacterFromUrl('models/npc_male.vrm', {
        targetHeight: 1.8,
        clothingTintHex: 0x4b5544,
        rimRole: 'npc',
        priority: true,
      }),
      loadVRMCharacterFromUrl('models/enemy_raider.vrm', {
        targetHeight: 1.84,
        clothingTintHex: 0x16111c,
        rimRole: 'enemy',
        priority: true,
      }),
      loadVRMCharacterFromUrl('models/enemy_raider.vrm', {
        targetHeight: 1.82,
        clothingTintHex: 0x1a1423,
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
    attackProgress = 0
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
      hasSwordInHand: false,
    });
  }

  public updateIntro(dt: number, camera: THREE.PerspectiveCamera): { done: boolean; hud: CutsceneHUDState } {
    if (!this.introActorsReady && this.introLoadingStarted) {
      this.setAtmosphereMood('daylight', dt);
      const hutZ = this.world.kaelHut.center.z;
      camera.position.set(-4.2, 2.2, hutZ - 14.0);
      camera.lookAt(0, 1.2, hutZ - 4.0);
      return {
        done: false,
        hud: {
          ...DEFAULT_CUTSCENE_HUD,
          kind: 'intro',
          subtitleSpeaker: 'Erzähler',
          subtitleText: 'Vor zehntausend Jahren, im ruhigen Dorf Aschenbach...',
          progress: 0.01,
        },
      };
    }

    this.introElapsed += dt;
    const t = this.introElapsed;
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 2.1);

    const hutCenter = this.world.kaelHut.center;
    const hz = hutCenter.z; // 1378
    const { childKael, mother, father, intruderA, intruderB } = this.introActors;

    let subtitleSpeaker = '';
    let subtitleText = '';
    let showCabinetSlit = false;
    let showTimeSkipCard = false;
    let blackoutAlpha = 0;

    // Regen animieren falls sichtbar
    if (this.rainGroup.visible) {
      for (const drop of this.raindrops) {
        drop.mesh.position.y -= drop.speed * dt;
        if (drop.mesh.position.y < -0.5) {
          drop.mesh.position.y = 10.5;
        }
      }
    }

    if (t < 7.5) {
      // AKT 1: Kindheit (5 Jahre alt) bei warmem Tageslicht vor der Hütte
      this.setAtmosphereMood('daylight', dt, 0);
      this.rainGroup.visible = false;
      this.world.kaelHut.setDoorOpen(false);
      this.world.kaelHut.cabinetDoorPivot.rotation.y = 0;
      subtitleSpeaker = 'Erzähler';
      subtitleText = 'Vor zehntausend Jahren wuchs der fünfjährige Kael behütet bei seinen Eltern im Dorf Aschenbach auf.';

      this.fireCue('act1_open', () => {
        this.audio.setMusicZone('intro_village');
        this.audio.speak(subtitleText, 'narrator');
      });

      const playAngle = t * 1.35;
      const kx = Math.sin(playAngle) * 2.2;
      const kz = hz - 7.6 + Math.cos(playAngle * 1.4) * 1.3;
      const nextKx = Math.sin(playAngle + 0.08) * 2.2;
      const nextKz = hz - 7.6 + Math.cos((playAngle + 0.08) * 1.4) * 1.3;
      const ky = this.world.getGroundHeight(kx, kz);
      const kYaw = Math.atan2(nextKx - kx, nextKz - kz);
      this.poseActor(childKael, kx, ky, kz, kYaw, 2.8, dt, t, true);

      this.poseActor(mother, -1.6, 0.04, hz - 4.4, Math.PI, 0, dt, t, true);
      this.poseActor(father, 1.5, 0.04, hz - 4.3, Math.PI - 0.25, 0, dt, t, true);
      this.poseActor(intruderA, 0, -20, 0, 0, 0, dt, t, false);
      this.poseActor(intruderB, 0, -20, 0, 0, 0, dt, t, false);

      const camAngle = -0.38 + (t / 7.5) * 0.76;
      camera.position.set(Math.sin(camAngle) * 6.8, 1.95, hz - 13.8 + Math.cos(camAngle) * 1.4);
      this.camLookAt.set(kx * 0.45, 0.95, hz - 6.8);
      camera.lookAt(this.camLookAt);
    } else if (t < 14.5) {
      // AKT 2: Unwetter bricht aus & Verstecken im Holzkasten
      this.rainGroup.visible = true;
      this.fireCue('act2_storm', () => {
        this.lightningFlash = 1.15;
        this.audio.setMusicZone('intro_storm');
        this.audio.playThunderCrack();
        this.world.kaelHut.setDoorOpen(true);
      });
      this.setAtmosphereMood('storm', dt, this.lightningFlash);

      if (t < 11.2) {
        subtitleSpeaker = 'Mutter';
        subtitleText = 'Ein finsteres Unwetter! Schnell ins Haus, Kael — dunkle Gestalten schleichen um den Wald!';
        this.fireCue('act2_mother', () => {
          this.audio.speak(subtitleText, 'mother');
        });
        const p = THREE.MathUtils.clamp((t - 7.5) / 3.7, 0, 1);
        const kx = THREE.MathUtils.lerp(0.8, -1.4, p);
        const kz = THREE.MathUtils.lerp(hz - 7.4, hz - 0.6, p);
        this.poseActor(childKael, kx, 0.08, kz, 0, 4.1, dt, t, true);
        this.poseActor(mother, kx - 0.9, 0.08, kz + 0.35, 0.2, 4.2, dt, t, true);
        this.poseActor(father, kx + 0.9, 0.08, kz + 0.25, -0.2, 4.1, dt, t, true);

        camera.position.set(2.4, 1.8, hz - 6.8);
        this.camLookAt.set(kx, 1.0, kz);
        camera.lookAt(this.camLookAt);
      } else {
        subtitleSpeaker = 'Vater';
        subtitleText = 'Versteck dich hier im Holzkasten, mein Junge, und halte dich ganz still!';
        this.fireCue('act2_hide', () => {
          this.audio.playCabinetCreak();
          this.audio.speak(subtitleText, 'father');
        });
        const p = THREE.MathUtils.clamp((t - 11.2) / 3.0, 0, 1);
        const cab = this.world.kaelHut.cabinetPos;
        const kx = THREE.MathUtils.lerp(-1.4, cab.x, p);
        const kz = THREE.MathUtils.lerp(hz - 0.6, cab.z, p);
        this.poseActor(childKael, kx, cab.y, kz, Math.PI, p < 0.85 ? 2.4 : 0, dt, t, p < 0.92);
        this.poseActor(mother, -0.6, 0.08, hz - 1.2, -0.6, 0, dt, t, true);
        this.poseActor(father, -1.5, 0.08, hz - 0.5, -1.1, 0, dt, t, true);

        this.world.kaelHut.cabinetDoorPivot.rotation.y = p < 0.55 ? -1.35 : THREE.MathUtils.lerp(-1.35, -0.1, (p - 0.55) / 0.45);
        if (t > 13.7) {
          this.world.kaelHut.setDoorOpen(false);
        }

        camera.position.set(1.2, 1.55, hz + 1.8);
        this.camLookAt.set(cab.x + 0.3, 1.05, cab.z);
        camera.lookAt(this.camLookAt);
      }
    } else if (t < 25.0) {
      // AKT 3: First-Person-POV aus dem schmalen Kastenschlitz!
      showCabinetSlit = true;
      this.rainGroup.visible = true;
      this.world.kaelHut.cabinetDoorPivot.rotation.y = -0.1;
      this.poseActor(childKael, 0, -20, 0, 0, 0, dt, t, false);
      this.setAtmosphereMood('storm', dt, this.lightningFlash);

      const cab = this.world.kaelHut.cabinetPos;
      camera.position.set(cab.x, cab.y + 1.08, cab.z - 0.68);
      this.camLookAt.set(0.25, 1.12, hz - 3.3);
      camera.lookAt(this.camLookAt);

      if (t < 15.4) {
        subtitleSpeaker = 'Kael (Flüstern)';
        subtitleText = 'Schritte vor der Tür... Warum donnert es so laut?';
        this.poseActor(mother, -0.4, 0.08, hz - 1.4, Math.PI, 0, dt, t, true);
        this.poseActor(father, 0.7, 0.08, hz - 1.6, Math.PI, 0, dt, t, true);
        this.poseActor(intruderA, 0, -20, 0, 0, 0, dt, t, false);
        this.poseActor(intruderB, 0, -20, 0, 0, 0, dt, t, false);
      } else if (t < 21.0) {
        subtitleSpeaker = 'Fremder Assassine';
        subtitleText = 'Keine Überlebenden. Das Blut dieser Familie endet in dieser Nacht!';
        this.fireCue('act3_smash', () => {
          this.lightningFlash = 1.25;
          this.world.kaelHut.setDoorOpen(true);
          this.audio.playDoorSmash();
          this.audio.playThunderCrack();
        });
        this.fireCue('act3_voice', () => {
          this.audio.playHeavyBootStep();
          this.audio.speak(subtitleText, 'intruder');
        });
        if (t > 18.2) {
          this.fireCue('act3_clash1', () => {
            this.lightningFlash = 1.1;
            this.audio.playBladeClash();
          });
        }
        if (t > 19.3) {
          this.fireCue('act3_clash2', () => {
            this.lightningFlash = 0.95;
            this.audio.playBladeClash();
          });
        }

        const pIn = THREE.MathUtils.clamp((t - 15.4) / 2.2, 0, 1);
        const ax = THREE.MathUtils.lerp(-0.5, -0.35, pIn);
        const az = THREE.MathUtils.lerp(hz - 4.4, hz - 1.8, pIn);
        const bx = THREE.MathUtils.lerp(0.5, 0.65, pIn);
        const bz = THREE.MathUtils.lerp(hz - 4.7, hz - 2.0, pIn);
        const strike = t > 18.0 && t < 19.6 ? ((t - 18.0) * 1.4) % 1 : 0;
        this.poseActor(intruderA, ax, 0.08, az, 0.15, pIn < 1 ? 3.2 : 0, dt, t, true, strike);
        this.poseActor(intruderB, bx, 0.08, bz, -0.15, pIn < 1 ? 3.1 : 0, dt, t, true, strike);

        const parentsAlive = t < 19.4;
        this.poseActor(mother, -0.55, 0.08, hz - 1.0, Math.PI, 0, dt, t, parentsAlive);
        this.poseActor(father, 0.7, 0.08, hz - 1.2, Math.PI, 0, dt, t, parentsAlive);
      } else {
        subtitleSpeaker = 'Fremder Assassine';
        subtitleText = 'Niemand sonst hier... Wir verschwinden, bevor die Dorfwache erwacht.';
        this.poseActor(mother, 0, -20, 0, 0, 0, dt, t, false);
        this.poseActor(father, 0, -20, 0, 0, 0, dt, t, false);

        if (t < 23.0) {
          this.fireCue('act3_approach', () => {
            this.audio.playHeavyBootStep();
          });
          const pScan = THREE.MathUtils.clamp((t - 21.0) / 1.8, 0, 1);
          const ax = THREE.MathUtils.lerp(-0.35, -1.4, pScan);
          const az = THREE.MathUtils.lerp(hz - 1.8, hz - 0.1, pScan);
          this.poseActor(intruderA, ax, 0.08, az, -1.25, pScan < 0.7 ? 1.8 : 0, dt, t, true);
          this.poseActor(intruderB, 0.8, 0.08, hz - 2.2, -0.4, 0, dt, t, true);
        } else {
          this.fireCue('act3_leave', () => {
            this.audio.playHeavyBootStep();
            this.audio.speak(subtitleText, 'intruder');
          });
          const pOut = THREE.MathUtils.clamp((t - 23.0) / 2.0, 0, 1);
          const az = THREE.MathUtils.lerp(hz - 0.4, hz - 5.2, pOut);
          const bz = THREE.MathUtils.lerp(hz - 2.2, hz - 6.0, pOut);
          this.poseActor(intruderA, THREE.MathUtils.lerp(-1.4, -0.2, pOut), 0.08, az, Math.PI, 3.0, dt, t, true);
          this.poseActor(intruderB, THREE.MathUtils.lerp(0.8, 0.2, pOut), 0.08, bz, Math.PI, 3.2, dt, t, true);
        }
      }
    } else if (t < 29.5) {
      // AKT 4: Schwarzblende & 10.000-Jahre-Zeitsprung
      blackoutAlpha = 1;
      showTimeSkipCard = true;
      showCabinetSlit = false;
      this.rainGroup.visible = false;
      subtitleSpeaker = 'Erzähler';
      subtitleText = 'Zehntausend Jahre gingen ins Land... Doch ein Schwur aus Schatten vergisst nie.';

      this.fireCue('act4_timeskip', () => {
        this.audio.playTimeSkipBoom();
        this.audio.speak(subtitleText, 'narrator');
        this.disposeIntroActors();
        this.world.kaelHut.cabinetDoorPivot.rotation.y = 0;
        this.world.kaelHut.setDoorOpen(true);
        this.world.kaelHut.tableHelmProp.visible = true;

        // Erwachsenen Kael bereitstellen — konsequent mit Rücken zur Kamera!
        this.player.setHelmVisible(false);
        this.player.root.position.set(1.15, 0.08, hz - 0.35);
        this.player.root.rotation.set(0, Math.PI, 0);
        this.player.root.visible = true;
      });
    } else {
      // AKT 5: Erwachen & Helm aufsetzen — Kamera bleibt STRIKT hinter Kaels Rücken!
      const localT = t - 29.5;
      blackoutAlpha = Math.max(0, 1 - localT / 1.4);
      this.setAtmosphereMood('village', dt, 0);
      this.player.root.visible = true;
      this.player.root.position.set(1.15, 0.08, hz - 0.35);
      this.player.root.rotation.set(0, Math.PI, 0);

      this.fireCue('act5_wake', () => {
        this.audio.setMusicZone('village');
      });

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

      if (t >= 33.4) {
        this.fireCue('act5_helm', () => {
          this.world.kaelHut.tableHelmProp.visible = false;
          this.player.setHelmVisible(true);
          this.audio.playHelmetEquip();
          this.audio.speak('Es ist Zeit. Ich werde die Wahrheit in der Königsstadt finden.', 'kael');
        });
        subtitleSpeaker = 'Kael';
        subtitleText = 'Es ist Zeit. Ich werde die Wahrheit in der Königsstadt finden.';
      } else {
        subtitleSpeaker = 'Kael';
        subtitleText = 'Die alte Schmiedekunst... Mein Helm wartet noch immer auf dem Tisch.';
      }

      // STRIKTE RÜCKEN- / ÜBER-SCHULTER-KAMERA: Kaels Gesicht wird zu KEINEM Zeitpunkt gezeigt!
      const pCam = THREE.MathUtils.clamp(localT / 7.5, 0, 1);
      camera.position.set(
        THREE.MathUtils.lerp(1.52, 0.78, pCam),
        THREE.MathUtils.lerp(1.58, 1.48, pCam),
        THREE.MathUtils.lerp(hz + 1.55, hz + 0.95, pCam)
      );
      this.camLookAt.set(1.22, 1.24, hz - 1.35);
      camera.lookAt(this.camLookAt);
    }

    const done = t >= this.introDuration;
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
        timeSkipTitle: '10.000 Jahre später...',
        blackoutAlpha,
        lightningFlash: this.lightningFlash,
        progress: THREE.MathUtils.clamp(t / this.introDuration, 0, 1),
      },
    };
  }

  public skipIntro(): void {
    this.audio.stopSpeech();
    this.finishIntroCleanup();
  }

  private finishIntroCleanup(): void {
    this.introSessionToken += 1;
    this.disposeIntroActors();
    this.rainGroup.visible = false;
    this.lightningFlash = 0;
    this.world.kaelHut.cabinetDoorPivot.rotation.y = 0;
    this.world.kaelHut.setDoorOpen(true);
    this.world.kaelHut.tableHelmProp.visible = false;
    this.player.root.visible = true;
    this.player.setHelmVisible(true);
    this.setAtmosphereMood('village', 0);
    this.audio.setMusicZone('village');
  }

  public startFinale(): void {
    this.finaleElapsed = 0;
    this.triggeredCues.clear();
    this.rainGroup.visible = false;
    this.emberGroup.visible = true;
    this.emberGroup.position.set(0, 12, 340);

    this.player.root.visible = true;
    this.player.setHelmVisible(true);
    this.player.root.position.set(0, this.world.getGroundHeight(0, 412), 412);
    this.player.root.rotation.set(0, Math.PI, 0);

    this.setAtmosphereMood('city', 0);
    this.audio.setCombatActive(false);
    this.audio.setMusicZone('finale');
    this.audio.stopSpeech();
  }

  public updateFinale(dt: number, camera: THREE.PerspectiveCamera): { done: boolean; hud: CutsceneHUDState } {
    this.finaleElapsed += dt;
    const t = this.finaleElapsed;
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

    this.emberGroup.position.set(0, 16, 340);
    for (const e of this.embers) {
      const cyc = (t * e.speed * 0.14 + e.phase) % 1;
      e.mesh.position.set(e.baseX * 1.4, e.baseY + cyc * 32, e.baseZ * 1.4);
    }

    let subtitleSpeaker = 'Erzähler';
    let subtitleText = 'Vor Kael erheben sich die gewaltigen Mauern und brennenden Türme von Sonnenfeste.';
    if (t < 4.8) {
      this.fireCue('fin_1', () => {
        this.audio.speak(subtitleText, 'narrator');
      });
      const ang = THREE.MathUtils.lerp(0.65, -0.55, t / 4.8);
      camera.position.set(kPos.x + Math.sin(ang) * 7.2, kPos.y + 2.4, kPos.z + Math.cos(ang) * 7.2);
      this.camLookAt.set(0, 11.5, 365);
      camera.lookAt(this.camLookAt);
    } else {
      subtitleSpeaker = 'Erzähler';
      subtitleText = 'Hinter diesen fünf Ringen thront das Königliche Feuerschloss — und der Beginn deines wahren Schicksals.';
      this.fireCue('fin_2', () => {
        this.audio.speak(subtitleText, 'narrator');
      });
      const p = THREE.MathUtils.clamp((t - 4.8) / (this.finaleDuration - 4.8), 0, 1);
      const eased = 1 - Math.pow(1 - p, 2);
      camera.position.set(
        THREE.MathUtils.lerp(-3.5, 22.0, eased),
        THREE.MathUtils.lerp(4.0, 62.0, eased),
        THREE.MathUtils.lerp(424.0, 265.0, eased)
      );
      this.camLookAt.set(0, THREE.MathUtils.lerp(14, 48, eased), THREE.MathUtils.lerp(280, 0, eased));
      camera.lookAt(this.camLookAt);
    }

    const blackoutAlpha = t > this.finaleDuration - 1.2 ? THREE.MathUtils.clamp((t - (this.finaleDuration - 1.2)) / 1.2, 0, 1) : 0;
    const done = t >= this.finaleDuration;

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
        progress: THREE.MathUtils.clamp(t / this.finaleDuration, 0, 1),
      },
    };
  }

  public skipFinale(): void {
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
    this.disposeIntroActors();
    this.scene.remove(this.emberGroup);
    this.scene.remove(this.rainGroup);
  }
}
