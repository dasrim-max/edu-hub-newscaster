// 자동 컷 편집: 찍은 장면의 소리를 이 기기 안에서만 살펴 자를 곳을 찾는다(서버·음성 인식 없음).
//   빈 곳   : 말이 시작되기 전·끝난 뒤, 중간의 긴 침묵
//   다시 찍음: 같은 말을 다시 한 곳(말을 더듬고 다시 하거나, 장면을 처음부터 다시 찍은 곳) — 앞의 것을 자르고 마지막 것을 남긴다
// 소리의 "모양"(MFCC)만 비교하고 말 내용은 알아듣지 않는다. 그래서 틀릴 수 있어 자를 곳마다 켜고 끌 수 있게 한다.
// 화면(DOM)을 쓰지 않는다. 찾은 결과는 { a, b, kind, on } (초) 목록이다.

export const CUT_VER = 1;
const SR = 16000, HOP = 160, WIN = 400, NFFT = 512;   // 10ms 마다, 25ms 창
const FPS = SR / HOP;

/** 영상 파일의 소리를 16kHz 한 채널로 푼다. 못 풀면 null */
async function decode16k(data) {
  try {
    const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Off(1, SR, SR);
    const buf = await new Promise((ok, fail) => {
      const p = ctx.decodeAudioData(data, ok, fail);
      if (p?.then) p.then(ok, fail);
    }).catch(() => null);
    return buf ? mono(buf) : null;
  } catch { return null; }
}
function mono(buf) {
  const n = buf.length, out = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels; }
  return out;
}

/** 장면 영상에서 자를 곳 찾기. 소리를 못 풀면 { ok: false } */
export async function findCuts(blob) {
  const pcm = await decode16k(await blob.arrayBuffer());
  if (!pcm || pcm.length < SR) return { ok: false, v: CUT_VER, cuts: [] };
  return { ok: true, v: CUT_VER, ...analyzePcm(pcm) };
}

/* ───── 소리 특징: 크기(dB) + MFCC ───── */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}
const mel = (f) => 2595 * Math.log10(1 + f / 700);
const imel = (m) => 700 * (10 ** (m / 2595) - 1);
function melBank(bands = 26, lo = 80, hi = 7600) {
  const pts = Array.from({ length: bands + 2 }, (_, i) => imel(mel(lo) + ((mel(hi) - mel(lo)) * i) / (bands + 1)));
  const bins = pts.map((f) => Math.floor(((NFFT + 1) * f) / SR));
  return Array.from({ length: bands }, (_, b) => [bins[b], bins[b + 1], bins[b + 2]]);
}

export function features(pcm) {
  const frames = Math.max(0, Math.floor((pcm.length - WIN) / HOP) + 1);
  const db = new Float32Array(frames), NC = 12, mfcc = new Float32Array(frames * NC);
  const bank = melBank(), hann = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1)));
  const re = new Float32Array(NFFT), im = new Float32Array(NFFT), logm = new Float32Array(bank.length);
  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    let e = 0;
    re.fill(0); im.fill(0);
    for (let i = 0; i < WIN; i++) { const x = pcm[o + i]; e += x * x; re[i] = x * hann[i]; }
    db[f] = 10 * Math.log10(e / WIN + 1e-10);
    fft(re, im);
    for (let b = 0; b < bank.length; b++) {
      const [l, c, r] = bank[b];
      let s = 0;
      for (let k = l; k < r; k++) {
        const w = k < c ? (k - l) / Math.max(1, c - l) : (r - k) / Math.max(1, r - c);
        s += w * (re[k] * re[k] + im[k] * im[k]);
      }
      logm[b] = Math.log(s + 1e-10);
    }
    for (let c = 1; c <= NC; c++) {
      let s = 0;
      for (let b = 0; b < logm.length; b++) s += logm[b] * Math.cos((Math.PI * c * (b + 0.5)) / logm.length);
      mfcc[f * NC + c - 1] = s;
    }
  }
  return { frames, db, mfcc, NC };
}

const pct = (arr, p) => { const s = Float32Array.from(arr).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : -100; };

