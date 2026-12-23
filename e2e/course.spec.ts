import { expect, type Page, test } from "@playwright/test";
import type { FakePort } from "../src/midi/fakeAccess.ts";
import type { Transport } from "../src/practice/transport.ts";
import type { LoadedScore } from "../src/score/readScore.ts";
import type { Question } from "../src/theory/questions.ts";
import { openApp, send, setUpDevice } from "./helpers.ts";

declare const practice: { transport: Transport; score: LoadedScore };

/** 「開始」を押し、最後まで楽譜どおりに弾く。hands の手だけを弾く。 */
async function perform(page: Page, hands = ["R", "L"]): Promise<void> {
  await expect(page.locator(".practice .score svg").first()).toBeVisible();
  await page
    .getByRole("button", { name: /^(開始|もう一度)$/ })
    .first()
    .click();
  await expect.poll(() => page.evaluate(() => practice.transport.state)).toBe("countIn");
  await page.evaluate((mine) => {
    const { transport, score } = practice;
    const port = (window as unknown as { fakePort: FakePort }).fakePort;
    for (const n of score.timeline.notes.filter((n) => n.graded && mine.includes(n.hand))) {
      const on = transport.perfAt(n.onset);
      const off = Math.max(transport.perfAt(n.onset + n.duration) - 30, on + 20);
      setTimeout(() => port.sendAt(on, 0x90, n.midi, 80), on - performance.now());
      setTimeout(() => port.sendAt(off, 0x80, n.midi, 0), off - performance.now());
    }
  }, hands);
}

const current = (page: Page) =>
  page.evaluate(() => {
    const { key, answer } = (window as unknown as { question: Question }).question;
    return { key, answer };
  });
/** 出ている問題に答える。 */
async function answer(page: Page, correct: boolean): Promise<void> {
  const { answer } = await current(page);
  if (answer.type === "choice") {
    const index = correct ? answer.correct : (answer.correct + 1) % answer.options.length;
    return page.locator(".option").nth(index).click();
  }
  for (const midi of answer.midis) {
    await send(page, 0x90, midi + (correct ? 0 : 1), 80);
    await send(page, 0x80, midi + (correct ? 0 : 1), 0);
  }
  await expect(page.locator(".feedback p").first()).toBeVisible();
}

/** 理論の最終課題を受け、right 問だけ正解する。 */
async function takeTheory(page: Page, right: number): Promise<void> {
  await page.goto("/#/final/c1/theory");
  for (let i = 0; i < 10; i++) {
    await expect(page.locator(".counter")).toContainText(`${i + 1} / 10問目`);
    await answer(page, i < right);
    await page.getByRole("button", { name: i < 9 ? "次の問題" : "答え合わせをする" }).click();
  }
  await expect(page.locator(".big")).toContainText(`10問中${right}問正解`);
}
async function passPerformance(page: Page): Promise<void> {
  await page.goto("/#/final/c1/play");
  await perform(page);
  await expect(page.getByTestId("verdict")).toContainText("○ 合格", { timeout: 60_000 });
}

/** コース2が開いているか。ホームと、URLを直に開いたときの両方で見る。 */
async function expectSecondCourse(page: Page, open: boolean): Promise<void> {
  await page.goto("/#/");
  // 保存したものから読み直しても同じ
  await page.reload();
  const row = page.locator(".courses li").nth(1);
  await expect(row).toContainText("長調と調号");
  await expect(row.getByRole("link")).toHaveCount(open ? 1 : 0);
  await expect(row).toContainText(open ? "準備中" : "コース1を修了すると開きます");
  await page.goto("/#/course/c2");
  await expect(page.getByText(open ? "教材は、準備しています" : "まだ開いていません")).toBeVisible();
}

test("理論だけの合格では次のコースが開かず、演奏にも合格すると開く", async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page);
  await setUpDevice(page);
  await expectSecondCourse(page, false);
  await takeTheory(page, 7);
  await expect(page.locator(".big")).toContainText("8問の正解が必要");
  await expectSecondCourse(page, false);
  await takeTheory(page, 8);
  await expectSecondCourse(page, false);
  await page.goto("/#/course/c1");
  await expect(page.getByTestId("theory")).toHaveText("✓ 合格（最高8問正解）");
  await expect(page.getByTestId("performance")).toHaveText("まだ合格していません");
  await passPerformance(page);
  await expectSecondCourse(page, true);
});

test("演奏だけの合格では次のコースが開かず、理論にも合格すると開く", async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page);
  await setUpDevice(page);
  await passPerformance(page);
  await expectSecondCourse(page, false);
  await page.goto("/#/course/c1");
  await expect(page.getByTestId("performance")).toHaveText("✓ 合格（最高100点）");
  await expect(page.getByTestId("theory")).toHaveText("まだ合格していません");
  await takeTheory(page, 10);
  await expect(page.getByText("コース1を修了しました")).toBeVisible();
  await expectSecondCourse(page, true);
});

