// 녹화(장면별), 합치기(장면을 이어 한 영상으로 + 크기 줄이기), 태블릿에 저장.
// 합치기는 장면 영상을 차례로 틀면서 새 캔버스에 다시 녹화한다(서버 없이 기기 안에서). 그래서 영상 길이만큼 시간이 걸린다.
import { W, H, drawTitleCard, drawEndCard } from "./art.js";
import { begin, end, avoid, family } from "./guard.js";
import { qualityOf } from "./data.js";

// mp4 는 소리가 AAC(mp4a)일 때만 고른다: 소리 형식을 정하지 않은 mp4 는 기기에 따라 소리가 Opus 로 들어가
// 갤러리 앱에서 소리가 안 나는 일이 있다. 그런 기기는 webm 으로 찍는다. 형식을 아무것도 못 고르는 브라우저(사파리)만 맨 끝의 mp4
const MIMES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2",
  "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4",
];
/** 이 기기가 만들 수 있는 영상 형식(mp4 우선: 갤러리·패들렛에 잘 올라감). 지난번에 브라우저가 멈춘 형식은 건너뛴다 */
export function pickMime() {
  if (typeof MediaRecorder === "undefined") return "";
  const skip = avoid().formats || [];
  return MIMES.find((m) => { try { return !skip.includes(family(m)) && MediaRecorder.isTypeSupported(m); } catch { return false; } }) || "";
}
export const canRecord = () => typeof MediaRecorder !== "undefined" && typeof HTMLCanvasElement.prototype.captureStream === "function";
export const extOf = (mime) => (/mp4/.test(mime) ? "mp4" : "webm");

function makeRecorder(stream, vbps, abps) {
  const mime = pickMime();
  const opts = { videoBitsPerSecond: vbps, audioBitsPerSecond: abps };
  if (mime) opts.mimeType = mime;
  let rec;
  try { rec = new MediaRecorder(stream, opts); } catch { rec = new MediaRecorder(stream); }
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const done = new Promise((ok, fail) => {
    rec.onstop = () => ok(new Blob(chunks, { type: (rec.mimeType || mime || "video/webm").split(";")[0] }));
    rec.onerror = (e) => fail(e.error || new Error("record_error"));
  });
  return { rec, done, mime: mime || rec.mimeType || "" };
}
/** 영상 형식 이름(완성 화면 안내용): "mp4 · H.264 · AAC" */
export function codecText(mime) {
  const m = String(mime || "").toLowerCase();
  const v = /avc1|h264/.test(m) ? "H.264" : /vp9/.test(m) ? "VP9" : /vp8/.test(m) ? "VP8" : "";
  const a = /mp4a|aac/.test(m) ? "AAC" : /opus/.test(m) ? "Opus" : "";
  return [extOf(m), v, a].filter(Boolean).join(" · ");
}

/** 장면 하나 녹화 */
export class ClipRecorder {
  /** @param {number} vbps 화질에 맞춘 비트레이트 */
  constructor(canvas, audioTrack, vbps = 3_500_000) { this.canvas = canvas; this.audioTrack = audioTrack; this.vbps = vbps; this.r = null; }
  start() {
    const vs = this.canvas.captureStream(30);
    const tracks = [...vs.getVideoTracks()];
    this.hasAudio = !!(this.audioTrack && this.audioTrack.readyState === "live");
    if (this.hasAudio) tracks.push(this.audioTrack);
    this.vs = vs;
    this.r = makeRecorder(new MediaStream(tracks), this.vbps, 128_000);
    begin("rec", family(this.r.mime));
    this.r.rec.start(1000);
    this.t0 = performance.now();
    this.okTimer = setTimeout(() => end("rec"), 5000);   // 5초 동안 잘 찍히면 안전한 형식
  }
  get seconds() { return this.r ? (performance.now() - this.t0) / 1000 : 0; }
  async stop() {
    if (!this.r) return null;
    const duration = this.seconds;
    clearTimeout(this.okTimer); end("rec");
    if (this.r.rec.state !== "inactive") this.r.rec.stop();
    const codecs = this.r.rec.mimeType || this.r.mime;
    const blob = await this.r.done;
    this.vs.getVideoTracks().forEach((t) => t.stop());
    this.r = null;
    // hasAudio: 녹화할 때 마이크가 들어갔는지(없으면 완성 화면에 '소리 없음'으로 알려 준다)
    return { blob, duration, mime: blob.type, codecs, hasAudio: this.hasAudio };
  }
}

// 완성 영상 크기: data.js 의 QUALITIES(low 360p / mid 720p / high 1080p)

