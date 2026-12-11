import React, { useEffect, useRef, useState } from 'react';
import type { GraphicsQuality, HUDState, SkillSlotHUD } from '../game/types';

interface GameHUDProps {
  hud: HUDState;
  isDraggingFile: boolean;
  onAdvanceDialogue: () => void;
  onDialogueAction: () => void;
  onCloseDialogue: () => void;
  onToggleQuestLog: (open?: boolean) => void;
  onToggleFastTravel: (open?: boolean) => void;
  onFastTravelTo: (id: string) => void;
  onSetGraphicsQuality: (quality: GraphicsQuality) => void;
  onResumePlay: () => void;
  onUploadModel: (file: File) => void;
}

const QUALITY_OPTIONS: { value: GraphicsQuality; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Med' },
  { value: 'high', label: 'High' },
];

const ROMAN_COMBO = ['I', 'II', 'III'] as const;

const CornerFiligree: React.FC<{ color?: string }> = ({ color = 'border-amber-400/70' }) => (
  <>
    <span className={`pointer-events-none absolute -top-px -left-px h-2.5 w-2.5 border-t-2 border-l-2 ${color}`} />
    <span className={`pointer-events-none absolute -top-px -right-px h-2.5 w-2.5 border-t-2 border-r-2 ${color}`} />
    <span className={`pointer-events-none absolute -bottom-px -left-px h-2.5 w-2.5 border-b-2 border-l-2 ${color}`} />
    <span className={`pointer-events-none absolute -bottom-px -right-px h-2.5 w-2.5 border-b-2 border-r-2 ${color}`} />
  </>
);

