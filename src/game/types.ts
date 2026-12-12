import type * as THREE from 'three';

export type CharacterModelSource = 'vrm' | 'glb' | 'custom' | 'loading';

export type AnimationMode = 'vrm' | 'clips' | 'bones' | 'procedural';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type CharacterActionState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'sprint'
  | 'jump'
  | 'hover'
  | 'attack1'
  | 'attack2'
  | 'attack3'
  | 'skillQ'
  | 'skillE'
  | 'skillR'
  | 'shadowAim';

export interface BoxCollider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  walkableTop?: boolean;
}

export interface HeightZone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  getHeight: (x: number, z: number) => number;
}

export interface NPCDialogueLine {
  speaker: string;
  role: string;
  text: string;
}

export type NPCPoseStyle =
  | 'idle_relaxed'
  | 'guard_ready'
  | 'merchant_gesture'
  | 'blacksmith_work'
  | 'arms_crossed'
  | 'royal_poise'
  | 'priestess_serene'
  | 'stroll';

export interface NPCAnimatorHook {
  update: (
    dt: number,
    elapsed: number,
    moveSpeedNormalized: number,
    headLookYaw?: number,
    poseStyle?: NPCPoseStyle,
    skipSpringUpdate?: boolean
  ) => void;
}

export interface BannerRef {
  mesh: THREE.Object3D;
  normalZ: 1 | -1;
  phase: number;
}

export interface NPCData {
  id: string;
  name: string;
  role: string;
  accentColor: string;
  group: THREE.Group;
  position: THREE.Vector3;
  baseYaw: number;
  poseStyle: NPCPoseStyle;
  isQuestGiver?: boolean;
  questDiamond?: THREE.Mesh;
  patrolPoints?: THREE.Vector3[];
  patrolIndex: number;
  patrolWait: number;
  walkSpeed: number;
  animAccum: number;
  hasInitialPose?: boolean;
  animator?: NPCAnimatorHook;
  setShadowCasting?: (enabled: boolean) => void;
  dialogue: NPCDialogueLine[];
}

export interface EnemySpawnPoint {
  position: THREE.Vector3;
  patrolRadius: number;
  name: string;
  zone: 'scouts' | 'citadel';
  isBoss?: boolean;
}

export interface BridgeZone {
  id: string;
  label: string;
  center: THREE.Vector3;
  radius: number;
}

export interface StoryClueObject {
  id: string;
  label: string;
  position: THREE.Vector3;
  group: THREE.Group;
}

export interface FastTravelPoint {
  id: string;
  name: string;
  subtitle: string;
  position: THREE.Vector3;
  spawnYaw: number;
}

export interface WorldData {
  worldGroup: THREE.Group;
  colliders: BoxCollider[];
  heightZones: HeightZone[];
  walkableMeshes: THREE.Object3D[];
  cameraObstacleMeshes: THREE.Object3D[];
  npcs: NPCData[];
  enemySpawns: EnemySpawnPoint[];
  bridges: BridgeZone[];
  wayshrines: FastTravelPoint[];
  harborClue: StoryClueObject;
  citadelCourtyardCenter: THREE.Vector3;
  playerSpawn: THREE.Vector3;
  worldHalfExtent: number;
  bossArenaRadius: number;
  animatedObjects: {
    banners: BannerRef[];
    questDiamond?: THREE.Mesh;
    setGraphicsQuality: (quality: GraphicsQuality) => void;
    updateEnvironment: (elapsedTime: number, dt: number, playerPos?: THREE.Vector3, frustum?: THREE.Frustum) => void;
  };
  getGroundHeight: (x: number, z: number) => number;
  isWater: (x: number, z: number) => boolean;
  getRegionName: (x: number, z: number) => string;
}

export type StoryStepId =
  | 'ch1_talk_aldric'
  | 'ch1_patrol_bridges'
  | 'ch1_talk_captain'
  | 'ch2_investigate_harbor'
  | 'ch2_defeat_scouts'
  | 'ch2_report_aldric'
  | 'ch3_climb_citadel'
  | 'ch3_defeat_boss'
  | 'ch3_victory_return'
  | 'campaign_completed';

