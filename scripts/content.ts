// 教材の定義からMusicXMLと一覧を作る。--check を付けると、書き込まずに検証だけする。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { VerovioToolkit } from "verovio/esm";
import createVerovioModule from "verovio/wasm";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { toMusicXml } from "../src/core/musicXml.ts";
import { defineScore, type Score } from "../src/core/notation.ts";
import { FINAL_THEORY } from "../src/core/rules.ts";
import type { Course, Example, Lesson, LessonStep } from "../src/course/types.ts";
import { readScore } from "../src/score/readScore.ts";
import { DEFAULT_TEMPO, exampleScore } from "../src/theory/example.ts";
import {
  generateQuestions,
  type KeyboardSpec,
  QUESTION_KINDS,
  questionOf,
  type Scope,
} from "../src/theory/questions.ts";

const LOWEST = 28;
const HIGHEST = 103;
const YEARS_AFTER_DEATH = 70;
const PIECES = new URL("../content/pieces/", import.meta.url);
const COURSES = new URL("../content/courses/", import.meta.url);
/** 出題の範囲ごとに、この数のシードで問題を作って確かめる */
const SAMPLE_SEEDS = 40;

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

const MeasureSource = z.strictObject({
  R: z.union([z.string(), z.array(z.string())]).optional(),
  L: z.union([z.string(), z.array(z.string())]).optional(),
  chords: z.string().optional(),
  time: z.string().optional(),
  tempo: z.number().positive().optional(),
  fifths: z.int().min(-7).max(7).optional(),
  beats: z.number().positive().optional(),
  repeat: z.enum(["start", "end", "both"]).optional(),
  ending: z.int().positive().optional(),
});
const example = { tempo: z.number().min(20).max(300).optional(), click: z.boolean().optional() };
const Fifths = z.int().min(-7).max(7);
const ExampleSchema: z.ZodType<Example> = z.union([
  z.strictObject({
    ...example,
    score: z.strictObject({
      fifths: Fifths.optional(),
      time: z.string().optional(),
      measures: z.array(MeasureSource).min(1),
    }),
  }),
  z.strictObject({ ...example, chord: z.string(), inversions: z.array(z.int().min(0)).min(1).optional() }),
  z.strictObject({ ...example, scale: z.string() }),
]);
const NoteRange = z.tuple([z.string(), z.string()]);
const ScopeSchema: z.ZodType<Scope> = z.strictObject({
  kinds: z.array(z.enum(QUESTION_KINDS)).min(1),
  notes: z.strictObject({ treble: NoteRange.optional(), bass: NoteRange.optional() }).optional(),
  outside: z.boolean().optional(),
  fifths: z.array(Fifths).min(1).optional(),
  scales: z.array(z.string()).min(1).optional(),
  keys: z.array(z.string()).min(1).optional(),
  chords: z.array(z.string()).min(1).optional(),
  inversions: z.array(z.int().min(0)).min(1).optional(),
  intervals: z.array(z.string()).min(1).optional(),
  ears: z.array(z.string()).min(1).optional(),
});
const KeyboardSchema: z.ZodType<KeyboardSpec> = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("readNote"),
    note: z.string(),
    clef: z.enum(["treble", "bass"]),
    fifths: Fifths.optional(),
  }),
  z.strictObject({ kind: z.literal("playScale"), scale: z.string() }),
  z.strictObject({ kind: z.literal("playChord"), chord: z.string(), inversion: z.int().min(0).optional() }),
]);
const text = z.string().trim().min(1);
const StepSchema: z.ZodType<LessonStep> = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("explain"), title: text, body: text, example: ExampleSchema }),
  z.strictObject({ type: z.literal("keyboard"), intro: text.optional(), question: KeyboardSchema }),
  z.strictObject({
    type: z.literal("exercise"),
    piece: text,
    intro: text.optional(),
    pass: z.strictObject({ speed: z.number().min(0.25).max(1.5), score: z.int().min(1).max(100) }),
  }),
  z
    .strictObject({
      type: z.literal("quiz"),
      scope: ScopeSchema,
      count: z.int().positive(),
      pass: z.int().positive(),
    })
    .refine((q) => q.pass <= q.count, "合格に要る数が、問題の数を超えています"),
]);
const Id = z.string().regex(/^[a-z0-9-]+$/);
const LessonSchema: z.ZodType<Lesson> = z.strictObject({
  id: Id,
  title: text,
  steps: z.array(StepSchema).min(1),
});
const CourseSchema = z.strictObject({
  id: Id,
  title: text,
  summary: text,
  /** lessons フォルダーのファイル名を、進む順に */
  lessons: z.array(z.string()),
  final: z.strictObject({ piece: text, scoreOnly: z.boolean(), theory: ScopeSchema }).nullable(),
});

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

function report(where: string, error: unknown) {
  const detail = error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message;
  problems.push(`${where}: ${detail}`);
}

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

/** 譜面を、画面と同じ手順で読む。警告が出たら問題とする。 */
function readChecked(xml: string) {
  warnings = [];
  const loaded = readScore(toolkit, xml, parseXml);
  if (warnings.length) throw new Error(`Verovioの警告: ${warnings.join(" / ")}`);
  return loaded;
}

