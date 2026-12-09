"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { english, readLanguage, saveLanguage, translator, type Language, type Translate } from "@/lib/i18n";
import { track } from "@/lib/analytics";

interface LanguageContextValue {
  language: Language;
  choose: (language: Language) => void;
  t: Translate;
}

const LanguageContext = createContext<LanguageContextValue>({ language: "en", choose: () => {}, t: english });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>("en");

  useEffect(() => {
    try {
      setLanguage(readLanguage(window.localStorage));
    } catch {
      // Accessing localStorage itself may throw.
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const value = useMemo<LanguageContextValue>(() => ({
    language,
    t: language === "en" ? english : translator(language),
    choose(next) {
      if (next !== language) track("language_changed", { language: next });
      setLanguage(next);
      try {
        saveLanguage(window.localStorage, next);
      } catch {
        // Storage access is optional.
      }
    },
  }), [language]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export function useT() {
  return useLanguage().t;
}
