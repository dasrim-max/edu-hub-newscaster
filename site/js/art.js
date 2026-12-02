// 영상 속 그림(캔버스): 기본 배경 사진 6가지(뉴스룸 3·인터뷰 3, site/img), 앵커 데스크(기상캐스터 스튜디오와 같은 그림), 뉴스 자막, 시작·끝 화면.
// 여기 색 값은 화면 틀이 아니라 영상 속 "꾸미기"다 — CLAUDE.md 의 꾸미기 전용 파일 예외.
// 모든 함수는 1280×720 좌표로 그린다.
import { credits, BACKGROUNDS } from "./data.js";

export const W = 1280, H = 720;
const FAMILY = '"Pretendard", "Noto Sans KR", system-ui, sans-serif';
const font = (weight, size) => `${weight} ${size}px ${FAMILY}`;

const rect = (c, color, x, y, w, h) => { c.fillStyle = color; c.fillRect(x, y, w, h); };
const gradient = (c, y0, y1, a, b) => { const g = c.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, a); g.addColorStop(1, b); return g; };

/** 글자가 maxW 안에 들어오게 크기를 줄여 쓴다. 쓴 너비를 돌려준다 */
function fit(c, str, x, y, maxW, size, weight = 700, align = "left") {
  let s = size;
  c.font = font(weight, s);
  while (s > 16 && c.measureText(str).width > maxW) { s -= 2; c.font = font(weight, s); }
  c.textAlign = align; c.textBaseline = "middle";
  c.fillText(str, x, y, maxW);
  return Math.min(maxW, c.measureText(str).width);
}

const lin = (ctx, x0, y0, x1, y1, stops) => {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  return g;
};

/** 데스크 빛줄·NEWS 글씨 색: 뉴스룸 사진 분위기에 맞춘다(내 사진이면 파랑) */
const DESK_LINE = { gold: "#ffa94d", blue: "#3aa0ff", neon: "#ff4fa3" };

/** 아나운서 앞 데스크(허리 아래를 가린다). 화면 아래 약 1/9 만 */
export function drawDesk(ctx, id) {
  const th = { line: DESK_LINE[id] || DESK_LINE.blue };
  const x0 = 70, x1 = W - 70, top = 640;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x0, top + 12); ctx.quadraticCurveTo(W / 2, top - 20, x1, top + 12);
  ctx.lineTo(x1 - 6, top + 24); ctx.quadraticCurveTo(W / 2, top + 2, x0 + 6, top + 24); ctx.closePath();
  ctx.fillStyle = lin(ctx, 0, top - 16, 0, top + 24, ["#f4f8ff", "#b9cbe6"]); ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = 20; ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.beginPath();
  ctx.moveTo(x0 + 6, top + 24); ctx.quadraticCurveTo(W / 2, top + 2, x1 - 6, top + 24);
  ctx.lineTo(x1 - 24, H); ctx.lineTo(x0 + 24, H); ctx.closePath();
  ctx.fillStyle = lin(ctx, x0, 0, x1, 0, ["#e9f0fb", "#9fb6d8", "#e9f0fb"]); ctx.fill();
  ctx.strokeStyle = th.line; ctx.lineWidth = 4; ctx.shadowColor = th.line; ctx.shadowBlur = 14;
  ctx.beginPath(); ctx.moveTo(x0 + 20, top + 42); ctx.quadraticCurveTo(W / 2, top + 18, x1 - 20, top + 42); ctx.stroke();
  ctx.shadowColor = "transparent";
  ctx.save(); ctx.translate(W / 2 + 330, top + 62); ctx.transform(1, 0, -0.18, 1, 0, 0);
  ctx.fillStyle = th.line; ctx.font = font(900, 30); ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.shadowColor = th.line; ctx.shadowBlur = 12; ctx.fillText("NEWS", 0, 0); ctx.restore();
  ctx.restore();
}

/* ───── 기본 배경 6가지: 선생님이 만든 사진(site/img) ─────
   crop: 사진에서 쓸 부분(x, y, 너비, 높이). 16:9 로 맞추고, 오른쪽 아래 표시와 학교 사진 위아래 검은 띠가 나오지 않게 자른다 */
