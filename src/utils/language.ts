import { iso6393To1 } from "iso-639-3";

// ── Lightweight language metadata ────────────────────────────────
// This module used to pull in @ladjs/country-language plus
// @sozialhelden/ietf-language-tags — a ~1.2 MB database loaded on every
// page load just to prettify ~55 language codes. Everything we need is
// now derived from the browser's built-in Intl.DisplayNames plus the
// small static tables below, so both packages are gone.

const languageOrder = ["en", "hi", "fr", "de", "nl", "pt"];

// mapping of language code to country code.
// multiple mappings can exist, since languages are spoken in multiple countries.
// This mapping purely exists to prioritize a country over another in languages where the base language code does
// not contain a region (i.e. if the language code is zh-Hant where Hant is a script) or if the region in the language code is incorrect
// iso639_1 -> iso3166 Alpha-2
const countryPriority: Record<string, string> = {
  zh: "cn",
  nv: "us",
};

// list of iso639_1 Alpha-2 codes used as default languages
const defaultLanguageCodes: string[] = [
  "ar-SA",
  "bg-BG",
  "bn-BD",
  "cs-CZ",
  "ca-AD",
  "da-DK",
  "de-DE",
  "de-CH",
  "el-GR",
  "en-US",
  "es-ES",
  "et-EE",
  "fa-IR",
  "fr-FR",
  "gl-ES",
  "gu-IN",
  "he-IL",
  "id-ID",
  "it-IT",
  "ja-JP",
  "ko-KR",
  "lv-LV",
  "ne-NP",
  "nl-NL",
  "pl-PL",
  "pt-BR",
  "ru-RU",
  "sl-SI",
  "sv-SE",
  "ta-LK",
  "th-TH",
  "tr-TR",
  "vi-VN",
  "zh-CN",
  "nv-US",
];

// Languages that render right-to-left
const RTL_LANGUAGES = new Set(["ar", "he", "fa", "ur"]);

export interface LocaleInfo {
  name: string;
  nativeName?: string;
  code: string;
  isRtl?: boolean;
}

const extraLanguages: Record<string, LocaleInfo> = {
  pirate: {
    code: "pirate",
    name: "Pirate",
    nativeName: "Pirate Tongue",
  },
  kitty: {
    code: "cat",
    name: "Cat",
    nativeName: "Kitty Speak",
  },
  uwu: {
    code: "uwu",
    name: "Cutsie OwO",
    nativeName: "UwU",
  },
  minion: {
    code: "minion",
    name: "Minion",
    nativeName: "Minionese",
  },
  tok: {
    code: "tok",
    name: "Toki pona",
    nativeName: "Toki pona",
  },
  futhark: {
    code: "futhark",
    name: "Elder Futhark (EN)",
    nativeName: "ᛖᛚᛞᛖᚱ ᚠᚢᚦᚨᚱᚲ",
  },
};

// English display names for every language (built once, reused)
const englishDisplayNames = new Intl.DisplayNames(["en"], {
  type: "language",
});

function nativeDisplayName(code: string): string | undefined {
  const languageCode = code.split("-")[0];
  if (languageCode.length !== 2 && languageCode.length !== 3) return undefined;
  try {
    const nativeDisplayNames = new Intl.DisplayNames([languageCode], {
      type: "language",
    });
    return nativeDisplayNames.of(code) ?? undefined;
  } catch {
    return undefined;
  }
}

function populateLanguageCode(language: string): string {
  if (language.includes("-")) return language;
  if (language.length !== 2) return language;
  return (
    defaultLanguageCodes.find((v) => v.startsWith(`${language}-`)) ?? language
  );
}

/**
 * @param locale idk what kinda code this takes, anything in ietf format I guess
 * @returns pretty format for language, null if it no info can be found for language
 */
export function getPrettyLanguageNameFromLocale(locale: string): string | null {
  const tag =
    locale.length === 3 ? (iso6393To1[locale] ?? locale) : (locale ?? "");
  if (!tag) return null;

  const [languageCode, region] = tag.split("-");
  let languageName: string | null = null;
  try {
    languageName = englishDisplayNames.of(languageCode) ?? null;
  } catch {
    languageName = null;
  }
  if (!languageName) return null;
  if (region) return `${languageName} (${region.toUpperCase()})`;
  return languageName;
}

