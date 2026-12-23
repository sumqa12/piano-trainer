import { expect, type Page, test } from "@playwright/test";
import type { Transport } from "../src/practice/transport.ts";
import type { BeatView } from "../src/practice/view.ts";
import type { LoadedScore } from "../src/score/readScore.ts";
import { openApp, plug, send, setUpDevice, unplug } from "./helpers.ts";

/** 開発サーバーのときだけ、練習画面が公開する */
declare const practice: { transport: Transport; score: LoadedScore; view: { current: BeatView | null } };

async function openPiece(page: Page, id = "test-features") {
  await page.goto(`/#/practice/${id}`);
  await expect(page.locator(".score svg, canvas").first()).toBeVisible();
}
/** 今の時刻と、そのときの拍 */
const position = (page: Page) =>
  page.evaluate(() => {
    const ms = performance.now();
    return {
      ms,
      beat: practice.transport.beatAt(ms),
      bpm: practice.transport.bpmAt(practice.transport.beatAt(ms)),
    };
  });
const state = (page: Page) => page.evaluate(() => practice.transport.state);
/** カウントインを待たずに再生中にする */
const playFrom = (page: Page, beat: number) =>
  page.evaluate((b) => {
    practice.transport.play();
    practice.transport.seek(b);
  }, beat);

test("再生中に表示を切り替えても、位置と速度が保たれる", async ({ page }) => {
  await openApp(page);
  await openPiece(page);
  await playFrom(page, 5);
  const before = await position(page);
  for (const mode of ["notes", "score", "notes"]) {
    await page.locator(".stage").press("Tab");
    await expect(page.getByTestId(mode)).toBeVisible();
  }
  const after = await position(page);
  expect(await state(page)).toBe("playing");
  expect(after.beat - before.beat).toBeCloseTo(((after.ms - before.ms) * before.bpm) / 60000, 6);
  expect(after.beat).toBeLessThan(17); // 途中でテンポや反復をまたいでいないこと
});

test("止めて速度と表示を変えても、同じ拍に留まる", async ({ page }) => {
  await openApp(page);
  await openPiece(page);
  await playFrom(page, 5);
  await page.locator(".stage").press("Space");
  expect(await state(page)).toBe("paused");
  const { beat } = await position(page);

  await page.locator(".stage").press("ArrowUp");
  await page.getByRole("button", { name: "遅くする" }).click();
  await page.getByRole("button", { name: "遅くする" }).click();
  await expect(page.getByTestId("speed")).toContainText("65%");
  await page.getByRole("button", { name: "ノーツ" }).click();
  expect((await position(page)).beat).toBe(beat);
  await expect(page.getByTestId("measure")).toHaveText("3");

  // 表示の選択は、開き直しても残る
  await page.reload();
  await expect(page.getByTestId("notes")).toBeVisible();
});

test("カウントインを数えてから、始まる", async ({ page }) => {
  await openApp(page);
  await openPiece(page);
  await page.getByRole("button", { name: "速くする" }).click({ clickCount: 16 });
  await page.getByRole("button", { name: "開始" }).click();
  await expect(page.locator(".count")).toHaveText("4");
  await expect(page.locator(".count")).toHaveText("1");
  await expect(page.locator(".count")).toHaveText("");
  expect(await state(page)).toBe("playing");
  await page.locator(".stage").press("Escape");
  expect((await position(page)).beat).toBe(0);
});

test("楽譜の線は、反復の2回目も含めて、その拍の音符の上に来る", async ({ page }) => {
  await openApp(page);
  await openPiece(page);
  const gaps = await page.evaluate(async () => {
    const frame = () => new Promise(requestAnimationFrame);
    const center = (el: Element | null | undefined) => {
      const r = el!.getBoundingClientRect();
      return r.left + r.width / 2;
    };
    const { transport, score } = practice;
    const firsts = new Map(score.timeline.notes.filter((n) => n.graded).map((n) => [n.onset, n] as const));
    const out: number[] = [];
    for (const [beat, note] of firsts) {
      transport.seek(beat);
      await frame();
      await frame();
      const head = document.getElementById(note.elementIds[0]!)?.querySelector("g.notehead");
      out.push(Math.abs(center(document.querySelector(".score-cursor")) - center(head)));
    }
    return out;
  });
  expect(gaps.length).toBeGreaterThan(40);
  expect(Math.max(...gaps)).toBeLessThan(2);
});

test("ノーツは、その拍ちょうどに鍵盤の上端へ着く", async ({ page }) => {
  await openApp(page);
  await openPiece(page);
  await page.getByRole("button", { name: "ノーツ" }).click();
  const canvas = page.getByTestId("notes");
  await expect(canvas).toBeVisible();
  // 5拍目の右手のド（C5）の鍵の中央、鍵盤のすぐ上の色を見る
  const colorAt = (beat: number) =>
    canvas.evaluate(async (el, b) => {
      practice.transport.seek(b);
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      const c = el as HTMLCanvasElement;
      const scale = c.width / c.clientWidth;
      const line = c.clientHeight - Math.min(170, c.clientHeight * 0.28);
      const whitesBelowC5 = 26;
      const x = ((whitesBelowC5 + 0.5) / 45) * c.clientWidth;
      return [
        ...c
          .getContext("2d")!
          .getImageData(x * scale, (line - 3) * scale, 1, 1)
          .data.slice(0, 3),
      ];
    }, beat);
  expect(await colorAt(4.9)).toEqual([20, 24, 31]);
  expect(await colorAt(5)).toEqual([90, 169, 255]);
});

test("MIDIが切れたら一時停止する", async ({ page }) => {
  await openApp(page);
  await setUpDevice(page);
  await openPiece(page);
  await playFrom(page, 5);
  await send(page, 0x90, 60, 80);
  expect(await state(page)).toBe("playing");
  await unplug(page);
  expect(await state(page)).toBe("paused");
  await plug(page);
});

test("2,000音の曲を、1フレームに収まる時間で描く", async ({ page }) => {
  await openApp(page);
  await openPiece(page, "test-dense");
  expect(await page.evaluate(() => practice.score.timeline.notes.length)).toBeGreaterThanOrEqual(2000);
  await playFrom(page, 100);
  for (const name of ["楽譜", "ノーツ"]) {
    await page.getByRole("button", { name }).click();
    const cost = await page.evaluate(async () => {
      const samples: number[] = [];
      while (samples.length < 100) {
        await new Promise(requestAnimationFrame);
        const from = performance.now();
        practice.view.current?.frame(practice.transport.beatAt(from));
        samples.push(performance.now() - from);
      }
      return samples.sort((a, b) => a - b)[95]!;
    });
    expect(cost, name).toBeLessThan(8);
  }
});
