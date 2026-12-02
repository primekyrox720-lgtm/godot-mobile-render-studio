import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "app.lovable.lumen",
  appName: "Lumen",
  webDir: "www",
  android: {
    webContentsDebuggingEnabled: false,
    backgroundColor: "#000000",
    appendUserAgent: "puppeteer LumenApp/1.0",
  },
};

export default config;
