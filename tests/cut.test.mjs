// 자동 컷 편집(site/js/cut.js) 시험. 브라우저 없이 Node 만:  node --test tests/
// 시험 소리 tests/fixtures/speech.wav (47초, 한국어 합성 음성, 만든 방법: tests/make-fixtures.sh)
//   0.00– 2.50 빈 곳(앞)            2.50– 5.54 "안녕하세요 우리 반 뉴스입니다"
//   6.14– 7.04 "오늘의 주요…"(더듬다 멈춤)   8.04–12.62 "오늘의 주요 뉴스는 학교 운동회 소식입니다"(다시 함)
//  12.62–15.62 빈 곳(3초)            15.62–19.05 "운동회는 다음 주 금요일에 열립니다"
//  19.85–23.40 "오늘은 날씨가 맑고…"   24.20–27.51 "오늘은 급식으로…"(앞이 비슷한 다른 문장: 자르면 안 됨)
//  28.51–35.25 두 문장 → 36.25–43.18 같은 두 문장을 처음부터 다시(앞의 것을 자름)   43.18–47.18 빈 곳(뒤)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzePcm, activeCuts, keptSeconds, cutEndAt } from "../site/js/cut.js";

/** 16bit WAV → Float32Array (머리 칸 길이가 달라도 data 칸을 찾아 읽는다) */
function readWav(path) {
  const b = readFileSync(new URL(path, import.meta.url));
  let off = 12;
  while (b.toString("ascii", off, off + 4) !== "data") off += 8 + b.readUInt32LE(off + 4);
  off += 8;
  const n = ((b.length - off) / 2) | 0, pcm = new Float32Array(n);
  for (let i = 0; i < n; i++) pcm[i] = b.readInt16LE(off + i * 2) / 32768;
  return pcm;
}
const SPEECH = readWav("./fixtures/speech.wav");
const near = (got, want, tol = 0.35) => Math.abs(got - want) <= tol;
const has = (cuts, kind, a, b) => cuts.some((c) => c.kind === kind && near(c.a, a) && near(c.b, b));
const show = (cuts) => cuts.map((c) => `${c.kind} ${c.a}-${c.b}`).join(", ");

/** 같은 결과가 나오게 정해진 순서의 잡음(교실 소음 흉내) */
function withNoise(pcm, level) {
  let s = 12345;
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) { s = (s * 1103515245 + 12345) >>> 0; out[i] = pcm[i] + ((s / 2 ** 32) * 2 - 1) * level; }
  return out;
}

test("빈 곳·더듬고 다시 한 곳·처음부터 다시 찍은 곳을 모두 찾는다", () => {
  const { cuts, silent } = analyzePcm(SPEECH);
  assert.equal(silent, false);
  const want = [["silence", 0, 2.13], ["retake", 5.97, 7.72], ["silence", 12.62, 15.2], ["retake", 28.36, 35.96], ["silence", 43.35, 47.18]];
  for (const [kind, a, b] of want) assert.ok(has(cuts, kind, a, b), `${kind} ${a}-${b} 가 없음. 찾은 것: ${show(cuts)}`);
  assert.equal(cuts.length, want.length, `더 자름: ${show(cuts)}`);
  assert.ok(cuts.every((c) => c.on), "처음에는 모두 켜져 있어야 함");
});

test("앞이 비슷한 다른 문장(오늘은 날씨가 / 오늘은 급식으로)은 자르지 않는다", () => {
  const { cuts } = analyzePcm(SPEECH);
  const keep = [19.85, 27.51];
  assert.ok(!cuts.some((c) => c.a < keep[1] && c.b > keep[0]), `남겨야 할 곳을 자름: ${show(cuts)}`);
});

test("남기는 말은 자르지 않는다(마지막으로 다시 한 말)", () => {
  const { cuts } = analyzePcm(SPEECH);
  const keepSpans = [[2.6, 5.4], [8.1, 12.5], [15.7, 18.9], [36.3, 43.0]];
  for (const [a, b] of keepSpans) assert.ok(!cuts.some((c) => c.a < b && c.b > a), `${a}-${b} 을 자름: ${show(cuts)}`);
});

test("교실 소음이 있어도 다시 한 곳을 찾는다", () => {
  const { cuts } = analyzePcm(withNoise(SPEECH, 0.01));
  assert.ok(has(cuts, "retake", 5.97, 7.72, 0.5) || cuts.some((c) => c.kind === "retake" && c.a < 6.5 && c.b > 7.2), `더듬은 곳: ${show(cuts)}`);
  assert.ok(cuts.some((c) => c.kind === "retake" && c.a < 29 && c.b > 35.5), `다시 찍은 곳: ${show(cuts)}`);
});

test("앞에 완전한 무음(-90dB 아래)이 붙어도 말소리를 제대로 나눈다", () => {
  const pad = new Float32Array(16000 * 3);   // 3초 디지털 무음(불러온 영상의 빈 앞부분 같은 것)
  const pcm = new Float32Array(pad.length + SPEECH.length);
  pcm.set(pad); pcm.set(SPEECH, pad.length);
  const { speech, cuts } = analyzePcm(pcm);
  assert.ok(speech.length >= 8, `말 덩어리가 너무 적음(소음 기준이 무너짐): ${speech.length}`);
  assert.ok(cuts.some((c) => c.kind === "retake"), `다시 한 곳을 못 찾음: ${show(cuts)}`);
});

test("말소리가 없는 장면은 자르지 않고 '말소리 없음'으로 알린다", () => {
  const r = analyzePcm(withNoise(new Float32Array(16000 * 10), 0.003));
  assert.equal(r.silent, true);
  assert.equal(r.cuts.length, 0);
});

test("켜 둔 곳만 자르고 남는 길이를 계산한다", () => {
  const cut = { cuts: [{ a: 0, b: 2, kind: "silence", on: true }, { a: 5, b: 8, kind: "retake", on: false }, { a: 10, b: 11, kind: "silence", on: true }] };
  assert.deepEqual(activeCuts(cut), [[0, 2], [10, 11]]);
  assert.equal(keptSeconds(20, activeCuts(cut)), 17);
  assert.equal(cutEndAt(activeCuts(cut), 1), 2);
  assert.equal(cutEndAt(activeCuts(cut), 6), -1);
  assert.deepEqual(activeCuts(undefined), []);
});
