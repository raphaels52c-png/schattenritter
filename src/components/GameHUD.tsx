import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  Compass,
  Crosshair,
  Crown,
  Diamond,
  Flame,
  Gauge,
  Hammer,
  Lock,
  Shield,
  Sparkles,
  Swords,
  Upload,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import type { GraphicsQuality, HUDState, SkillSlotHUD } from '../game/types';

interface GameHUDProps {
  hud: HUDState;
  isDraggingFile: boolean;
  onAdvanceDialogue: () => void;
  onDialogueAction: () => void;
  onCloseDialogue: () => void;
  onToggleQuestLog: (open?: boolean) => void;
  onSetGraphicsQuality: (quality: GraphicsQuality) => void;
  onResumePlay: () => void;
  onUploadModel: (file: File) => void;
}

const QUALITY_OPTIONS: { id: GraphicsQuality; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Med' },
  { id: 'high', label: 'High' },
];

export const GameHUD: React.FC<GameHUDProps> = ({
  hud,
  isDraggingFile,
  onAdvanceDialogue,
  onDialogueAction,
  onCloseDialogue,
  onToggleQuestLog,
  onSetGraphicsQuality,
  onResumePlay,
  onUploadModel,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const currentDialogueLine = hud.activeDialogue
    ? hud.activeDialogue.lines[hud.activeDialogue.lineIndex]
    : null;
  const fullText = currentDialogueLine?.text ?? '';
  const [typedCount, setTypedCount] = useState(0);

  useEffect(() => {
    setTypedCount(0);
    if (!fullText) return;
    const interval = window.setInterval(() => {
      setTypedCount((prev) => {
        if (prev >= fullText.length) {
          window.clearInterval(interval);
          return prev;
        }
        return prev + 1;
      });
    }, 16);
    return () => window.clearInterval(interval);
  }, [fullText, hud.activeDialogue?.npcId, hud.activeDialogue?.lineIndex]);

  const isTypingFinished = typedCount >= fullText.length;
  const isLastLine = hud.activeDialogue
    ? hud.activeDialogue.lineIndex >= hud.activeDialogue.lines.length - 1
    : false;

  const hpPct = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
  const energyPct = Math.max(0, Math.min(100, (hud.shadowEnergy / Math.max(1, hud.maxShadowEnergy)) * 100));
  const xpPct = Math.max(0, Math.min(100, (hud.xp / Math.max(1, hud.xpToNext)) * 100));

  const renderSkillIcon = (slot: SkillSlotHUD) => {
    const colorClass = slot.active
      ? 'text-fuchsia-200'
      : slot.key === 'R'
        ? 'text-fuchsia-300'
        : slot.key === 'SHIFT'
          ? 'text-purple-300'
          : slot.key === 'E'
            ? 'text-sky-300'
            : 'text-violet-200';
    if (slot.key === 'Q') return <Swords className={`h-5 w-5 ${colorClass}`} />;
    if (slot.key === 'E') return <Wind className={`h-5 w-5 ${colorClass}`} />;
    if (slot.key === 'R') return <Sparkles className={`h-5 w-5 ${colorClass}`} />;
    return <Zap className={`h-5 w-5 ${colorClass}`} />;
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden select-none">
      {/* DRAG & DROP OVERLAY FÜR EIGENE .VRM / .GLB CHARAKTERMODELLE */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-md">
          <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-amber-300/75 bg-slate-900/85 px-10 py-8 shadow-[0_0_50px_rgba(251,191,36,0.25)]">
            <Upload className="h-10 w-10 text-amber-300 animate-bounce" />
            <div className="font-display text-lg font-bold tracking-wide text-amber-100">
              3D-Charakter loslassen (.vrm oder .glb)
            </div>
            <p className="text-xs text-slate-300">
              VRoid Studio .vrm- &amp; .glb-Dateien werden automatisch skaliert, geriggt &amp; animiert.
            </p>
          </div>
        </div>
      )}

      {/* 1. ATMOSPHÄRISCHE SCHATTEN-VIGNETTE IM TELEPORT-ZEITLUPEN-MODUS */}
      <div
        className={`fixed inset-0 transition-opacity duration-200 ${
          hud.isShadowAiming ? 'opacity-100 shadow-vignette-pulse' : 'opacity-0'
        }`}
        style={{
          background:
            'radial-gradient(circle at center, rgba(18, 8, 34, 0.06) 36%, rgba(44, 12, 82, 0.45) 74%, rgba(6, 3, 14, 0.92) 100%)',
        }}
      />

      {/* 2. OBEN MITTE: BOSS-LEBENSBALKEN (SCHATTEN-KOMMANDANT VAEL) ODER ZEITLUPEN-BANNER */}
      {hud.isShadowAiming ? (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2 rounded-full border border-purple-400/50 bg-slate-950/80 px-4 py-1.5 backdrop-blur-md shadow-[0_0_25px_rgba(168,85,247,0.45)]">
            <Sparkles className="h-4 w-4 text-purple-300 animate-spin" />
            <span className="font-display text-xs font-bold tracking-[0.2em] text-purple-100 uppercase">
              Schatten-Sicht · 0.1x Zeitlupe
            </span>
            <span className="rounded bg-purple-500/30 px-1.5 py-0.5 text-[11px] font-semibold text-purple-200">
              {hud.shadowTargetDistance.toFixed(1)}m / {hud.shadowTeleportMaxRange}m
            </span>
          </div>
          <div className="rounded-full bg-slate-950/75 px-3 py-0.5 text-[11px] text-purple-200/90 backdrop-blur-sm border border-purple-400/20">
            <span className="font-semibold text-white">Linksklick</span> Teleportieren &nbsp;|&nbsp;{' '}
            <span className="font-semibold text-white">Rechtsklick / Shift / ESC</span> Abbrechen
          </div>
        </div>
      ) : hud.activeBoss ? (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 w-[min(460px,46vw)] rounded-2xl border border-fuchsia-400/40 bg-slate-950/82 px-5 py-3 backdrop-blur-md shadow-[0_10px_36px_rgba(0,0,0,0.65)]">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Crown className="h-4 w-4 text-fuchsia-300" />
              <span className="font-display text-sm font-bold tracking-wider text-fuchsia-100">
                {hud.activeBoss.name}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {hud.activeBoss.isTelegraphing && (
                <span className="rounded bg-rose-500/90 px-2 py-0.5 text-[10px] font-extrabold tracking-wider text-white animate-pulse">
                  SCHATTEN-ANGRIFF!
                </span>
              )}
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  hud.activeBoss.phase === 2
                    ? 'border border-fuchsia-400/60 bg-fuchsia-600/35 text-fuchsia-100'
                    : 'border border-purple-400/40 bg-purple-900/50 text-purple-200'
                }`}
              >
                Phase {hud.activeBoss.phase}
              </span>
            </div>
          </div>
          <div className="h-3 w-full overflow-hidden rounded-full border border-fuchsia-300/25 bg-slate-900/95">
            <div
              className={`h-full rounded-full transition-all duration-150 ${
                hud.activeBoss.phase === 2
                  ? 'bg-gradient-to-r from-rose-600 via-fuchsia-500 to-purple-300'
                  : 'bg-gradient-to-r from-purple-700 via-fuchsia-600 to-rose-400'
              }`}
              style={{ width: `${Math.max(0, Math.min(100, (hud.activeBoss.hp / Math.max(1, hud.activeBoss.maxHp)) * 100))}%` }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px] text-slate-300">
            <span>{hud.activeBoss.title}</span>
            <span className="font-mono font-bold text-fuchsia-200">
              {hud.activeBoss.hp} / {hud.activeBoss.maxHp} HP
            </span>
          </div>
        </div>
      ) : hud.isHoverMode ? (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2 rounded-full border border-sky-400/50 bg-slate-950/78 px-4 py-1.5 backdrop-blur-md shadow-[0_0_24px_rgba(56,189,248,0.32)]">
            <Wind className="h-4 w-4 text-sky-300 animate-pulse" />
            <span className="font-display text-xs font-bold tracking-[0.18em] text-sky-100 uppercase">
              Schwebemodus · Freier Flug
            </span>
            <span className="rounded bg-sky-500/25 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-200">
              Höhe {hud.altitude}m
            </span>
          </div>
          <div className="rounded-full border border-sky-300/20 bg-slate-950/72 px-3.5 py-0.5 text-[11px] text-slate-200/95 backdrop-blur-sm">
            <span className="font-semibold text-amber-200">WASD</span> 2.5x Flug &nbsp;|&nbsp;{' '}
            <span className="font-semibold text-sky-200">Leertaste</span> Hoch &nbsp;|&nbsp;{' '}
            <span className="font-semibold text-sky-200">C / Strg</span> Runter &nbsp;|&nbsp;{' '}
            <span className="font-semibold text-white">V</span> Landen
          </div>
        </div>
      ) : null}

      {/* 3. GEGNER-HP-BALKEN (3D -> 2D PROJIZIERT) */}
      {hud.enemyMarkers.map((enemy) => {
        if (enemy.isBoss) return null; // Boss hat eigenen großen Balken oben Mitte
        const pct = Math.max(0, Math.min(100, (enemy.hp / Math.max(1, enemy.maxHp)) * 100));
        return (
          <div
            key={enemy.id}
            className="fixed -translate-x-1/2 -translate-y-full flex flex-col items-center gap-0.5"
            style={{ left: enemy.screenX, top: enemy.screenY }}
          >
            <div className="flex items-center gap-1">
              {enemy.isTelegraphing && (
                <span className="rounded bg-rose-500 px-1 text-[10px] font-extrabold text-white animate-pulse shadow-[0_0_10px_rgba(244,63,94,0.9)]">
                  !
                </span>
              )}
              <span className="text-[11px] font-semibold tracking-wide text-slate-100 drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]">
                {enemy.name}
              </span>
            </div>
            <div className="h-1.5 w-24 overflow-hidden rounded-full border border-white/20 bg-slate-950/80 shadow-md">
              <div
                className={`h-full transition-all duration-100 ${
                  enemy.isTelegraphing
                    ? 'bg-gradient-to-r from-rose-500 to-amber-400'
                    : 'bg-gradient-to-r from-rose-600 to-rose-400'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}

      {/* 4. SCHWEBENDE SCHADENSZAHLEN */}
      {hud.damageNumbers.map((d) => (
        <div
          key={d.id}
          className="fixed animate-float-damage flex flex-col items-center"
          style={{ left: d.screenX, top: d.screenY }}
        >
          {d.label && (
            <span className="mb-0.5 whitespace-nowrap rounded bg-purple-950/85 px-1.5 py-0.5 text-[10px] font-extrabold tracking-widest text-purple-200 border border-purple-400/50 shadow-[0_0_12px_rgba(168,85,247,0.8)]">
              {d.label}
            </span>
          )}
          {d.amount > 0 && (
            <span
              className={`font-display font-extrabold drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] ${
                d.isPlayerHit
                  ? 'text-lg text-rose-400'
                  : d.isAmbush
                    ? 'text-3xl text-fuchsia-300'
                    : d.isSkill
                      ? 'text-2xl text-violet-200'
                      : d.isCrit
                        ? 'text-2xl text-amber-300'
                        : 'text-lg text-white'
              }`}
            >
              {d.isPlayerHit ? `-${d.amount}` : d.amount}
            </span>
          )}
        </div>
      ))}

      {/* 5. SCHWEBENDES INTERAKTIONS-PROMPT ([F] SPRECHEN / UNTERSUCHEN) */}
      {hud.nearbyInteract && !hud.activeDialogue && !hud.questLogOpen && !hud.isShadowAiming && (
        <div
          className="fixed -translate-x-1/2 -translate-y-full flex flex-col items-center gap-1 transition-all duration-75"
          style={{ left: hud.nearbyInteract.screenX, top: hud.nearbyInteract.screenY }}
        >
          <div
            className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 backdrop-blur-md shadow-[0_4px_20px_rgba(0,0,0,0.65)] ${
              hud.nearbyInteract.isStoryTarget
                ? 'border-amber-300/75 bg-slate-950/88 shadow-[0_0_20px_rgba(251,191,36,0.35)]'
                : 'border-amber-300/40 bg-slate-950/80'
            }`}
          >
            <span className="flex h-5 w-5 items-center justify-center rounded bg-amber-400 text-[11px] font-extrabold text-slate-950 shadow">
              F
            </span>
            <span className="text-xs font-semibold text-amber-50">
              {hud.nearbyInteract.actionVerb}{' '}
              <span className="text-amber-300/95">· {hud.nearbyInteract.name}</span>
            </span>
          </div>
        </div>
      )}

      {/* 6. OBEN LINKS: CHARAKTER-STATUS, ANGRIFFSKRAFT & .VRM/.GLB UPLOAD */}
      <div className="fixed top-4 left-4 flex flex-col gap-2">
        <div className="w-76 rounded-2xl border border-amber-200/20 bg-slate-950/68 p-3.5 backdrop-blur-md shadow-[0_8px_32px_rgba(0,0,0,0.45)]">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-purple-400/45 bg-gradient-to-br from-purple-700/80 to-slate-900 shadow-[0_0_15px_rgba(147,51,234,0.4)]">
                <Shield className="h-4 w-4 text-purple-200" />
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <h1 className="font-display text-sm font-bold tracking-wider text-amber-50">
                    {hud.playerName}
                  </h1>
                  <span className="rounded border border-emerald-400/40 bg-emerald-500/20 px-1.5 py-0.2 text-[9px] font-semibold uppercase text-emerald-200">
                    {hud.modelSource === 'loading'
                      ? 'LÄDT'
                      : hud.modelSource === 'vrm'
                        ? 'VRM'
                        : hud.modelSource === 'custom'
                          ? 'CUSTOM'
                          : 'GLB'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-300/85">
                  <span className="font-semibold text-amber-300">Lv. {hud.level}</span>
                  <span>·</span>
                  <span className="text-orange-200 font-semibold">{hud.attackPower} ANG</span>
                  <span>·</span>
                  <span className="truncate max-w-[115px]">{hud.playerTitle}</span>
                </div>
              </div>
            </div>

            <div className="pointer-events-auto">
              <input
                ref={fileInputRef}
                type="file"
                accept=".vrm,.glb"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUploadModel(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                title="Eigenes VRoid .vrm- oder .glb-Charaktermodell laden"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1 rounded-lg border border-amber-300/30 bg-slate-900/80 px-2 py-1 text-[10px] font-semibold text-amber-100 hover:border-amber-300 hover:bg-slate-800 transition cursor-pointer"
              >
                <Upload className="h-3 w-3 text-amber-300" />
                <span>.vrm</span>
              </button>
            </div>
          </div>

          {/* HP-Balken */}
          <div className="mb-2">
            <div className="mb-0.5 flex items-center justify-between text-[11px]">
              <span className="font-semibold tracking-wide text-rose-200/90">HP</span>
              <span className="font-mono font-semibold text-slate-100">
                {hud.hp} / {hud.maxHp}
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-900/90 border border-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-rose-600 via-rose-500 to-amber-300 transition-all duration-150"
                style={{ width: `${hpPct}%` }}
              />
            </div>
          </div>

          {/* Schatten-Energie-Balken */}
          <div className="mb-2">
            <div className="mb-0.5 flex items-center justify-between text-[11px]">
              <span className="font-semibold tracking-wide text-purple-200/90">Schatten-Energie</span>
              <span className="font-mono font-semibold text-purple-100">
                {hud.shadowEnergy} / {hud.maxShadowEnergy}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900/90 border border-purple-300/15">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-600 via-purple-500 to-fuchsia-400 transition-all duration-100"
                style={{ width: `${energyPct}%` }}
              />
            </div>
          </div>

          {/* EP-Streifen */}
          <div className="flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-slate-900/80">
              <div
                className="h-full bg-gradient-to-r from-amber-400 to-yellow-200 transition-all duration-300"
                style={{ width: `${xpPct}%` }}
              />
            </div>
            <span className="text-[9px] font-mono text-amber-200/80">
              EP {hud.xp}/{hud.xpToNext}
            </span>
          </div>
        </div>

        {/* Aktive Buffs (Hinterhalt & Unverwundbarkeit) */}
        {hud.ambushBuffRemaining > 0 && (
          <div className="flex items-center gap-2 rounded-xl border border-fuchsia-400/55 bg-purple-950/85 px-3 py-1.5 backdrop-blur-md shadow-[0_0_20px_rgba(192,132,252,0.5)]">
            <Flame className="h-4 w-4 text-fuchsia-300 animate-pulse" />
            <div className="flex flex-col">
              <span className="text-[11px] font-bold tracking-wider text-fuchsia-100 uppercase">
                Schatten-Hinterhalt aktiv
              </span>
              <span className="text-[10px] text-purple-200/90">
                Nächster Hieb kritisch ({hud.ambushBuffRemaining.toFixed(1)}s)
              </span>
            </div>
          </div>
        )}
        {hud.isInvulnerable && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-300/60 bg-indigo-950/85 px-3 py-1.5 backdrop-blur-md shadow-[0_0_20px_rgba(168,85,247,0.55)]">
            <Sparkles className="h-4 w-4 text-amber-300 animate-spin" />
            <span className="text-[11px] font-bold tracking-wider text-amber-100 uppercase">
              Domäne der Schatten · Unverwundbar
            </span>
          </div>
        )}
      </div>

      {/* 7. OBEN RECHTS: GRAFIK-SCHALTER (LOW / MED / HIGH) + FPS + KLICKBARES STORY-QUEST-PANEL */}
      <div className="fixed top-4 right-4 flex w-80 flex-col gap-2">
        {/* Grafik-Preset & Live-FPS-Anzeige */}
        <div className="pointer-events-auto flex items-center justify-between rounded-xl border border-white/15 bg-slate-950/72 px-3 py-1.5 backdrop-blur-md shadow-lg">
          <div className="flex items-center gap-1.5 text-[11px]">
            <Gauge
              className={`h-3.5 w-3.5 ${
                hud.fps >= 45 ? 'text-emerald-400' : hud.fps >= 28 ? 'text-amber-300' : 'text-rose-400'
              }`}
            />
            <span className="font-mono font-bold text-slate-100">{hud.fps} FPS</span>
          </div>

          <div className="flex items-center gap-1">
            <span className="mr-1 text-[10px] font-medium text-slate-400">Grafik:</span>
            {QUALITY_OPTIONS.map((opt) => {
              const active = hud.graphicsQuality === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSetGraphicsQuality(opt.id)}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition cursor-pointer ${
                    active
                      ? 'bg-amber-400 text-slate-950 shadow-[0_0_10px_rgba(251,191,36,0.45)]'
                      : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Aktive Story-Kampagne (Klick öffnet Quest-Log [J]) */}
        <button
          type="button"
          onClick={() => onToggleQuestLog(true)}
          className="pointer-events-auto text-left rounded-2xl border border-amber-300/30 bg-slate-950/70 p-3.5 backdrop-blur-md shadow-[0_8px_32px_rgba(0,0,0,0.45)] hover:border-amber-300/60 hover:bg-slate-950/82 transition cursor-pointer"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Diamond className="h-3.5 w-3.5 fill-amber-400 text-amber-300" />
              <span className="text-[10px] font-bold tracking-[0.15em] text-amber-300 uppercase">
                {hud.quest.chapterTitle}
              </span>
            </div>
            <span className="flex items-center gap-1 rounded-md border border-amber-300/35 bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
              <BookOpen className="h-2.5 w-2.5" />
              [J] Log
            </span>
          </div>

          <div className="font-display text-sm font-bold text-slate-50">{hud.quest.title}</div>
          <p className="mt-1 text-xs leading-relaxed text-slate-200">{hud.quest.objective}</p>

          {hud.quest.target > 1 && (
            <div className="mt-2.5">
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="text-slate-300">{hud.quest.progressLabel ?? 'Fortschritt'}</span>
                <span className="font-mono font-bold text-amber-300">
                  {hud.quest.current} / {hud.quest.target}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900/90 border border-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all duration-300"
                  style={{ width: `${Math.min(100, (hud.quest.current / Math.max(1, hud.quest.target)) * 100)}%` }}
                />
              </div>
            </div>
          )}

          <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-400">
            <Compass className="h-3 w-3 shrink-0 text-amber-300/80" />
            <span className="truncate">{hud.quest.hint}</span>
          </div>
        </button>

        {/* Upgrade-Hinweis nach Kapitel 2 */}
        {((hud.upgrades.smithAvailable && !hud.upgrades.smithForgedBlade) ||
          (hud.upgrades.guildAvailable && !hud.upgrades.guildShadowBlessing)) && (
          <div className="flex items-center gap-2 rounded-xl border border-orange-400/45 bg-orange-950/75 px-3 py-1.5 text-[11px] text-orange-100 backdrop-blur-md">
            <Hammer className="h-3.5 w-3.5 shrink-0 text-orange-300" />
            <span>Upgrades bereit bei Schmied Torben &amp; Aldric!</span>
          </div>
        )}
      </div>

      {/* 8. MITTE: DEZENTES FADENKREUZ */}
      {!hud.activeDialogue && !hud.questLogOpen && (
        <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          {hud.isShadowAiming ? (
            <div className="relative flex items-center justify-center">
              <Crosshair
                className={`h-8 w-8 transition-transform duration-150 ${
                  hud.shadowTargetValid
                    ? 'text-purple-300 scale-110 drop-shadow-[0_0_12px_rgba(192,132,252,0.95)]'
                    : 'text-rose-400 scale-95 drop-shadow-[0_0_10px_rgba(244,63,94,0.85)]'
                }`}
              />
              <div className="absolute h-2 w-2 rounded-full bg-fuchsia-300 shadow-[0_0_8px_#e879f9]" />
            </div>
          ) : (
            <div className="relative flex items-center justify-center opacity-70">
              <div className="h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_6px_rgba(0,0,0,0.9)]" />
              <div className="absolute h-4 w-4 rounded-full border border-white/35" />
            </div>
          )}
        </div>
      )}

      {/* 9. TOAST-BENACHRICHTIGUNG */}
      {hud.toastMessage && (
        <div className="fixed top-28 left-1/2 -translate-x-1/2 rounded-full border border-amber-300/45 bg-slate-950/85 px-5 py-2 text-xs font-semibold tracking-wide text-amber-100 backdrop-blur-md shadow-[0_6px_28px_rgba(0,0,0,0.6)]">
          {hud.toastMessage}
        </div>
      )}

      {/* 10. UNTEN RECHTS: VOLLSTÄNDIGE KAMPF-SKILL-LEISTE (Q, E, R, SHIFT) + KOMBO + STEUERUNG */}
      <div className="fixed right-4 bottom-4 flex flex-col items-end gap-2.5">
        <div className="flex items-end gap-3">
          {/* 3-Hit-Klingen-Kombo */}
          <div className="flex flex-col items-end gap-1 rounded-2xl border border-amber-200/20 bg-slate-950/68 px-3 py-2 backdrop-blur-md">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-widest text-slate-300 uppercase">
              <Swords className="h-3.5 w-3.5 text-amber-300" />
              <span>Kombo</span>
            </div>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3].map((step) => {
                const active = hud.comboStep >= step;
                return (
                  <div
                    key={step}
                    className={`flex h-6 w-6 items-center justify-center rounded-md border text-[11px] font-bold transition-all duration-150 ${
                      active
                        ? step === 3
                          ? 'border-fuchsia-300 bg-fuchsia-500/40 text-white scale-110 shadow-[0_0_12px_rgba(217,70,239,0.85)]'
                          : 'border-purple-300 bg-purple-500/35 text-white scale-105 shadow-[0_0_10px_rgba(168,85,247,0.7)]'
                        : 'border-white/15 bg-slate-900/70 text-slate-500'
                    }`}
                  >
                    {step}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4 Kampf-Skills: [Q] Schattenhieb, [E] Schattenvorstoß, [R] Domäne der Schatten, [SHIFT] Teleport */}
          <div className="flex items-end gap-2.5">
            {hud.skills.map((slot) => {
              const isUltimate = slot.key === 'R';
              const r = 24;
              const circ = 2 * Math.PI * r;
              const ratio = slot.cooldown / Math.max(0.01, slot.maxCooldown);
              const dashOffset = circ * (1 - ratio);
              const notEnoughEnergy = hud.shadowEnergy < slot.energyCost && slot.cooldown <= 0.01;

              return (
                <div key={slot.key} className="flex flex-col items-center gap-1">
                  <div
                    className={`relative flex items-center justify-center rounded-full border-2 backdrop-blur-md transition-all duration-150 ${
                      isUltimate ? 'h-16 w-16' : 'h-14 w-14'
                    } ${
                      slot.active
                        ? 'border-fuchsia-300 bg-purple-900/85 scale-105 shadow-[0_0_24px_rgba(217,70,239,0.85)]'
                        : slot.ready
                          ? isUltimate
                            ? 'border-fuchsia-400/80 bg-slate-950/80 shadow-[0_0_20px_rgba(192,132,252,0.55)]'
                            : 'border-purple-400/65 bg-slate-950/78 shadow-[0_0_14px_rgba(147,51,234,0.38)]'
                          : 'border-slate-600/50 bg-slate-950/82 opacity-75'
                    }`}
                  >
                    <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 56 56">
                      <circle cx="28" cy="28" r={r} fill="none" stroke="rgba(148,163,184,0.16)" strokeWidth="3.2" />
                      {slot.cooldown > 0.01 && (
                        <circle
                          cx="28"
                          cy="28"
                          r={r}
                          fill="none"
                          stroke={isUltimate ? '#f0abfc' : '#c084fc'}
                          strokeWidth="3.4"
                          strokeDasharray={circ}
                          strokeDashoffset={dashOffset}
                          strokeLinecap="round"
                        />
                      )}
                    </svg>

                    {slot.cooldown > 0.05 ? (
                      <span className="font-mono text-xs font-bold text-purple-200">{slot.cooldown.toFixed(1)}</span>
                    ) : (
                      renderSkillIcon(slot)
                    )}

                    {/* Energiekosten oben rechts */}
                    <span
                      className={`absolute -top-1.5 -right-1 rounded-full border px-1 text-[8px] font-bold ${
                        notEnoughEnergy
                          ? 'border-rose-400/60 bg-rose-950 text-rose-200'
                          : 'border-purple-400/40 bg-slate-950 text-purple-200'
                      }`}
                    >
                      {slot.energyCost}
                    </span>

                    {/* Tasten-Badge unten */}
                    <span
                      className={`absolute -bottom-2 rounded border px-1.5 py-0.2 text-[9px] font-extrabold tracking-wider ${
                        isUltimate
                          ? 'border-fuchsia-300/60 bg-fuchsia-950 text-fuchsia-200'
                          : 'border-purple-300/45 bg-slate-950 text-purple-200'
                      }`}
                    >
                      {slot.key}
                    </span>
                  </div>
                  <span className="mt-1 max-w-[72px] truncate text-center text-[9px] font-semibold tracking-wide text-slate-200/90 drop-shadow">
                    {slot.name}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Kompakte Steuerungs-Leiste */}
        <div className="rounded-xl border border-white/12 bg-slate-950/65 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur-md">
          <span className="font-semibold text-amber-200">WASD</span> Laufen
          <span className="mx-1.5 text-slate-600">|</span>
          <span className="font-semibold text-amber-200">Alt</span> Gehen
          <span className="mx-1.5 text-slate-600">|</span>
          <span className="font-semibold text-amber-200">LMB</span> Kombo
          <span className="mx-1.5 text-slate-600">|</span>
          <span className="font-semibold text-purple-300">Q / E / R</span> Skills
          <span className="mx-1.5 text-slate-600">|</span>
          <span className="font-semibold text-purple-300">Shift</span> Teleport
          <span className="mx-1.5 text-slate-600">|</span>
          <span className={hud.isHoverMode ? 'font-bold text-sky-300' : 'font-semibold text-sky-200'}>
            [V] Schweben{hud.isHoverMode ? ' (AN)' : ''}
          </span>
          <span className="mx-1.5 text-slate-600">|</span>
          <span className="font-semibold text-amber-200">F</span> Interagieren
          <span className="mx-1.5 text-slate-600">|</span>
          <span className="font-semibold text-amber-200">J</span> Quest-Log
        </div>
      </div>

      {/* 11. INTERAKTIVES STORY-QUEST-LOG MODAL ([J] ODER KLICK AUF QUEST-PANEL) */}
      {hud.questLogOpen && (
        <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-slate-950/72 p-4 backdrop-blur-md">
          <div className="w-full max-w-4xl rounded-3xl border border-amber-300/35 bg-slate-950/92 p-6 shadow-[0_20px_70px_rgba(0,0,0,0.85)]">
            <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-3.5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-300/45 bg-amber-400/15">
                  <BookOpen className="h-5 w-5 text-amber-300" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-bold tracking-wide text-amber-100">
                    Chronik von Sonnenfeste · Hauptstory
                  </h2>
                  <p className="text-xs text-slate-400">
                    Folge dem goldenen Lichtstrahl in der Spielwelt für das aktuelle Kapitelziel.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onToggleQuestLog(false)}
                className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition cursor-pointer"
              >
                <X className="h-4 w-4" />
                <span>Schließen [J / ESC]</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              {/* Linke 2 Spalten: Alle 3 Kapitel */}
              <div className="flex flex-col gap-3 md:col-span-2">
                {hud.quest.chapters.map((ch) => (
                  <div
                    key={ch.chapter}
                    className={`rounded-2xl border p-4 transition ${
                      ch.status === 'active'
                        ? 'border-amber-300/55 bg-amber-950/20 shadow-[0_0_24px_rgba(251,191,36,0.12)]'
                        : ch.status === 'completed'
                          ? 'border-emerald-400/35 bg-emerald-950/15'
                          : 'border-white/10 bg-slate-900/55 opacity-65'
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-display text-sm font-bold text-slate-50">{ch.title}</div>
                        <div className="text-[11px] text-slate-400">{ch.subtitle}</div>
                      </div>
                      <span
                        className={`flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                          ch.status === 'completed'
                            ? 'border border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
                            : ch.status === 'active'
                              ? 'border border-amber-300/50 bg-amber-400/20 text-amber-200'
                              : 'border-white/10 bg-slate-800 text-slate-400'
                        }`}
                      >
                        {ch.status === 'locked' && <Lock className="h-3 w-3" />}
                        {ch.status === 'completed'
                          ? 'Abgeschlossen'
                          : ch.status === 'active'
                            ? 'Aktiv'
                            : 'Gesperrt'}
                      </span>
                    </div>

                    <ul className="space-y-1.5 text-xs">
                      {ch.objectives.map((obj, idx) => (
                        <li
                          key={idx}
                          className={`flex items-start gap-2 ${
                            obj.done ? 'text-emerald-200/90 line-through decoration-emerald-400/60' : 'text-slate-200'
                          }`}
                        >
                          {obj.done ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          ) : (
                            <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300/70" />
                          )}
                          <span>{obj.text}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="mt-2.5 border-t border-white/8 pt-2 text-[11px] text-amber-200/85">
                      Belohnung: <span className="font-semibold text-amber-100">{ch.rewardText}</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Rechte Spalte: Statuswerte & Schmied-/Gilden-Upgrades */}
              <div className="flex flex-col gap-3">
                <div className="rounded-2xl border border-white/12 bg-slate-900/75 p-4">
                  <div className="mb-2.5 text-xs font-bold tracking-wider text-amber-300 uppercase">
                    Kaels Statuswerte
                  </div>
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Stufe &amp; Titel</span>
                      <span className="font-semibold text-slate-100">Lv. {hud.level}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Maximale HP</span>
                      <span className="font-mono font-bold text-rose-300">{hud.maxHp}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Angriffskraft</span>
                      <span className="font-mono font-bold text-orange-300">{hud.attackPower} ANG</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Schatten-Energie</span>
                      <span className="font-mono font-bold text-purple-300">{hud.maxShadowEnergy}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Besiegte Gegner</span>
                      <span className="font-mono font-bold text-amber-200">{hud.defeatedCount}</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-purple-400/25 bg-slate-900/75 p-4">
                  <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold tracking-wider text-purple-300 uppercase">
                    <Hammer className="h-3.5 w-3.5" />
                    <span>Gilden- &amp; Schmied-Upgrades</span>
                  </div>
                  <div className="space-y-2.5 text-xs">
                    <div className="rounded-xl border border-white/10 bg-slate-950/60 p-2.5">
                      <div className="flex items-center justify-between font-semibold text-slate-100">
                        <span>Schattenstahl-Klinge</span>
                        <span
                          className={`text-[10px] ${
                            hud.upgrades.smithForgedBlade
                              ? 'text-emerald-300'
                              : hud.upgrades.smithAvailable
                                ? 'text-amber-300'
                                : 'text-slate-500'
                          }`}
                        >
                          {hud.upgrades.smithForgedBlade
                            ? 'Geschmiedet'
                            : hud.upgrades.smithAvailable
                              ? 'Bereit bei Torben!'
                              : 'Ab Kap. 2'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">+12 Angriff · +35 Max HP</div>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-slate-950/60 p-2.5">
                      <div className="flex items-center justify-between font-semibold text-slate-100">
                        <span>Schatten-Segen der Gilde</span>
                        <span
                          className={`text-[10px] ${
                            hud.upgrades.guildShadowBlessing
                              ? 'text-emerald-300'
                              : hud.upgrades.guildAvailable
                                ? 'text-purple-300'
                                : 'text-slate-500'
                          }`}
                        >
                          {hud.upgrades.guildShadowBlessing
                            ? 'Aktiv'
                            : hud.upgrades.guildAvailable
                              ? 'Bereit bei Aldric!'
                              : 'Ab Kap. 2'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">+30 Max Energie · +6 Angriff</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 12. ANIME-DIALOGBOX MIT TYPEWRITER-EFFEKT */}
      {hud.activeDialogue && currentDialogueLine && (
        <div className="pointer-events-auto fixed inset-x-0 bottom-7 z-30 flex justify-center px-4">
          <div className="w-full max-w-2xl rounded-2xl border border-amber-300/35 bg-slate-950/90 p-5 backdrop-blur-xl shadow-[0_14px_48px_rgba(0,0,0,0.75)]">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span
                  className="h-3 w-3 rounded-full shadow"
                  style={{ backgroundColor: hud.activeDialogue.accentColor }}
                />
                <span className="font-display text-base font-bold tracking-wide text-amber-100">
                  {currentDialogueLine.speaker}
                </span>
                <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[11px] text-slate-300">
                  {currentDialogueLine.role}
                </span>
              </div>
              <span className="text-[11px] text-slate-400">
                {hud.activeDialogue.lineIndex + 1} / {hud.activeDialogue.lines.length}
              </span>
            </div>

            <p className="min-h-[3.5rem] text-sm leading-relaxed text-slate-100">
              {fullText.slice(0, typedCount)}
              {!isTypingFinished && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-amber-300" />}
            </p>

            <div className="mt-4 flex items-center justify-between">
              <button
                type="button"
                onClick={onCloseDialogue}
                className="rounded-lg border border-white/15 bg-slate-900/70 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition cursor-pointer"
              >
                Schließen [ESC]
              </button>

              <div className="flex items-center gap-2">
                {isLastLine && hud.activeDialogue.actionButtonLabel && hud.activeDialogue.actionType !== 'none' ? (
                  <button
                    type="button"
                    onClick={onDialogueAction}
                    className="rounded-lg border border-amber-300/60 bg-gradient-to-r from-amber-500 to-yellow-400 px-4 py-1.5 text-xs font-extrabold text-slate-950 shadow-[0_0_18px_rgba(245,158,11,0.45)] hover:brightness-110 transition cursor-pointer"
                  >
                    {hud.activeDialogue.actionButtonLabel}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (!isTypingFinished) {
                        setTypedCount(fullText.length);
                      } else {
                        onAdvanceDialogue();
                      }
                    }}
                    className="rounded-lg border border-amber-300/45 bg-amber-400/20 px-4 py-1.5 text-xs font-bold text-amber-100 hover:bg-amber-400/30 transition cursor-pointer"
                  >
                    {isLastLine ? 'Verstanden [F]' : 'Weiter [F]'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 13. DEZENTER KLICK-ZUM-SPIELEN HINWEIS */}
      {!hud.isPointerLocked && !hud.activeDialogue && !hud.questLogOpen && (
        <div className="pointer-events-auto fixed bottom-6 left-1/2 -translate-x-1/2">
          <button
            type="button"
            onClick={onResumePlay}
            className="flex items-center gap-2.5 rounded-full border border-amber-300/45 bg-slate-950/78 px-5 py-2.5 text-xs font-semibold text-amber-100 backdrop-blur-md shadow-[0_8px_30px_rgba(0,0,0,0.6)] hover:border-amber-300 hover:bg-slate-900/88 transition cursor-pointer"
          >
            <span className="h-2 w-2 rounded-full bg-amber-400 animate-ping" />
            <span>Klicke ins Spielfenster für Maus-Steuerung (ESC gibt Maus frei)</span>
          </button>
        </div>
      )}
    </div>
  );
};
