import type * as THREE from 'three';

export type CharacterModelSource = 'vrm' | 'glb' | 'custom' | 'loading';

export type AnimationMode = 'vrm' | 'clips' | 'bones' | 'procedural';

export type CharacterActionState =
  | 'idle'
  | 'run'
  | 'jump'
  | 'attack1'
  | 'attack2'
  | 'attack3'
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
  animator?: NPCAnimatorHook;
  dialogue: NPCDialogueLine[];
  questAcceptDialogue?: NPCDialogueLine[];
  questActiveDialogue?: NPCDialogueLine[];
  questCompleteDialogue?: NPCDialogueLine[];
  postQuestDialogue?: NPCDialogueLine[];
}

export interface EnemySpawnPoint {
  position: THREE.Vector3;
  patrolRadius: number;
  name: string;
}

export interface WorldData {
  worldGroup: THREE.Group;
  colliders: BoxCollider[];
  heightZones: HeightZone[];
  walkableMeshes: THREE.Object3D[];
  cameraObstacleMeshes: THREE.Object3D[];
  npcs: NPCData[];
  enemySpawns: EnemySpawnPoint[];
  animatedObjects: {
    banners: BannerRef[];
    lanternGlows: THREE.Mesh[];
    treeCanopies: { group: THREE.Object3D; phase: number; baseRotZ: number }[];
    questDiamond?: THREE.Mesh;
    updateEnvironment: (elapsedTime: number, dt: number) => void;
  };
  getGroundHeight: (x: number, z: number) => number;
}

export type QuestStatus = 'available' | 'active' | 'ready_to_turn_in' | 'completed';

export interface QuestState {
  id: string;
  title: string;
  objective: string;
  current: number;
  target: number;
  status: QuestStatus;
  giverName: string;
}

export interface FloatingDamageNumber {
  id: number;
  amount: number;
  screenX: number;
  screenY: number;
  isCrit: boolean;
  isAmbush: boolean;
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
  distance: number;
}

export interface ActiveDialogue {
  npcId: string;
  npcName: string;
  npcRole: string;
  accentColor: string;
  lines: NPCDialogueLine[];
  lineIndex: number;
  canAcceptQuest: boolean;
  canCompleteQuest: boolean;
}

export interface NearbyNPCInfo {
  id: string;
  name: string;
  role: string;
  isQuestGiver: boolean;
  screenX: number;
  screenY: number;
}

export interface HUDState {
  playerName: string;
  playerTitle: string;
  level: number;
  xp: number;
  xpToNext: number;
  hp: number;
  maxHp: number;
  shadowEnergy: number;
  maxShadowEnergy: number;
  comboStep: number;
  shadowTeleportCooldown: number;
  shadowTeleportMaxCooldown: number;
  shadowTeleportMaxRange: number;
  isShadowAiming: boolean;
  shadowTargetValid: boolean;
  shadowTargetDistance: number;
  ambushBuffRemaining: number;
  worldTimeScale: number;
  quest: QuestState;
  nearbyNPC: NearbyNPCInfo | null;
  activeDialogue: ActiveDialogue | null;
  damageNumbers: FloatingDamageNumber[];
  enemyMarkers: EnemyHUDMarker[];
  isPointerLocked: boolean;
  modelSource: CharacterModelSource;
  modelName: string;
  defeatedCount: number;
  toastMessage: string | null;
}
