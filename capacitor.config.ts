import type { CapacitorConfig } from "@capacitor/cli";

/**
 * MAXandra — нативная обёртка (Android / iOS).
 *
 * Веб-часть собирается в dist/ (npm run build) и упаковывается Capacitor'ом.
 * Сервер (REST + WebSocket + SQLite в /data) остаётся один — на Amvera Cloud,
 * поэтому нативное приложение и сайт работают с одной базой и синхронизированы.
 *
 * Адрес сервера клиент берёт в порядке приоритета:
 *   1. localStorage["maxandra.api"]  (можно задать из нативного кода при старте)
 *   2. VITE_API_URL, вшитый при сборке (см. .env / команду ниже)
 *   3. origin, с которого открыто приложение
 *
 * Сборка под Amvera-сервер:
 *   VITE_API_URL=https://<ваш-проект>.amvera.io npm run build
 *   npx cap sync
 */
const config: CapacitorConfig = {
  appId: "com.maxandra.app",
  appName: "MAXandra",
  webDir: "dist",
  backgroundColor: "#040a13",
  android: {
    allowMixedContent: false,
  },
  ios: {
    contentInset: "always",
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 600,
      backgroundColor: "#040a13",
      spinnerColor: "#45e0c0",
    },
    PushNotifications: {
      /* В форграунде приложение само показывает in-app уведомление; системный
         alert/sound поверх него давал дубль. */
      presentationOptions: ["badge"],
    },
  },
};

export default config;
