import { type DBSchema, type IDBPDatabase, openDB } from "idb";
import type { Hand, PlayedNote } from "../core/types.ts";
import type { CourseProgress, LessonProgress } from "../course/progress.ts";

export interface DeviceProfile {
  id: "default";
  port: { id: string; name: string };
  channel: number;
  lowestMidi: number;
  highestMidi: number;
  audioCalibrationMs: number;
  hasActiveSensing: boolean;
}

export interface Settings {
  id: "default";
  /** アプリの音量。0〜100 */
  volume: number;
  /** メトロノームの音量。0〜100 */
  clickVolume: number;
  /** 練習画面の表示 */
  view: "score" | "notes";
  noteNames: "none" | "solfege" | "letters";
}

export const DEFAULT_SETTINGS: Settings = {
  id: "default",
  volume: 80,
  clickVolume: 60,
  view: "score",
  noteNames: "none",
};

/** 1回の演奏の記録。ループでは1周ごと */
export interface Attempt {
  id: string;
  pieceId: string;
  startedAt: string;
  context: "practice" | "exercise" | "final";
  view: "score" | "notes";
  speed: number;
  hands: Hand[];
  /** 演奏順の小節番号（0始まり、両端を含む）。曲全体なら null */
  range: { fromMeasure: number; toMeasure: number } | null;
  total: number;
  noteScore: number;
  timingScore: number;
  hitRate: { R: number | null; L: number | null };
  medianErrorMs: number;
  measureMisses: Record<number, number>;
  /** 最終課題と自己最高のときだけ残す */
  played: PlayedNote[] | null;
  /** 採点基準の版 */
  rulesVersion: number;
}

export interface Schema extends DBSchema {
  device: { key: string; value: DeviceProfile };
  settings: { key: string; value: Settings };
  attempts: { key: string; value: Attempt; indexes: { pieceId: string; startedAt: string } };
  lessonProgress: { key: string; value: LessonProgress };
  courseProgress: { key: string; value: CourseProgress };
}
export type Database = IDBPDatabase<Schema>;

let opening: Promise<Database> | null = null;

export function db(): Promise<Database> {
  opening ??= openDB<Schema>("piano-trainer", 3, {
    upgrade(database, from) {
      if (from < 1) {
        database.createObjectStore("device", { keyPath: "id" });
        database.createObjectStore("settings", { keyPath: "id" });
      }
      if (from < 2) {
        const attempts = database.createObjectStore("attempts", { keyPath: "id" });
        attempts.createIndex("pieceId", "pieceId");
        attempts.createIndex("startedAt", "startedAt");
      }
      if (from < 3) {
        database.createObjectStore("lessonProgress", { keyPath: "lessonId" });
        database.createObjectStore("courseProgress", { keyPath: "courseId" });
      }
    },
    // 新しい版を開いた別のタブを待たせない
    blocking(_current, _blocked, event) {
      (event.target as IDBDatabase).close();
      opening = null;
    },
    terminated() {
      opening = null;
    },
  }).catch((error) => {
    opening = null;
    throw error;
  });
  return opening;
}

export const loadProfile = async () => (await (await db()).get("device", "default")) ?? null;
export const saveProfile = async (profile: DeviceProfile) => void (await (await db()).put("device", profile));
export const loadSettings = async (): Promise<Settings> => ({
  ...DEFAULT_SETTINGS,
  ...(await (await db()).get("settings", "default")),
});
export const saveSettings = async (settings: Settings) => void (await (await db()).put("settings", settings));
