import * as THREE from 'three';
import { createAnimeToonMaterial, createOutlineMaterial } from './animeShaders';
import { createSculptedProfileGeometry, loadVRMCharacterFromUrl, type VRMCharacterRig } from './characterSystem';
import type { BoxCollider, EnemySpawnPoint } from './types';

export type EnemyAIState = 'patrol' | 'chase' | 'strafe' | 'windup' | 'attack' | 'recover' | 'stagger' | 'dead';

export interface EnemyEntity {
  id: string;
  name: string;
  group: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  homePosition: THREE.Vector3;
  patrolTarget: THREE.Vector3;
  patrolRadius: number;
  yaw: number;
  hp: number;
  maxHp: number;
  state: EnemyAIState;
  stateTimer: number;
  strafeDir: -1 | 1;
  hitFlashTimer: number;
  respawnTimer: number;
  hasDealtAttackHit: boolean;
  telegraphRing: THREE.Mesh;
  vrmRig?: VRMCharacterRig;
  flashMaterials: (THREE.Material & { color?: THREE.Color })[];
  baseColors: THREE.Color[];
}

export interface PlayerHitEvent {
  enemyId: string;
  enemyName: string;
  worldPosition: THREE.Vector3;
  damage: number;
  isCrit: boolean;
  isAmbush: boolean;
  killed: boolean;
}

interface Particle {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  gravity: number;
  useRealTime: boolean;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  lifetime: number;
  maxScale: number;
}

/**
 * Verwaltet taktische Gegner-KI (Patrouille, Verfolgung, Umkreisen, klare Aushol-Animation),
 * wuchtige 3-Hit-Schwerttreffer, kritische Schatten-Hinterhalte sowie dezente Schatten-Schwaden.
 */
export class CombatAndVFXSystem {
  public readonly enemies: EnemyEntity[] = [];

  private readonly scene: THREE.Scene;
  private readonly particleGeo = new THREE.OctahedronGeometry(0.11, 0);
  private readonly particles: Particle[] = [];
  private readonly shockwaves: ShockwaveRing[] = [];

  // Dezenter dunkler Schatten-Zielkreis & schlanke Schatten-Linie
  private readonly targetGroup = new THREE.Group();
  private readonly targetCoreDisc: THREE.Mesh;
  private readonly targetRuneRing: THREE.Mesh;
  private readonly targetOuterRing: THREE.Mesh;
  private readonly targetRuneMat: THREE.MeshBasicMaterial;
  private readonly targetWisps: { mesh: THREE.Mesh; angle: number; speed: number; phase: number }[] = [];

  private readonly arcLine: THREE.Line;
  private readonly arcMaterial: THREE.LineBasicMaterial;
  private readonly arcSegments = 26;
  private readonly arcPositions: Float32Array;

  // Sehr dezente dunkle Schatten-Schwaden um die Füße während Shift-Zeitlupe
  private readonly playerShadowWispGroup = new THREE.Group();
  private readonly playerWisps: { mesh: THREE.Mesh; angle: number; radius: number; yOff: number; speed: number }[] = [];

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();

  constructor(scene: THREE.Scene, spawns: EnemySpawnPoint[]) {
    this.scene = scene;

    spawns.forEach((sp, index) => {
      const enemy = this.createEnemyEntity(`enemy_${index}`, sp, index);
      this.enemies.push(enemy);
      this.scene.add(enemy.group);
    });

    // 1. Dezenter dunkler Schatten-Zielkreis am Boden
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0x09060f,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.targetCoreDisc = new THREE.Mesh(new THREE.CircleGeometry(0.95, 32), coreMat);
    this.targetCoreDisc.rotation.x = -Math.PI / 2;
    this.targetCoreDisc.position.y = 0.05;
    this.targetGroup.add(this.targetCoreDisc);

    this.targetRuneMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.95, 0.45, 1.45), // Subtiles dunkles Violett statt grellem Neon
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.targetRuneRing = new THREE.Mesh(new THREE.RingGeometry(0.88, 1.02, 32), this.targetRuneMat);
    this.targetRuneRing.rotation.x = -Math.PI / 2;
    this.targetRuneRing.position.y = 0.065;
    this.targetGroup.add(this.targetRuneRing);

