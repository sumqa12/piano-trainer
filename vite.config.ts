import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // GitHub Pagesのサブパスでも動くよう相対パスにする。経路はハッシュ形式なので影響しない。
  base: "./",
  plugins: [react()],
  test: { include: ["src/**/*.test.ts"] },
});