test("最終課題の演奏は、条件を変えられず、止めると無効になり、片手では合格しない", async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page);
  await setUpDevice(page);
  await page.goto("/#/final/c1/play");
  await expect(page.locator(".practice .score svg").first()).toBeVisible();
  for (const name of ["お手本", "停止"]) await expect(page.getByRole("button", { name })).toHaveCount(0);
  await expect(page.locator(".measure-bar")).toHaveCount(0);
  for (const key of ["ArrowUp", "ArrowRight", "l", "Tab"]) await page.keyboard.press(key);
  expect(await page.evaluate(() => [practice.transport.speed, practice.transport.loop])).toEqual([1, null]);
  await expect(page.locator(".practice .score svg").first()).toBeVisible();

  await page.getByRole("button", { name: "開始" }).click();
  await expect.poll(() => page.evaluate(() => practice.transport.state)).toBe("playing");
  await page.getByRole("button", { name: "やめる" }).click();
  await expect(page.getByText("この回は無効です")).toBeVisible();
  expect(await page.evaluate(() => practice.transport.state)).toBe("stopped");

  await perform(page, ["R"]);
  await expect(page.getByTestId("verdict")).toContainText("まだ合格ではありません", { timeout: 60_000 });
  await expect(page.getByText("左手の正解率を75%以上にする（今回は0%）")).toBeVisible();
});

test("レッスンを順に進めて修了すると、次のレッスンが続きになる", async ({ page }, info) => {
  test.setTimeout(120_000);
  await openApp(page);
  await setUpDevice(page);
  await page.getByRole("link", { name: "「大譜表の確認」を始める" }).click();
  const next = page.locator(".lesson-bar .main");
  const step = page.getByTestId("step");
  await expect(page.getByTestId("figure").locator("svg").first()).toBeVisible();
  // 譜例の音の鍵に、名前が付いている
  await expect(page.locator(".key[data-mark]")).toHaveAttribute("data-mark", "ド");
  await page.screenshot({ path: info.outputPath("explain.png"), fullPage: true });
  await page.getByRole("button", { name: "譜例を聴く" }).click();
  await expect(page.locator(".key.sound")).toHaveCount(1);
  await next.click();
  await expect(page.locator(".key[data-mark]")).toHaveCount(4);
  await next.click();

  // 鍵盤で確かめる。合うまで進めない
  for (const n of [3, 4, 5]) {
    await expect(step).toHaveText(String(n));
    await expect(page.getByTestId("figure").locator("svg").first()).toBeVisible();
    await expect(next).toBeDisabled();
    await answer(page, false);
    await expect(page.getByText("✕ 違います。")).toBeVisible();
    await expect(next).toBeDisabled();
    await answer(page, true);
    await expect(page.getByText("○ 正解です。")).toBeVisible();
    await next.click();
  }
  await page.screenshot({ path: info.outputPath("time.png"), fullPage: true });
  await next.click();

  // 開き直しても、続きから始まる
  await page.reload();
  await expect(step).toHaveText("7");
  await expect(next).toBeDisabled();
  await perform(page);
  await expect(page.getByTestId("verdict")).toContainText("○ 合格", { timeout: 60_000 });
  await page.screenshot({ path: info.outputPath("exercise.png") });
  await page.getByRole("button", { name: "次へ進む" }).click();

  // 小テストは、足りなければ別の問題で受け直す
  for (const right of [1, 2]) {
    for (let i = 0; i < 3; i++) {
      await expect(page.locator(".counter")).toContainText(`${i + 1} / 3問目`);
      await answer(page, i < right);
      await page.getByRole("button", { name: i < 2 ? "次の問題" : "結果を見る" }).click();
    }
    await expect(page.locator(".big")).toContainText(`3問中${right}問正解`);
    if (right < 2) {
      await expect(next).toBeDisabled();
      await page.getByRole("button", { name: "別の問題でもう一度" }).click();
    }
  }
  await next.click();
  await expect(page.getByText("「大譜表の確認」を修了しました")).toBeVisible();
  await page.goto("/#/");
  await page.reload();
  await expect(page.getByRole("link", { name: "「加線と音域」を始める" })).toBeVisible();
  await expect(page.locator(".courses li").first()).toContainText("レッスン 1/5");
  await page.screenshot({ path: info.outputPath("home.png"), fullPage: true });
});

test("キーボードがなくても、画面の鍵盤で答えられる", async ({ page }) => {
  await openApp(page);
  await page.goto("/#/final/c1/theory");
  await expect(page.getByTestId("question")).toBeVisible();
  // 鍵盤で答える問題が出るまで進める
  while ((await current(page)).answer.type !== "keys") {
    await page.locator(".option").first().click();
    await page.getByRole("button", { name: "次の問題" }).click();
  }
  await page.getByRole("button", { name: "画面の鍵盤で弾く" }).click();
  const { answer } = await current(page);
  const midi = answer.type === "keys" ? answer.midis[0]! : 0;
  // 白鍵の下の端なら、黒鍵に重ならない
  const key = page.locator(`.key[data-midi="${midi}"]`);
  const { width, height } = (await key.boundingBox())!;
  await key.click({ position: { x: width / 2, y: height - 6 } });
  await expect(page.getByText("弾いた音:")).toBeVisible();
});
