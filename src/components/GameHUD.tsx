import React, { useEffect, useRef, useState } from 'react';
import {
  Compass,
  Crosshair,
  Diamond,
  Flame,
  Shield,
  Sparkles,
  Swords,
  Upload,
  Zap,
} from 'lucide-react';
import type { HUDState } from '../game/types';

interface GameHUDProps {
  hud: HUDState;
  isDraggingFile: boolean;
  onAdvanceDialogue: () => void;
  onAcceptQuest: () => void;
  onCompleteQuest: () => void;
  onCloseDialogue: () => void;
  onResumePlay: () => void;
  onUploadModel: (file: File) => void;
}

export const GameHUD: React.FC<GameHUDProps> = ({
  hud,
  isDraggingFile,
  onAdvanceDialogue,
  onAcceptQuest,
  onCompleteQuest,
  onCloseDialogue,
  onResumePlay,
  onUploadModel,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Typewriter-Effekt für die Anime-Dialogbox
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
    }, 18);
    return () => window.clearInterval(interval);
  }, [fullText, hud.activeDialogue?.npcId, hud.activeDialogue?.lineIndex]);

  const isTypingFinished = typedCount >= fullText.length;
  const isLastLine = hud.activeDialogue
    ? hud.activeDialogue.lineIndex >= hud.activeDialogue.lines.length - 1
    : false;

  const hpPct = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
  const energyPct = Math.max(0, Math.min(100, (hud.shadowEnergy / Math.max(1, hud.maxShadowEnergy)) * 100));
  const xpPct = Math.max(0, Math.min(100, (hud.xp / Math.max(1, hud.xpToNext)) * 100));

  // Kreisförmiger SVG-Cooldown für Schatten-Teleportation
  const cdRatio = hud.shadowTeleportCooldown / Math.max(0.01, hud.shadowTeleportMaxCooldown);
  const circleRadius = 26;
  const circleCircumference = 2 * Math.PI * circleRadius;
  const dashOffset = circleCircumference * (1 - cdRatio);
  const shadowReady = hud.shadowTeleportCooldown <= 0.01 && hud.shadowEnergy >= 20;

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

      {/* Zeitlupen-Banner oben Mitte während Schatten-Teleport-Zielen */}
      {hud.isShadowAiming && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2 rounded-full border border-purple-400/50 bg-slate-950/75 px-4 py-1.5 backdrop-blur-md shadow-[0_0_25px_rgba(168,85,247,0.45)]">
            <Sparkles className="h-4 w-4 text-purple-300 animate-spin" />
            <span className="font-display text-xs font-bold tracking-[0.2em] text-purple-100 uppercase">
              Schatten-Sicht · 0.1x Zeitlupe
            </span>
            <span className="rounded bg-purple-500/30 px-1.5 py-0.5 text-[11px] font-semibold text-purple-200">
              {hud.shadowTargetDistance.toFixed(1)}m / {hud.shadowTeleportMaxRange}m
            </span>
          </div>
          <div className="rounded-full bg-slate-950/70 px-3 py-0.5 text-[11px] text-purple-200/90 backdrop-blur-sm border border-purple-400/20">
            <span className="font-semibold text-white">Linksklick</span> Teleportieren &nbsp;|&nbsp;{' '}
            <span className="font-semibold text-white">Rechtsklick / Shift / ESC</span> Abbrechen
          </div>
        </div>
      )}

      {/* 2. GEGNER-HP-BALKEN (3D -> 2D PROJIZIERT) */}
      {hud.enemyMarkers.map((enemy) => {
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

      {/* 3. SCHWEBENDE SCHADENSZAHLEN */}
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
          <span
            className={`font-display font-extrabold drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] ${
              d.isPlayerHit
                ? 'text-lg text-rose-400'
                : d.isAmbush
                  ? 'text-3xl text-fuchsia-300'
                  : d.isCrit
                    ? 'text-2xl text-amber-300'
                    : 'text-lg text-white'
            }`}
          >
            {d.isPlayerHit ? `-${d.amount}` : d.amount}
          </span>
        </div>
      ))}

      {/* 4. SCHWEBENDES NPC-INTERAKTIONS-PROMPT ([E] SPRECHEN) */}
      {hud.nearbyNPC && !hud.activeDialogue && !hud.isShadowAiming && (
        <div
          className="fixed -translate-x-1/2 -translate-y-full flex flex-col items-center gap-1 transition-all duration-75"
          style={{ left: hud.nearbyNPC.screenX, top: hud.nearbyNPC.screenY }}
        >
          <div className="flex items-center gap-2 rounded-full border border-amber-300/45 bg-slate-950/80 px-3.5 py-1.5 backdrop-blur-md shadow-[0_4px_20px_rgba(0,0,0,0.65)]">
            <span className="flex h-5 w-5 items-center justify-center rounded bg-amber-400 text-[11px] font-extrabold text-slate-950 shadow">
              E
            </span>
            <span className="text-xs font-semibold text-amber-50">
              Sprechen <span className="text-amber-300/90">· {hud.nearbyNPC.name}</span>
            </span>
          </div>
        </div>
      )}

      {/* 5. OBEN LINKS: CHARAKTER-STATUS + EIGENES .VRM/.GLB LADEN */}
      <div className="fixed top-4 left-4 flex flex-col gap-2">
        <div className="w-76 rounded-2xl border border-amber-200/20 bg-slate-950/65 p-3.5 backdrop-blur-md shadow-[0_8px_32px_rgba(0,0,0,0.45)]">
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
                  <span>{hud.playerTitle}</span>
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
                title="Eigenes VRoid .vrm- oder .glb-Charaktermodell laden (oder einfach ins Fenster ziehen)"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1 rounded-lg border border-amber-300/30 bg-slate-900/80 px-2 py-1 text-[10px] font-semibold text-amber-100 hover:border-amber-300 hover:bg-slate-800 transition cursor-pointer"
              >
                <Upload className="h-3 w-3 text-amber-300" />
                <span>.vrm/.glb</span>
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

          {/* Dezenter EP-Streifen */}
          <div className="h-1 w-full overflow-hidden rounded-full bg-slate-900/80">
            <div
              className="h-full bg-gradient-to-r from-amber-400 to-yellow-200 transition-all duration-300"
              style={{ width: `${xpPct}%` }}
            />
          </div>
        </div>

        {/* Aktiver Schatten-Hinterhalt Buff */}
        {hud.ambushBuffRemaining > 0 && (
          <div className="flex items-center gap-2 rounded-xl border border-fuchsia-400/55 bg-purple-950/80 px-3 py-1.5 backdrop-blur-md shadow-[0_0_20px_rgba(192,132,252,0.5)]">
            <Flame className="h-4 w-4 text-fuchsia-300 animate-pulse" />
            <div className="flex flex-col">
              <span className="text-[11px] font-bold tracking-wider text-fuchsia-100 uppercase">
                Schatten-Hinterhalt aktiv
              </span>
              <span className="text-[10px] text-purple-200/90">
                Nächster Hieb +120% Schaden ({hud.ambushBuffRemaining.toFixed(1)}s)
              </span>
            </div>
          </div>
        )}
      </div>

      {/* 6. OBEN RECHTS: AKTIVE QUEST-ANZEIGE MIT FORTSCHRITTSZÄHLER */}
      <div className="fixed top-4 right-4 w-76 rounded-2xl border border-amber-300/25 bg-slate-950/65 p-3.5 backdrop-blur-md shadow-[0_8px_32px_rgba(0,0,0,0.45)]">
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Diamond className="h-3.5 w-3.5 fill-amber-400 text-amber-300" />
            <span className="text-[10px] font-bold tracking-[0.18em] text-amber-300 uppercase">
              Aktive Quest
            </span>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              hud.quest.status === 'completed'
                ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/35'
                : hud.quest.status === 'ready_to_turn_in'
                  ? 'bg-amber-400/25 text-amber-200 border border-amber-300/45 animate-pulse'
                  : 'bg-purple-500/20 text-purple-200 border border-purple-400/30'
            }`}
          >
            {hud.quest.status === 'available'
              ? 'Verfügbar'
              : hud.quest.status === 'active'
                ? 'In Arbeit'
                : hud.quest.status === 'ready_to_turn_in'
                  ? 'Abgeben!'
                  : 'Abgeschlossen'}
          </span>
        </div>

        <div className="font-display text-sm font-bold text-slate-50">{hud.quest.title}</div>
        <p className="mt-1 text-xs leading-relaxed text-slate-300">{hud.quest.objective}</p>

        {hud.quest.status !== 'available' && (
          <div className="mt-2.5">
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="text-slate-300">Schatten-Plünderer besiegt</span>
              <span className="font-mono font-bold text-amber-300">
                {hud.quest.current} / {hud.quest.target}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900/90 border border-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all duration-300"
                style={{ width: `${(hud.quest.current / Math.max(1, hud.quest.target)) * 100}%` }}
              />
            </div>
          </div>
        )}

        <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-400">
          <Compass className="h-3 w-3 text-amber-300/80" />
          <span>
            {hud.quest.status === 'active'
              ? 'Südlich durch das Stadttor zu den Ruinen'
              : 'Zentraler Steinplatz · Gildenführer Aldric'}
          </span>
        </div>
      </div>

      {/* 7. MITTE: DEZENTES FADENKREUZ (VERFÄRBT SICH IM SCHATTEN-TELEPORT-MODUS VIOLETT) */}
      {!hud.activeDialogue && (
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

      {/* 8. TOAST-BENACHRICHTIGUNG */}
      {hud.toastMessage && (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 rounded-full border border-amber-300/40 bg-slate-950/80 px-5 py-2 text-xs font-semibold tracking-wide text-amber-100 backdrop-blur-md shadow-[0_6px_28px_rgba(0,0,0,0.55)]">
          {hud.toastMessage}
        </div>
      )}

      {/* 9. UNTEN RECHTS: SCHATTEN-TELEPORTATION [SHIFT], KOMBO-INDIKATOR & STEUERUNGSLEISTE */}
      <div className="fixed right-4 bottom-4 flex flex-col items-end gap-2.5">
        <div className="flex items-end gap-3">
          {/* 3-Hit-Schwert-Kombo-Indikator */}
          <div className="flex flex-col items-end gap-1 rounded-2xl border border-amber-200/20 bg-slate-950/65 px-3.5 py-2.5 backdrop-blur-md">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-widest text-slate-300 uppercase">
              <Swords className="h-3.5 w-3.5 text-amber-300" />
              <span>Klingen-Kombo</span>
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

          {/* Fähigkeits-Icon: Schatten-Teleportation [SHIFT] mit kreisförmigem Cooldown */}
          <div className="flex flex-col items-center gap-1">
            <div
              className={`relative flex h-16 w-16 items-center justify-center rounded-full border-2 backdrop-blur-md transition-all duration-200 ${
                hud.isShadowAiming
                  ? 'border-fuchsia-300 bg-purple-900/80 scale-105 shadow-[0_0_26px_rgba(192,132,252,0.85)]'
                  : shadowReady
                    ? 'border-purple-400/70 bg-slate-950/75 shadow-[0_0_18px_rgba(147,51,234,0.45)]'
                    : 'border-slate-600/50 bg-slate-950/80 opacity-80'
              }`}
            >
              <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 60 60">
                <circle
                  cx="30"
                  cy="30"
                  r={circleRadius}
                  fill="none"
                  stroke="rgba(148,163,184,0.16)"
                  strokeWidth="3.5"
                />
                {hud.shadowTeleportCooldown > 0.01 && (
                  <circle
                    cx="30"
                    cy="30"
                    r={circleRadius}
                    fill="none"
                    stroke="#c084fc"
                    strokeWidth="3.5"
                    strokeDasharray={circleCircumference}
                    strokeDashoffset={dashOffset}
                    strokeLinecap="round"
                  />
                )}
              </svg>

              {hud.shadowTeleportCooldown > 0.05 ? (
                <span className="font-mono text-sm font-bold text-purple-200">
                  {hud.shadowTeleportCooldown.toFixed(1)}
                </span>
              ) : (
                <Zap
                  className={`h-6 w-6 ${
                    hud.isShadowAiming ? 'text-fuchsia-200' : 'text-purple-300'
                  }`}
                />
              )}

              <span className="absolute -bottom-2 rounded border border-purple-300/45 bg-slate-950 px-1.5 py-0.2 text-[9px] font-extrabold tracking-wider text-purple-200">
                SHIFT
              </span>
            </div>
            <span className="mt-1 text-[10px] font-semibold tracking-wide text-purple-100/90 drop-shadow">
              Schatten-Teleport
            </span>
          </div>
        </div>

        {/* Kompakte Hinweis-Leiste */}
        <div className="rounded-xl border border-white/12 bg-slate-950/60 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur-md">
          <span className="font-semibold text-amber-200">WASD</span> Bewegen
          <span className="mx-1.5 text-slate-600">|</span>
          <span className="font-semibold text-amber-200">Maus</span> Umschauen &amp; Zoom
          <span className="mx-1.5 text-slate-600">|</span>
          <span className="font-semibold text-amber-200">Linksklick</span> Angriff
          <span className="mx-1.5 text-slate-600">|</span>
          <span className="font-semibold text-purple-300">Shift</span> Schatten-Teleportation
          <span className="mx-1.5 text-slate-600">|</span>
          <span className="font-semibold text-amber-200">E</span> Interagieren
        </div>
      </div>

      {/* 10. ANIME-DIALOGBOX MIT TYPEWRITER-EFFEKT */}
      {hud.activeDialogue && currentDialogueLine && (
        <div className="pointer-events-auto fixed inset-x-0 bottom-7 z-30 flex justify-center px-4">
          <div className="w-full max-w-2xl rounded-2xl border border-amber-300/35 bg-slate-950/88 p-5 backdrop-blur-xl shadow-[0_14px_48px_rgba(0,0,0,0.75)]">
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
                {isLastLine && hud.activeDialogue.canAcceptQuest ? (
                  <button
                    type="button"
                    onClick={onAcceptQuest}
                    className="rounded-lg border border-amber-300/60 bg-gradient-to-r from-amber-500 to-yellow-400 px-4 py-1.5 text-xs font-extrabold text-slate-950 shadow-[0_0_18px_rgba(245,158,11,0.45)] hover:brightness-110 transition cursor-pointer"
                  >
                    Quest annehmen [E]
                  </button>
                ) : isLastLine && hud.activeDialogue.canCompleteQuest ? (
                  <button
                    type="button"
                    onClick={onCompleteQuest}
                    className="rounded-lg border border-emerald-300/60 bg-gradient-to-r from-emerald-400 to-amber-300 px-4 py-1.5 text-xs font-extrabold text-slate-950 shadow-[0_0_18px_rgba(52,211,153,0.45)] hover:brightness-110 transition cursor-pointer"
                  >
                    Belohnung abholen [E]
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
                    {isLastLine ? 'Verstanden [E]' : 'Weiter [E]'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 11. DEZENTER KLICK-ZUM-SPIELEN HINWEIS (OHNE DIE 3D-WELT ZU VERDECKEN) */}
      {!hud.isPointerLocked && !hud.activeDialogue && (
        <div className="pointer-events-auto fixed bottom-6 left-1/2 -translate-x-1/2">
          <button
            type="button"
            onClick={onResumePlay}
            className="flex items-center gap-2.5 rounded-full border border-amber-300/45 bg-slate-950/75 px-5 py-2.5 text-xs font-semibold text-amber-100 backdrop-blur-md shadow-[0_8px_30px_rgba(0,0,0,0.6)] hover:border-amber-300 hover:bg-slate-900/85 transition cursor-pointer"
          >
            <span className="h-2 w-2 rounded-full bg-amber-400 animate-ping" />
            <span>Klicke ins Spielfenster für Maus-Steuerung (ESC gibt Maus frei)</span>
          </button>
        </div>
      )}
    </div>
  );
};
