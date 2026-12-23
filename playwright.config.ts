import { defineConfig } from "@playwright/test";

const PORT = 5173;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  // 時間を測る試験が多い。同時に動かしすぎると、画面の更新が1秒近く止まって結果が変わる
  workers: process.env.CI ? 2 : 5,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: "chrome",
    locale: "ja-JP",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    port: PORT,
    // Viteは同じプロジェクトの二重起動を拒むので、手元で起動中ならそれを使う
    reuseExistingServer: !process.env.CI,
  },
});