    this.targetOuterRing = new THREE.Mesh(
      new THREE.RingGeometry(1.18, 1.24, 36),
      new THREE.MeshBasicMaterial({
        color: 0x1a1026,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.targetOuterRing.rotation.x = -Math.PI / 2;
    this.targetOuterRing.position.y = 0.055;
    this.targetGroup.add(this.targetOuterRing);

    // Feine dunkle aufsteigende Schatten-Schwaden im Zielkreis
    const wispDarkMat = new THREE.MeshBasicMaterial({
      color: 0x130c1f,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const wispVioletMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.85, 0.38, 1.35),
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 10; i++) {
      const wisp = new THREE.Mesh(this.particleGeo, i % 3 === 0 ? wispVioletMat : wispDarkMat);
      wisp.scale.setScalar(0.55);
      this.targetGroup.add(wisp);
      this.targetWisps.push({
        mesh: wisp,
        angle: (i / 10) * Math.PI * 2,
        speed: 1.05 + (i % 3) * 0.3,
        phase: (i / 10) * 1.6,
      });
    }

    this.targetGroup.visible = false;
    this.scene.add(this.targetGroup);

    // 2. Schlanke, gekrümmte Schatten-Verbindungslinie
    this.arcPositions = new Float32Array((this.arcSegments + 1) * 3);
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(this.arcPositions, 3));
    this.arcMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(0.88, 0.42, 1.35),
      transparent: true,
      opacity: 0.65,
    });
    this.arcLine = new THREE.Line(arcGeo, this.arcMaterial);
    this.arcLine.frustumCulled = false;
    this.arcLine.visible = false;
    this.scene.add(this.arcLine);