export interface StoryChapterSummary {
  chapter: 1 | 2 | 3;
  title: string;
  subtitle: string;
  status: 'locked' | 'active' | 'completed';
  objectives: { text: string; done: boolean }[];
  rewardText: string;
}

export interface QuestState {
  stepId: StoryStepId;
  chapter: 1 | 2 | 3;
  chapterTitle: string;
  title: string;
  objective: string;
  hint: string;
  current: number;
  target: number;
  progressLabel?: string;
  targetWorldPos?: { x: number; y: number; z: number };
  chapters: StoryChapterSummary[];
}

export interface SkillSlotHUD {
  key: 'Q' | 'E' | 'R' | 'SHIFT';
  name: string;
  cooldown: number;
  maxCooldown: number;
  energyCost: number;
  ready: boolean;
  active?: boolean;
}

export interface BossHUDInfo {
  name: string;
  title: string;
  level: number;
  hp: number;
  maxHp: number;
  stagger: number;
  maxStagger: number;
  isBroken: boolean;
  phase: 1 | 2;
  isTelegraphing: boolean;
}

export interface FloatingDamageNumber {
  id: number;
  amount: number;
  screenX: number;
  screenY: number;
  isCrit: boolean;
  isAmbush: boolean;
  isSkill?: boolean;
  isPlayerHit?: boolean;
  label?: string;
}

export interface EnemyHUDMarker {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  screenX: number;
  screenY: number;
  isTelegraphing: boolean;
  isBoss?: boolean;
  distance: number;
}

export interface ActiveDialogue {
  npcId: string;
  npcName: string;
  npcRole: string;
  accentColor: string;
  lines: NPCDialogueLine[];
  lineIndex: number;
  actionButtonLabel?: string;
  actionType?: 'advance_story' | 'upgrade_smith' | 'upgrade_guild' | 'none';
}

export interface NearbyInteractInfo {
  id: string;
  name: string;
  actionVerb: string;
  isStoryTarget: boolean;
  screenX: number;
  screenY: number;
}

export interface PlayerUpgrades {
  smithForgedBlade: boolean;
  guildShadowBlessing: boolean;
  smithAvailable: boolean;
  guildAvailable: boolean;
}

export interface HUDState {
  playerName: string;
  playerTitle: string;
  level: number;
  xp: number;
  xpToNext: number;
  hp: number;
  maxHp: number;
  attackPower: number;
  shadowEnergy: number;
  maxShadowEnergy: number;
  comboStep: number;
  skills: SkillSlotHUD[];
  shadowTeleportMaxRange: number;
  isShadowAiming: boolean;
  shadowTargetValid: boolean;
  shadowTargetDistance: number;
  ambushBuffRemaining: number;
  isInvulnerable: boolean;
  isSprinting: boolean;
  isUltCinematic: boolean;
  ultFlashAlpha: number;
  isHoverMode: boolean;
  altitude: number;
  worldTimeScale: number;
  moveMode: 'idle' | 'walk' | 'run' | 'sprint' | 'hover';
  quest: QuestState;
  questLogOpen: boolean;
  fastTravelOpen: boolean;
  fastTravelPoints: { id: string; name: string; subtitle: string; distance: number }[];
  currentRegion: string;
  upgrades: PlayerUpgrades;
  nearbyInteract: NearbyInteractInfo | null;
  activeDialogue: ActiveDialogue | null;
  activeBoss: BossHUDInfo | null;
  damageNumbers: FloatingDamageNumber[];
  enemyMarkers: EnemyHUDMarker[];
  isPointerLocked: boolean;
  modelSource: CharacterModelSource;
  modelName: string;
  graphicsQuality: GraphicsQuality;
  fps: number;
  drawCalls: number;
  defeatedCount: number;
  toastMessage: string | null;
}
