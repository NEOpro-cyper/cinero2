// ── Locale registry ──────────────────────────────────────────────
// Only English is bundled statically (it is the fallback language and
// must be available for first paint). Every other locale is loaded
// through a dynamic import — Vite turns each entry into its own small
// chunk that is fetched on demand (at startup for the user's language,
// or when they switch languages in Settings). This keeps ~1.3 MB of
// translation JSON out of the initial page load.

import en from "@/assets/locales/en.json";

export const enTranslations = en;

type LocaleLoader = () => Promise<{ default: Record<string, unknown> }>;

export const languageLoaders: Record<string, LocaleLoader> = {
  ar: () => import("@/assets/locales/ar.json"),
  bg: () => import("@/assets/locales/bg.json"),
  bn: () => import("@/assets/locales/bn.json"),
  ca: () => import("@/assets/locales/ca.json"),
  "ca-ES": () => import("@/assets/locales/ca@valencia.json"),
  cs: () => import("@/assets/locales/cs.json"),
  da: () => import("@/assets/locales/da.json"),
  de: () => import("@/assets/locales/de.json"),
  "de-CH": () => import("@/assets/locales/de-CH.json"),
  el: () => import("@/assets/locales/el.json"),
  es: () => import("@/assets/locales/es.json"),
  et: () => import("@/assets/locales/et.json"),
  fa: () => import("@/assets/locales/fa.json"),
  fi: () => import("@/assets/locales/fi-FI.json"),
  fr: () => import("@/assets/locales/fr.json"),
  futhark: () => import("@/assets/locales/futhark.json"),
  gl: () => import("@/assets/locales/gl.json"),
  gu: () => import("@/assets/locales/gu.json"),
  he: () => import("@/assets/locales/he.json"),
  hi: () => import("@/assets/locales/hi.json"),
  hu: () => import("@/assets/locales/hu.json"),
  id: () => import("@/assets/locales/id.json"),
  "is-IS": () => import("@/assets/locales/is-IS.json"),
  it: () => import("@/assets/locales/it.json"),
  ja: () => import("@/assets/locales/ja.json"),
  kitty: () => import("@/assets/locales/kitty.json"),
  km: () => import("@/assets/locales/km.json"),
  ko: () => import("@/assets/locales/ko.json"),
  lv: () => import("@/assets/locales/lv.json"),
  minion: () => import("@/assets/locales/minion.json"),
  ne: () => import("@/assets/locales/ne.json"),
  nl: () => import("@/assets/locales/nl.json"),
  nv: () => import("@/assets/locales/nv.json"),
  pa: () => import("@/assets/locales/pa.json"),
  pirate: () => import("@/assets/locales/pirate.json"),
  pl: () => import("@/assets/locales/pl.json"),
  "pt-BR": () => import("@/assets/locales/pt-BR.json"),
  "pt-PT": () => import("@/assets/locales/pt-PT.json"),
  ro: () => import("@/assets/locales/ro.json"),
  ru: () => import("@/assets/locales/ru.json"),
  si: () => import("@/assets/locales/si.json"),
  sl: () => import("@/assets/locales/sl.json"),
  sv: () => import("@/assets/locales/sv.json"),
  ta: () => import("@/assets/locales/ta.json"),
  th: () => import("@/assets/locales/th.json"),
  tok: () => import("@/assets/locales/tok.json"),
  tr: () => import("@/assets/locales/tr.json"),
  uk: () => import("@/assets/locales/uk.json"),
  umb: () => import("@/assets/locales/umb.json"),
  "ur-PK": () => import("@/assets/locales/ur_PK.json"),
  uwu: () => import("@/assets/locales/uwu.json"),
  vi: () => import("@/assets/locales/vi.json"),
  "zh-Hant": () => import("@/assets/locales/zh-Hant.json"),
  zh: () => import("@/assets/locales/zh.json"),
};

export const appLanguageCodes = ["en", ...Object.keys(languageLoaders)];
