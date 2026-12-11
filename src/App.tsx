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
  hp: 150,
  maxHp: 150,
  shadowEnergy: 100,
  maxShadowEnergy: 100,
  comboStep: 0,
  shadowTeleportCooldown: 0,
  shadowTeleportMaxCooldown: 4,
  shadowTeleportMaxRange: 16,
  isShadowAiming: false,
  shadowTargetValid: false,
  shadowTargetDistance: 0,
  ambushBuffRemaining: 0,
  worldTimeScale: 1,
  quest: {
    id: 'clear_shadow_raiders',
    title: 'Erste Bewährungsprobe',
    objective: 'Sprich mit Gildenführer Aldric auf dem zentralen Platz',
    current: 0,
    target: 5,
    status: 'available',
    giverName: 'Gildenführer Aldric',
  },
  nearbyNPC: null,
  activeDialogue: null,
  damageNumbers: [],
  enemyMarkers: [],
  isPointerLocked: false,
  modelSource: 'loading',
  modelName: 'Lädt VRoid-Modell...',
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
        onAcceptQuest={() => engineRef.current?.acceptQuest()}
        onCompleteQuest={() => engineRef.current?.completeQuest()}
        onCloseDialogue={() => engineRef.current?.closeDialogue()}
        onResumePlay={() => engineRef.current?.requestPointerLock()}
        onUploadModel={(file) => {
          void engineRef.current?.loadCustomModelFile(file);
        }}
      />
    </main>
  );
};

export default App;