const FULL = [0, 0, 1800, 1012];
const PHOTOS = {
  studio: {
    gold: { src: "img/studio-gold.webp", crop: FULL },
    blue: { src: "img/studio-blue.webp", crop: FULL },
    neon: { src: "img/studio-neon.webp", crop: FULL },
  },
  street: {
    school: { src: "img/street-school.webp", crop: [0, 20, 1770, 995] },
    road: { src: "img/street-road.webp", crop: FULL },
    park: { src: "img/street-park.webp", crop: FULL },
    // 선생님이 올릴 사진: site/img/bg-<id>.webp (가로 16:9 권장). 크기를 모르므로 화면에 꽉 차게 가운데를 쓴다(crop 없음)
    ...Object.fromEntries(BACKGROUNDS.street.slice(3).map((b) => [b.id, { src: `img/bg-${b.id}.webp`, crop: null }])),
  },
};
const loaded = {};
/** 배경 사진 6장을 불러 둔다. 못 불러온 사진은 회색으로 그린다(앱은 계속 열린다) */
export function loadPhotos() {
  return Promise.all(Object.entries(PHOTOS).flatMap(([scene, list]) => Object.entries(list).map(async ([id, p]) => {
    const img = new Image(), key = `${scene}:${id}`;
    img.onload = () => { loaded[key] = img; };   // 늦게 도착해도 그때부터 쓴다
    img.src = p.src;
    // 사진 하나가 오래 걸려도 앱이 "불러오는 중"에 멈추지 않게 5초까지만 기다린다(그동안은 회색)
    const late = new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 5000));
    try { await Promise.race([img.decode(), late]); loaded[key] = img; } catch { console.warn("사진을 아직 불러오지 못했어요:", p.src); }
  })));
}
/** 사진이 아직 없는 배경: 부드러운 색 + 장면 이름(사진을 넣으면 바뀐다) */
const TINTS = ["#3d6fb6", "#2f8f83", "#7a5bb5", "#b5643d", "#3f8a4a", "#a2475e"];
function placeholder(ctx, scene, id) {
  const all = [...(BACKGROUNDS[scene] || []), ...BACKGROUNDS.street, ...BACKGROUNDS.studio];
  const label = all.find((b) => b.id === id)?.label || "";
  const i = Math.max(0, BACKGROUNDS.street.findIndex((b) => b.id === id));
  ctx.fillStyle = gradient(ctx, 0, H, TINTS[i % TINTS.length], "#10172a"); ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.globalAlpha = 0.18; ctx.fillStyle = "#fff"; fit(ctx, label, W / 2, H / 2 - 60, 1100, 150, 900, "center"); ctx.restore();
}
/** 장면의 기본 배경 사진. 모르는 id 면 그 장면의 첫 사진 */
export function drawBackground(ctx, scene, id) {
  // 그 종류의 사진에서 찾고, 없으면 다른 종류에서(직접 만든 장면은 6가지 모두 쓴다), 그래도 없으면 그 종류의 첫 사진
  const home = Object.hasOwn(PHOTOS, scene) ? scene : "studio";
  const from = [home, ...Object.keys(PHOTOS)].find((k) => Object.hasOwn(PHOTOS[k], String(id))) || home;
  const key = Object.hasOwn(PHOTOS[from], String(id)) ? id : Object.keys(PHOTOS[from])[0];
  const img = loaded[`${from}:${key}`], crop = PHOTOS[from][key].crop;
  if (!img) { placeholder(ctx, from, key); return; }
  if (!crop) { drawCover(ctx, img); return; }
  const [sx, sy, sw, sh] = crop;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
}

/* ───── 글자 띠 ───── */
/** 뉴스 자막: 왼쪽 색 칸 + 흰 띠. 글이 없으면 그리지 않는다 */
/** 방송 자막 윗줄(꼬리표 위쪽). 이름표는 이보다 위에 놓는다 */
export const CAPTION_Y = 590;

/** 방송 자막. type: 장면 종류("studio" 뉴스룸 / "street" 인터뷰). at = [x, y] 를 주면 그 자리(끌어서 옮긴 자리)에.
 *  그린 상자 { x, y, w, h } 를 돌려준다(자막이 없으면 null) */
export function drawCaption(ctx, type, caption, at = null) {
  const str = String(caption || "").trim();
  if (!str) return null;
  const w = Math.round((W - 120) * 0.6), h = 110;   // 띠 길이: 화면 폭(양옆 60 빼고)의 60%. 긴 자막은 글자가 줄어든다
  let x = 60, y = CAPTION_Y;
  if (at) { x = Math.max(0, Math.min(W - w, at[0])); y = Math.max(0, Math.min(H - h, at[1])); }
  ctx.save();
  const label = type === "street" ? "현장" : "뉴스";
  ctx.font = font(800, 26);
  const lw = ctx.measureText(label).width + 36;
  rect(ctx, type === "street" ? "rgba(196,24,48,.96)" : "rgba(16,49,107,.96)", x, y, lw, 38);
  ctx.fillStyle = "#fff"; fit(ctx, label, x + lw / 2, y + 20, lw - 16, 26, 800, "center");
  rect(ctx, "rgba(255,255,255,.9)", x, y + 38, w, 72);
  ctx.fillStyle = "#111"; fit(ctx, str, x + 28, y + 75, w - 56, 42, 800);
  ctx.restore();
  return { x, y, w, h };
}

