import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "br.projetols.instantbr",
  appName: "InstantBR",
  webDir: "dist",
  backgroundColor: "#00a884",
  // The app is a native shell around the live site, so every fix published on
  // eschat.projetols.site reaches installed clients without a new APK.
  server: {
    url: "https://eschat.projetols.site",
    cleartext: false,
    androidScheme: "https",
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
