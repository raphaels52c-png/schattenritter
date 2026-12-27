import * as THREE from 'three';
import {
  applyGraphicsQualityPreset,
  createConfiguredRenderer,
  handleViewportResize,
  setupLightingAndSky,
  type SkyAndLightingRig,
} from './animeShaders';
import { AudioManager, type BgmZone } from './audioManager';
import { beginNewVRMGeneration, PlayerCharacterController } from './characterSystem';
import { CombatAndVFXSystem, type PlayerHitEvent } from './combatSystem';
import { CutsceneDirector } from './cutsceneSystem';
import { clearGameState, loadGameState, saveGameState } from './saveSystem';
import { buildWorld } from './worldBuilder';
import type {
  ActiveDialogue,
  AtmosphereMood,
  CharacterActionState,
  CutsceneHUDState,
  EnemyHUDMarker,
  FastTravelPoint,
  FloatingDamageNumber,
  GamePhase,
  GraphicsQuality,
  HUDState,
  InventoryItem,
  InventoryItemId,
  NearbyInteractInfo,
  NPCData,
  NPCDialogueLine,
  PlayerUpgrades,
  QuestState,
  SaveSummaryHUD,
  SkillSlotHUD,
  StoryChapterSummary,
  StoryStepId,
  TutorialBannerState,
  WorldData,
  WorldPickupItem,
} from './types';

interface ActiveDamageItem {
  id: number;
  amount: number;
  worldPos: THREE.Vector3;
  age: number;
  lifetime: number;
  isCrit: boolean;
  isAmbush: boolean;
  isSkill?: boolean;
  isPlayerHit?: boolean;
  label?: string;
}

type ActiveSkillKind = null | 'Q' | 'E' | 'R';

const STORY_STEP_ORDER: StoryStepId[] = [
  'prologue_leave_hut',
  'prologue_read_poster',
  'prologue_forest_journey',
  'ch1_talk_aldric',
  'ch1_patrol_bridges',
  'ch1_talk_captain',
  'ch2_investigate_harbor',
  'ch2_defeat_scouts',
  'ch2_report_aldric',
  'ch3_climb_citadel',
  'ch3_defeat_boss',
  'ch3_victory_return',
  'campaign_completed',
];

function stepIndex(step: StoryStepId): number {
  return STORY_STEP_ORDER.indexOf(step);
}

/**
 * Zentrale 3D-Game-Engine für "Schattenritter":
 * - Direktes WebGL2-MSAA-Rendering + echtes Low/Med/High Preset (<120 Draw-Calls, 50-60 FPS)
 * - 5-Ring-Riesenstadt, 3x größeres begehbares Königsschloss, 1.35km entferntes Startdorf Aschenbach
 * - 4 Schnellreise-Wegschreine [T], Schwebemodus [V], 3-Kapitel-Story [J], Q/E/R/Shift-Skills
 */
export class SchattenritterEngine {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly onHUDUpdate: (state: HUDState) => void;

  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly skyRig: SkyAndLightingRig;

  private readonly world: WorldData;
  private readonly player: PlayerCharacterController;
  private readonly combat: CombatAndVFXSystem;
  private readonly audio = new AudioManager();
  private readonly cutscene: CutsceneDirector;

  // Welt-Grenzen (Nordgebirge bis Süd-Startdorf Aschenbach bei z = 1350!)
  private readonly worldMinX = -520;
  private readonly worldMaxX = 520;
  private readonly worldMinZ = -460;
  private readonly worldMaxZ = 1460;

  // Spiel-Phase (Startet auf dem Titelbildschirm -> Intro-Cutscene -> Spiel -> Finale -> Abschluss)
  private gamePhase: GamePhase = 'title';
  private cutsceneHUD: CutsceneHUDState | null = null;
  private tutorialBanner: TutorialBannerState | null = null;
  private tutorialBannerTimer = 0;
  private readonly shownTutorials = new Set<string>();
  private currentMood: AtmosphereMood = 'title';

  // Inventar [I], Währung, Audio-Steuerung & Poster-Modal
  private inventoryOpen = false;
  private inventory: InventoryItem[] = [];
  private gold = 0;
  private audioMuted = false;
  private audioVolume = 0.7;
  private posterModalOpen = false;
  private prologueStats = { banditsDefeated: 0, itemsCollected: 0, goldEarned: 0 };
  private footstepDist = 0;

  // Grafik-Qualität & Live-Performance-Metriken
  private graphicsQuality: GraphicsQuality = 'medium';
  private currentFps = 60;
  private lastDrawCalls = 0;
  private fpsFrames = 0;
  private fpsAccum = 0;
  private lastPlayerGroundY = 0;
  private lastCamGroundX = Number.NaN;
  private lastCamGroundZ = Number.NaN;
  private lastCamGroundY = 0;
  private readonly npcCandidatePool: { npc: NPCData | null; distSq: number; isTalking: boolean }[] = [];
  private npcCandidateCount = 0;

  // Spieler-Physik & realistisches Movement (Start im abgeranzten Dorf Aschenbach mit Blick nach Norden)
  private readonly playerPos = new THREE.Vector3(0, 0, 1364);
  private readonly playerVel = new THREE.Vector3();
  private playerYaw = Math.PI;
  private readonly playerQuat = new THREE.Quaternion();
  private readonly targetQuat = new THREE.Quaternion();
  private isGrounded = true;
  private wasGrounded = true;
  private turnLean = 0;
  private landingSquash = 0;
  private moveMode: 'idle' | 'walk' | 'run' | 'sprint' | 'hover' = 'idle';
  private isHoverMode = false;
  private hoverWispAccum = 0;
  private saveSummary: SaveSummaryHUD | null = null;
  private autoSaveTimer = 0;
  private readonly lastSafePos = new THREE.Vector3(0, 0, 1364);
  private lastSafeYaw = Math.PI;
  private colliderDebugEnabled = false;
  private colliderDebugGroup: THREE.Group | null = null;

  // Spieler-Werte, Level & Upgrades
  private hp = 160;
  private maxHp = 160;
  private attackPower = 26;
  private shadowEnergy = 100;
  private maxShadowEnergy = 100;
  private level = 1;
  private xp = 0;
  private xpToNext = 120;
  private defeatedCount = 0;
  private upgrades: PlayerUpgrades = {
    smithForgedBlade: false,
    guildShadowBlessing: false,
    smithAvailable: false,
    guildAvailable: false,
  };

  // Third-Person Action-Kamera (yaw = 0 -> Kamera hinter dem Spieler, blickt nach Norden -Z)
  private targetCamYaw = 0;
  private camYaw = 0;
  private targetCamPitch = 0.22;
  private camPitch = 0.22;
  private targetCamDist = 5.4;
  private camDist = 5.4;
  private currentFov = 58;
  private cameraShake = 0;
  private isPointerLocked = false;

  // Input-Status
  private readonly keys = new Set<string>();
  private readonly mouseNDC = new THREE.Vector2(0, 0);
  private readonly raycaster = new THREE.Raycaster();

  // 3-Hit-Schwertkombo & Hit-Stop ("Game Feel")
  private comboStep = 0;
  private attackTimer = 0;
  private attackDuration = 0.36;
  private attackArcTriggered = false;
  private attackHitTriggered = false;
  private comboQueued = false;
  private comboResetTimer = 0;
  private hitStopTimer = 0;
  private lastKeyWDownTime = 0;
  private doubleTapSprintActive = false;
  private sprintAfterimageAccum = 0;
  private isSprintingNow = false;
  private ultCinematicTimer = 0;
  private ultFlashAlpha = 0;

  // Aktive Kampf-Skills (Q / E / R) & Cooldowns
  private activeSkill: ActiveSkillKind = null;
  private skillTimer = 0;
  private skillDuration = 0.4;
  private skillHitTriggered = false;
  private tempestTickCount = 0;
  private invulnerableTimer = 0;

  private skillQCooldown = 0;
  private readonly skillQMaxCooldown = 5.0;
  private readonly skillQCost = 18;

  private skillECooldown = 0;
  private readonly skillEMaxCooldown = 7.0;
  private readonly skillECost = 22;

  private skillRCooldown = 0;
  private readonly skillRMaxCooldown = 16.0;
  private readonly skillRCost = 55;

  // Spezialfähigkeit: Schatten-Teleportation (Shift, 0.1x Zeitlupe, max. 35m)
  private isShadowAiming = false;
  private worldTimeScale = 1.0;
  private shadowCooldown = 0;
  private readonly shadowMaxCooldown = 4.0;
  private readonly shadowCost = 20;
  private readonly shadowMaxRange = 35.0;
  private readonly shadowTargetPos = new THREE.Vector3();
  private shadowTargetValid = false;
  private shadowTargetDist = 0;
  private ambushBuffRemaining = 0;

  // 3-Kapitel-Hauptstory + Prolog, Quest-Log [J] & Schnellreise-Wegschreine [T]
  private storyStep: StoryStepId = 'prologue_leave_hut';
  private readonly visitedBridges = new Set<string>();
  private scoutsDefeatedInCh2 = 0;
  private bossDefeated = false;
  private questLogOpen = false;
  private fastTravelOpen = false;

  // Interaktion (NPCs, Wegschreine, Poster, Pickups oder Story-Spuren auf dem Hafensteg)
  private nearbyNPC: NPCData | null = null;
  private nearbyWayshrine: FastTravelPoint | null = null;
  private nearbyPickup: WorldPickupItem | null = null;
  private nearRecruitmentPoster = false;
  private nearHarborClue = false;
  private activeDialogue: ActiveDialogue | null = null;

  // Dezenter goldener 3D-Zielmarker (hilft Orientierung in der großen Welt!)
  private readonly waypointGroup = new THREE.Group();
  private readonly waypointBeamMat: THREE.MeshBasicMaterial;
  private readonly waypointRing: THREE.Mesh;

  // Schwebende Schadenszahlen & Toast
  private damageItems: ActiveDamageItem[] = [];
  private nextDamageId = 1;
  private toastMessage: string | null = null;
  private toastTimer = 0;

  // Loop & Timing
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private rawElapsed = 0;
  private worldElapsed = 0;
  private hudEmitAccumulator = 0;
  private disposed = false;

  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpDesiredDir = new THREE.Vector3();
  private readonly tmpObjectivePos = new THREE.Vector3();
  private readonly centerNDC = new THREE.Vector2(0, 0);
  private readonly tmpCamPivot = new THREE.Vector3();
  private readonly tmpCamDesired = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly camFrustum = new THREE.Frustum();
  private readonly camProjScreenMatrix = new THREE.Matrix4();
  private readonly tmpNPCSphere = new THREE.Sphere(new THREE.Vector3(), 1.5);

  constructor(container: HTMLElement, onHUDUpdate: (state: HUDState) => void) {
    this.container = container;
    this.onHUDUpdate = onHUDUpdate;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.canvas = document.createElement('canvas');
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    this.container.appendChild(this.canvas);

    // camera.near = 0.5, camera.far = 1400 für maximale Depth-Precision & Laptop-Performance
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.5, 1400);
    this.renderer = createConfiguredRenderer(this.canvas, width, height, this.graphicsQuality);
    this.skyRig = setupLightingAndSky(this.scene);

    beginNewVRMGeneration();
    this.world = buildWorld();
    this.scene.add(this.world.worldGroup);

    this.player = new PlayerCharacterController(this.scene);
    this.playerPos.copy(this.world.playerSpawn);
    this.playerPos.y = this.world.getGroundHeight(this.playerPos.x, this.playerPos.z);
    this.lastPlayerGroundY = this.playerPos.y;
    this.player.root.position.copy(this.playerPos);
    this.playerQuat.setFromAxisAngle(this.upAxis, this.playerYaw);
    this.player.root.quaternion.copy(this.playerQuat);
    this.player.root.visible = false;
    this.scene.add(this.player.root);

    this.combat = new CombatAndVFXSystem(
      this.scene,
      this.world.enemySpawns,
      this.world.citadelCourtyardCenter,
      this.world.bossArenaRadius
    );
    this.combat.setBarricade(this.world.barricade, (dmg, destroyed, pos) => {
      this.audio.playBarricadeCrack(destroyed);
      this.hitStopTimer = destroyed ? 0.06 : 0.03;
      this.cameraShake = Math.max(this.cameraShake, destroyed ? 0.22 : 0.1);
      this.spawnDamageNumber(
        pos,
        dmg,
        destroyed,
        false,
        false,
        destroyed ? 'VERHAU ZERSCHMETTERT!' : undefined,
        destroyed
      );
      if (destroyed) {
        this.showToast('Waldverhau zerschmettert! Der Weg durch den Tannenwald ist frei!');
        this.persistAutoSave();
        this.emitHUD();
      }
    });
    this.combat.setAudioHooks(() => {
      this.audio.playCombatGrunt('enemy', 'attack');
    });

    this.cutscene = new CutsceneDirector(this.scene, this.world, this.player, this.audio, (mood, dt, flash) => {
      this.skyRig.setAtmosphereMood(mood, dt, flash);
    });
    this.skyRig.setAtmosphereMood('title', 0);

