// Desktop notification helpers: permission handling, a lightweight alert sound
// (no audio asset needed) and the persisted user preferences.

export interface NotificationPrefs {
  enabled: boolean;
  mutedChats: string[];
}

const STORAGE_KEY = "chat_notif_prefs";

export const defaultPrefs = (): NotificationPrefs => ({
  enabled: true,
  mutedChats: [],
});

export function loadPrefs(): NotificationPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultPrefs();
    const parsed = JSON.parse(raw);
    return {
      enabled: parsed?.enabled !== false,
      mutedChats: Array.isArray(parsed?.mutedChats)
        ? parsed.mutedChats.filter((id: unknown) => typeof id === "string")
        : [],
    };
  } catch {
    return defaultPrefs();
  }
}

export function savePrefs(prefs: NotificationPrefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Storage unavailable (private mode): notifications simply won't persist.
  }
}

export function isSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

/** Asks for permission. Returns true when notifications are allowed. */
export async function requestPermission(): Promise<boolean> {
  if (!isSupported()) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  try {
    return (await Notification.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

export function permissionState(): "granted" | "denied" | "default" | "unsupported" {
  if (!isSupported()) return "unsupported";
  return Notification.permission;
}

let audioContext: AudioContext | null = null;

/** Two-tone chime used for incoming messages and calls. */
export function playAlert(kind: "message" | "call" = "message") {
  try {
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return;
    if (!audioContext) audioContext = new Ctor();
    if (audioContext.state === "suspended") void audioContext.resume();

    const ctx = audioContext;
    const start = ctx.currentTime;
    const notes =
      kind === "call"
        ? [1046.5, 1046.5, 1318.5, 1046.5, 1318.5, 1567.98]
        : [880, 1174.66];
    const step = kind === "call" ? 0.18 : 0.14;
    const duration = kind === "call" ? 0.16 : 0.22;

    notes.forEach((freq, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = start + index * step;

      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.16, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + duration + 0.05);
    });
  } catch {
    // Autoplay policy or missing WebAudio: stay silent.
  }
}

interface DesktopNotificationOptions {
  title: string;
  body: string;
  tag?: string;
  icon?: string;
  onClick?: () => void;
}

export function showDesktopNotification({
  title,
  body,
  tag,
  icon,
  onClick,
}: DesktopNotificationOptions): boolean {
  if (!isSupported() || Notification.permission !== "granted") return false;
  try {
    const notification = new Notification(title, {
      body,
      tag,
      icon,
      silent: true, // The chime is played by playAlert() for a consistent sound.
    });
    if (onClick) {
      notification.onclick = () => {
        onClick();
        notification.close();
      };
    }
    return true;
  } catch {
    return false;
  }
}
