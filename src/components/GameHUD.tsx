import React, { useEffect, useRef, useState } from 'react';
import { getLang, localizeRegionName, setLang, subscribeLang, t, type Lang } from '../game/i18n';
import type { GraphicsQuality, HUDState, InventoryItemId, SkillSlotHUD } from '../game/types';

interface GameHUDProps {
  hud: HUDState;
  isDraggingFile: boolean;
  onStartPrologue: () => void;
  onContinueSave: () => void;
  onStartFreeMode: () => void;
  onSkipCutscene: () => void;
  onReturnToTitle: () => void;
  onContinueFreeExplore: () => void;
  onToggleInventory: (open?: boolean) => void;
  onUseInventoryItem: (itemId: InventoryItemId) => void;
  onClosePosterModal: () => void;
  onToggleHoverMode: () => void;
  onToggleAudioMute: () => void;
  onSetAudioVolume: (volume: number) => void;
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

const LangToggle: React.FC<{ lang: Lang; compact?: boolean }> = ({ lang, compact = false }) => (
  <div
    className={`flex items-center overflow-hidden border border-amber-500/40 bg-black/50 font-display text-[10px] font-bold tracking-wider ${
      compact ? 'border-r' : ''
    }`}
    title={t('lang_toggle_title')}
  >
    {(['en', 'de'] as const).map((code) => {
      const active = lang === code;
      return (
        <button
          key={code}
          type="button"
          onClick={() => setLang(code)}
          className={`cursor-pointer px-1.5 py-0.5 uppercase transition ${
            active
              ? 'bg-amber-500/35 text-amber-100'
              : 'text-amber-100/50 hover:text-amber-100'
          }`}
        >
          {code}
        </button>
      );
    })}
  </div>
);

const SpeakerIcon: React.FC<{ muted: boolean }> = ({ muted }) =>
  muted ? (
    <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M11 5 6 9H2v6h4l5 4V5Z" strokeLinejoin="round" />
      <path d="m22 9-6 6M16 9l6 6" strokeLinecap="round" />
    </svg>
  ) : (
    <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M11 5 6 9H2v6h4l5 4V5Z" strokeLinejoin="round" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" strokeLinecap="round" />
    </svg>
  );

const ItemGlyph: React.FC<{ icon: InventoryItemId | 'gold' | 'potion' | 'elixir' | 'whetstone' | 'poster' }> = ({
  icon,
}) => {
  if (icon === 'potion' || icon === 'health_potion') {
    return (
      <svg className="h-6 w-6 text-rose-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M9 3h6M10 3v3l-4.5 6.5A4 4 0 0 0 8.8 19h6.4a4 4 0 0 0 3.3-6.5L14 6V3" strokeLinejoin="round" />
        <path d="M7.5 14h9" strokeLinecap="round" className="text-rose-200" />
      </svg>
    );
  }
  if (icon === 'elixir' || icon === 'shadow_elixir') {
    return (
      <svg className="h-6 w-6 text-violet-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M10 3h4v3l5 7-7 8-7-8 5-7V3Z" strokeLinejoin="round" />
        <path d="M12 10v6M9.5 13h5" strokeLinecap="round" />
      </svg>
    );
  }
  if (icon === 'whetstone' || icon === 'rusty_whetstone') {
    return (
      <svg className="h-6 w-6 text-slate-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M4 15 14 5l6 4-10 10-6-4Z" strokeLinejoin="round" />
        <path d="m14 9 3-4M18 11l3-1" strokeLinecap="round" className="text-amber-300" />
      </svg>
    );
  }
  return (
    <svg className="h-6 w-6 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
      <path d="M8 8h7M8 12h7M8 16h4" strokeLinecap="round" />
    </svg>
  );
};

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
  onStartPrologue,
  onContinueSave,
  onStartFreeMode,
  onSkipCutscene,
  onReturnToTitle,
  onContinueFreeExplore,
  onToggleInventory,
  onUseInventoryItem,
  onClosePosterModal,
  onToggleHoverMode,
  onToggleAudioMute,
  onSetAudioVolume,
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
  const [lang, setLangState] = useState<Lang>(() => getLang());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return subscribeLang(() => setLangState(getLang()));
  }, []);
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
  const totalBagItems = hud.inventory.reduce((sum, item) => sum + item.count, 0);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadModel(file);
      e.target.value = '';
    }
  };

  // =========================================================================
  // 1. ATMOSPHÄRISCHER STARTBILDSCHIRM (3D-KAMERASCHWENK + FUNKEN IM HINTERGRUND)
  // =========================================================================
  if (hud.gamePhase === 'title') {
    return (
      <div
        className="pointer-events-auto fixed inset-0 z-20 flex select-none flex-col justify-between p-6 text-amber-50 sm:p-10"
        style={{
          background:
            'radial-gradient(circle at 50% 45%, rgba(12, 8, 18, 0.22) 0%, rgba(9, 6, 14, 0.56) 62%, rgba(5, 3, 9, 0.86) 100%)',
        }}
      >
        <div className="flex items-center justify-between">
          <div className="obsidian-frame relative flex items-center gap-2.5 px-3.5 py-1.5">
            <CornerFiligree color="border-amber-400/60" />
            <span className="h-2 w-2 rounded-full bg-violet-400 shadow-[0_0_8px_rgba(167,139,250,0.9)]" />
            <span className="font-display text-[11px] font-bold tracking-[0.22em] text-amber-200/90 uppercase">
              {t('title_genre_badge')}
            </span>
          </div>

          <div className="obsidian-frame relative flex items-center gap-2.5 px-3.5 py-1.5">
            <CornerFiligree color="border-amber-400/60" />
            <LangToggle lang={lang} />
            <button
              type="button"
              onClick={onToggleAudioMute}
              className="flex cursor-pointer items-center gap-1.5 font-display text-[11px] font-bold tracking-wider text-amber-200 uppercase transition hover:text-white"
              title={hud.audioMuted ? t('audio_unmute_title') : t('audio_mute_title')}
            >
              <SpeakerIcon muted={hud.audioMuted} />
              <span>{hud.audioMuted ? t('audio_off') : t('audio_on')}</span>
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={hud.audioMuted ? 0 : hud.audioVolume}
              onChange={(e) => onSetAudioVolume(parseFloat(e.target.value))}
              className="h-1 w-20 cursor-pointer accent-amber-400"
              aria-label={t('audio_volume_label')}
            />
          </div>
        </div>

        <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
          <div className="mb-3 flex items-center gap-3">
            <span className="h-px w-12 bg-gradient-to-r from-transparent to-amber-400/80" />
            <span className="font-display text-xs font-bold tracking-[0.34em] text-amber-300/95 uppercase drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]">
              {t('title_chronicle_badge')}
            </span>
            <span className="h-px w-12 bg-gradient-to-l from-transparent to-amber-400/80" />
          </div>

          <h1 className="font-display title-shimmer text-5xl font-black tracking-[0.18em] text-amber-100 sm:text-7xl">
            SCHATTENRITTER
          </h1>

          <div className="mt-4 flex items-center gap-4">
            <span className="h-px w-20 bg-gradient-to-r from-transparent via-amber-400/70 to-amber-200" />
            <span className="text-sm text-amber-300 drop-shadow-[0_0_10px_rgba(251,191,36,0.9)]">✦</span>
            <span className="h-px w-20 bg-gradient-to-l from-transparent via-amber-400/70 to-amber-200" />
          </div>

          <p className="font-medieval mt-4 max-w-xl text-xl italic text-amber-100/90 drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)] sm:text-2xl">
            {t('title_tagline')}
          </p>

          <div className="mt-8 flex flex-col items-center gap-3.5 sm:flex-row">
            {hud.saveSummary ? (
              <>
                <button
                  type="button"
                  onClick={onContinueSave}
                  className="obsidian-frame group relative cursor-pointer px-10 py-4 transition duration-200 hover:scale-[1.03] hover:brightness-115"
                >
                  <CornerFiligree color="border-amber-300" />
                  <div className="flex items-center gap-3">
                    <span className="text-amber-300 transition group-hover:rotate-45">✦</span>
                    <span className="font-display text-lg font-extrabold tracking-[0.22em] text-amber-100 uppercase">
                      {t('title_continue')}
                    </span>
                    <span className="text-amber-300 transition group-hover:-rotate-45">✦</span>
                  </div>
                  <div className="mt-0.5 font-medieval text-xs italic text-amber-200/80">
                    Lv. {hud.saveSummary.level} · {localizeRegionName(hud.saveSummary.region)}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={onStartPrologue}
                  className="obsidian-frame relative cursor-pointer px-6 py-3.5 opacity-90 transition hover:opacity-100 hover:brightness-115"
                >
                  <CornerFiligree color="border-amber-400/60" />
                  <div className="font-display text-xs font-bold tracking-[0.18em] text-amber-200 uppercase">
                    {t('title_new_game')}
                  </div>
                  <div className="mt-0.5 text-[11px] text-amber-100/65">
                    {t('title_overwrite_save')}
                  </div>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onStartPrologue}
                className="obsidian-frame group relative cursor-pointer px-10 py-4 transition duration-200 hover:scale-[1.03] hover:brightness-115"
              >
                <CornerFiligree color="border-amber-300" />
                <div className="flex items-center gap-3">
                  <span className="text-amber-300 transition group-hover:rotate-45">✦</span>
                  <span className="font-display text-lg font-extrabold tracking-[0.22em] text-amber-100 uppercase">
                    {t('title_start_game')}
                  </span>
                  <span className="text-amber-300 transition group-hover:-rotate-45">✦</span>
                </div>
                <div className="mt-0.5 font-medieval text-xs italic text-amber-200/80">
                  {t('title_start_sub')}
                </div>
              </button>
            )}

            <button
              type="button"
              onClick={onStartFreeMode}
              className="obsidian-frame relative cursor-pointer px-6 py-3.5 opacity-90 transition hover:opacity-100 hover:brightness-115"
            >
              <CornerFiligree color="border-violet-300/60" />
              <div className="font-display text-xs font-bold tracking-[0.18em] text-violet-200 uppercase">
                {t('title_free_mode')}
              </div>
              <div className="mt-0.5 text-[11px] text-amber-100/65">
                {t('title_free_mode_sub')}
              </div>
            </button>
          </div>
        </div>

        <div className="mx-auto flex flex-wrap items-center justify-center gap-3 text-[11px] text-amber-100/80">
          <div className="obsidian-frame relative px-4 py-1.5">
            <span className="font-bold text-amber-300">WASD</span> {t('title_ctrl_move')} ·{' '}
            <span className="font-bold text-amber-300">2×W</span> {t('title_ctrl_sprint')} ·{' '}
            <span className="font-bold text-amber-300">LMB</span> {t('title_ctrl_combo')} ·{' '}
            <span className="font-bold text-violet-300">Q / E / R</span> {t('title_ctrl_skills')} ·{' '}
            <span className="font-bold text-violet-300">Shift</span> {t('title_ctrl_teleport')} ·{' '}
            <span className="font-bold text-amber-300">I</span> {t('title_ctrl_inventory')} ·{' '}
            <span className="font-bold text-sky-300">V</span> {t('title_ctrl_hover')}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. INTRO-, RIVER-FLASHBACK- & FINALE-CUTSCENE OVERLAY (LETTERBOX & KASTEN-SPALT)
  // =========================================================================
  if (
    hud.gamePhase === 'intro_cutscene' ||
    hud.gamePhase === 'river_flashback' ||
    hud.gamePhase === 'finale_cutscene'
  ) {
    const cs = hud.cutscene;
    return (
      <div className="pointer-events-none fixed inset-0 z-20 select-none overflow-hidden text-amber-50">
        {cs?.showCabinetSlit && <div className="cabinet-slit-overlay pointer-events-none fixed inset-0 z-10" />}

        {(cs?.lightningFlash ?? 0) > 0.01 && (
          <div
            className="pointer-events-none fixed inset-0 z-20"
            style={{
              opacity: Math.min(0.22, (cs?.lightningFlash ?? 0) * 0.22),
              background:
                'radial-gradient(circle at 50% 24%, rgba(238,246,255,0.95) 0%, rgba(205,222,240,0.45) 45%, rgba(160,185,210,0) 100%)',
            }}
          />
        )}

        {(cs?.blackoutAlpha ?? 0) > 0.01 && (
          <div
            className="pointer-events-none fixed inset-0 z-30 bg-black transition-opacity duration-100"
            style={{ opacity: cs?.blackoutAlpha ?? 0 }}
          />
        )}

        {/* Obere & Untere Kino-Letterbox */}
        <div className="fixed top-0 right-0 left-0 z-40 h-12 bg-black sm:h-16" />
        <div className="fixed right-0 bottom-0 left-0 z-40 h-12 bg-black sm:h-16">
          <div className="h-[2px] w-full bg-white/10">
            <div
              className="h-full bg-gradient-to-r from-violet-500 via-amber-400 to-amber-200 transition-all duration-150"
              style={{ width: `${Math.min(100, Math.max(0, (cs?.progress ?? 0) * 100))}%` }}
            />
          </div>
        </div>

        {/* Oben rechts: Mute + Überspringen */}
        <div className="pointer-events-auto fixed top-3 right-4 z-50 flex items-center gap-2 sm:top-4">
          <button
            type="button"
            onClick={onToggleAudioMute}
            className="obsidian-frame relative flex cursor-pointer items-center gap-1.5 px-3 py-1.5 font-display text-[11px] font-bold tracking-wider text-amber-200 uppercase hover:brightness-115"
            title={hud.audioMuted ? t('audio_unmute_title') : t('audio_mute_title')}
          >
            <SpeakerIcon muted={hud.audioMuted} />
            <span>{hud.audioMuted ? t('audio_muted_short') : t('audio_on')}</span>
          </button>

          <button
            type="button"
            onClick={onSkipCutscene}
            className="obsidian-frame relative flex cursor-pointer items-center gap-1.5 px-4 py-1.5 font-display text-xs font-bold tracking-[0.16em] text-amber-100 uppercase hover:brightness-125"
          >
            <CornerFiligree color="border-amber-400/80" />
            <span>{t('cutscene_skip')}</span>
          </button>
        </div>

        {/* Untertitel-Box über dem unteren Letterbox-Rand */}
        {cs?.subtitleText && (
          <div className="fixed right-4 bottom-16 left-4 z-50 mx-auto max-w-3xl sm:bottom-20">
            <div className="obsidian-frame relative px-6 py-4 text-center">
              <CornerFiligree color="border-amber-400/75" />
              {cs.subtitleSpeaker && (
                <div className="font-display mb-1 text-xs font-bold tracking-[0.22em] text-amber-300 uppercase">
                  {cs.subtitleSpeaker}
                </div>
              )}
              <p className="font-medieval text-xl leading-snug text-amber-50 sm:text-2xl">{cs.subtitleText}</p>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 3. PROLOG-ABSCHLUSSBILDSCHIRM
  // =========================================================================
  if (hud.gamePhase === 'prologue_complete') {
    return (
      <div className="pointer-events-auto fixed inset-0 z-30 flex select-none items-center justify-center bg-black/65 p-4 text-amber-50 backdrop-blur-xs">
        <div className="obsidian-frame relative w-full max-w-2xl p-8 text-center">
          <CornerFiligree color="border-amber-300" />

          <div className="font-display text-[11px] font-bold tracking-[0.28em] text-amber-300 uppercase">
            {t('prologue_complete_eyebrow')}
          </div>
          <h2 className="font-display title-shimmer mt-1.5 text-3xl font-black tracking-[0.18em] text-amber-100 uppercase sm:text-4xl">
            {t('prologue_complete_title')}
          </h2>

          <div className="my-4 flex items-center justify-center gap-3">
            <span className="h-px w-20 bg-gradient-to-r from-transparent to-amber-400/75" />
            <span className="text-amber-300">✦</span>
            <span className="h-px w-20 bg-gradient-to-l from-transparent to-amber-400/75" />
          </div>

          <p className="font-medieval text-lg leading-relaxed text-amber-100/90 sm:text-xl">
            {t('prologue_complete_body')}
          </p>

          <div className="mt-6 grid grid-cols-3 gap-3">
            <div className="border border-amber-500/35 bg-black/45 p-3">
              <div className="font-display text-[10px] tracking-widest text-amber-300/80 uppercase">
                {t('prologue_stat_bandits')}
              </div>
              <div className="font-display mt-1 text-2xl font-bold text-amber-100">
                {hud.prologueStats.banditsDefeated}
              </div>
            </div>
            <div className="border border-amber-500/35 bg-black/45 p-3">
              <div className="font-display text-[10px] tracking-widest text-amber-300/80 uppercase">
                {t('prologue_stat_items')}
              </div>
              <div className="font-display mt-1 text-2xl font-bold text-amber-100">
                {hud.prologueStats.itemsCollected}
              </div>
            </div>
            <div className="border border-amber-500/35 bg-black/45 p-3">
              <div className="font-display text-[10px] tracking-widest text-amber-300/80 uppercase">
                {t('prologue_stat_gold')}
              </div>
              <div className="font-display mt-1 text-2xl font-bold text-amber-300">
                {hud.prologueStats.goldEarned}
              </div>
            </div>
          </div>

          <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={onStartPrologue}
              className="obsidian-frame relative cursor-pointer border-amber-300/80 px-6 py-3 font-display text-xs font-bold tracking-[0.18em] text-amber-100 uppercase transition hover:scale-[1.02] hover:brightness-120"
            >
              <CornerFiligree color="border-amber-300" />
              {t('prologue_restart')}
            </button>

            <button
              type="button"
              onClick={onReturnToTitle}
              className="obsidian-frame relative cursor-pointer px-6 py-3 font-display text-xs font-bold tracking-[0.18em] text-amber-200 uppercase transition hover:brightness-115"
            >
              <CornerFiligree color="border-amber-500/70" />
              {t('prologue_back_title')}
            </button>

            <button
              type="button"
              onClick={onContinueFreeExplore}
              className="cursor-pointer border border-violet-400/50 bg-violet-950/50 px-4 py-3 font-display text-[11px] font-bold tracking-[0.14em] text-violet-200 uppercase transition hover:bg-violet-900/60"
            >
              {t('prologue_continue_explore')}
            </button>
          </div>
        </div>
      </div>
    );
  }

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

      {/* Subtile kinematische Rand-Vignette (leichtgewichtig, kein Bloom / Motion-Blur) */}
      <div
        className="pointer-events-none fixed inset-0 z-[5]"
        style={{
          background:
            'radial-gradient(ellipse at 50% 50%, rgba(6,8,14,0) 56%, rgba(6,8,14,0.28) 100%)',
        }}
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
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm">
          <div className="rpg-parchment relative px-12 py-9 text-center">
            <CornerFiligree color="border-amber-300" />
            <div className="font-display text-2xl font-bold tracking-widest text-amber-200">
              {t('drop_title')}
            </div>
            <p className="font-medieval mt-2 text-lg italic text-amber-100/80">
              {t('drop_subtitle')}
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
                {enemy.isTelegraphing ? t('enemy_attack_telegraph') : enemy.name}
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
          <div className="obsidian-frame relative w-[490px] max-w-[92vw] px-4 py-2.5">
            <CornerFiligree color="border-amber-400/75" />
            <div className="mb-1.5 flex items-baseline justify-between gap-3">
              <div className="flex items-baseline gap-2">
                <span className="border border-amber-400/55 bg-rose-950/90 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                  Lv.{hud.activeBoss.level}
                </span>
                <span className="font-display text-sm font-bold tracking-wider text-amber-100 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
                  {hud.activeBoss.name}
                </span>
                <span className="font-medieval text-sm italic text-amber-200/80">
                  · {hud.activeBoss.title}
                </span>
              </div>
              <span className="font-mono text-xs font-bold text-rose-200 tabular-nums">
                {hud.activeBoss.hp} / {hud.activeBoss.maxHp}
              </span>
            </div>

            {/* Schlanke Boss-HP-Leiste */}
            <div className="rpg-bronze-bar h-2.5 w-full overflow-hidden">
              <div
                className="rpg-hp-fill h-full transition-all duration-150"
                style={{ width: `${Math.max(0, Math.min(100, (hud.activeBoss.hp / hud.activeBoss.maxHp) * 100))}%` }}
              />
            </div>

            {/* Boss Stagger-/Haltungsleiste direkt darunter */}
            <div className="mt-1.5 flex items-center gap-2">
              <div className="rpg-silver-bar h-1.5 flex-1 overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 ${
                    hud.activeBoss.isBroken
                      ? 'animate-pulse bg-gradient-to-r from-amber-300 via-white to-fuchsia-300'
                      : 'bg-gradient-to-r from-amber-500 to-amber-200'
                  }`}
                  style={{
                    width: `${Math.max(0, Math.min(100, (hud.activeBoss.stagger / Math.max(1, hud.activeBoss.maxStagger)) * 100))}%`,
                  }}
                />
              </div>
              <span className="font-mono text-[9px] font-bold tracking-wider text-amber-200/90 uppercase">
                {hud.activeBoss.isBroken
                  ? t('boss_stagger_break')
                  : `${hud.activeBoss.stagger}/${hud.activeBoss.maxStagger}`}
              </span>
            </div>

            {hud.activeBoss.isTelegraphing && (
              <div className="mt-1 text-center font-display text-[10px] font-extrabold tracking-[0.2em] text-amber-300 uppercase">
                {t('boss_telegraph_warning')}
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-3 px-4 py-0.5">
            <span className="h-px w-8 bg-gradient-to-r from-transparent to-amber-300/75" />
            <span className="font-display text-xs font-bold tracking-[0.26em] text-amber-100/95 uppercase drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
              {localizeRegionName(hud.currentRegion)}
            </span>
            <span className="h-px w-8 bg-gradient-to-l from-transparent to-amber-300/75" />
          </div>
        )}

        {/* Tutorial-Banner für Prolog-Hindernisse & Grundsteuerung */}
        {hud.tutorialBanner && (
          <div className="obsidian-frame relative max-w-[90vw] px-5 py-2.5 text-center sm:min-w-[380px]">
            <CornerFiligree color="border-amber-300/80" />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <span className="font-display text-xs font-bold tracking-[0.18em] text-amber-200 uppercase">
                {hud.tutorialBanner.title}
              </span>
              {!(hud.tutorialBanner.checklist && hud.tutorialBanner.checklist.length > 0) && (
                <span className="border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-amber-200">
                  {hud.tutorialBanner.keys}
                </span>
              )}
            </div>
            {hud.tutorialBanner.checklist && hud.tutorialBanner.checklist.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                {hud.tutorialBanner.checklist.map((item) => (
                  <div
                    key={item.id}
                    className={`flex items-center gap-1.5 border px-2.5 py-1 text-xs transition ${
                      item.done
                        ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                        : 'border-amber-400/45 bg-black/45 text-amber-100/90'
                    }`}
                  >
                    <span className={item.done ? 'font-bold text-emerald-300' : 'text-amber-300/80'}>
                      {item.done ? '✓' : '○'}
                    </span>
                    <span className="font-mono text-[10px] font-extrabold tracking-wide text-amber-200">
                      [{item.key}]
                    </span>
                    <span className={item.done ? 'line-through opacity-80' : ''}>{item.label}</span>
                  </div>
                ))}
              </div>
            )}
            <p className="font-medieval mt-1.5 text-base leading-snug text-amber-50/90">
              {hud.tutorialBanner.description}
            </p>
          </div>
        )}

        {/* Schatten-Teleportation Ziel-Banner */}
        {hud.isShadowAiming && (
          <div className="obsidian-frame relative px-5 py-1.5 text-center">
            <span className="font-display text-[11px] font-bold tracking-[0.18em] text-violet-200 uppercase">
              {t('shadow_sight_label')}
            </span>
            <span className="mx-2 text-white/30">|</span>
            <span className="text-[11px] text-amber-50/90">
              {hud.shadowTargetValid
                ? t('shadow_aim_hint', {
                    dist: hud.shadowTargetDistance.toFixed(1),
                    max: hud.shadowTeleportMaxRange,
                  })
                : t('shadow_aim_blocked')}
            </span>
          </div>
        )}
      </div>

      {/* ===================================================================
          OBEN RECHTS: OBSIDIAN UTILITY-LEISTE + QUEST-TRACKER [J]
          =================================================================== */}
      <div className="absolute top-4 right-4 flex flex-col items-end gap-2">
        <div className="obsidian-frame pointer-events-auto relative flex flex-wrap items-center justify-end gap-2 px-3 py-1.5">
          <CornerFiligree color="border-amber-500/60" />
          <div className="flex items-center gap-1.5 border-r border-amber-500/25 pr-2 font-mono text-[10px]">
            <span className={`font-bold ${fpsColor}`}>{hud.fps} FPS</span>
            <span className="text-white/35">·</span>
            <span
              className={`font-bold ${
                hud.drawCalls <= 110 ? 'text-emerald-300' : hud.drawCalls <= 165 ? 'text-amber-300' : 'text-rose-400'
              }`}
              title={t('draw_calls_title')}
            >
              {hud.drawCalls} Calls
            </span>
          </div>

          <div className="flex items-center gap-0.5 border-r border-amber-500/25 pr-2">
            {QUALITY_OPTIONS.map((opt) => {
              const active = hud.graphicsQuality === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onSetGraphicsQuality(opt.value)}
                  className={`cursor-pointer px-2 py-0.5 font-display text-[10px] font-bold tracking-wider uppercase transition ${
                    active ? 'bg-amber-500/30 text-amber-200 ring-1 ring-amber-400/60' : 'text-amber-100/60 hover:text-amber-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 border-r border-amber-500/25 pr-2">
            <LangToggle lang={lang} compact />
            <button
              type="button"
              onClick={onToggleAudioMute}
              className="flex cursor-pointer items-center text-amber-200 transition hover:text-white"
              title={hud.audioMuted ? t('audio_unmute_title') : t('audio_mute_title')}
            >
              <SpeakerIcon muted={hud.audioMuted} />
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={hud.audioMuted ? 0 : hud.audioVolume}
              onChange={(e) => onSetAudioVolume(parseFloat(e.target.value))}
              className="h-1 w-14 cursor-pointer accent-amber-400"
              aria-label={t('audio_volume_aria')}
            />
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="cursor-pointer border border-amber-500/35 bg-black/45 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-100/85 transition hover:border-amber-300 hover:text-amber-200"
            title={t('vrm_upload_title')}
          >
            .VRM
          </button>

          <button
            type="button"
            onClick={() => onToggleInventory()}
            className="flex cursor-pointer items-center gap-1 border border-amber-400/50 bg-amber-950/45 px-2.5 py-0.5 font-display text-[10px] font-bold tracking-wider text-amber-200 uppercase transition hover:border-amber-300 hover:bg-amber-900/50"
            title={t('btn_bag_title')}
          >
            <span>{t('btn_bag')}</span>
            {totalBagItems > 0 && (
              <span className="rounded-full bg-amber-400 px-1.5 font-mono text-[9px] font-black text-slate-950">
                {totalBagItems}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onToggleFastTravel()}
            className="flex cursor-pointer items-center gap-1 border border-sky-400/45 bg-sky-950/45 px-2.5 py-0.5 font-display text-[10px] font-bold tracking-wider text-sky-200 uppercase transition hover:bg-sky-900/55"
            title={t('btn_travel_title')}
          >
            <span>✦</span>
            <span>{t('btn_travel')}</span>
          </button>
        </div>

        {/* Magisch-mittelalterlicher Quest-Tracker [J] */}
        <button
          type="button"
          onClick={() => onToggleQuestLog()}
          className="obsidian-frame pointer-events-auto relative w-[295px] cursor-pointer px-4 py-2.5 text-right transition hover:brightness-115"
        >
          <CornerFiligree color="border-amber-400/70" />
          <div className="flex items-center justify-end gap-2">
            <span className="font-display text-[10px] font-bold tracking-[0.16em] text-amber-300/95 uppercase">
              {hud.quest.chapterTitle}
            </span>
            <span className="border border-amber-500/40 bg-black/50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-200">
              [J]
            </span>
          </div>

          <div className="font-display mt-1 text-xs font-bold tracking-wider text-amber-100">
            {hud.quest.title}
          </div>
          <p className="font-medieval mt-0.5 text-sm leading-snug text-amber-100/85">
            {hud.quest.objective}
          </p>

          {hud.quest.target > 1 && (
            <div className="mt-1.5 flex items-center justify-end gap-2">
              <div className="h-1.5 w-28 overflow-hidden border border-amber-500/35 bg-black/70">
                <div
                  className="h-full bg-gradient-to-r from-amber-600 to-amber-300 transition-all duration-300"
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
      {!hud.activeDialogue && !hud.questLogOpen && !hud.fastTravelOpen && !hud.inventoryOpen && !hud.posterModalOpen && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          <div
            className={`flex items-center justify-center rounded-full border transition-all duration-150 ${
              hud.isShadowAiming
                ? hud.shadowTargetValid
                  ? 'h-6 w-6 border-violet-300 bg-violet-500/20 shadow-[0_0_16px_rgba(168,85,247,0.9)]'
                  : 'h-6 w-6 border-rose-400 bg-rose-500/20'
                : 'h-2 w-2 border-amber-200/70 bg-white/15'
            }`}
          >
            <div className={`h-1 w-1 rounded-full ${hud.isShadowAiming ? 'bg-violet-200' : 'bg-amber-100'}`} />
          </div>
        </div>
      )}

      {hud.nearbyInteract &&
        !hud.activeDialogue &&
        !hud.questLogOpen &&
        !hud.fastTravelOpen &&
        !hud.inventoryOpen &&
        !hud.posterModalOpen && (
          <div
            className="absolute -translate-x-1/2 -translate-y-full"
            style={{ left: `${hud.nearbyInteract.screenX}px`, top: `${hud.nearbyInteract.screenY - 12}px` }}
          >
            <div className="obsidian-frame relative flex items-center gap-2 px-3.5 py-1.5">
              <CornerFiligree color="border-amber-300/80" />
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 font-mono text-[11px] font-black text-slate-950">
                F
              </span>
              <span className="font-display text-xs font-bold text-amber-100">{hud.nearbyInteract.name}</span>
              <span className="text-[11px] text-amber-300">· {hud.nearbyInteract.actionVerb}</span>
            </div>
          </div>
        )}

      {/* ===================================================================
          UNTEN MITTE: OBSIDIAN STATUS-PANEL (BLUTROT HP, ARKAN-VIOLETT & EP)
          =================================================================== */}
      {!hud.activeDialogue && (
        <div className="obsidian-frame pointer-events-none absolute bottom-4 left-1/2 w-[360px] -translate-x-1/2 px-4 py-3 sm:w-[430px]">
          <CornerFiligree color="border-amber-400/75" />
          <div className="mb-1.5 flex items-center justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="border border-amber-400/60 bg-amber-950/75 px-1.5 py-0.5 font-display text-[10px] font-extrabold text-amber-300">
                Lv.{hud.level}
              </span>
              <span className="font-display text-sm font-bold tracking-wider text-amber-100">
                {hud.playerName}
              </span>
              {hud.isSprinting && (
                <span className="border border-violet-400/50 bg-violet-950/60 px-1.5 py-0.5 font-display text-[9px] font-bold tracking-widest text-violet-200">
                  {t('status_sprint')}
                </span>
              )}
              {hud.ambushBuffRemaining > 0 && (
                <span className="border border-fuchsia-400/60 bg-fuchsia-950/60 px-1.5 py-0.5 font-display text-[9px] font-bold tracking-widest text-fuchsia-200">
                  {t('status_ambush', { sec: hud.ambushBuffRemaining.toFixed(1) })}
                </span>
              )}
              {hud.isHoverMode && (
                <span className="border border-sky-400/60 bg-sky-950/60 px-1.5 py-0.5 font-display text-[9px] font-bold tracking-widest text-sky-200">
                  {t('status_hover', { alt: hud.altitude })}
                </span>
              )}
            </div>
            <div className="flex items-baseline gap-2.5 font-mono tabular-nums">
              <span className="text-[11px] font-bold text-amber-300" title={t('status_attack_title')}>
                ⚔ {hud.attackPower}
              </span>
              <span className="text-[11px] font-bold text-yellow-300" title={t('status_gold_title')}>
                🪙 {hud.gold}
              </span>
              <span className="text-xs font-extrabold text-rose-100">
                {hud.hp} <span className="text-amber-100/50">/ {hud.maxHp}</span>
              </span>
            </div>
          </div>

          {/* Tiefblutrote HP-Leiste */}
          <div className="rpg-bronze-bar relative h-3 w-full overflow-hidden">
            <div
              className={`rpg-hp-fill h-full transition-all duration-200 ${hpPct < 30 ? 'animate-pulse brightness-125' : ''}`}
              style={{ width: `${hpPct}%` }}
            />
          </div>

          {/* Pulsierende Arkan-Violette Schatten-Energie-Leiste */}
          <div className="rpg-silver-bar relative mt-1.5 flex h-2.5 w-full items-center overflow-hidden">
            <div
              className="arcane-energy-pulse h-full bg-gradient-to-r from-violet-900 via-purple-600 to-fuchsia-400 transition-all duration-150"
              style={{ width: `${energyPct}%` }}
            />
            <span className="pointer-events-none absolute right-1.5 font-mono text-[9px] font-bold text-violet-100/90">
              {hud.shadowEnergy}/{hud.maxShadowEnergy}
            </span>
          </div>

          {/* Feine goldene EP-Leiste */}
          <div className="mt-1.5 h-1 w-full overflow-hidden border border-amber-500/25 bg-black/75">
            <div
              className="h-full bg-gradient-to-r from-amber-600 via-amber-400 to-amber-200 transition-all duration-300"
              style={{ width: `${xpPct}%` }}
            />
          </div>
        </div>
      )}

      {/* ===================================================================
          UNTEN RECHTS: RUNEN-FASSUNGEN (Q / E / R / SHIFT + [I] / [V] ORBS)
          =================================================================== */}
      <div className="absolute right-5 bottom-4 flex flex-col items-end gap-2">
        <div className="flex items-center gap-1.5 pr-1">
          {ROMAN_COMBO.map((num, i) => {
            const active = hud.comboStep >= i + 1;
            return (
              <span
                key={num}
                className={`font-display text-[11px] font-bold transition-all ${
                  active
                    ? 'scale-110 text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.9)]'
                    : 'text-amber-100/30'
                }`}
              >
                {num}
              </span>
            );
          })}
        </div>

        <div className="pointer-events-auto flex items-end gap-2.5">
          {/* Klickbare Mini-Runen-Orbs: Inventar [I] & Schweben [V] */}
          <button
            type="button"
            onClick={() => onToggleInventory()}
            className={`rpg-rune-socket relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border transition hover:scale-105 ${
              hud.inventoryOpen
                ? 'border-amber-300 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.65)]'
                : 'border-amber-500/55 text-amber-100/85 hover:border-amber-300'
            }`}
            title={t('btn_bag_title')}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M7 9a5 5 0 0 1 10 0v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9Z" />
              <path d="M9.5 9V7a2.5 2.5 0 0 1 5 0v2M7 13h10" strokeLinecap="round" />
            </svg>
            <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 border border-amber-500/60 bg-stone-950 px-1.5 font-mono text-[9px] font-bold text-amber-200">
              I
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleHoverMode}
            className={`rpg-rune-socket relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border transition hover:scale-105 ${
              hud.isHoverMode
                ? 'border-sky-300 text-sky-200 shadow-[0_0_18px_rgba(56,189,248,0.8)]'
                : 'border-amber-500/55 text-sky-200/85 hover:border-sky-300'
            }`}
            title={t('btn_hover_title')}
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M12 4c-3.5 3.5-6 6-8 6 2 3 4.5 5 8 5s6-2 8-5c-2 0-4.5-2.5-8-6Z" strokeLinejoin="round" />
              <path d="M12 15v5M9 18l3 2 3-2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 border border-amber-500/60 bg-stone-950 px-1.5 font-mono text-[9px] font-bold text-sky-200">
              V
            </span>
          </button>

          {hud.skills.map((skill) => {
            const onCooldown = skill.cooldown > 0.05;
            const ratio = onCooldown ? Math.min(1, skill.cooldown / Math.max(0.1, skill.maxCooldown)) : 0;
            const isUlt = skill.key === 'R';
            const size = isUlt ? 64 : 56;
            const r = size / 2 - 4;
            const circ = 2 * Math.PI * r;
            const strokeDashoffset = circ * (1 - ratio);

            return (
              <div key={skill.key} className="flex flex-col items-center">
                <div
                  className={`rpg-rune-socket relative flex items-center justify-center rounded-full border transition-all ${
                    skill.active
                      ? 'scale-105 border-violet-300 text-violet-200 shadow-[0_0_20px_rgba(192,132,252,0.85)]'
                      : skill.ready
                        ? isUlt
                          ? 'border-amber-300 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.5)]'
                          : 'border-amber-500/70 text-amber-50 shadow-[0_0_12px_rgba(139,92,246,0.3)]'
                        : 'border-stone-700 text-white/35 opacity-65'
                  }`}
                  style={{ width: `${size}px`, height: `${size}px` }}
                >
                  <SkillRuneIcon skillKey={skill.key} />

                  {onCooldown && (
                    <>
                      <div className="absolute inset-0 rounded-full bg-black/70" />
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
                      <span className="relative z-10 font-mono text-xs font-extrabold text-amber-100">
                        {skill.cooldown.toFixed(1)}
                      </span>
                    </>
                  )}

                  <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 border border-amber-500/65 bg-stone-950 px-1.5 py-[1px] font-mono text-[9px] font-bold text-amber-200">
                    {skill.key}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-1 text-[10px] font-medium tracking-wide text-amber-100/75 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
          <span className="text-amber-200">WASD</span> · <span className="text-violet-300">2×W</span> Sprint ·{' '}
          <span className="text-amber-200">LMB</span> · <span className="text-violet-300">Q/E/R/Shift</span> ·{' '}
          <span className="text-amber-300">I</span> {t('hint_bar_inv')} · <span className="text-sky-300">V</span> {t('hint_bar_hover')} ·{' '}
          <span className="text-amber-300">F/T/J</span>
        </div>
      </div>

      {/* ===================================================================
          TOAST-MELDUNG (ÜBER ZENTRIERTER HP-LEISTE)
          =================================================================== */}
      {hud.toastMessage && !hud.activeDialogue && (
        <div className="obsidian-frame absolute bottom-28 left-1/2 -translate-x-1/2 px-5 py-1.5 text-center">
          <CornerFiligree color="border-amber-400/70" />
          <span className="font-display text-xs font-bold tracking-[0.14em] text-amber-100">{hud.toastMessage}</span>
        </div>
      )}

      {/* Klick-Hinweis wenn Maus frei ist */}
      {!hud.isPointerLocked &&
        !hud.activeDialogue &&
        !hud.questLogOpen &&
        !hud.fastTravelOpen &&
        !hud.inventoryOpen &&
        !hud.posterModalOpen && (
          <button
            type="button"
            onClick={onResumePlay}
            className="obsidian-frame pointer-events-auto absolute bottom-4 left-4 cursor-pointer px-4 py-2 text-left transition hover:brightness-115"
          >
            <CornerFiligree color="border-amber-400/70" />
            <div className="font-display text-xs font-bold tracking-wider text-amber-200 uppercase">
              {t('pointer_lock_title')}
            </div>
            <div className="mt-0.5 text-[11px] text-amber-100/75">
              {t('pointer_lock_sub')}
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
                  {t('travel_eyebrow')}
                </div>
                <h2 className="font-display mt-0.5 text-2xl font-bold tracking-wider text-amber-100">
                  {t('travel_title')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onToggleFastTravel(false)}
                className="cursor-pointer border border-amber-500/60 bg-stone-950 px-3 py-1 font-display text-xs font-bold text-amber-200 hover:border-amber-300"
              >
                {t('btn_close_esc')}
              </button>
            </div>

            <p className="font-medieval mt-2.5 text-base italic text-amber-100/80">
              {t('travel_desc')}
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
                      {t('travel_go')}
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
                  {t('quest_eyebrow')}
                </div>
                <h2 className="font-display mt-0.5 text-2xl font-bold tracking-wider text-amber-100">
                  {t('quest_title')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onToggleQuestLog(false)}
                className="cursor-pointer border border-amber-500/60 bg-stone-950 px-3 py-1 font-display text-xs font-bold text-amber-200 hover:border-amber-300"
              >
                {t('btn_close_j')}
              </button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2.5 text-center">
              <div className="border border-amber-600/35 bg-stone-950/80 p-2.5">
                <div className="font-display text-[10px] tracking-widest text-amber-400 uppercase">{t('quest_stat_level')}</div>
                <div className="font-display mt-1 text-lg font-bold text-amber-100">
                  Lv.{hud.level} · ⚔ {hud.attackPower}
                </div>
              </div>
              <div className="border border-amber-600/35 bg-stone-950/80 p-2.5">
                <div className="font-display text-[10px] tracking-widest text-amber-400 uppercase">{t('quest_stat_defeated')}</div>
                <div className="font-display mt-1 text-lg font-bold text-amber-100">{hud.defeatedCount}</div>
              </div>
              <div className="border border-amber-600/35 bg-stone-950/80 p-2.5">
                <div className="font-display text-[10px] tracking-widest text-amber-400 uppercase">{t('quest_stat_upgrades')}</div>
                <div className="font-medieval mt-1 text-sm font-semibold text-amber-200">
                  {hud.upgrades.smithForgedBlade ? `✓ ${t('quest_upgrade_blade')} ` : `○ ${t('quest_upgrade_blade')} `}
                  {hud.upgrades.guildShadowBlessing ? `✓ ${t('quest_upgrade_blessing')}` : `○ ${t('quest_upgrade_blessing')}`}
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
                      {ch.status === 'completed'
                        ? t('quest_status_completed')
                        : ch.status === 'active'
                          ? t('quest_status_active')
                          : t('quest_status_locked')}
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
                    {t('quest_reward', { reward: ch.rewardText })}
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
                  {isLastDialogueLine ? t('dialogue_farewell') : t('dialogue_next')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          MITTELALTERLICH-MAGISCHES INVENTAR & AUSRÜSTUNG ([I])
          =================================================================== */}
      {hud.inventoryOpen && (
        <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div className="obsidian-frame relative max-h-[86vh] w-full max-w-2xl overflow-y-auto p-6">
            <CornerFiligree color="border-amber-300" />
            <div className="flex items-center justify-between border-b border-amber-500/35 pb-3">
              <div>
                <div className="font-display text-[10px] font-bold tracking-[0.26em] text-amber-300 uppercase">
                  {t('inv_eyebrow', { title: hud.playerTitle })}
                </div>
                <h2 className="font-display mt-0.5 text-2xl font-bold tracking-wider text-amber-100">
                  {t('inv_title')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onToggleInventory(false)}
                className="cursor-pointer border border-amber-500/60 bg-stone-950 px-3 py-1 font-display text-xs font-bold text-amber-200 hover:border-amber-300"
              >
                {t('btn_close_i')}
              </button>
            </div>

            {/* Charakter-Statusleiste */}
            <div className="mt-4 grid grid-cols-2 gap-2.5 text-center sm:grid-cols-5">
              <div className="border border-amber-600/35 bg-black/50 p-2">
                <div className="font-display text-[9px] tracking-widest text-amber-300/80 uppercase">{t('inv_stat_level')}</div>
                <div className="font-display mt-0.5 text-base font-bold text-amber-100">Lv.{hud.level}</div>
              </div>
              <div className="border border-amber-600/35 bg-black/50 p-2">
                <div className="font-display text-[9px] tracking-widest text-rose-300/85 uppercase">{t('inv_stat_hp')}</div>
                <div className="font-mono mt-0.5 text-sm font-bold text-rose-200">
                  {hud.hp}/{hud.maxHp}
                </div>
              </div>
              <div className="border border-amber-600/35 bg-black/50 p-2">
                <div className="font-display text-[9px] tracking-widest text-amber-300/80 uppercase">{t('inv_stat_atk')}</div>
                <div className="font-mono mt-0.5 text-sm font-bold text-amber-200">⚔ {hud.attackPower}</div>
              </div>
              <div className="border border-amber-600/35 bg-black/50 p-2">
                <div className="font-display text-[9px] tracking-widest text-violet-300/85 uppercase">{t('inv_stat_shadow')}</div>
                <div className="font-mono mt-0.5 text-sm font-bold text-violet-200">
                  {hud.shadowEnergy}/{hud.maxShadowEnergy}
                </div>
              </div>
              <div className="col-span-2 border border-amber-600/35 bg-black/50 p-2 sm:col-span-1">
                <div className="font-display text-[9px] tracking-widest text-yellow-300/85 uppercase">{t('inv_stat_gold')}</div>
                <div className="font-mono mt-0.5 text-sm font-bold text-yellow-200">🪙 {hud.gold}</div>
              </div>
            </div>

            {/* Item-Liste / Slots */}
            <div className="mt-5">
              {hud.inventory.length === 0 ? (
                <div className="border border-amber-500/25 bg-black/45 px-6 py-10 text-center">
                  <div className="font-display text-sm font-bold tracking-widest text-amber-200/80 uppercase">
                    {t('inv_empty_title')}
                  </div>
                  <p className="font-medieval mt-1.5 text-base italic text-amber-100/65">
                    {t('inv_empty_desc')}
                  </p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {hud.inventory.map((item) => {
                    const actionLabel =
                      item.category === 'consumable'
                        ? t('inv_action_use')
                        : item.category === 'upgrade'
                          ? t('inv_action_equip')
                          : t('inv_action_read');
                    return (
                      <div
                        key={item.id}
                        className="flex flex-col justify-between border border-amber-500/40 bg-stone-950/85 p-3.5 transition hover:border-amber-300/75"
                      >
                        <div className="flex items-start gap-3">
                          <div className="rpg-rune-socket flex h-12 w-12 shrink-0 items-center justify-center border border-amber-500/50">
                            <ItemGlyph icon={item.icon} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <h3 className="font-display truncate text-sm font-bold tracking-wide text-amber-100">
                                {item.name}
                              </h3>
                              <span className="shrink-0 border border-amber-400/50 bg-amber-950/60 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                                ×{item.count}
                              </span>
                            </div>
                            <p className="font-medieval mt-1 text-sm leading-snug text-amber-100/75">
                              {item.description}
                            </p>
                            <div className="mt-1 text-[11px] font-semibold text-emerald-300">{item.effectText}</div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onUseInventoryItem(item.id)}
                          className="mt-3 w-full cursor-pointer border border-amber-400/65 bg-gradient-to-b from-amber-700/75 to-amber-950/90 py-1.5 font-display text-[11px] font-bold tracking-[0.16em] text-amber-100 uppercase transition hover:border-amber-200 hover:brightness-120"
                        >
                          {actionLabel}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          KÖNIGLICHER REKRUTIERUNGS-AUSHANG (PERGAMENT-MODAL)
          =================================================================== */}
      {hud.posterModalOpen && (
        <div className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
          <div className="rpg-parchment relative w-full max-w-xl p-7 text-center">
            <CornerFiligree color="border-amber-300" />

            {/* Königliches Feuer-Dynastie Siegel */}
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full border-2 border-amber-300/80 bg-gradient-to-b from-amber-700/80 to-rose-950/90 shadow-[0_0_24px_rgba(245,158,11,0.45)]">
              <svg className="h-7 w-7 text-amber-200" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2c1.6 3.2 4.2 5.2 4.2 8.2 0 1.4-.6 2.7-1.6 3.5.3-1.2-.1-2.5-.9-3.4-.3 2-1.8 3.2-1.7 5.2.1 1.3.9 2.3 2 2.8A6.5 6.5 0 0 1 6 12.2C6 8.3 9.2 5.4 12 2Z" />
              </svg>
            </div>

            <div className="font-display text-[10px] font-bold tracking-[0.28em] text-amber-300 uppercase">
              {t('poster_eyebrow')}
            </div>
            <h2 className="font-display mt-1 text-2xl font-black tracking-wider text-amber-100 sm:text-3xl">
              {t('poster_title')}
            </h2>
            <div className="font-medieval mt-1 text-lg font-semibold italic text-amber-300">
              {t('poster_subtitle')}
            </div>

            <div className="my-4 flex items-center justify-center gap-3">
              <span className="h-px w-16 bg-gradient-to-r from-transparent to-amber-400/70" />
              <span className="text-amber-300">✦</span>
              <span className="h-px w-16 bg-gradient-to-l from-transparent to-amber-400/70" />
            </div>

            <p className="font-medieval text-xl leading-relaxed text-amber-50/95">
              {t('poster_body')}
            </p>

            <div className="mt-4 border border-amber-500/35 bg-black/40 px-4 py-2 font-medieval text-base italic text-amber-200/85">
              {t('poster_reward')}
            </div>

            <button
              type="button"
              onClick={onClosePosterModal}
              className="mt-6 cursor-pointer border border-amber-300 bg-gradient-to-b from-amber-600 to-amber-900 px-7 py-2.5 font-display text-xs font-bold tracking-[0.18em] text-amber-50 uppercase shadow-[0_0_20px_rgba(245,158,11,0.35)] transition hover:brightness-115"
            >
              {t('poster_close')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