const SkillRuneIcon: React.FC<{ skillKey: SkillSlotHUD['key'] }> = ({ skillKey }) => {
  if (skillKey === 'Q') {
    return (
      <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M4 19c4-7 10-12 16-14-3 6-7 11-14 14z" />
        <path d="M5 6c5 1 9 4 12 9" strokeLinecap="round" />
      </svg>
    );
  }
  if (skillKey === 'E') {
    return (
      <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M4 12h15m-5-5 5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M4 8h6M4 16h6" strokeLinecap="round" opacity="0.65" />
      </svg>
    );
  }
  if (skillKey === 'R') {
    return (
      <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="12" r="7.5" strokeDasharray="3 2" />
        <path d="M12 3v18M3 12h18M6.5 6.5l11 11M17.5 6.5l-11 11" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M12 3 5 12l7 9 7-9-7-9Z" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="2.5" fill="currentColor" />
    </svg>
  );
};

export const GameHUD: React.FC<GameHUDProps> = ({
  hud,
  isDraggingFile,
  onAdvanceDialogue,
  onDialogueAction,
  onCloseDialogue,
  onToggleQuestLog,
  onToggleFastTravel,
  onFastTravelTo,
  onSetGraphicsQuality,
  onResumePlay,
  onUploadModel,
}) => {
  const [typedText, setTypedText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const currentDialogueLine = hud.activeDialogue ? hud.activeDialogue.lines[hud.activeDialogue.lineIndex] : null;
  const fullDialogueText = currentDialogueLine?.text ?? '';

  useEffect(() => {
    if (!fullDialogueText) {
      setTypedText('');
      return;
    }
    setTypedText('');
    let idx = 0;
    const timer = window.setInterval(() => {
      idx += 2;
      if (idx >= fullDialogueText.length) {
        setTypedText(fullDialogueText);
        window.clearInterval(timer);
      } else {
        setTypedText(fullDialogueText.slice(0, idx));
      }
    }, 15);
    return () => window.clearInterval(timer);
  }, [fullDialogueText, hud.activeDialogue?.npcId, hud.activeDialogue?.lineIndex]);

  const hpPct = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
  const energyPct = Math.max(0, Math.min(100, (hud.shadowEnergy / Math.max(1, hud.maxShadowEnergy)) * 100));
  const xpPct = Math.max(0, Math.min(100, (hud.xp / Math.max(1, hud.xpToNext)) * 100));
  const isDialogueDoneTyping = typedText.length >= fullDialogueText.length;
  const isLastDialogueLine = hud.activeDialogue
    ? hud.activeDialogue.lineIndex >= hud.activeDialogue.lines.length - 1
    : false;

  const fpsColor = hud.fps >= 48 ? 'text-emerald-300' : hud.fps >= 30 ? 'text-amber-300' : 'text-rose-400';

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadModel(file);
      e.target.value = '';
    }
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-10 select-none overflow-hidden text-amber-50">
      <input
        ref={fileInputRef}
        type="file"
        accept=".vrm,.glb,.gltf"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Schatten-Teleportation Vignette (nur aktiv bei Shift-Zeitlupe) */}
      {hud.isShadowAiming && (
        <div
          className="shadow-vignette-pulse absolute inset-0 transition-opacity duration-200"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, rgba(12, 8, 22, 0.04) 36%, rgba(44, 16, 76, 0.45) 75%, rgba(8, 4, 16, 0.86) 100%)',
          }}
        />
      )}

      {/* Drag & Drop 3D-Modell Overlay */}
      {isDraggingFile && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-stone-950/85 backdrop-blur-sm">
          <div className="rpg-parchment relative px-12 py-9 text-center">
            <CornerFiligree color="border-amber-300" />
            <div className="font-display text-2xl font-bold tracking-widest text-amber-200">
              3D-CHARAKTER LOSLASSEN
            </div>
            <p className="font-medieval mt-2 text-lg italic text-amber-100/80">
              Unterstützt VRoid .vrm & .glb Modelle mit Cel-Shading & Skelett-Animation
            </p>
          </div>
        </div>
      )}

      {/* Gegner-HP-Balken über normalen Gegnern */}
      {hud.enemyMarkers.map((enemy) => {
        if (enemy.isBoss) return null;
        const pct = Math.max(0, Math.min(100, (enemy.hp / enemy.maxHp) * 100));
        return (
          <div
            key={enemy.id}
            className="absolute -translate-x-1/2 -translate-y-full"
            style={{ left: `${enemy.screenX}px`, top: `${enemy.screenY}px` }}
          >
            <div className="flex flex-col items-center">
              <span
                className={`font-display mb-1 px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase ${
                  enemy.isTelegraphing
                    ? 'border border-amber-300 bg-red-900/95 text-amber-100'
                    : 'border border-amber-600/50 bg-stone-950/90 text-amber-100'
                }`}
              >
                {enemy.isTelegraphing ? '⚔ ANGRIFF!' : enemy.name}
              </span>
              <div className="rpg-bronze-bar h-2 w-24 overflow-hidden">
                <div className="rpg-hp-fill h-full transition-all duration-150" style={{ width: `${pct}%` }} />
              </div>
            </div>
          </div>
        );
      })}

      {/* Schwebende Schadenszahlen */}
      {hud.damageNumbers.map((dmg) => (
        <div
          key={dmg.id}
          className="animate-float-damage absolute"
          style={{ left: `${dmg.screenX}px`, top: `${dmg.screenY}px` }}
        >
          <div className="flex flex-col items-center">
            {dmg.label && (
              <span className="font-display mb-0.5 border border-amber-400/70 bg-stone-950/90 px-2 py-0.5 text-[9px] font-bold tracking-[0.18em] text-amber-200 uppercase">
                {dmg.label}
              </span>
            )}
            {dmg.amount > 0 && (
              <span
                className={`font-display font-black drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
                  dmg.isPlayerHit
                    ? 'text-xl text-rose-400'
                    : dmg.isAmbush
                      ? 'text-3xl text-fuchsia-300'
                      : dmg.isSkill
                        ? 'text-2xl text-violet-200'
                        : dmg.isCrit
                          ? 'text-2xl text-amber-300'
                          : 'text-xl text-amber-50'
                }`}
              >
                {dmg.isPlayerHit ? `-${dmg.amount}` : dmg.amount}
              </span>
            )}
          </div>
        </div>
      ))}

      {/* ===================================================================
          OBEN LINKS: GESCHMIEDETES MITTELALTERLICHES WAPPEN- & STATUS-HUD
          =================================================================== */}
      <div className="absolute top-4 left-4 flex items-start gap-3">
        {/* Geschmiedetes Bronze-Gold Wappen-Medaillon mit Level */}
        <div className="relative flex h-[76px] w-[76px] shrink-0 items-center justify-center">
          <div
            className="flex h-[74px] w-[74px] flex-col items-center justify-center rounded-full border-2 border-amber-400/80 bg-gradient-to-b from-stone-800 via-stone-950 to-black shadow-[0_0_22px_rgba(0,0,0,0.88),inset_0_2px_10px_rgba(251,191,36,0.28)]"
          >
            <span className="font-display text-[9px] font-semibold tracking-[0.22em] text-amber-400/90 uppercase">
              Stufe
            </span>
            <span className="font-display -mt-0.5 text-2xl leading-none font-bold text-amber-100 drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]">
              {hud.level}
            </span>
          </div>
          {/* Goldene Diamant-Nieten am Medaillon */}
          <span className="absolute -top-0.5 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 border border-amber-200 bg-amber-500" />
          <span className="absolute -bottom-0.5 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 border border-amber-200 bg-amber-500" />
        </div>

        {/* Verzierte Bronze-/Gold-Statusleiste */}
        <div className="rpg-panel relative w-[290px] px-3.5 py-2.5">
          <CornerFiligree color="border-amber-400/80" />

          {/* Name, Titel & Angriff */}
          <div className="flex items-baseline justify-between border-b border-amber-500/25 pb-1">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-base font-bold tracking-wider text-amber-100">
                {hud.playerName}
              </span>
              <span className="font-medieval text-sm italic text-amber-300/85">
                {hud.playerTitle}
              </span>
            </div>
            <span className="font-display text-[11px] font-bold tracking-wider text-amber-300">
              ⚔ {hud.attackPower}
            </span>
          </div>

          {/* Blutroter HP-Balken mit metallischem Rahmen */}
          <div className="mt-2">
            <div className="mb-0.5 flex items-center justify-between text-[10px]">
              <span className="font-display font-semibold tracking-[0.16em] text-rose-200/90 uppercase">
                Lebenskraft
              </span>
              <span className="font-mono text-[11px] font-semibold text-amber-50">
                {hud.hp} / {hud.maxHp}
              </span>
            </div>
            <div className="rpg-bronze-bar relative h-3 w-full overflow-hidden">
              <div className="rpg-hp-fill h-full transition-all duration-200" style={{ width: `${hpPct}%` }} />
              <div
                className="pointer-events-none absolute inset-0 opacity-25"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(90deg, transparent, transparent 22px, rgba(0,0,0,0.65) 22px, rgba(0,0,0,0.65) 23px)',
                }}
              />
            </div>
          </div>

          {/* Dunkelviolett-Blauer Schatten-Energie-Balken mit silbernem Rahmen */}
          <div className="mt-1.5">
            <div className="mb-0.5 flex items-center justify-between text-[10px]">
              <span className="font-display font-semibold tracking-[0.16em] text-violet-200/90 uppercase">
                Schatten-Energie
              </span>
              <span className="font-mono text-[11px] font-semibold text-violet-100">
                {hud.shadowEnergy} / {hud.maxShadowEnergy}
              </span>
            </div>
            <div className="rpg-silver-bar relative h-2.5 w-full overflow-hidden">
              <div className="rpg-shadow-fill h-full transition-all duration-150" style={{ width: `${energyPct}%` }} />
            </div>
          </div>

          {/* Schmale goldene EP-Leiste direkt darunter */}
          <div className="mt-1.5 flex items-center gap-2">
            <span className="font-display text-[9px] font-bold tracking-widest text-amber-400">EP</span>
            <div className="h-1.5 flex-1 overflow-hidden border border-amber-600/50 bg-black/80">
              <div
                className="h-full bg-gradient-to-r from-amber-700 via-amber-400 to-yellow-200 transition-all duration-300"
                style={{ width: `${xpPct}%` }}
              />
            </div>
            <span className="font-mono text-[9px] text-amber-200/80">
              {hud.xp}/{hud.xpToNext}
            </span>
          </div>

          {/* Aktive Buffs & kompakter .VRM-Upload-Siegel-Button */}
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-amber-500/20 pt-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {hud.ambushBuffRemaining > 0 && (
                <span className="border border-fuchsia-400/70 bg-fuchsia-950/90 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-fuchsia-200">
                  HINTERHALT {hud.ambushBuffRemaining.toFixed(1)}s
                </span>
              )}
              {hud.isHoverMode && (
                <span className="border border-sky-400/70 bg-sky-950/90 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-sky-200">
                  SCHWEBEN · {hud.altitude}m
                </span>
              )}
              {!hud.ambushBuffRemaining && !hud.isHoverMode && (
                <span className="font-medieval truncate text-xs italic text-amber-200/70">
                  {hud.upgrades.smithForgedBlade ? '⚔ Schattenstahl-Klinge' : '⚔ Schartiges Eisenschwert'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="pointer-events-auto cursor-pointer border border-amber-500/50 bg-stone-900/90 px-2 py-0.5 font-display text-[9px] font-semibold tracking-wider text-amber-200 transition hover:border-amber-300 hover:bg-amber-950/80"
              title="Eigenes VRoid .vrm oder .glb Charaktermodell laden"
            >
              .VRM
            </button>
          </div>
        </div>
      </div>

      {/* ===================================================================
          OBEN MITTE: ORTSNAME (CINZEL) + BOSS-VAEL / SCHATTEN-ZIEL-BANNER
          =================================================================== */}
      <div className="pointer-events-none absolute top-4 left-1/2 flex -translate-x-1/2 flex-col items-center gap-2">
        {/* Aktuelle Region im echten Mittelalter-RPG-Stil */}
        <div className="flex items-center gap-3 px-4 py-1">
          <span className="h-px w-10 bg-gradient-to-r from-transparent to-amber-400/80" />
          <span className="h-1.5 w-1.5 rotate-45 bg-amber-300/90" />
          <span className="font-display text-xs font-bold tracking-[0.26em] text-amber-100 uppercase drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
            {hud.currentRegion}
          </span>
          <span className="h-1.5 w-1.5 rotate-45 bg-amber-300/90" />
          <span className="h-px w-10 bg-gradient-to-l from-transparent to-amber-400/80" />
        </div>

        {/* Boss-Lebensbalken (Schatten-Kommandant Vael) */}
        {hud.activeBoss && (
          <div className="rpg-panel relative w-[460px] max-w-[90vw] px-5 py-3">
            <CornerFiligree color="border-red-400/80" />
            <div className="mb-1 flex items-baseline justify-between">
              <div>
                <div className="font-display text-[10px] font-bold tracking-[0.22em] text-amber-300 uppercase">
                  {hud.activeBoss.title} · Phase {hud.activeBoss.phase === 2 ? 'II' : 'I'}
                </div>
                <div className="font-display text-base font-bold tracking-wider text-amber-50">
                  {hud.activeBoss.name}
                </div>
              </div>
              <div className="font-mono text-xs font-bold text-rose-200">
                {hud.activeBoss.hp} / {hud.activeBoss.maxHp}
              </div>
            </div>
            <div className="rpg-bronze-bar h-3.5 w-full overflow-hidden">
              <div
                className="rpg-hp-fill h-full transition-all duration-150"
                style={{ width: `${Math.max(0, Math.min(100, (hud.activeBoss.hp / hud.activeBoss.maxHp) * 100))}%` }}
              />
            </div>
            {hud.activeBoss.isTelegraphing && (
              <div className="font-display mt-1 text-center text-[10px] font-bold tracking-[0.22em] text-amber-300 uppercase">
                ⚠ Schatten-Angriff naht — Ausweichen mit [Shift] oder [E]
              </div>
            )}
          </div>
        )}

        {/* Schatten-Teleportation Ziel-Banner */}
        {hud.isShadowAiming && (
          <div className="rpg-panel relative px-5 py-2 text-center">
            <CornerFiligree color="border-violet-400" />
            <div className="font-display text-xs font-bold tracking-[0.22em] text-violet-200 uppercase">
              Schatten-Sicht · Zeitlupe 0.1×
            </div>
            <div className="mt-0.5 text-[11px] text-amber-100/90">
              {hud.shadowTargetValid
                ? `Ziel: ${hud.shadowTargetDistance.toFixed(1)}m / ${hud.shadowTeleportMaxRange}m · Linksklick: Teleport · Rechtsklick: Abbruch`
                : 'Ziel blockiert oder im Wasser — anderen Punkt wählen'}
            </div>
          </div>
        )}
      </div>

      {/* ===================================================================
          OBEN RECHTS: PERFORMANCE-LEISTE, SCHNELLREISE [T] & PERGAMENT-QUEST-BANNER
          =================================================================== */}
      <div className="absolute top-4 right-4 flex flex-col items-end gap-2">
        {/* Hammered-Iron Performance- & Schnellreise-Leiste */}
        <div className="rpg-panel pointer-events-auto relative flex items-center gap-2 px-2.5 py-1.5">
          <CornerFiligree color="border-amber-500/60" />

          {/* Live FPS & Draw-Calls */}
          <div className="flex items-center gap-1.5 border-r border-amber-500/25 pr-2 font-mono text-[10px]">
            <span className={`font-bold ${fpsColor}`}>{hud.fps} FPS</span>
            <span className="text-stone-400">·</span>
            <span className="text-amber-200/80" title="Aktive WebGL Draw-Calls">
              {hud.drawCalls} DC
            </span>
          </div>

          {/* Echter Low / Med / High Schalter */}
          <div className="flex items-center gap-0.5">
            {QUALITY_OPTIONS.map((opt) => {
              const active = hud.graphicsQuality === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onSetGraphicsQuality(opt.value)}
                  className={`cursor-pointer px-2 py-0.5 font-display text-[10px] font-bold tracking-wider uppercase transition ${
                    active
                      ? 'border border-amber-300/80 bg-amber-700/80 text-amber-50 shadow-[0_0_8px_rgba(251,191,36,0.3)]'
                      : 'border border-transparent text-stone-300 hover:border-amber-600/40 hover:text-amber-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Schnellreise-Button [T] */}
          <button
            type="button"
            onClick={() => onToggleFastTravel()}
            className="ml-1 flex cursor-pointer items-center gap-1 border border-sky-400/70 bg-gradient-to-b from-sky-900/90 to-slate-950 px-2.5 py-0.5 font-display text-[10px] font-bold tracking-wider text-sky-100 uppercase shadow-[0_0_12px_rgba(56,189,248,0.28)] transition hover:border-sky-300 hover:brightness-110"
            title="Schnellreise-Wegschreine öffnen [T]"
          >
            <span>✦</span>
            <span>Reise [T]</span>
          </button>
        </div>

        {/* Edles Pergament-/Schiefer-Quest-Banner mit Kompass-Symbol */}
        <button
          type="button"
          onClick={() => onToggleQuestLog()}
          className="rpg-parchment pointer-events-auto relative w-[305px] cursor-pointer px-4 py-3 text-left transition hover:border-amber-300/90"
        >
          <CornerFiligree color="border-amber-400/80" />

          <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 pb-1.5">
            <div className="flex items-center gap-2">
              {/* Kompass-Symbol */}
              <svg className="h-4 w-4 shrink-0 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="12" cy="12" r="9" />
                <polygon points="12,5 14.5,12 12,19 9.5,12" fill="currentColor" opacity="0.8" />
              </svg>
              <span className="font-display text-[10px] font-bold tracking-[0.16em] text-amber-300 uppercase">
                {hud.quest.chapterTitle}
              </span>
            </div>
            <span className="border border-amber-500/50 bg-stone-950/90 px-1.5 py-0.5 font-display text-[9px] font-bold text-amber-200">
              [J]
            </span>
          </div>

          <div className="font-display mt-2 text-sm font-bold tracking-wide text-amber-50">
            {hud.quest.title}
          </div>
          <p className="font-medieval mt-0.5 text-[15px] leading-snug text-amber-100/90">
            {hud.quest.objective}
          </p>
          <p className="mt-1 text-[11px] leading-snug text-amber-300/75">
            {hud.quest.hint}
          </p>

          {hud.quest.target > 1 && (
            <div className="mt-2">
              <div className="mb-0.5 flex items-center justify-between text-[10px] text-amber-200/85">
                <span className="font-display tracking-wider uppercase">{hud.quest.progressLabel ?? 'Fortschritt'}</span>
                <span className="font-mono font-bold">
                  {hud.quest.current} / {hud.quest.target}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden border border-amber-600/50 bg-black/80">
                <div
                  className="h-full bg-gradient-to-r from-amber-600 to-yellow-300 transition-all duration-300"
                  style={{ width: `${Math.min(100, (hud.quest.current / Math.max(1, hud.quest.target)) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </button>
      </div>

      {/* ===================================================================
          MITTE: DEZENTES FADENKREUZ & SCHWEBENDER INTERAKTIONS-PROMPT [F]
          =================================================================== */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
        <div
          className={`flex items-center justify-center rounded-full border transition-all duration-150 ${
            hud.isShadowAiming
              ? hud.shadowTargetValid
                ? 'h-6 w-6 border-violet-300 bg-violet-500/20 shadow-[0_0_16px_rgba(168,85,247,0.9)]'
                : 'h-6 w-6 border-rose-400 bg-rose-500/20'
              : 'h-2.5 w-2.5 border-amber-200/75 bg-amber-100/20'
          }`}
        >
          <div className={`h-1 w-1 rounded-full ${hud.isShadowAiming ? 'bg-violet-200' : 'bg-amber-100'}`} />
        </div>
      </div>

      {hud.nearbyInteract && !hud.activeDialogue && !hud.questLogOpen && !hud.fastTravelOpen && (
        <div
          className="absolute -translate-x-1/2 -translate-y-full"
          style={{ left: `${hud.nearbyInteract.screenX}px`, top: `${hud.nearbyInteract.screenY - 12}px` }}
        >
          <div className="rpg-parchment relative flex items-center gap-2.5 px-3.5 py-1.5">
            <CornerFiligree color={hud.nearbyInteract.isStoryTarget ? 'border-amber-300' : 'border-amber-500/70'} />
            <span className="flex h-6 w-6 items-center justify-center border border-amber-300 bg-amber-700/90 font-display text-xs font-bold text-amber-50">
              F
            </span>
            <div className="leading-tight">
              <div className="font-display text-xs font-bold tracking-wide text-amber-100">
                {hud.nearbyInteract.name}
              </div>
              <div className="font-medieval text-xs italic text-amber-300/90">
                {hud.nearbyInteract.actionVerb}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          UNTEN RECHTS: STEINERNE/METALLENE RUNEN-SKILL-LEISTE (Q / E / R / SHIFT)
          =================================================================== */}
      <div className="absolute right-4 bottom-4 flex flex-col items-end gap-2.5">
        {/* Römische Schwert-Kombo-Anzeige (I · II · III) */}
        <div className="rpg-panel flex items-center gap-2 px-3 py-1">
          <span className="font-display text-[9px] font-bold tracking-[0.2em] text-amber-400/90 uppercase">
            Klingen-Kombo
          </span>
          <div className="flex items-center gap-1.5">
            {ROMAN_COMBO.map((num, i) => {
              const step = i + 1;
              const active = hud.comboStep >= step;
              return (
                <span
                  key={num}
                  className={`flex h-5 w-6 items-center justify-center border font-display text-[11px] font-bold transition-all ${
                    active
                      ? 'border-amber-300 bg-gradient-to-b from-amber-500/80 to-red-900/90 text-amber-50 shadow-[0_0_10px_rgba(251,191,36,0.5)]'
                      : 'border-amber-700/40 bg-stone-950/80 text-stone-500'
                  }`}
                >
                  {num}
                </span>
              );
            })}
          </div>
        </div>

        {/* 4 Runen-Fassungen: Q, E, R, SHIFT */}
        <div className="flex items-end gap-3">
          {hud.skills.map((skill) => {
            const onCooldown = skill.cooldown > 0.05;
            const ratio = onCooldown ? Math.min(1, skill.cooldown / Math.max(0.1, skill.maxCooldown)) : 0;
            const isUlt = skill.key === 'R';
            const size = isUlt ? 66 : 58;
            const r = size / 2 - 4;
            const circ = 2 * Math.PI * r;
            const strokeDashoffset = circ * (1 - ratio);

            return (
              <div key={skill.key} className="flex flex-col items-center gap-1">
                <div
                  className={`rpg-rune-socket relative flex items-center justify-center rounded-full border-2 transition-all ${
                    skill.active
                      ? 'scale-105 border-violet-300 text-violet-100 shadow-[0_0_20px_rgba(168,85,247,0.75)]'
                      : skill.ready
                        ? isUlt
                          ? 'border-amber-300/90 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.35)]'
                          : 'border-amber-500/75 text-amber-100'
                        : 'border-stone-700 text-stone-500 opacity-75'
                  }`}
                  style={{ width: `${size}px`, height: `${size}px` }}
                >
                  {/* Innerer gravierter Metallring */}
                  <span className="pointer-events-none absolute inset-1 rounded-full border border-amber-400/25" />

                  <SkillRuneIcon skillKey={skill.key} />

                  {/* Radiales Cooldown-Overlay */}
                  {onCooldown && (
                    <>
                      <div className="absolute inset-0 rounded-full bg-black/65" />
                      <svg className="absolute inset-0 -rotate-90" width={size} height={size}>
                        <circle
                          cx={size / 2}
                          cy={size / 2}
                          r={r}
                          fill="none"
                          stroke={isUlt ? '#f59e0b' : '#a855f7'}
                          strokeWidth="3.5"
                          strokeDasharray={circ}
                          strokeDashoffset={strokeDashoffset}
                        />
                      </svg>
                      <span className="font-display relative z-10 text-sm font-bold text-amber-100">
                        {skill.cooldown.toFixed(1)}
                      </span>
                    </>
                  )}

                  {/* Gravierte Tasten-Plakette */}
                  <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 border border-amber-400/75 bg-stone-950 px-1.5 py-0.5 font-display text-[9px] font-bold tracking-wider text-amber-200">
                    {skill.key}
                  </span>
                </div>
                <span className="font-display mt-1 text-[9px] font-semibold tracking-wider text-amber-100/80 uppercase">
                  {skill.name.split(' ')[0]}
                </span>
              </div>
            );
          })}
        </div>

        {/* Kompakte gravierte Steuerungsleiste */}
        <div className="rpg-panel px-3 py-1 text-[10px] text-amber-100/75">
          <span className="font-bold text-amber-300">WASD</span> Laufen ·{' '}
          <span className="font-bold text-amber-300">Alt</span> Gehen ·{' '}
          <span className="font-bold text-amber-300">LMB</span> Kombo ·{' '}
          <span className="font-bold text-violet-300">Q/E/R/Shift</span> Skills ·{' '}
          <span className="font-bold text-sky-300">V</span> Schweben ·{' '}
          <span className="font-bold text-sky-300">T</span> Schnellreise ·{' '}
          <span className="font-bold text-amber-300">F</span> Interagieren ·{' '}
          <span className="font-bold text-amber-300">J</span> Chronik
        </div>
      </div>

      {/* ===================================================================
          TOAST-MELDUNG (UNTEN MITTE)
          =================================================================== */}
      {hud.toastMessage && !hud.activeDialogue && (
        <div className="rpg-parchment absolute bottom-24 left-1/2 -translate-x-1/2 px-6 py-2 text-center">
          <CornerFiligree color="border-amber-300/80" />
          <span className="font-display text-xs font-bold tracking-[0.14em] text-amber-100">
            {hud.toastMessage}
          </span>
        </div>
      )}

      {/* Klick-Hinweis wenn Maus frei ist */}
      {!hud.isPointerLocked && !hud.activeDialogue && !hud.questLogOpen && !hud.fastTravelOpen && (
        <button
          type="button"
          onClick={onResumePlay}
          className="rpg-panel pointer-events-auto absolute bottom-4 left-4 cursor-pointer px-4 py-2 text-left transition hover:border-amber-300"
        >
          <CornerFiligree color="border-amber-500/70" />
          <div className="font-display text-xs font-bold tracking-wider text-amber-200 uppercase">
            Ins Bild klicken · Kamera steuern
          </div>
          <div className="font-medieval text-sm italic text-amber-100/75">
            [ESC] Maus freigeben · [T] Wegschrein-Schnellreise · [V] Freiflug
          </div>
        </button>
      )}

      {/* ===================================================================
          SCHNELLREISE-WEGSCHREIN MODAL ([T] ODER KLICK AUF [REISE T])
          =================================================================== */}
      {hud.fastTravelOpen && (
        <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div className="rpg-parchment relative w-full max-w-xl p-6">
            <CornerFiligree color="border-amber-300" />
            <div className="flex items-center justify-between border-b border-amber-500/35 pb-3">
              <div>
                <div className="font-display text-[10px] font-bold tracking-[0.26em] text-sky-300 uppercase">
                  ✦ Wegschreine des Feuerkönigreichs
                </div>
                <h2 className="font-display mt-0.5 text-2xl font-bold tracking-wider text-amber-100">
                  Schnellreise
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onToggleFastTravel(false)}
                className="cursor-pointer border border-amber-500/60 bg-stone-950 px-3 py-1 font-display text-xs font-bold text-amber-200 hover:border-amber-300"
              >
                Schließen [ESC]
              </button>
            </div>

            <p className="font-medieval mt-2.5 text-base italic text-amber-100/80">
              Wähle einen entdeckten Wegschrein, um dich augenblicklich zwischen dem Startdorf Aschenbach,
              den Stadttoren, dem Großen Marktplatz und dem begehbaren Königsschloss zu teleportieren.
            </p>

            <div className="mt-4 grid gap-2.5">
              {hud.fastTravelPoints.map((pt) => (
                <button
                  key={pt.id}
                  type="button"
                  onClick={() => onFastTravelTo(pt.id)}
                  className="group flex cursor-pointer items-center justify-between border border-amber-600/45 bg-stone-950/85 px-4 py-3 text-left transition hover:border-sky-300 hover:bg-sky-950/35"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sky-300 transition group-hover:scale-125">✦</span>
                      <span className="font-display text-sm font-bold tracking-wider text-amber-100 group-hover:text-sky-100">
                        {pt.name}
                      </span>
                    </div>
                    <div className="font-medieval mt-0.5 text-sm italic text-amber-200/75">
                      {pt.subtitle}
                    </div>
                  </div>
                  <div className="flex flex-col items-end">
                    <span className="font-mono text-xs font-bold text-sky-300">{pt.distance} m</span>
                    <span className="font-display mt-0.5 text-[9px] tracking-widest text-amber-300/80 uppercase">
                      Reisen →
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          MITTELALTERLICHE KAMPAGNEN-CHRONIK / QUEST-LOG ([J])
          =================================================================== */}
      {hud.questLogOpen && (
        <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div className="rpg-parchment relative max-h-[86vh] w-full max-w-2xl overflow-y-auto p-6">
            <CornerFiligree color="border-amber-300" />
            <div className="flex items-center justify-between border-b border-amber-500/35 pb-3">
              <div>
                <div className="font-display text-[10px] font-bold tracking-[0.26em] text-amber-300 uppercase">
                  Chronik von Sonnenfeste
                </div>
                <h2 className="font-display mt-0.5 text-2xl font-bold tracking-wider text-amber-100">
                  Hauptstory & Ritter-Status
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onToggleQuestLog(false)}
                className="cursor-pointer border border-amber-500/60 bg-stone-950 px-3 py-1 font-display text-xs font-bold text-amber-200 hover:border-amber-300"
              >
                Schließen [J]
              </button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2.5 text-center">
              <div className="border border-amber-600/35 bg-stone-950/80 p-2.5">
                <div className="font-display text-[10px] tracking-widest text-amber-400 uppercase">Stufe / ANG</div>
                <div className="font-display mt-1 text-lg font-bold text-amber-100">
                  Lv.{hud.level} · ⚔ {hud.attackPower}
                </div>
              </div>
              <div className="border border-amber-600/35 bg-stone-950/80 p-2.5">
                <div className="font-display text-[10px] tracking-widest text-amber-400 uppercase">Besiegt</div>
                <div className="font-display mt-1 text-lg font-bold text-amber-100">{hud.defeatedCount}</div>
              </div>
              <div className="border border-amber-600/35 bg-stone-950/80 p-2.5">
                <div className="font-display text-[10px] tracking-widest text-amber-400 uppercase">Upgrades</div>
                <div className="font-medieval mt-1 text-sm font-semibold text-amber-200">
                  {hud.upgrades.smithForgedBlade ? '✓ Klinge ' : '○ Klinge '}
                  {hud.upgrades.guildShadowBlessing ? '✓ Segen' : '○ Segen'}
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              {hud.quest.chapters.map((ch) => (
                <div
                  key={ch.chapter}
                  className={`border p-4 ${
                    ch.status === 'active'
                      ? 'border-amber-400/75 bg-amber-950/20'
                      : ch.status === 'completed'
                        ? 'border-emerald-500/45 bg-emerald-950/15'
                        : 'border-stone-700/60 bg-stone-950/60 opacity-65'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-sm font-bold tracking-wider text-amber-100">
                      {ch.title}
                    </span>
                    <span className="font-display text-[10px] font-bold tracking-widest text-amber-300 uppercase">
                      {ch.status === 'completed' ? '✓ Vollendet' : ch.status === 'active' ? '✦ Aktiv' : 'Gesperrt'}
                    </span>
                  </div>
                  <div className="font-medieval text-sm italic text-amber-200/75">{ch.subtitle}</div>
                  <ul className="mt-2 space-y-1 text-xs">
                    {ch.objectives.map((obj) => (
                      <li
                        key={obj.text}
                        className={obj.done ? 'text-emerald-300 line-through opacity-80' : 'text-amber-50'}
                      >
                        {obj.done ? '✓ ' : '▸ '}
                        {obj.text}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 border-t border-amber-500/20 pt-1.5 text-[11px] text-amber-300/90">
                    Belohnung: {ch.rewardText}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          MITTELALTERLICHE DIALOGBOX (TYPEWRITER)
          =================================================================== */}
      {hud.activeDialogue && currentDialogueLine && (
        <div className="pointer-events-auto absolute right-6 bottom-6 left-6 z-30 mx-auto max-w-3xl">
          <div className="rpg-parchment relative px-6 py-5">
            <CornerFiligree color="border-amber-300" />
            <div className="flex items-center justify-between border-b border-amber-500/30 pb-2">
              <div className="flex items-baseline gap-2.5">
                <span className="font-display text-lg font-bold tracking-wider text-amber-200">
                  {currentDialogueLine.speaker}
                </span>
                <span className="font-medieval text-sm italic text-amber-300/80">
                  — {currentDialogueLine.role}
                </span>
              </div>
              <button
                type="button"
                onClick={onCloseDialogue}
                className="cursor-pointer border border-amber-600/50 bg-stone-950/90 px-2.5 py-0.5 font-display text-[10px] text-amber-200 hover:border-amber-300"
              >
                ESC
              </button>
            </div>

            <p className="font-medieval mt-3 min-h-[60px] text-xl leading-relaxed text-amber-50">
              {typedText}
              {!isDialogueDoneTyping && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-amber-300" />}
            </p>

            <div className="mt-3 flex items-center justify-end gap-2.5">
              {isLastDialogueLine && hud.activeDialogue.actionButtonLabel && hud.activeDialogue.actionType !== 'none' ? (
                <button
                  type="button"
                  onClick={onDialogueAction}
                  className="cursor-pointer border border-amber-300 bg-gradient-to-b from-amber-600 to-amber-800 px-5 py-2 font-display text-xs font-bold tracking-wider text-amber-50 uppercase shadow-[0_0_16px_rgba(245,158,11,0.35)] hover:brightness-110"
                >
                  {hud.activeDialogue.actionButtonLabel}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onAdvanceDialogue}
                  className="cursor-pointer border border-amber-400/80 bg-stone-900 px-5 py-2 font-display text-xs font-bold tracking-wider text-amber-100 uppercase hover:border-amber-200 hover:bg-amber-950/70"
                >
                  {isLastDialogueLine ? 'Abschied nehmen [F]' : 'Weiter [F]'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
