// 教材の定義からMusicXMLと一覧を作る。--check を付けると、書き込まずに検証だけする。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { VerovioToolkit } from "verovio/esm";
import createVerovioModule from "verovio/wasm";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { toMusicXml } from "../src/core/musicXml.ts";
import type { Score } from "../src/core/notation.ts";
import { readScore } from "../src/score/readScore.ts";

const LOWEST = 28;
const HIGHEST = 103;
const YEARS_AFTER_DEATH = 70;
const PIECES = new URL("../content/pieces/", import.meta.url);

const PieceMeta = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9-]+$/),
    title: z.string().min(1),
    kind: z.enum(["piece", "exercise", "test"]),
    composer: z.strictObject({ name: z.string().min(1), died: z.number().int().nullable() }),
    tempo: z.number().min(20).max(300),
    origin: z.enum(["public-domain", "original"]),
    source: z.string().min(1),
    license: z.string().min(1),
  })
  .refine(
    ({ origin, composer: { died } }) =>
      origin === "original" || (died !== null && died + YEARS_AFTER_DEATH < new Date().getFullYear()),
    "公有の曲には、死後70年を過ぎた作曲者の没年が必要です",
  );

const checkOnly = process.argv.includes("--check");
const problems: string[] = [];
const { DOMParser } = new JSDOM().window;
const parseXml = (xml: string) => new DOMParser().parseFromString(xml, "text/xml");

// Verovioの警告はconsoleに出るので、集めて問題として扱う
let warnings: string[] = [];
for (const method of ["log", "info", "warn", "error"] as const) {
  const original = console[method];
  console[method] = (...args: unknown[]) => {
    const text = args.join(" ").trim();
    if (/^\[(Warning|Error)\]/.test(text)) warnings.push(text);
    else original(...args);
  };
}
const toolkit = new VerovioToolkit(await createVerovioModule());

/** 生成物を書く。検証だけのときは、今あるものと同じかを確かめる。 */
function output(url: URL, text: string, label: string) {
  if (!checkOnly) return writeFileSync(url, text);
  let current = "";
  try {
    current = readFileSync(url, "utf8");
  } catch {
    // まだ生成していない
  }
  if (current !== text) problems.push(`${label}: 生成物が古いままです。npm run content を実行してください`);
}

const index = [];
for (const id of readdirSync(PIECES, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort()) {
  const dir = new URL(`${id}/`, PIECES);
  try {
    const meta = PieceMeta.parse(parseYaml(readFileSync(new URL("piece.yaml", dir), "utf8")));
    if (meta.id !== id) throw new Error(`id が「${meta.id}」で、フォルダー名と違います`);
    const score = ((await import(new URL("score.src.ts", dir).href)) as { default: Score }).default;
    const xml = toMusicXml(score, meta);

    const ids = [...xml.matchAll(/<note id="([^"]+)"/g)].map((m) => m[1]!);
    if (new Set(ids).size !== ids.length) throw new Error("音符のIDが重複しています");
    warnings = [];
    const { timeline } = readScore(toolkit, xml, parseXml);
    if (warnings.length) throw new Error(`Verovioの警告: ${warnings.join(" / ")}`);
    const played = new Set(timeline.notes.flatMap((n) => n.elementIds));
    const lost = ids.filter((x) => !played.has(x));
    if (lost.length) throw new Error(`演奏順に現れない音符があります: ${lost.join(", ")}`);
    const outside = timeline.notes.filter((n) => n.midi < LOWEST || n.midi > HIGHEST);
    if (outside.length) throw new Error(`鍵盤の範囲を外れています: ${outside.map((n) => n.id).join(", ")}`);

    output(new URL("score.musicxml", dir), xml, id);
    index.push(meta);
  } catch (error) {
    const detail = error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message;
    problems.push(`${id}: ${detail}`);
  }
}
output(new URL("../index.json", PIECES), `${JSON.stringify(index, null, 2)}\n`, "一覧");

if (problems.length) {
  console.error(`教材に問題があります。\n${problems.map((p) => `- ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`教材 ${index.length}曲、問題なし`);
