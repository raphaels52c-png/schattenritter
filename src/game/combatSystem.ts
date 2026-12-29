import * as THREE from 'three';
import { createAnimeToonMaterial, createOutlineMaterial } from './animeShaders';
import { t } from './i18n';
import {
  createSculptedProfileGeometry,
  loadVRMCharacterFromUrl,
  type MedievalOutfitStyle,
  type VRMCharacterRig,
} from './characterSystem';
import type { BanditArchetype, BossHUDInfo, BoxCollider, DestructibleBarricade, EnemySpawnPoint, GraphicsQuality } from './types';

export type EnemyAIState = 'patrol' | 'chase' | 'strafe' | 'windup' | 'attack' | 'recover' | 'stagger' | 'dead';

export interface EnemyEntity {
  id: string;
  name: string;
  zone: 'scouts' | 'bandits' | 'citadel';
  archetype?: BanditArchetype;
  attackRange?: number;
  moveSpeed?: number;
  attackDamage?: number;
  level: number;
  isBoss: boolean;
  bossPhase: 1 | 2;
  aoeCooldown: number;
  isAoeAttack: boolean;
  animAccum: number;
  group: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  homePosition: THREE.Vector3;
  patrolTarget: THREE.Vector3;
  patrolRadius: number;
  yaw: number;
  hp: number;
  maxHp: number;
  stagger: number;
  maxStagger: number;
  brokenTimer: number;
  state: EnemyAIState;
  stateTimer: number;
  strafeDir: -1 | 1;
  hitFlashTimer: number;
  respawnTimer: number;
  hasDealtAttackHit: boolean;
  telegraphRing: THREE.Mesh;
  vrmRig?: VRMCharacterRig;
  hasInitialPose?: boolean;
  ensureLoaded?: () => void;
  flashMaterials: (THREE.Material & { color?: THREE.Color })[];
  baseColors: THREE.Color[];
}

export interface PlayerHitEvent {
  enemyId: string;
  enemyName: string;
  zone: 'scouts' | 'bandits' | 'citadel';
  isBoss: boolean;
  worldPosition: THREE.Vector3;
  damage: number;
  isCrit: boolean;
  isAmbush: boolean;
  isSkill?: boolean;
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

interface PhantomAfterimage {
  group: THREE.Group;
  materials: THREE.MeshBasicMaterial[];
  age: number;
  lifetime: number;
}

interface ShadowWaveProjectile {
  group: THREE.Group;
  outerMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  wakeMat: THREE.MeshBasicMaterial;
  position: THREE.Vector3;
  direction: THREE.Vector3;
  speed: number;
  traveled: number;
  maxRange: number;
  age: number;
  lifetime: number;
  attackPower: number;
  hasAmbushBuff: boolean;
  hitEnemyIds: Set<string>;
  trailAccum: number;
}

/**
 * Verwaltet taktische Gegner-KI (Kapitel-2-Späher & mehrphasiger Schloss-Boss Vael),
 * Kampf-Skills (3-Hit-Kombo, Q Schattenwelle, E Schattenvorstoß inkl. Nachbildern,
 * R Domäne der Schatten), Schatten-Teleportation & performante Partikel-VFX.
 */
export class CombatAndVFXSystem {
  public readonly enemies: EnemyEntity[] = [];

  private readonly scene: THREE.Scene;
  private readonly citadelCenter: THREE.Vector3;
  private readonly bossArenaRadius: number;
  private readonly particleGeo = new THREE.OctahedronGeometry(0.11, 0);
  private readonly particles: Particle[] = [];
  private readonly shockwaves: ShockwaveRing[] = [];
  private readonly afterimages: PhantomAfterimage[] = [];
  private readonly projectiles: ShadowWaveProjectile[] = [];
  private readonly tmpEnemySphere = new THREE.Sphere(new THREE.Vector3(), 1.6);
  private graphicsQuality: GraphicsQuality = 'medium';
  private barricade: DestructibleBarricade | null = null;
  private onBarricadeDamaged?: (damage: number, destroyed: boolean, pos: THREE.Vector3) => void;
  private onEnemyAttackSound?: () => void;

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
  private readonly tmpSeg = new THREE.Vector3();
  private readonly tmpToEnemy = new THREE.Vector3();
  private readonly tmpMoveDir = new THREE.Vector3();
  private readonly tmpRadial = new THREE.Vector3();
  private readonly tmpTangent = new THREE.Vector3();
  private readonly tmpLungeDir = new THREE.Vector3();
  private readonly tmpKnockDir = new THREE.Vector3();
  private readonly tmpHitFlashColor = new THREE.Color(0xffb4c4);

  constructor(
    scene: THREE.Scene,
    spawns: EnemySpawnPoint[],
    citadelCenter: THREE.Vector3,
    bossArenaRadius = 34.0
  ) {
    this.scene = scene;
    this.citadelCenter = citadelCenter.clone();
    this.bossArenaRadius = bossArenaRadius;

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
      color: new THREE.Color(0.95, 0.45, 1.45),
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
    this.arcLine.frustumCulled = true;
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

  public setGraphicsQuality(quality: GraphicsQuality): void {
    this.graphicsQuality = quality;
  }

  public setBarricade(
    barricade: DestructibleBarricade | null,
    onDamaged?: (damage: number, destroyed: boolean, pos: THREE.Vector3) => void
  ): void {
    this.barricade = barricade;
    this.onBarricadeDamaged = onDamaged;
  }

  public setAudioHooks(onEnemyAttackSound?: () => void): void {
    this.onEnemyAttackSound = onEnemyAttackSound;
  }

  private scaleParticleCount(count: number): number {
    if (this.graphicsQuality === 'low') return Math.max(4, Math.round(count * 0.45));
    if (this.graphicsQuality === 'high') return count;
    return Math.max(5, Math.round(count * 0.75));
  }

  private buildBanditBattleAxe(bladeMat: THREE.Material, hiltMat: THREE.Material, outlineMat: THREE.Material): THREE.Group {
    const weapon = new THREE.Group();
    const shaft = new THREE.Mesh(
      createSculptedProfileGeometry(
        [
          { y: -0.22, rx: 0.025, rz: 0.025 },
          { y: 0.88, rx: 0.021, rz: 0.021 },
        ],
        8
      ),
      hiltMat
    );
    weapon.add(shaft);

    const collar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.07), bladeMat);
    collar.position.set(0, 0.72, 0.01);
    weapon.add(collar);

