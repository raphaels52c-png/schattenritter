import { STORY_DE, STORY_EN } from './story';
import { UI_DE, UI_EN } from './ui';
import { WORLD_DE, WORLD_EN } from './world';

export type Lang = 'en' | 'de';

const EN = { ...UI_EN, ...WORLD_EN, ...STORY_EN };
const DE: Record<keyof typeof EN, string> = { ...UI_DE, ...WORLD_DE, ...STORY_DE };

export type I18nKey = keyof typeof EN;

export const LANG_STORAGE_KEY = 'schattenritter_lang';

const DICTS: Record<Lang, Record<I18nKey, string>> = {
  en: EN,
  de: DE,
};

const listeners = new Set<() => void>();

function readInitialLang(): Lang {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'en' || saved === 'de') {
        return saved;
      }
    }
  } catch {
    // Ignore storage access errors (private browsing / blocked storage)
  }
  return 'en';
}

let currentLang: Lang = readInitialLang();

function syncDocumentLang(lang: Lang): void {
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = lang;
    }
  } catch {
    // Ignore non-browser environments
  }
}

syncDocumentLang(currentLang);

export function getLang(): Lang {
  return currentLang;
}

export function setLang(next: Lang): void {
  if (next !== 'en' && next !== 'de') return;
  if (next === currentLang) return;
  currentLang = next;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    }
  } catch {
    // Ignore storage write errors
  }
  syncDocumentLang(next);
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeLang(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function t(key: I18nKey, params?: Record<string, string | number>): string {
  const dict = DICTS[currentLang] ?? EN;
  let text = dict[key] ?? EN[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

const REGION_MAP: ReadonlyArray<{ de: string; en: string }> = [
  { de: 'Dorf Aschenbach', en: 'Ashenbrook Village' },
  { de: 'Aschenbach', en: 'Ashenbrook' },
  { de: 'Sonnenfeste', en: 'Sunhold' },
  { de: 'Äußeres Südtor', en: 'Outer South Gate' },
  { de: 'Großer Marktplatz', en: 'Grand Market Square' },
  { de: 'Marktplatz', en: 'Market Square' },
  { de: 'Düsterwald', en: 'Duskwood' },
  { de: 'Tannenwald', en: 'Pinewood' },
  { de: 'Königsschloss', en: 'Royal Castle' },
  { de: 'Feuerzitadelle', en: 'Fire Citadel' },
  { de: 'Mühlenfelder vor dem Südtor', en: 'Millfields before the South Gate' },
  { de: 'Banditen-Verhau', en: 'Bandit Barricade' },
  { de: 'Waldverhau', en: 'Forest Barricade' },
  { de: 'Furt', en: 'Ford' },
  { de: 'Kanalviertel', en: 'Canal District' },
  { de: 'Königsbrücke', en: "King's Bridge" },
  { de: 'Thronsaal', en: 'Throne Room' },
];

/**
 * Backward-compatible region label mapper so existing German localStorage saves
 * and Etappe-1 engine strings render cleanly in the active language.
 */
export function localizeRegionName(raw: string): string {
  if (!raw) return raw;
  const target = getLang();
  for (const entry of REGION_MAP) {
    if (raw === entry.de || raw === entry.en) {
      return entry[target];
    }
  }
  // Handle compound strings like "Sonnenfeste · Großer Marktplatz"
  let result = raw;
  for (const entry of REGION_MAP) {
    if (target === 'en' && result.includes(entry.de)) {
      result = result.replaceAll(entry.de, entry.en);
    } else if (target === 'de' && result.includes(entry.en)) {
      result = result.replaceAll(entry.en, entry.de);
    }
  }
  return result;
}
