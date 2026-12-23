// フェーズ0の検証ページだけを、このPCの中に配信する。使い方: node tools/phase0-serve.mjs
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const PORT = 5180;
const page = new URL("./phase0-check.html", import.meta.url);

createServer(async (req, res) => {
  if (req.url !== "/") return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(await readFile(page));
})
  .on("error", (e) => {
    console.error(e.code === "EADDRINUSE" ? `ポート${PORT}は使用中です。すでに起動していれば、そのまま http://localhost:${PORT} を開けます。` : e.message);
    process.exit(1);
  })
  .listen(PORT, "localhost", () => console.log(`Chromeで開いてください: http://localhost:${PORT}  （終了は Ctrl+C）`));