/** 이름표 높이: 이름 칸 54 + 역할 띠 34 */
export const TAG_H = (withRole = true) => (withRole ? 88 : 54);

/** 이름표. at = [x, y] 를 주면 그 자리(학생이 끌어서 옮긴 자리)에. 그린 상자 { x, y, w, h } 를 돌려준다 */
export function drawNameTag(ctx, role, name, side, y, at = null) {
  ctx.save();
  const top = name || role, sub = name ? role : "";   // 이름을 안 적었으면 역할만 큰 칸에
  ctx.font = font(900, 36);
  const nw = Math.min(420, ctx.measureText(top).width + 48);
  ctx.font = font(700, 22);
  const sw = sub ? Math.min(420, ctx.measureText(sub).width + 36) : 0;
  const w = Math.max(nw, sw), h = TAG_H(!!sub);
  let x = side === "right" ? W - 80 - w : 80;
  if (at) { x = Math.max(0, Math.min(W - w, at[0])); y = Math.max(0, Math.min(H - h, at[1])); }
  const nx = side === "right" && !at ? x + w - nw : x;   // 오른쪽 이름표는 오른쪽 끝을 맞춘다
  const g = ctx.createLinearGradient(0, y, 0, y + 54);
  g.addColorStop(0, "#ffffff"); g.addColorStop(1, "#dbe8f8");
  rect(ctx, g, nx, y, nw, 54);
  rect(ctx, "#1f5fbf", nx, y, nw, 4);
  ctx.fillStyle = "#0b2a6b"; fit(ctx, top, nx + nw / 2, y + 30, nw - 32, 36, 900, "center");
  if (sub) {
    rect(ctx, "rgba(16,49,107,.92)", x, y + 54, w, 34);
    ctx.fillStyle = "#fff"; fit(ctx, sub, x + w / 2, y + 72, w - 24, 22, 700, "center");
  }
  ctx.restore();
  return { x, y, w, h };
}

/** 오른쪽 위 방송 이름 */
/** at = [x, y](왼쪽 위)를 주면 그 자리(끌어서 옮긴 자리)에. 그린 상자 { x, y, w, h } 를 돌려준다 */
export function drawShowName(ctx, show, at = null) {
  const str = show || "우리 반 뉴스", h = 52;
  ctx.save();
  ctx.font = font(900, 40);
  const w = Math.min(440, ctx.measureText(str).width);
  let x = W - 44 - w, y = 82 - h / 2;
  if (at) { x = Math.max(0, Math.min(W - w, at[0])); y = Math.max(0, Math.min(H - h, at[1])); }
  ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = 10;
  ctx.fillStyle = "#fff"; fit(ctx, str, x + w, y + h / 2, 440, 40, 900, "right");
  ctx.restore();
  return { x, y, w, h };
}

/** 학생이 고른 사진을 화면에 꽉 차게(넘치는 곳은 잘라서) 그린다 */
export function drawCover(ctx, img) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const k = Math.max(W / iw, H / ih), sw = W / k, sh = H / k;
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, W, H);
}

/* ───── 시작·끝 화면(합치기에서 쓴다) ───── */
function card(ctx) { ctx.fillStyle = gradient(ctx, 0, H, "#10316b", "#030a1c"); ctx.fillRect(0, 0, W, H); ctx.fillStyle = "#fff"; }

export function drawTitleCard(ctx, state, p) {
  card(ctx);
  ctx.globalAlpha = Math.min(1, 0.2 + p * 3);
  fit(ctx, state.show || "우리 반 뉴스", W / 2, 320, 1100, 110, 900, "center");
  rect(ctx, "#0a84ff", W / 2 - 160, 408, 320, 8);
  ctx.fillStyle = "#cfe0ff"; fit(ctx, "NEWS", W / 2, 468, 600, 44, 800, "center");
  ctx.globalAlpha = 1;
}

export function drawEndCard(ctx, state) {
  card(ctx);
  fit(ctx, "함께한 사람들", W / 2, 130, 900, 58, 900, "center");
  // 모든 장면의 이름을 역할별로 모아서(같은 이름은 한 번만): 아나운서·기자·시민·카메라맨
  const list = credits(state.scenes), gap = Math.min(62, 360 / Math.max(1, list.length));   // 줄이 많으면 촘촘하게
  list.forEach(([role, name], i) => {
      ctx.fillStyle = "#9fc4ff"; fit(ctx, role, W / 2 - 30, 228 + i * gap, 300, 32, 700, "right");
      ctx.fillStyle = "#fff"; fit(ctx, name, W / 2 + 30, 228 + i * gap, 560, 36, 800);
    });
  ctx.fillStyle = "#cfe0ff"; fit(ctx, "시청해 주셔서 고맙습니다", W / 2, 626, 900, 36, 700, "center");
}
