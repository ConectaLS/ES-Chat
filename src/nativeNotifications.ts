/**
 * Notificações nativas do Android (app InstantBR).
 *
 * As Web Notifications do navegador não existem dentro do WebView, então quando
 * o app roda nativamente usamos @capacitor/local-notifications. No navegador
 * comum tudo cai no código web existente (src/notifications.ts).
 */
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";

const CHANNEL_ID = "messages";
const CHANNEL_ID_CALLS = "calls";

let nativeReady = false;
let permissionAsked = false;

/** true quando rodando dentro do app Android (Capacitor). */
export function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("LocalNotifications");
  } catch {
    return false;
  }
}

/**
 * Fase 18: versionName do APK instalado. O plugin @capacitor/app é carregado
 * sob demanda (import dinâmico) e pode não existir em builds antigos — nesse
 * caso devolve null e o banner de atualização trata como desatualizado.
 */
export async function nativeAppVersion(): Promise<string | null> {
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("App")) return null;
    const { App } = await import("@capacitor/app");
    const info = await App.getInfo();
    return info.version ? String(info.version) : null;
  } catch {
    return null;
  }
}

/** Cria os canais de notificação e pede permissão (chamar após gesto do usuário). */
export async function initNativeNotifications(): Promise<boolean> {
  if (!isNative() || nativeReady) return nativeReady;
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: "Mensagens",
      description: "Novas mensagens no EaE instant",
      importance: 5,
      sound: "default",
      vibration: true,
    });
    await LocalNotifications.createChannel({
      id: CHANNEL_ID_CALLS,
      name: "Chamadas",
      description: "Chamadas de voz e vídeo",
      importance: 5,
      sound: "default",
      vibration: true,
    });

    if (!permissionAsked) {
      permissionAsked = true;
      const perm = await LocalNotifications.requestPermissions();
      nativeReady = perm.display === "granted";
    } else {
      nativeReady = true;
    }
  } catch (err) {
    console.warn("[nativeNotifications] init falhou:", err);
    nativeReady = false;
  }
  return nativeReady;
}

function canNotifyInBackground(): boolean {
  // Só faz sentido fora da aba visível; em primeiro plano o próprio app toca som.
  if (typeof document !== "undefined" && !document.hidden) return false;
  return nativeReady;
}

let nextId = 1;

/** Notificação nativa para mensagem recebida com o app em segundo plano. */
export async function nativeNotifyMessage(opts: {
  title: string;
  body: string;
  chatId?: string;
  username?: string;
}): Promise<boolean> {
  if (!canNotifyInBackground()) return false;
  try {
    await LocalNotifications.schedule({
      notifications: [
        {
          id: nextId++ % 2147483647,
          title: opts.title,
          body: opts.body,
          channelId: CHANNEL_ID,
          sound: "default",
          smallIcon: "ic_stat_notify",
          extra: { chatId: opts.chatId ?? "", username: opts.username ?? "" },
        },
      ],
    });
    return true;
  } catch (err) {
    console.warn("[nativeNotifications] schedule falhou:", err);
    return false;
  }
}

/** Notificação nativa para chamada recebida. */
export async function nativeNotifyCall(opts: {
  title: string;
  body: string;
  chatId?: string;
}): Promise<boolean> {
  if (!isNative() || !nativeReady) return false;
  try {
    await LocalNotifications.schedule({
      notifications: [
        {
          id: nextId++ % 2147483647,
          title: opts.title,
          body: opts.body,
          channelId: CHANNEL_ID_CALLS,
          sound: "default",
          smallIcon: "ic_stat_notify",
          extra: { type: "call", chatId: opts.chatId ?? "" },
        },
      ],
    });
    return true;
  } catch (err) {
    console.warn("[nativeNotifications] call falhou:", err);
    return false;
  }
}

/** Remove todas as notificações pendentes (ao abrir o app). */
export async function nativeCancelAll(): Promise<void> {
  if (!isNative() || !nativeReady) return;
  try {
    await LocalNotifications.cancel({ notifications: [] });
  } catch {
    /* ignora */
  }
}
