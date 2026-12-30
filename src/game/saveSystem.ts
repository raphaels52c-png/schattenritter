import type { InventoryItemId, PlayerUpgrades, StoryStepId } from './types';

export const SAVE_KEY = 'schattenritter_save_v1';
export const SAVE_VERSION = 1;

export interface SavedInventorySlot {
  id: InventoryItemId;
  count: number;
}

export interface SaveGameData {
  version: number;
  savedAt: number;
  storyStep: StoryStepId;
  safePos: { x: number; y: number; z: number; yaw: number };
  regionName: string;
  hp: number;
  maxHp: number;
  attackPower: number;
  shadowEnergy: number;
  maxShadowEnergy: number;
  level: number;
  xp: number;
  xpToNext: number;
  gold: number;
  defeatedCount: number;
  scoutsDefeatedInCh2: number;
  bossDefeated: boolean;
  visitedBridges: string[];
  upgrades: PlayerUpgrades;
  inventory: SavedInventorySlot[];
  posterCollected: boolean;
  riverFlashbackSeen?: boolean;
  barricadeDestroyed: boolean;
  prologueStats: {
    banditsDefeated: number;
    itemsCollected: number;
    goldEarned: number;
  };
}

const VALID_ITEM_IDS = new Set<InventoryItemId>([
  'health_potion',
  'shadow_elixir',
  'rusty_whetstone',
  'recruitment_poster',
]);

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function clearGameState(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // Private-Mode / Storage-Block sauber ignorieren
  }
}

export function saveGameState(data: SaveGameData): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // QuotaExceededError / Private-Mode sauber ignorieren
  }
}

export function loadGameState(validStorySteps: readonly StoryStepId[]): SaveGameData | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      clearGameState();
      return null;
    }

    const d = parsed as Partial<SaveGameData>;
    if (d.version !== SAVE_VERSION) {
      clearGameState();
      return null;
    }

    if (typeof d.storyStep !== 'string' || !validStorySteps.includes(d.storyStep as StoryStepId)) {
      clearGameState();
      return null;
    }

    const sp = d.safePos;
    if (
      !sp ||
      typeof sp !== 'object' ||
      !isFiniteNum(sp.x) ||
      !isFiniteNum(sp.y) ||
      !isFiniteNum(sp.z) ||
      !isFiniteNum(sp.yaw) ||
      sp.x < -540 ||
      sp.x > 540 ||
      sp.z < -480 ||
      sp.z > 1480
    ) {
      clearGameState();
      return null;
    }

    if (
      !isFiniteNum(d.maxHp) ||
      d.maxHp <= 0 ||
      !isFiniteNum(d.hp) ||
      !isFiniteNum(d.attackPower) ||
      d.attackPower <= 0 ||
      !isFiniteNum(d.maxShadowEnergy) ||
      d.maxShadowEnergy <= 0 ||
      !isFiniteNum(d.shadowEnergy) ||
      !isFiniteNum(d.level) ||
      d.level < 1 ||
      !isFiniteNum(d.xp) ||
      d.xp < 0 ||
      !isFiniteNum(d.xpToNext) ||
      d.xpToNext <= 0 ||
      !isFiniteNum(d.gold) ||
      d.gold < 0
    ) {
      clearGameState();
      return null;
    }

    const up = d.upgrades;
    if (
      !up ||
      typeof up !== 'object' ||
      typeof up.smithForgedBlade !== 'boolean' ||
      typeof up.guildShadowBlessing !== 'boolean' ||
      typeof up.smithAvailable !== 'boolean' ||
      typeof up.guildAvailable !== 'boolean'
    ) {
      clearGameState();
      return null;
    }

    const inventory: SavedInventorySlot[] = [];
    if (Array.isArray(d.inventory)) {
      for (const slot of d.inventory) {
        if (
          slot &&
          typeof slot === 'object' &&
          typeof slot.id === 'string' &&
          VALID_ITEM_IDS.has(slot.id as InventoryItemId) &&
          isFiniteNum(slot.count) &&
          slot.count > 0
        ) {
          inventory.push({ id: slot.id as InventoryItemId, count: Math.floor(slot.count) });
        }
      }
    }

    const ps = d.prologueStats;
    const prologueStats =
      ps &&
      typeof ps === 'object' &&
      isFiniteNum(ps.banditsDefeated) &&
      isFiniteNum(ps.itemsCollected) &&
      isFiniteNum(ps.goldEarned)
        ? {
            banditsDefeated: Math.max(0, Math.floor(ps.banditsDefeated)),
            itemsCollected: Math.max(0, Math.floor(ps.itemsCollected)),
            goldEarned: Math.max(0, Math.floor(ps.goldEarned)),
          }
        : { banditsDefeated: 0, itemsCollected: 0, goldEarned: 0 };

    return {
      version: SAVE_VERSION,
      savedAt: isFiniteNum(d.savedAt) ? d.savedAt : Date.now(),
      storyStep: d.storyStep as StoryStepId,
      safePos: { x: sp.x, y: sp.y, z: sp.z, yaw: sp.yaw },
      regionName: typeof d.regionName === 'string' && d.regionName.length > 0 ? d.regionName : 'Aschenbach',
      hp: Math.max(1, Math.min(d.maxHp, d.hp)),
      maxHp: d.maxHp,
      attackPower: d.attackPower,
      shadowEnergy: Math.max(0, Math.min(d.maxShadowEnergy, d.shadowEnergy)),
      maxShadowEnergy: d.maxShadowEnergy,
      level: Math.floor(d.level),
      xp: d.xp,
      xpToNext: d.xpToNext,
      gold: Math.floor(d.gold),
      defeatedCount: isFiniteNum(d.defeatedCount) ? Math.max(0, Math.floor(d.defeatedCount)) : 0,
      scoutsDefeatedInCh2: isFiniteNum(d.scoutsDefeatedInCh2) ? Math.max(0, Math.floor(d.scoutsDefeatedInCh2)) : 0,
      bossDefeated: Boolean(d.bossDefeated),
      visitedBridges: Array.isArray(d.visitedBridges)
        ? d.visitedBridges.filter((b): b is string => typeof b === 'string')
        : [],
      upgrades: { ...up },
      inventory,
      posterCollected: Boolean(d.posterCollected),
      riverFlashbackSeen: Boolean(d.riverFlashbackSeen),
      barricadeDestroyed: Boolean(d.barricadeDestroyed),
      prologueStats,
    };
  } catch {
    clearGameState();
    return null;
  }
}