    // 3. Dezente bodennahe Schatten-Schwaden um den Spieler (NUR aktiv während Shift-Zielen!)
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(this.particleGeo, i % 3 === 0 ? wispVioletMat : wispDarkMat);
      m.scale.setScalar(i % 3 === 0 ? 0.42 : 0.72);
      this.playerShadowWispGroup.add(m);
      this.playerWisps.push({
        mesh: m,
        angle: (i / 10) * Math.PI * 2,
        radius: 0.55 + (i % 3) * 0.18,
        yOff: 0.18 + (i % 4) * 0.24,
        speed: 1.8 + (i % 3) * 0.45,
      });
    }
    this.playerShadowWispGroup.visible = false;
    this.scene.add(this.playerShadowWispGroup);
  }

  private createEnemyEntity(id: string, spawn: EnemySpawnPoint, index: number): EnemyEntity {
    const isBoss = spawn.name.includes('Hauptmann');
    const isGuard = spawn.name.includes('Wächter');
    const targetHeight = isBoss ? 1.94 : isGuard ? 1.82 : 1.72;
    const maxHp = isBoss ? 185 : isGuard ? 130 : 95;

    const group = new THREE.Group();
    group.position.copy(spawn.position);

    // Klarer Telegraph-Warnring am Boden beim Ausholen
    const telegraphMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.1, 0.28, 0.34),
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const telegraphRing = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.32, 32), telegraphMat);
    telegraphRing.rotation.x = -Math.PI / 2;
    telegraphRing.position.y = 0.06;
    group.add(telegraphRing);

    const entity: EnemyEntity = {
      id,
      name: spawn.name,
      group,
      position: spawn.position.clone(),
      velocity: new THREE.Vector3(),
      homePosition: spawn.position.clone(),
      patrolTarget: spawn.position.clone(),
      patrolRadius: spawn.patrolRadius,
      yaw: Math.random() * Math.PI * 2,
      hp: maxHp,
      maxHp,
      state: 'patrol',
      stateTimer: 1.0 + Math.random() * 2.0,
      strafeDir: index % 2 === 0 ? 1 : -1,
      hitFlashTimer: 0,
      respawnTimer: 0,
      hasDealtAttackHit: false,
      telegraphRing,
      flashMaterials: [],
      baseColors: [],
    };

    // Echtes CC0 VRoid-Modell (Darkness_Shibu.vrm) aus Cache laden + Krummsäbel in die rechte Hand
    void loadVRMCharacterFromUrl('models/enemy_raider.vrm', {
      targetHeight,
      clothingTintHex: isBoss ? 0x6b1224 : isGuard ? 0x3b1d52 : undefined,
    })
      .then((rig) => {
        if (!rig) return;
        entity.vrmRig = rig;
        group.add(rig.wrapper);

        const bladeMat = createAnimeToonMaterial({ color: 0x6b707d, roughness: 0.34, rimColor: 0xffe4e6, rimStrength: 0.48 });
        const hiltMat = createAnimeToonMaterial({ color: 0x3b281c, roughness: 0.8 });
        const weapon = new THREE.Group();
        const isVRM0 = rig.vrm.meta?.metaVersion === '0';
        weapon.position.set(isVRM0 ? 0.04 : -0.04, -0.01, 0.01);
        weapon.rotation.set(isVRM0 ? -Math.PI * 0.5 : Math.PI * 0.5, 0, 0);

        const wGrip = new THREE.Mesh(
          createSculptedProfileGeometry(
            [
              { y: -0.14, rx: 0.022, rz: 0.022 },
              { y: 0.08, rx: 0.02, rz: 0.02 },
            ],
            8
          ),
          hiltMat
        );
        weapon.add(wGrip);
        const saberGeo = createSculptedProfileGeometry(
          [
            { y: 0.1, rx: 0.036, rz: 0.012 },
            { y: 0.55, rx: 0.044, rz: 0.011, oz: 0.025 },
            { y: 0.92, rx: 0.034, rz: 0.009, oz: 0.075 },
            { y: 1.08, rx: 0.004, rz: 0.003, oz: 0.11 },
          ],
          6
        );
        const saber = new THREE.Mesh(saberGeo, bladeMat);
        saber.castShadow = true;
        const saberOut = new THREE.Mesh(saberGeo, createOutlineMaterial(0x160f19));
        saberOut.scale.setScalar(1.045);
        saber.add(saberOut);
        weapon.add(saber);
        rig.attachToRightHand(weapon);

        for (const m of rig.bodyMaterials) {
          const matWithCol = m as THREE.Material & { color?: THREE.Color };
          if (matWithCol.color) {
            entity.flashMaterials.push(matWithCol);
            entity.baseColors.push(matWithCol.color.clone());
          }
        }
      })
      .catch((err) => {
        console.warn(`Gegner VRM Ladefehler (${id}):`, err);
      });

    return entity;
  }

  // -------------------------------------------------------------------------
  // Spieler-Angriff, Auto-Aim & Schatten-Hinterhalt
  // -------------------------------------------------------------------------

  public findAutoAimTarget(playerPos: THREE.Vector3, maxRange = 5.2): EnemyEntity | null {
    let closest: EnemyEntity | null = null;
    let bestDistSq = maxRange * maxRange;

    for (const enemy of this.enemies) {
      if (enemy.state === 'dead') continue;
      const dSq = playerPos.distanceToSquared(enemy.position);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        closest = enemy;
      }
    }
    return closest;
  }

  /**
   * Prüft, ob der Spieler per Schatten-Teleportation nahe oder hinter einem Gegner gelandet ist.
   */
  public checkShadowAmbushLanding(landingPos: THREE.Vector3): EnemyEntity | null {
    let best: EnemyEntity | null = null;
    let bestDist = 5.2;
    for (const enemy of this.enemies) {
      if (enemy.state === 'dead') continue;
      const dist = landingPos.distanceTo(enemy.position);
      if (dist < bestDist) {
        bestDist = dist;
        best = enemy;
      }
    }
    return best;
  }

  public executePlayerAttackHit(
    playerPos: THREE.Vector3,
    playerYaw: number,
    comboStep: number,
    hasAmbushBuff: boolean
  ): PlayerHitEvent[] {
    const events: PlayerHitEvent[] = [];
    const forward = new THREE.Vector3(Math.sin(playerYaw), 0, Math.cos(playerYaw));
    const reach = comboStep === 3 ? 3.9 : 3.35;
    const minDot = comboStep === 3 ? -1.0 : 0.08;

    const baseDamage = comboStep === 1 ? 24 : comboStep === 2 ? 31 : 50;

    for (const enemy of this.enemies) {
      if (enemy.state === 'dead') continue;

      const toEnemy = this.tmpVec.subVectors(enemy.position, playerPos);
      const horizontalDist = Math.hypot(toEnemy.x, toEnemy.z);
      if (horizontalDist > reach || Math.abs(toEnemy.y) > 2.4) continue;

      const dir = this.tmpDir.set(toEnemy.x, 0, toEnemy.z);
      if (dir.lengthSq() > 0.0001) dir.normalize();
      if (horizontalDist > 0.75 && forward.dot(dir) < minDot) continue;

      const variance = 0.92 + Math.random() * 0.16;
      const isCrit = comboStep === 3 || hasAmbushBuff || Math.random() < 0.16;
      let damage = Math.round(baseDamage * variance * (isCrit && !hasAmbushBuff ? 1.28 : 1.0));
      if (hasAmbushBuff) {
        damage = Math.round(damage * 2.15);
      }

      enemy.hp = Math.max(0, enemy.hp - damage);
      enemy.hitFlashTimer = 0.18;

      const knockStrength = comboStep === 3 || hasAmbushBuff ? 9.2 : 5.2;
      enemy.velocity.x = dir.x * knockStrength;
      enemy.velocity.z = dir.z * knockStrength;

      const hitPos = enemy.position.clone().add(new THREE.Vector3(0, 1.35, 0));
      const killed = enemy.hp <= 0;

      if (killed) {
        enemy.state = 'dead';
        enemy.respawnTimer = 18.0;
        enemy.group.visible = false;
        this.spawnShadowBurst(hitPos, 22, false, false);
        this.spawnShockwave(enemy.position.clone().setY(0.1), 2.8, 0x7c3aed);
      } else {
        enemy.state = 'stagger';
        enemy.stateTimer = comboStep === 3 ? 0.56 : 0.34;
        (enemy.telegraphRing.material as THREE.MeshBasicMaterial).opacity = 0;
        this.spawnSlashSparks(hitPos, hasAmbushBuff ? 22 : comboStep === 3 ? 16 : 11, hasAmbushBuff);
      }

      events.push({
        enemyId: enemy.id,
        enemyName: enemy.name,
        worldPosition: hitPos,
        damage,
        isCrit,
        isAmbush: hasAmbushBuff,
        killed,
      });
    }

    if (comboStep === 3) {
      this.spawnShockwave(
        playerPos.clone().addScaledVector(forward, 1.35).setY(0.12),
        3.2,
        hasAmbushBuff ? 0x9333ea : 0xe2e8f0
      );
    }

    return events;
  }

  // -------------------------------------------------------------------------
  // Taktische Gegner-KI (inkl. Umkreisen / Strafe & klare Aushol-Animation!)
  // -------------------------------------------------------------------------

  public updateEnemies(
    worldDt: number,
    worldElapsed: number,
    playerPos: THREE.Vector3,
    colliders: BoxCollider[],
    getGroundHeight: (x: number, z: number) => number,
    onPlayerDamaged: (damage: number, knockDir: THREE.Vector3) => void
  ): void {
    for (const enemy of this.enemies) {
      if (enemy.state === 'dead') {
        enemy.respawnTimer -= worldDt;
        if (enemy.respawnTimer <= 0) {
          enemy.hp = enemy.maxHp;
          enemy.position.copy(enemy.homePosition);
          enemy.position.y = getGroundHeight(enemy.position.x, enemy.position.z);
          enemy.group.position.copy(enemy.position);
          enemy.group.visible = true;
          enemy.state = 'patrol';
          enemy.stateTimer = 1.5;
          this.spawnShadowBurst(enemy.position.clone().add(new THREE.Vector3(0, 1, 0)), 10, false, false);
        }
        continue;
      }

      if (enemy.hitFlashTimer > 0) {
        enemy.hitFlashTimer = Math.max(0, enemy.hitFlashTimer - worldDt);
        const flashMix = enemy.hitFlashTimer / 0.18;
        enemy.flashMaterials.forEach((mat, i) => {
          if (mat.color && enemy.baseColors[i]) {
            mat.color.copy(enemy.baseColors[i]).lerp(new THREE.Color(0xffb4c4), flashMix * 0.78);
          }
        });
      }

      const toPlayer = this.tmpVec.subVectors(playerPos, enemy.position);
      const distToPlayer = Math.hypot(toPlayer.x, toPlayer.z);
      const aggroRadius = 15.0;
      const leashRadius = 28.0;
      const attackRange = 2.45;
      const strafeEnterRange = 5.4;
      const distFromHome = enemy.position.distanceTo(enemy.homePosition);

      let moveSpeed = 0;
      const moveDir = new THREE.Vector3();
      const telegraphMat = enemy.telegraphRing.material as THREE.MeshBasicMaterial;
      let facePlayerDirectly = false;
      let enemyPose: 'normal' | 'windup' | 'attack' | 'stagger' = 'normal';
      let enemyPoseProgress = 0;

      switch (enemy.state) {
        case 'patrol': {
          telegraphMat.opacity = 0;
          if (distToPlayer < aggroRadius && playerPos.z > 53) {
            enemy.state = 'chase';
            break;
          }

          enemy.stateTimer -= worldDt;
          const toTarget = this.tmpDir.subVectors(enemy.patrolTarget, enemy.position).setY(0);
          if (toTarget.length() > 0.6) {
            toTarget.normalize();
            moveDir.copy(toTarget);
            moveSpeed = 2.05;
          } else if (enemy.stateTimer <= 0) {
            const ang = Math.random() * Math.PI * 2;
            const r = Math.random() * enemy.patrolRadius;
            enemy.patrolTarget.set(
              enemy.homePosition.x + Math.cos(ang) * r,
              0,
              enemy.homePosition.z + Math.sin(ang) * r
            );
            enemy.stateTimer = 2.2 + Math.random() * 2.4;
          }
          break;
        }

        case 'chase': {
          telegraphMat.opacity = 0;
          if (distToPlayer > leashRadius || distFromHome > leashRadius || playerPos.z < 51.5) {
            enemy.state = 'patrol';
            enemy.patrolTarget.copy(enemy.homePosition);
            break;
          }
          if (distToPlayer <= attackRange) {
            enemy.state = 'windup';
            enemy.stateTimer = 0.68;
            enemy.hasDealtAttackHit = false;
            break;
          }
          if (distToPlayer <= strafeEnterRange && Math.random() < worldDt * 1.4) {
            enemy.state = 'strafe';
            enemy.stateTimer = 1.2 + Math.random() * 1.2;
            if (Math.random() < 0.35) enemy.strafeDir = enemy.strafeDir === 1 ? -1 : 1;
            break;
          }
          moveDir.set(toPlayer.x, 0, toPlayer.z).normalize();
          moveSpeed = 4.25;
          break;
        }

        case 'strafe': {
          telegraphMat.opacity = 0;
          facePlayerDirectly = true;
          enemy.stateTimer -= worldDt;

          if (distToPlayer > aggroRadius * 1.15 || playerPos.z < 51.5) {
            enemy.state = 'patrol';
            break;
          }

          const radial = new THREE.Vector3(toPlayer.x, 0, toPlayer.z).normalize();
          const tangent = new THREE.Vector3(-radial.z * enemy.strafeDir, 0, radial.x * enemy.strafeDir);

          const radialPull = distToPlayer > 4.4 ? 0.42 : distToPlayer < 3.2 ? -0.45 : 0.05;
          moveDir.copy(tangent).addScaledVector(radial, radialPull).normalize();
          moveSpeed = 2.65;

          if (enemy.stateTimer <= 0) {
            if (distToPlayer <= attackRange + 0.5) {
              enemy.state = 'windup';
              enemy.stateTimer = 0.68;
              enemy.hasDealtAttackHit = false;
            } else {
              enemy.state = 'chase';
            }
          }
          break;
        }

        case 'windup': {
          enemy.stateTimer -= worldDt;
          facePlayerDirectly = true;
          enemyPose = 'windup';
          enemyPoseProgress = 1 - Math.max(0, enemy.stateTimer) / 0.68;
          telegraphMat.opacity = 0.32 + enemyPoseProgress * 0.62;
          enemy.telegraphRing.scale.setScalar(0.82 + enemyPoseProgress * 0.48);

          if (enemy.stateTimer <= 0) {
            enemy.state = 'attack';
            enemy.stateTimer = 0.28;
            const lungeDir = new THREE.Vector3(Math.sin(enemy.yaw), 0, Math.cos(enemy.yaw));
            enemy.velocity.addScaledVector(lungeDir, 5.2);
          }
          break;
        }

        case 'attack': {
          enemy.stateTimer -= worldDt;
          enemyPose = 'attack';
          telegraphMat.opacity = Math.max(0, enemy.stateTimer / 0.28) * 0.55;

          if (!enemy.hasDealtAttackHit && enemy.stateTimer < 0.18) {
            enemy.hasDealtAttackHit = true;
            if (distToPlayer <= 2.9 && Math.abs(playerPos.y - enemy.position.y) < 2.0) {
              const knock = new THREE.Vector3(toPlayer.x, 0, toPlayer.z).normalize();
              const dmg = enemy.name.includes('Hauptmann') ? 16 : 11;
              onPlayerDamaged(dmg, knock);
            }
          }

          if (enemy.stateTimer <= 0) {
            enemy.state = 'recover';
            enemy.stateTimer = 0.8;
          }
          break;
        }

        case 'recover': {
          telegraphMat.opacity = 0;
          enemy.stateTimer -= worldDt;
          if (enemy.stateTimer <= 0) {
            enemy.state = distToPlayer < aggroRadius ? 'strafe' : 'patrol';
            enemy.stateTimer = 1.0 + Math.random() * 1.1;
          }
          break;
        }

        case 'stagger': {
          telegraphMat.opacity = 0;
          enemyPose = 'stagger';
          enemy.stateTimer -= worldDt;
          if (enemy.stateTimer <= 0) {
            enemy.state = 'strafe';
            enemy.stateTimer = 0.8 + Math.random() * 0.9;
          }
          break;
        }
      }

      for (const other of this.enemies) {
        if (other === enemy || other.state === 'dead') continue;
        const sx = enemy.position.x - other.position.x;
        const sz = enemy.position.z - other.position.z;
        const sdSq = sx * sx + sz * sz;
        if (sdSq > 0.0001 && sdSq < 2.2 * 2.2) {
          const sd = Math.sqrt(sdSq);
          const repel = (2.2 - sd) * 1.6;
          enemy.velocity.x += (sx / sd) * repel * worldDt * 4;
          enemy.velocity.z += (sz / sd) * repel * worldDt * 4;
        }
      }

      enemy.velocity.multiplyScalar(Math.max(0, 1 - worldDt * 7.5));
      const nextX = THREE.MathUtils.clamp(enemy.position.x + (moveDir.x * moveSpeed + enemy.velocity.x) * worldDt, -104, 104);
      const nextZ = THREE.MathUtils.clamp(enemy.position.z + (moveDir.z * moveSpeed + enemy.velocity.z) * worldDt, 55.5, 104);

      const resolved = this.resolveCircleColliders(nextX, nextZ, 0.55, colliders);
      enemy.position.x = resolved.x;
      enemy.position.z = resolved.z;
      enemy.position.y = getGroundHeight(enemy.position.x, enemy.position.z);

      if (facePlayerDirectly) {
        const targetYaw = Math.atan2(toPlayer.x, toPlayer.z);
        enemy.yaw = this.lerpAngle(enemy.yaw, targetYaw, Math.min(1, worldDt * 9));
      } else if (moveSpeed > 0.1) {
        const targetYaw = Math.atan2(moveDir.x, moveDir.z);
        enemy.yaw = this.lerpAngle(enemy.yaw, targetYaw, Math.min(1, worldDt * 9));
      }

      // Echte VRM-Humanoid-Animation & SpringBones aktualisieren
      enemy.vrmRig?.animator.update({
        dt: worldDt,
        elapsed: worldElapsed,
        moveSpeedNormalized: Math.min(1, moveSpeed / 4.25),
        isGrounded: true,
        verticalVelocity: 0,
        actionState: moveSpeed > 0.1 ? 'run' : 'idle',
        attackProgress: 0,
        comboStep: 1,
        isShadowAiming: false,
        hasSwordInHand: true,
        enemyPose,
        enemyPoseProgress,
        skipSpringUpdate: distToPlayer > 44,
      });

      enemy.group.position.copy(enemy.position);
      enemy.group.rotation.y = enemy.yaw;
    }
  }

  private resolveCircleColliders(x: number, z: number, radius: number, colliders: BoxCollider[]) {
    let rx = x;
    let rz = z;
    for (const c of colliders) {
      if (c.maxY < 0.3) continue;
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

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  // -------------------------------------------------------------------------
  // Dezente Schatten-Teleportation Visuals & Kampf-Funken
  // -------------------------------------------------------------------------

  public updateShadowTeleportVisuals(
    active: boolean,
    rawDt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    targetPos: THREE.Vector3,
    isValid: boolean
  ): void {
    this.targetGroup.visible = active;
    this.arcLine.visible = active;
    this.playerShadowWispGroup.visible = active;

    if (!active) return;

    this.playerShadowWispGroup.position.copy(playerPos);
    for (const w of this.playerWisps) {
      w.angle += rawDt * w.speed;
      w.mesh.position.set(
        Math.cos(w.angle) * w.radius,
        w.yOff + Math.sin(elapsed * 3.5 + w.angle) * 0.1,
        Math.sin(w.angle) * w.radius
      );
      w.mesh.rotation.y += rawDt * 3;
    }

    this.targetGroup.position.copy(targetPos);
    const pulse = 1 + Math.sin(elapsed * 6.0) * 0.05;
    this.targetRuneRing.rotation.z += rawDt * 1.6;
    this.targetRuneRing.scale.setScalar(pulse);

    if (isValid) {
      this.targetRuneMat.color.setRGB(0.95, 0.45, 1.45);
      this.arcMaterial.color.setRGB(0.85, 0.42, 1.35);
    } else {
      this.targetRuneMat.color.setRGB(1.5, 0.3, 0.4);
      this.arcMaterial.color.setRGB(1.4, 0.3, 0.4);
    }

    for (const w of this.targetWisps) {
      const h = (elapsed * w.speed + w.phase) % 1.35;
      const r = 0.72 + Math.sin(elapsed * 2.6 + w.angle) * 0.18;
      w.mesh.position.set(Math.cos(w.angle + elapsed) * r, 0.1 + h, Math.sin(w.angle + elapsed) * r);
      const sc = Math.sin((h / 1.35) * Math.PI) * 0.65;
      w.mesh.scale.setScalar(Math.max(0.05, sc));
    }

    const start = this.tmpVec.copy(playerPos).add(new THREE.Vector3(0, 0.95, 0));
    const end = this.tmpDir.copy(targetPos).add(new THREE.Vector3(0, 0.14, 0));
    const dist = start.distanceTo(end);
    this.tmpMid.addVectors(start, end).multiplyScalar(0.5);
    this.tmpMid.y += Math.min(3.4, 0.9 + dist * 0.16);

    for (let i = 0; i <= this.arcSegments; i++) {
      const t = i / this.arcSegments;
      const inv = 1 - t;
      this.arcPositions[i * 3] = inv * inv * start.x + 2 * inv * t * this.tmpMid.x + t * t * end.x;
      this.arcPositions[i * 3 + 1] = inv * inv * start.y + 2 * inv * t * this.tmpMid.y + t * t * end.y;
      this.arcPositions[i * 3 + 2] = inv * inv * start.z + 2 * inv * t * this.tmpMid.z + t * t * end.z;
    }
    this.arcLine.geometry.attributes.position.needsUpdate = true;
  }

  /**
   * Dezente schwarze Schatten-Schwaden mit leisem violettem Kern beim Verschwinden & Auftauchen.
   */
  public spawnShadowBurst(origin: THREE.Vector3, count: number, subtleVioletHint: boolean, useRealTime = true): void {
    for (let i = 0; i < count; i++) {
      const isViolet = subtleVioletHint && i % 4 === 0;
      const mat = new THREE.MeshBasicMaterial({
        color: isViolet ? new THREE.Color(1.05, 0.48, 1.65) : new THREE.Color(0x0d0914),
        transparent: true,
        opacity: isViolet ? 0.8 : 0.88,
        blending: isViolet ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: false,
      });

      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.position.copy(origin).add(
        new THREE.Vector3((Math.random() - 0.5) * 0.55, Math.random() * 1.0, (Math.random() - 0.5) * 0.55)
      );

      const angle = Math.random() * Math.PI * 2;
      const speed = 1.4 + Math.random() * 3.8;
      const velocity = new THREE.Vector3(Math.cos(angle) * speed, 1.0 + Math.random() * 3.0, Math.sin(angle) * speed);

      this.scene.add(mesh);
      this.particles.push({
        mesh,
        velocity,
        age: 0,
        lifetime: 0.42 + Math.random() * 0.34,
        startScale: isViolet ? 0.65 : 1.25,
        endScale: 0.06,
        gravity: -2.4,
        useRealTime,
      });
    }
  }

  public spawnSlashSparks(origin: THREE.Vector3, count: number, ambush: boolean): void {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: ambush
          ? i % 2 === 0
            ? new THREE.Color(1.75, 0.62, 2.35)
            : new THREE.Color(0x130b20)
          : i % 2 === 0
            ? new THREE.Color(2.2, 1.95, 1.35) // Metallische Eisenfunken
            : new THREE.Color(1.8, 1.85, 2.0),
        transparent: true,
        opacity: 1,
        blending: ambush && i % 2 === 1 ? THREE.NormalBlending : THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.position.copy(origin);
      const speed = 3.4 + Math.random() * 5.6;
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.25) * Math.PI;
      const velocity = new THREE.Vector3(
        Math.cos(theta) * Math.cos(phi) * speed,
        Math.abs(Math.sin(phi)) * speed + 1.4,
        Math.sin(theta) * Math.cos(phi) * speed
      );

      this.scene.add(mesh);
      this.particles.push({
        mesh,
        velocity,
        age: 0,
        lifetime: 0.26 + Math.random() * 0.22,
        startScale: ambush ? 0.88 : 0.62,
        endScale: 0.04,
        gravity: -9.5,
        useRealTime: true, // Funken sprühen auch während des 40ms Hit-Stops weiter!
      });
    }
  }

  public spawnShockwave(origin: THREE.Vector3, maxScale: number, colorHex: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex).multiplyScalar(1.35),
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.68, 1.0, 32), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(origin);
    mesh.scale.setScalar(0.25);
    this.scene.add(mesh);

    this.shockwaves.push({
      mesh,
      material: mat,
      age: 0,
      lifetime: 0.38,
      maxScale,
    });
  }

  public updateParticles(rawDt: number, worldDt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      const dt = p.useRealTime ? rawDt : worldDt;
      p.age += dt;
      if (p.age >= p.lifetime) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }

      const t = p.age / p.lifetime;
      p.velocity.y += p.gravity * dt;
      p.mesh.position.addScaledVector(p.velocity, dt);
      p.mesh.rotation.x += dt * 7;
      p.mesh.rotation.y += dt * 5;
      p.mesh.scale.setScalar(THREE.MathUtils.lerp(p.startScale, p.endScale, t));
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t * t;
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.age += rawDt;
      if (sw.age >= sw.lifetime) {
        this.scene.remove(sw.mesh);
        sw.mesh.geometry.dispose();
        sw.material.dispose();
        this.shockwaves.splice(i, 1);
        continue;
      }
      const t = sw.age / sw.lifetime;
      const eased = 1 - Math.pow(1 - t, 3);
      sw.mesh.scale.setScalar(THREE.MathUtils.lerp(0.25, sw.maxScale, eased));
      sw.material.opacity = (1 - t) * 0.82;
    }
  }
}
