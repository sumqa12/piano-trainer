import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { expect, type Page } from "@playwright/test";
import type { FakeAccess, FakePort } from "../src/midi/fakeAccess.ts";

interface TestWindow extends Window {
  fakePort: FakePort;
  fakeAccess: FakeAccess;
  soundsStarted: number;
  /** メトロノームを鳴らした、音声時計の時刻 */
  clicks: { context: AudioContext; when: number }[];
}

const fakeSource = stripTypeScriptTypes(
  readFileSync(new URL("../src/midi/fakeAccess.ts", import.meta.url), "utf8"),
).replaceAll("export class", "class");

/** 無音のWAV。音源の取得先につながらなくても試験できるようにする。 */
function silentWav(): Buffer {
  const samples = 800;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  return wav;
}

/** 模擬のRubix22を1台つなぎ、鳴らした音の数を数えられるようにして開く。 */
export async function openApp(page: Page): Promise<void> {
  await page.route("https://smpldsnds.github.io/**", (route) =>
    route.fulfill({ body: silentWav(), headers: { "access-control-allow-origin": "*" } }),
  );
  await page.context().grantPermissions(["midi", "midi-sysex"]);
  await page.addInitScript(`{
    ${fakeSource}
    window.fakePort = new FakePort("in-1", "Rubix22");
    window.fakeAccess = new FakeAccess(window.fakePort);
    navigator.requestMIDIAccess = async () => window.fakeAccess;
    window.soundsStarted = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.soundsStarted++;
      return start.apply(this, args);
    };
    window.clicks = [];
    const click = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when) {
      window.clicks.push({ context: this.context, when });
      return click.call(this, when);
    };
  }`);
  await page.goto("/");
}

export const send = (page: Page, ...bytes: number[]) =>
  page.evaluate((b) => (window as unknown as TestWindow).fakePort.send(...b), bytes);
export const unplug = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as TestWindow;
    w.fakeAccess.unplug(w.fakePort);
  });
export const plug = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as TestWindow;
    w.fakeAccess.plug(w.fakePort);
  });
export const soundsStarted = (page: Page) =>
  page.evaluate(() => (window as unknown as TestWindow).soundsStarted);

/** メトロノームが聞こえる時刻から lateMs 遅れて、鍵を叩き続ける。 */
export const tapWithClicks = (page: Page, lateMs: number) =>
  page.evaluate((late) => {
    const w = window as unknown as TestWindow;
    let done = w.clicks.length;
    setInterval(() => {
      for (; done < w.clicks.length; done++) {
        const { context, when } = w.clicks[done]!;
        const { contextTime, performanceTime } = context.getOutputTimestamp();
        const tapAt = performanceTime! + (when - contextTime!) * 1000 + late;
        setTimeout(() => w.fakePort.sendAt(tapAt, 0x90, 60, 64), tapAt - performance.now());
      }
    }, 10);
  }, lateMs);

export const pressedKeys = (page: Page) => page.locator(".key.on");

async function tap(page: Page, midi: number, velocity: number) {
  await send(page, 0x90, midi, velocity);
  await send(page, 0x80, midi, 0);
}

/** 模擬のRubix22でセットアップを最後まで進める。 */
export async function setUpDevice(page: Page): Promise<void> {
  await page.getByRole("link", { name: "キーボードを設定する" }).click();
  await page.getByRole("button", { name: "つなぐ" }).click();
  await expect(page.getByText("どれかの鍵を弾いてください")).toBeVisible();
  await tap(page, 60, 64);
  await expect(page.getByText("一番左の鍵を弾いてください")).toBeVisible();
  await tap(page, 28, 64);
  await expect(page.getByText("一番右の鍵を弾いてください")).toBeVisible();
  await tap(page, 103, 64);
  await expect(page.getByText("76鍵の標準的な範囲です。")).toBeVisible();
  await page.getByRole("button", { name: "この範囲で進む" }).click();
  await tap(page, 60, 26);
  await expect(page.getByText("同じ鍵を、強く弾いてください")).toBeVisible();
  await tap(page, 60, 70);
  await send(page, 0xb0, 64, 127);
  await expect(page.getByText("届いた", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByRole("button", { name: "保存して次へ" }).click();
  await page.getByRole("button", { name: "あとで" }).click();
  await expect(page.getByText("Rubix22（76鍵）")).toBeVisible();
}
