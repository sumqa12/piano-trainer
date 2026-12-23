import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { detectPort } from "./detectPort.ts";
import { FakeAccess, FakePort } from "./fakeAccess.ts";
import { MidiHub } from "./hub.ts";
import { parseMidi } from "./parse.ts";
import { judgeRange } from "./range.ts";
import { ReplayInput } from "./replayInput.ts";
import type { MidiInput, NoteInput } from "./types.ts";
import { VirtualInput } from "./virtualInput.ts";
import { WebMidiInput } from "./webMidiInput.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const asAccess = (a: FakeAccess) => a as unknown as MIDIAccess;

function record(input: Pick<MidiInput, "onNote" | "onPedal" | "onState">) {
  const log: string[] = [];
  input.onNote((e) => log.push(`${e.type} ${e.midi}`));
  input.onPedal((e) => log.push(`pedal ${e.value}`));
  input.onState((s) => log.push(s));
  return log;
}

async function connected(channel: number | null = 1) {
  const port = new FakePort("a", "Rubix22");
  const access = new FakeAccess(port);
  const input = new WebMidiInput(asAccess(access), channel);
  await input.open("a");
  return { port, access, input, log: record(input) };
}

describe("メッセージの読み取り", () => {
  test.each([
    [[0x90, 60, 100], { type: "on", midi: 60, velocity: 100, channel: 1 }],
    [[0x91, 60, 0], { type: "off", midi: 60, channel: 2 }],
    [[0x80, 60, 64], { type: "off", midi: 60, channel: 1 }],
    [[0xb0, 64, 127], { type: "pedal", value: 127, channel: 1 }],
    [[0xb0, 0, 87], null],
    [[0xc9, 1], null],
    [[0xf8], null],
    [[0xfe], { type: "activeSensing" }],
    [[0xff], { type: "reset" }],
  ])("%j", (bytes, want) => expect(parseMidi(bytes)).toEqual(want));
});

describe("WebMidiInput", () => {
  test("切断で鍵とペダルを離し、再接続のあとも押しっぱなしが残らない", async () => {
    const { port, access, log } = await connected();
    port.send(0x90, 60, 80);
    port.send(0x90, 64, 80);
    port.send(0xb0, 64, 127);
    access.unplug(port);
    expect(log).toEqual(["on 60", "on 64", "pedal 127", "off 60", "off 64", "pedal 0", "disconnected"]);

    log.length = 0;
    access.plug(port);
    await vi.advanceTimersByTimeAsync(0);
    port.send(0x80, 60, 0); // 切断中に離した鍵の、遅れて届いた離鍵
    port.send(0x90, 60, 80);
    port.send(0x80, 60, 0);
    expect(log).toEqual(["connected", "on 60", "off 60"]);
  });

  test("IDが変わって戻ってきたポートを名前で見つける", async () => {
    const { port, access, input } = await connected();
    access.unplug(port);
    access.plug(new FakePort("b", "Rubix22"));
    await vi.advanceTimersByTimeAsync(0);
    expect(input.state).toBe("connected");
  });

  test("起動時にポートがなくても、つながれば開く", async () => {
    const access = new FakeAccess();
    const input = new WebMidiInput(asAccess(access), 1);
    await expect(input.openSaved({ id: "a", name: "Rubix22" })).rejects.toMatchObject({ code: "notFound" });
    access.plug(new FakePort("a", "Rubix22"));
    await vi.advanceTimersByTimeAsync(0);
    expect(input.state).toBe("connected");
  });

  test("関係のないポートを抜いても影響しない", async () => {
    const { access, input } = await connected();
    const other = new FakePort("z", "別の機器");
    access.plug(other);
    access.unplug(other);
    expect(input.state).toBe("connected");
  });

  test("使用中のポートは busy になる", async () => {
    const port = new FakePort("a", "Rubix22");
    port.busy = true;
    const input = new WebMidiInput(asAccess(new FakeAccess(port)), 1);
    await expect(input.open("a")).rejects.toMatchObject({ code: "busy" });
    expect(input.state).toBe("disconnected");
  });

  test("閉じたあとは受信も再接続もしない", async () => {
    const { port, access, input, log } = await connected();
    await input.close();
    port.send(0x90, 60, 80);
    access.unplug(port);
    access.plug(port);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["disconnected"]);
  });

  test("FE が1秒途絶えたら鍵を離して silent、次の受信で戻る", async () => {
    const { port, input, log } = await connected();
    for (let i = 0; i < 4; i++) {
      port.send(0xfe);
      await vi.advanceTimersByTimeAsync(256);
    }
    port.send(0x90, 60, 80);
    expect(input.hasActiveSensing).toBe(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(log).toEqual(["on 60", "off 60", "silent"]);
    port.send(0xff);
    expect(input.state).toBe("connected");
  });

  test("FE を送らない機器は silent にしない", async () => {
    const { port, input } = await connected();
    port.send(0x90, 60, 80);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(input.state).toBe("connected");
  });

  test("FF で押されている鍵を離す", async () => {
    const { port, log } = await connected();
    port.send(0x90, 60, 80);
    port.send(0xff);
    expect(log).toEqual(["on 60", "off 60"]);
  });

  test("別チャンネルと、打鍵のない離鍵を捨てる", async () => {
    const { port, log } = await connected();
    port.send(0x91, 60, 80);
    port.send(0x81, 60, 0);
    port.send(0x80, 60, 0);
    expect(log).toEqual([]);
  });
});

