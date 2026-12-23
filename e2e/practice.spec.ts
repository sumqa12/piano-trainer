import { expect, type Page, test } from "@playwright/test";
import type { PracticeSession } from "../src/practice/session.ts";
import type { Transport } from "../src/practice/transport.ts";
import type { BeatView } from "../src/practice/view.ts";
import type { LoadedScore } from "../src/score/readScore.ts";
import { openApp, plug, send, setUpDevice, soundsStarted, tapWithClicks, unplug } from "./helpers.ts";

/** 開発サーバーのときだけ、練習画面が公開する */
declare const practice: {
  session: PracticeSession;
  transport: Transport;
  score: LoadedScore;
  view: { current: BeatView | null };
};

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
    practice.transport.play({ countIn: 4 });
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
  // すぐに変わる数字なので、のぞきに行かず、変化をすべて記録する
  await page.locator(".count").evaluate((el) => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => {
      if (el.textContent !== seen.at(-1)) seen.push(el.textContent ?? "");
    }).observe(el, { childList: true });
  });
  await page.getByRole("button", { name: "開始" }).click();
  await expect.poll(() => state(page)).toBe("playing");
  // 1拍の弱起なので、その前の3拍を数える
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { seen: string[] }).seen))
    .toEqual(["3", "2", "1", ""]);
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
        practice.view.current?.frame(practice.transport.beatAt(from), practice.session.takeAt(from));
        samples.push(performance.now() - from);
      }
      return samples.sort((a, b) => a - b)[95]!;
    });
    expect(cost, name).toBeLessThan(8);
  }
});

test("待つモード: 正しい音を弾くまで止まり、間違えた音を示す", async ({ page }) => {
  await openApp(page);
  await setUpDevice(page);
  await openPiece(page);
  await page.getByRole("button", { name: "待つ" }).click();
  await page.getByRole("button", { name: "右手" }).click();
  await page.getByRole("checkbox", { name: "もう片方を鳴らす" }).uncheck();
  await page.getByRole("button", { name: "開始" }).click();
  await expect(page.getByText("弾くのを待っています")).toBeVisible();
  expect((await position(page)).beat).toBe(0);

  await send(page, 0x90, 61, 80);
  await expect(page.getByTestId("wrong")).toHaveText("✕ C♯4");
  expect(await state(page)).toBe("waiting");
  await send(page, 0x90, 62, 80); // 弱起の最初の音 D4
  expect(await state(page)).toBe("playing");
  await expect.poll(() => state(page)).toBe("waiting");
  expect((await position(page)).beat).toBeCloseTo(0.5, 6);
  expect(await soundsStarted(page)).toBe(0);
});

test("お手本はアプリが弾き、自分の練習では弾いた音を鳴らさない", async ({ page }) => {
  await openApp(page);
  await setUpDevice(page);
  await openPiece(page);
  await page.getByRole("button", { name: "開始" }).click();
  await expect.poll(() => state(page)).toBe("playing");
  await send(page, 0x90, 62, 80);
  await page.locator(".stage").press("Escape");
  expect(await soundsStarted(page)).toBe(0);

  await page.getByRole("button", { name: "お手本" }).click();
  await expect.poll(() => soundsStarted(page)).toBeGreaterThan(3);
  await page.getByRole("button", { name: "一時停止" }).click();
  expect(await state(page)).toBe("paused");
});

test("小節バーの下をなぞるとループになり、Lキーで切り替わる", async ({ page }) => {
  await openApp(page);
  await openPiece(page);
  const bar = (await page.getByTestId("loop-bar").boundingBox())!;
  const at = (measure: number) => bar.x + ((measure - 0.5) / 13) * bar.width;
  await page.mouse.move(at(3), bar.y + 5);
  await page.mouse.down();
  await page.mouse.move(at(4), bar.y + 5, { steps: 4 });
  await page.mouse.up();
  const loop = () => page.evaluate(() => practice.session.loop);
  expect(await loop()).toEqual({ from: 2, to: 3 });
  await expect(page.getByTestId("measure")).toHaveText("3");

  await page.locator(".stage").press("l");
  expect(await loop()).toBeNull();
  await page.locator(".stage").press("l");
  expect(await loop()).toEqual({ from: 2, to: 3 });
  await page.getByLabel("ループの最後の小節").fill("5");
  expect(await loop()).toEqual({ from: 2, to: 4 });
});

test("校正: クリックより40ms遅れて叩くと、その分だけ音を早める値が保存される", async ({ page }) => {
  await openApp(page);
  await setUpDevice(page);
  await page.getByRole("link", { name: "タイミングを合わせる" }).click();
  await tapWithClicks(page, 40);
  await page.getByRole("button", { name: "始める" }).click();
  const result = page.getByText(/音を\d+ミリ秒早く出します/);
  await expect(result).toBeVisible({ timeout: 20_000 });
  const ms = Number(/\d+/.exec((await result.textContent())!)![0]);
  expect(Math.abs(ms - 40)).toBeLessThanOrEqual(5);
  await page.getByRole("button", { name: "保存して終える" }).click();
  const link = page.getByRole("link", { name: "タイミングを合わせる" });
  await expect(link).toBeVisible(); // ホームに戻るのは、保存が終わってから
  await page.reload();
  await link.click();
  await expect(page.getByText(`今の値は${ms}ミリ秒です`)).toBeVisible();
});

test("再生中に片手へ切り替えても、もう片方の手をアプリが弾く", async ({ page }) => {
  await openApp(page);
  await openPiece(page);
  await page.getByRole("button", { name: "開始" }).click();
  await expect.poll(() => state(page)).toBe("playing");
  expect(await soundsStarted(page)).toBe(0);
  await page.getByRole("button", { name: "右手" }).click();
  await expect.poll(() => soundsStarted(page)).toBeGreaterThan(0);
});