/** 숨긴 동영상 요소(일부 브라우저는 화면에 붙어 있어야 그림이 잘 나와서 몸에 붙여 둔다) */
export function hiddenVideo() {
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.setAttribute("playsinline", ""); v.preload = "auto";
  v.className = "nc-hidden-media";
  document.body.append(v);
  return v;
}

const decode = (actx, buf) => new Promise((ok) => {
  try {
    const p = actx.decodeAudioData(buf, ok, () => ok(null));
    if (p && p.then) p.then(ok, () => ok(null));
  } catch { ok(null); }
});
const frame = () => new Promise((ok) => requestAnimationFrame(ok));

/**
 * 장면들을 이어 한 영상으로 만든다.
 * @param {object} o
 * @param {AudioContext} o.actx  버튼을 누른 그 순간에 만든 AudioContext(브라우저는 누를 때만 소리를 켤 수 있음)
 * @param {HTMLCanvasElement} o.canvas  합치는 모습을 보여 줄 캔버스
 * @param {{blob:Blob,duration:number,skip?:number[][]}[]} o.clips  skip: 자동 컷 편집으로 건너뛸 곳 [시작, 끝](초)
 * @param {object} o.state  앱 상태(시작·끝 화면 글자)
 * @param {"low"|"mid"|"high"} o.quality  완성 영상 크기(360p / 720p / 1080p)
 * @param {(p:number)=>void} o.onProgress  0~1
 * @param {{cancelled:boolean}} o.signal
 */