    const axeEdge = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.34, 0.24), bladeMat);
    axeEdge.position.set(0, 0.72, 0.14);
    axeEdge.rotation.x = 0.08;
    const axeOut = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.35, 0.25), outlineMat);
    axeOut.position.copy(axeEdge.position);
    axeOut.rotation.copy(axeEdge.rotation);
    weapon.add(axeEdge, axeOut);

    const backSpike = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 5), bladeMat);
    backSpike.rotation.x = -Math.PI * 0.5;
    backSpike.position.set(0, 0.74, -0.09);
    weapon.add(backSpike);
    return weapon;
  }

  private buildBanditDagger(bladeMat: THREE.Material, hiltMat: THREE.Material, outlineMat: THREE.Material): THREE.Group {
    const weapon = new THREE.Group();
    const grip = new THREE.Mesh(
      createSculptedProfileGeometry(
        [
          { y: -0.08, rx: 0.018, rz: 0.018 },
          { y: 0.06, rx: 0.017, rz: 0.017 },
        ],
        7
      ),
      hiltMat
    );
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.024, 0.03), bladeMat);
    guard.position.y = 0.065;
    const bladeGeo = createSculptedProfileGeometry(
      [
        { y: 0.08, rx: 0.024, rz: 0.008 },
        { y: 0.32, rx: 0.021, rz: 0.007, oz: 0.018 },
        { y: 0.52, rx: 0.003, rz: 0.002, oz: 0.042 },
      ],
      6
    );
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    const out = new THREE.Mesh(bladeGeo, outlineMat);
    out.scale.setScalar(1.06);
    blade.add(out);
    weapon.add(grip, guard, blade);
    return weapon;
  }

  private buildBanditBroadsword(bladeMat: THREE.Material, hiltMat: THREE.Material, outlineMat: THREE.Material): THREE.Group {
    const weapon = new THREE.Group();
    const grip = new THREE.Mesh(
      createSculptedProfileGeometry(
        [
          { y: -0.18, rx: 0.024, rz: 0.024 },
          { y: 0.08, rx: 0.02, rz: 0.02 },
        ],
        8
      ),
      hiltMat
    );
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.034, 0.044), bladeMat);
    guard.position.y = 0.085;
    const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.036, 0), bladeMat);
    pommel.position.y = -0.2;
    const bladeGeo = createSculptedProfileGeometry(
      [
        { y: 0.1, rx: 0.048, rz: 0.013 },
        { y: 0.65, rx: 0.042, rz: 0.011 },
        { y: 1.04, rx: 0.032, rz: 0.009 },
        { y: 1.24, rx: 0.004, rz: 0.003 },
      ],
      6
    );
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    const out = new THREE.Mesh(bladeGeo, outlineMat);
    out.scale.setScalar(1.045);
    blade.add(out);
    weapon.add(grip, guard, pommel, blade);
    return weapon;
  }

  private buildBanditSpear(bladeMat: THREE.Material, hiltMat: THREE.Material, outlineMat: THREE.Material): THREE.Group {
    const weapon = new THREE.Group();
    const shaft = new THREE.Mesh(
      createSculptedProfileGeometry(
        [
          { y: -0.45, rx: 0.019, rz: 0.019 },
          { y: 1.35, rx: 0.017, rz: 0.017 },
        ],
        7
      ),
      hiltMat
    );
    const tipGeo = createSculptedProfileGeometry(
      [
        { y: 1.35, rx: 0.022, rz: 0.012 },
        { y: 1.48, rx: 0.046, rz: 0.011 },
        { y: 1.76, rx: 0.003, rz: 0.003 },
      ],
      6
    );
    const tip = new THREE.Mesh(tipGeo, bladeMat);
    const out = new THREE.Mesh(tipGeo, outlineMat);
    out.scale.setScalar(1.05);
    tip.add(out);
    weapon.add(shaft, tip);
    return weapon;
  }

  private createEnemyEntity(id: string, spawn: EnemySpawnPoint, index: number): EnemyEntity {
    const isBoss = Boolean(spawn.isBoss);
    const isBandit = spawn.zone === 'bandits';
    const archetypeCycle: BanditArchetype[] = ['axe_brute', 'dagger_skirmisher', 'armored_captain', 'spear_scout'];
    const archetype: BanditArchetype | undefined = isBandit
      ? spawn.archetype ??
        (spawn.name.includes('Hauptmann') ||
        spawn.name.includes('Rädelsführer') ||
        spawn.name.includes('Captain') ||
        spawn.name.includes('Ringleader')
          ? 'armored_captain'
          : spawn.name.includes('Späher') ||
              spawn.name.includes('Speer') ||
              spawn.name.includes('Scout') ||
              spawn.name.includes('Spear')
            ? 'spear_scout'
            : spawn.name.includes('Klinge') ||
                spawn.name.includes('Messer') ||
                spawn.name.includes('Meuchler') ||
                spawn.name.includes('Blade') ||
                spawn.name.includes('Knife') ||
                spawn.name.includes('Dagger') ||
                spawn.name.includes('Assassin')
              ? 'dagger_skirmisher'
              : archetypeCycle[index % archetypeCycle.length])
      : undefined;

    const isBanditBoss = isBandit && archetype === 'armored_captain';
    const isLeader = spawn.name.includes('Anführer') || spawn.name.includes('Leader');
    const isGuard = spawn.name.includes('Wächter') || spawn.name.includes('Guard');

    let modelUrl = 'models/enemy_raider.vrm';
    let targetHeight = 1.72;
    let bodyWidthScale = 1.0;
    let outfitStyle: MedievalOutfitStyle = 'shadow_scout';
    let topColorHex: number | undefined;
    let bottomColorHex: number | undefined;
    let accentColorHex: number | undefined;
    let hairTintHex: number | undefined;
    let clothingTintHex: number | undefined;
    let maxHp = 100;
    let attackDamage = 11;
    let moveSpeed = 4.25;
    let attackRange = 2.45;

    if (isBoss) {
      modelUrl = 'models/npc_male.vrm';
      targetHeight = 2.14;
      bodyWidthScale = 1.18;
      outfitStyle = 'bandit_armored_captain';
      clothingTintHex = 0x581028;
      topColorHex = 0x261428;
      bottomColorHex = 0x18131d;
      accentColorHex = 0x7c1d3d;
      hairTintHex = 0x1c1228;
      maxHp = 650;
      attackDamage = 17;
      moveSpeed = 4.45;
      attackRange = 3.2;
    } else if (isBandit && archetype) {
      switch (archetype) {
        case 'axe_brute':
          modelUrl = 'models/npc_male.vrm';
          targetHeight = 1.98;
          bodyWidthScale = 1.15;
          outfitStyle = 'bandit_axe_brute';
          topColorHex = 0x3b2c22;
          bottomColorHex = 0x26201c;
          accentColorHex = 0x5c3a21;
          clothingTintHex = 0x3b2c22;
          hairTintHex = 0x2c1e16;
          maxHp = 118;
          attackDamage = 20;
          moveSpeed = 3.45;
          attackRange = 2.65;
          break;
        case 'dagger_skirmisher':
          modelUrl = 'models/enemy_raider.vrm';
          targetHeight = 1.66;
          bodyWidthScale = 0.94;
          outfitStyle = 'bandit_dagger_skirmisher';
          topColorHex = 0x24282b;
          bottomColorHex = 0x1a1c1f;
          accentColorHex = 0x582c2c;
          clothingTintHex = 0x24282b;
          hairTintHex = 0x1b1a20;
          maxHp = 78;
          attackDamage = 14;
          moveSpeed = 4.45;
          attackRange = 2.15;
          break;
        case 'armored_captain':
          modelUrl = 'models/npc_male.vrm';
          targetHeight = 1.94;
          bodyWidthScale = 1.12;
          outfitStyle = 'bandit_armored_captain';
          topColorHex = 0x2a2328;
          bottomColorHex = 0x1f1d24;
          accentColorHex = 0x6b2128;
          clothingTintHex = 0x2a2328;
          hairTintHex = 0x221d26;
          maxHp = 148;
          attackDamage = 22;
          moveSpeed = 3.8;
          attackRange = 2.6;
          break;
        case 'spear_scout':
          modelUrl = 'models/npc_female.vrm';
          targetHeight = 1.74;
          bodyWidthScale = 0.98;
          outfitStyle = 'bandit_spear_scout';
          topColorHex = 0x2f3b2c;
          bottomColorHex = 0x242922;
          accentColorHex = 0x63482e;
          clothingTintHex = 0x2f3b2c;
          hairTintHex = 0x3b291d;
          maxHp = 88;
          attackDamage = 16;
          moveSpeed = 4.0;
          attackRange = 2.95;
          break;
      }
    } else if (spawn.zone === 'citadel') {
      modelUrl = 'models/npc_male.vrm';
      targetHeight = 1.92;
      bodyWidthScale = 1.1;
      outfitStyle = 'bandit_armored_captain';
      clothingTintHex = 0x2e1f3a;
      topColorHex = 0x281e34;
      bottomColorHex = 0x1c1824;
      accentColorHex = 0x5c2448;
      maxHp = 185;
      attackDamage = 15;
      moveSpeed = 4.25;
      attackRange = 2.6;
    } else {
      targetHeight = isLeader ? 1.88 : isGuard ? 1.82 : 1.72;
      bodyWidthScale = isLeader ? 1.09 : isGuard ? 1.06 : 0.99 + (index % 3) * 0.03;
      outfitStyle = 'shadow_scout';
      clothingTintHex = isLeader ? 0x4c1d28 : isGuard ? 0x332046 : 0x272a36;
      topColorHex = isLeader ? 0x461c26 : 0x292d38;
      bottomColorHex = 0x1a1c22;
      accentColorHex = isLeader ? 0x6d2b32 : 0x423354;
      maxHp = isLeader ? 165 : isGuard ? 135 : 100;
      attackDamage = isLeader ? 14 : 11;
      moveSpeed = 4.25;
      attackRange = 2.45;
    }

    const level = isBoss ? 12 : isBandit ? (isBanditBoss ? 2 : 1) : spawn.zone === 'citadel' ? 9 : isLeader ? 6 : isGuard ? 4 : 3;
    const maxStagger = isBoss ? 220 : isBanditBoss || isLeader ? 80 : 60;

    const group = new THREE.Group();
    group.position.copy(spawn.position);
    group.visible = false;

    // Klarer Telegraph-Warnring am Boden beim Ausholen (beim Boss für AoE dynamisch skalierbar)
    const telegraphMat = new THREE.MeshBasicMaterial({
      color: isBoss ? new THREE.Color(1.85, 0.24, 0.75) : new THREE.Color(2.1, 0.28, 0.34),
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const telegraphRing = new THREE.Mesh(new THREE.RingGeometry(0.86, 1.0, 32), telegraphMat);
    telegraphRing.rotation.x = -Math.PI / 2;
    telegraphRing.position.y = 0.07;
    group.add(telegraphRing);

    const entity: EnemyEntity = {
      id,
      name: spawn.name,
      zone: spawn.zone,
      archetype,
      attackRange,
      moveSpeed,
      attackDamage,
      level,
      isBoss,
      bossPhase: 1,
      aoeCooldown: isBoss ? 5.0 : 999,
      isAoeAttack: false,
      animAccum: Math.random() * 0.05,
      group,
      position: spawn.position.clone(),
      velocity: new THREE.Vector3(),
      homePosition: spawn.position.clone(),
      patrolTarget: spawn.position.clone(),
      patrolRadius: spawn.patrolRadius,
      yaw: spawn.zone === 'citadel' ? 0 : Math.random() * Math.PI * 2,
      hp: maxHp,
      maxHp,
      stagger: 0,
      maxStagger,
      brokenTimer: 0,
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

    let loadStarted = false;
    entity.ensureLoaded = () => {
      if (loadStarted) return;
      loadStarted = true;
      void loadVRMCharacterFromUrl(modelUrl, {
        targetHeight,
        bodyWidthScale,
        outfitStyle,
        topColorHex,
        bottomColorHex,
        accentColorHex,
        athleticBuild: isBoss,
        rimRole: isBoss ? 'boss' : 'enemy',
        clothingTintHex,
        hairTintHex,
      })
        .then((rig) => {
          if (!rig) return;
          entity.vrmRig = rig;
          rig.setShadowCasting(false);
          group.add(rig.wrapper);

          const bladeMat = createAnimeToonMaterial({
            color: isBoss ? 0x3b1c54 : archetype === 'spear_scout' || archetype === 'axe_brute' ? 0x5d626e : 0x6b707d,
            emissive: isBoss ? 0x581c87 : 0x000000,
            emissiveIntensity: isBoss ? 0.55 : 0,
            roughness: 0.36,
            rimColor: isBoss ? 0xf0abfc : 0xffe4e6,
            rimStrength: isBoss ? 0.72 : 0.42,
          });
          const hiltMat = createAnimeToonMaterial({ color: isBoss ? 0x2a1420 : 0x3b281c, roughness: 0.82 });
          const outlineMat = createOutlineMaterial(0x160f19);
          const isVRM0 = rig.vrm.meta?.metaVersion === '0';

          const mountHandWeapon = (weapon: THREE.Group, leftHand = false, scale = 1.0) => {
            weapon.position.set(leftHand ? (isVRM0 ? -0.04 : 0.04) : isVRM0 ? 0.04 : -0.04, -0.01, 0.01);
            weapon.rotation.set(isVRM0 ? -Math.PI * 0.5 : Math.PI * 0.5, 0, 0);
            if (scale !== 1.0) weapon.scale.setScalar(scale);
            if (leftHand) rig.attachToLeftHand(weapon);
            else rig.attachToRightHand(weapon);
          };

          if (archetype === 'axe_brute') {
            mountHandWeapon(this.buildBanditBattleAxe(bladeMat, hiltMat, outlineMat), false, 1.08);
          } else if (archetype === 'dagger_skirmisher') {
            mountHandWeapon(this.buildBanditDagger(bladeMat, hiltMat, outlineMat), false, 1.0);
            mountHandWeapon(this.buildBanditDagger(bladeMat, hiltMat, outlineMat), true, 0.96);
          } else if (archetype === 'armored_captain' || isBoss) {
            mountHandWeapon(this.buildBanditBroadsword(bladeMat, hiltMat, outlineMat), false, isBoss ? 1.24 : 1.04);
          } else if (archetype === 'spear_scout') {
            mountHandWeapon(this.buildBanditSpear(bladeMat, hiltMat, outlineMat), false, 1.0);
          } else {
            const weapon = new THREE.Group();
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
                { y: 0.55, rx: 0.046, rz: 0.011, oz: 0.025 },
                { y: 0.92, rx: 0.036, rz: 0.009, oz: 0.075 },
                { y: 1.12, rx: 0.004, rz: 0.003, oz: 0.11 },
              ],
              6
            );
            const saber = new THREE.Mesh(saberGeo, bladeMat);
            const saberOut = new THREE.Mesh(saberGeo, outlineMat);
            saberOut.scale.setScalar(1.045);
            saber.add(saberOut);
            weapon.add(saber);
            mountHandWeapon(weapon, false, 1.0);
          }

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
    };

    return entity;
  }

  public getActiveBossHUD(playerPos: THREE.Vector3): BossHUDInfo | null {
    const boss = this.enemies.find((e) => e.isBoss && e.state !== 'dead');
    if (!boss) return null;
    const dist = boss.position.distanceTo(playerPos);
    const onRoyalCourtyard =
      Math.hypot(playerPos.x - this.citadelCenter.x, playerPos.z - this.citadelCenter.z) < 42 && playerPos.y > 14.5;
    if (dist > 46 && !onRoyalCourtyard) return null;

    return {
      name: boss.name,
      title:
        boss.brokenTimer > 0
          ? t('boss_title_broken')
          : boss.bossPhase === 2
            ? t('boss_title_phase2')
            : t('boss_title_phase1'),
      level: boss.level,
      hp: Math.ceil(boss.hp),
      maxHp: boss.maxHp,
      stagger: Math.round(boss.stagger),
      maxStagger: boss.maxStagger,
      isBroken: boss.brokenTimer > 0,
      phase: boss.bossPhase,
      isTelegraphing: boss.state === 'windup',
    };
  }

  // -------------------------------------------------------------------------
  // Auto-Aim, Hinterhalt & Gemeinsame Treffer-Verarbeitung
  // -------------------------------------------------------------------------

  public findAutoAimTarget(playerPos: THREE.Vector3, maxRange = 5.6): EnemyEntity | null {
    let closest: EnemyEntity | null = null;
    let bestDistSq = maxRange * maxRange;

    for (const enemy of this.enemies) {
      if (enemy.state === 'dead') continue;
      if (Math.abs(enemy.position.y - playerPos.y) > 3.0) continue;
      const dSq = playerPos.distanceToSquared(enemy.position);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        closest = enemy;
      }
    }
    return closest;
  }

  public checkShadowAmbushLanding(landingPos: THREE.Vector3): EnemyEntity | null {
    let best: EnemyEntity | null = null;
    let bestDist = 5.4;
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

  private applyDamageToEnemy(
    enemy: EnemyEntity,
    rawDamage: number,
    knockDir: THREE.Vector3,
    knockStrength: number,
    isCrit: boolean,
    isAmbush: boolean,
    isSkill: boolean,
    staggerDuration: number,
    staggerDamage = 18
  ): PlayerHitEvent {
    const breakMult = enemy.brokenTimer > 0 ? 1.5 : 1.0;
    const finalDamage = Math.round(rawDamage * breakMult);
    enemy.hp = Math.max(0, enemy.hp - finalDamage);
    enemy.hitFlashTimer = 0.18;

    const bossKnockResist = enemy.isBoss ? (enemy.brokenTimer > 0 ? 0.65 : 0.35) : 1.0;
    enemy.velocity.x += knockDir.x * knockStrength * bossKnockResist;
    enemy.velocity.z += knockDir.z * knockStrength * bossKnockResist;

    const hitPos = enemy.position.clone().add(new THREE.Vector3(0, enemy.isBoss ? 1.65 : 1.35, 0));
    const killed = enemy.hp <= 0;

    if (killed) {
      enemy.state = 'dead';
      enemy.stagger = 0;
      enemy.brokenTimer = 0;
      enemy.respawnTimer = enemy.isBoss ? 240.0 : 16.0;
      enemy.group.visible = false;
      this.spawnShadowBurst(hitPos, enemy.isBoss ? 44 : 22, true, true);
      this.spawnShockwave(enemy.position.clone().setY(enemy.position.y + 0.12), enemy.isBoss ? 6.5 : 2.8, 0x7c3aed);
    } else {
      let triggeredBreak = false;
      if (enemy.brokenTimer <= 0) {
        enemy.stagger = Math.min(enemy.maxStagger, enemy.stagger + staggerDamage);
        if (enemy.stagger >= enemy.maxStagger) {
          triggeredBreak = true;
          enemy.brokenTimer = enemy.isBoss ? 3.6 : 2.2;
          enemy.isAoeAttack = false;
          enemy.state = 'stagger';
          enemy.stateTimer = enemy.brokenTimer;
          (enemy.telegraphRing.material as THREE.MeshBasicMaterial).opacity = 0;
          this.spawnShadowBurst(hitPos, enemy.isBoss ? 34 : 16, true, true);
          this.spawnShockwave(enemy.position.clone().setY(enemy.position.y + 0.14), enemy.isBoss ? 5.6 : 2.6, 0xfbbf24);
        }
      }

      // Boss Phase-2-Übergang bei <= 55% HP!
      if (!triggeredBreak && enemy.isBoss && enemy.bossPhase === 1 && enemy.hp <= enemy.maxHp * 0.55) {
        enemy.bossPhase = 2;
        enemy.aoeCooldown = 1.4;
        enemy.state = 'recover';
        enemy.stateTimer = 0.45;
        this.spawnShadowBurst(hitPos, 36, true, true);
        this.spawnShockwave(enemy.position.clone().setY(enemy.position.y + 0.14), 6.8, 0xc026d3);
      } else if (!triggeredBreak) {
        // Boss wird während AoE-Windup nicht unterbrochen, außer beim Break
        const canStagger = !enemy.isBoss || (!enemy.isAoeAttack && enemy.state !== 'attack');
        if (canStagger && staggerDuration > 0) {
          enemy.state = 'stagger';
          enemy.stateTimer = enemy.isBoss ? staggerDuration * 0.45 : staggerDuration;
          (enemy.telegraphRing.material as THREE.MeshBasicMaterial).opacity = 0;
        }
      }
      this.spawnSlashSparks(hitPos, isAmbush || isSkill || triggeredBreak ? 22 : 12, isAmbush || isSkill || triggeredBreak);
    }

    return {
      enemyId: enemy.id,
      enemyName: enemy.name,
      zone: enemy.zone,
      isBoss: enemy.isBoss,
      worldPosition: hitPos,
      damage: finalDamage,
      isCrit: isCrit || enemy.brokenTimer > 0,
      isAmbush,
      isSkill,
      killed,
    };
  }

  // -------------------------------------------------------------------------
  // 1. 3-Hit-Klingen-Kombo (Linksklick)
  // -------------------------------------------------------------------------

  public executePlayerAttackHit(
    playerPos: THREE.Vector3,
    playerYaw: number,
    comboStep: number,
    attackPower: number,
    hasAmbushBuff: boolean
  ): PlayerHitEvent[] {
    const events: PlayerHitEvent[] = [];
    const forward = new THREE.Vector3(Math.sin(playerYaw), 0, Math.cos(playerYaw));
    const reach = comboStep === 3 ? 4.1 : 3.45;
    const minDot = comboStep === 3 ? -1.0 : 0.05;
    const mult = comboStep === 1 ? 1.0 : comboStep === 2 ? 1.3 : 2.05;

    for (const enemy of this.enemies) {
      if (enemy.state === 'dead') continue;

      const toEnemy = this.tmpVec.subVectors(enemy.position, playerPos);
      const horizontalDist = Math.hypot(toEnemy.x, toEnemy.z);
      if (horizontalDist > reach || Math.abs(toEnemy.y) > 2.6) continue;

      const dir = this.tmpDir.set(toEnemy.x, 0, toEnemy.z);
      if (dir.lengthSq() > 0.0001) dir.normalize();
      if (horizontalDist > 0.78 && forward.dot(dir) < minDot) continue;

      const variance = 0.92 + Math.random() * 0.16;
      const isCrit = comboStep === 3 || hasAmbushBuff || Math.random() < 0.18;
      let damage = Math.round(attackPower * mult * variance * (isCrit && !hasAmbushBuff ? 1.28 : 1.0));
      if (hasAmbushBuff) {
        damage = Math.round(damage * 2.1);
      }

      const knockStrength = comboStep === 3 || hasAmbushBuff ? 9.2 : 5.0;
      const staggerDmg = (comboStep === 3 ? 28 : 16) + (hasAmbushBuff ? 16 : 0);
      events.push(
        this.applyDamageToEnemy(
          enemy,
          damage,
          dir,
          knockStrength,
          isCrit,
          hasAmbushBuff,
          false,
          comboStep === 3 ? 0.52 : 0.32,
          staggerDmg
        )
      );
    }

    if (this.barricade && !this.barricade.destroyed) {
      const bDist = Math.hypot(this.barricade.position.x - playerPos.x, this.barricade.position.z - playerPos.z);
      if (bDist <= reach + 2.8) {
        const bDmg = Math.round(attackPower * mult);
        const destroyed = this.barricade.takeDamage(bDmg);
        const hitPos = this.barricade.position.clone().setY(playerPos.y + 1.15);
        this.spawnSlashSparks(hitPos, destroyed ? 26 : 14, false);
        if (destroyed) {
          this.spawnShockwave(hitPos.clone().setY(this.barricade.position.y), 5.6, 0xb59b78);
        }
        this.onBarricadeDamaged?.(bDmg, destroyed, hitPos);
      }
    }

    if (comboStep === 3) {
      this.spawnShockwave(
        playerPos.clone().addScaledVector(forward, 1.35).setY(playerPos.y + 0.12),
        3.2,
        hasAmbushBuff ? 0x9333ea : 0xe2e8f0
      );
    }

    return events;
  }

  // -------------------------------------------------------------------------
  // 2. [Q] Schattenwelle — Fliegende dunkelviolette Energie-Sichel (28m Range!)
  // -------------------------------------------------------------------------

  private createHorizontalCrescentGeo(innerR: number, outerR: number, arcRad: number, segs = 22): THREE.BufferGeometry {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const theta = (t - 0.5) * arcRad;
      const sinT = Math.sin(t * Math.PI);
      const rIn = THREE.MathUtils.lerp(outerR, innerR, sinT);
      const sx = Math.sin(theta);
      const sz = Math.cos(theta);
      positions.push(sx * outerR, 0, sz * outerR);
      positions.push(sx * rIn, 0, sz * rIn);
      uvs.push(t, 1, t, 0);
      if (i < segs) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  public spawnSkillQ_ShadowWave(
    playerPos: THREE.Vector3,
    playerYaw: number,
    attackPower: number,
    hasAmbushBuff: boolean
  ): void {
    const forward = new THREE.Vector3(Math.sin(playerYaw), 0, Math.cos(playerYaw));
    const spawnPos = playerPos.clone().addScaledVector(forward, 1.3);
    spawnPos.y += 1.15;

    const group = new THREE.Group();
    group.position.copy(spawnPos);
    group.rotation.y = playerYaw;

    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0x12061f,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x8b2cf5,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xf5edff,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const wakeMesh = new THREE.Mesh(this.createHorizontalCrescentGeo(0.65, 1.95, 1.8), wakeMat);
    wakeMesh.position.y = -0.04;
    const outerMesh = new THREE.Mesh(this.createHorizontalCrescentGeo(1.08, 2.25, 1.95), outerMat);
    const coreMesh = new THREE.Mesh(this.createHorizontalCrescentGeo(1.66, 2.12, 1.72), coreMat);
    coreMesh.position.y = 0.03;

    group.add(wakeMesh, outerMesh, coreMesh);
    this.scene.add(group);

    this.projectiles.push({
      group,
      outerMat,
      coreMat,
      wakeMat,
      position: spawnPos,
      direction: forward.clone(),
      speed: 34.0,
      traveled: 0,
      maxRange: 28.0,
      age: 0,
      lifetime: 0.86,
      attackPower,
      hasAmbushBuff,
      hitEnemyIds: new Set<string>(),
      trailAccum: 0,
    });

    this.spawnShadowBurst(spawnPos, 20, true, true);
  }

  public updateProjectiles(
    worldDt: number,
    colliders: BoxCollider[],
    getGroundHeight: (x: number, z: number) => number
  ): PlayerHitEvent[] {
    const events: PlayerHitEvent[] = [];
    if (worldDt <= 0 || this.projectiles.length === 0) return events;

    const removeProjectile = (idx: number) => {
      const p = this.projectiles[idx];
      this.scene.remove(p.group);
      p.group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
      p.outerMat.dispose();
      p.coreMat.dispose();
      p.wakeMat.dispose();
      this.projectiles.splice(idx, 1);
    };

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      const prevX = proj.position.x;
      const prevZ = proj.position.z;
      const stepDist = proj.speed * worldDt;
      const nextX = prevX + proj.direction.x * stepDist;
      const nextZ = prevZ + proj.direction.z * stepDist;

      proj.position.x = nextX;
      proj.position.z = nextZ;
      const gy = getGroundHeight(nextX, nextZ);
      proj.position.y = Math.max(gy + 1.12, THREE.MathUtils.lerp(proj.position.y, gy + 1.15, Math.min(1, worldDt * 12)));
      proj.traveled += stepDist;
      proj.age += worldDt;
      proj.group.position.copy(proj.position);

      // Wald- & Felsverhau mit Schattenwelle treffen / zerschmettern
      let hitBarricade = false;
      if (this.barricade && !this.barricade.destroyed) {
        const bc = this.barricade.collider;
        const bHit =
          (nextX > bc.minX - 0.8 && nextX < bc.maxX + 0.8 && nextZ > bc.minZ - 0.8 && nextZ < bc.maxZ + 0.8) ||
          Math.hypot(nextX - this.barricade.position.x, nextZ - this.barricade.position.z) < 4.2;
        if (bHit) {
          hitBarricade = true;
          const bDmg = Math.round(proj.attackPower * 2.6);
          const destroyed = this.barricade.takeDamage(bDmg);
          this.spawnSlashSparks(proj.position, destroyed ? 32 : 18, false);
          this.spawnShockwave(proj.position.clone().setY(gy + 0.18), destroyed ? 6.2 : 3.2, 0xb59b78);
          this.onBarricadeDamaged?.(bDmg, destroyed, proj.position.clone());
        }
      }

      // Solide Wand-/Gebäude-Kollision prüfen
      let hitWall = hitBarricade;
      if (!hitWall) {
        for (const c of colliders) {
          if (c.disabled) continue;
          if (proj.position.y >= c.maxY - 0.15 || proj.position.y + 0.4 <= c.minY) continue;
          if (nextX > c.minX - 0.45 && nextX < c.maxX + 0.45 && nextZ > c.minZ - 0.45 && nextZ < c.maxZ + 0.45) {
            hitWall = true;
            break;
          }
        }
      }

      // Gegner entlang der Flugstrecke durchschneiden (Segment-Distanz <= 2.35m)
      const segX = nextX - prevX;
      const segZ = nextZ - prevZ;
      const segLenSq = segX * segX + segZ * segZ;
      for (const enemy of this.enemies) {
        if (enemy.state === 'dead' || proj.hitEnemyIds.has(enemy.id)) continue;
        let tClosest = 0;
        if (segLenSq > 0.00001) {
          tClosest = THREE.MathUtils.clamp(((enemy.position.x - prevX) * segX + (enemy.position.z - prevZ) * segZ) / segLenSq, 0, 1);
        }
        const closestX = prevX + segX * tClosest;
        const closestZ = prevZ + segZ * tClosest;
        const segDist = Math.hypot(enemy.position.x - closestX, enemy.position.z - closestZ);
        if (segDist <= 2.35 && Math.abs(enemy.position.y + 1.0 - proj.position.y) <= 2.6) {
          proj.hitEnemyIds.add(enemy.id);
          const variance = 0.94 + Math.random() * 0.14;
          let damage = Math.round(proj.attackPower * 2.35 * variance);
          if (proj.hasAmbushBuff) damage = Math.round(damage * 1.85);
          events.push(
            this.applyDamageToEnemy(enemy, damage, proj.direction, 9.5, true, proj.hasAmbushBuff, true, 0.55, 42)
          );
        }
      }

      proj.trailAccum += worldDt;
      if (proj.trailAccum >= 0.035) {
        proj.trailAccum = 0;
        this.spawnShadowBurst(proj.position, 4, true, false);
      }

      const lifeT = Math.max(proj.age / proj.lifetime, proj.traveled / proj.maxRange);
      if (lifeT > 0.75) {
        const fade = THREE.MathUtils.clamp((1 - lifeT) / 0.25, 0, 1);
        proj.outerMat.opacity = 0.88 * fade;
        proj.coreMat.opacity = 0.95 * fade;
        proj.wakeMat.opacity = 0.72 * fade;
      }

      if (hitWall || proj.traveled >= proj.maxRange || proj.age >= proj.lifetime) {
        if (hitWall) {
          this.spawnShadowBurst(proj.position, 14, true, false);
          this.spawnShockwave(proj.position.clone().setY(gy + 0.14), 2.8, 0x9333ea);
        }
        removeProjectile(i);
      }
    }

    return events;
  }

  // -------------------------------------------------------------------------
  // 3. [E] Schattenvorstoß (Phantom Lunge — Durchbruch-Dash + Dunkle Nachbilder!)
  // -------------------------------------------------------------------------

  public executeSkillE_PhantomLunge(
    startPos: THREE.Vector3,
    endPos: THREE.Vector3,
    playerYaw: number,
    attackPower: number,
    hasAmbushBuff: boolean
  ): PlayerHitEvent[] {
    const events: PlayerHitEvent[] = [];

    // 3 dunkle Schatten-Nachbilder entlang der Dash-Linie spawnen
    for (let i = 0; i < 3; i++) {
      const t = i / 3;
      const pos = new THREE.Vector3().lerpVectors(startPos, endPos, t);
      this.spawnPhantomAfterimage(pos, playerYaw, 0.42 - i * 0.06);
    }

    this.spawnShadowBurst(startPos.clone().add(new THREE.Vector3(0, 0.9, 0)), 14, true, true);
    this.spawnShadowBurst(endPos.clone().add(new THREE.Vector3(0, 0.9, 0)), 18, true, true);
    this.spawnShockwave(endPos.clone().setY(endPos.y + 0.14), 3.4, 0xa855f7);

    this.tmpSeg.subVectors(endPos, startPos).setY(0);
    const segLenSq = Math.max(0.01, this.tmpSeg.lengthSq());
    const dashDir = this.tmpSeg.clone().normalize();
    const hitWidth = 2.45;

    for (const enemy of this.enemies) {
      if (enemy.state === 'dead') continue;
      if (Math.abs(enemy.position.y - endPos.y) > 2.8) continue;

      this.tmpToEnemy.subVectors(enemy.position, startPos).setY(0);
      const projT = THREE.MathUtils.clamp(this.tmpToEnemy.dot(this.tmpSeg) / segLenSq, 0, 1);
      const closestX = startPos.x + this.tmpSeg.x * projT;
      const closestZ = startPos.z + this.tmpSeg.z * projT;
      const distToSeg = Math.hypot(enemy.position.x - closestX, enemy.position.z - closestZ);

      if (distToSeg <= hitWidth) {
        const variance = 0.95 + Math.random() * 0.14;
        let damage = Math.round(attackPower * 2.65 * variance);
        if (hasAmbushBuff) damage = Math.round(damage * 1.75);

        events.push(this.applyDamageToEnemy(enemy, damage, dashDir, 7.6, true, hasAmbushBuff, true, 0.58, 38));
      }
    }

    if (this.barricade && !this.barricade.destroyed) {
      this.tmpToEnemy.subVectors(this.barricade.position, startPos).setY(0);
      const projT = THREE.MathUtils.clamp(this.tmpToEnemy.dot(this.tmpSeg) / segLenSq, 0, 1);
      const cx = startPos.x + this.tmpSeg.x * projT;
      const cz = startPos.z + this.tmpSeg.z * projT;
      if (Math.hypot(this.barricade.position.x - cx, this.barricade.position.z - cz) <= 4.4) {
        const bDmg = Math.round(attackPower * 2.5);
        const destroyed = this.barricade.takeDamage(bDmg);
        const hitPos = this.barricade.position.clone().setY(endPos.y + 1.15);
        this.spawnSlashSparks(hitPos, destroyed ? 28 : 16, false);
        this.onBarricadeDamaged?.(bDmg, destroyed, hitPos);
      }
    }

    return events;
  }

  public spawnSprintAfterimage(pos: THREE.Vector3, yaw: number): void {
    this.spawnPhantomAfterimage(pos, yaw, 0.34);
  }

  private spawnPhantomAfterimage(pos: THREE.Vector3, yaw: number, lifetime: number): void {
    const group = new THREE.Group();
    group.position.copy(pos);
    group.rotation.y = yaw;

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0x3b0764,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const edgeMat = new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const torso = new THREE.Mesh(
      createSculptedProfileGeometry(
        [
          { y: 0.08, rx: 0.24, rz: 0.18 },
          { y: 0.92, rx: 0.18, rz: 0.14 },
          { y: 1.44, rx: 0.26, rz: 0.16 },
          { y: 1.62, rx: 0.11, rz: 0.11 },
          { y: 1.84, rx: 0.14, rz: 0.14 },
        ],
        8
      ),
      coreMat
    );
    const aura = new THREE.Mesh(
      createSculptedProfileGeometry(
        [
          { y: 0.12, rx: 0.3, rz: 0.22 },
          { y: 1.38, rx: 0.32, rz: 0.22 },
          { y: 1.88, rx: 0.17, rz: 0.17 },
        ],
        8
      ),
      edgeMat
    );
    group.add(torso, aura);
    this.scene.add(group);
    this.afterimages.push({ group, materials: [coreMat, edgeMat], age: 0, lifetime });
  }

  // -------------------------------------------------------------------------
  // 4. [R] Ultimate: Domäne der Schatten (Shadow Tempest — Wirbelnder Klingensturm!)
  // -------------------------------------------------------------------------

  public executeSkillR_ShadowTempestTick(
    playerPos: THREE.Vector3,
    attackPower: number,
    tickIndex: number
  ): PlayerHitEvent[] {
    const events: PlayerHitEvent[] = [];
    const radius = 6.9;

    if (tickIndex % 2 === 0) {
      this.spawnShockwave(playerPos.clone().setY(playerPos.y + 0.16), 6.6, tickIndex === 4 ? 0xe879f9 : 0x7c3aed);
    }
    this.spawnShadowBurst(playerPos.clone().add(new THREE.Vector3(0, 1.1, 0)), 18, true, true);

    for (const enemy of this.enemies) {
      if (enemy.state === 'dead') continue;
      const toEnemy = this.tmpVec.subVectors(enemy.position, playerPos);
      const horiz = Math.hypot(toEnemy.x, toEnemy.z);
      if (horiz > radius || Math.abs(toEnemy.y) > 3.2) continue;

      // Beim Abschluss-Tick (tick 4) nach außen schleudern, sonst leicht ins Sturm-Zentrum ziehen!
      const dir = this.tmpDir.set(toEnemy.x, 0, toEnemy.z);
      if (dir.lengthSq() > 0.0001) dir.normalize();
      const knockDir = tickIndex === 4 ? dir : dir.clone().multiplyScalar(-1);
      const knockStrength = tickIndex === 4 ? 10.5 : horiz > 2.2 ? 3.5 : 0.6;

      const mult = tickIndex === 4 ? 1.65 : 1.05;
      const variance = 0.94 + Math.random() * 0.12;
      const damage = Math.round(attackPower * mult * variance);

      events.push(
        this.applyDamageToEnemy(enemy, damage, knockDir, knockStrength, tickIndex === 4, false, true, 0.36, tickIndex === 4 ? 46 : 26)
      );
    }

    if (this.barricade && !this.barricade.destroyed) {
      if (Math.hypot(this.barricade.position.x - playerPos.x, this.barricade.position.z - playerPos.z) <= radius + 2.4) {
        const bDmg = Math.round(attackPower * 1.4);
        const destroyed = this.barricade.takeDamage(bDmg);
        const hitPos = this.barricade.position.clone().setY(playerPos.y + 1.15);
        this.spawnSlashSparks(hitPos, destroyed ? 28 : 14, false);
        this.onBarricadeDamaged?.(bDmg, destroyed, hitPos);
      }
    }

    return events;
  }

  // -------------------------------------------------------------------------
  // Taktische Gegner-KI (Zonen-Grenzen, Mehrphasen-Boss & Distanz-Throttling!)
  // -------------------------------------------------------------------------

  public updateEnemies(
    worldDt: number,
    worldElapsed: number,
    playerPos: THREE.Vector3,
    colliders: BoxCollider[],
    getGroundHeight: (x: number, z: number) => number,
    onPlayerDamaged: (damage: number, knockDir: THREE.Vector3) => void,
    frustum?: THREE.Frustum
  ): void {
    const maxVisDist = 35;
    let animatedEnemies = 0;

    for (const enemy of this.enemies) {
      if (enemy.state === 'dead') {
        enemy.respawnTimer -= worldDt;
        if (enemy.respawnTimer <= 0) {
          enemy.hp = enemy.maxHp;
          enemy.stagger = 0;
          enemy.brokenTimer = 0;
          enemy.bossPhase = 1;
          enemy.isAoeAttack = false;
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

      if (enemy.brokenTimer > 0) {
        enemy.brokenTimer = Math.max(0, enemy.brokenTimer - worldDt);
        const breakDur = enemy.isBoss ? 3.6 : 2.2;
        enemy.stagger = enemy.maxStagger * (enemy.brokenTimer / breakDur);
      } else if (enemy.stagger > 0 && enemy.state !== 'windup' && enemy.state !== 'attack') {
        enemy.stagger = Math.max(0, enemy.stagger - worldDt * (enemy.isBoss ? 3.5 : 5.0));
      }

      if (enemy.hitFlashTimer > 0) {
        enemy.hitFlashTimer = Math.max(0, enemy.hitFlashTimer - worldDt);
        const flashMix = enemy.hitFlashTimer / 0.18;
        enemy.flashMaterials.forEach((mat, i) => {
          if (mat.color && enemy.baseColors[i]) {
            mat.color.copy(enemy.baseColors[i]).lerp(this.tmpHitFlashColor, flashMix * 0.78);
          }
        });
      }

      if (enemy.isBoss && enemy.aoeCooldown > 0) {
        enemy.aoeCooldown = Math.max(0, enemy.aoeCooldown - worldDt);
      }

      const toPlayer = this.tmpVec.subVectors(playerPos, enemy.position);
      const distToPlayer = Math.hypot(toPlayer.x, toPlayer.z);
      const visCap = enemy.isBoss ? 55 : maxVisDist;
      if (distToPlayer > visCap && enemy.state === 'patrol' && !enemy.isBoss) {
        enemy.group.visible = false;
        continue;
      }
      if (distToPlayer <= visCap + 6) {
        enemy.ensureLoaded?.();
      }
      const distFromHome = enemy.position.distanceTo(enemy.homePosition);

      const playerInZone =
        enemy.zone === 'citadel'
          ? Math.hypot(playerPos.x - this.citadelCenter.x, playerPos.z - this.citadelCenter.z) < 42 && playerPos.y > 16.5
          : enemy.zone === 'bandits'
            ? distToPlayer < 26.0
            : playerPos.z > 400 && playerPos.z < 545;
      const aggroRadius = enemy.isBoss ? 24.0 : enemy.zone === 'citadel' ? 18.0 : enemy.zone === 'bandits' ? 14.5 : 16.0;
      const leashRadius = enemy.isBoss ? 34.0 : enemy.zone === 'bandits' ? 28.0 : 30.0;
      const attackRange = enemy.isBoss ? 3.2 : (enemy.attackRange ?? 2.45);
      const strafeEnterRange = enemy.isBoss ? 6.4 : 5.4;

      let moveSpeed = 0;
      const moveDir = this.tmpMoveDir.set(0, 0, 0);
      const telegraphMat = enemy.telegraphRing.material as THREE.MeshBasicMaterial;
      let facePlayerDirectly = false;
      let enemyPose: 'normal' | 'windup' | 'attack' | 'stagger' = 'normal';
      let enemyPoseProgress = 0;

      switch (enemy.state) {
        case 'patrol': {
          telegraphMat.opacity = 0;
          enemy.isAoeAttack = false;
          if (distToPlayer < aggroRadius && playerInZone) {
            enemy.state = 'chase';
            break;
          }

          enemy.stateTimer -= worldDt;
          const toTarget = this.tmpDir.subVectors(enemy.patrolTarget, enemy.position).setY(0);
          if (toTarget.length() > 0.6) {
            toTarget.normalize();
            moveDir.copy(toTarget);
            moveSpeed = enemy.isBoss ? 2.2 : 2.05;
          } else if (enemy.stateTimer <= 0) {
            const ang = Math.random() * Math.PI * 2;
            const r = Math.random() * enemy.patrolRadius;
            enemy.patrolTarget.set(
              enemy.homePosition.x + Math.cos(ang) * r,
              enemy.homePosition.y,
              enemy.homePosition.z + Math.sin(ang) * r
            );
            enemy.stateTimer = 2.2 + Math.random() * 2.4;
          }
          break;
        }

        case 'chase': {
          telegraphMat.opacity = 0;
          if (distToPlayer > leashRadius || distFromHome > leashRadius || !playerInZone) {
            enemy.state = 'patrol';
            enemy.patrolTarget.copy(enemy.homePosition);
            break;
          }
          // Boss AoE-Schatten-Nova wenn bereit & Spieler in Reichweite!
          if (enemy.isBoss && enemy.aoeCooldown <= 0 && distToPlayer <= 7.2) {
            enemy.state = 'windup';
            enemy.isAoeAttack = true;
            enemy.stateTimer = enemy.bossPhase === 2 ? 0.95 : 1.15;
            enemy.hasDealtAttackHit = false;
            break;
          }
          if (distToPlayer <= attackRange) {
            enemy.state = 'windup';
            enemy.isAoeAttack = false;
            enemy.stateTimer = enemy.isBoss && enemy.bossPhase === 2 ? 0.52 : 0.66;
            enemy.hasDealtAttackHit = false;
            break;
          }
          if (distToPlayer <= strafeEnterRange && Math.random() < worldDt * 1.35) {
            enemy.state = 'strafe';
            enemy.stateTimer = enemy.isBoss ? 0.95 + Math.random() * 0.8 : 1.2 + Math.random() * 1.1;
            if (Math.random() < 0.35) enemy.strafeDir = enemy.strafeDir === 1 ? -1 : 1;
            break;
          }
          moveDir.set(toPlayer.x, 0, toPlayer.z).normalize();
          moveSpeed = enemy.isBoss
            ? enemy.bossPhase === 2
              ? 5.1
              : 4.45
            : (enemy.moveSpeed ?? (enemy.zone === 'bandits' ? 3.8 : 4.25));
          break;
        }

        case 'strafe': {
          telegraphMat.opacity = 0;
          facePlayerDirectly = true;
          enemy.stateTimer -= worldDt;

          if (distToPlayer > aggroRadius * 1.15 || !playerInZone) {
            enemy.state = 'patrol';
            break;
          }

          const radial = this.tmpRadial.set(toPlayer.x, 0, toPlayer.z).normalize();
          const tangent = this.tmpTangent.set(-radial.z * enemy.strafeDir, 0, radial.x * enemy.strafeDir);

          const radialPull = distToPlayer > 4.6 ? 0.42 : distToPlayer < 3.2 ? -0.45 : 0.05;
          moveDir.copy(tangent).addScaledVector(radial, radialPull).normalize();
          moveSpeed = enemy.isBoss ? 3.1 : 2.65;

          if (enemy.stateTimer <= 0) {
            if (enemy.isBoss && enemy.aoeCooldown <= 0 && distToPlayer <= 7.2) {
              enemy.state = 'windup';
              enemy.isAoeAttack = true;
              enemy.stateTimer = enemy.bossPhase === 2 ? 0.95 : 1.15;
              enemy.hasDealtAttackHit = false;
            } else if (distToPlayer <= attackRange + 0.6) {
              enemy.state = 'windup';
              enemy.isAoeAttack = false;
              enemy.stateTimer = enemy.isBoss && enemy.bossPhase === 2 ? 0.52 : 0.66;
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
          const windupTotal = enemy.isAoeAttack
            ? enemy.bossPhase === 2
              ? 0.95
              : 1.15
            : enemy.isBoss && enemy.bossPhase === 2
              ? 0.52
              : 0.66;
          enemyPoseProgress = 1 - Math.max(0, enemy.stateTimer) / windupTotal;
          telegraphMat.opacity = 0.34 + enemyPoseProgress * 0.62;
          const targetScale = enemy.isAoeAttack ? 1.5 + enemyPoseProgress * 5.0 : 0.95 + enemyPoseProgress * 0.55;
          enemy.telegraphRing.scale.setScalar(targetScale);

          if (enemy.stateTimer <= 0) {
            enemy.state = 'attack';
            enemy.stateTimer = enemy.isAoeAttack ? 0.36 : 0.28;
            this.onEnemyAttackSound?.();
            if (!enemy.isAoeAttack) {
              const lungeDir = this.tmpLungeDir.set(Math.sin(enemy.yaw), 0, Math.cos(enemy.yaw));
              enemy.velocity.addScaledVector(lungeDir, enemy.isBoss ? 6.8 : 5.2);
            }
          }
          break;
        }

        case 'attack': {
          enemy.stateTimer -= worldDt;
          enemyPose = 'attack';
          telegraphMat.opacity = Math.max(0, enemy.stateTimer / 0.32) * 0.55;

          if (!enemy.hasDealtAttackHit && enemy.stateTimer < 0.2) {
            enemy.hasDealtAttackHit = true;
            if (enemy.isAoeAttack) {
              // Boss Schatten-Nova Explosion!
              enemy.aoeCooldown = enemy.bossPhase === 2 ? 5.2 : 7.5;
              this.spawnShockwave(enemy.position.clone().setY(enemy.position.y + 0.16), 6.6, 0xc026d3);
              this.spawnShadowBurst(enemy.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 28, true, true);
              if (distToPlayer <= 6.5 && Math.abs(playerPos.y - enemy.position.y) < 2.6) {
                const knock = this.tmpKnockDir.set(toPlayer.x, 0, toPlayer.z);
                if (knock.lengthSq() > 0.001) knock.normalize();
                onPlayerDamaged(enemy.bossPhase === 2 ? 28 : 22, knock);
              }
            } else if (distToPlayer <= (enemy.isBoss ? 3.5 : attackRange + 0.45) && Math.abs(playerPos.y - enemy.position.y) < 2.2) {
              const knock = this.tmpKnockDir.set(toPlayer.x, 0, toPlayer.z);
              if (knock.lengthSq() > 0.001) knock.normalize();
              const dmg = enemy.isBoss
                ? enemy.bossPhase === 2
                  ? 22
                  : 17
                : (enemy.attackDamage ??
                    (enemy.zone === 'citadel'
                      ? 15
                      : enemy.name.includes('Anführer') || enemy.name.includes('Leader')
                        ? 14
                        : 11));
              onPlayerDamaged(dmg, knock);
            }
          }

          if (enemy.stateTimer <= 0) {
            enemy.isAoeAttack = false;
            enemy.state = 'recover';
            enemy.stateTimer = enemy.isBoss ? (enemy.bossPhase === 2 ? 0.55 : 0.78) : 0.8;
          }
          break;
        }

        case 'recover': {
          telegraphMat.opacity = 0;
          enemy.stateTimer -= worldDt;
          if (enemy.stateTimer <= 0) {
            enemy.state = distToPlayer < aggroRadius && playerInZone ? 'strafe' : 'patrol';
            enemy.stateTimer = enemy.isBoss ? 0.8 + Math.random() * 0.7 : 1.0 + Math.random() * 1.1;
          }
          break;
        }

        case 'stagger': {
          telegraphMat.opacity = 0;
          enemyPose = 'stagger';
          enemy.stateTimer -= worldDt;
          if (enemy.stateTimer <= 0) {
            enemy.state = 'strafe';
            enemy.stateTimer = 0.75 + Math.random() * 0.85;
          }
          break;
        }
      }

      // Sanfte gegenseitige Abstoßung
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
      let nextX = enemy.position.x + (moveDir.x * moveSpeed + enemy.velocity.x) * worldDt;
      let nextZ = enemy.position.z + (moveDir.z * moveSpeed + enemy.velocity.z) * worldDt;

      // Zonen-spezifische Grenzen (Späher am Südtor, Wald-Banditen um ihr Lager, Boss & Ritter im Burghof!)
      if (enemy.zone === 'citadel') {
        const dxC = nextX - this.citadelCenter.x;
        const dzC = nextZ - this.citadelCenter.z;
        const rC = Math.hypot(dxC, dzC);
        if (rC > this.bossArenaRadius) {
          nextX = this.citadelCenter.x + (dxC / rC) * this.bossArenaRadius;
          nextZ = this.citadelCenter.z + (dzC / rC) * this.bossArenaRadius;
        }
        nextX = THREE.MathUtils.clamp(nextX, -28.0, 28.0);
        nextZ = THREE.MathUtils.clamp(nextZ, 49.0, 71.5);
      } else if (enemy.zone === 'bandits') {
        nextX = THREE.MathUtils.clamp(nextX, enemy.homePosition.x - 28.0, enemy.homePosition.x + 28.0);
        nextZ = THREE.MathUtils.clamp(nextZ, enemy.homePosition.z - 28.0, enemy.homePosition.z + 28.0);
      } else {
        nextX = THREE.MathUtils.clamp(nextX, -185, 185);
        nextZ = THREE.MathUtils.clamp(nextZ, 406.0, 515.0);
      }

      const prevX = enemy.position.x;
      const prevZ = enemy.position.z;
      const resolved = this.resolveCircleColliders(nextX, enemy.position.y, nextZ, 0.55, colliders);
      enemy.position.x = resolved.x;
      enemy.position.z = resolved.z;
      if (Math.abs(enemy.position.x - prevX) > 0.002 || Math.abs(enemy.position.z - prevZ) > 0.002) {
        enemy.position.y = getGroundHeight(enemy.position.x, enemy.position.z);
      }

      if (facePlayerDirectly) {
        const targetYaw = Math.atan2(toPlayer.x, toPlayer.z);
        enemy.yaw = this.lerpAngle(enemy.yaw, targetYaw, Math.min(1, worldDt * 9));
      } else if (moveSpeed > 0.1) {
        const targetYaw = Math.atan2(moveDir.x, moveDir.z);
        enemy.yaw = this.lerpAngle(enemy.yaw, targetYaw, Math.min(1, worldDt * 9));
      }

      // Frustum- & Distanz-Culling (<= 35m, Boss 55m & im Kamerabild) + max. 4 aktive VRM-Animationen!
      const inFrustum =
        distToPlayer <= visCap &&
        (frustum
          ? (this.tmpEnemySphere.center.set(enemy.position.x, enemy.position.y + 1.05, enemy.position.z),
            (this.tmpEnemySphere.radius = enemy.isBoss ? 2.6 : 1.7),
            frustum.intersectsSphere(this.tmpEnemySphere))
          : true);
      const isVisible = inFrustum;
      enemy.group.visible = isVisible;

      if (isVisible && enemy.vrmRig) {
        enemy.vrmRig.setShadowCasting(false);
        if (!enemy.hasInitialPose || enemy.isBoss || (distToPlayer <= 32.0 && animatedEnemies < 4)) {
          animatedEnemies += 1;
          enemy.hasInitialPose = true;
          enemy.animAccum = 0;
          enemy.vrmRig.animator.update({
            dt: worldDt,
            elapsed: worldElapsed,
            moveSpeedNormalized: Math.min(1, moveSpeed / 4.4),
            actualGroundSpeed: moveSpeed,
            isGrounded: true,
            verticalVelocity: 0,
            actionState: moveSpeed > 0.12 ? (moveSpeed < 2.6 ? 'walk' : 'run') : 'idle',
            attackProgress: 0,
            comboStep: 1,
            isShadowAiming: false,
            hasSwordInHand: true,
            enemyPose,
            enemyPoseProgress,
            skipSpringUpdate: distToPlayer > 18 || animatedEnemies > 2,
          });
        }
      }

      enemy.group.position.copy(enemy.position);
      enemy.group.rotation.y = enemy.yaw;
    }
  }

  private resolveCircleColliders(x: number, y: number, z: number, radius: number, colliders: BoxCollider[]) {
    let rx = x;
    let rz = z;
    for (const c of colliders) {
      if (c.disabled) continue;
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

    const start = this.tmpVec.copy(playerPos);
    start.y += 0.95;
    const end = this.tmpDir.copy(targetPos);
    end.y += 0.14;
    const dist = start.distanceTo(end);
    this.tmpMid.addVectors(start, end).multiplyScalar(0.5);
    this.tmpMid.y += Math.min(5.2, 1.0 + dist * 0.16);

    for (let i = 0; i <= this.arcSegments; i++) {
      const t = i / this.arcSegments;
      const inv = 1 - t;
      this.arcPositions[i * 3] = inv * inv * start.x + 2 * inv * t * this.tmpMid.x + t * t * end.x;
      this.arcPositions[i * 3 + 1] = inv * inv * start.y + 2 * inv * t * this.tmpMid.y + t * t * end.y;
      this.arcPositions[i * 3 + 2] = inv * inv * start.z + 2 * inv * t * this.tmpMid.z + t * t * end.z;
    }
    this.arcLine.geometry.attributes.position.needsUpdate = true;
    this.arcLine.geometry.computeBoundingSphere();
  }

  public spawnShadowBurst(origin: THREE.Vector3, count: number, subtleVioletHint: boolean, useRealTime = true): void {
    const actualCount = this.scaleParticleCount(count);
    for (let i = 0; i < actualCount; i++) {
      const isViolet = subtleVioletHint && i % 3 === 0;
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
      const speed = 1.4 + Math.random() * 4.2;
      const velocity = new THREE.Vector3(Math.cos(angle) * speed, 1.0 + Math.random() * 3.0, Math.sin(angle) * speed);

      this.scene.add(mesh);
      this.particles.push({
        mesh,
        velocity,
        age: 0,
        lifetime: 0.42 + Math.random() * 0.32,
        startScale: isViolet ? 0.68 : 1.25,
        endScale: 0.06,
        gravity: -2.4,
        useRealTime,
      });
    }
  }

  /** Dezente dunkle Schatten-Partikel unter Kaels Stiefeln während des Schwebemodus [V]. */
  public spawnHoverBootWisps(playerPos: THREE.Vector3): void {
    const count = this.graphicsQuality === 'low' ? 1 : this.graphicsQuality === 'high' ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const isSoftViolet = i === 0 && Math.random() < 0.38;
      const mat = new THREE.MeshBasicMaterial({
        color: isSoftViolet ? new THREE.Color(0.68, 0.32, 1.05) : new THREE.Color(0x0c0814),
        transparent: true,
        opacity: isSoftViolet ? 0.52 : 0.66,
        blending: isSoftViolet ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: false,
      });

      const mesh = new THREE.Mesh(this.particleGeo, mat);
      const footSide = i % 2 === 0 ? -0.16 : 0.16;
      mesh.position.set(
        playerPos.x + footSide + (Math.random() - 0.5) * 0.22,
        playerPos.y + 0.04 + Math.random() * 0.12,
        playerPos.z + (Math.random() - 0.5) * 0.22
      );

      const angle = Math.random() * Math.PI * 2;
      const spread = 0.25 + Math.random() * 0.55;
      const velocity = new THREE.Vector3(
        Math.cos(angle) * spread,
        -0.55 - Math.random() * 0.65,
        Math.sin(angle) * spread
      );

      this.scene.add(mesh);
      this.particles.push({
        mesh,
        velocity,
        age: 0,
        lifetime: 0.38 + Math.random() * 0.22,
        startScale: isSoftViolet ? 0.44 : 0.72,
        endScale: 0.05,
        gravity: -0.35,
        useRealTime: true,
      });
    }
  }

  public spawnSlashSparks(origin: THREE.Vector3, count: number, violetEnergy: boolean): void {
    const actualCount = this.scaleParticleCount(count);
    for (let i = 0; i < actualCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: violetEnergy
          ? i % 2 === 0
            ? new THREE.Color(1.75, 0.62, 2.35)
            : new THREE.Color(0x130b20)
          : i % 2 === 0
            ? new THREE.Color(2.2, 1.95, 1.35)
            : new THREE.Color(1.8, 1.85, 2.0),
        transparent: true,
        opacity: 1,
        blending: violetEnergy && i % 2 === 1 ? THREE.NormalBlending : THREE.AdditiveBlending,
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
        startScale: violetEnergy ? 0.88 : 0.62,
        endScale: 0.04,
        gravity: -9.5,
        useRealTime: true,
      });
    }
  }

  public spawnShockwave(origin: THREE.Vector3, maxScale: number, colorHex: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex).multiplyScalar(1.25),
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
      const inv = 1 - t;
      const eased = 1 - inv * inv * inv;
      sw.mesh.scale.setScalar(THREE.MathUtils.lerp(0.25, sw.maxScale, eased));
      sw.material.opacity = inv * 0.82;
    }

    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      const img = this.afterimages[i];
      img.age += rawDt;
      if (img.age >= img.lifetime) {
        this.scene.remove(img.group);
        img.group.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            (obj as THREE.Mesh).geometry.dispose();
          }
        });
        img.materials.forEach((m) => m.dispose());
        this.afterimages.splice(i, 1);
        continue;
      }
      const fade = 1 - img.age / img.lifetime;
      img.materials[0].opacity = fade * 0.55;
      img.materials[1].opacity = fade * 0.45;
      img.group.scale.setScalar(1 + (1 - fade) * 0.08);
    }
  }

  public isInCombat(playerPos: THREE.Vector3): boolean {
    for (const enemy of this.enemies) {
      if (enemy.state === 'dead' || enemy.state === 'patrol') continue;
      if (Math.hypot(enemy.position.x - playerPos.x, enemy.position.z - playerPos.z) < 28) {
        return true;
      }
    }
    return false;
  }

  public resetAllEnemies(getGroundHeight: (x: number, z: number) => number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      this.scene.remove(p.group);
      p.group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
      p.outerMat.dispose();
      p.coreMat.dispose();
      p.wakeMat.dispose();
      this.projectiles.splice(i, 1);
    }
    for (const enemy of this.enemies) {
      enemy.hp = enemy.maxHp;
      enemy.stagger = 0;
      enemy.brokenTimer = 0;
      enemy.bossPhase = 1;
      enemy.isAoeAttack = false;
      enemy.hitFlashTimer = 0;
      enemy.respawnTimer = 0;
      enemy.velocity.set(0, 0, 0);
      enemy.position.copy(enemy.homePosition);
      enemy.position.y = getGroundHeight(enemy.position.x, enemy.position.z);
      enemy.patrolTarget.copy(enemy.position);
      enemy.group.position.copy(enemy.position);
      enemy.group.visible = true;
      enemy.state = 'patrol';
      enemy.stateTimer = 1.2;
      (enemy.telegraphRing.material as THREE.MeshBasicMaterial).opacity = 0;
      enemy.flashMaterials.forEach((mat, i) => {
        if (mat.color && enemy.baseColors[i]) {
          mat.color.copy(enemy.baseColors[i]);
        }
      });
    }
  }
}
