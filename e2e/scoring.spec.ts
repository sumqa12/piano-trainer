import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import type { FakePort } from "../src/midi/fakeAccess.ts";
import type { PracticeSession } from "../src/practice/session.ts";
import type { Transport } from "../src/practice/transport.ts";
import type { LoadedScore } from "../src/score/readScore.ts";
import { openApp, send, setUpDevice } from "./helpers.ts";

declare const practice: { session: PracticeSession; transport: Transport; score: LoadedScore };

async function openPiece(page: Page) {
  await page.goto("/#/practice/test-features");
  await expect(page.locator(".score svg").first()).toBeVisible();
  await page.evaluate(() => practice.transport.setSpeed(1.5));
}

interface Mistakes {
  /** この番目の音を弾かない */
  skip?: number[];
  /** この番目の音を半音上で弾く */
  wrong?: number[];
  /** 音ごとのずれ。順に繰り返す */
  offsets?: number[];
}
/** 「開始」を押し、楽譜どおり（または決めた間違いを入れて）模擬のキーボードで弾く。 */
async function perform(page: Page, from: number, mistakes: Mistakes = {}): Promise<void> {
  await page.evaluate((b) => practice.transport.seek(b), from);
  await page
    .getByRole("button", { name: /^(開始|もう一度)$/ })
    .first()
    .click();
  await expect.poll(() => page.evaluate(() => practice.transport.state)).toBe("countIn");
  await page.evaluate(
    ([start, { skip = [], wrong = [], offsets = [0] }]) => {
      const { transport, score } = practice;
      const port = (window as unknown as { fakePort: FakePort }).fakePort;
      const notes = new Map(
        score.timeline.notes
          .filter((n) => n.graded && n.onset >= start)
          .map((n) => [`${n.midi}@${n.onset.toFixed(4)}`, n] as const),
      );
      [...notes.values()].forEach((n, i) => {
        if (skip.includes(i)) return;
        const at = transport.perfAt(n.onset) + offsets[i % offsets.length]!;
        const midi = n.midi + (wrong.includes(i) ? 1 : 0);
        setTimeout(() => port.sendAt(at, 0x90, midi, 80), at - performance.now());
        setTimeout(() => port.sendAt(at + 60, 0x80, midi, 0), at + 60 - performance.now());
      });
    },
    [from, mistakes] as const,
  );
}
/** 後ろから数えた小節の頭 */
const measureFromEnd = (page: Page, n: number) =>
  page.evaluate((k) => practice.score.timeline.measures.at(-k)!.beat, n);
const total = (page: Page) => page.getByTestId("total");
const value = (page: Page, name: string) =>
  page.locator(".values div", { has: page.getByText(name, { exact: true }) }).locator("dd");

test("同じ間違え方の演奏は、何度弾いても同じ点になる", async ({ page }) => {
  await openApp(page);
  await setUpDevice(page);
  await openPiece(page);
  const from = await measureFromEnd(page, 3);
  const seen: string[][] = [];
  for (let i = 0; i < 3; i++) {
    await perform(page, from, { skip: [2], wrong: [4], offsets: [5, 60, -70, 120, 0] });
    await expect(total(page)).toBeVisible({ timeout: 15_000 });
    seen.push(await page.locator(".values dd").allTextContents());
    seen.at(-1)!.push(await total(page).innerText());
    // 抜けと弾き間違いは、楽譜にも残っている
    expect(await page.locator(".score-mark.miss").count()).toBe(2);
    expect(await page.locator(".score-mark.extra").count()).toBe(1);
    expect(await page.locator(".score-mark.off").count()).toBeGreaterThan(0);
  }
  expect(seen[1]).toEqual(seen[0]);
  expect(seen[2]).toEqual(seen[0]);
  await expect(value(page, "抜け / 余分")).toHaveText("2 / 1");
  await expect(page.getByText(/^これまでの最高は\d+点です。$/)).toBeVisible();
  // 演奏の中身は、自己最高の1件にだけ残す
  const kept = await page.evaluate(async () => {
    const open = indexedDB.open("piano-trainer");
    await new Promise((done) => {
      open.onsuccess = done;
    });
    const all = open.result.transaction("attempts").objectStore("attempts").getAll();
    await new Promise((done) => {
      all.onsuccess = done;
    });
    open.result.close();
    return all.result.map((a) => a.played !== null);
  });
  expect(kept.sort()).toEqual([false, false, true]);
});

