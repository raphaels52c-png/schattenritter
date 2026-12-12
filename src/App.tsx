import React, { useEffect, useRef, useState } from 'react';
import { GameHUD } from './components/GameHUD';
import { SchattenritterEngine } from './game/engine';
import type { HUDState } from './game/types';

const INITIAL_HUD: HUDState = {
  playerName: 'Kael',
  playerTitle: 'Junger Knappe',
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
    { key: 'Q', name: 'Schattenwelle', cooldown: 0, maxCooldown: 5, energyCost: 18, ready: true },
    { key: 'E', name: 'Schattenvorstoß', cooldown: 0, maxCooldown: 7, energyCost: 22, ready: true },
    { key: 'R', name: 'Domäne der Schatten', cooldown: 0, maxCooldown: 16, energyCost: 55, ready: true },
    { key: 'SHIFT', name: 'Schatten-Teleport', cooldown: 0, maxCooldown: 4, energyCost: 20, ready: true },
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
    stepId: 'ch1_talk_aldric',
    chapter: 1,
    chapterTitle: 'Kapitel 1 · Aufbruch nach Sonnenfeste',
    title: 'Ruf der Abenteurer-Gilde',
    objective: 'Reise zur Hauptstadt und sprich mit Gildenführer Aldric [F] am Großen Marktplatz.',
    hint: 'Folge der Landstraße nach Norden oder nutze den blauen Wegschrein [T] zur Schnellreise!',
    current: 0,
    target: 1,
    chapters: [],
  },
  questLogOpen: false,
  fastTravelOpen: false,
  fastTravelPoints: [],
  currentRegion: 'Dorf Aschenbach',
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
  modelName: 'Lädt Schattenritter...',
  graphicsQuality: 'medium',
  fps: 60,
  drawCalls: 0,
  defeatedCount: 0,
  toastMessage: null,
};

export const App: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SchattenritterEngine | null>(null);
  const [hud, setHud] = useState<HUDState>(INITIAL_HUD);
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
