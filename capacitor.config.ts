import type { CapacitorConfig } from "@capacitor/cli";

// The Android shell loads the published Lumen app (server-rendered + AI copilot need the live server).
const config: CapacitorConfig = {
  appId: "app.lovable.lumen",
  appName: "Lumen",
  webDir: "www",
  server: { url: process.env["LUMEN_APP_URL"] ?? "https://mobile-render-workshop.lovable.app", cleartext: false },
  android: { webContentsDebuggingEnabled: false },
};
export default config;