test("最初に弾いたポートとチャンネルを選ぶ。あとからつないだポートも待つ", async () => {
  const first = new FakePort("a", "Rubix22");
  const late = new FakePort("b", "あとから");
  first.busy = true;
  const access = new FakeAccess(first);
  const onKey = vi.fn();
  const onBusy = vi.fn();
  detectPort(asAccess(access), { onKey, onBusy });
  access.plug(late);
  await vi.advanceTimersByTimeAsync(0);
  late.send(0xfe);
  late.send(0x92, 60, 70);
  late.send(0x92, 62, 70);
  expect(onBusy).toHaveBeenCalledExactlyOnceWith("Rubix22");
  expect(onKey).toHaveBeenCalledExactlyOnceWith({ id: "b", name: "あとから" }, 3);
});

test("入力を切り替えると、押されていた鍵が離れる", async () => {
  const hub = new MidiHub();
  const log = record(hub);
  const virtual = new VirtualInput();
  await hub.use(virtual);
  await virtual.open();
  virtual.press(60, 80);
  await hub.use(null);
  virtual.press(62, 80);
  expect(log).toEqual(["disconnected", "connected", "on 60", "off 60", "disconnected", "disconnected"]);
});

test("ReplayInput は、タイマーが遅れても記録どおりの時刻を渡す", async () => {
  const input = new ReplayInput([
    { type: "off", midi: 60, atMs: 250 },
    { type: "on", midi: 60, velocity: 80, atMs: 100 },
    { type: "on", midi: 64, velocity: 80, atMs: 400 },
  ]);
  const got: NoteInput[] = [];
  input.onNote((e) => got.push(e));
  await input.open();
  const start = performance.now() - 300; // すでに300ms過ぎている
  input.play(start);
  await vi.advanceTimersByTimeAsync(500);
  expect(got.map((e) => [e.type, e.midi, Math.round(e.atMs - start)])).toEqual([
    ["on", 60, 100],
    ["off", 60, 250],
    ["on", 64, 400],
  ]);
});

test.each([
  [28, 103, { kind: "standard" }],
  [16, 91, { kind: "octaveShift", octaves: -1 }],
  [30, 105, { kind: "transpose", semitones: 2 }],
  [21, 108, { kind: "otherSize", keys: 88 }],
  [103, 28, { kind: "invalid" }],
])("範囲の判定 %i〜%i", (lo, hi, want) => expect(judgeRange(lo, hi)).toEqual(want));