export async function mergeClips({ actx, canvas, clips, state, quality = "mid", onProgress = () => {}, signal = { cancelled: false } }) {
  const qq = qualityOf(quality), q = { w: Math.round((qq.h * 16) / 9), h: qq.h, vbps: qq.out };
  canvas.width = q.w; canvas.height = q.h;
  const ctx = canvas.getContext("2d");
  const sx = q.w / W, sy = q.h / H;
  const dest = actx.createMediaStreamDestination();
  // 시작·끝 화면에도 소리 길이가 이어지도록 들리지 않는 소리를 계속 흘린다
  const hum = actx.createOscillator(), mute = actx.createGain();
  mute.gain.value = 0; hum.connect(mute); mute.connect(dest); hum.start();
  await actx.resume?.().catch(() => {});

  // 소리는 장면마다 틀기 직전에 푼다(동영상은 소리 없이 틀고, 소리는 따로 정확한 때에 이어 붙인다).
  // 한꺼번에 풀면 장면이 많고 길 때 태블릿 메모리가 모자란다
  let withSound = 0;   // 소리가 들어간 장면 수
  const TITLE = 2.2, END = 2.6;
  // 자동 컷 편집: 건너뛸 곳에서는 완성 녹화를 잠깐 멈추고(rec.pause) 영상을 빨리 넘긴다. 다시 이어 찍을 때 소리도 그 자리부터
  const SKIP_RATE = 8;
  const keptOf = (c) => Math.max(0, (c.duration || 0) - (c.skip || []).reduce((s, [a, b]) => s + Math.max(0, Math.min(b, c.duration || b) - a), 0));
  const total = TITLE + END + clips.reduce((s, c) => s + keptOf(c), 0);
  let doneSec = 0;

  const vs = canvas.captureStream(30);
  const { rec, done, mime } = makeRecorder(new MediaStream([...vs.getVideoTracks(), ...dest.stream.getAudioTracks()]), q.vbps, 96_000);
  const card = async (draw, sec) => {
    const t0 = performance.now();
    for (;;) {
      if (signal.cancelled) return;
      const k = (performance.now() - t0) / 1000;
      if (k >= sec) break;
      ctx.save(); ctx.scale(sx, sy); draw(ctx, state, k / sec, k); ctx.restore();
      onProgress((doneSec + k) / total);
      await frame();
    }
    doneSec += sec;
  };

  // 첫 그림을 그려 두고 녹화 시작
  ctx.save(); ctx.scale(sx, sy); drawTitleCard(ctx, state, 0, 0); ctx.restore();
  begin("merge", family(mime));
  rec.start(1000);
  try {
    await card(drawTitleCard, TITLE);
    for (let i = 0; i < clips.length && !signal.cancelled; i++) {
      const c = clips[i], v = hiddenVideo(), url = URL.createObjectURL(c.blob);
      const audio = await decode(actx, await c.blob.arrayBuffer());
      const skip = c.skip || [];
      const cutEnd = (t) => { for (const [a, b] of skip) if (t >= a && t < b) return b; return -1; };
      try {
        v.src = url;
        await new Promise((ok, fail) => { v.onloadeddata = ok; v.onerror = () => fail(new Error("clip_load")); setTimeout(ok, 8000); });
        let src = null, started = false, lastT = -1, stall = performance.now();
        const ended = new Promise((ok) => { v.onended = ok; });
        let isEnded = false; ended.then(() => { isEnded = true; });
        // 소리를 미리 풀지 못한 장면(기기에 따라 mp4 소리를 못 풀 때): 영상을 소리와 함께 틀어 그 소리를 바로 녹음에 넣는다.
        // 소리는 녹음으로만 가고 스피커로는 나오지 않는다
        let live = false;
        if (!audio) {
          try { const el = actx.createMediaElementSource(v); el.connect(dest); v.muted = false; live = true; } catch { /* 이 방법도 안 됨 */ }
        }
        try { await v.play(); } catch { v.muted = true; live = false; await v.play(); }
        if ((audio || live) && c.hasAudio !== false) withSound += 1;
        const dur = c.duration || 0;
        let skipping = false, keptAt = 0, lastKeepT = 0;   // keptAt: 이 장면에서 남기는 부분을 몇 초 그렸는지(진행 막대)
        while (!isEnded && !signal.cancelled) {
          const ct = v.currentTime;
          const end = cutEnd(ct);
          if (end >= 0) {
            if (dur && end >= dur - 0.2) break;                          // 끝까지 자르는 곳이면 이 장면은 여기서 끝
            if (!skipping) {
              skipping = true;
              if (rec.state === "recording") rec.pause();
              try { src?.stop(); } catch { /* 이미 끝남 */ }
              src?.disconnect(); src = null;
              v.playbackRate = SKIP_RATE;
            }
            if (ct !== lastT) { lastT = ct; stall = performance.now(); }
            else if (performance.now() - stall > 4000) break;
            await frame();
            continue;
          }
          if (skipping) { skipping = false; v.playbackRate = 1; started = false; lastKeepT = 0; }
          if (!started && ct > 0) {
            started = true;
            if (audio) { src = actx.createBufferSource(); src.buffer = audio; src.connect(dest); src.start(0, Math.min(ct, audio.duration)); }
          }
          if (ct !== lastT) { if (lastKeepT && ct > lastKeepT) keptAt += Math.min(0.5, ct - lastKeepT); lastKeepT = ct; lastT = ct; stall = performance.now(); }
          else if (performance.now() - stall > 4000) break;          // 영상이 멈추면 다음 장면으로
          if (dur && ct >= dur + 0.5) break;
          // 불러온 영상이 16:9 가 아니어도(세로 영상 등) 늘이지 않고 가운데에 맞춘다(남는 곳은 검게)
          const vw = v.videoWidth || q.w, vh = v.videoHeight || q.h, k = Math.min(q.w / vw, q.h / vh);
          if (Math.abs(vw / vh - q.w / q.h) > 0.02) { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, q.w, q.h); }
          ctx.drawImage(v, (q.w - vw * k) / 2, (q.h - vh * k) / 2, vw * k, vh * k);
          if (rec.state === "paused") rec.resume();   // 건너뛴 뒤: 새 그림을 그린 다음 이어 찍는다
          // 장면 사이를 부드럽게(처음·끝 0.3초 어둡게)
          const fade = Math.min(1, ct / 0.3, dur ? Math.max(0, (dur - ct) / 0.3) : 1);
          if (fade < 1) { ctx.fillStyle = `rgba(0,0,0,${1 - fade})`; ctx.fillRect(0, 0, q.w, q.h); }
          onProgress((doneSec + Math.min(keptAt, keptOf(c))) / total);
          await frame();
        }
        try { src?.stop(); } catch { /* 이미 끝남 */ }
        src?.disconnect();
        if (rec.state === "paused") rec.resume();
        doneSec += keptOf(c);
      } finally {
        v.pause(); v.removeAttribute("src"); v.load(); v.remove(); URL.revokeObjectURL(url);
      }
    }
    if (!signal.cancelled) await card(drawEndCard, END);
  } finally {
    if (rec.state !== "inactive") rec.stop();
    end("merge");
  }
  const blob = await done;
  vs.getVideoTracks().forEach((t) => t.stop());
  try { hum.stop(); } catch { /* 이미 멈춤 */ }
  onProgress(1);
  if (signal.cancelled) return null;
  return { blob, mime: blob.type, codecs: rec.mimeType || mime, seconds: total, withSound, clipCount: clips.length };
}

/** 공유 창(카카오톡·드라이브 등)으로 보내기. 공유를 못 하는 기기면 false */
export function canShareFile(blob, name) {
  try { return !!navigator.canShare?.({ files: [new File([blob], name, { type: blob.type })] }); } catch { return false; }
}
export async function shareFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  await navigator.share({ files: [file], title: name });
}
/** 태블릿에 저장(내려받기). 갤럭시는 다운로드 폴더에 저장되고 갤러리에도 보인다 */
export function downloadFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const sizeText = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`);
export const timeText = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