test("最後まで弾くと100点になり、記録が残り、書き出して読み込める", async ({ page }, info) => {
  test.setTimeout(90_000);
  await openApp(page);
  await setUpDevice(page);
  await openPiece(page);
  await perform(page, 0);
  await expect(total(page)).toHaveText("100", { timeout: 60_000 });
  await expect(value(page, "右手")).toHaveText("100%");
  await expect(value(page, "左手")).toHaveText("100%");
  await expect(page.getByText("この条件での最初の記録です。")).toBeVisible();
  await page.screenshot({ path: info.outputPath("result.png") });

  await page.goto("/#/");
  await page.reload();
  await expect(page.getByText("最高100点（速度150%）")).toBeVisible();

  await page.getByRole("link", { name: "設定", exact: true }).click();
  await expect(page.getByText("演奏の記録は1件です。")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "ファイルに書き出す" }).click();
  const file = info.outputPath("backup.json");
  await (await download).saveAs(file);
  const backup = JSON.parse(readFileSync(file, "utf8"));
  expect(backup.attempts[0].played.length).toBeGreaterThan(40);
  expect(backup.attempts[0].played.every((p: { offMs?: number }) => p.offMs !== undefined)).toBe(true);

  // 記録を消したブラウザに戻す
  await page.evaluate(async () => {
    const open = indexedDB.open("piano-trainer");
    await new Promise((done) => {
      open.onsuccess = done;
    });
    const tx = open.result.transaction(["attempts", "device", "settings"], "readwrite");
    for (const name of ["attempts", "device", "settings"]) tx.objectStore(name).clear();
    await new Promise((done) => {
      tx.oncomplete = done;
    });
    open.result.close();
  });
  await page.reload();
  await expect(page.getByText("演奏の記録は0件です。")).toBeVisible();
  const input = page.locator("input[type=file]");
  await input.setInputFiles({
    name: "x.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...backup, attempts: [{ ...backup.attempts[0], total: "100" }] })),
  });
  await expect(page.getByText("ファイルの中身が壊れているため")).toBeVisible();
  // 前の版の、レッスンの記録がないファイルも読める
  const { lessonProgress, courseProgress, ...old } = backup;
  expect([lessonProgress, courseProgress]).toEqual([[], []]);
  await input.setInputFiles({
    name: "old.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...old, version: 1 })),
  });
  await expect(page.getByText("ファイルの記録1件")).toBeVisible();
  await page.getByRole("button", { name: "やめる" }).click();
  await input.setInputFiles(file);
  // 確かめるまでは書き換えない
  await expect(page.getByText("ファイルの記録1件")).toBeVisible();
  await page.getByRole("button", { name: "やめる" }).click();
  await expect(page.getByText("演奏の記録は0件です。")).toBeVisible();
  await input.setInputFiles(file);
  await page.getByRole("button", { name: "置き換える" }).click();
  await expect(page.getByText("演奏の記録は1件です。")).toBeVisible();
  await page.getByRole("link", { name: "ホーム" }).click();
  await expect(page.getByText("最高100点（速度150%）")).toBeVisible();
  await expect(page.getByText("Rubix22（76鍵）")).toBeVisible();
});