    // Dezenter goldener 3D-Story-Wegpunkt (Lichtstrahl + Bodenring)
    this.waypointBeamMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.42, 18.0, 12, 1, true), this.waypointBeamMat);
    beam.position.y = 9.0;
    this.waypointGroup.add(beam);

    this.waypointRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.32, 28),
      new THREE.MeshBasicMaterial({
        color: 0xfde68a,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.waypointRing.rotation.x = -Math.PI / 2;
    this.waypointRing.position.y = 0.08;
    this.waypointGroup.add(this.waypointRing);
    this.waypointGroup.visible = false;
    this.scene.add(this.waypointGroup);

    // Initiales Medium-Grafikpreset anwenden
    this.setGraphicsQuality('medium', true);
    this.refreshSaveSummary();

    this.bindEvents();
    this.start();

    void this.player.initialize().then((source) => {
      if (!this.disposed) {
        if (source === 'glb') {
          this.showToast('Eigenes 3D-Modell (/player.glb) geladen!');
        }
        this.emitHUD();
      }
    });
  }

  // -------------------------------------------------------------------------
  // Öffentliche Steuerungs-API für React HUD
  // -------------------------------------------------------------------------

  private refreshSaveSummary(): void {
    const existing = loadGameState(STORY_STEP_ORDER);
    this.saveSummary = existing
      ? { level: existing.level, region: existing.regionName, savedAt: existing.savedAt }
      : null;
  }

  private persistAutoSave(): void {
    if (this.gamePhase !== 'playing') return;
    const pos = this.isGrounded && !this.isHoverMode && this.hp > 0 ? this.playerPos : this.lastSafePos;
    const yaw = this.isGrounded && !this.isHoverMode && this.hp > 0 ? this.playerYaw : this.lastSafeYaw;
    const regionName = this.world.getRegionName(pos.x, pos.z);
    const savedAt = Date.now();
    saveGameState({
      version: 1,
      savedAt,
      storyStep: this.storyStep,
      safePos: { x: pos.x, y: pos.y, z: pos.z, yaw },
      regionName,
      hp: Math.max(1, Math.ceil(this.hp)),
      maxHp: this.maxHp,
      attackPower: this.attackPower,
      shadowEnergy: Math.round(this.shadowEnergy),
      maxShadowEnergy: this.maxShadowEnergy,
      level: this.level,
      xp: this.xp,
      xpToNext: this.xpToNext,
      gold: this.gold,
      defeatedCount: this.defeatedCount,
      scoutsDefeatedInCh2: this.scoutsDefeatedInCh2,
      bossDefeated: this.bossDefeated,
      visitedBridges: Array.from(this.visitedBridges),
      upgrades: { ...this.upgrades },
      inventory: this.inventory.filter((it) => it.count > 0).map((it) => ({ id: it.id, count: it.count })),
      posterCollected: this.world.recruitmentPoster.collected,
      barricadeDestroyed: this.world.barricade.destroyed,
      prologueStats: { ...this.prologueStats },
    });
    this.saveSummary = { level: this.level, region: regionName, savedAt };
  }

  private handlePageSave = (): void => {
    this.persistAutoSave();
  };

  public continueSavedGame(): void {
    this.audio.unlock();
    this.audio.playUiClick();
    const save = loadGameState(STORY_STEP_ORDER);
    if (!save) {
      this.saveSummary = null;
      this.showToast('Kein gültiger Speicherstand gefunden — neues Spiel startet.');
      this.startPrologue();
      return;
    }

    this.resetWorldForPrologue();
    this.storyStep = save.storyStep;
    this.hp = Math.max(1, Math.min(save.maxHp, save.hp));
    this.maxHp = save.maxHp;
    this.attackPower = save.attackPower;
    this.shadowEnergy = Math.max(0, Math.min(save.maxShadowEnergy, save.shadowEnergy));
    this.maxShadowEnergy = save.maxShadowEnergy;
    this.level = save.level;
    this.xp = save.xp;
    this.xpToNext = save.xpToNext;
    this.gold = save.gold;
    this.defeatedCount = save.defeatedCount;
    this.scoutsDefeatedInCh2 = save.scoutsDefeatedInCh2;
    this.bossDefeated = save.bossDefeated;
    this.visitedBridges.clear();
    for (const bid of save.visitedBridges) this.visitedBridges.add(bid);
    this.upgrades = { ...save.upgrades };
    this.prologueStats = { ...save.prologueStats };
    this.inventory = [];
    for (const slot of save.inventory) {
      this.addInventoryItem(slot.id, slot.count);
    }

    this.world.recruitmentPoster.collected = save.posterCollected;
    if (save.barricadeDestroyed && !this.world.barricade.destroyed) {
      this.world.barricade.takeDamage(this.world.barricade.maxHp + 100);
    }

    const groundY = this.world.getGroundHeight(save.safePos.x, save.safePos.z);
    this.playerPos.set(save.safePos.x, groundY, save.safePos.z);
    this.lastSafePos.copy(this.playerPos);
    this.playerYaw = save.safePos.yaw;
    this.lastSafeYaw = save.safePos.yaw;
    this.targetCamYaw = save.safePos.yaw - Math.PI;
    this.camYaw = this.targetCamYaw;
    this.playerVel.set(0, 0, 0);
    this.isGrounded = true;
    this.wasGrounded = true;
    this.isHoverMode = false;
    this.autoSaveTimer = 0;

    this.player.root.position.copy(this.playerPos);
    this.playerQuat.setFromAxisAngle(this.upAxis, this.playerYaw);
    this.player.root.quaternion.copy(this.playerQuat);
    this.player.root.visible = true;
    this.player.setHelmVisible(true);
    this.world.kaelHut.setEra('kael');
    this.world.kaelHut.setDoorOpen(true);
    this.world.kaelHut.tableHelmProp.visible = false;

    this.cutscene.setTitleEmbersVisible(false);
    this.cutsceneHUD = null;
    this.gamePhase = 'playing';

    const mood: AtmosphereMood = this.playerPos.z > 1288 ? 'village' : this.playerPos.z > 505 ? 'forest' : 'city';
    this.skyRig.setAtmosphereMood(mood, 0);
    this.currentMood = mood;
    this.audio.setMusicZone(mood as BgmZone);
    this.saveSummary = { level: save.level, region: save.regionName, savedAt: save.savedAt };
    this.showToast(`Spielstand geladen: Lv. ${save.level} · ${save.regionName}`);
    this.requestPointerLock();
    this.emitHUD();
  }

  public startPrologue(): void {
    this.audio.unlock();
    this.audio.playUiClick();
    clearGameState();
    this.saveSummary = null;
    this.resetWorldForPrologue();
    this.storyStep = 'prologue_leave_hut';
    this.gamePhase = 'intro_cutscene';
    this.cutscene.startIntro();
    this.emitHUD();
  }

  public startFreeMode(): void {
    this.audio.unlock();
    this.audio.playUiClick();
    this.resetWorldForPrologue();
    this.storyStep = 'ch1_talk_aldric';
    this.gamePhase = 'playing';
    this.cutsceneHUD = null;
    this.cutscene.setTitleEmbersVisible(false);

    this.world.kaelHut.setEra('kael');
    this.world.kaelHut.setDoorOpen(true);
    this.world.kaelHut.tableHelmProp.visible = false;
    this.player.setHelmVisible(true);
    const sy = this.world.getGroundHeight(0, 1364);
    this.playerPos.set(0, sy, 1364);
    this.playerYaw = Math.PI;
    this.targetCamYaw = 0;
    this.camYaw = 0;
    this.player.root.position.copy(this.playerPos);
    this.playerQuat.setFromAxisAngle(this.upAxis, this.playerYaw);
    this.player.root.quaternion.copy(this.playerQuat);
    this.player.root.visible = true;

    this.skyRig.setAtmosphereMood('village', 0);
    this.currentMood = 'village';
    this.audio.setMusicZone('village');
    this.showToast('Freier Modus: Reise nach Norden zur Metropole Sonnenfeste!');
    this.requestPointerLock();
    this.emitHUD();
  }

  public skipCutscene(): void {
    this.audio.unlock();
    this.audio.playUiClick();
    if (this.gamePhase === 'intro_cutscene') {
      this.cutscene.skipIntro();
      this.enterHutAfterIntro();
    } else if (this.gamePhase === 'finale_cutscene') {
      this.cutscene.skipFinale();
      this.enterPrologueComplete();
    }
  }

  public returnToTitle(): void {
    this.persistAutoSave();
    this.audio.playUiClick();
    this.audio.stopSpeech();
    this.audio.setCombatActive(false);
    this.audio.setMusicZone('title');
    if (this.gamePhase === 'intro_cutscene') {
      this.cutscene.skipIntro();
    } else if (this.gamePhase === 'finale_cutscene') {
      this.cutscene.skipFinale();
    }
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.activeDialogue = null;
    this.questLogOpen = false;
    this.fastTravelOpen = false;
    this.inventoryOpen = false;
    this.posterModalOpen = false;
    this.keys.clear();
    this.gamePhase = 'title';
    this.cutsceneHUD = null;
    this.player.root.visible = false;
    this.cutscene.setTitleEmbersVisible(true);
    this.skyRig.setAtmosphereMood('title', 0);
    this.currentMood = 'title';
    this.emitHUD();
  }

  public continueFreeExplore(): void {
    this.audio.unlock();
    this.audio.playUiClick();
    this.cutscene.setTitleEmbersVisible(false);
    this.gamePhase = 'playing';
    this.cutsceneHUD = null;
    this.storyStep = 'ch1_talk_aldric';

    const gateY = this.world.getGroundHeight(0, 368);
    this.playerPos.set(0, gateY, 368);
    this.playerVel.set(0, 0, 0);
    this.playerYaw = Math.PI;
    this.targetCamYaw = 0;
    this.camYaw = 0;
    this.player.root.position.copy(this.playerPos);
    this.playerQuat.setFromAxisAngle(this.upAxis, this.playerYaw);
    this.player.root.quaternion.copy(this.playerQuat);
    this.player.root.visible = true;
    this.player.setHelmVisible(true);

    this.skyRig.setAtmosphereMood('city', 0);
    this.currentMood = 'city';
    this.audio.setMusicZone('city');
    this.showToast('Willkommen in Sonnenfeste! Kapitel 1 erwartet dich am Großen Marktplatz.');
    this.requestPointerLock();
    this.emitHUD();
  }

  private resetWorldForPrologue(): void {
    this.audio.stopSpeech();
    this.audio.setCombatActive(false);
    this.hp = 160;
    this.maxHp = 160;
    this.attackPower = 26;
    this.shadowEnergy = 100;
    this.maxShadowEnergy = 100;
    this.level = 1;
    this.xp = 0;
    this.xpToNext = 120;
    this.defeatedCount = 0;
    this.scoutsDefeatedInCh2 = 0;
    this.bossDefeated = false;
    this.visitedBridges.clear();
    this.upgrades = {
      smithForgedBlade: false,
      guildShadowBlessing: false,
      smithAvailable: false,
      guildAvailable: false,
    };

    this.inventory = [];
    this.gold = 0;
    this.prologueStats = { banditsDefeated: 0, itemsCollected: 0, goldEarned: 0 };
    this.shownTutorials.clear();
    this.tutorialBanner = null;
    this.tutorialBannerTimer = 0;
    this.activeDialogue = null;
    this.questLogOpen = false;
    this.fastTravelOpen = false;
    this.inventoryOpen = false;
    this.posterModalOpen = false;
    this.isHoverMode = false;
    this.isShadowAiming = false;
    this.worldTimeScale = 1.0;
    this.activeSkill = null;
    this.attackTimer = 0;
    this.playerVel.set(0, 0, 0);
    this.damageItems = [];
    this.keys.clear();

    this.world.barricade.reset();
    this.world.recruitmentPoster.collected = false;
    for (let i = 0; i < this.world.pickups.length; i++) {
      const p = this.world.pickups[i];
      if (i < 11) {
        p.collected = false;
        p.group.visible = true;
      } else {
        p.collected = true;
        p.group.visible = false;
      }
    }
    this.combat.resetAllEnemies(this.world.getGroundHeight);
  }

  private enterHutAfterIntro(): void {
    this.gamePhase = 'playing';
    this.cutsceneHUD = null;
    this.cutscene.setTitleEmbersVisible(false);
    this.storyStep = 'prologue_leave_hut';

    this.playerPos.copy(this.world.kaelHut.interiorSpawn);
    this.playerVel.set(0, 0, 0);
    this.playerYaw = Math.PI;
    this.targetCamYaw = 0;
    this.camYaw = 0;
    this.isGrounded = true;
    this.wasGrounded = true;
    this.player.root.position.copy(this.playerPos);
    this.playerQuat.setFromAxisAngle(this.upAxis, this.playerYaw);
    this.player.root.quaternion.copy(this.playerQuat);
    this.player.root.visible = true;
    this.player.setHelmVisible(true);
    this.world.kaelHut.setEra('kael');
    this.world.kaelHut.setDoorOpen(true);
    this.world.kaelHut.tableHelmProp.visible = false;

    this.skyRig.setAtmosphereMood('village', 0);
    this.currentMood = 'village';
    this.audio.setMusicZone('village');
    this.showTutorial(
      'hut_awakening',
      'Erwachen in Kaels Hütte',
      'WASD Bewegen · Maus Umschauen · [I] Inventar',
      'Tritt durch die offene Tür nach draußen auf den Dorfplatz von Aschenbach!'
    );
    this.requestPointerLock();
    this.emitHUD();
  }

  private enterPrologueComplete(): void {
    this.audio.stopSpeech();
    this.audio.setCombatActive(false);
    this.audio.setMusicZone('finale');
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.keys.clear();
    this.gamePhase = 'prologue_complete';
    this.cutsceneHUD = null;
    this.cutscene.setTitleEmbersVisible(true);
    this.emitHUD();
  }

  private showTutorial(id: string, title: string, keys: string, description: string): void {
    if (this.shownTutorials.has(id)) return;
    this.shownTutorials.add(id);
    this.tutorialBanner = { id, title, keys, description };
    this.tutorialBannerTimer = 8.0;
    this.emitHUD();
  }

  public toggleInventory(forceState?: boolean): void {
    if (this.gamePhase !== 'playing') return;
    const next = forceState !== undefined ? forceState : !this.inventoryOpen;
    this.inventoryOpen = next;
    this.audio.playInventoryToggle(next);
    if (this.inventoryOpen) {
      this.questLogOpen = false;
      this.fastTravelOpen = false;
      this.posterModalOpen = false;
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
      this.keys.clear();
    }
    this.emitHUD();
  }

  public useInventoryItem(itemId: InventoryItemId): void {
    const slot = this.inventory.find((i) => i.id === itemId && i.count > 0);
    if (!slot) return;

    if (itemId === 'health_potion') {
      if (this.hp >= this.maxHp) {
        this.showToast('Deine Lebenspunkte sind bereits voll!');
        this.emitHUD();
        return;
      }
      slot.count -= 1;
      this.hp = Math.min(this.maxHp, this.hp + 60);
      this.audio.playPotionDrink();
      this.combat.spawnShockwave(this.playerPos.clone().setY(this.playerPos.y + 0.14), 2.2, 0xef4444);
      this.showToast('Heiltrank getrunken (+60 HP)!');
    } else if (itemId === 'shadow_elixir') {
      if (this.shadowEnergy >= this.maxShadowEnergy) {
        this.showToast('Schatten-Energie ist bereits vollständig aufgeladen!');
        this.emitHUD();
        return;
      }
      slot.count -= 1;
      this.shadowEnergy = Math.min(this.maxShadowEnergy, this.shadowEnergy + 50);
      this.audio.playPotionDrink();
      this.combat.spawnShockwave(this.playerPos.clone().setY(this.playerPos.y + 0.14), 2.4, 0xa855f7);
      this.showToast('Schatten-Elixier konsumiert (+50 Schatten-Energie)!');
    } else if (itemId === 'rusty_whetstone') {
      slot.count -= 1;
      this.attackPower += 4;
      this.audio.playWhetstoneUse();
      this.combat.spawnSlashSparks(this.playerPos.clone().add(new THREE.Vector3(0, 1.1, 0)), 18, true);
      this.showToast('Rostiger Wetzstein angewendet (+4 Angriffskraft dauerhaft!)');
    } else if (itemId === 'recruitment_poster') {
      this.inventoryOpen = false;
      this.posterModalOpen = true;
      this.audio.playUiClick();
    }

    this.inventory = this.inventory.filter((it) => it.count > 0);
    this.persistAutoSave();
    this.emitHUD();
  }

  public closePosterModal(): void {
    this.posterModalOpen = false;
    this.audio.playUiClick();
    if (this.gamePhase === 'playing') {
      this.requestPointerLock();
    }
    this.emitHUD();
  }

  public toggleAudioMute(): void {
    this.audio.unlock();
    this.audioMuted = this.audio.toggleMute();
    this.emitHUD();
  }

  public setAudioVolume(volume: number): void {
    this.audio.unlock();
    this.audio.setVolume(volume);
    const st = this.audio.getState();
    this.audioMuted = st.muted;
    this.audioVolume = st.volume;
    this.emitHUD();
  }

  private addInventoryItem(itemId: InventoryItemId, amount: number): void {
    const meta: Record<InventoryItemId, Omit<InventoryItem, 'count'>> = {
      health_potion: {
        id: 'health_potion',
        name: 'Heiltrank',
        category: 'consumable',
        description: 'Kräuter-Tinktur aus Aschenbach. Lindert selbst tiefe Schnittwunden im Kampf.',
        effectText: 'Stellt sofort +60 HP wieder her.',
        icon: 'potion',
      },
      shadow_elixir: {
        id: 'shadow_elixir',
        name: 'Schatten-Elixier',
        category: 'consumable',
        description: 'Kristallisierte Schattenessenz in einer dunklen Phiole.',
        effectText: 'Regeneriert +50 Schatten-Energie.',
        icon: 'elixir',
      },
      rusty_whetstone: {
        id: 'rusty_whetstone',
        name: 'Rostiger Wetzstein',
        category: 'upgrade',
        description: 'Ein grober Schleifstein. Verleiht Kaels schartigem Ritterschwert tödliche Schärfe.',
        effectText: 'Steigert Angriffskraft dauerhaft um +4.',
        icon: 'whetstone',
      },
      recruitment_poster: {
        id: 'recruitment_poster',
        name: 'Königlicher Rekrutierungs-Aushang',
        category: 'quest',
        description: 'Bekanntmachung der Feuer-Dynastie: Qualifikation für die Königliche Leibwache am Südtor!',
        effectText: 'Kann jederzeit erneut gelesen werden.',
        icon: 'poster',
      },
    };
    const existing = this.inventory.find((i) => i.id === itemId);
    if (existing) {
      existing.count += amount;
    } else {
      this.inventory.push({ ...meta[itemId], count: amount });
    }
  }

  private collectWorldPickup(pickup: WorldPickupItem): void {
    if (pickup.collected) return;
    pickup.collected = true;
    pickup.group.visible = false;
    this.audio.playItemPickup();
    this.prologueStats.itemsCollected += 1;

    if (pickup.itemId === 'gold') {
      this.gold += pickup.amount;
      this.prologueStats.goldEarned += pickup.amount;
      this.showToast(`+${pickup.amount} Goldmünzen erhalten`);
    } else {
      this.addInventoryItem(pickup.itemId, pickup.amount);
      this.showToast(`Item erhalten: ${pickup.name} [I]`);
    }
    this.combat.spawnShadowBurst(pickup.position.clone().add(new THREE.Vector3(0, 0.5, 0)), 10, true, false);
    this.persistAutoSave();
    this.emitHUD();
  }

  private readRecruitmentPoster(): void {
    this.audio.playUiClick();
    if (!this.world.recruitmentPoster.collected) {
      this.world.recruitmentPoster.collected = true;
      this.addInventoryItem('recruitment_poster', 1);
      this.prologueStats.itemsCollected += 1;
    }
    if (this.storyStep === 'prologue_read_poster') {
      this.storyStep = 'prologue_forest_journey';
      this.persistAutoSave();
      this.grantXP(35);
      this.audio.speak('Qualifikation für die Königliche Leibwache! Meine Reise beginnt im Düsterwald.', 'kael', 'voice_poster');
    }
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.keys.clear();
    this.posterModalOpen = true;
    this.emitHUD();
  }

  public setGraphicsQuality(quality: GraphicsQuality, silent = false): void {
    this.graphicsQuality = quality;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    applyGraphicsQualityPreset(this.renderer, this.camera, this.skyRig, w, h, quality);
    this.world.animatedObjects.setGraphicsQuality(quality);
    this.combat.setGraphicsQuality(quality);
    if (!silent) {
      const label =
        quality === 'low'
          ? 'Niedrig (0.75× · Max FPS)'
          : quality === 'high'
            ? 'Hoch (1.0× · Alle Details)'
            : 'Mittel (0.85× · Laptop-60FPS)';
      this.showToast(`Grafik-Qualität: ${label}`);
      this.emitHUD();
    }
  }

  public toggleQuestLog(forceState?: boolean): void {
    if (this.gamePhase !== 'playing') return;
    const next = forceState !== undefined ? forceState : !this.questLogOpen;
    this.questLogOpen = next;
    this.audio.playUiClick();
    if (this.questLogOpen) {
      this.fastTravelOpen = false;
      this.inventoryOpen = false;
      this.posterModalOpen = false;
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
      this.keys.clear();
    }
    this.emitHUD();
  }

  public toggleFastTravel(forceState?: boolean): void {
    if (this.gamePhase !== 'playing') return;
    const next = forceState !== undefined ? forceState : !this.fastTravelOpen;
    this.fastTravelOpen = next;
    this.audio.playUiClick();
    if (this.fastTravelOpen) {
      this.questLogOpen = false;
      this.inventoryOpen = false;
      this.posterModalOpen = false;
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
      this.keys.clear();
    }
    this.emitHUD();
  }

  public fastTravelTo(id: string): void {
    const shrine = this.world.wayshrines.find((ws) => ws.id === id);
    if (!shrine) return;

    this.audio.playShiftTeleport();
    this.combat.spawnShadowBurst(this.playerPos.clone().add(new THREE.Vector3(0, 0.85, 0)), 18, true, true);

    const destX = shrine.position.x - 2.8;
    const destZ = shrine.position.z + 1.8;
    const destY = this.world.getGroundHeight(destX, destZ);
    this.playerPos.set(destX, destY, destZ);
    this.playerVel.set(0, 0, 0);
    this.isHoverMode = false;
    this.isGrounded = true;
    this.activeSkill = null;
    this.isShadowAiming = false;
    this.worldTimeScale = 1.0;

    this.playerYaw = shrine.spawnYaw;
    this.targetCamYaw = shrine.spawnYaw - Math.PI;
    this.camYaw = this.targetCamYaw;
    this.player.root.position.copy(this.playerPos);
    this.playerQuat.setFromAxisAngle(this.upAxis, this.playerYaw);
    this.player.root.quaternion.copy(this.playerQuat);
    this.player.resetTrail();

    this.combat.spawnShadowBurst(this.playerPos.clone().add(new THREE.Vector3(0, 0.9, 0)), 22, true, true);
    this.combat.spawnShockwave(this.playerPos.clone().setY(destY + 0.12), 3.4, 0x38bdf8);

    this.fastTravelOpen = false;
    this.lastSafePos.copy(this.playerPos);
    this.lastSafeYaw = this.playerYaw;
    this.persistAutoSave();
    this.world.animatedObjects.updateEnvironment(this.worldElapsed, 0.016, this.playerPos);
    this.showToast(`Schnellreise: ${shrine.name}!`);
    this.emitHUD();
  }

  public requestPointerLock(): void {
    if (this.gamePhase !== 'playing' || this.activeDialogue || this.questLogOpen || this.fastTravelOpen || this.inventoryOpen || this.posterModalOpen) {
      return;
    }
    if (document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock?.();
    }
  }

  public async loadCustomModelFile(file: File): Promise<void> {
    this.showToast(`Lade 3D-Charakter "${file.name}"...`);
    this.emitHUD();
    const res = await this.player.loadCustomFile(file);
    this.showToast(res.message);
    this.emitHUD();
  }

  // -------------------------------------------------------------------------
  // Event-Handling
  // -------------------------------------------------------------------------

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.resetInputs);
    window.addEventListener('focus', this.resetInputs);
    window.addEventListener('pagehide', this.resetInputs);
    window.addEventListener('pagehide', this.handlePageSave);
    window.addEventListener('beforeunload', this.handlePageSave);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('contextmenu', this.handleContextMenu);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.resetInputs);
    window.removeEventListener('focus', this.resetInputs);
    window.removeEventListener('pagehide', this.resetInputs);
    window.removeEventListener('pagehide', this.handlePageSave);
    window.removeEventListener('beforeunload', this.handlePageSave);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('contextmenu', this.handleContextMenu);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
  }

  private resetInputs = (): void => {
    this.keys.clear();
    this.doubleTapSprintActive = false;
    this.isSprintingNow = false;
    this.lastKeyWDownTime = 0;
    this.playerVel.x = 0;
    this.playerVel.z = 0;
  };

  private handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.resetInputs();
    }
  };

  private handleResize = (): void => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    handleViewportResize(this.renderer, this.camera, w, h, this.graphicsQuality);
  };

  private handlePointerLockChange = (): void => {
    this.isPointerLocked = document.pointerLockElement === this.canvas;
    if (!this.isPointerLocked) {
      this.resetInputs();
      if (this.isShadowAiming) {
        this.cancelShadowAim();
      }
    }
    this.emitHUD();
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.gamePhase !== 'playing') return;
    if (!document.hasFocus() || document.hidden) {
      this.resetInputs();
      return;
    }
    const code = e.code;
    if (code === 'AltLeft' || code === 'AltRight' || code === 'MetaLeft' || code === 'MetaRight') {
      return;
    }

    if (code === 'F9' && !e.repeat) {
      e.preventDefault();
      this.toggleColliderDebug();
      return;
    }

    if (this.posterModalOpen) {
      if (code === 'Escape' || code === 'KeyF' || code === 'Enter') {
        e.preventDefault();
        this.closePosterModal();
      }
      return;
    }

    // Inventar umschalten mit [I]
    if (code === 'KeyI' && !e.repeat && !this.activeDialogue) {
      e.preventDefault();
      this.toggleInventory();
      return;
    }

    if (this.inventoryOpen) {
      if (code === 'Escape') {
        this.toggleInventory(false);
      }
      return;
    }

    // Quest-Log umschalten mit [J]
    if (code === 'KeyJ' && !e.repeat && !this.activeDialogue) {
      e.preventDefault();
      this.toggleQuestLog();
      return;
    }

    // Schnellreise-Wegschreine umschalten mit [T]
    if (code === 'KeyT' && !e.repeat && !this.activeDialogue) {
      e.preventDefault();
      this.toggleFastTravel();
      return;
    }

    if (this.fastTravelOpen) {
      if (code === 'Escape') {
        this.toggleFastTravel(false);
      }
      return;
    }

    if (this.questLogOpen) {
      if (code === 'Escape') {
        this.toggleQuestLog(false);
      }
      return;
    }

    if (this.activeDialogue) {
      if (code === 'Escape') {
        this.closeDialogue();
      } else if (code === 'KeyF' || code === 'Space' || code === 'Enter') {
        e.preventDefault();
        this.advanceDialogue();
      }
      return;
    }

    if (code === 'Space') {
      e.preventDefault();
      if (!e.repeat && !this.isHoverMode && this.isGrounded && !this.isShadowAiming && !this.activeSkill) {
        this.playerVel.y = this.isSprintingNow ? 9.65 : 9.1;
        this.isGrounded = false;
        this.audio.playJump();
      }
    }

    // Schwebemodus umschalten mit [V] (freie Luft-Erkundung über die gesamte 1.5km Welt!)
    if (code === 'KeyV' && !e.repeat && !this.isShadowAiming) {
      this.toggleHoverMode();
      return;
    }

    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      if (!e.repeat) {
        if (this.isShadowAiming) {
          this.cancelShadowAim();
        } else {
          this.tryStartShadowAim();
        }
      }
    }

    if (code === 'Escape' && this.isShadowAiming) {
      this.cancelShadowAim();
    }

    // Interaktion auf [F] (Poster, Pickups, Hafen-Spuren, NPC oder Schnellreise-Wegschrein)
    if (code === 'KeyF' && !e.repeat && !this.isShadowAiming && !this.activeSkill) {
      if (this.nearRecruitmentPoster) {
        this.readRecruitmentPoster();
        return;
      }
      if (this.nearbyPickup) {
        this.collectWorldPickup(this.nearbyPickup);
        return;
      }
      if (this.nearHarborClue && this.storyStep === 'ch2_investigate_harbor') {
        this.investigateHarborClue();
        return;
      }
      if (this.nearbyNPC) {
        this.openDialogue(this.nearbyNPC);
        return;
      }
      if (this.nearbyWayshrine) {
        this.toggleFastTravel(true);
        return;
      }
    }

    // Sprint per Double-Tap [W] (Shift bleibt fest für den Schatten-Teleport reserviert!)
    if (code === 'KeyW' && !e.repeat) {
      const now = performance.now();
      if (!this.isHoverMode && !this.isShadowAiming && now - this.lastKeyWDownTime <= 300) {
        this.doubleTapSprintActive = true;
      }
      this.lastKeyWDownTime = now;
    }

    // Kampf-Skills: [Q] Schattenwelle, [E] Schattenvorstoß, [R] Domäne der Schatten
    if (!e.repeat && !this.isShadowAiming && !this.isHoverMode) {
      if (code === 'KeyQ') {
        this.tryTriggerSkillQ();
      } else if (code === 'KeyE') {
        this.tryTriggerSkillE();
      } else if (code === 'KeyR') {
        this.tryTriggerSkillR();
      }
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    if (e.code === 'KeyW') {
      this.doubleTapSprintActive = false;
    }
  };

  public toggleHoverMode(): void {
    if (this.gamePhase !== 'playing') return;
    this.audio.playUiClick();
    this.doubleTapSprintActive = false;
    if (this.isHoverMode) {
      this.isHoverMode = false;
      this.hoverWispAccum = 0;
      this.showToast('Schwebemodus beendet — Kael kehrt zu Boden zurück.');
    } else {
      this.isHoverMode = true;
      this.isGrounded = false;
      this.activeSkill = null;
      this.attackTimer = 0;
      this.comboQueued = false;
      const groundY = this.world.getGroundHeight(this.playerPos.x, this.playerPos.z);
      if (this.playerPos.y < groundY + 1.25) {
        this.playerVel.y = 7.4;
      }
      this.combat.spawnShadowBurst(this.playerPos.clone().add(new THREE.Vector3(0, 0.25, 0)), 12, true, true);
      this.showToast('Schwebemodus [V] aktiv — [WASD] Schnellflug · [Leertaste] Hoch · [C/Strg] Runter');
    }
    this.emitHUD();
  }

  private handleMouseMove = (e: MouseEvent): void => {
    if (this.gamePhase !== 'playing' || this.activeDialogue || this.questLogOpen || this.fastTravelOpen || this.inventoryOpen || this.posterModalOpen) return;

    if (this.isPointerLocked) {
      if (Math.abs(e.movementX) > 260 || Math.abs(e.movementY) > 260) return;
      const sensitivity = 0.0023;
      const dx = THREE.MathUtils.clamp(e.movementX, -120, 120);
      const dy = THREE.MathUtils.clamp(e.movementY, -120, 120);
      this.targetCamYaw -= dx * sensitivity;
      const minPitch = this.isHoverMode ? -0.45 : -0.26;
      const maxPitch = this.isHoverMode ? 1.38 : 1.12;
      this.targetCamPitch = THREE.MathUtils.clamp(this.targetCamPitch + dy * sensitivity, minPitch, maxPitch);
      this.mouseNDC.set(0, 0);
    } else {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.mouseNDC.set(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1
        );
      }
    }
  };

  private handleMouseDown = (e: MouseEvent): void => {
    this.audio.unlock();
    if (this.gamePhase !== 'playing' || this.activeDialogue || this.questLogOpen || this.fastTravelOpen || this.inventoryOpen || this.posterModalOpen) return;
    const target = e.target as HTMLElement | null;
    if (target && target !== this.canvas) return;

    if (e.button === 2) {
      if (this.isShadowAiming) this.cancelShadowAim();
      return;
    }
    if (e.button !== 0) return;

    if (!this.isPointerLocked) {
      this.requestPointerLock();
      if (!this.isShadowAiming) return;
    }

    if (this.isShadowAiming) {
      this.executeShadowTeleport();
      return;
    }

    this.triggerSwordComboInput();
  };

  private handleWheel = (e: WheelEvent): void => {
    if (this.gamePhase !== 'playing' || this.activeDialogue || this.questLogOpen || this.fastTravelOpen || this.inventoryOpen || this.posterModalOpen) return;
    e.preventDefault();
    const maxDist = this.isHoverMode ? 22.0 : 12.0;
    this.targetCamDist = THREE.MathUtils.clamp(this.targetCamDist + e.deltaY * 0.0055, 2.4, maxDist);
  };

  // -------------------------------------------------------------------------
  // 3-Hit-Klingen-Kombo (Linksklick) + Kampf-Skills (Q / E / R)
  // -------------------------------------------------------------------------

  private triggerSwordComboInput(): void {
    if (this.activeSkill || this.isHoverMode) return;

    if (this.attackTimer > 0) {
      if (this.comboStep < 3 && this.attackTimer < this.attackDuration * 0.74) {
        this.comboQueued = true;
      }
      return;
    }

    const nextStep = this.comboResetTimer > 0 ? (this.comboStep % 3) + 1 : 1;
    this.startComboHit(nextStep);
  }

  private startComboHit(step: number): void {
    this.comboStep = step;
    this.attackDuration = step === 1 ? 0.35 : step === 2 ? 0.37 : 0.52;
    this.attackTimer = this.attackDuration;
    this.attackArcTriggered = false;
    this.attackHitTriggered = false;
    this.comboQueued = false;
    this.comboResetTimer = 1.05;

    this.audio.playSwordSwing(step === 1 ? 1 : step === 2 ? 2 : 3);
    this.audio.playCombatGrunt('kael', step === 3 ? 'heavy' : 'attack');

    const autoTarget = this.combat.findAutoAimTarget(this.playerPos, 5.6);
    if (autoTarget) {
      this.playerYaw = Math.atan2(autoTarget.position.x - this.playerPos.x, autoTarget.position.z - this.playerPos.z);
    }

    const lunge = step === 3 ? 6.2 : 3.9;
    this.playerVel.x = Math.sin(this.playerYaw) * lunge;
    this.playerVel.z = Math.cos(this.playerYaw) * lunge;
  }

  private tryTriggerSkillQ(): void {
    if (this.activeSkill) return;
    if (this.skillQCooldown > 0) {
      this.showToast(`Schattenwelle [Q] lädt noch (${this.skillQCooldown.toFixed(1)}s)`);
      return;
    }
    if (this.shadowEnergy < this.skillQCost) {
      this.showToast('Nicht genug Schatten-Energie für Schattenwelle!');
      return;
    }

    this.shadowEnergy -= this.skillQCost;
    this.skillQCooldown = this.skillQMaxCooldown;
    this.attackTimer = 0;
    this.comboQueued = false;
    this.activeSkill = 'Q';
    this.skillDuration = 0.44;
    this.skillTimer = this.skillDuration;
    this.skillHitTriggered = false;

    const autoTarget = this.combat.findAutoAimTarget(this.playerPos, 24.0);
    if (autoTarget) {
      this.playerYaw = Math.atan2(autoTarget.position.x - this.playerPos.x, autoTarget.position.z - this.playerPos.z);
    } else {
      this.camera.getWorldDirection(this.tmpVecA);
      if (Math.hypot(this.tmpVecA.x, this.tmpVecA.z) > 0.01) {
        this.playerYaw = Math.atan2(this.tmpVecA.x, this.tmpVecA.z);
      }
    }

    this.playerVel.x = Math.sin(this.playerYaw) * 1.2;
    this.playerVel.z = Math.cos(this.playerYaw) * 1.2;
    this.player.triggerSlashArc('skillQ', this.playerPos, this.playerYaw, this.ambushBuffRemaining > 0);
    this.emitHUD();
  }

  private tryTriggerSkillE(): void {
    if (this.activeSkill) return;
    if (this.skillECooldown > 0) {
      this.showToast(`Schattenvorstoß [E] lädt noch (${this.skillECooldown.toFixed(1)}s)`);
      return;
    }
    if (this.shadowEnergy < this.skillECost) {
      this.showToast('Nicht genug Schatten-Energie für Schattenvorstoß!');
      return;
    }

    this.shadowEnergy -= this.skillECost;
    this.skillECooldown = this.skillEMaxCooldown;
    this.attackTimer = 0;
    this.comboQueued = false;
    this.activeSkill = 'E';
    this.skillDuration = 0.36;
    this.skillTimer = this.skillDuration;
    this.skillHitTriggered = true;

    const autoTarget = this.combat.findAutoAimTarget(this.playerPos, 10.5);
    if (autoTarget) {
      this.playerYaw = Math.atan2(autoTarget.position.x - this.playerPos.x, autoTarget.position.z - this.playerPos.z);
    }

    const startPos = this.playerPos.clone();
    const dashDirX = Math.sin(this.playerYaw);
    const dashDirZ = Math.cos(this.playerYaw);
    const dashTotal = 8.4;
    const steps = 12;

    let curX = startPos.x;
    let curZ = startPos.z;
    for (let s = 1; s <= steps; s++) {
      const testX = THREE.MathUtils.clamp(curX + (dashDirX * dashTotal) / steps, this.worldMinX, this.worldMaxX);
      const testZ = THREE.MathUtils.clamp(curZ + (dashDirZ * dashTotal) / steps, this.worldMinZ, this.worldMaxZ);
      if (this.world.isWater(testX, testZ)) break;
      const res = this.resolvePlayerCollisions(testX, this.playerPos.y, testZ, 0.46);
      if (Math.hypot(res.x - testX, res.z - testZ) > 0.28) {
        curX = res.x;
        curZ = res.z;
        break;
      }
      curX = res.x;
      curZ = res.z;
    }

    this.playerPos.set(curX, this.world.getGroundHeight(curX, curZ), curZ);
    this.playerVel.set(dashDirX * 3.5, 0, dashDirZ * 3.5);
    this.isGrounded = true;

    const hadAmbush = this.ambushBuffRemaining > 0;
    this.audio.playSkillELunge();
    this.audio.playCombatGrunt('kael', 'heavy');
    this.player.triggerSlashArc('skillE', startPos, this.playerYaw, hadAmbush);
    const hits = this.combat.executeSkillE_PhantomLunge(
      startPos,
      this.playerPos,
      this.playerYaw,
      this.attackPower,
      hadAmbush
    );
    this.processHitEvents(hits, hadAmbush, true, 'SCHATTENVORSTOSS!');
    this.currentFov = 64.5;
    this.cameraShake = Math.max(this.cameraShake, 0.16);
    this.emitHUD();
  }

  private tryTriggerSkillR(): void {
    if (this.activeSkill) return;
    if (this.skillRCooldown > 0) {
      this.showToast(`Domäne der Schatten [R] lädt noch (${this.skillRCooldown.toFixed(1)}s)`);
      return;
    }
    if (this.shadowEnergy < this.skillRCost) {
      this.showToast(`Domäne der Schatten [R] benötigt ${this.skillRCost} Schatten-Energie!`);
      return;
    }

    this.shadowEnergy -= this.skillRCost;
    this.skillRCooldown = this.skillRMaxCooldown;
    this.attackTimer = 0;
    this.comboQueued = false;
    this.activeSkill = 'R';
    this.skillDuration = 2.45;
    this.skillTimer = this.skillDuration;
    this.tempestTickCount = 0;
    this.invulnerableTimer = 2.6;
    this.ultCinematicTimer = 0.6;
    this.ultFlashAlpha = 1.0;
    this.cameraShake = 0.24;
    this.audio.playSkillRTempest();
    this.audio.playCombatGrunt('kael', 'heavy');
    this.combat.spawnShadowBurst(this.playerPos.clone().add(new THREE.Vector3(0, 1.1, 0)), 26, true, true);
    this.showToast('ULTIMATE: DOMÄNE DER SCHATTEN!');
    this.emitHUD();
  }

  private processHitEvents(hits: PlayerHitEvent[], hadAmbush: boolean, isSkill: boolean, customLabel?: string): void {
    if (hits.length === 0) return;

    this.hitStopTimer = isSkill || this.comboStep === 3 || hadAmbush ? 0.048 : 0.035;
    this.cameraShake = Math.max(this.cameraShake, isSkill || this.comboStep === 3 || hadAmbush ? 0.19 : 0.095);
    const anyCrit = hits.some((h) => h.isCrit || h.isAmbush);
    this.audio.playHitImpact(anyCrit, isSkill);

    if (hadAmbush) {
      this.ambushBuffRemaining = 0;
    }
    if (!isSkill) {
      this.shadowEnergy = Math.min(this.maxShadowEnergy, this.shadowEnergy + hits.length * 6.5);
    }

    for (const h of hits) {
      const label = h.isAmbush ? 'KRITISCHER HINTERHALT!' : customLabel;
      this.spawnDamageNumber(h.worldPosition, h.damage, h.isCrit, h.isAmbush, false, label, h.isSkill);

      if (h.killed) {
        this.defeatedCount += 1;
        this.audio.playCombatGrunt('enemy', 'hit');
        if (h.isBoss) {
          this.bossDefeated = true;
          this.grantXP(320);
          if (stepIndex(this.storyStep) <= stepIndex('ch3_defeat_boss')) {
            this.storyStep = 'ch3_victory_return';
            this.showToast('BOSS BESIEGT: Schatten-Kommandant Vael! Kehre zu Aldric zurück!');
          }
          this.persistAutoSave();
        } else {
          this.grantXP(h.zone === 'citadel' ? 52 : h.zone === 'bandits' ? 32 : 38);
          if (h.zone === 'bandits') {
            this.prologueStats.banditsDefeated += 1;
            const dropPos = h.worldPosition.clone();
            dropPos.y = this.world.getGroundHeight(dropPos.x, dropPos.z);
            if (this.prologueStats.banditsDefeated % 2 === 1) {
              this.world.spawnWorldPickup('health_potion', 1, dropPos);
            } else {
              this.world.spawnWorldPickup('gold', 18 + (this.prologueStats.banditsDefeated % 3) * 5, dropPos);
            }
          } else if (h.zone === 'scouts' && this.storyStep === 'ch2_defeat_scouts') {
            this.scoutsDefeatedInCh2 = Math.min(5, this.scoutsDefeatedInCh2 + 1);
            if (this.scoutsDefeatedInCh2 >= 5) {
              this.storyStep = 'ch2_report_aldric';
              this.showToast('Alle 5 Schatten-Späher besiegt! Berichte Gildenführer Aldric.');
              this.persistAutoSave();
            }
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Spezialfähigkeit: Schatten-Teleportation (Shift, 0.1x Zeitlupe, max. 35m)
  // -------------------------------------------------------------------------

  private tryStartShadowAim(): void {
    if (this.activeSkill) return;
    if (this.shadowCooldown > 0) {
      this.showToast(`Schatten-Teleportation lädt noch (${this.shadowCooldown.toFixed(1)}s)`);
      return;
    }
    if (this.shadowEnergy < this.shadowCost) {
      this.showToast('Nicht genug Schatten-Energie!');
      return;
    }

    this.audio.playShiftAimStart();
    this.isShadowAiming = true;
    this.worldTimeScale = 0.1;
    this.updateShadowAimRaycast();
    this.emitHUD();
  }

  private cancelShadowAim(): void {
    if (!this.isShadowAiming) return;
    this.isShadowAiming = false;
    this.worldTimeScale = 1.0;
    this.combat.updateShadowTeleportVisuals(false, 0, this.rawElapsed, this.playerPos, this.shadowTargetPos, false);
    this.emitHUD();
  }

  private updateShadowAimRaycast(): void {
    const rayNDC = this.isPointerLocked ? this.centerNDC : this.mouseNDC;
    this.raycaster.setFromCamera(rayNDC, this.camera);

    const origin = this.raycaster.ray.origin;
    const dir = this.raycaster.ray.direction;
    let candidate: THREE.Vector3 | null = null;
    const maxMarch = this.shadowMaxRange + 16.0;
    const stepSize = 1.5;

    for (let t = 1.5; t <= maxMarch; t += stepSize) {
      const rx = origin.x + dir.x * t;
      const rz = origin.z + dir.z * t;
      const ry = origin.y + dir.y * t;
      const gy = this.world.getGroundHeight(rx, rz);
      if (ry <= gy) {
        let lo = Math.max(0.8, t - stepSize);
        let hi = t;
        for (let iter = 0; iter < 4; iter++) {
          const mid = (lo + hi) * 0.5;
          const mx = origin.x + dir.x * mid;
          const mz = origin.z + dir.z * mid;
          const my = origin.y + dir.y * mid;
          if (my <= this.world.getGroundHeight(mx, mz)) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        candidate = new THREE.Vector3(origin.x + dir.x * hi, origin.y + dir.y * hi, origin.z + dir.z * hi);
        break;
      }
    }

    if (!candidate) {
      const rayDir = this.raycaster.ray.direction;
      const horiz = this.tmpVecA.set(rayDir.x, 0, rayDir.z);
      if (horiz.lengthSq() > 0.001) {
        horiz.normalize();
        candidate = this.playerPos.clone().addScaledVector(horiz, this.shadowMaxRange);
        candidate.y = this.world.getGroundHeight(candidate.x, candidate.z);
      } else {
        candidate = this.playerPos.clone();
      }
    }

    const delta = this.tmpVecB.subVectors(candidate, this.playerPos);
    const horizDist = Math.hypot(delta.x, delta.z);
    if (horizDist > this.shadowMaxRange) {
      const ratio = this.shadowMaxRange / horizDist;
      candidate.x = this.playerPos.x + delta.x * ratio;
      candidate.z = this.playerPos.z + delta.z * ratio;
    }

    candidate.x = THREE.MathUtils.clamp(candidate.x, this.worldMinX, this.worldMaxX);
    candidate.z = THREE.MathUtils.clamp(candidate.z, this.worldMinZ, this.worldMaxZ);
    candidate.y = this.world.getGroundHeight(candidate.x, candidate.z);

    const inWater = this.world.isWater(candidate.x, candidate.z);
    const insideWall = this.isPointInsideSolidCollider(candidate.x, candidate.y + 0.5, candidate.z, 0.52);
    const valid = !inWater && !insideWall;

    this.shadowTargetPos.copy(candidate);
    this.shadowTargetValid = valid;
    this.shadowTargetDist = Math.hypot(candidate.x - this.playerPos.x, candidate.z - this.playerPos.z);
  }

  private executeShadowTeleport(): void {
    if (!this.isShadowAiming) return;
    if (!this.shadowTargetValid) {
      this.showToast('Ungültiges Teleportationsziel (Wasser oder Hindernis)!');
      return;
    }

    const startPos = this.playerPos.clone();
    const destPos = this.shadowTargetPos.clone();

    this.audio.playShiftTeleport();
    this.combat.spawnShadowBurst(startPos.clone().add(new THREE.Vector3(0, 0.75, 0)), 20, true, true);

    const dx = destPos.x - startPos.x;
    const dz = destPos.z - startPos.z;
    if (dx * dx + dz * dz > 0.05) {
      this.playerYaw = Math.atan2(dx, dz);
    }

    this.playerPos.copy(destPos);
    this.playerPos.y = this.world.getGroundHeight(destPos.x, destPos.z);
    this.playerVel.set(0, 0, 0);
    this.isHoverMode = false;
    this.isGrounded = true;
    this.player.resetTrail();

    this.combat.spawnShadowBurst(this.playerPos.clone().add(new THREE.Vector3(0, 0.8, 0)), 24, true, true);
    this.combat.spawnShockwave(this.playerPos.clone().setY(this.playerPos.y + 0.1), 2.3, 0x6b21a8);

    this.ambushBuffRemaining = 2.0;
    const nearbyEnemy = this.combat.checkShadowAmbushLanding(this.playerPos);
    if (nearbyEnemy) {
      this.playerYaw = Math.atan2(
        nearbyEnemy.position.x - this.playerPos.x,
        nearbyEnemy.position.z - this.playerPos.z
      );
      this.showToast('Schatten-Hinterhalt bereit! Nächster Angriff trifft kritisch.');
    }

    this.isShadowAiming = false;
    this.worldTimeScale = 1.0;
    this.shadowCooldown = this.shadowMaxCooldown;
    this.shadowEnergy = Math.max(0, this.shadowEnergy - this.shadowCost);
    this.currentFov = 64.5;
    this.cameraShake = 0.11;

    this.combat.updateShadowTeleportVisuals(false, 0, this.rawElapsed, this.playerPos, this.shadowTargetPos, false);
    this.emitHUD();
  }

  // -------------------------------------------------------------------------
  // 3-Kapitel-Hauptstory, Dynamische Dialoge & Schmied/Gilden-Upgrades!
  // -------------------------------------------------------------------------

  private getStoryTargetNPCId(): string | null {
    if (
      this.storyStep === 'ch1_talk_aldric' ||
      this.storyStep === 'ch2_report_aldric' ||
      this.storyStep === 'ch3_victory_return'
    ) {
      return 'quest_guide';
    }
    if (this.storyStep === 'ch1_talk_captain') {
      return 'guard_captain_henrik';
    }
    return null;
  }

  private getCurrentObjectiveWorldPos(): THREE.Vector3 | null {
    switch (this.storyStep) {
      case 'prologue_leave_hut':
        return this.tmpObjectivePos.set(0, 0.1, this.world.kaelHut.center.z - 6.5);
      case 'prologue_read_poster':
        return this.tmpObjectivePos.copy(this.world.recruitmentPoster.position);
      case 'prologue_forest_journey': {
        if (this.playerPos.z > 1152) return this.tmpObjectivePos.copy(this.world.obstaclePositions.chasm);
        if (this.playerPos.z > 995 && !this.world.barricade.destroyed) {
          return this.tmpObjectivePos.copy(this.world.obstaclePositions.barricade);
        }
        if (this.playerPos.z > 830) return this.tmpObjectivePos.copy(this.world.obstaclePositions.collapsedBridge);
        return this.tmpObjectivePos.copy(this.world.obstaclePositions.cityGateTrigger);
      }
      case 'ch1_talk_aldric':
      case 'ch2_report_aldric':
      case 'ch3_victory_return': {
        const aldric = this.world.npcs.find((n) => n.id === 'quest_guide');
        return aldric ? this.tmpObjectivePos.copy(aldric.position) : this.tmpObjectivePos.set(0, 0.2, 11.2);
      }
      case 'ch1_patrol_bridges': {
        let bestCenter: THREE.Vector3 | null = null;
        let bestDist = Infinity;
        for (const b of this.world.bridges) {
          if (this.visitedBridges.has(b.id)) continue;
          const d = this.playerPos.distanceTo(b.center);
          if (d < bestDist) {
            bestCenter = b.center;
            bestDist = d;
          }
        }
        return bestCenter ? this.tmpObjectivePos.copy(bestCenter) : null;
      }
      case 'ch1_talk_captain': {
        const cap = this.world.npcs.find((n) => n.id === 'guard_captain_henrik');
        return cap ? this.tmpObjectivePos.copy(cap.position) : this.tmpObjectivePos.set(5.4, 0.2, 76.5);
      }
      case 'ch2_investigate_harbor':
        return this.tmpObjectivePos.copy(this.world.harborClue.position);
      case 'ch2_defeat_scouts': {
        const aliveScout = this.combat.enemies.find((e) => e.zone === 'scouts' && e.state !== 'dead');
        return aliveScout ? this.tmpObjectivePos.copy(aliveScout.position) : this.tmpObjectivePos.set(0, 0, 108);
      }
      case 'ch3_climb_citadel':
        return this.tmpObjectivePos.copy(this.world.citadelCourtyardCenter);
      case 'ch3_defeat_boss': {
        const boss = this.combat.enemies.find((e) => e.isBoss && e.state !== 'dead');
        return boss
          ? this.tmpObjectivePos.copy(boss.position)
          : this.tmpObjectivePos.copy(this.world.citadelCourtyardCenter);
      }
      default:
        return null;
    }
  }

  private buildQuestState(): QuestState {
    const idx = stepIndex(this.storyStep);
    const ch0Done = idx >= stepIndex('ch1_talk_aldric');
    const ch1Done = idx >= stepIndex('ch2_investigate_harbor');
    const ch2Done = idx >= stepIndex('ch3_climb_citadel');
    const ch3Done = idx >= stepIndex('campaign_completed');

    const chapters: StoryChapterSummary[] = [
      {
        chapter: 0,
        title: 'Prolog · Schatten der Vergangenheit',
        subtitle: 'Dorf Aschenbach, Rekrutierungs-Aushang & Düsterwald',
        status: ch0Done ? 'completed' : 'active',
        objectives: [
          { text: 'Verlasse Kaels Elternhütte in Richtung Dorfplatz', done: idx > stepIndex('prologue_leave_hut') },
          { text: 'Lies den Königlichen Rekrutierungs-Aushang [F]', done: idx > stepIndex('prologue_read_poster') },
          { text: 'Durchquere den Düsterwald samt Hindernissen & Banditen bis zum Südtor', done: ch0Done },
        ],
        rewardText: '+35 EP · Königlicher Aushang · Zugang zu Sonnenfeste',
      },
      {
        chapter: 1,
        title: 'Kapitel 1 · Die Bewährungsprobe',
        subtitle: 'Kathedralenplatz, Kanalbrücken & Südtor',
        status: ch1Done ? 'completed' : ch0Done ? 'active' : 'locked',
        objectives: [
          { text: 'Sprich mit Gildenführer Aldric am Kathedralenplatz', done: idx > stepIndex('ch1_talk_aldric') },
          {
            text: `Patrouilliere über 2 Kanalbrücken (${Math.min(2, this.visitedBridges.size)}/2)`,
            done: idx > stepIndex('ch1_patrol_bridges'),
          },
          { text: 'Melde dich bei Hauptmann Henrik am äußeren Südtor', done: ch1Done },
        ],
        rewardText: '+90 EP · Zugang zu Kapitel 2',
      },
      {
        chapter: 2,
        title: 'Kapitel 2 · Schatten am Kanal',
        subtitle: 'Hafensteg & Schatten-Späher vor dem Südtor',
        status: ch2Done ? 'completed' : ch1Done ? 'active' : 'locked',
        objectives: [
          { text: 'Untersuche die violetten Spuren am Südost-Hafensteg [F]', done: idx > stepIndex('ch2_investigate_harbor') },
          {
            text: `Besiege 5 Schatten-Späher vor dem äußeren Südtor (${Math.min(5, this.scoutsDefeatedInCh2)}/5)`,
            done: idx > stepIndex('ch2_defeat_scouts'),
          },
          { text: 'Berichte Gildenführer Aldric am Kathedralenplatz', done: ch2Done },
        ],
        rewardText: '+180 EP · Schmied- & Gilden-Upgrades freigeschaltet!',
      },
      {
        chapter: 3,
        title: 'Kapitel 3 · Belagerung des Feuerschlosses',
        subtitle: 'Königsbrücke, Große Treppe & Bosskampf gegen Vael',
        status: ch3Done ? 'completed' : ch2Done ? 'active' : 'locked',
        objectives: [
          { text: 'Überquere die Königsbrücke und erklimme den Inneren Burghof', done: idx > stepIndex('ch3_climb_citadel') },
          { text: 'Besiege Schatten-Kommandant Vael (Mehrphasen-Boss)', done: this.bossDefeated },
          { text: 'Kehre siegreich zu Gildenführer Aldric zurück', done: ch3Done },
        ],
        rewardText: '+570 EP · Titel: Schattenritter der Feuer-Dynastie',
      },
    ];

    const targetPos = this.getCurrentObjectiveWorldPos();
    const targetWorldPos = targetPos ? { x: targetPos.x, y: targetPos.y, z: targetPos.z } : undefined;

    switch (this.storyStep) {
      case 'prologue_leave_hut':
        return {
          stepId: this.storyStep,
          chapter: 0,
          chapterTitle: 'Prolog · Dorf Aschenbach',
          title: 'Erwachen in der Hütte',
          objective: 'Tritt durch die offene Tür hinaus auf den Dorfplatz von Aschenbach.',
          hint: 'Bewegen mit [WASD] · Inventar öffnen mit [I]',
          current: 0,
          target: 1,
          targetWorldPos,
          chapters,
        };
      case 'prologue_read_poster':
        return {
          stepId: this.storyStep,
          chapter: 0,
          chapterTitle: 'Prolog · Dorf Aschenbach',
          title: 'Der Königliche Aushang',
          objective: 'Lies das leuchtende Rekrutierungs-Poster [F] auf dem Dorfplatz.',
          hint: 'Folge dem goldenen Lichtstrahl neben dem Brunnen/Feuer',
          current: 0,
          target: 1,
          targetWorldPos,
          chapters,
        };
      case 'prologue_forest_journey': {
        const distLeft = Math.max(0, Math.round(this.playerPos.z - 422));
        return {
          stepId: this.storyStep,
          chapter: 0,
          chapterTitle: 'Prolog · Nebelige Tannen-Allee',
          title: 'Weg zur Königsstadt',
          objective:
            this.playerPos.z > 1152
              ? 'Überspringe die umgestürzten Tannenstämme mit Sprint [2×W] + Sprung [Leertaste]!'
              : this.playerPos.z > 995 && !this.world.barricade.destroyed
                ? 'Zerschlage das Holz- & Felsverhau mit Schwert [LMB] oder [Q] Schattenwelle!'
                : this.playerPos.z > 830
                  ? 'Überquere die Felsenfurt am Waldfluss mit [2×W+Leertaste] oder [Shift] -> [LMB]!'
                  : 'Folge der Tannen-Allee nach Norden bis zum gewaltigen Südtor!',
          hint: `Noch ca. ${distLeft} m bis zum Südtor · Besiege Banditen unterwegs`,
          current: Math.max(0, Math.min(930, 1345 - Math.round(this.playerPos.z))),
          target: 930,
          progressLabel: `${distLeft} m zum Südtor`,
          targetWorldPos,
          chapters,
        };
      }
      case 'ch1_talk_aldric':
        return {
          stepId: this.storyStep,
          chapter: 1,
          chapterTitle: 'Kapitel 1 · Aufbruch nach Sonnenfeste',
          title: 'Ruf der Abenteurer-Gilde',
          objective: 'Reise zur Hauptstadt und sprich mit Gildenführer Aldric [F] am Großen Marktplatz.',
          hint: 'Folge der Landstraße nach Norden oder nutze den blauen Wegschrein [T] zur Schnellreise!',
          current: 0,
          target: 1,
          targetWorldPos,
          chapters,
        };
      case 'ch1_patrol_bridges':
        return {
          stepId: this.storyStep,
          chapter: 1,
          chapterTitle: 'Kapitel 1 · Die Bewährungsprobe',
          title: 'Wachgang über die Kanäle',
          objective: 'Überquere 2 der großen Königs- oder Kanalbrücken der Ringstadt.',
          hint: 'Königsbrücken zum Schloss oder Brücken über den zweiten Stadtkanal',
          current: Math.min(2, this.visitedBridges.size),
          target: 2,
          progressLabel: 'Brücken patrouilliert',
          targetWorldPos,
          chapters,
        };
      case 'ch1_talk_captain':
        return {
          stepId: this.storyStep,
          chapter: 1,
          chapterTitle: 'Kapitel 1 · Die Bewährungsprobe',
          title: 'Bericht am äußeren Südtor',
          objective: 'Sprich mit Hauptmann Henrik [F] am südlichen Stadttor.',
          hint: 'Folge der südlichen Hauptstraße bis zur äußeren Ringmauer',
          current: 0,
          target: 1,
          targetWorldPos,
          chapters,
        };
      case 'ch2_investigate_harbor':
        return {
          stepId: this.storyStep,
          chapter: 2,
          chapterTitle: 'Kapitel 2 · Schatten am Kanal',
          title: 'Dunkle Spuren am Hafensteg',
          objective: 'Untersuche die violetten Schattenkristalle am Südost-Hafensteg [F].',
          hint: 'Südöstliches Ufer des Burggrabens (bei Hafenmeister Finn)',
          current: 0,
          target: 1,
          targetWorldPos,
          chapters,
        };
      case 'ch2_defeat_scouts':
        return {
          stepId: this.storyStep,
          chapter: 2,
          chapterTitle: 'Kapitel 2 · Schatten am Kanal',
          title: 'Hinterhalt vor dem Südtor',
          objective: 'Besiege 5 Schatten-Späher auf den Feldern vor dem äußeren Südtor.',
          hint: 'Durch das Südtor hinaus — nutze [Q], [E], [R] & [Shift]!',
          current: this.scoutsDefeatedInCh2,
          target: 5,
          progressLabel: 'Schatten-Späher besiegt',
          targetWorldPos,
          chapters,
        };
      case 'ch2_report_aldric':
        return {
          stepId: this.storyStep,
          chapter: 2,
          chapterTitle: 'Kapitel 2 · Schatten am Kanal',
          title: 'Kriegsrat der Gilde',
          objective: 'Kehre zu Gildenführer Aldric zurück, um Kapitel 2 abzuschließen.',
          hint: 'Gilden- & Marktplatz · Schaltet Schmied- & Gilden-Upgrades frei!',
          current: 5,
          target: 5,
          progressLabel: 'Bereit zur Abgabe',
          targetWorldPos,
          chapters,
        };
      case 'ch3_climb_citadel':
        return {
          stepId: this.storyStep,
          chapter: 3,
          chapterTitle: 'Kapitel 3 · Belagerung des Feuerschlosses',
          title: 'Aufstieg ins Königliche Feuerschloss',
          objective: 'Überquere die Südliche Königsbrücke und steige die Große Treppe zum Inneren Burghof hinauf.',
          hint: 'Tipp: Hole dir erst Upgrades bei Schmied Torben & Aldric!',
          current: 0,
          target: 1,
          targetWorldPos,
          chapters,
        };
      case 'ch3_defeat_boss':
        return {
          stepId: this.storyStep,
          chapter: 3,
          chapterTitle: 'Kapitel 3 · Belagerung des Feuerschlosses',
          title: 'Duell mit Schatten-Kommandant Vael',
          objective: 'Besiege den mehrphasigen Boss Schatten-Kommandant Vael im Inneren Burghof!',
          hint: 'Weiche seiner violetten Schatten-Nova in Phase II mit [Shift] oder [E] aus!',
          current: this.bossDefeated ? 1 : 0,
          target: 1,
          progressLabel: 'Schloss-Boss',
          targetWorldPos,
          chapters,
        };
      case 'ch3_victory_return':
        return {
          stepId: this.storyStep,
          chapter: 3,
          chapterTitle: 'Kapitel 3 · Belagerung des Feuerschlosses',
          title: 'Triumph über die Finsternis',
          objective: 'Kehre siegreich zu Gildenführer Aldric am Marktplatz zurück.',
          hint: 'Gilden- & Marktplatz · Erhalte den Titel Schattenritter der Feuer-Dynastie',
          current: 1,
          target: 1,
          progressLabel: 'Vael besiegt',
          targetWorldPos,
          chapters,
        };
      default:
        return {
          stepId: 'campaign_completed',
          chapter: 3,
          chapterTitle: 'Kampagne abgeschlossen',
          title: 'Schattenritter von Sonnenfeste',
          objective: 'Alle 3 Kapitel abgeschlossen! Erkunde die Kanalstadt oder trainiere gegen neue Gegner.',
          hint: 'Drücke [J] für deinen Kampagnen-Bericht & Statuswerte',
          current: 3,
          target: 3,
          progressLabel: 'Kapitel abgeschlossen',
          chapters,
        };
    }
  }

  private investigateHarborClue(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.keys.clear();
    this.combat.spawnShockwave(this.world.harborClue.position.clone().add(new THREE.Vector3(0, 0.12, 0)), 3.2, 0xa855f7);
    this.combat.spawnShadowBurst(this.world.harborClue.position.clone().add(new THREE.Vector3(0, 0.5, 0)), 18, true, true);

    this.activeDialogue = {
      npcId: 'harbor_shadow_clue',
      npcName: 'Schatten-Kristallspuren',
      npcRole: 'Spurensuche · Kapitel 2',
      accentColor: '#c084fc',
      lines: [
        {
          speaker: 'Kael',
          role: 'Junger Knappe',
          text: 'Diese schwarzen Splitter vibrieren genau wie meine eigene Schattenkraft... Jemand hat hier in der Nacht ein Boot festgemacht.',
        },
        {
          speaker: 'Kael',
          role: 'Junger Knappe',
          text: 'Die Fußspuren führen direkt nach Süden durch das Stadttor hinaus zu den Mühlenfeldern! Ich muss die Schatten-Späher aufhalten!',
        },
      ],
      lineIndex: 0,
      actionButtonLabel: 'Späher verfolgen [F]',
      actionType: 'advance_story',
    };
    this.emitHUD();
  }

  private openDialogue(npc: NPCData): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.keys.clear();

    let lines: NPCDialogueLine[] = npc.dialogue;
    let actionButtonLabel: string | undefined;
    let actionType: ActiveDialogue['actionType'] = 'none';

    // 1. Gildenführer Aldric — Dreh- und Angelpunkt aller 3 Kapitel + Gilden-Upgrade!
    if (npc.id === 'quest_guide') {
      if (this.storyStep === 'ch1_talk_aldric') {
        lines = [
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: 'Kael! Endlich bist du da. Die Leuchtfeuer auf den Ringmauern brennen — die Stadt ist in Alarmbereitschaft.',
          },
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: 'Für deine Bewährungsprobe patrouilliere zunächst über mindestens 2 unserer großen Kanalbrücken und melde dich danach bei Hauptmann Henrik am Südtor.',
          },
        ];
        actionButtonLabel = 'Kapitel 1 annehmen [F]';
        actionType = 'advance_story';
      } else if (this.storyStep === 'ch1_patrol_bridges') {
        lines = [
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: `Du hast bisher ${this.visitedBridges.size} von 2 Kanalbrücken abgeschritten. Folge den Hauptstraßen nach Süden, Osten, Westen oder Norden!`,
          },
        ];
      } else if (this.storyStep === 'ch1_talk_captain') {
        lines = [
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: 'Gute Arbeit auf den Brücken! Melde dich nun bei Hauptmann Henrik am äußeren Südtor.',
          },
        ];
      } else if (this.storyStep === 'ch2_investigate_harbor' || this.storyStep === 'ch2_defeat_scouts') {
        lines = [
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: 'Hauptmann Henrik hat mir von den seltsamen Spuren am Südost-Hafensteg berichtet. Folge ihnen und vertreibe die Schatten-Späher vor dem Südtor!',
          },
        ];
      } else if (this.storyStep === 'ch2_report_aldric') {
        lines = [
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: 'Hervorragend gekämpft, Kael! Alle fünf Späher wurden zurückgeschlagen — doch ihr Anführer verriet einen düsteren Plan.',
          },
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: 'Schatten-Kommandant Vael hat die nördliche Fels-Zitadelle besetzt! Besuche erst Schmied Torben für eine neue Klinge und hole dir meinen Schatten-Segen, bevor du nach Norden ziehst!',
          },
        ];
        actionButtonLabel = 'Kapitel 2 abschließen & Kapitel 3 starten [F]';
        actionType = 'advance_story';
      } else if (this.storyStep === 'ch3_victory_return') {
        lines = [
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: 'Unglaublich! Du hast Schatten-Kommandant Vael auf der Zitadelle bezwungen und ganz Sonnenfeste gerettet!',
          },
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: 'Vom einfachen Knappen zum legendären Beschützer — ab heute trägst du den Ehrentitel: Schattenritter von Sonnenfeste!',
          },
        ];
        actionButtonLabel = 'Sieg feiern & Belohnung erhalten [F]';
        actionType = 'advance_story';
      } else if (this.upgrades.guildAvailable && !this.upgrades.guildShadowBlessing) {
        lines = [
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: 'Du hast dir den uralten Schatten-Segen der Gilde verdient! Er steigert deine maximale Schatten-Energie um +30 und deine Angriffskraft um +6.',
          },
        ];
        actionButtonLabel = 'Schatten-Segen empfangen (+30 Energie, +6 ANG) [F]';
        actionType = 'upgrade_guild';
      } else {
        lines = [
          {
            speaker: 'Gildenführer Aldric',
            role: 'Gildenmeister',
            text: this.storyStep === 'campaign_completed'
              ? 'Sonnenfeste dankt dir, Schattenritter! Die Kanäle sind sicher, aber du kannst deine Künste jederzeit vor den Toren weiter schärfen.'
              : 'Durchquere das Nordtor und erklimme den Felsenweg zur Zitadelle. Nutze [R] Domäne der Schatten gegen Vael!',
          },
        ];
      }
    }
    // 2. Hauptmann Henrik am Südtor (Abschluss Kapitel 1 -> Start Kapitel 2!)
    else if (npc.id === 'guard_captain_henrik') {
      if (this.storyStep === 'ch1_talk_captain') {
        lines = [
          {
            speaker: 'Hauptmann Henrik',
            role: 'Kommandant am Südtor',
            text: 'Willkommen am Südtor, Knappe! Gut, dass Aldric dich geschickt hat — unsere Späher haben am Kanalufer etwas Beunruhigendes entdeckt.',
          },
          {
            speaker: 'Hauptmann Henrik',
            role: 'Kommandant am Südtor',
            text: 'Hafenmeister Finn fand am Südost-Hafensteg dunkle violette Spuren. Untersuche den Steg und sieh nach, ob sich Schatten-Späher vor dem Südtor sammeln!',
          },
        ];
        actionButtonLabel = 'Kapitel 1 abschließen & Kapitel 2 starten [F]';
        actionType = 'advance_story';
      }
    }
    // 3. Meisterschmied Torben — Klingen-Upgrade nach Kapitel 2!
    else if (npc.id === 'blacksmith_torben') {
      if (this.upgrades.smithForgedBlade) {
        lines = [
          {
            speaker: 'Meisterschmied Torben',
            role: 'Waffenschmied',
            text: 'Deine Schattenstahl-Klinge glänzt tadellos! Zeig Schatten-Kommandant Vael da oben auf der Zitadelle, was echte Schmiedekunst ist!',
          },
        ];
      } else if (this.upgrades.smithAvailable) {
        lines = [
          {
            speaker: 'Meisterschmied Torben',
            role: 'Waffenschmied',
            text: 'Aldric hat mir von deinem Sieg über die Schatten-Späher erzählt! Ich habe aus gehärtetem Zitadellen-Eisen eine neue Klinge für dich bereitgelegt.',
          },
          {
            speaker: 'Meisterschmied Torben',
            role: 'Waffenschmied',
            text: 'Mit diesem Upgrade erhältst du dauerhaft +12 Angriffskraft und +35 maximale Lebenspunkte!',
          },
        ];
        actionButtonLabel = 'Schattenstahl-Klinge schmieden (+12 ANG, +35 HP) [F]';
        actionType = 'upgrade_smith';
      }
    }

    this.activeDialogue = {
      npcId: npc.id,
      npcName: npc.name,
      npcRole: npc.role,
      accentColor: npc.accentColor,
      lines,
      lineIndex: 0,
      actionButtonLabel,
      actionType,
    };

    const firstSpeaker = lines[0]?.speaker === 'Kael' ? 'kael' : 'npc';
    this.audio.playDialogueCue(firstSpeaker);
    this.emitHUD();
  }

  public advanceDialogue(): void {
    if (!this.activeDialogue) return;
    if (this.activeDialogue.lineIndex < this.activeDialogue.lines.length - 1) {
      const nextIdx = this.activeDialogue.lineIndex + 1;
      const speaker = this.activeDialogue.lines[nextIdx]?.speaker === 'Kael' ? 'kael' : 'npc';
      this.audio.playDialogueCue(speaker);
      this.activeDialogue = { ...this.activeDialogue, lineIndex: nextIdx };
      this.emitHUD();
    } else if (this.activeDialogue.actionType && this.activeDialogue.actionType !== 'none') {
      this.handleDialogueAction();
    } else {
      this.closeDialogue();
    }
  }

  public handleDialogueAction(): void {
    if (!this.activeDialogue) return;
    const action = this.activeDialogue.actionType;

    if (action === 'advance_story') {
      switch (this.storyStep) {
        case 'ch1_talk_aldric':
          this.storyStep = 'ch1_patrol_bridges';
          this.showToast('Kapitel 1 gestartet: Überquere 2 Kanalbrücken!');
          break;
        case 'ch1_talk_captain':
          this.storyStep = 'ch2_investigate_harbor';
          this.grantXP(90);
          this.hp = this.maxHp;
          this.showToast('Kapitel 1 abgeschlossen (+90 EP)! Kapitel 2: Schatten am Kanal');
          break;
        case 'ch2_investigate_harbor':
          this.storyStep = 'ch2_defeat_scouts';
          this.showToast('Spuren entdeckt! Besiege 5 Schatten-Späher vor dem Südtor.');
          break;
        case 'ch2_report_aldric':
          this.storyStep = 'ch3_climb_citadel';
          this.upgrades.smithAvailable = true;
          this.upgrades.guildAvailable = true;
          this.grantXP(180);
          this.hp = this.maxHp;
          this.shadowEnergy = this.maxShadowEnergy;
          this.showToast('Kapitel 2 abgeschlossen (+180 EP)! Schmied- & Gilden-Upgrades verfügbar!');
          break;
        case 'ch3_victory_return':
          this.storyStep = 'campaign_completed';
          this.grantXP(250);
          this.hp = this.maxHp;
          this.shadowEnergy = this.maxShadowEnergy;
          this.combat.spawnShockwave(this.playerPos.clone().setY(this.playerPos.y + 0.16), 5.2, 0xfacc15);
          this.showToast('KAMPAGNE ABGESCHLOSSEN! Neuer Titel: Schattenritter von Sonnenfeste!');
          break;
        default:
          break;
      }
    } else if (action === 'upgrade_smith' && !this.upgrades.smithForgedBlade) {
      this.upgrades.smithForgedBlade = true;
      this.attackPower += 12;
      this.maxHp += 35;
      this.hp = this.maxHp;
      this.combat.spawnShockwave(this.playerPos.clone().setY(this.playerPos.y + 0.16), 3.6, 0xf97316);
      this.showToast('Schattenstahl-Klinge geschmiedet! +12 Angriff & +35 Max HP');
    } else if (action === 'upgrade_guild' && !this.upgrades.guildShadowBlessing) {
      this.upgrades.guildShadowBlessing = true;
      this.maxShadowEnergy += 30;
      this.shadowEnergy = this.maxShadowEnergy;
      this.attackPower += 6;
      this.combat.spawnShockwave(this.playerPos.clone().setY(this.playerPos.y + 0.16), 3.6, 0xa855f7);
      this.showToast('Schatten-Segen erhalten! +30 Max Schatten-Energie & +6 Angriff');
    }

    this.persistAutoSave();
    this.closeDialogue();
  }

  public closeDialogue(): void {
    this.activeDialogue = null;
    this.emitHUD();
  }

  private grantXP(amount: number): void {
    this.xp += amount;
    while (this.xp >= this.xpToNext) {
      this.xp -= this.xpToNext;
      this.level += 1;
      this.maxHp += 25;
      this.hp = this.maxHp;
      this.attackPower += 4;
      this.maxShadowEnergy += 10;
      this.shadowEnergy = this.maxShadowEnergy;
      this.xpToNext = Math.round(this.xpToNext * 1.35);
      this.audio.playLevelUp();
      this.showToast(`LEVEL UP! Stufe ${this.level} (+25 HP, +4 ANG, +10 Energie)`);
      this.combat.spawnShockwave(this.playerPos.clone().setY(this.playerPos.y + 0.15), 3.8, 0xfacc15);
      this.persistAutoSave();
    }
  }

  private showToast(msg: string): void {
    this.toastMessage = msg;
    this.toastTimer = 3.5;
  }

  // -------------------------------------------------------------------------
  // Haupt-Render-Loop (Direktes MSAA ohne Bloom-Pass!)
  // -------------------------------------------------------------------------

  private start(): void {
    this.lastTimestamp = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      const rawDt = Math.min(0.05, Math.max(0.0001, (now - this.lastTimestamp) / 1000));
      this.lastTimestamp = now;

      // Live FPS berechnen
      this.fpsFrames += 1;
      this.fpsAccum += rawDt;
      if (this.fpsAccum >= 0.4) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
        this.fpsFrames = 0;
        this.fpsAccum = 0;
      }

      // Hit-Stop Mini-Freeze (~40ms bei wuchtigen Treffern)
      let actionDt = rawDt;
      if (this.hitStopTimer > 0) {
        this.hitStopTimer = Math.max(0, this.hitStopTimer - rawDt);
        actionDt = rawDt * 0.05;
      }

      const worldDt = actionDt * this.worldTimeScale;
      this.rawElapsed += rawDt;
      this.worldElapsed += worldDt;

      this.update(rawDt, actionDt, worldDt);
      this.renderer.render(this.scene, this.camera);
      this.lastDrawCalls = this.renderer.info.render.calls;
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private update(rawDt: number, actionDt: number, worldDt: number): void {
    if (this.gamePhase === 'title' || this.gamePhase === 'prologue_complete') {
      this.cutscene.updateTitleScreen(rawDt, this.rawElapsed, this.camera);
      this.skyRig.updateSky(this.worldElapsed, this.camera.position);
      this.camera.updateMatrixWorld();
      this.camProjScreenMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
      this.camFrustum.setFromProjectionMatrix(this.camProjScreenMatrix);
      this.world.animatedObjects.updateEnvironment(this.worldElapsed, rawDt, this.camera.position, this.camFrustum);

      this.hudEmitAccumulator += rawDt;
      if (this.hudEmitAccumulator >= 0.14) {
        this.hudEmitAccumulator = 0;
        this.emitHUD();
      }
      return;
    }

    if (this.gamePhase === 'intro_cutscene') {
      const res = this.cutscene.updateIntro(rawDt, this.camera);
      this.cutsceneHUD = res.hud;
      this.skyRig.updateSky(this.worldElapsed, this.camera.position);
      this.camera.updateMatrixWorld();
      if (res.done) {
        this.enterHutAfterIntro();
        return;
      }
      this.hudEmitAccumulator += rawDt;
      if (this.hudEmitAccumulator >= 0.045) {
        this.hudEmitAccumulator = 0;
        this.emitHUD();
      }
      return;
    }

    if (this.gamePhase === 'finale_cutscene') {
      const res = this.cutscene.updateFinale(rawDt, this.camera);
      this.cutsceneHUD = res.hud;
      this.skyRig.updateSky(this.worldElapsed, this.camera.position);
      this.camera.updateMatrixWorld();
      this.camProjScreenMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
      this.camFrustum.setFromProjectionMatrix(this.camProjScreenMatrix);
      this.world.animatedObjects.updateEnvironment(this.worldElapsed, rawDt, this.camera.position, this.camFrustum);
      if (res.done) {
        this.enterPrologueComplete();
        return;
      }
      this.hudEmitAccumulator += rawDt;
      if (this.hudEmitAccumulator >= 0.045) {
        this.hudEmitAccumulator = 0;
        this.emitHUD();
      }
      return;
    }

    // Cooldowns & Buffs
    if (this.shadowCooldown > 0) this.shadowCooldown = Math.max(0, this.shadowCooldown - rawDt);
    if (this.skillQCooldown > 0) this.skillQCooldown = Math.max(0, this.skillQCooldown - rawDt);
    if (this.skillECooldown > 0) this.skillECooldown = Math.max(0, this.skillECooldown - rawDt);
    if (this.skillRCooldown > 0) this.skillRCooldown = Math.max(0, this.skillRCooldown - rawDt);
    if (this.invulnerableTimer > 0) this.invulnerableTimer = Math.max(0, this.invulnerableTimer - rawDt);
    if (this.ultCinematicTimer > 0) this.ultCinematicTimer = Math.max(0, this.ultCinematicTimer - rawDt);
    if (this.ultFlashAlpha > 0) this.ultFlashAlpha = Math.max(0, this.ultFlashAlpha - rawDt * 2.1);

    if (this.tutorialBannerTimer > 0) {
      this.tutorialBannerTimer = Math.max(0, this.tutorialBannerTimer - rawDt);
      if (this.tutorialBannerTimer <= 0) {
        this.tutorialBanner = null;
      }
    }

    if (this.ambushBuffRemaining > 0) {
      this.ambushBuffRemaining = Math.max(0, this.ambushBuffRemaining - worldDt);
    }
    if (this.comboResetTimer > 0 && this.attackTimer <= 0) {
      this.comboResetTimer = Math.max(0, this.comboResetTimer - worldDt);
      if (this.comboResetTimer <= 0) this.comboStep = 0;
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= rawDt;
      if (this.toastTimer <= 0) this.toastMessage = null;
    }

    if (!this.isShadowAiming && this.activeSkill !== 'R') {
      this.shadowEnergy = Math.min(this.maxShadowEnergy, this.shadowEnergy + rawDt * 9.5);
    }
    if (this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + worldDt * 2.2);
    }

    // Dynamische Zonen-Atmosphäre & Musik (Dorf -> Düsterwald -> Königsstadt + Kampfmusik)
    const nextMood: AtmosphereMood = this.playerPos.z > 1288 ? 'village' : this.playerPos.z > 505 ? 'forest' : 'city';
    if (nextMood !== this.currentMood) {
      this.currentMood = nextMood;
    }
    this.skyRig.setAtmosphereMood(this.currentMood, rawDt);
    this.audio.setMusicZone(this.currentMood as BgmZone);
    this.audio.setCombatActive(this.combat.isInCombat(this.playerPos));

    this.updatePlayer(actionDt, worldDt);
    if (this.isGrounded && !this.isHoverMode && this.hp > 0) {
      this.lastSafePos.copy(this.playerPos);
      this.lastSafeYaw = this.playerYaw;
    }
    this.autoSaveTimer += rawDt;
    if (this.autoSaveTimer >= 15.0) {
      this.autoSaveTimer = 0;
      this.persistAutoSave();
    }
    this.updateStoryExplorationTriggers();

    // Kamera, Himmel & Sichtfeld-Frustum zuerst aktualisieren, damit Raycast & Frustum-Culling 0 Frame-Delay haben
    this.updateCamera(rawDt);
    this.skyRig.updateSky(this.worldElapsed, this.camera.position);
    this.camera.updateMatrixWorld();
    this.camProjScreenMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.camFrustum.setFromProjectionMatrix(this.camProjScreenMatrix);

    if (this.isShadowAiming) {
      this.updateShadowAimRaycast();
    }
    this.combat.updateShadowTeleportVisuals(
      this.isShadowAiming,
      rawDt,
      this.rawElapsed,
      this.playerPos,
      this.shadowTargetPos,
      this.shadowTargetValid
    );

    const waveHits = this.combat.updateProjectiles(worldDt, this.world.colliders, this.world.getGroundHeight);
    if (waveHits.length > 0) {
      this.processHitEvents(waveHits, waveHits.some((h) => h.isAmbush), true, 'SCHATTENWELLE!');
    }

    this.combat.updateEnemies(
      worldDt,
      this.worldElapsed,
      this.playerPos,
      this.world.colliders,
      this.world.getGroundHeight,
      (dmg, knockDir) => {
        if (this.invulnerableTimer > 0) {
          this.spawnDamageNumber(this.playerPos.clone().add(new THREE.Vector3(0, 1.7, 0)), 0, false, false, false, 'UNVERWUNDBAR');
          return;
        }
        this.hp = Math.max(0, this.hp - dmg);
        this.playerVel.x += knockDir.x * 5.2;
        this.playerVel.z += knockDir.z * 5.2;
        this.cameraShake = 0.2;
        this.hitStopTimer = 0.036;
        this.audio.playHitImpact(false, false);
        this.audio.playCombatGrunt('kael', 'hit');
        this.spawnDamageNumber(this.playerPos.clone().add(new THREE.Vector3(0, 1.5, 0)), dmg, false, false, true);

        if (this.hp <= 0) {
          this.hp = this.maxHp;
          this.shadowEnergy = this.maxShadowEnergy;
          if (stepIndex(this.storyStep) < stepIndex('ch1_talk_aldric')) {
            this.playerPos.set(0, this.world.getGroundHeight(0, 1360), 1360);
            this.showToast('In Ohnmacht gefallen — Du erwachst sicher auf dem Dorfplatz von Aschenbach.');
          } else {
            this.playerPos.set(13.5, this.world.getGroundHeight(13.5, 224), 224);
            this.showToast('Du wurdest zum Großen Marktplatz von Sonnenfeste zurückgebracht.');
          }
          this.playerVel.set(0, 0, 0);
          this.isHoverMode = false;
          this.isGrounded = true;
          this.activeSkill = null;
        }
      },
      this.camFrustum
    );

    this.combat.updateParticles(rawDt, worldDt);
    this.updateWorldAndNPCs(worldDt);

    for (let i = this.damageItems.length - 1; i >= 0; i--) {
      this.damageItems[i].age += rawDt;
      this.damageItems[i].worldPos.y += rawDt * 1.12;
      if (this.damageItems[i].age >= this.damageItems[i].lifetime) {
        this.damageItems.splice(i, 1);
      }
    }

    this.hudEmitAccumulator += rawDt;
    if (this.hudEmitAccumulator >= 0.04) {
      this.hudEmitAccumulator = 0;
      this.emitHUD();
    }
  }

  private updateStoryExplorationTriggers(): void {
    // Prolog Schritt 1: Hütte verlassen -> Poster am Dorfplatz finden
    if (this.storyStep === 'prologue_leave_hut' && this.playerPos.z < 1372.5) {
      this.storyStep = 'prologue_read_poster';
      this.persistAutoSave();
      this.showTutorial(
        'village_poster',
        'Dorf Aschenbach',
        '[F] Interagieren · [I] Inventar',
        'Nähere dich dem leuchtenden Aushang auf dem Dorfplatz und drücke [F]!'
      );
      this.emitHUD();
    }

    // Prolog-Hindernisse & Banditen-Tutorials entlang der nebligen Tannen-Allee
    if (this.storyStep === 'prologue_forest_journey') {
      if (this.playerPos.z < 1188 && this.playerPos.z > 1152) {
        this.showTutorial(
          'obstacle_chasm',
          'Hindernis I · Umgestürzte Tannenstämme',
          '[2×W] Sprinten + [Leertaste] Springen',
          'Nimm Anlauf auf dem Waldweg und springe über die beiden übereinander liegenden Baumstämme!'
        );
      }
      if (this.playerPos.z < 1112 && this.playerPos.z > 1072) {
        this.showTutorial(
          'combat_bandits',
          'Banditen-Hinterhalt im Tannenwald!',
          '[LMB] Schwert-Kombo · [E] Schattenvorstoß · [R] Ultimate',
          'Weiche Telegraphen aus, durchbreche Gegner mit [E] und entfessle auf [R] die Domäne der Schatten!'
        );
      }
      if (this.playerPos.z < 1030 && this.playerPos.z > 995 && !this.world.barricade.destroyed) {
        this.showTutorial(
          'obstacle_barricade',
          'Hindernis II · Dichtes Holz- & Felsverhau',
          '[Linksklick] Schwert-Kombo oder [Q] Schattenwelle',
          'Zerschmettere das natürliche Holz- und Felsverhau mit kräftigen Schwertschlägen oder [Q] Schattenwelle!'
        );
      }
      if (this.playerPos.z < 874 && this.playerPos.z > 844) {
        this.showTutorial(
          'obstacle_bridge',
          'Hindernis III · Waldfluss & Felsenfurt',
          '[Strg]+[Leertaste] über den Felsen oder [Shift] -> [LMB]',
          'Springe mit Anlauf auf den mittleren Flussfelsen oder nutze [Shift] -> [Linksklick] zum Schatten-Teleport ans Nordufer!'
        );
      }

      // Ankunft vor dem gewaltigen Südtor -> Prolog-End-Cutscene!
      if (this.playerPos.z <= 424 && Math.abs(this.playerPos.x) < 28) {
        if (document.pointerLockElement === this.canvas) {
          document.exitPointerLock?.();
        }
        this.keys.clear();
        this.isShadowAiming = false;
        this.worldTimeScale = 1.0;
        this.gamePhase = 'finale_cutscene';
        this.cutscene.startFinale();
        this.emitHUD();
        return;
      }
    }

    // Kapitel 1: Kanal- & Königsbrücken-Patrouille
    if (this.storyStep === 'ch1_patrol_bridges') {
      for (const bridge of this.world.bridges) {
        if (this.visitedBridges.has(bridge.id)) continue;
        const dist = Math.hypot(this.playerPos.x - bridge.center.x, this.playerPos.z - bridge.center.z);
        if (dist <= bridge.radius) {
          this.visitedBridges.add(bridge.id);
          if (this.visitedBridges.size >= 2) {
            this.storyStep = 'ch1_talk_captain';
            this.showToast(`Brücke patrouilliert: ${bridge.label} (2/2)! Melde dich bei Hauptmann Henrik am Südtor.`);
          } else {
            this.showToast(`Brücke patrouilliert: ${bridge.label} (1/2) — überquere noch eine Brücke!`);
          }
          this.persistAutoSave();
          this.emitHUD();
        }
      }
    }

    // Kapitel 3: Ankunft oben im Inneren Burghof des Königlichen Feuerschlosses
    if (this.storyStep === 'ch3_climb_citadel') {
      const distCitadel = Math.hypot(
        this.playerPos.x - this.world.citadelCourtyardCenter.x,
        this.playerPos.z - this.world.citadelCourtyardCenter.z
      );
      if (distCitadel < 32.0 && this.playerPos.y > 15.0) {
        this.storyStep = 'ch3_defeat_boss';
        this.showToast('Königlicher Burghof erreicht! Besiege Schatten-Kommandant Vael!');
        this.persistAutoSave();
        this.emitHUD();
      }
    }
  }

  private updatePlayer(actionDt: number, worldDt: number): void {
    const dt = this.isShadowAiming ? worldDt : actionDt;

    // Aktive Kampf-Skills (Q / E / R) fortschreiben
    let skillProgress = 0;
    if (this.activeSkill) {
      this.skillTimer = Math.max(0, this.skillTimer - dt);
      skillProgress = 1 - this.skillTimer / Math.max(0.01, this.skillDuration);

      if (this.activeSkill === 'Q' && !this.skillHitTriggered && skillProgress >= 0.22) {
        this.skillHitTriggered = true;
        const hadAmbush = this.ambushBuffRemaining > 0;
        if (hadAmbush) this.ambushBuffRemaining = 0;
        this.cameraShake = Math.max(this.cameraShake, 0.09);
        this.audio.playSkillQWave();
        this.audio.playCombatGrunt('kael', 'attack');
        this.combat.spawnSkillQ_ShadowWave(this.playerPos, this.playerYaw, this.attackPower, hadAmbush);
      } else if (this.activeSkill === 'R') {
        if (skillProgress >= 0.24) {
          const tempestPhase = THREE.MathUtils.clamp((skillProgress - 0.24) / 0.76, 0, 1);
          const expectedTicks = Math.min(5, Math.floor(tempestPhase * 5) + 1);
          while (this.tempestTickCount < expectedTicks) {
            const idx = this.tempestTickCount;
            this.tempestTickCount += 1;
            if (idx === 0) {
              this.ultFlashAlpha = 0.85;
              this.cameraShake = 0.26;
            }
            this.player.triggerSlashArc('skillR', this.playerPos, this.playerYaw + idx * 1.25, true);
            const hits = this.combat.executeSkillR_ShadowTempestTick(this.playerPos, this.attackPower, idx);
            this.processHitEvents(hits, false, true, idx === 4 ? 'DOMÄNE DER SCHATTEN!' : undefined);
          }
        }
      }

      if (this.skillTimer <= 0) {
        this.activeSkill = null;
      }
    }

    // 3-Hit-Klingen-Kombo fortschreiben
    let isAttacking = false;
    let attackProgress = 0;

    if (this.attackTimer > 0 && !this.activeSkill) {
      isAttacking = true;
      this.attackTimer = Math.max(0, this.attackTimer - dt);
      attackProgress = 1 - this.attackTimer / this.attackDuration;

      if (!this.attackArcTriggered && attackProgress >= 0.2) {
        this.attackArcTriggered = true;
        const kind = this.comboStep === 1 ? 'combo1' : this.comboStep === 2 ? 'combo2' : 'combo3';
        this.player.triggerSlashArc(kind, this.playerPos, this.playerYaw, this.ambushBuffRemaining > 0);
      }

      if (!this.attackHitTriggered && attackProgress >= 0.34) {
        this.attackHitTriggered = true;
        const hadAmbush = this.ambushBuffRemaining > 0;
        const hits = this.combat.executePlayerAttackHit(
          this.playerPos,
          this.playerYaw,
          this.comboStep,
          this.attackPower,
          hadAmbush
        );
        this.processHitEvents(hits, hadAmbush, false);
      }

      if (this.attackTimer <= 0) {
        if (this.comboQueued && this.comboStep < 3) {
          this.startComboHit(this.comboStep + 1);
        } else {
          this.comboQueued = false;
        }
      }
    }

    // Realistisches Physik-Movement + Schwebemodus [V] (Schnellflug, Leertaste Hoch, C/Strg Runter)
    if (!document.hasFocus() || document.hidden) {
      if (this.keys.size > 0 || this.doubleTapSprintActive || this.isSprintingNow || this.playerVel.x !== 0 || this.playerVel.z !== 0) {
        this.resetInputs();
      }
    }
    let moveX = 0;
    let moveZ = 0;
    const allowInput =
      document.hasFocus() &&
      !document.hidden &&
      !this.activeDialogue &&
      !this.questLogOpen &&
      !this.fastTravelOpen &&
      !this.isShadowAiming &&
      !this.inventoryOpen &&
      !this.posterModalOpen;
    if (allowInput) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ -= 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    }

    const hasMoveInput = moveX !== 0 || moveZ !== 0;
    const canSteer = this.isHoverMode || (!isAttacking && (this.activeSkill === null || this.activeSkill === 'R'));

    if (this.isHoverMode) {
      this.doubleTapSprintActive = false;
      this.isSprintingNow = false;
      const hoverSpeed = 38.0; // Schneller Panorama-Flug über 1.5km Dorf, 5-Ring-Riesenstadt & 3x Königsschloss!

      if (hasMoveInput) {
        const camForward = this.tmpVecA.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
        const camRight = this.tmpVecB.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).normalize();

        const desiredDir = this.tmpDesiredDir
          .set(0, 0, 0)
          .addScaledVector(camForward, moveZ)
          .addScaledVector(camRight, moveX)
          .normalize();

        const blend = 1 - Math.exp(-dt * 8.5);
        this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, desiredDir.x * hoverSpeed, blend);
        this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, desiredDir.z * hoverSpeed, blend);

        const desiredYaw = Math.atan2(desiredDir.x, desiredDir.z);
        let yawDelta = ((desiredYaw - this.playerYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
        const targetLean = THREE.MathUtils.clamp(yawDelta * 0.65, -0.42, 0.42);
        this.turnLean = THREE.MathUtils.lerp(this.turnLean, targetLean, Math.min(1, dt * 9));
        this.playerYaw = desiredYaw;
      } else {
        const blend = 1 - Math.exp(-dt * 5.8);
        this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, 0, blend);
        this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, 0, blend);
        this.turnLean = THREE.MathUtils.lerp(this.turnLean, 0, Math.min(1, dt * 8));
      }

      // Vertikale Flugsteuerung: Leertaste = Hoch, C oder Strg = Runter (bis 210m über dem 148m Bergfried!)
      const ascend = allowInput && this.keys.has('Space');
      const descend =
        allowInput && (this.keys.has('KeyC') || this.keys.has('ControlLeft') || this.keys.has('ControlRight'));
      const targetVy = (ascend ? 24.0 : 0) - (descend ? 24.0 : 0);
      this.playerVel.y = THREE.MathUtils.lerp(this.playerVel.y, targetVy, 1 - Math.exp(-dt * 7.8));

      let nextX = THREE.MathUtils.clamp(this.playerPos.x + this.playerVel.x * dt, this.worldMinX - 40, this.worldMaxX + 40);
      let nextZ = THREE.MathUtils.clamp(this.playerPos.z + this.playerVel.z * dt, this.worldMinZ - 40, this.worldMaxZ + 40);
      const resolved = this.resolvePlayerCollisions(nextX, this.playerPos.y, nextZ, 0.45);
      nextX = resolved.x;
      nextZ = resolved.z;

      const groundY = this.world.getGroundHeight(nextX, nextZ);
      this.lastPlayerGroundY = groundY;
      const minHoverY = groundY + 0.55;
      let nextY = THREE.MathUtils.clamp(this.playerPos.y + this.playerVel.y * dt, minHoverY, 210.0);
      if (nextY <= minHoverY + 0.01 && this.playerVel.y < 0) {
        this.playerVel.y = 0;
      }

      this.wasGrounded = false;
      this.isGrounded = false;
      this.landingSquash = 0;
      this.playerPos.set(nextX, nextY, nextZ);
      this.player.root.position.copy(this.playerPos);

      this.targetQuat.setFromAxisAngle(this.upAxis, this.playerYaw);
      this.playerQuat.slerp(this.targetQuat, Math.min(1, actionDt * 10));
      this.player.root.quaternion.copy(this.playerQuat);

      // Dezente dunkle Schatten-Partikel unter Kaels Stiefeln während des Schwebens
      this.hoverWispAccum += actionDt;
      if (this.hoverWispAccum >= 0.085) {
        this.hoverWispAccum = 0;
        this.combat.spawnHoverBootWisps(this.playerPos);
      }

      const actualGroundSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
      const speedNorm = Math.min(1, actualGroundSpeed / hoverSpeed);
      this.moveMode = 'hover';

      this.player.update({
        dt,
        elapsed: this.worldElapsed,
        moveSpeedNormalized: speedNorm,
        actualGroundSpeed,
        turnLean: this.turnLean,
        landingSquash: 0,
        isGrounded: false,
        verticalVelocity: this.playerVel.y,
        actionState: this.isShadowAiming ? 'shadowAim' : 'hover',
        attackProgress: 0,
        comboStep: 1,
        isShadowAiming: this.isShadowAiming,
        hasAmbushBuff: this.ambushBuffRemaining > 0,
        isSprinting: false,
      });
      return;
    }

    if (!hasMoveInput || !this.keys.has('KeyW') || this.activeSkill !== null) {
      this.doubleTapSprintActive = false;
    }

    const isSprinting =
      hasMoveInput && this.keys.has('KeyW') && this.activeSkill === null && this.doubleTapSprintActive;
    this.isSprintingNow = isSprinting && this.isGrounded;
    const maxSpeed = this.activeSkill === 'R' ? 4.3 : isSprinting ? 11.4 : 6.4;

    if (hasMoveInput && canSteer) {
      const camForward = this.tmpVecA.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
      const camRight = this.tmpVecB.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).normalize();

      const desiredDir = this.tmpDesiredDir
        .set(0, 0, 0)
        .addScaledVector(camForward, moveZ)
        .addScaledVector(camRight, moveX)
        .normalize();

      // Sanfte physikalische Beschleunigung statt Ruck-Start
      const accel = this.isGrounded ? 15.5 : 6.0;
      const targetVx = desiredDir.x * maxSpeed;
      const targetVz = desiredDir.z * maxSpeed;
      const blend = 1 - Math.exp(-dt * accel);
      this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, targetVx, blend);
      this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, targetVz, blend);

      const desiredYaw = Math.atan2(desiredDir.x, desiredDir.z);
      let yawDelta = ((desiredYaw - this.playerYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
      // Kurvenneigung aus Drehgeschwindigkeit berechnen
      const targetLean = THREE.MathUtils.clamp(yawDelta * 0.55, -0.32, 0.32);
      this.turnLean = THREE.MathUtils.lerp(this.turnLean, targetLean, Math.min(1, dt * 11));
      this.playerYaw = desiredYaw;
    } else {
      // Natürlicher Auslaufschritt beim Abbremsen
      const decel = isAttacking || this.activeSkill ? 7.8 : this.isGrounded ? 10.8 : 2.6;
      const blend = 1 - Math.exp(-dt * decel);
      this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, 0, blend);
      this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, 0, blend);
      this.turnLean = THREE.MathUtils.lerp(this.turnLean, 0, Math.min(1, dt * 10));
    }

    const actualGroundSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
    const speedNorm = Math.min(1, actualGroundSpeed / 10.6);

    if (this.isSprintingNow && actualGroundSpeed > 8.6) {
      this.sprintAfterimageAccum += dt;
      if (this.sprintAfterimageAccum >= 0.14) {
        this.sprintAfterimageAccum = 0;
        this.combat.spawnSprintAfterimage(this.playerPos, this.playerYaw);
      }
    } else {
      this.sprintAfterimageAccum = 0;
    }

    // Gravitation, exakte Bodenhaftung (inkl. Step-Down auf Brücken, Treppen & Rampen!) & Lande-Abfedern
    this.wasGrounded = this.isGrounded;
    const prevVy = this.playerVel.y;
    this.playerVel.y -= 25.5 * dt;

    let nextX = THREE.MathUtils.clamp(this.playerPos.x + this.playerVel.x * dt, this.worldMinX, this.worldMaxX);
    let nextZ = THREE.MathUtils.clamp(this.playerPos.z + this.playerVel.z * dt, this.worldMinZ, this.worldMaxZ);

    const resolved = this.resolvePlayerCollisions(nextX, this.playerPos.y, nextZ, 0.45);
    nextX = resolved.x;
    nextZ = resolved.z;

    let groundY = this.world.getGroundHeight(nextX, nextZ);
    if (this.wasGrounded && this.playerVel.y <= 0 && groundY - this.playerPos.y > 1.35) {
      nextX = this.playerPos.x;
      nextZ = this.playerPos.z;
      this.playerVel.x = 0;
      this.playerVel.z = 0;
      groundY = this.world.getGroundHeight(nextX, nextZ);
    }
    this.lastPlayerGroundY = groundY;
    let nextY = this.playerPos.y + this.playerVel.y * dt;

    // Bergab-Bodenhaftung: Beim Herabgehen über gewölbte Brücken, Kathedralen-Stufen & Zitadellen-Rampe
    // sofort sauber am Boden kleben statt in den Sprungzustand zu fallen!
    const canStepDown =
      this.wasGrounded && this.playerVel.y <= 0 && nextY > groundY && nextY - groundY <= 0.58;

    if ((nextY <= groundY + 0.03 && this.playerVel.y <= 0) || canStepDown) {
      if (!this.wasGrounded && prevVy < -3.8) {
        this.landingSquash = Math.min(1.0, Math.abs(prevVy) / 13.0);
        this.audio.playLand();
      }
      nextY = groundY;
      this.playerVel.y = 0;
      this.isGrounded = true;
    } else {
      this.isGrounded = false;
    }

    if (this.landingSquash > 0.001) {
      this.landingSquash = Math.max(0, this.landingSquash - dt * 4.4);
    }

    if (!this.isHoverMode && Math.abs(nextZ - 840) < 11.5 && this.world.isWater(nextX, nextZ) && nextY < -0.15) {
      const safeX = this.world.obstaclePositions.collapsedBridge.x;
      const safeZ = 855.5;
      const safeY = this.world.getGroundHeight(safeX, safeZ);
      nextX = safeX;
      nextY = safeY;
      nextZ = safeZ;
      this.playerVel.set(0, 0, 0);
      this.isGrounded = true;
      this.showToast('Im reißenden Waldfluss abgerutscht — versuche Sprint-Sprung [2×W+Leertaste] oder [Shift]!');
    }

    this.playerPos.set(nextX, nextY, nextZ);
    this.player.root.position.copy(this.playerPos);

    this.targetQuat.setFromAxisAngle(this.upAxis, this.playerYaw);
    this.playerQuat.slerp(this.targetQuat, Math.min(1, actionDt * (isAttacking || this.activeSkill ? 20 : 12)));
    this.player.root.quaternion.copy(this.playerQuat);

    if (this.isGrounded && !this.isHoverMode && actualGroundSpeed > 0.65 && !isAttacking && !this.activeSkill) {
      this.footstepDist += actualGroundSpeed * dt;
      if (this.footstepDist >= 2.15) {
        this.footstepDist = 0;
        this.audio.playFootstep(this.world.getSurfaceType(this.playerPos.x, this.playerPos.z));
      }
    } else {
      this.footstepDist = 0;
    }

    // Action-State bestimmen (inkl. walk / run / sprint & Q / E / R!)
    let actionState: CharacterActionState = 'idle';
    if (this.isShadowAiming) {
      actionState = 'shadowAim';
      this.moveMode = 'idle';
    } else if (this.activeSkill === 'Q') {
      actionState = 'skillQ';
    } else if (this.activeSkill === 'E') {
      actionState = 'skillE';
    } else if (this.activeSkill === 'R') {
      actionState = 'skillR';
    } else if (isAttacking) {
      actionState = this.comboStep === 1 ? 'attack1' : this.comboStep === 2 ? 'attack2' : 'attack3';
    } else if (!this.isGrounded) {
      actionState = 'jump';
    } else if (actualGroundSpeed > 0.35) {
      if (actualGroundSpeed < 4.1) {
        actionState = 'walk';
        this.moveMode = 'walk';
      } else if (actualGroundSpeed > 8.1) {
        actionState = 'sprint';
        this.moveMode = 'sprint';
      } else {
        actionState = 'run';
        this.moveMode = 'run';
      }
    } else {
      this.moveMode = 'idle';
    }

    this.player.update({
      dt,
      elapsed: this.worldElapsed,
      moveSpeedNormalized: speedNorm,
      actualGroundSpeed,
      turnLean: this.turnLean,
      landingSquash: this.landingSquash,
      isGrounded: this.isGrounded,
      verticalVelocity: this.playerVel.y,
      actionState,
      attackProgress: this.activeSkill ? skillProgress : attackProgress,
      comboStep: Math.max(1, this.comboStep),
      isShadowAiming: this.isShadowAiming,
      hasAmbushBuff: this.ambushBuffRemaining > 0,
      isSprinting: this.isSprintingNow,
    });
  }

  private resolvePlayerCollisions(x: number, y: number, z: number, radius: number) {
    let rx = x;
    let rz = z;
    const radSq = radius * radius;
    const colliders = this.world.colliders;
    const oriented = this.world.orientedColliders;
    const trunks = this.world.trunkColliders;

    for (let pass = 0; pass < 3; pass++) {
      // 1. Achsenparallele Box-Collider (mit echter Shortest-Axis-Auflösung statt blindem rz += radius!)
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        if (c.disabled) continue;
        if (y >= c.maxY - 0.18 || y + 1.85 <= c.minY) continue;
        const closestX = THREE.MathUtils.clamp(rx, c.minX, c.maxX);
        const closestZ = THREE.MathUtils.clamp(rz, c.minZ, c.maxZ);
        const dx = rx - closestX;
        const dz = rz - closestZ;
        const distSq = dx * dx + dz * dz;
        if (distSq < radSq) {
          if (distSq > 0.000001) {
            const dist = Math.sqrt(distSq);
            const push = radius - dist;
            rx += (dx / dist) * push;
            rz += (dz / dist) * push;
          } else {
            const dMinX = rx - c.minX;
            const dMaxX = c.maxX - rx;
            const dMinZ = rz - c.minZ;
            const dMaxZ = c.maxZ - rz;
            const minD = Math.min(dMinX, dMaxX, dMinZ, dMaxZ);
            if (minD === dMinX) rx = c.minX - radius;
            else if (minD === dMaxX) rx = c.maxX + radius;
            else if (minD === dMinZ) rz = c.minZ - radius;
            else rz = c.maxZ + radius;
          }
        }
      }

      // 2. Gedrehte OBB-Collider (Dorf-Hütten & Brückengeländer — keine unsichtbaren AABB-Ecken!)
      for (let i = 0; i < oriented.length; i++) {
        const obb = oriented[i];
        if (y >= obb.maxY - 0.18 || y + 1.85 <= obb.minY) continue;
        const dx = rx - obb.cx;
        const dz = rz - obb.cz;
        const cosR = Math.cos(obb.rotY);
        const sinR = Math.sin(obb.rotY);
        const lx = dx * cosR - dz * sinR;
        const lz = dx * sinR + dz * cosR;
        const clx = THREE.MathUtils.clamp(lx, -obb.halfW, obb.halfW);
        const clz = THREE.MathUtils.clamp(lz, -obb.halfD, obb.halfD);
        const dlx = lx - clx;
        const dlz = lz - clz;
        const distSq = dlx * dlx + dlz * dlz;
        if (distSq < radSq) {
          let plx = 0;
          let plz = 0;
          if (distSq > 0.000001) {
            const dist = Math.sqrt(distSq);
            const push = radius - dist;
            plx = (dlx / dist) * push;
            plz = (dlz / dist) * push;
          } else {
            const dMinX = lx + obb.halfW;
            const dMaxX = obb.halfW - lx;
            const dMinZ = lz + obb.halfD;
            const dMaxZ = obb.halfD - lz;
            const minD = Math.min(dMinX, dMaxX, dMinZ, dMaxZ);
            if (minD === dMinX) plx = -dMinX - radius;
            else if (minD === dMaxX) plx = dMaxX + radius;
            else if (minD === dMinZ) plz = -dMinZ - radius;
            else plz = dMaxZ + radius;
          }
          rx += plx * cosR + plz * sinR;
          rz += -plx * sinR + plz * cosR;
        }
      }

      // 3. Proportionale Baumstamm-Zylinder (Tannen & Eichen; Büsche bleiben begehbar!)
      for (let i = 0; i < trunks.length; i++) {
        const tc = trunks[i];
        if (y >= tc.maxY - 0.18 || y + 1.85 <= tc.minY) continue;
        const minR = tc.radius + radius;
        const dx = rx - tc.x;
        if (dx >= minR || dx <= -minR) continue;
        const dz = rz - tc.z;
        if (dz >= minR || dz <= -minR) continue;
        const distSq = dx * dx + dz * dz;
        if (distSq < minR * minR) {
          const dist = Math.sqrt(distSq);
          if (dist > 0.0001) {
            const push = minR - dist;
            rx += (dx / dist) * push;
            rz += (dz / dist) * push;
          } else {
            rz += minR;
          }
        }
      }

      // 4. Schloss-Ringwand Tier 2 (r = 75..79m) mit offener Süd-Treppen-Aussparung
      if (y >= 9.0 && y < 19.2 && !(Math.abs(rx) <= 12.6 && rz > 65.0)) {
        const r = Math.hypot(rx, rz);
        const wallOuter = 79.4;
        if (r > 70.0 && r < wallOuter) {
          const inv = wallOuter / r;
          rx *= inv;
          rz *= inv;
        }
      }
    }
    return { x: rx, z: rz };
  }

  private isPointInsideSolidCollider(x: number, y: number, z: number, margin: number): boolean {
    for (const c of this.world.colliders) {
      if (c.disabled) continue;
      if (y >= c.maxY - 0.15 || y + 1.4 <= c.minY) continue;
      if (x > c.minX - margin && x < c.maxX + margin && z > c.minZ - margin && z < c.maxZ + margin) {
        return true;
      }
    }
    for (const obb of this.world.orientedColliders) {
      if (y >= obb.maxY - 0.15 || y + 1.4 <= obb.minY) continue;
      const dx = x - obb.cx;
      const dz = z - obb.cz;
      const cosR = Math.cos(obb.rotY);
      const sinR = Math.sin(obb.rotY);
      const lx = dx * cosR - dz * sinR;
      const lz = dx * sinR + dz * cosR;
      if (Math.abs(lx) < obb.halfW + margin && Math.abs(lz) < obb.halfD + margin) {
        return true;
      }
    }
    for (const tc of this.world.trunkColliders) {
      if (y >= tc.maxY - 0.15 || y + 1.4 <= tc.minY) continue;
      const r = tc.radius + margin;
      const dx = x - tc.x;
      const dz = z - tc.z;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Welt-, Kanal-, Wegpunkt- & Distanz-gedrosselte VRM-NPC-Updates!
  // -------------------------------------------------------------------------

  private updateWorldAndNPCs(worldDt: number): void {
    this.world.animatedObjects.updateEnvironment(this.worldElapsed, worldDt, this.playerPos, this.camFrustum);

    // Banner wehen ausschließlich nach außen weg von Mauern/Türmen (nur nahe Stadt/Burg berechnen)
    if (this.playerPos.z <= 480) {
      for (const banner of this.world.animatedObjects.banners) {
        const gust =
          0.5 +
          0.4 * Math.sin(this.worldElapsed * 2.1 + banner.phase) +
          0.18 * Math.sin(this.worldElapsed * 4.3 + banner.phase * 1.7);
        const outwardAngle = 0.055 + Math.max(0, gust) * 0.095;
        banner.mesh.rotation.x = -banner.normalZ * outwardAngle;
        banner.mesh.rotation.z = Math.cos(this.worldElapsed * 1.65 + banner.phase) * 0.022;
      }
    }

    const qd = this.world.animatedObjects.questDiamond;
    if (qd) {
      qd.rotation.y += worldDt * 2.2;
      qd.position.y = 2.52 + Math.sin(this.worldElapsed * 3.0) * 0.15;
      const aldricHasAction =
        this.storyStep === 'ch1_talk_aldric' ||
        this.storyStep === 'ch2_report_aldric' ||
        this.storyStep === 'ch3_victory_return' ||
        (this.upgrades.guildAvailable && !this.upgrades.guildShadowBlessing);
      qd.visible = aldricHasAction;
    }

    // Hafensteg-Kristallspuren animieren (besonders sichtbar in Kapitel 2)
    this.world.harborClue.group.visible = stepIndex(this.storyStep) <= stepIndex('ch2_investigate_harbor');
    if (this.world.harborClue.group.visible) {
      this.world.harborClue.group.rotation.y += worldDt * 0.85;
    }
    this.nearHarborClue =
      this.storyStep === 'ch2_investigate_harbor' &&
      this.playerPos.distanceTo(this.world.harborClue.position) < 4.2;

    // Schnellreise-Wegschrein in Reichweite prüfen (< 5.2m)
    let closestShrine: FastTravelPoint | null = null;
    let closestShrineDistSq = 5.2 * 5.2;
    for (const ws of this.world.wayshrines) {
      const dSq = this.playerPos.distanceToSquared(ws.position);
      if (dSq < closestShrineDistSq) {
        closestShrineDistSq = dSq;
        closestShrine = ws;
      }
    }
    this.nearbyWayshrine = closestShrine;

    // Königlicher Rekrutierungs-Aushang am Dorfplatz (< 3.4m)
    this.nearRecruitmentPoster =
      Math.hypot(
        this.playerPos.x - this.world.recruitmentPoster.position.x,
        this.playerPos.z - this.world.recruitmentPoster.position.z
      ) < 3.4;

    // Sammelbare 3D-Items auf der Map: Auto-Collect (< 1.85m) & [F]-Prompt (< 3.4m)
    let closestPickup: WorldPickupItem | null = null;
    let closestPickupDistSq = 3.4 * 3.4;
    for (const p of this.world.pickups) {
      if (p.collected) continue;
      const dx = this.playerPos.x - p.position.x;
      const dz = this.playerPos.z - p.position.z;
      const horizDistSq = dx * dx + dz * dz;
      const dy = Math.abs(this.playerPos.y - p.position.y);
      if (horizDistSq < 1.85 * 1.85 && dy < 2.2) {
        this.collectWorldPickup(p);
        continue;
      }
      if (horizDistSq < closestPickupDistSq && dy < 2.8) {
        closestPickupDistSq = horizDistSq;
        closestPickup = p;
      }
    }
    this.nearbyPickup = closestPickup;

    // 3D-Story-Wegpunkt-Strahl aktualisieren
    const objectivePos = this.getCurrentObjectiveWorldPos();
    if (objectivePos && this.storyStep !== 'campaign_completed') {
      const distToObj = Math.hypot(this.playerPos.x - objectivePos.x, this.playerPos.z - objectivePos.z);
      this.waypointGroup.visible = distToObj > 5.0;
      this.waypointGroup.position.copy(objectivePos);
      this.waypointRing.rotation.z += worldDt * 1.4;
      const pulse = 1 + Math.sin(this.worldElapsed * 4.0) * 0.12;
      this.waypointRing.scale.setScalar(pulse);
      const isVioletTarget = this.storyStep === 'ch2_investigate_harbor' || this.storyStep === 'ch3_defeat_boss';
      this.waypointBeamMat.color.setHex(isVioletTarget ? 0xc084fc : 0xfbbf24);
    } else {
      this.waypointGroup.visible = false;
    }

    // STRIKT MAX 4-5 AKTIVE NPCs (< 35m & im Frustum), SKELETT-UPDATES DISTANZBASIERT GEDROSSELT!
    let closestNPC: NPCData | null = null;
    let closestDistSq = 3.6 * 3.6;
    const maxNPCVisDistSq = 35 * 35;
    const MAX_VISIBLE_NPCS = this.graphicsQuality === 'low' ? 4 : 5;
    const MAX_ANIMATED_NPCS = this.graphicsQuality === 'low' ? 2 : 3;

    this.npcCandidateCount = 0;
    for (const npc of this.world.npcs) {
      const distSq = this.playerPos.distanceToSquared(npc.position);
      if (distSq < closestDistSq) {
        closestDistSq = distSq;
        closestNPC = npc;
      }

      const isTalking = this.activeDialogue?.npcId === npc.id;
      if (distSq > maxNPCVisDistSq && !isTalking) {
        npc.group.visible = false;
        continue;
      }

      this.tmpNPCSphere.center.set(npc.position.x, npc.position.y + 1.0, npc.position.z);
      this.tmpNPCSphere.radius = 1.5;
      const inFrustum = this.camFrustum.intersectsSphere(this.tmpNPCSphere);
      if (!inFrustum && !isTalking) {
        npc.group.visible = false;
        continue;
      }

      let entry = this.npcCandidatePool[this.npcCandidateCount];
      if (!entry) {
        entry = { npc: null, distSq: 0, isTalking: false };
        this.npcCandidatePool.push(entry);
      }
      entry.npc = npc;
      entry.distSq = distSq;
      entry.isTalking = isTalking;
      this.npcCandidateCount++;
    }

    for (let i = 1; i < this.npcCandidateCount; i++) {
      const keyEntry = this.npcCandidatePool[i];
      let j = i - 1;
      while (j >= 0) {
        const cmp = this.npcCandidatePool[j];
        const keyBefore =
          (keyEntry.isTalking && !cmp.isTalking) ||
          (keyEntry.isTalking === cmp.isTalking && keyEntry.distSq < cmp.distSq);
        if (!keyBefore) break;
        this.npcCandidatePool[j + 1] = cmp;
        j--;
      }
      this.npcCandidatePool[j + 1] = keyEntry;
    }

    for (let i = 0; i < this.npcCandidateCount; i++) {
      const candidate = this.npcCandidatePool[i];
      const npc = candidate.npc;
      if (!npc) continue;
      const { distSq, isTalking } = candidate;
      if (i >= MAX_VISIBLE_NPCS && !isTalking) {
        npc.group.visible = false;
        continue;
      }

      npc.ensureLoaded?.();
      npc.group.visible = true;
      let npcMoveNorm = 0;
      let headLookYaw = 0;

      if (npc.patrolPoints && npc.patrolPoints.length > 0 && !isTalking) {
        const target = npc.patrolPoints[npc.patrolIndex];
        const dx = target.x - npc.position.x;
        const dz = target.z - npc.position.z;
        const dist = Math.hypot(dx, dz);

        if (dist > 0.35) {
          const step = Math.min(dist, npc.walkSpeed * worldDt);
          const dirX = dx / dist;
          const dirZ = dz / dist;
          const prevX = npc.position.x;
          const prevZ = npc.position.z;
          const npcRadius = 0.38;

          let resolved = this.resolvePlayerCollisions(prevX + dirX * step, npc.position.y, prevZ + dirZ * step, npcRadius);
          let movedX = resolved.x - prevX;
          let movedZ = resolved.z - prevZ;
          let actualMoved = Math.hypot(movedX, movedZ);

          // Falls Zaun, Baum, Felsen oder Bank im Weg liegt: seitlich ausweichen
          if (actualMoved < step * 0.25) {
            const sideA = this.resolvePlayerCollisions(
              prevX + (-dirZ) * step * 0.65,
              npc.position.y,
              prevZ + dirX * step * 0.65,
              npcRadius
            );
            const sideB = this.resolvePlayerCollisions(
              prevX + dirZ * step * 0.65,
              npc.position.y,
              prevZ + (-dirX) * step * 0.65,
              npcRadius
            );
            const dA = Math.hypot(sideA.x - prevX, sideA.z - prevZ);
            const dB = Math.hypot(sideB.x - prevX, sideB.z - prevZ);
            const best = dA >= dB ? sideA : sideB;
            const bestDist = Math.max(dA, dB);
            if (bestDist > actualMoved) {
              resolved = best;
              movedX = resolved.x - prevX;
              movedZ = resolved.z - prevZ;
              actualMoved = bestDist;
            }
          }

          if (actualMoved >= step * 0.2) {
            npc.patrolWait = 0;
            npc.position.x = resolved.x;
            npc.position.z = resolved.z;
            npc.position.y = this.world.getGroundHeight(npc.position.x, npc.position.z);
            npc.group.position.copy(npc.position);

            const targetYaw = Math.atan2(movedX, movedZ);
            npc.group.rotation.y = this.lerpAngle(npc.group.rotation.y, targetYaw, Math.min(1, worldDt * 6));
            npcMoveNorm = THREE.MathUtils.clamp(npc.walkSpeed / 3.4, 0.35, 0.85);
          } else {
            npc.patrolWait += worldDt;
            if (npc.patrolWait > 1.2) {
              npc.patrolWait = 0;
              npc.patrolIndex = (npc.patrolIndex + 1) % npc.patrolPoints.length;
            }
          }
        } else {
          npc.patrolWait += worldDt;
          if (npc.patrolWait > 2.4) {
            npc.patrolWait = 0;
            npc.patrolIndex = (npc.patrolIndex + 1) % npc.patrolPoints.length;
          }
        }
      } else {
        const turnTowardPlayer = isTalking || (npc.poseStyle !== 'blacksmith_work' && distSq < 18);
        const desiredYaw = turnTowardPlayer
          ? Math.atan2(this.playerPos.x - npc.position.x, this.playerPos.z - npc.position.z)
          : npc.baseYaw;
        npc.group.rotation.y = this.lerpAngle(npc.group.rotation.y, desiredYaw, Math.min(1, worldDt * 5));
      }

      if (distSq < 64 && (npc.poseStyle !== 'blacksmith_work' || isTalking)) {
        const angleToPlayer = Math.atan2(this.playerPos.x - npc.position.x, this.playerPos.z - npc.position.z);
        let rel = ((angleToPlayer - npc.group.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (rel < -Math.PI) rel += Math.PI * 2;
        if (Math.abs(rel) < 1.25) {
          headLookYaw = THREE.MathUtils.clamp(rel, -0.52, 0.52);
        }
      }

      npc.setShadowCasting?.(false);

      if (npc.animator) {
        const activePose = isTalking && npc.poseStyle === 'blacksmith_work' ? 'idle_relaxed' : npc.poseStyle;
        if (!npc.hasInitialPose || isTalking) {
          npc.hasInitialPose = true;
          npc.animAccum = 0;
          npc.animator.update(worldDt, this.worldElapsed, npcMoveNorm, headLookYaw, activePose, false);
        } else if (i < MAX_ANIMATED_NPCS) {
          const animStep = distSq < 12 * 12 ? 1 / 30 : distSq < 24 * 24 ? 1 / 15 : 1 / 8;
          npc.animAccum += worldDt;
          if (npc.animAccum >= animStep) {
            const stepDt = npc.animAccum;
            npc.animAccum = 0;
            npc.animator.update(stepDt, this.worldElapsed, npcMoveNorm, headLookYaw, activePose, distSq > 16 * 16);
          }
        }
      }
    }

    this.nearbyNPC = closestNPC;
  }

  // -------------------------------------------------------------------------
  // Third-Person Action-Kamera (inkl. freier Luft- & Schwebekamera)
  // -------------------------------------------------------------------------

  private updateCamera(rawDt: number): void {
    const smooth = 1 - Math.exp(-rawDt * 14);
    this.camYaw = THREE.MathUtils.lerp(this.camYaw, this.targetCamYaw, smooth);
    this.camPitch = THREE.MathUtils.lerp(this.camPitch, this.targetCamPitch, smooth);
    this.camDist = THREE.MathUtils.lerp(this.camDist, this.targetCamDist, 1 - Math.exp(-rawDt * 10));

    if (this.ultCinematicTimer > 0) {
      const cinP = 1 - this.ultCinematicTimer / 0.6;
      const cinYaw = this.playerYaw + 0.44 - cinP * 0.28;
      const cinDist = THREE.MathUtils.lerp(4.25, 2.7, cinP);

      this.currentFov = THREE.MathUtils.lerp(this.currentFov, 44, Math.min(1, rawDt * 14));
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();

      this.tmpCamPivot.set(this.playerPos.x, this.playerPos.y + 1.32, this.playerPos.z);
      this.tmpCamDesired.set(
        this.tmpCamPivot.x + Math.sin(cinYaw) * cinDist,
        this.tmpCamPivot.y - 0.18 + cinP * 0.12,
        this.tmpCamPivot.z + Math.cos(cinYaw) * cinDist
      );
      const groundAtCin = this.world.getGroundHeight(this.tmpCamDesired.x, this.tmpCamDesired.z);
      if (this.tmpCamDesired.y < groundAtCin + 0.45) {
        this.tmpCamDesired.y = groundAtCin + 0.45;
      }
      this.camera.position.lerp(this.tmpCamDesired, Math.min(1, rawDt * 16));
      this.camera.lookAt(this.tmpCamPivot);
      return;
    }

    const hoverSpeedRatio = this.isHoverMode ? Math.min(1, Math.hypot(this.playerVel.x, this.playerVel.z) / 38.0) : 0;
    const desiredFov = this.isShadowAiming
      ? 53
      : this.isHoverMode
        ? 62 + hoverSpeedRatio * 5.5
        : this.activeSkill === 'R'
          ? 66.0
          : this.isSprintingNow
            ? 66.5
            : 58;
    if (Math.abs(this.currentFov - desiredFov) > 0.05) {
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, desiredFov, Math.min(1, rawDt * 7.5));
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    this.tmpCamPivot.set(this.playerPos.x, this.playerPos.y + 1.56, this.playerPos.z);

    const horizDist = Math.cos(this.camPitch) * this.camDist;
    const vertDist = Math.sin(this.camPitch) * this.camDist;

    this.tmpCamDesired.set(
      this.tmpCamPivot.x + Math.sin(this.camYaw) * horizDist,
      this.tmpCamPivot.y + vertDist,
      this.tmpCamPivot.z + Math.cos(this.camYaw) * horizDist
    );

    const toCam = this.tmpVecA.subVectors(this.tmpCamDesired, this.tmpCamPivot);
    const fullDist = toCam.length();
    if (fullDist > 0.01) {
      toCam.divideScalar(fullDist);
      const ox = this.tmpCamPivot.x;
      const oy = this.tmpCamPivot.y;
      const oz = this.tmpCamPivot.z;
      const dx = toCam.x;
      const dy = toCam.y;
      const dz = toCam.z;
      const invDx = Math.abs(dx) > 1e-6 ? 1 / dx : 1e6;
      const invDy = Math.abs(dy) > 1e-6 ? 1 / dy : 1e6;
      const invDz = Math.abs(dz) > 1e-6 ? 1 / dz : 1e6;

      let minHitDist = fullDist;
      for (let i = 0; i < this.world.colliders.length; i++) {
        const c = this.world.colliders[i];
        if (c.disabled || c.maxY - c.minY < 1.2) continue;
        if (ox < c.minX - 18 || ox > c.maxX + 18 || oz < c.minZ - 18 || oz > c.maxZ + 18) continue;

        const tx1 = (c.minX - ox) * invDx;
        const tx2 = (c.maxX - ox) * invDx;
        let tmin = Math.min(tx1, tx2);
        let tmax = Math.max(tx1, tx2);

        const ty1 = (c.minY - oy) * invDy;
        const ty2 = (c.maxY - oy) * invDy;
        tmin = Math.max(tmin, Math.min(ty1, ty2));
        tmax = Math.min(tmax, Math.max(ty1, ty2));

        const tz1 = (c.minZ - oz) * invDz;
        const tz2 = (c.maxZ - oz) * invDz;
        tmin = Math.max(tmin, Math.min(tz1, tz2));
        tmax = Math.min(tmax, Math.max(tz1, tz2));

        if (tmax >= tmin && tmin >= 0.08 && tmin < minHitDist) {
          minHitDist = tmin;
        }
      }

      if (minHitDist < fullDist) {
        const safeDist = Math.max(1.35, minHitDist - 0.38);
        this.tmpCamDesired.copy(this.tmpCamPivot).addScaledVector(toCam, safeDist);
      }
    }

    if (
      Number.isNaN(this.lastCamGroundX) ||
      Math.hypot(this.tmpCamDesired.x - this.lastCamGroundX, this.tmpCamDesired.z - this.lastCamGroundZ) > 0.05
    ) {
      this.lastCamGroundX = this.tmpCamDesired.x;
      this.lastCamGroundZ = this.tmpCamDesired.z;
      this.lastCamGroundY = this.world.getGroundHeight(this.tmpCamDesired.x, this.tmpCamDesired.z);
    }
    if (this.tmpCamDesired.y < this.lastCamGroundY + 0.45) {
      this.tmpCamDesired.y = this.lastCamGroundY + 0.45;
    }

    if (this.cameraShake > 0.001) {
      this.tmpCamDesired.x += (Math.random() - 0.5) * this.cameraShake;
      this.tmpCamDesired.y += (Math.random() - 0.5) * this.cameraShake;
      this.cameraShake = Math.max(0, this.cameraShake - rawDt * 1.15);
    }

    this.camera.position.copy(this.tmpCamDesired);
    this.camera.lookAt(this.tmpCamPivot);
  }

  private projectToScreen(worldPos: THREE.Vector3): { x: number; y: number; visible: boolean } {
    this.tmpProj.copy(worldPos).project(this.camera);
    const visible = this.tmpProj.z > -1 && this.tmpProj.z < 1;
    const x = (this.tmpProj.x * 0.5 + 0.5) * this.container.clientWidth;
    const y = (-this.tmpProj.y * 0.5 + 0.5) * this.container.clientHeight;
    return { x, y, visible };
  }

  private spawnDamageNumber(
    worldPos: THREE.Vector3,
    amount: number,
    isCrit: boolean,
    isAmbush: boolean,
    isPlayerHit = false,
    label?: string,
    isSkill = false
  ): void {
    this.damageItems.push({
      id: this.nextDamageId++,
      amount,
      worldPos: worldPos.clone(),
      age: 0,
      lifetime: 0.98,
      isCrit,
      isAmbush,
      isSkill,
      isPlayerHit,
      label,
    });
  }

  private emitHUD(): void {
    // Interaktions-Prompt ([F] Sprechen, Untersuchen oder Wegschrein nutzen)
    let nearbyInteract: NearbyInteractInfo | null = null;
    if (
      !this.activeDialogue &&
      !this.questLogOpen &&
      !this.fastTravelOpen &&
      !this.isShadowAiming &&
      !this.inventoryOpen &&
      !this.posterModalOpen
    ) {
      if (this.nearRecruitmentPoster) {
        this.tmpVecA.copy(this.world.recruitmentPoster.position);
        this.tmpVecA.y += 0.85;
        const p = this.projectToScreen(this.tmpVecA);
        if (p.visible) {
          nearbyInteract = {
            id: 'recruitment_poster',
            name: 'Königlicher Rekrutierungs-Aushang',
            actionVerb: this.storyStep === 'prologue_read_poster' ? 'Aushang lesen' : 'Erneut lesen',
            isStoryTarget: this.storyStep === 'prologue_read_poster',
            screenX: p.x,
            screenY: p.y,
          };
        }
      } else if (this.nearbyPickup && !this.nearbyPickup.collected) {
        this.tmpVecA.copy(this.nearbyPickup.position);
        this.tmpVecA.y += 0.85;
        const p = this.projectToScreen(this.tmpVecA);
        if (p.visible) {
          nearbyInteract = {
            id: this.nearbyPickup.id,
            name: this.nearbyPickup.name,
            actionVerb: 'Aufheben',
            isStoryTarget: false,
            screenX: p.x,
            screenY: p.y,
          };
        }
      } else if (this.nearHarborClue) {
        this.tmpVecA.copy(this.world.harborClue.position);
        this.tmpVecA.y += 1.35;
        const p = this.projectToScreen(this.tmpVecA);
        if (p.visible) {
          nearbyInteract = {
            id: this.world.harborClue.id,
            name: this.world.harborClue.label,
            actionVerb: 'Untersuchen',
            isStoryTarget: true,
            screenX: p.x,
            screenY: p.y,
          };
        }
      } else if (this.nearbyNPC) {
        this.tmpVecA.copy(this.nearbyNPC.position);
        this.tmpVecA.y += 2.08;
        const p = this.projectToScreen(this.tmpVecA);
        if (p.visible) {
          const storyNPC = this.getStoryTargetNPCId();
          const isUpgradeNPC =
            (this.nearbyNPC.id === 'blacksmith_torben' && this.upgrades.smithAvailable && !this.upgrades.smithForgedBlade) ||
            (this.nearbyNPC.id === 'quest_guide' && this.upgrades.guildAvailable && !this.upgrades.guildShadowBlessing);
          nearbyInteract = {
            id: this.nearbyNPC.id,
            name: this.nearbyNPC.name,
            actionVerb: isUpgradeNPC ? 'Upgrade / Sprechen' : 'Sprechen',
            isStoryTarget: this.nearbyNPC.id === storyNPC || isUpgradeNPC,
            screenX: p.x,
            screenY: p.y,
          };
        }
      } else if (this.nearbyWayshrine) {
        this.tmpVecA.copy(this.nearbyWayshrine.position);
        this.tmpVecA.y += 3.2;
        const p = this.projectToScreen(this.tmpVecA);
        if (p.visible) {
          nearbyInteract = {
            id: this.nearbyWayshrine.id,
            name: `Wegschrein · ${this.nearbyWayshrine.name}`,
            actionVerb: 'Schnellreise öffnen',
            isStoryTarget: true,
            screenX: p.x,
            screenY: p.y,
          };
        }
      }
    }

    const enemyMarkers: EnemyHUDMarker[] = [];
    for (const enemy of this.combat.enemies) {
      if (enemy.state === 'dead') continue;
      const dist = enemy.position.distanceTo(this.playerPos);
      if (dist > 28) continue;
      if (!enemy.isBoss && enemy.hp === enemy.maxHp && enemy.state === 'patrol' && dist > 16) continue;

      this.tmpVecA.copy(enemy.position);
      this.tmpVecA.y += enemy.isBoss ? 2.55 : 2.15;
      const p = this.projectToScreen(this.tmpVecA);
      if (!p.visible) continue;

      enemyMarkers.push({
        id: enemy.id,
        name: enemy.name,
        hp: Math.ceil(enemy.hp),
        maxHp: enemy.maxHp,
        screenX: p.x,
        screenY: p.y,
        isTelegraphing: enemy.state === 'windup',
        isBoss: enemy.isBoss,
        distance: dist,
      });
    }

    const damageNumbers: FloatingDamageNumber[] = [];
    for (const item of this.damageItems) {
      const p = this.projectToScreen(item.worldPos);
      if (!p.visible) continue;
      damageNumbers.push({
        id: item.id,
        amount: item.amount,
        screenX: p.x,
        screenY: p.y,
        isCrit: item.isCrit,
        isAmbush: item.isAmbush,
        isSkill: item.isSkill,
        isPlayerHit: item.isPlayerHit,
        label: item.label,
      });
    }

    const skills: SkillSlotHUD[] = [
      {
        key: 'Q',
        name: 'Schattenwelle',
        cooldown: this.skillQCooldown,
        maxCooldown: this.skillQMaxCooldown,
        energyCost: this.skillQCost,
        ready: this.skillQCooldown <= 0.01 && this.shadowEnergy >= this.skillQCost,
        active: this.activeSkill === 'Q',
      },
      {
        key: 'E',
        name: 'Schattenvorstoß',
        cooldown: this.skillECooldown,
        maxCooldown: this.skillEMaxCooldown,
        energyCost: this.skillECost,
        ready: this.skillECooldown <= 0.01 && this.shadowEnergy >= this.skillECost,
        active: this.activeSkill === 'E',
      },
      {
        key: 'R',
        name: 'Domäne der Schatten',
        cooldown: this.skillRCooldown,
        maxCooldown: this.skillRMaxCooldown,
        energyCost: this.skillRCost,
        ready: this.skillRCooldown <= 0.01 && this.shadowEnergy >= this.skillRCost,
        active: this.activeSkill === 'R',
      },
      {
        key: 'SHIFT',
        name: 'Schatten-Teleport',
        cooldown: this.shadowCooldown,
        maxCooldown: this.shadowMaxCooldown,
        energyCost: this.shadowCost,
        ready: this.shadowCooldown <= 0.01 && this.shadowEnergy >= this.shadowCost,
        active: this.isShadowAiming,
      },
    ];

    const playerTitle =
      this.storyStep === 'campaign_completed'
        ? 'Schattenritter von Sonnenfeste'
        : this.upgrades.smithForgedBlade
          ? 'Schattenstahl-Knappe'
          : 'Junger Knappe';

    const fastTravelPoints = this.world.wayshrines.map((ws) => ({
      id: ws.id,
      name: ws.name,
      subtitle: ws.subtitle,
      distance: Math.round(Math.hypot(this.playerPos.x - ws.position.x, this.playerPos.z - ws.position.z)),
    }));

    this.onHUDUpdate({
      gamePhase: this.gamePhase,
      saveSummary: this.saveSummary,
      cutscene: this.cutsceneHUD ? { ...this.cutsceneHUD } : null,
      tutorialBanner: this.tutorialBanner ? { ...this.tutorialBanner } : null,
      playerName: 'Kael',
      playerTitle,
      level: this.level,
      xp: this.xp,
      xpToNext: this.xpToNext,
      hp: Math.ceil(this.hp),
      maxHp: this.maxHp,
      attackPower: this.attackPower,
      shadowEnergy: Math.round(this.shadowEnergy),
      maxShadowEnergy: this.maxShadowEnergy,
      comboStep: this.comboStep,
      skills,
      shadowTeleportMaxRange: this.shadowMaxRange,
      isShadowAiming: this.isShadowAiming,
      shadowTargetValid: this.shadowTargetValid,
      shadowTargetDistance: this.shadowTargetDist,
      ambushBuffRemaining: this.ambushBuffRemaining,
      isInvulnerable: this.invulnerableTimer > 0,
      worldTimeScale: this.worldTimeScale,
      moveMode: this.moveMode,
      isSprinting: this.isSprintingNow,
      isUltCinematic: this.ultCinematicTimer > 0,
      ultFlashAlpha: this.ultFlashAlpha,
      isHoverMode: this.isHoverMode,
      altitude: Math.max(0, Math.round(this.playerPos.y - this.lastPlayerGroundY)),
      quest: this.buildQuestState(),
      questLogOpen: this.questLogOpen,
      fastTravelOpen: this.fastTravelOpen,
      fastTravelPoints,
      inventoryOpen: this.inventoryOpen,
      inventory: this.inventory.map((i) => ({ ...i })),
      gold: this.gold,
      audioMuted: this.audioMuted,
      audioVolume: this.audioVolume,
      posterModalOpen: this.posterModalOpen,
      prologueStats: { ...this.prologueStats },
      currentRegion: this.world.getRegionName(this.playerPos.x, this.playerPos.z),
      upgrades: { ...this.upgrades },
      nearbyInteract,
      activeDialogue: this.activeDialogue ? { ...this.activeDialogue } : null,
      activeBoss: this.combat.getActiveBossHUD(this.playerPos),
      damageNumbers,
      enemyMarkers,
      isPointerLocked: this.isPointerLocked,
      modelSource: this.player.modelSource,
      modelName: this.player.modelName,
      graphicsQuality: this.graphicsQuality,
      fps: this.currentFps,
      drawCalls: this.lastDrawCalls,
      defeatedCount: this.defeatedCount,
      toastMessage: this.toastMessage,
    });
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  private toggleColliderDebug(): void {
    this.colliderDebugEnabled = !this.colliderDebugEnabled;
    if (this.colliderDebugEnabled && !this.colliderDebugGroup) {
      const group = new THREE.Group();
      group.name = 'ColliderDebugGroup';

      const pushSeg = (arr: number[], ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
        arr.push(ax, ay, az, bx, by, bz);
      };
      const pushBoxEdges = (arr: number[], c: [number, number, number][]) => {
        // Bottom 4, Top 4, Vertical 4 (corner order: 0..3 bottom, 4..7 top)
        for (let k = 0; k < 4; k++) {
          const nk = (k + 1) & 3;
          pushSeg(arr, c[k][0], c[k][1], c[k][2], c[nk][0], c[nk][1], c[nk][2]);
          pushSeg(arr, c[k + 4][0], c[k + 4][1], c[k + 4][2], c[nk + 4][0], c[nk + 4][1], c[nk + 4][2]);
          pushSeg(arr, c[k][0], c[k][1], c[k][2], c[k + 4][0], c[k + 4][1], c[k + 4][2]);
        }
      };

      // 1. AABB-Box-Collider (Cyan)
      const boxVerts: number[] = [];
      for (const b of this.world.colliders) {
        if (b.disabled) continue;
        pushBoxEdges(boxVerts, [
          [b.minX, b.minY, b.minZ],
          [b.maxX, b.minY, b.minZ],
          [b.maxX, b.minY, b.maxZ],
          [b.minX, b.minY, b.maxZ],
          [b.minX, b.maxY, b.minZ],
          [b.maxX, b.maxY, b.minZ],
          [b.maxX, b.maxY, b.maxZ],
          [b.minX, b.maxY, b.maxZ],
        ]);
      }
      if (boxVerts.length > 0) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(boxVerts, 3));
        const m = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.68, depthTest: true });
        group.add(new THREE.LineSegments(g, m));
      }

      // 2. OBB-Collider: Dorf-Hütten, Brückengeländer, bemooste Felsen (Orange)
      const obbVerts: number[] = [];
      for (const obb of this.world.orientedColliders) {
        const cosR = Math.cos(obb.rotY);
        const sinR = Math.sin(obb.rotY);
        const toW = (lx: number, y: number, lz: number): [number, number, number] => [
          obb.cx + lx * cosR + lz * sinR,
          y,
          obb.cz - lx * sinR + lz * cosR,
        ];
        const hw = obb.halfW;
        const hd = obb.halfD;
        pushBoxEdges(obbVerts, [
          toW(-hw, obb.minY, -hd),
          toW(hw, obb.minY, -hd),
          toW(hw, obb.minY, hd),
          toW(-hw, obb.minY, hd),
          toW(-hw, obb.maxY, -hd),
          toW(hw, obb.maxY, -hd),
          toW(hw, obb.maxY, hd),
          toW(-hw, obb.maxY, hd),
        ]);
      }
      if (obbVerts.length > 0) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(obbVerts, 3));
        const m = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.80, depthTest: true });
        group.add(new THREE.LineSegments(g, m));
      }

      // 3. Zylinder-Collider: Baumstämme & Hütten-Fass (Grün)
      const cylVerts: number[] = [];
      const segs = 8;
      for (const tc of this.world.trunkColliders) {
        const r = tc.radius;
        for (let s = 0; s < segs; s++) {
          const a0 = (s / segs) * Math.PI * 2;
          const a1 = ((s + 1) / segs) * Math.PI * 2;
          const x0 = tc.x + Math.cos(a0) * r;
          const z0 = tc.z + Math.sin(a0) * r;
          const x1 = tc.x + Math.cos(a1) * r;
          const z1 = tc.z + Math.sin(a1) * r;
          pushSeg(cylVerts, x0, tc.minY, z0, x1, tc.minY, z1);
          pushSeg(cylVerts, x0, tc.maxY, z0, x1, tc.maxY, z1);
          if (s % 2 === 0) pushSeg(cylVerts, x0, tc.minY, z0, x0, tc.maxY, z0);
        }
      }
      if (cylVerts.length > 0) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(cylVerts, 3));
        const m = new THREE.LineBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.65, depthTest: true });
        group.add(new THREE.LineSegments(g, m));
      }

      this.scene.add(group);
      this.colliderDebugGroup = group;
    }

    if (this.colliderDebugGroup) {
      this.colliderDebugGroup.visible = this.colliderDebugEnabled;
    }
    this.showToast(
      this.colliderDebugEnabled
        ? 'Collider-Debug [F9]: AN (Cyan=Box, Orange=OBB, Grün=Zylinder)'
        : 'Collider-Debug [F9]: AUS'
    );
  }

  public dispose(): void {
    this.disposed = true;
    beginNewVRMGeneration();
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.unbindEvents();
    this.audio.dispose();
    this.cutscene.dispose();
    if (this.colliderDebugGroup) {
      this.colliderDebugGroup.traverse((child) => {
        const line = child as THREE.LineSegments;
        if (line.isLineSegments) {
          line.geometry.dispose();
          if (Array.isArray(line.material)) {
            for (const mat of line.material) mat.dispose();
          } else {
            line.material.dispose();
          }
        }
      });
      this.scene.remove(this.colliderDebugGroup);
      this.colliderDebugGroup = null;
    }
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.renderer.dispose();
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
