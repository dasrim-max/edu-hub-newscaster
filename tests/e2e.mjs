// 화면 자동 시험(크롬): 장면 수·종류 바꾸기·촬영 화면 장면 추가·자동 컷 편집·컷 미리 보기·합치기
//   준비: 포털 저장소를 옆 폴더(../edu-hub)에 두고, playwright 가 설치된 곳에서
//   node tests/e2e.mjs            → 로컬 서버(scripts/dev.mjs)를 켜고 시험한 뒤 끈다
//   SHOTS=1 node tests/e2e.mjs    → tests/shots/ 에 화면 사진도 남긴다
// 카메라는 크롬의 가짜 카메라를 쓰고, 장면 영상은 tests/fixtures/clip.webm 을 '불러오기'로 넣는다.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
const clip = fileURLToPath(new URL("./fixtures/clip.webm", import.meta.url));
const shots = fileURLToPath(new URL("./shots/", import.meta.url));
const PORT = Number(process.env.PORT) || 8799, URL_ = `http://localhost:${PORT}/newscaster/`;

const server = spawn(process.execPath, ["scripts/dev.mjs"], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
const step = (name) => console.log(`✓ ${name}`);
let browser;
try {
  await new Promise((r) => setTimeout(r, 800));
  browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ["camera", "microphone"] });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const shot = async (name) => { if (process.env.SHOTS) { mkdirSync(shots, { recursive: true }); await p.screenshot({ path: `${shots}${name}.png` }); } };
  await p.goto(URL_);
  await p.waitForSelector("[data-nc-count-n]");

  // 1. 장면 수 2 → 6
  for (let i = 0; i < 4; i++) await p.click("[data-nc-count-up]");
  assert.equal(await p.textContent("[data-nc-count-n]"), "6개");
  assert.equal(await p.locator('[data-nc-board="setup"] .nc-sb[data-id]').count(), 6);
  step("장면 수 2 → 6");

  // 2. 장면 2(기자 인터뷰)의 기자 이름을 적고 종류를 '직접 만들기'로 → 이름이 등장인물로 옮겨짐
  await p.locator('[data-nc-board="setup"] .nc-sb[data-id]').nth(1).click();
  await p.fill(".nc-editor__people input >> nth=0", "민준");
  await p.click('.nc-kind button:has-text("직접 만들기")');
  assert.equal(await p.inputValue(".nc-cast__row input >> nth=0"), "기자");
  assert.equal(await p.inputValue(".nc-cast__row input >> nth=1"), "민준");
  step("종류 바꾸기(적은 이름 남김)");

  // 3. 장면 수 줄이기 6 → 5 (영상 없으니 묻지 않음)
  await p.click("[data-nc-count-dn]");   // 지운 장면의 저장 파일을 비우는 동안 잠깐 걸린다
  await p.waitForFunction(() => document.querySelector("[data-nc-count-n]").textContent === "5개", null, { timeout: 5000 });
  assert.equal(await p.locator('[data-nc-board="setup"] .nc-sb[data-id]').count(), 5);
  step("장면 수 6 → 5");
  await shot("1-setup");

  // 4. 촬영 화면: 장면 띠 + ＋ 장면 추가 → 새 장면이 골라짐
  await p.click('.nc-step[data-go="shoot"]');
  await p.waitForTimeout(800);
  assert.ok((await p.getAttribute("[data-nc-scenes]", "class")).includes("is-many"));
  await p.click("[data-nc-scenes] .nc-sb--add");
  await p.click(".nc-addtype__btn >> nth=0");
  await p.waitForTimeout(400);
  assert.match(await p.locator('[data-nc-scenes] > .nc-sb[aria-current="true"]').textContent(), /^6/);
  step("촬영 화면 장면 추가");
  await shot("2-shoot");

  // 5. 완성: 장면 1 에 시험 영상 불러오기 → 컷 편집 사용 → 자를 곳 5군데
  await p.click('.nc-step[data-go="finish"]');
  await p.locator("[data-nc-fincards] [data-id]").first().click();
  await p.setInputFiles("[data-nc-pick-acts] input[type=file]", clip);
  await p.waitForFunction(() => /불러온 영상/.test(document.querySelector("[data-nc-pick]").textContent), null, { timeout: 20000 });
  await p.click('[data-nc-autocut="on"]');
  await p.waitForSelector(".nc-cutitem", { timeout: 20000 });
  const items = await p.locator(".nc-cutitem").allTextContents();
  assert.equal(items.length, 5, items.join(" | "));
  assert.equal(items.filter((t) => t.includes("다시 한 곳")).length, 2, items.join(" | "));
  step(`자동 컷 찾기: ${items.join(" | ")}`);
  await shot("3-finish");

  // 6. 하나 끄기 → 남는 길이가 늘어남
  const before = await p.textContent("[data-nc-cut] p");
  await p.locator(".nc-cutitem").nth(2).click();
  const after = await p.textContent("[data-nc-cut] p");
  assert.notEqual(before, after);
  assert.match(after, /4\/5군데/);
  step(`자를 곳 끄기: ${after}`);

  // 7. 컷 미리 보기: 앞의 빈 곳을 건너뛰고 틀어짐
  await p.click('[data-nc-cut] .nc-chip:has-text("컷 미리 보기")');
  await p.waitForTimeout(1200);
  const t = await p.evaluate(() => document.querySelector(".nc-preview video").currentTime);
  assert.ok(t > 2, `앞의 빈 곳(0–2초)을 건너뛰지 않음: ${t}`);
  step(`컷 미리 보기(지금 ${t.toFixed(1)}초)`);
  await p.keyboard.press("Escape");

  // 8. 합치기: 길이 = 시작 2.2 + 남긴 장면 + 끝 2.6
  await p.click("[data-nc-merge]");
  await p.waitForFunction(() => !document.querySelector("[data-nc-final]").hidden, null, { timeout: 120000 });
  const dur = await p.evaluate(async () => {
    const v = document.querySelector("[data-nc-final]");
    if (v.readyState < 1) await new Promise((r) => { v.onloadedmetadata = r; });
    if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await new Promise((r) => setTimeout(r, 1500)); }
    return v.duration;
  });
  const info = await p.textContent("[data-nc-info]");
  assert.match(info, /컷 편집함/);
  assert.ok(dur > 33 && dur < 38, `합친 길이 ${dur}초(31초 + 시작·끝 4.8초 근처여야 함)`);
  step(`합치기: ${info} (${dur.toFixed(1)}초)`);
  await shot("4-merged");

  // 9. 휴대폰 폭에서도 열림
  await p.setViewportSize({ width: 390, height: 844 });
  await p.click('.nc-step[data-go="ready"]');
  await shot("5-phone");
  assert.deepEqual(errors, [], `화면 오류: ${errors.join("\n")}`);
  step("휴대폰 폭, 화면 오류 없음");
  console.log("\n모두 통과");
} catch (e) {
  console.error("\n실패:", e.message);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
}
