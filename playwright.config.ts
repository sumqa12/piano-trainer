import { defineConfig } from "@playwright/test";

const PORT = 5173;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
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
