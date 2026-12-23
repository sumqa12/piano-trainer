import { z } from "zod";
import type { CourseProgress, LessonProgress, TaskProgress } from "../course/progress.ts";
import { type Attempt, type DeviceProfile, db, type Settings } from "./db.ts";

const FORMAT = "piano-trainer";
/** 書き出しの形を変えたら上げ、古い版の読み込みも残す */
const VERSION = 2;

const midi = z.int().min(0).max(127);
const percent = z.number().min(0).max(100);
const ratio = z.number().min(0).max(1);
const measure = z.int().min(0);

const deviceSchema: z.ZodType<DeviceProfile> = z.object({
  id: z.literal("default"),
  port: z.object({ id: z.string(), name: z.string() }),
  channel: z.int().min(1).max(16),
  lowestMidi: midi,
  highestMidi: midi,
  audioCalibrationMs: z.number().min(-1000).max(1000),
  hasActiveSensing: z.boolean(),
});
const settingsSchema: z.ZodType<Settings> = z.object({
  id: z.literal("default"),
  volume: percent,
  clickVolume: percent,
  view: z.enum(["score", "notes"]),
  noteNames: z.enum(["none", "solfege", "letters"]),
});
const attemptSchema: z.ZodType<Attempt> = z.object({
  id: z.string().min(1),
  pieceId: z.string().min(1),
  startedAt: z.iso.datetime(),
  context: z.enum(["practice", "exercise", "final"]),
  view: z.enum(["score", "notes"]),
  speed: z.number().positive(),
  hands: z.array(z.enum(["R", "L"])).min(1),
  range: z.object({ fromMeasure: measure, toMeasure: measure }).nullable(),
  total: percent,
  noteScore: ratio,
  timingScore: ratio,
  hitRate: z.object({ R: ratio.nullable(), L: ratio.nullable() }),
  medianErrorMs: z.number(),
  measureMisses: z.record(z.string().regex(/^\d+$/), measure),
  played: z
    .array(
      z.object({
        midi,
        velocity: midi,
        onMs: z.number(),
        offMs: z.number().optional(),
      }),
    )
    .nullable(),
  rulesVersion: z.int().positive(),
});
const lessonSchema: z.ZodType<LessonProgress> = z.object({
  lessonId: z.string().min(1),
  completedAt: z.iso.datetime().nullable(),
  stepIndex: z.int().min(0),
});
const taskSchema: z.ZodType<TaskProgress> = z.object({
  bestScore: percent,
  passedAt: z.iso.datetime().nullable(),
});
const courseSchema: z.ZodType<CourseProgress> = z.object({
  courseId: z.string().min(1),
  performance: taskSchema,
  theory: taskSchema,
});
const backupSchema = z.object({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  exportedAt: z.iso.datetime(),
  device: deviceSchema.nullable(),
  settings: settingsSchema.nullable(),
  attempts: z.array(attemptSchema),
  lessonProgress: z.array(lessonSchema),
  courseProgress: z.array(courseSchema),
});
export type Backup = z.infer<typeof backupSchema>;

/** notBackup: このアプリのファイルではない / newer: 新しい版で書き出された / broken: 中身が壊れている */
export type BackupProblem = "notBackup" | "newer" | "broken";

const STORES = ["device", "settings", "attempts", "lessonProgress", "courseProgress"] as const;

export async function exportBackup(now = new Date()): Promise<Backup> {
  const tx = (await db()).transaction(STORES);
  const [device, settings, attempts, lessonProgress, courseProgress] = await Promise.all([
    tx.objectStore("device").get("default"),
    tx.objectStore("settings").get("default"),
    tx.objectStore("attempts").getAll(),
    tx.objectStore("lessonProgress").getAll(),
    tx.objectStore("courseProgress").getAll(),
  ]);
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: now.toISOString(),
    device: device ?? null,
    settings: settings ?? null,
    attempts,
    lessonProgress,
    courseProgress,
  };
}

/** 読むだけで、まだ何も書き換えない。 */
export function parseBackup(text: string): Backup | BackupProblem {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return "notBackup";
  }
  const head = z.object({ format: z.literal(FORMAT), version: z.number() }).safeParse(data);
  if (!head.success) return "notBackup";
  if (head.data.version > VERSION) return "newer";
  // 版1には、レッスンとコースの記録がない
  const upgraded =
    head.data.version === 1
      ? { ...(data as object), version: VERSION, lessonProgress: [], courseProgress: [] }
      : data;
  const backup = backupSchema.safeParse(upgraded);
  return backup.success ? backup.data : "broken";
}

/** 今のデータをすべて置き換える。途中で失敗したら、元のまま残る。 */
export async function restoreBackup(backup: Backup): Promise<void> {
  const tx = (await db()).transaction(STORES, "readwrite");
  const { device, settings, attempts, lessonProgress, courseProgress } = backup;
  const work = [
    ...STORES.map((name) => tx.objectStore(name).clear()),
    ...(device ? [tx.objectStore("device").put(device)] : []),
    ...(settings ? [tx.objectStore("settings").put(settings)] : []),
    ...attempts.map((a) => tx.objectStore("attempts").put(a)),
    ...lessonProgress.map((p) => tx.objectStore("lessonProgress").put(p)),
    ...courseProgress.map((p) => tx.objectStore("courseProgress").put(p)),
  ];
  await Promise.all([...work, tx.done]);
}
