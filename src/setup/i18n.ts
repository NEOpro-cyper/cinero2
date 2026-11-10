import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import { appLanguageCodes, enTranslations, languageLoaders } from "@/assets/languages";
import { getLocaleInfo } from "@/utils/language";

// Only English ships in the main bundle (fallback language, needed for
// first paint). Every other locale is code-split and fetched on demand.
i18n.use(initReactI18next).init({
  fallbackLng: "en",
  resources: {
    en: { translation: enTranslations },
  },
  partialBundledLanguages: true,
  interpolation: {
    escapeValue: false, // not needed for react as it escapes by default
  },
});

const pendingBundles = new Map<string, Promise<void>>();

/**
 * Loads the translation bundle for a language if it is not already in
 * memory. Deduplicates concurrent calls so several components asking for
 * the same language only trigger one chunk fetch.
 */
export async function ensureLanguageBundle(code: string): Promise<void> {
  if (!code || code === "en") return;
  if (i18n.hasResourceBundle(code, "translation")) return;

  const loader = languageLoaders[code];
  if (!loader) return;

  let pending = pendingBundles.get(code);
  if (!pending) {
    pending = loader()
      .then((mod) => {
        i18n.addResourceBundle(code, "translation", mod.default, true, true);
      })
      .finally(() => {
        pendingBundles.delete(code);
      });
    pendingBundles.set(code, pending);
  }
  await pending;
}

export const appLanguageOptions = appLanguageCodes.map((lang) => {
  const langObj = getLocaleInfo(lang);
  if (!langObj)
    throw new Error(`Language with code ${lang} cannot be found in database`);
  return langObj;
});

export default i18n;
