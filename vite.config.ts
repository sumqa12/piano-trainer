import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // GitHub Pagesのサブパスでも動くよう相対パスにする。経路はハッシュ形式なので影響しない。
  base: "./",
  plugins: [react()],
  // あとから読み込む部品。先に用意しないと、開発サーバーが初回にページを読み込み直してしまう
  optimizeDeps: { include: ["zod"] },
  test: { include: ["src/**/*.test.ts"] },
});
