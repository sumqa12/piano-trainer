import { create } from "zustand";
import { createAudioEngine } from "../audio/audioEngine.ts";
import { MidiHub } from "../midi/hub.ts";
import { attachPcKeyboard } from "../midi/pcKeyboard.ts";
import { STANDARD_76 } from "../midi/range.ts";
import { MidiError, type MidiErrorCode, type MidiPort, type MidiState } from "../midi/types.ts";
import { VIRTUAL_PORT, VirtualInput } from "../midi/virtualInput.ts";
import { requestMidiAccess, WebMidiInput } from "../midi/webMidiInput.ts";
import {
  DEFAULT_SETTINGS,
  type DeviceProfile,
  loadProfile,
  loadSettings,
  type Settings,
  saveSettings,
  saveProfile as storeProfile,
} from "../storage/db.ts";
import { initProgress } from "./progress.ts";

/** 演奏の入力と音。Reactの外に置き、再描画の影響を受けない。 */
export const hub = new MidiHub();
export const virtualInput = new VirtualInput();
export const audio = createAudioEngine();

let access: MIDIAccess | null = null;
let detachPcKeyboard: (() => void) | null = null;

interface DeviceState {
  ready: boolean;
  profile: DeviceProfile | null;
  settings: Settings;
  connection: MidiState;
  /** 今の入力。null は未選択 */
  kind: "web" | "virtual" | null;
  error: MidiErrorCode | null;
  audioStatus: "idle" | "loading" | "ready" | "failed";
}

export const useDevice = create<DeviceState>(() => ({
  ready: false,
  profile: null,
  settings: DEFAULT_SETTINGS,
  connection: "disconnected",
  kind: null,
  error: null,
  audioStatus: "idle",
}));
const set = useDevice.setState;
const get = useDevice.getState;

hub.onState((connection) => set({ connection }));
// アプリが演奏音を鳴らすのは仮想鍵盤だけ。実機の音はJUNO-DS本体が鳴らす。
hub.onNote((e) => {
  if (hub.input !== virtualInput) return;
  if (e.type === "off") return audio.stop(e.midi);
  audio.resume().catch(() => {});
  audio.start(e.midi, e.velocity);
});

const errorCode = (error: unknown): MidiErrorCode => (error instanceof MidiError ? error.code : "busy");

/** 今の入力で弾ける範囲。画面の鍵盤は常に76鍵。 */
export const rangeOf = ({ kind, profile }: Pick<DeviceState, "kind" | "profile">) =>
  profile && kind !== "virtual" && profile.port.id !== VIRTUAL_PORT.id
    ? { lowest: profile.lowestMidi, highest: profile.highestMidi }
    : STANDARD_76;

export async function initDevice(): Promise<void> {
  const [profile, settings] = await Promise.all([loadProfile(), loadSettings(), initProgress()]);
  applyVolumes(settings);
  audio.setCalibration(profile?.audioCalibrationMs ?? 0);
  set({ profile, settings, ready: true });
  if (!profile) return;
  if (profile.port.id === VIRTUAL_PORT.id) return playOnScreen();
  // 開いただけで許可の確認が出ないよう、許可済みのときだけ自動でつなぐ
  const permission = await navigator.permissions?.query({ name: "midi" as PermissionName }).catch(() => null);
  if (permission?.state === "granted") await connectSaved();
}

export async function getAccess(): Promise<MIDIAccess> {
  access ??= await requestMidiAccess();
  return access;
}

/** セットアップで保存した機器につなぐ。 */
export async function connectSaved(): Promise<void> {
  const { profile } = get();
  if (profile) await connect(profile.port, profile.channel).catch(() => {});
}

export async function connect(port: MidiPort, channel: number): Promise<void> {
  leaveVirtual();
  try {
    const input = new WebMidiInput(await getAccess(), channel);
    await hub.use(input);
    set({ kind: "web", error: null });
    await input.openSaved(port);
  } catch (error) {
    set({ error: errorCode(error) });
    throw error;
  }
}

export async function playOnScreen(): Promise<void> {
  detachPcKeyboard ??= attachPcKeyboard(virtualInput);
  await hub.use(virtualInput);
  set({ kind: "virtual", error: null });
  await virtualInput.open();
  await loadPiano();
}

export async function disconnect(): Promise<void> {
  leaveVirtual();
  await hub.use(null);
  set({ kind: null, error: null });
}

function leaveVirtual() {
  detachPcKeyboard?.();
  detachPcKeyboard = null;
}

export async function loadPiano(): Promise<boolean> {
  if (get().audioStatus !== "ready") set({ audioStatus: "loading" });
  try {
    await audio.load();
    set({ audioStatus: "ready" });
    return true;
  } catch {
    set({ audioStatus: "failed" });
    return false;
  }
}

function applyVolumes({ volume, clickVolume }: Settings) {
  audio.setVolume(volume);
  audio.setClickVolume(clickVolume);
}

/** 練習を始める前に呼ぶ。音が出せなくても練習はできるので、成否だけを返す。 */
export async function prepareSound(piano: boolean): Promise<boolean> {
  try {
    await audio.resume();
  } catch {
    return false;
  }
  return piano ? loadPiano() : true;
}

export function updateSettings(change: Partial<Omit<Settings, "id">>): void {
  const settings = { ...get().settings, ...change };
  applyVolumes(settings);
  set({ settings });
  void saveSettings(settings);
}

export async function saveProfile(measured: {
  port: MidiPort;
  channel: number;
  lowestMidi: number;
  highestMidi: number;
}): Promise<void> {
  const profile: DeviceProfile = {
    id: "default",
    ...measured,
    // 測り直しても、前の校正値は残す
    audioCalibrationMs: get().profile?.audioCalibrationMs ?? 0,
    hasActiveSensing: hub.input instanceof WebMidiInput && hub.input.hasActiveSensing,
  };
  await storeProfile(profile);
  set({ profile });
}

export async function saveCalibration(audioCalibrationMs: number): Promise<void> {
  const { profile } = get();
  if (!profile) return;
  const next = { ...profile, audioCalibrationMs };
  await storeProfile(next);
  audio.setCalibration(audioCalibrationMs);
  set({ profile: next });
}