/** 말소리가 있는 곳(초) 목록 */
function speechRuns(db) {
  // 소음 크기: 가장 조용한 쪽(말이 거의 쉬지 않는 영상도 맞게). 완전한 무음(-90dB 아래, 불러온 영상의 빈 앞부분 등)은 빼고 잰다
  const live = db.filter((d) => d > -90);
  if (live.length < FPS) return [];
  const noise = pct(live, 0.04), peak = pct(live, 0.98);
  if (peak < -55 || peak - noise < 8) return [];   // 소리가 없거나 처음부터 끝까지 같은 소음
  const thr = noise + Math.max(6, 0.3 * (peak - noise));
  let runs = [];
  for (let f = 0, s = -1; f <= db.length; f++) {
    const on = f < db.length && db[f] > thr;
    if (on && s < 0) s = f;
    if (!on && s >= 0) { runs.push([s, f]); s = -1; }
  }
  // 짧은 틈(0.3초 미만)은 이어 붙이고, 아주 짧은 소리(0.12초 미만: 딸깍·탁)는 버린다
  const merged = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] < 0.3 * FPS) last[1] = r[1]; else merged.push([...r]);
  }
  runs = merged.filter(([a, b]) => b - a >= 0.12 * FPS);
  return runs.map(([a, b]) => [a / FPS, (b + WIN / HOP) / FPS]);
}

/** 두 말 덩어리 앞부분이 얼마나 다른지(DTW 평균 거리, 작을수록 같은 말) */
function startDist(z, NC, a, b, L) {
  const step = 2, n = Math.floor(L / step);   // 20ms 마다
  const A = [], B = [];
  for (let i = 0; i < n; i++) { A.push(a + i * step); B.push(b + i * step); }
  const band = Math.max(4, Math.floor(n * 0.3));
  const D = new Float32Array((n + 1) * (n + 1)).fill(Infinity);
  D[0] = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = Math.max(1, i - band); j <= Math.min(n, i + band); j++) {
      let d = 0;
      for (let c = 0; c < NC; c++) { const t = z[A[i - 1] * NC + c] - z[B[j - 1] * NC + c]; d += t * t; }
      d = Math.sqrt(d);
      D[i * (n + 1) + j] = d + Math.min(D[(i - 1) * (n + 1) + j], D[i * (n + 1) + j - 1], D[(i - 1) * (n + 1) + j - 1]);
    }
  }
  return D[n * (n + 1) + n] / (2 * n);
}

/**
 * pcm(16kHz 한 채널) → { dur, speech, cuts }
 * 정한 값(초): 앞 여유 0.35, 뒤 여유 0.5, 중간 침묵은 1.5 넘으면 0.4 씩 남기고 자름
 */
