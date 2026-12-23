import { type DBSchema, type IDBPDatabase, openDB } from "idb";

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
}

export const DEFAULT_SETTINGS: Settings = { id: "default", volume: 80 };

interface Schema extends DBSchema {
  device: { key: string; value: DeviceProfile };
  settings: { key: string; value: Settings };
}

let opening: Promise<IDBPDatabase<Schema>> | null = null;

function db() {
  opening ??= openDB<Schema>("piano-trainer", 1, {
    upgrade(database) {
      database.createObjectStore("device", { keyPath: "id" });
      database.createObjectStore("settings", { keyPath: "id" });
    },
  });
  return opening;
}

export const loadProfile = async () => (await (await db()).get("device", "default")) ?? null;
export const saveProfile = async (profile: DeviceProfile) => void (await (await db()).put("device", profile));
export const loadSettings = async () => (await (await db()).get("settings", "default")) ?? DEFAULT_SETTINGS;
export const saveSettings = async (settings: Settings) => void (await (await db()).put("settings", settings));
