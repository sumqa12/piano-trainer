import { z } from "zod";
import { type Attempt, type DeviceProfile, db, type Settings } from "./db.ts";

const FORMAT = "piano-trainer";
/** 書き出しの形を変えたら上げ、古い版の読み込みも残す */
const VERSION = 1;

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
const backupSchema = z.object({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  exportedAt: z.iso.datetime(),
  device: deviceSchema.nullable(),
  settings: settingsSchema.nullable(),
  attempts: z.array(attemptSchema),
});
export type Backup = z.infer<typeof backupSchema>;

/** notBackup: このアプリのファイルではない / newer: 新しい版で書き出された / broken: 中身が壊れている */
export type BackupProblem = "notBackup" | "newer" | "broken";

export async function exportBackup(now = new Date()): Promise<Backup> {
  const tx = (await db()).transaction(["device", "settings", "attempts"]);
  const [device, settings, attempts] = await Promise.all([
    tx.objectStore("device").get("default"),
    tx.objectStore("settings").get("default"),
    tx.objectStore("attempts").getAll(),
  ]);
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: now.toISOString(),
    device: device ?? null,
    settings: settings ?? null,
    attempts,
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
  const backup = backupSchema.safeParse(data);
  return backup.success ? backup.data : "broken";
}

/** 今のデータをすべて置き換える。途中で失敗したら、元のまま残る。 */
export async function restoreBackup({ device, settings, attempts }: Backup): Promise<void> {
  const tx = (await db()).transaction(["device", "settings", "attempts"], "readwrite");
  const work = [
    tx.objectStore("device").clear(),
    tx.objectStore("settings").clear(),
    tx.objectStore("attempts").clear(),
    ...(device ? [tx.objectStore("device").put(device)] : []),
    ...(settings ? [tx.objectStore("settings").put(settings)] : []),
    ...attempts.map((a) => tx.objectStore("attempts").put(a)),
  ];
  await Promise.all([...work, tx.done]);
}
