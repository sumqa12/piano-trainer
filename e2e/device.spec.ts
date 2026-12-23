import { expect, test } from "@playwright/test";
import { openApp, plug, pressedKeys, send, setUpDevice, soundsStarted, unplug } from "./helpers.ts";

const state = "header [role=status]";

test("実機: 切断と再接続のあと、押しっぱなしの鍵が残らない", async ({ page }) => {
  await openApp(page);
  await setUpDevice(page);
  await send(page, 0x90, 60, 80);
  await send(page, 0x90, 64, 80);
  await expect(pressedKeys(page)).toHaveCount(2);

  await unplug(page);
  await expect(page.locator(state)).toHaveText("○ 未接続");
  await expect(pressedKeys(page)).toHaveCount(0);

  await plug(page);
  await expect(page.locator(state)).toHaveText("● 接続中");
  await expect(pressedKeys(page)).toHaveCount(0);
  await send(page, 0x90, 67, 80);
  await expect(pressedKeys(page)).toHaveCount(1);
  await send(page, 0x80, 67, 0);
  await expect(pressedKeys(page)).toHaveCount(0);
});

test("実機: 電源が切れたら鍵を離して知らせ、戻ったら接続中になる", async ({ page }) => {
  await openApp(page);
  await setUpDevice(page);
  await send(page, 0xfe);
  await send(page, 0x90, 60, 80);
  await expect(page.locator(state)).toHaveText("▲ 信号が途絶えています");
  await expect(page.getByText("JUNO-DSの電源と、MIDIケーブルを確かめてください")).toBeVisible();
  await expect(pressedKeys(page)).toHaveCount(0);
  await send(page, 0xff);
  await expect(page.locator(state)).toHaveText("● 接続中");
});

test("実機: 設定は再読み込みのあとも残り、自動でつながる。演奏音は鳴らさない", async ({ page }) => {
  await openApp(page);
  await setUpDevice(page);
  await page.reload();
  await expect(page.locator(state)).toHaveText("● 接続中");
  await expect(page.getByText("Rubix22（76鍵）")).toBeVisible();
  await send(page, 0x90, 60, 80);
  await expect(pressedKeys(page)).toHaveCount(1);
  expect(await soundsStarted(page)).toBe(0);
});

test("仮想鍵盤: 弾いたまま切断し、つなぎ直しても押しっぱなしが残らない", async ({ page }) => {
  await openApp(page);
  // 実機を設定しておくと、切り替えのあいだも同じ鍵盤が画面に残る
  await setUpDevice(page);
  await page.getByRole("button", { name: "画面の鍵盤で弾く" }).click();
  await expect(page.getByText("ピアノの音を読み込んでいます。")).toBeHidden();

  await page.keyboard.down("a");
  await page.keyboard.down("d");
  await page.keyboard.press("x"); // 押したままオクターブを移しても離せること
  await expect(pressedKeys(page)).toHaveCount(2);
  expect(await soundsStarted(page)).toBeGreaterThan(0);

  await page.getByRole("button", { name: "画面の鍵盤をやめる" }).click();
  await expect(pressedKeys(page)).toHaveCount(0);
  await page.getByRole("button", { name: "画面の鍵盤で弾く" }).click();
  await expect(page.getByRole("button", { name: "画面の鍵盤をやめる" })).toBeVisible();
  await expect(pressedKeys(page)).toHaveCount(0);

  await page.keyboard.up("a");
  await page.keyboard.up("d");
  await page.keyboard.down("d");
  await expect(pressedKeys(page)).toHaveCount(1);
  await page.keyboard.up("d");
  await expect(pressedKeys(page)).toHaveCount(0);
});

test("仮想鍵盤だけでセットアップを終えられ、再読み込みしても使える", async ({ page }) => {
  await openApp(page);
  await page.getByRole("link", { name: "キーボードを設定する" }).click();
  await page.getByRole("button", { name: "画面の鍵盤で試す" }).click();
  const key = (midi: number) => page.locator(`[data-midi="${midi}"]`);
  await key(60).click();
  await key(28).click();
  await key(103).click();
  await page.getByRole("button", { name: "この範囲で進む" }).click();
  await key(60).click({ position: { x: 5, y: 10 } });
  await key(60).click({ position: { x: 5, y: 120 } });
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByRole("slider", { name: "音量" }).fill("40");
  await page.getByRole("button", { name: "保存して次へ" }).click();
  await page.getByRole("button", { name: "あとで" }).click();
  await expect(page.locator(state)).toHaveText("● 接続中");

  await page.reload();
  await expect(page.getByRole("button", { name: "画面の鍵盤をやめる" })).toBeVisible();
  await page.goto("/#/setup");
  await page.getByRole("button", { name: "画面の鍵盤で試す" }).click();
  await expect(page.getByText("どれかの鍵を弾いてください")).toBeVisible();
});

test("オクターブシフトを見分けて、弾き直せる", async ({ page }) => {
  await openApp(page);
  await page.goto("/#/setup");
  await page.getByRole("button", { name: "つなぐ" }).click();
  await expect(page.getByText("どれかの鍵を弾いてください")).toBeVisible();
  await send(page, 0x90, 60, 64);
  await expect(page.getByText("一番左の鍵を弾いてください")).toBeVisible();
  await send(page, 0x90, 40, 64);
  await expect(page.getByText("一番右の鍵を弾いてください")).toBeVisible();
  await send(page, 0x90, 115, 64);
  await expect(page.getByText("全体が1オクターブ高くずれています")).toBeVisible();
  await page.getByRole("button", { name: "弾き直す" }).click();
  await expect(page.getByText("一番左の鍵を弾いてください")).toBeVisible();
});

test("MIDIが許可されなければ、戻し方を示す", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    navigator.requestMIDIAccess = async () => {
      throw new DOMException("denied", "NotAllowedError");
    };
  });
  await page.goto("/#/setup");
  await page.getByRole("button", { name: "つなぐ" }).click();
  await expect(page.getByRole("alert")).toContainText("MIDIの使用が許可されていません");
});
