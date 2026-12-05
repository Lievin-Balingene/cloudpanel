import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { LANGUAGE_CATALOG, PACKS, isLocaleCode, type LocaleCode } from "./messages";

const STORAGE_KEY = "vzone-lang";

type I18nValue = {
  locale: LocaleCode;
  installed: LocaleCode[];
  t: (text: string) => string;
  setLocale: (code: string) => void;
  refreshInstalled: () => Promise<void>;
};

const I18nContext = createContext<I18nValue | null>(null);

function storedLocale(): LocaleCode {
  const raw = localStorage.getItem(STORAGE_KEY) || "fr";
  return isLocaleCode(raw) ? raw : "fr";
}

async function loadInstalled(): Promise<{ installed: LocaleCode[]; fallback: LocaleCode }> {
  try {
    const response = await fetch("/api/v1/server-setup/languages/");
    if (!response.ok) return { installed: ["fr"], fallback: "fr" };
    const body = (await response.json()) as { data?: { installed?: string[]; default?: string } };
    const installed = (body.data?.installed || ["fr"]).filter(isLocaleCode);
    const fallback = isLocaleCode(body.data?.default || "") ? (body.data?.default as LocaleCode) : "fr";
    return { installed: installed.length ? installed : ["fr"], fallback };
  } catch {
    return { installed: ["fr"], fallback: "fr" };
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(storedLocale);
  const [installed, setInstalled] = useState<LocaleCode[]>(["fr"]);

  const refreshInstalled = async () => {
    const payload = await loadInstalled();
    setInstalled(payload.installed);
    setLocaleState((current) => {
      if (payload.installed.includes(current)) return current;
      const next = payload.installed.includes(payload.fallback) ? payload.fallback : "fr";
      localStorage.setItem(STORAGE_KEY, next);
      return next;
    });
  };

  useEffect(() => {
    void refreshInstalled();
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale === "ln" ? "ln" : locale;
  }, [locale]);

  const value = useMemo<I18nValue>(() => {
    const pack = PACKS[locale] || {};
    return {
      locale,
      installed,
      t: (text: string) => pack[text] || text,
      setLocale: (code: string) => {
        if (!isLocaleCode(code) || !installed.includes(code)) return;
        localStorage.setItem(STORAGE_KEY, code);
        setLocaleState(code);
      },
      refreshInstalled,
    };
  }, [locale, installed]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const value = useContext(I18nContext);
  if (!value) {
    return {
      locale: "fr" as LocaleCode,
      installed: ["fr"] as LocaleCode[],
      t: (text: string) => text,
      setLocale: () => undefined,
      refreshInstalled: async () => undefined,
    };
  }
  return value;
}

export function LanguageSelect({ className = "" }: { className?: string }) {
  const { locale, installed, setLocale, t } = useI18n();
  return (
    <label className={`inline-flex min-h-11 items-center gap-2 text-sm ${className}`}>
      <span className="sr-only">{t("Langue")}</span>
      <select
        className="vz-input min-h-11 py-2"
        value={locale}
        aria-label={t("Langue")}
        onChange={(event) => setLocale(event.target.value)}
      >
        {LANGUAGE_CATALOG.filter((item) => installed.includes(item.code)).map((item) => (
          <option key={item.code} value={item.code}>
            {item.native}
          </option>
        ))}
      </select>
    </label>
  );
}
