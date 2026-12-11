import * as THREE from 'three';
import type { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  createConfiguredRenderer,
  createPostProcessing,
  handleViewportResize,
  setupLightingAndSky,
  type SkyAndLightingRig,
} from './animeShaders';
import { beginNewVRMGeneration, PlayerCharacterController } from './characterSystem';
import { CombatAndVFXSystem } from './combatSystem';
import { buildWorld } from './worldBuilder';
import type {
  ActiveDialogue,
  CharacterActionState,
  EnemyHUDMarker,
  FloatingDamageNumber,
  HUDState,
  NearbyNPCInfo,
  NPCData,
  QuestState,
  WorldData,
} from './types';

interface ActiveDamageItem {
  id: number;
  amount: number;
  worldPos: THREE.Vector3;
  age: number;
  lifetime: number;
  isCrit: boolean;
  isAmbush: boolean;
  isPlayerHit?: boolean;
  label?: string;
}

/**
 * Zentrale 3D-Game-Engine für "Schattenritter":
 * Steuert Render-Loop, Third-Person-Kamera, Movement, wuchtige 3-Hit-Schwertkombo
 * inkl. 40ms Hit-Stop, Schatten-Teleportation (0.1x Zeitlupe, max. 16m),
 * taktische Gegner-KI, Wind-Vegetation, NPCs und HUD-Synchronisation.
 */
export class SchattenritterEngine {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly onHUDUpdate: (state: HUDState) => void;

  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly skyRig: SkyAndLightingRig;

  private readonly world: WorldData;
  private readonly player: PlayerCharacterController;
  private readonly combat: CombatAndVFXSystem;

  // Spieler-Physik & Zustand
  private readonly playerPos = new THREE.Vector3(0, 0.12, 4.5);
  private readonly playerVel = new THREE.Vector3();
  private playerYaw = Math.PI;
  private readonly playerQuat = new THREE.Quaternion();
  private readonly targetQuat = new THREE.Quaternion();
  private isGrounded = true;

  private hp = 150;
  private maxHp = 150;
  private shadowEnergy = 100;
  private maxShadowEnergy = 100;
  private level = 1;
  private xp = 0;
  private xpToNext = 120;
  private defeatedCount = 0;

  // Third-Person Action-Kamera (yaw = 0 -> Kamera hinter dem Spieler, blickt nach Norden -Z)
  private targetCamYaw = 0;
  private camYaw = 0;
  private targetCamPitch = 0.24;
  private camPitch = 0.24;
  private targetCamDist = 5.6;
  private camDist = 5.6;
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
  private attackHitTriggered = false;
  private comboQueued = false;
  private comboResetTimer = 0;
  private hitStopTimer = 0;

  // Spezialfähigkeit: Dezente Schatten-Teleportation (Shift, max. 16m)
  private isShadowAiming = false;
  private worldTimeScale = 1.0;
  private shadowCooldown = 0;
  private readonly shadowMaxCooldown = 4.0;
  private readonly shadowMaxRange = 16.0;
  private readonly shadowTargetPos = new THREE.Vector3();
  private shadowTargetValid = false;
  private shadowTargetDist = 0;
  private ambushBuffRemaining = 0;

