import { useSyncExternalStore } from "react";
import { apiFetch } from "./api";
import type { Language } from "./i18n";

/** Fase 17: preferências visuais do usuário, aplicadas em <html>. */
export type ThemeMode = "light" | "dark";
export type Accent = "emerald" | "blue" | "violet" | "rose";
export type FontSize = "sm" | "md" | "lg";
export type Density = "comfortable" | "compact";

export interface Appearance {
  theme: ThemeMode;
  accent: Accent;
  fontSize: FontSize;
  density: Density;
  language: Language;
}

export const ACCENTS: {
  id: Accent;
  labelKey:
    | "settings.accentEmerald"
    | "settings.accentBlue"
    | "settings.accentViolet"
    | "settings.accentRose";
  hex: string;
}[] = [
  { id: "emerald", labelKey: "settings.accentEmerald", hex: "#10b981" },
  { id: "blue", labelKey: "settings.accentBlue", hex: "#3b82f6" },
  { id: "violet", labelKey: "settings.accentViolet", hex: "#8b5cf6" },
  { id: "rose", labelKey: "settings.accentRose", hex: "#f43f5e" },
];

const STORAGE_KEY = "chat_appearance";
const LEGACY_THEME_KEY = "chat_theme";

const isLanguage = (v: unknown): v is Language => v === "pt" || v === "en" || v === "es";

const detectLanguage = (): Language => {
  try {
    const nav = navigator.language.toLowerCase();
    if (nav.startsWith("es")) return "es";
    if (nav.startsWith("pt")) return "pt";
    if (nav.startsWith("en")) return "en";
  } catch {}
  return "pt";
};

const detectTheme = (): ThemeMode => {
  try {
    const legacy = localStorage.getItem(LEGACY_THEME_KEY);
    if (legacy === "dark" || legacy === "light") return legacy;
    if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
  } catch {}
  return "light";
};

const defaults = (): Appearance => ({
  theme: detectTheme(),
  accent: "emerald",
  fontSize: "md",
  density: "comfortable",
  language: detectLanguage(),
});

const sanitize = (raw: any, base: Appearance): Appearance => {
  const next = { ...base };
  if (raw?.theme === "light" || raw?.theme === "dark") next.theme = raw.theme;
  if (
    raw?.accent === "emerald" ||
    raw?.accent === "blue" ||
    raw?.accent === "violet" ||
    raw?.accent === "rose"
  ) {
    next.accent = raw.accent;
  }
  if (raw?.fontSize === "sm" || raw?.fontSize === "md" || raw?.fontSize === "lg") {
    next.fontSize = raw.fontSize;
  }
  if (raw?.density === "comfortable" || raw?.density === "compact") {
    next.density = raw.density;
  }
  if (isLanguage(raw?.language)) next.language = raw.language;
  return next;
};

const load = (): Appearance => {
  const base = defaults();
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return sanitize(JSON.parse(stored), base);
  } catch {}
  return base;
};

let current: Appearance = load();
const listeners = new Set<() => void>();

/** Espelha as preferências no <html>, de onde o CSS do tema as lê. */
const apply = (value: Appearance) => {
  try {
    const root = document.documentElement;
    root.classList.toggle("dark", value.theme === "dark");
    root.dataset.accent = value.accent;
    root.dataset.font = value.fontSize;
    root.dataset.density = value.density;
    root.lang = value.language === "pt" ? "pt-BR" : value.language === "es" ? "es" : "en";
  } catch {}
};

const persist = (value: Appearance) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    // Mantém a chave antiga em sincronia: builds antigos do APK a leem.
    localStorage.setItem(LEGACY_THEME_KEY, value.theme);
  } catch {}
};

// Aplica antes do primeiro render para evitar "flash" de tema claro.
apply(current);

const pushToServer = (value: Appearance) => {
  try {
    if (!localStorage.getItem("chat_token")) return;
  } catch {
    return;
  }
  void apiFetch("/api/user/preferences", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  }).catch(() => {});
};

export const getAppearance = () => current;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Atualiza (parcialmente) e propaga para CSS, localStorage e servidor. */
export const updateAppearance = (patch: Partial<Appearance>) => {
  current = sanitize(patch, current);
  apply(current);
  persist(current);
  listeners.forEach((listener) => listener());
  pushToServer(current);
};

/** Preferências vindas do servidor no login: local tem prioridade se o
 *  usuário ainda não tem preferências salvas na conta. */
export const hydrateAppearance = (raw: any) => {
  if (!raw || typeof raw !== "object") return;
  current = sanitize(raw, current);
  apply(current);
  persist(current);
  listeners.forEach((listener) => listener());
};

export const useAppearance = () => useSyncExternalStore(subscribe, getAppearance, getAppearance);