/**
 * Sort locale codes by occurrence, rest on alphabetical order
 * @param langCodes list language codes to sort
 * @param appLanguage optional app language to prioritize
 * @returns sorted version of inputted list
 */
export function sortLangCodes(langCodes: string[], appLanguage?: string) {
  const languagesOrder = [...languageOrder];
  if (appLanguage && !languagesOrder.includes(appLanguage)) {
    languagesOrder.unshift(appLanguage);
  }
  const reversedOrder = [...languagesOrder].reverse(); // Reverse is necessary, not sure why

  const results = langCodes.sort((a, b) => {
    const langOrderA = reversedOrder.findIndex(
      (v) => a.startsWith(`${v}-`) || a === v,
    );
    const langOrderB = reversedOrder.findIndex(
      (v) => b.startsWith(`${v}-`) || b === v,
    );
    if (langOrderA !== -1 || langOrderB !== -1) return langOrderB - langOrderA;

    return a.localeCompare(b);
  });

  return results;
}

/**
 * Get country code for locale — used to pick the flag icon.
 * @param locale input locale
 * @returns country code or null
 */
export function getCountryCodeForLocale(locale: string): string | null {
  const populated = populateLanguageCode(locale);
  if (!populated) return null;

  const [languageCode, region] = populated.split("-");

  // Explicit region wins ("pt-BR" → br, "en-GB" → gb)
  if (region) return region.toLowerCase();

  // Otherwise use the prioritized country for the base language
  const priority = countryPriority[languageCode];
  if (priority) return priority;

  const defaultCode = defaultLanguageCodes.find((v) =>
    v.startsWith(`${languageCode}-`),
  );
  if (defaultCode) return defaultCode.split("-")[1].toLowerCase();

  return null;
}

/**
 * Get information for a specific local
 * @param locale local code
 * @returns locale object
 */
export function getLocaleInfo(locale: string): LocaleInfo | null {
  const realLocale = populateLanguageCode(locale);

  document.body.style.wordSpacing = "normal";

  const extraLang = extraLanguages[realLocale] ?? extraLanguages[locale];
  if (extraLang) {
    if (extraLang.code === "futhark") {
      document.body.style.wordSpacing = "5px";
    }
    return extraLang;
  }

  if (!realLocale) return null;
  const languageCode = realLocale.split("-")[0];
  if (languageCode.length < 2 || languageCode.length > 3) return null;

  let name: string | null = null;
  try {
    name = englishDisplayNames.of(realLocale) ?? null;
  } catch {
    name = null;
  }
  if (!name && realLocale.includes("-")) {
    try {
      name = englishDisplayNames.of(languageCode) ?? null;
    } catch {
      name = null;
    }
    const region = realLocale.split("-")[1];
    if (name && region) name = `${name} (${region.toUpperCase()})`;
  }
  if (!name) return null;

  return {
    code: realLocale,
    isRtl: RTL_LANGUAGES.has(languageCode),
    name,
    nativeName: nativeDisplayName(realLocale),
  };
}

/**
 * Converts a language code to a TMDB-compatible format (ISO 639-1 with region)
 * @param language The language code to convert
 * @returns A TMDB-compatible language code (e.g., "en-US", "el-GR")
 */
export function getTmdbLanguageCode(language: string): string {
  // Handle empty or undefined
  if (!language) return "en-US";

  // If it already has a region code (e.g., "en-US"), use it directly
  if (language.includes("-")) return language;

  // Handle special/custom languages by defaulting to English
  if (language.length > 2 || Object.keys(extraLanguages).includes(language))
    return "en-US";

  // For standard language codes, find the appropriate region from the existing defaultLanguageCodes array
  const defaultCode = defaultLanguageCodes.find((code) =>
    code.startsWith(`${language}-`),
  );

  if (defaultCode) return defaultCode;

  // If we can't find a good match, create a standard format like "fr-FR" from "fr"
  if (language.length === 2) {
    return `${language}-${language.toUpperCase()}`;
  }

  // Last resort fallback
  return "en-US";
}