const index: z.infer<typeof PieceMeta>[] = [];
const lengths = new Map<string, number>();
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
    const { timeline } = readChecked(xml);
    const played = new Set(timeline.notes.flatMap((n) => n.elementIds));
    const lost = ids.filter((x) => !played.has(x));
    if (lost.length) throw new Error(`演奏順に現れない音符があります: ${lost.join(", ")}`);
    const outside = timeline.notes.filter((n) => n.midi < LOWEST || n.midi > HIGHEST);
    if (outside.length) throw new Error(`鍵盤の範囲を外れています: ${outside.map((n) => n.id).join(", ")}`);

    output(new URL("score.musicxml", dir), xml, id);
    index.push(meta);
    lengths.set(id, timeline.measures.length);
  } catch (error) {
    report(id, error);
  }
}
output(new URL("../index.json", PIECES), `${JSON.stringify(index, null, 2)}\n`, "一覧");

const readYaml = (url: URL) => parseYaml(readFileSync(url, "utf8"));
const checkRange = (midis: number[]) => {
  const outside = midis.filter((m) => m < LOWEST || m > HIGHEST);
  if (outside.length) throw new Error(`鍵盤の範囲を外れています: ${outside.join(", ")}`);
};

/** 出題の範囲から実際に問題を作り、譜例が読めて、答えが弾けることを確かめる。 */
const seen = new Set<string>();
function checkScope(scope: Scope, count: number) {
  for (let seed = 0; seed < SAMPLE_SEEDS; seed++) {
    for (const { figure, answer, key } of generateQuestions(scope, count, seed)) {
      if (seen.has(key)) continue;
      seen.add(key);
      if (answer.type === "keys") checkRange(answer.midis);
      if (figure) readChecked(toMusicXml(defineScore(figure), { title: "", tempo: DEFAULT_TEMPO }));
    }
  }
}

function checkPiece(id: string, kind: "piece" | "exercise") {
  const piece = index.find((p) => p.id === id);
  if (!piece) throw new Error(`曲「${id}」がありません`);
  if (piece.kind !== kind) throw new Error(`曲「${id}」の種類が ${kind} ではありません`);
}

function checkStep(step: LessonStep) {
  if (step.type === "explain") {
    const { timeline } = readChecked(
      toMusicXml(defineScore(exampleScore(step.example)), { title: "", tempo: DEFAULT_TEMPO }),
    );
    checkRange(timeline.notes.map((n) => n.midi));
  } else if (step.type === "keyboard") {
    const { answer, figure } = questionOf(step.question);
    if (answer.type === "keys") checkRange(answer.midis);
    if (figure) readChecked(toMusicXml(defineScore(figure), { title: "", tempo: DEFAULT_TEMPO }));
  } else if (step.type === "exercise") {
    checkPiece(step.piece, "exercise");
    const length = lengths.get(step.piece)!;
    if (length < 4 || length > 8) throw new Error(`練習曲「${step.piece}」が${length}小節です（4〜8小節）`);
  } else checkScope(step.scope, step.count);
}

const courses: Course[] = [];
const lessonIds = new Set<string>();
const folders = readdirSync(COURSES, { withFileTypes: true }).filter((d) => d.isDirectory());
for (const [i, { name }] of folders.sort((a, b) => a.name.localeCompare(b.name)).entries()) {
  const dir = new URL(`${name}/`, COURSES);
  try {
    if (Number(name.slice(0, 2)) !== i + 1) throw new Error("フォルダー名の番号が、1から順になっていません");
    const course = CourseSchema.parse(readYaml(new URL("course.yaml", dir)));
    if (!!course.final !== course.lessons.length > 0) {
      throw new Error("レッスンと最終課題は、両方そろえるか、両方なしにしてください");
    }
    const lessons: Lesson[] = [];
    for (const file of course.lessons) {
      const where = `${name}/${file}`;
      try {
        const lesson = LessonSchema.parse(readYaml(new URL(`lessons/${file}.yaml`, dir)));
        if (lessonIds.has(lesson.id)) throw new Error(`id「${lesson.id}」が重複しています`);
        lessonIds.add(lesson.id);
        for (const type of ["explain", "keyboard", "exercise", "quiz"]) {
          if (!lesson.steps.some((s) => s.type === type)) throw new Error(`${type} の手順がありません`);
        }
        lesson.steps.forEach((step, n) => {
          try {
            checkStep(step);
          } catch (error) {
            report(`${where} 手順${n + 1}`, error);
          }
        });
        lessons.push(lesson);
      } catch (error) {
        report(where, error);
      }
    }
    if (course.final) {
      checkPiece(course.final.piece, "piece");
      checkScope(course.final.theory, FINAL_THEORY.count);
      output(new URL("lessons.json", dir), `${JSON.stringify(lessons, null, 2)}\n`, `${name}のレッスン`);
    }
    courses.push({ ...course, number: i + 1, lessons: lessons.map(({ id, title }) => ({ id, title })) });
  } catch (error) {
    report(name, error);
  }
}
output(new URL("courses.json", COURSES), `${JSON.stringify(courses, null, 2)}\n`, "コースの一覧");

if (problems.length) {
  console.error(`教材に問題があります。\n${problems.map((p) => `- ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`教材 ${index.length}曲、${courses.length}コース、${lessonIds.size}レッスン、問題なし`);