test("苦手な小節を押すと、そこを繰り返し、周ごとの点と自動加速が働く", async ({ page }) => {
  await openApp(page);
  await setUpDevice(page);
  await openPiece(page);
  const last = await page.evaluate(() => practice.score.timeline.measures.length - 1);
  // 最後の小節は、両手で同じ1音だけ
  const from = await measureFromEnd(page, 2);
  const count = await page.evaluate(
    (b) =>
      new Set(
        practice.score.timeline.notes
          .filter((n) => n.graded && n.onset >= b)
          .map((n) => `${n.midi}@${n.onset}`),
      ).size,
    from,
  );
  await perform(page, from, { skip: [count - 1] });
  await expect(total(page)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: new RegExp(`^${last + 1}小節`) }).click();
  await expect(total(page)).toBeHidden();
  expect(await page.evaluate(() => practice.session.loop)).toEqual({ from: last, to: last });

  await page.evaluate(() => practice.transport.setSpeed(1.2));
  await page.getByLabel("自動加速").check();
  await page.getByLabel("上限").selectOption("1.3");
  // 周が変わるたびに、次の周を楽譜どおりに弾き続ける
  await page.evaluate(() => {
    const { transport, score } = practice;
    const port = (window as unknown as { fakePort: FakePort }).fakePort;
    const { beat: from } = score.timeline.measures.at(-1)!;
    const notes = score.timeline.notes.filter((n) => n.graded && n.onset >= from);
    let before = -1;
    let played = new Set<string>();
    setInterval(() => {
      if (transport.state !== "playing") return;
      const now = performance.now();
      const beat = transport.beatAt(now);
      if (beat < before) played = new Set();
      before = beat;
      for (const n of notes) {
        const key = `${n.midi}@${n.onset}`;
        if (n.onset > beat || played.has(key)) continue;
        played.add(key);
        port.sendAt(now, 0x90, n.midi, 80);
      }
    }, 5);
  });
  await expect(page.getByTestId("lap")).toHaveText(/^(8[5-9]|9\d|100)点$/, { timeout: 15_000 });
  await expect(page.getByTestId("speed")).toContainText("130%", { timeout: 20_000 });
  await expect(total(page)).toBeHidden();
});

test("何も弾かなければ0点で、記録に残さない。お手本は採点しない", async ({ page }) => {
  await openApp(page);
  await setUpDevice(page);
  await openPiece(page);
  const from = await measureFromEnd(page, 1);
  await page.evaluate((b) => practice.transport.seek(b), from);
  await page.getByRole("button", { name: "開始" }).click();
  await expect(total(page)).toHaveText("0", { timeout: 15_000 });
  await expect(page.getByText("弾いた音が届いていません")).toBeVisible();
  await page.getByRole("button", { name: "閉じる" }).click();
  await expect(total(page)).toBeHidden();

  await page.evaluate((b) => practice.transport.seek(b), from);
  await page.getByRole("button", { name: "お手本" }).click();
  await expect.poll(() => page.evaluate(() => practice.transport.state)).toBe("playing");
  await send(page, 0x90, 61, 80);
  await expect.poll(() => page.evaluate(() => practice.transport.state), { timeout: 15_000 }).toBe("stopped");
  await page.waitForTimeout(400);
  await expect(total(page)).toBeHidden();
  expect(await page.locator(".score-mark").count()).toBe(0);
  await page.goto("/#/settings");
  await expect(page.getByText("演奏の記録は0件です。")).toBeVisible();
});

test("前の版で保存した設定は、記録の置き場を足しても残る", async ({ page }) => {
  await openApp(page);
  // アプリがデータベースを開いていないページで作る
  await page.route("**/blank", (route) => route.fulfill({ contentType: "text/html", body: "" }));
  await page.goto("/blank");
  await page.evaluate(async () => {
    const remove = indexedDB.deleteDatabase("piano-trainer");
    await new Promise((done) => {
      remove.onsuccess = done;
    });
    const open = indexedDB.open("piano-trainer", 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("device", { keyPath: "id" });
      open.result.createObjectStore("settings", { keyPath: "id" });
      open.transaction!.objectStore("settings").put({
        id: "default",
        volume: 35,
        clickVolume: 60,
        view: "notes",
        noteNames: "solfege",
      });
    };
    await new Promise((done) => {
      open.onsuccess = done;
    });
    open.result.close();
  });
  await page.goto("/#/settings");
  await expect(page.getByText("演奏の記録は0件です。")).toBeVisible();
  await page.goto("/#/practice/test-features");
  await expect(page.getByTestId("notes")).toBeVisible();
});
