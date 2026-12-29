import React, { useEffect, useRef, useState } from 'react';
import { GameHUD } from './components/GameHUD';
import { SchattenritterEngine } from './game/engine';
import { t } from './game/i18n';
import type { HUDState, InventoryItemId } from './game/types';

function createInitialHud(): HUDState {
  return {
    gamePhase: 'title',
    saveSummary: null,
    cutscene: null,
    tutorialBanner: null,
    playerName: 'Kael',
    playerTitle: t('player_title_squire'),
    level: 1,
    xp: 0,
    xpToNext: 120,
    hp: 160,
    maxHp: 160,
    attackPower: 26,
    shadowEnergy: 100,
    maxShadowEnergy: 100,
    comboStep: 0,
    skills: [
      { key: 'Q', name: t('skill_shadow_wave'), cooldown: 0, maxCooldown: 5, energyCost: 18, ready: true },
      { key: 'E', name: t('skill_shadow_lunge'), cooldown: 0, maxCooldown: 7, energyCost: 22, ready: true },
      { key: 'R', name: t('skill_shadow_domain'), cooldown: 0, maxCooldown: 16, energyCost: 55, ready: true },
      { key: 'SHIFT', name: t('skill_shadow_teleport'), cooldown: 0, maxCooldown: 4, energyCost: 20, ready: true },
    ],
    shadowTeleportMaxRange: 35,
    isShadowAiming: false,
    shadowTargetValid: false,
    shadowTargetDistance: 0,
    ambushBuffRemaining: 0,
    isInvulnerable: false,
    worldTimeScale: 1,
    moveMode: 'idle',
    isSprinting: false,
    isUltCinematic: false,
    ultFlashAlpha: 0,
    isHoverMode: false,
    altitude: 0,
    quest: {
      stepId: 'prologue_leave_hut',
      chapter: 0,
      chapterTitle: t('init_quest_chapter'),
      title: t('init_quest_title'),
      objective: t('init_quest_objective'),
      hint: t('init_quest_hint'),
      current: 0,
      target: 1,
      chapters: [],
    },
    questLogOpen: false,
    fastTravelOpen: false,
    fastTravelPoints: [],
    inventoryOpen: false,
    inventory: [],
    gold: 0,
    audioMuted: false,
    audioVolume: 0.7,
    posterModalOpen: false,
    prologueStats: {
      banditsDefeated: 0,
      itemsCollected: 0,
      goldEarned: 0,
    },
    currentRegion: t('region_ashenbrook_village'),
    upgrades: {
      smithForgedBlade: false,
      guildShadowBlessing: false,
      smithAvailable: false,
      guildAvailable: false,
    },
    nearbyInteract: null,
    activeDialogue: null,
    activeBoss: null,
    damageNumbers: [],
    enemyMarkers: [],
    isPointerLocked: false,
    modelSource: 'loading',
    modelName: t('loading_model'),
    graphicsQuality: 'medium',
    fps: 60,
    drawCalls: 0,
    defeatedCount: 0,
    toastMessage: null,
  };
}

export const App: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SchattenritterEngine | null>(null);
  const [hud, setHud] = useState<HUDState>(() => createInitialHud());
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const engine = new SchattenritterEngine(container, (nextHud) => {
      setHud(nextHud);
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDraggingFile) setIsDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDraggingFile(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void engineRef.current?.loadCustomModelFile(file);
    }
  };

  return (
    <main
      className="relative h-screen w-screen overflow-hidden bg-slate-950"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div ref={containerRef} className="h-full w-full" />
      <GameHUD
        hud={hud}
        isDraggingFile={isDraggingFile}
        onStartPrologue={() => engineRef.current?.startPrologue()}
        onContinueSave={() => engineRef.current?.continueSavedGame()}
        onStartFreeMode={() => engineRef.current?.startFreeMode()}
        onSkipCutscene={() => engineRef.current?.skipCutscene()}
        onReturnToTitle={() => engineRef.current?.returnToTitle()}
        onContinueFreeExplore={() => engineRef.current?.continueFreeExplore()}
        onToggleInventory={(open) => engineRef.current?.toggleInventory(open)}
        onUseInventoryItem={(itemId: InventoryItemId) => engineRef.current?.useInventoryItem(itemId)}
        onClosePosterModal={() => engineRef.current?.closePosterModal()}
        onToggleHoverMode={() => engineRef.current?.toggleHoverMode()}
        onToggleAudioMute={() => engineRef.current?.toggleAudioMute()}
        onSetAudioVolume={(vol) => engineRef.current?.setAudioVolume(vol)}
        onAdvanceDialogue={() => engineRef.current?.advanceDialogue()}
        onDialogueAction={() => engineRef.current?.handleDialogueAction()}
        onCloseDialogue={() => engineRef.current?.closeDialogue()}
        onToggleQuestLog={(open) => engineRef.current?.toggleQuestLog(open)}
        onToggleFastTravel={(open) => engineRef.current?.toggleFastTravel(open)}
        onFastTravelTo={(id) => engineRef.current?.fastTravelTo(id)}
        onSetGraphicsQuality={(quality) => engineRef.current?.setGraphicsQuality(quality)}
        onResumePlay={() => engineRef.current?.requestPointerLock()}
        onUploadModel={(file) => {
          void engineRef.current?.loadCustomModelFile(file);
        }}
      />
    </main>
  );
};

export default App;
