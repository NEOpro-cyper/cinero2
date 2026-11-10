import { useEffect } from "react";
import { Helmet } from "react-helmet-async";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { immer } from "zustand/middleware/immer";

import i18n, { ensureLanguageBundle } from "@/setup/i18n";
import { getLocaleInfo } from "@/utils/language";

export interface LanguageStore {
  language: string;
  setLanguage(v: string): void;
}

export const useLanguageStore = create(
  persist(
    immer<LanguageStore>((set) => ({
      language: navigator.language.split("-")[0],
      setLanguage(v) {
        set((s) => {
          s.language = v;
        });
      },
    })),
    { name: "__MW::locale" },
  ),
);

/**
 * Applies a language to the whole app. The translation bundle is loaded
 * on demand (code-split), so this is async — the UI falls back to English
 * until the chunk arrives, then re-renders automatically via i18next
 * change events.
 */
export async function changeAppLanguage(language: string) {
  const lang = getLocaleInfo(language);
  if (!lang) return;
  await ensureLanguageBundle(lang.code);
  await i18n.changeLanguage(lang.code);
}

export function isRightToLeft(language: string) {
  const lang = getLocaleInfo(language);
  if (!lang) return false;
  return lang.isRtl;
}

export function LanguageProvider() {
  const language = useLanguageStore((s) => s.language);

  useEffect(() => {
    changeAppLanguage(language);
  }, [language]);

  const isRtl = isRightToLeft(language);

  return (
    <Helmet>
      <html dir={isRtl ? "rtl" : "ltr"} />
    </Helmet>
  );
}