export function analyzePcm(pcm) {
  const dur = pcm.length / SR;
  const { frames, db, mfcc, NC } = features(pcm);
  const speech = speechRuns(db);
  const cuts = [];
  if (!speech.length) return { dur, speech, cuts, silent: true };

  // 말 덩어리(문장 비슷한 것): 0.5초 안 쉬고 이어진 말소리
  const phr = [];
  for (const r of speech) {
    const last = phr[phr.length - 1];
    if (last && r[0] - last[1] < 0.5) last[1] = r[1]; else phr.push([...r]);
  }

  // 다시 찍은 곳: 앞 덩어리와 같은 말로 시작하는 뒤 덩어리가 있으면, 앞 덩어리부터 뒤 덩어리 직전까지 자른다
  const sf = [];   // 말소리 칸만 모아 MFCC 를 맞춘다(목소리 크기·마이크 차이 줄이기)
  for (const [a, b] of speech) for (let f = Math.floor(a * FPS); f < Math.min(frames, Math.floor(b * FPS)); f++) sf.push(f);
  const z = new Float32Array(mfcc.length);
  for (let c = 0; c < NC; c++) {
    let m = 0, v = 0;
    for (const f of sf) m += mfcc[f * NC + c];
    m /= sf.length || 1;
    for (const f of sf) v += (mfcc[f * NC + c] - m) ** 2;
    const sd = Math.sqrt(v / (sf.length || 1)) || 1;
    for (let f = 0; f < frames; f++) z[f * NC + c] = (mfcc[f * NC + c] - m) / sd;
  }
  const len = (p) => p[1] - p[0];
  const dist = (i, j) => {
    const L = Math.min(len(phr[i]), len(phr[j]), 2.0);
    if (L < 0.45) return Infinity;
    return startDist(z, NC, Math.floor(phr[i][0] * FPS), Math.floor(phr[j][0] * FPS), Math.floor(L * FPS));
  };
  // 이 영상 안에서 서로 다른 말끼리의 거리(보통 값)를 재어 기준을 맞춘다
  const pairs = [];
  for (let i = 0; i < phr.length; i++) for (let j = i + 1; j < Math.min(phr.length, i + 6); j++) { const d = dist(i, j); if (Number.isFinite(d)) pairs.push(d); }
  const typical = pairs.length >= 3 ? pct(pairs, 0.5) : 1.25;
  const limit = Math.min(0.95, typical * 0.72);
  for (let i = 0; i < phr.length; i++) {
    for (let j = i + 1; j < phr.length && phr[j][0] - phr[i][0] < 90; j++) {
      // 멀리 떨어진 말과 비교할 때는 더 길게 같아야 한다(짧은 "네"·"감사합니다"가 우연히 같은 것 막기)
      const L = Math.min(len(phr[i]), len(phr[j]));
      if (j > i + 3 && L < 1.0) continue;
      const d = dist(i, j);
      if (d < limit) {
        cuts.push({ a: Math.max(0, phr[i][0] - 0.15), b: Math.max(phr[i][0], phr[j][0] - 0.3), kind: "retake", score: +d.toFixed(3) });
        i = j - 1;   // 뒤 덩어리부터 다시 살핀다(여러 번 다시 한 것도 마지막만 남게)
        break;
      }
    }
  }

  // 빈 곳: 앞·뒤·중간의 긴 침묵
  const first = speech[0][0], last = speech[speech.length - 1][1];
  if (first > 0.8) cuts.push({ a: 0, b: first - 0.35, kind: "silence" });
  if (dur - last > 1.0) cuts.push({ a: last + 0.5, b: dur, kind: "silence" });
  for (let k = 1; k < speech.length; k++) {
    const g0 = speech[k - 1][1], g1 = speech[k][0];
    if (g1 - g0 > 1.5) cuts.push({ a: g0 + 0.4, b: g1 - 0.4, kind: "silence" });
  }
  return { dur, speech, cuts: tidy(cuts, dur), silent: false };
}

/** 겹치는 자를 곳을 하나로, 사이가 0.3초도 안 남으면 이어 붙이고, 너무 짧은 것(0.3초 미만)은 버린다 */
function tidy(cuts, dur) {
  const list = cuts.map((c) => ({ ...c, a: Math.max(0, c.a), b: Math.min(dur, c.b) })).filter((c) => c.b - c.a >= 0.3).sort((x, y) => x.a - y.a);
  const out = [];
  for (const c of list) {
    const p = out[out.length - 1];
    if (p && c.a - p.b < 0.3) { p.b = Math.max(p.b, c.b); if (c.kind === "retake") p.kind = "retake"; }
    else out.push({ a: +c.a.toFixed(2), b: +c.b.toFixed(2), kind: c.kind, on: true });
  }
  out.forEach((c) => { c.b = +c.b.toFixed(2); });
  return out;
}

/** 켜 둔 자를 곳만 [a, b] 목록으로 */
export const activeCuts = (cut) => (cut?.cuts || []).filter((c) => c.on).map((c) => [c.a, c.b]);
/** 자르고 남는 길이(초) */
export function keptSeconds(duration, ranges) {
  return Math.max(0, duration - ranges.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, duration) - a), 0));
}
/** t 가 자르는 곳 안이면 그 끝(초), 아니면 -1 */
export function cutEndAt(ranges, t) {
  for (const [a, b] of ranges) if (t >= a && t < b) return b;
  return -1;
}
