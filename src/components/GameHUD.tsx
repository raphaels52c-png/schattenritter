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

      {/* R-Ultimate Cinematic Speedlines, Letterbox & Impact Flash */}
      {(hud.isUltCinematic || hud.ultFlashAlpha > 0.02) && (
        <div className="pointer-events-none absolute inset-0 z-20">
          {hud.isUltCinematic && (
            <>
              <div className="absolute top-0 right-0 left-0 h-10 bg-gradient-to-b from-black/85 to-transparent" />
              <div className="absolute right-0 bottom-0 left-0 h-10 bg-gradient-to-t from-black/85 to-transparent" />
            </>
          )}
          <div
            className="ult-speedlines absolute inset-0 transition-opacity duration-150"
            style={{ opacity: hud.isUltCinematic ? 0.65 : Math.min(0.45, hud.ultFlashAlpha * 0.45) }}
          />
          {hud.ultFlashAlpha > 0.02 && (
            <div
              className="absolute inset-0"
              style={{
                opacity: Math.min(0.55, hud.ultFlashAlpha * 0.55),
                background:
                  'radial-gradient(circle at 50% 48%, rgba(250, 245, 255, 0.92) 0%, rgba(192, 132, 252, 0.55) 38%, rgba(88, 28, 135, 0.25) 75%, transparent 100%)',
              }}
            />
          )}
        </div>
      )}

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
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm">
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

      {/* Gegner-HP-Balken über normalen Gegnern (schlank & freigestellt) */}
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
                className={`mb-0.5 text-[10px] font-bold tracking-wider uppercase drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] ${
                  enemy.isTelegraphing ? 'text-amber-300' : 'text-white/90'
                }`}
              >
                {enemy.isTelegraphing ? '⚔ ANGRIFF!' : enemy.name}
              </span>
              <div className="wuwa-bar-clip h-1.5 w-24 overflow-hidden bg-slate-950/80 ring-1 ring-white/15">
                <div
                  className="h-full bg-gradient-to-r from-rose-600 to-rose-400 transition-all duration-150"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          </div>
        );
      })}

      {/* Aufploppende 3D-Schadenszahlen (Wuthering Waves Style) */}
      {hud.damageNumbers.map((dmg) => (
        <div
          key={dmg.id}
          className="animate-float-damage absolute"
          style={{ left: `${dmg.screenX}px`, top: `${dmg.screenY}px` }}
        >
          <div className="flex flex-col items-center">
            {dmg.label && (
              <span className="mb-0.5 rounded-full bg-fuchsia-950/75 px-2 py-0.5 text-[9px] font-extrabold tracking-[0.2em] text-amber-200 uppercase ring-1 ring-amber-300/50">
                {dmg.label}
              </span>
            )}
            {dmg.amount > 0 && (
              <span
                className={`font-display leading-none font-black tracking-tight ${
                  dmg.isPlayerHit
                    ? 'text-xl text-rose-400 drop-shadow-[0_2px_6px_rgba(0,0,0,0.98)]'
                    : dmg.isAmbush
                      ? 'text-4xl text-fuchsia-300 drop-shadow-[0_0_14px_rgba(232,121,249,0.95)]'
                      : dmg.isSkill
                        ? 'text-3xl text-violet-200 drop-shadow-[0_0_12px_rgba(167,139,250,0.9)]'
                        : dmg.isCrit
                          ? 'text-3xl text-amber-300 drop-shadow-[0_0_10px_rgba(251,191,36,0.92)]'
                          : 'text-xl text-white drop-shadow-[0_2px_5px_rgba(0,0,0,0.95)]'
                }`}
              >
                {dmg.isPlayerHit ? `-${dmg.amount}` : dmg.amount}
              </span>
            )}
          </div>
        </div>
      ))}

      {/* ===================================================================
          OBEN MITTE: FREIGESTELLTE BOSS-HP + STAGGER-LEISTE ODER REGIONEN-HEADER
          =================================================================== */}
      <div className="pointer-events-none absolute top-4 left-1/2 flex -translate-x-1/2 flex-col items-center gap-2">
        {hud.activeBoss ? (
          <div className="w-[480px] max-w-[92vw]">
            <div className="mb-1 flex items-baseline justify-between gap-3">
              <div className="flex items-baseline gap-2">
                <span className="rounded bg-rose-950/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300 ring-1 ring-amber-400/50">
                  Lv.{hud.activeBoss.level}
                </span>
                <span className="font-display text-sm font-bold tracking-wider text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
                  {hud.activeBoss.name}
                </span>
                <span className="text-[11px] font-medium text-amber-200/80 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
                  · {hud.activeBoss.title}
                </span>
              </div>
              <span className="font-mono text-xs font-bold text-rose-200 tabular-nums drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
                {hud.activeBoss.hp} / {hud.activeBoss.maxHp}
              </span>
            </div>

            {/* Schlanke Boss-HP-Leiste */}
            <div className="wuwa-bar-clip h-2.5 w-full overflow-hidden bg-slate-950/80 ring-1 ring-white/20">
              <div
                className="h-full bg-gradient-to-r from-rose-700 via-rose-500 to-fuchsia-400 transition-all duration-150"
                style={{ width: `${Math.max(0, Math.min(100, (hud.activeBoss.hp / hud.activeBoss.maxHp) * 100))}%` }}
              />
            </div>

            {/* Boss Stagger-/Haltungsleiste direkt darunter */}
            <div className="mt-1 flex items-center gap-2">
              <div className="wuwa-bar-clip h-1.5 flex-1 overflow-hidden bg-slate-950/75 ring-1 ring-white/15">
                <div
                  className={`h-full transition-all duration-150 ${
                    hud.activeBoss.isBroken
                      ? 'animate-pulse bg-gradient-to-r from-amber-300 via-white to-fuchsia-300'
                      : 'bg-gradient-to-r from-amber-400/90 to-amber-100'
                  }`}
                  style={{
                    width: `${Math.max(0, Math.min(100, (hud.activeBoss.stagger / Math.max(1, hud.activeBoss.maxStagger)) * 100))}%`,
                  }}
                />
              </div>
              <span className="font-mono text-[9px] font-bold tracking-wider text-amber-200/90 uppercase drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
                {hud.activeBoss.isBroken
                  ? 'STAGGER BREAK · 1,5×'
                  : `${hud.activeBoss.stagger}/${hud.activeBoss.maxStagger}`}
              </span>
            </div>

            {hud.activeBoss.isTelegraphing && (
              <div className="mt-1 text-center text-[10px] font-extrabold tracking-[0.22em] text-amber-300 uppercase drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
                ⚠ Schwerer Schatten-Angriff — Ausweichen mit [Shift] oder [E]
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-3 px-4 py-0.5">
            <span className="h-px w-8 bg-gradient-to-r from-transparent to-amber-300/75" />
            <span className="font-display text-[11px] font-bold tracking-[0.26em] text-white/90 uppercase drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
              {hud.currentRegion}
            </span>
            <span className="h-px w-8 bg-gradient-to-l from-transparent to-amber-300/75" />
          </div>
        )}

        {/* Schatten-Teleportation Ziel-Banner */}
        {hud.isShadowAiming && (
          <div className="rounded-full bg-slate-950/75 px-5 py-1.5 text-center ring-1 ring-violet-400/60 backdrop-blur-md">
            <span className="text-[11px] font-bold tracking-[0.18em] text-violet-200 uppercase">
              Schatten-Sicht 0.1×
            </span>
            <span className="mx-2 text-white/30">|</span>
            <span className="text-[11px] text-white/90">
              {hud.shadowTargetValid
                ? `${hud.shadowTargetDistance.toFixed(1)}m / ${hud.shadowTeleportMaxRange}m · LMB Teleport · RMB Abbruch`
                : 'Ziel blockiert oder im Wasser'}
            </span>
          </div>
        )}
      </div>

      {/* ===================================================================
          OBEN RECHTS: MINIMALE FPS/QUALITY-PILL + DEZENTER QUEST-TRACKER [J]
          =================================================================== */}
      <div className="absolute top-4 right-4 flex flex-col items-end gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full bg-slate-950/60 px-3 py-1 ring-1 ring-white/15 backdrop-blur-md">
          <div className="flex items-center gap-1.5 border-r border-white/15 pr-2 font-mono text-[10px]">
            <span className={`font-bold ${fpsColor}`}>{hud.fps} FPS</span>
            <span className="text-white/35">·</span>
            <span className="text-white/75" title="Aktive WebGL Draw-Calls">
              {hud.drawCalls} DC
            </span>
          </div>

          <div className="flex items-center gap-0.5">
            {QUALITY_OPTIONS.map((opt) => {
              const active = hud.graphicsQuality === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onSetGraphicsQuality(opt.value)}
                  className={`cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase transition ${
                    active ? 'bg-violet-500/80 text-white' : 'text-white/60 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="cursor-pointer rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-white/80 transition hover:border-amber-300/60 hover:text-amber-200"
            title="Eigenes VRoid .vrm oder .glb Charaktermodell laden"
          >
            .VRM
          </button>

          <button
            type="button"
            onClick={() => onToggleFastTravel()}
            className="flex cursor-pointer items-center gap-1 rounded-full bg-sky-500/25 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-sky-200 uppercase ring-1 ring-sky-400/50 transition hover:bg-sky-500/40"
            title="Schnellreise-Wegschreine öffnen [T]"
          >
            <span>✦</span>
            <span>Reise [T]</span>
          </button>
        </div>

        {/* Minimaler, randloser Quest-Tracker (mit feinem Gold-Akzentstrich) */}
        <button
          type="button"
          onClick={() => onToggleQuestLog()}
          className="pointer-events-auto w-[285px] cursor-pointer border-r-2 border-amber-400/80 bg-gradient-to-l from-slate-950/70 via-slate-950/45 to-transparent py-2 pr-3 pl-4 text-right transition hover:from-slate-950/85"
        >
          <div className="flex items-center justify-end gap-2">
            <span className="text-[10px] font-bold tracking-[0.18em] text-amber-300/95 uppercase drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
              {hud.quest.chapterTitle}
            </span>
            <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-200">
              [J]
            </span>
          </div>

          <div className="mt-1 text-xs font-bold tracking-wide text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
            {hud.quest.title}
          </div>
          <p className="mt-0.5 text-[11px] leading-snug text-white/80 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
            {hud.quest.objective}
          </p>

          {hud.quest.target > 1 && (
            <div className="mt-1.5 flex items-center justify-end gap-2">
              <div className="h-1 w-28 overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-amber-200 transition-all duration-300"
                  style={{ width: `${Math.min(100, (hud.quest.current / Math.max(1, hud.quest.target)) * 100)}%` }}
                />
              </div>
              <span className="font-mono text-[10px] font-bold text-amber-200">
                {hud.quest.current}/{hud.quest.target}
              </span>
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
              : 'h-2 w-2 border-white/60 bg-white/15'
          }`}
        >
          <div className={`h-1 w-1 rounded-full ${hud.isShadowAiming ? 'bg-violet-200' : 'bg-white/90'}`} />
        </div>
      </div>

      {hud.nearbyInteract && !hud.activeDialogue && !hud.questLogOpen && !hud.fastTravelOpen && (
        <div
          className="absolute -translate-x-1/2 -translate-y-full"
          style={{ left: `${hud.nearbyInteract.screenX}px`, top: `${hud.nearbyInteract.screenY - 12}px` }}
        >
          <div className="flex items-center gap-2 rounded-full bg-slate-950/75 px-3.5 py-1.5 ring-1 ring-white/20 backdrop-blur-md">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 font-mono text-[11px] font-black text-slate-950">
              F
            </span>
            <span className="text-xs font-bold text-white">{hud.nearbyInteract.name}</span>
            <span className="text-[11px] text-amber-300">· {hud.nearbyInteract.actionVerb}</span>
          </div>
        </div>
      )}

      {/* ===================================================================
          UNTEN MITTE: ZENTRIERTE AAA-HP-LEISTE + VIOLETTE SCHATTEN-WELLENLEISTE
          =================================================================== */}
      {!hud.activeDialogue && (
        <div className="pointer-events-none absolute bottom-5 left-1/2 w-[340px] -translate-x-1/2 sm:w-[400px]">
          <div className="mb-1 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="rounded bg-amber-400/20 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-amber-300 ring-1 ring-amber-300/40">
                Lv.{hud.level}
              </span>
              <span className="font-display text-xs font-bold tracking-wider text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
                {hud.playerName}
              </span>
              {hud.isSprinting && (
                <span className="rounded-full bg-violet-500/35 px-2 py-0.5 text-[9px] font-bold tracking-widest text-violet-100 ring-1 ring-violet-300/50">
                  SPRINT
                </span>
              )}
              {hud.ambushBuffRemaining > 0 && (
                <span className="rounded-full bg-fuchsia-500/35 px-2 py-0.5 text-[9px] font-bold tracking-widest text-fuchsia-100 ring-1 ring-fuchsia-300/50">
                  HINTERHALT {hud.ambushBuffRemaining.toFixed(1)}s
                </span>
              )}
              {hud.isHoverMode && (
                <span className="rounded-full bg-sky-500/35 px-2 py-0.5 text-[9px] font-bold tracking-widest text-sky-100 ring-1 ring-sky-300/50">
                  SCHWEBEN {hud.altitude}m
                </span>
              )}
            </div>
            <div className="flex items-baseline gap-2 font-mono tabular-nums drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
              <span className="text-[10px] font-semibold text-amber-200/80">⚔ {hud.attackPower}</span>
              <span className="text-xs font-extrabold text-white">
                {hud.hp} <span className="text-white/55">/ {hud.maxHp}</span>
              </span>
            </div>
          </div>

          {/* Leuchtende violette Schatten-Energie-Wellenleiste direkt über HP */}
          <div className="wuwa-bar-clip relative mb-1 h-2 w-full overflow-hidden bg-slate-950/75 ring-1 ring-violet-300/30">
            <div
              className="wuwa-energy-wave h-full shadow-[0_0_12px_rgba(168,85,247,0.85)] transition-all duration-150"
              style={{ width: `${energyPct}%` }}
            />
          </div>

          {/* Scharf geschnittene zentrierte HP-Leiste */}
          <div className="wuwa-bar-clip relative h-3 w-full overflow-hidden bg-slate-950/85 ring-1 ring-white/25">
            <div
              className={`h-full transition-all duration-200 ${
                hpPct < 35
                  ? 'animate-pulse bg-gradient-to-r from-rose-600 to-rose-400'
                  : 'bg-gradient-to-r from-emerald-500 via-teal-300 to-white'
              }`}
              style={{ width: `${hpPct}%` }}
            />
          </div>

          {/* Feine goldene EP-Faser direkt darunter */}
          <div className="mt-1 h-[2px] w-full overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full bg-gradient-to-r from-amber-500 to-amber-200 transition-all duration-300"
              style={{ width: `${xpPct}%` }}
            />
          </div>
        </div>
      )}

      {/* ===================================================================
          UNTEN RECHTS: FREIGESTELLTE RUNDE SKILL-ICONS (Q / E / R / SHIFT)
          =================================================================== */}
      <div className="absolute right-5 bottom-5 flex flex-col items-end gap-2">
        {/* Minimale Kombo-Pips */}
        <div className="flex items-center gap-1.5 pr-1">
          {ROMAN_COMBO.map((num, i) => {
            const active = hud.comboStep >= i + 1;
            return (
              <span
                key={num}
                className={`font-display text-[10px] font-bold transition-all ${
                  active
                    ? 'scale-110 text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.9)]'
                    : 'text-white/30'
                }`}
              >
                {num}
              </span>
            );
          })}
        </div>

        {/* 4 Runde freigestellte Skill-Orbs */}
        <div className="flex items-end gap-3">
          {hud.skills.map((skill) => {
            const onCooldown = skill.cooldown > 0.05;
            const ratio = onCooldown ? Math.min(1, skill.cooldown / Math.max(0.1, skill.maxCooldown)) : 0;
            const isUlt = skill.key === 'R';
            const size = isUlt ? 62 : 54;
            const r = size / 2 - 3.5;
            const circ = 2 * Math.PI * r;
            const strokeDashoffset = circ * (1 - ratio);

            return (
              <div key={skill.key} className="flex flex-col items-center">
                <div
                  className={`relative flex items-center justify-center rounded-full bg-slate-950/60 backdrop-blur-md transition-all ${
                    skill.active
                      ? 'scale-105 text-violet-200 ring-2 ring-violet-300 shadow-[0_0_20px_rgba(192,132,252,0.8)]'
                      : skill.ready
                        ? isUlt
                          ? 'text-amber-200 ring-2 ring-amber-300/90 shadow-[0_0_16px_rgba(251,191,36,0.45)]'
                          : 'text-white ring-1 ring-violet-300/65 shadow-[0_0_12px_rgba(139,92,246,0.3)]'
                        : 'text-white/35 opacity-65 ring-1 ring-white/15'
                  }`}
                  style={{ width: `${size}px`, height: `${size}px` }}
                >
                  <SkillRuneIcon skillKey={skill.key} />

                  {onCooldown && (
                    <>
                      <div className="absolute inset-0 rounded-full bg-slate-950/70" />
                      <svg className="absolute inset-0 -rotate-90" width={size} height={size}>
                        <circle
                          cx={size / 2}
                          cy={size / 2}
                          r={r}
                          fill="none"
                          stroke={isUlt ? '#fbbf24' : '#c084fc'}
                          strokeWidth="3"
                          strokeDasharray={circ}
                          strokeDashoffset={strokeDashoffset}
                        />
                      </svg>
                      <span className="relative z-10 font-mono text-xs font-extrabold text-white">
                        {skill.cooldown.toFixed(1)}
                      </span>
                    </>
                  )}

                  <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 rounded-full bg-slate-950/90 px-1.5 py-[1px] font-mono text-[9px] font-bold text-white/90 ring-1 ring-white/25">
                    {skill.key}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-1 text-[10px] font-medium tracking-wide text-white/65 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
          <span className="text-white/90">WASD</span> · <span className="text-violet-300">Strg</span> Sprint ·{' '}
          <span className="text-white/90">LMB</span> · <span className="text-violet-300">Q/E/R/Shift</span> ·{' '}
          <span className="text-sky-300">V</span> Schweben · <span className="text-amber-300">F/T/J</span>
        </div>
      </div>

      {/* ===================================================================
          TOAST-MELDUNG (ÜBER ZENTRIERTER HP-LEISTE)
          =================================================================== */}
      {hud.toastMessage && !hud.activeDialogue && (
        <div className="absolute bottom-24 left-1/2 -translate-x-1/2 rounded-full bg-slate-950/75 px-5 py-1.5 text-center ring-1 ring-amber-300/45 backdrop-blur-md">
          <span className="text-xs font-bold tracking-[0.14em] text-amber-100">{hud.toastMessage}</span>
        </div>
      )}

      {/* Klick-Hinweis wenn Maus frei ist */}
      {!hud.isPointerLocked && !hud.activeDialogue && !hud.questLogOpen && !hud.fastTravelOpen && (
        <button
          type="button"
          onClick={onResumePlay}
          className="pointer-events-auto absolute bottom-5 left-5 cursor-pointer rounded-xl bg-slate-950/70 px-4 py-2 text-left ring-1 ring-white/15 backdrop-blur-md transition hover:ring-violet-300/60"
        >
          <div className="text-xs font-bold tracking-wider text-amber-200 uppercase">
            Ins Bild klicken · Kamera steuern
          </div>
          <div className="mt-0.5 text-[11px] text-white/70">
            [ESC] Maus frei · [Strg] Sprint · [V] Freiflug · [T] Wegschrein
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