  // Quest & Dialog
  private quest: QuestState = {
    id: 'clear_shadow_raiders',
    title: 'Erste Bewährungsprobe',
    objective: 'Sprich mit Gildenführer Aldric auf dem zentralen Platz',
    current: 0,
    target: 5,
    status: 'available',
    giverName: 'Gildenführer Aldric',
  };
  private nearbyNPC: NPCData | null = null;
  private activeDialogue: ActiveDialogue | null = null;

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
  private readonly tmpCamPivot = new THREE.Vector3();
  private readonly tmpCamDesired = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);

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

    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.12, 430);
    this.renderer = createConfiguredRenderer(this.canvas, width, height);
    const pp = createPostProcessing(this.renderer, this.scene, this.camera, width, height);
    this.composer = pp.composer;
    this.bloomPass = pp.bloomPass;

    this.skyRig = setupLightingAndSky(this.scene);

    beginNewVRMGeneration();
    this.world = buildWorld();
    this.scene.add(this.world.worldGroup);

    this.player = new PlayerCharacterController(this.scene);
    this.player.root.position.copy(this.playerPos);
    this.playerQuat.setFromAxisAngle(this.upAxis, this.playerYaw);
    this.player.root.quaternion.copy(this.playerQuat);
    this.scene.add(this.player.root);

    this.combat = new CombatAndVFXSystem(this.scene, this.world.enemySpawns);

    this.bindEvents();
    this.start();

    void this.player.initialize().then((source) => {
      if (!this.disposed) {
        if (source === 'glb') {
          this.showToast('Eigenes 3D-Modell (/player.glb) erfolgreich geladen!');
        }
        this.emitHUD();
      }
    });
  }

  // -------------------------------------------------------------------------
  // Event-Handling
  // -------------------------------------------------------------------------

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('contextmenu', this.handleContextMenu);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('contextmenu', this.handleContextMenu);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  public requestPointerLock(): void {
    if (this.activeDialogue) return;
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

  private handleResize = (): void => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    handleViewportResize(this.renderer, this.composer, this.bloomPass, this.camera, w, h);
  };

  private handlePointerLockChange = (): void => {
    this.isPointerLocked = document.pointerLockElement === this.canvas;
    if (!this.isPointerLocked && this.isShadowAiming) {
      this.cancelShadowAim();
    }
    this.emitHUD();
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;

    if (this.activeDialogue) {
      if (code === 'Escape') {
        this.closeDialogue();
      } else if (code === 'KeyE' || code === 'Space' || code === 'Enter') {
        e.preventDefault();
        this.advanceDialogue();
      }
      return;
    }

    if (code === 'Space') {
      e.preventDefault();
      if (!e.repeat && this.isGrounded && !this.isShadowAiming) {
        this.playerVel.y = 8.9;
        this.isGrounded = false;
      }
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

    if (code === 'KeyE' && !e.repeat && !this.isShadowAiming && this.nearbyNPC) {
      this.openDialogue(this.nearbyNPC);
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (this.activeDialogue) return;

    if (this.isPointerLocked) {
      if (Math.abs(e.movementX) > 260 || Math.abs(e.movementY) > 260) return;
      const sensitivity = 0.0023;
      const dx = THREE.MathUtils.clamp(e.movementX, -120, 120);
      const dy = THREE.MathUtils.clamp(e.movementY, -120, 120);
      this.targetCamYaw -= dx * sensitivity;
      this.targetCamPitch = THREE.MathUtils.clamp(this.targetCamPitch + dy * sensitivity, -0.26, 1.12);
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
    if (this.activeDialogue) return;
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
    if (this.activeDialogue) return;
    e.preventDefault();
    this.targetCamDist = THREE.MathUtils.clamp(this.targetCamDist + e.deltaY * 0.0055, 2.4, 11.0);
  };

  // -------------------------------------------------------------------------
  // 3-Stufen-Schwert-Kombo
  // -------------------------------------------------------------------------

  private triggerSwordComboInput(): void {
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
    this.attackDuration = step === 1 ? 0.36 : step === 2 ? 0.38 : 0.54;
    this.attackTimer = this.attackDuration;
    this.attackHitTriggered = false;
    this.comboQueued = false;
    this.comboResetTimer = 1.05;

    // Sanfte automatische Ausrichtung auf den nächsten Gegner
    const autoTarget = this.combat.findAutoAimTarget(this.playerPos, 5.2);
    if (autoTarget) {
      const dx = autoTarget.position.x - this.playerPos.x;
      const dz = autoTarget.position.z - this.playerPos.z;
      this.playerYaw = Math.atan2(dx, dz);
    }

    const lunge = step === 3 ? 6.4 : 4.0;
    this.playerVel.x = Math.sin(this.playerYaw) * lunge;
    this.playerVel.z = Math.cos(this.playerYaw) * lunge;
  }

  // -------------------------------------------------------------------------
  // Spezialfähigkeit: Schatten-Teleportation (Shift, 0.1x Zeitlupe, max. 16m)
  // -------------------------------------------------------------------------

  private tryStartShadowAim(): void {
    if (this.shadowCooldown > 0) {
      this.showToast(`Schatten-Teleportation lädt noch (${this.shadowCooldown.toFixed(1)}s)`);
      return;
    }
    if (this.shadowEnergy < 20) {
      this.showToast('Nicht genug Schatten-Energie!');
      return;
    }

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
    const rayNDC = this.isPointerLocked ? new THREE.Vector2(0, 0) : this.mouseNDC;
    this.raycaster.setFromCamera(rayNDC, this.camera);

    const hits = this.raycaster.intersectObjects(this.world.walkableMeshes, false);
    let candidate: THREE.Vector3 | null = null;

    for (const hit of hits) {
      if (hit.distance < 0.8) continue;
      if (hit.face && hit.face.normal.y < 0.45 && hit.object.name !== 'MainGround') continue;
      candidate = hit.point.clone();
      break;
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
      candidate.y = this.world.getGroundHeight(candidate.x, candidate.z);
    }

    candidate.x = THREE.MathUtils.clamp(candidate.x, -104, 104);
    candidate.z = THREE.MathUtils.clamp(candidate.z, -35.2, 104);
    candidate.y = this.world.getGroundHeight(candidate.x, candidate.z);

    const valid = !this.isPointInsideSolidCollider(candidate.x, candidate.y + 0.5, candidate.z, 0.52);
    this.shadowTargetPos.copy(candidate);
    this.shadowTargetValid = valid;
    this.shadowTargetDist = Math.hypot(candidate.x - this.playerPos.x, candidate.z - this.playerPos.z);
  }

  private executeShadowTeleport(): void {
    if (!this.isShadowAiming) return;
    if (!this.shadowTargetValid) {
      this.showToast('Ungültiges Teleportationsziel!');
      return;
    }

    const startPos = this.playerPos.clone();
    const destPos = this.shadowTargetPos.clone();

    // Dezente dunkle Schatten-Schwaden beim lautlosen Verschwinden
    this.combat.spawnShadowBurst(startPos.clone().add(new THREE.Vector3(0, 0.75, 0)), 22, true, true);

    const dx = destPos.x - startPos.x;
    const dz = destPos.z - startPos.z;
    if (dx * dx + dz * dz > 0.05) {
      this.playerYaw = Math.atan2(dx, dz);
    }

    this.playerPos.copy(destPos);
    this.playerPos.y = this.world.getGroundHeight(destPos.x, destPos.z);
    this.playerVel.set(0, 0, 0);
    this.isGrounded = true;
    this.player.resetTrail();

    // Zweite dezente Schatten-Wolke beim Auftauchen
    this.combat.spawnShadowBurst(this.playerPos.clone().add(new THREE.Vector3(0, 0.8, 0)), 26, true, true);
    this.combat.spawnShockwave(this.playerPos.clone().setY(this.playerPos.y + 0.1), 2.3, 0x6b21a8);

    // Ein Angriff direkt nach der Teleportation verursacht kritischen Hinterhalt-Schaden!
    this.ambushBuffRemaining = 1.8;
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
    this.shadowEnergy = Math.max(0, this.shadowEnergy - 24);
    this.currentFov = 65;
    this.cameraShake = 0.11;

    this.combat.updateShadowTeleportVisuals(false, 0, this.rawElapsed, this.playerPos, this.shadowTargetPos, false);
    this.emitHUD();
  }

  // -------------------------------------------------------------------------
  // NPC-Dialog & Quest-System
  // -------------------------------------------------------------------------

  private openDialogue(npc: NPCData): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.keys.clear();

    let lines = npc.dialogue;
    let canAcceptQuest = false;
    let canCompleteQuest = false;

    if (npc.isQuestGiver) {
      if (this.quest.status === 'available') {
        lines = npc.dialogue;
        canAcceptQuest = true;
      } else if (this.quest.status === 'active') {
        lines = npc.questActiveDialogue ?? npc.dialogue;
      } else if (this.quest.status === 'ready_to_turn_in') {
        lines = npc.questCompleteDialogue ?? npc.dialogue;
        canCompleteQuest = true;
      } else {
        lines = npc.postQuestDialogue ?? npc.dialogue;
      }
    }

    this.activeDialogue = {
      npcId: npc.id,
      npcName: npc.name,
      npcRole: npc.role,
      accentColor: npc.accentColor,
      lines,
      lineIndex: 0,
      canAcceptQuest,
      canCompleteQuest,
    };

    this.emitHUD();
  }

  public advanceDialogue(): void {
    if (!this.activeDialogue) return;
    if (this.activeDialogue.lineIndex < this.activeDialogue.lines.length - 1) {
      this.activeDialogue = { ...this.activeDialogue, lineIndex: this.activeDialogue.lineIndex + 1 };
      this.emitHUD();
    } else if (this.activeDialogue.canAcceptQuest) {
      this.acceptQuest();
    } else if (this.activeDialogue.canCompleteQuest) {
      this.completeQuest();
    } else {
      this.closeDialogue();
    }
  }

  public acceptQuest(): void {
    this.quest = {
      ...this.quest,
      status: 'active',
      objective: 'Besiege 5 Schatten-Plünderer vor dem Stadttor',
      current: Math.min(this.quest.target, this.defeatedCount),
    };
    if (this.quest.current >= this.quest.target) {
      this.quest.status = 'ready_to_turn_in';
      this.quest.objective = 'Kehre zu Gildenführer Aldric zurück';
    }
    this.showToast('Quest angenommen: Erste Bewährungsprobe');
    this.closeDialogue();
  }

  public completeQuest(): void {
    this.quest = {
      ...this.quest,
      status: 'completed',
      objective: 'Quest abgeschlossen — Beschütze Sonnenfeste!',
    };
    this.grantXP(140);
    this.hp = this.maxHp;
    this.shadowEnergy = this.maxShadowEnergy;
    this.showToast('Quest abgeschlossen! +140 EP & Vollständige Heilung');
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
      this.xpToNext = Math.round(this.xpToNext * 1.35);
      this.showToast(`LEVEL UP! Du bist jetzt Stufe ${this.level}`);
      this.combat.spawnShockwave(this.playerPos.clone().setY(this.playerPos.y + 0.15), 3.6, 0xfacc15);
    }
  }

  private showToast(msg: string): void {
    this.toastMessage = msg;
    this.toastTimer = 3.2;
  }

  // -------------------------------------------------------------------------
  // Haupt-Update-Loop (inkl. 40ms Hit-Stop!)
  // -------------------------------------------------------------------------

  private start(): void {
    this.lastTimestamp = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      const rawDt = Math.min(0.05, Math.max(0.0001, (now - this.lastTimestamp) / 1000));
      this.lastTimestamp = now;

      // Hit-Stop Mini-Freeze (~40ms bei Schwerttreffern für wuchtiges Game-Feel!)
      let actionDt = rawDt;
      if (this.hitStopTimer > 0) {
        this.hitStopTimer = Math.max(0, this.hitStopTimer - rawDt);
        actionDt = rawDt * 0.05; // Ultra-kurzer Freeze für spürbare Schlagwucht
      }

      const worldDt = actionDt * this.worldTimeScale;
      this.rawElapsed += rawDt;
      this.worldElapsed += worldDt;

      this.update(rawDt, actionDt, worldDt);
      this.composer.render();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private update(rawDt: number, actionDt: number, worldDt: number): void {
    if (this.shadowCooldown > 0) {
      this.shadowCooldown = Math.max(0, this.shadowCooldown - rawDt);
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

    if (!this.isShadowAiming) {
      this.shadowEnergy = Math.min(this.maxShadowEnergy, this.shadowEnergy + rawDt * 8.5);
    }
    if (this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + worldDt * 1.8);
    }

    this.updatePlayer(actionDt, worldDt);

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

    this.combat.updateEnemies(
      worldDt,
      this.worldElapsed,
      this.playerPos,
      this.world.colliders,
      this.world.getGroundHeight,
      (dmg, knockDir) => {
        this.hp = Math.max(0, this.hp - dmg);
        this.playerVel.x += knockDir.x * 5.2;
        this.playerVel.z += knockDir.z * 5.2;
        this.cameraShake = 0.2;
        this.hitStopTimer = 0.036;
        this.spawnDamageNumber(this.playerPos.clone().add(new THREE.Vector3(0, 1.5, 0)), dmg, false, false, true);

        if (this.hp <= 0) {
          this.hp = this.maxHp;
          this.shadowEnergy = this.maxShadowEnergy;
          this.playerPos.set(0, 0.12, 6);
          this.playerVel.set(0, 0, 0);
          this.showToast('Du wurdest zum Platz der Sonnenfeste zurückgebracht.');
        }
      }
    );

    this.combat.updateParticles(rawDt, worldDt);
    this.updateWorldAndNPCs(worldDt);

    // Schattenkamera sanft am Spieler mitführen
    const snap = 2.0;
    const sx = Math.round(this.playerPos.x / snap) * snap;
    const sz = Math.round(this.playerPos.z / snap) * snap;
    this.skyRig.sunLight.target.position.set(sx, 0, sz);
    this.skyRig.sunLight.position.set(sx + 58, 76, sz + 36);
    this.skyRig.sunLight.target.updateMatrixWorld();

    this.updateCamera(rawDt);

    for (let i = this.damageItems.length - 1; i >= 0; i--) {
      this.damageItems[i].age += rawDt;
      this.damageItems[i].worldPos.y += rawDt * 1.1;
      if (this.damageItems[i].age >= this.damageItems[i].lifetime) {
        this.damageItems.splice(i, 1);
      }
    }

    this.hudEmitAccumulator += rawDt;
    if (this.hudEmitAccumulator >= 0.033) {
      this.hudEmitAccumulator = 0;
      this.emitHUD();
    }
  }

  private updatePlayer(actionDt: number, worldDt: number): void {
    const dt = this.isShadowAiming ? worldDt : actionDt;

    let isAttacking = false;
    let attackProgress = 0;

    if (this.attackTimer > 0) {
      isAttacking = true;
      this.attackTimer = Math.max(0, this.attackTimer - dt);
      attackProgress = 1 - this.attackTimer / this.attackDuration;

      if (!this.attackHitTriggered && attackProgress >= 0.34) {
        this.attackHitTriggered = true;
        const hadAmbush = this.ambushBuffRemaining > 0;
        const hits = this.combat.executePlayerAttackHit(
          this.playerPos,
          this.playerYaw,
          this.comboStep,
          hadAmbush
        );

        if (hits.length > 0) {
          // 40ms Hit-Stop (Mini-Freeze) + dezentes Camera-Shake!
          this.hitStopTimer = this.comboStep === 3 || hadAmbush ? 0.056 : 0.04;
          this.cameraShake = this.comboStep === 3 || hadAmbush ? 0.19 : 0.085;

          if (hadAmbush) {
            this.ambushBuffRemaining = 0;
          }
          this.shadowEnergy = Math.min(this.maxShadowEnergy, this.shadowEnergy + hits.length * 6);

          for (const h of hits) {
            this.spawnDamageNumber(
              h.worldPosition,
              h.damage,
              h.isCrit,
              h.isAmbush,
              false,
              h.isAmbush ? 'KRITISCHER HINTERHALT!' : undefined
            );

            if (h.killed) {
              this.defeatedCount += 1;
              this.grantXP(36);
              if (this.quest.status === 'active') {
                this.quest.current = Math.min(this.quest.target, this.quest.current + 1);
                if (this.quest.current >= this.quest.target) {
                  this.quest.status = 'ready_to_turn_in';
                  this.quest.objective = 'Kehre zu Gildenführer Aldric zurück';
                  this.showToast('Alle 5 Schatten-Plünderer besiegt! Kehre zu Aldric zurück.');
                }
              }
            }
          }
        }
      }

      if (this.attackTimer <= 0) {
        if (this.comboQueued && this.comboStep < 3) {
          this.startComboHit(this.comboStep + 1);
        } else {
          this.comboQueued = false;
        }
      }
    }

    let moveX = 0;
    let moveZ = 0;
    if (!this.activeDialogue && !this.isShadowAiming) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ -= 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    }

    const hasMoveInput = moveX !== 0 || moveZ !== 0;
    const runSpeed = 8.4;
    let speedNorm = 0;

    if (hasMoveInput && !isAttacking) {
      const camForward = this.tmpVecA.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
      const camRight = this.tmpVecB.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).normalize();

      const desiredDir = new THREE.Vector3()
        .addScaledVector(camForward, moveZ)
        .addScaledVector(camRight, moveX)
        .normalize();

      this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, desiredDir.x * runSpeed, Math.min(1, dt * 14));
      this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, desiredDir.z * runSpeed, Math.min(1, dt * 14));

      this.playerYaw = Math.atan2(desiredDir.x, desiredDir.z);
      speedNorm = Math.min(1, Math.hypot(this.playerVel.x, this.playerVel.z) / runSpeed);
    } else {
      const damping = isAttacking ? 8.0 : 12.0;
      this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, 0, Math.min(1, dt * damping));
      this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, 0, Math.min(1, dt * damping));
      speedNorm = Math.min(1, Math.hypot(this.playerVel.x, this.playerVel.z) / runSpeed);
    }

    this.playerVel.y -= 24.5 * dt;

    let nextX = THREE.MathUtils.clamp(this.playerPos.x + this.playerVel.x * dt, -105, 105);
    let nextZ = THREE.MathUtils.clamp(this.playerPos.z + this.playerVel.z * dt, -35.2, 105);

    const resolved = this.resolvePlayerCollisions(nextX, this.playerPos.y, nextZ, 0.45);
    nextX = resolved.x;
    nextZ = resolved.z;

    const groundY = this.world.getGroundHeight(nextX, nextZ);
    let nextY = this.playerPos.y + this.playerVel.y * dt;

    if (nextY <= groundY + 0.02 && this.playerVel.y <= 0) {
      nextY = groundY;
      this.playerVel.y = 0;
      this.isGrounded = true;
    } else {
      this.isGrounded = false;
    }

    this.playerPos.set(nextX, nextY, nextZ);
    this.player.root.position.copy(this.playerPos);

    this.targetQuat.setFromAxisAngle(this.upAxis, this.playerYaw);
    this.playerQuat.slerp(this.targetQuat, Math.min(1, actionDt * (isAttacking ? 20 : 12)));
    this.player.root.quaternion.copy(this.playerQuat);

    let actionState: CharacterActionState = 'idle';
    if (this.isShadowAiming) {
      actionState = 'shadowAim';
    } else if (isAttacking) {
      actionState = this.comboStep === 1 ? 'attack1' : this.comboStep === 2 ? 'attack2' : 'attack3';
    } else if (!this.isGrounded) {
      actionState = 'jump';
    } else if (speedNorm > 0.08) {
      actionState = 'run';
    }

    this.player.update({
      dt,
      elapsed: this.worldElapsed,
      moveSpeedNormalized: speedNorm,
      isGrounded: this.isGrounded,
      verticalVelocity: this.playerVel.y,
      actionState,
      attackProgress,
      comboStep: Math.max(1, this.comboStep),
      isShadowAiming: this.isShadowAiming,
      hasAmbushBuff: this.ambushBuffRemaining > 0,
    });
  }

  private resolvePlayerCollisions(x: number, y: number, z: number, radius: number) {
    let rx = x;
    let rz = z;
    for (const c of this.world.colliders) {
      if (y >= c.maxY - 0.18 || y + 1.85 <= c.minY) continue;
      const closestX = THREE.MathUtils.clamp(rx, c.minX, c.maxX);
      const closestZ = THREE.MathUtils.clamp(rz, c.minZ, c.maxZ);
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const push = radius - dist;
          rx += (dx / dist) * push;
          rz += (dz / dist) * push;
        } else {
          rz += radius;
        }
      }
    }
    return { x: rx, z: rz };
  }

  private isPointInsideSolidCollider(x: number, y: number, z: number, margin: number): boolean {
    for (const c of this.world.colliders) {
      if (y >= c.maxY - 0.15 || y + 1.4 <= c.minY) continue;
      if (x > c.minX - margin && x < c.maxX + margin && z > c.minZ - margin && z < c.maxZ + margin) {
        return true;
      }
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Welt-, Natur- & NPC-Update
  // -------------------------------------------------------------------------

  private updateWorldAndNPCs(worldDt: number): void {
    this.skyRig.updateSky(this.worldElapsed);
    this.world.animatedObjects.updateEnvironment(this.worldElapsed, worldDt);

    // Banner wehen AUSSCHLIESSLICH nach außen weg von den Burgmauern/Türmen (niemals nach innen!)
    for (const banner of this.world.animatedObjects.banners) {
      const gust =
        0.5 +
        0.4 * Math.sin(this.worldElapsed * 2.1 + banner.phase) +
        0.18 * Math.sin(this.worldElapsed * 4.3 + banner.phase * 1.7);
      const outwardAngle = 0.055 + Math.max(0, gust) * 0.095;
      banner.mesh.rotation.x = -banner.normalZ * outwardAngle;
      banner.mesh.rotation.z = Math.cos(this.worldElapsed * 1.65 + banner.phase) * 0.022;
    }

    const qd = this.world.animatedObjects.questDiamond;
    if (qd) {
      qd.rotation.y += worldDt * 2.2;
      qd.position.y = 2.52 + Math.sin(this.worldElapsed * 3.0) * 0.15;
      qd.visible = this.quest.status !== 'completed';
    }

    let closestNPC: NPCData | null = null;
    let closestDistSq = 3.4 * 3.4;

    for (const npc of this.world.npcs) {
      const distSq = this.playerPos.distanceToSquared(npc.position);
      if (distSq < closestDistSq) {
        closestDistSq = distSq;
        closestNPC = npc;
      }

      const isTalkingToThisNPC = this.activeDialogue?.npcId === npc.id;
      let npcMoveNorm = 0;
      let headLookYaw = 0;

      if (npc.patrolPoints && npc.patrolPoints.length > 0 && !isTalkingToThisNPC) {
        const target = npc.patrolPoints[npc.patrolIndex];
        const dx = target.x - npc.position.x;
        const dz = target.z - npc.position.z;
        const dist = Math.hypot(dx, dz);

        if (dist > 0.35) {
          const step = Math.min(dist, npc.walkSpeed * worldDt);
          npc.position.x += (dx / dist) * step;
          npc.position.z += (dz / dist) * step;
          npc.position.y = this.world.getGroundHeight(npc.position.x, npc.position.z);
          npc.group.position.copy(npc.position);

          const targetYaw = Math.atan2(dx, dz);
          npc.group.rotation.y = this.lerpAngle(npc.group.rotation.y, targetYaw, Math.min(1, worldDt * 6));
          npcMoveNorm = 0.55;
        } else {
          npc.patrolWait += worldDt;
          if (npc.patrolWait > 2.4) {
            npc.patrolWait = 0;
            npc.patrolIndex = (npc.patrolIndex + 1) % npc.patrolPoints.length;
          }
        }
      } else {
        // Schmied bleibt am Amboss ausgerichtet, außer man spricht direkt mit ihm
        const turnTowardPlayer =
          isTalkingToThisNPC || (npc.poseStyle !== 'blacksmith_work' && distSq < 18);
        const desiredYaw = turnTowardPlayer
          ? Math.atan2(this.playerPos.x - npc.position.x, this.playerPos.z - npc.position.z)
          : npc.baseYaw;
        npc.group.rotation.y = this.lerpAngle(npc.group.rotation.y, desiredYaw, Math.min(1, worldDt * 5));
      }

      // Sanfter Blickkontakt mit dem Spieler, wenn man vorbeigeht
      if (distSq < 64 && (npc.poseStyle !== 'blacksmith_work' || isTalkingToThisNPC)) {
        const angleToPlayer = Math.atan2(this.playerPos.x - npc.position.x, this.playerPos.z - npc.position.z);
        let rel = ((angleToPlayer - npc.group.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (rel < -Math.PI) rel += Math.PI * 2;
        if (Math.abs(rel) < 1.25) {
          headLookYaw = THREE.MathUtils.clamp(rel, -0.52, 0.52);
        }
      }

      const activePose = isTalkingToThisNPC && npc.poseStyle === 'blacksmith_work' ? 'idle_relaxed' : npc.poseStyle;
      npc.animator?.update(worldDt, this.worldElapsed, npcMoveNorm, headLookYaw, activePose, distSq > 44 * 44);
    }

    this.nearbyNPC = closestNPC;
  }

  // -------------------------------------------------------------------------
  // Third-Person Action-Kamera
  // -------------------------------------------------------------------------

  private updateCamera(rawDt: number): void {
    const smooth = 1 - Math.exp(-rawDt * 14);
    this.camYaw = THREE.MathUtils.lerp(this.camYaw, this.targetCamYaw, smooth);
    this.camPitch = THREE.MathUtils.lerp(this.camPitch, this.targetCamPitch, smooth);
    this.camDist = THREE.MathUtils.lerp(this.camDist, this.targetCamDist, 1 - Math.exp(-rawDt * 10));

    const desiredFov = this.isShadowAiming ? 53 : 58;
    if (Math.abs(this.currentFov - desiredFov) > 0.05) {
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, desiredFov, Math.min(1, rawDt * 8));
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
      this.raycaster.set(this.tmpCamPivot, toCam);
      this.raycaster.far = fullDist;
      const camHits = this.raycaster.intersectObjects(this.world.cameraObstacleMeshes, false);
      if (camHits.length > 0) {
        const safeDist = Math.max(1.35, camHits[0].distance - 0.38);
        this.tmpCamDesired.copy(this.tmpCamPivot).addScaledVector(toCam, safeDist);
      }
    }

    const groundAtCam = this.world.getGroundHeight(this.tmpCamDesired.x, this.tmpCamDesired.z);
    if (this.tmpCamDesired.y < groundAtCam + 0.45) {
      this.tmpCamDesired.y = groundAtCam + 0.45;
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
    label?: string
  ): void {
    this.damageItems.push({
      id: this.nextDamageId++,
      amount,
      worldPos: worldPos.clone(),
      age: 0,
      lifetime: 0.95,
      isCrit,
      isAmbush,
      isPlayerHit,
      label,
    });
  }

  private emitHUD(): void {
    let nearbyNPCInfo: NearbyNPCInfo | null = null;
    if (this.nearbyNPC && !this.activeDialogue && !this.isShadowAiming) {
      const p = this.projectToScreen(this.nearbyNPC.position.clone().add(new THREE.Vector3(0, 2.05, 0)));
      if (p.visible) {
        nearbyNPCInfo = {
          id: this.nearbyNPC.id,
          name: this.nearbyNPC.name,
          role: this.nearbyNPC.role,
          isQuestGiver: Boolean(this.nearbyNPC.isQuestGiver),
          screenX: p.x,
          screenY: p.y,
        };
      }
    }

    const enemyMarkers: EnemyHUDMarker[] = [];
    for (const enemy of this.combat.enemies) {
      if (enemy.state === 'dead') continue;
      const dist = enemy.position.distanceTo(this.playerPos);
      if (dist > 24) continue;
      if (enemy.hp === enemy.maxHp && enemy.state === 'patrol' && dist > 15) continue;

      const p = this.projectToScreen(enemy.position.clone().add(new THREE.Vector3(0, 2.15, 0)));
      if (!p.visible) continue;

      enemyMarkers.push({
        id: enemy.id,
        name: enemy.name,
        hp: enemy.hp,
        maxHp: enemy.maxHp,
        screenX: p.x,
        screenY: p.y,
        isTelegraphing: enemy.state === 'windup',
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
        isPlayerHit: item.isPlayerHit,
        label: item.label,
      });
    }

    this.onHUDUpdate({
      playerName: 'Kael',
      playerTitle: 'Junger Knappe',
      level: this.level,
      xp: this.xp,
      xpToNext: this.xpToNext,
      hp: Math.ceil(this.hp),
      maxHp: this.maxHp,
      shadowEnergy: Math.round(this.shadowEnergy),
      maxShadowEnergy: this.maxShadowEnergy,
      comboStep: this.comboStep,
      shadowTeleportCooldown: this.shadowCooldown,
      shadowTeleportMaxCooldown: this.shadowMaxCooldown,
      shadowTeleportMaxRange: this.shadowMaxRange,
      isShadowAiming: this.isShadowAiming,
      shadowTargetValid: this.shadowTargetValid,
      shadowTargetDistance: this.shadowTargetDist,
      ambushBuffRemaining: this.ambushBuffRemaining,
      worldTimeScale: this.worldTimeScale,
      quest: { ...this.quest },
      nearbyNPC: nearbyNPCInfo,
      activeDialogue: this.activeDialogue ? { ...this.activeDialogue } : null,
      damageNumbers,
      enemyMarkers,
      isPointerLocked: this.isPointerLocked,
      modelSource: this.player.modelSource,
      modelName: this.player.modelName,
      defeatedCount: this.defeatedCount,
      toastMessage: this.toastMessage,
    });
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  public dispose(): void {
    this.disposed = true;
    beginNewVRMGeneration();
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.unbindEvents();
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.renderer.dispose();
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
