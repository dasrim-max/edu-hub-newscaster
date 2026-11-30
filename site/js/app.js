// 화면 흐름: 1 역할 정하기 → 2 촬영(장면 2개) → 3 완성(합치기·저장).
// 영상·사진·입력한 글은 서버에 올리지 않고 이 태블릿에만 둔다(공통 local 모듈). 입력한 글은 textContent·캔버스로만 쓴다.
import { local } from "/shared/local.js";
import { ask, openModal, emptyBox } from "/shared/dialog.js";
import { APP_SLUG, SCENES, BACKGROUNDS, ROLES, MAX_CLIP_SEC, defaultState, cleanState, cleanFileName, baseName, qualityOf } from "./data.js";
import { W, H, drawBackground, drawCover, drawDesk, drawTitleCard, loadPhotos } from "./art.js";
import { drawStage } from "./stage.js";
import { Camera, Cutout } from "./camera.js";
import { ClipRecorder, mergeClips, canRecord, extOf, downloadFile, sizeText, timeText } from "./record.js";
import { recoverFromCrash } from "./guard.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const button = (cls, text, onclick) => { const b = el("button", cls, text); b.type = "button"; b.onclick = onclick; return b; };
const toast = (msg) => window.SSUI?.toast?.(msg, { timeout: 3500 });
/** 파일 고르기 단추(label 안에 숨은 input). onFile(file) */
function fileButton(cls, text, accept, onFile) {
  const label = el("label", cls, text), input = el("input", "nc-file");
  input.type = "file"; input.accept = accept;
  input.onchange = () => { const f = input.files?.[0]; input.value = ""; if (f) onFile(f); };
  label.append(input);
  return label;
}

const CAM_ERR = {
  denied: "카메라가 막혀 있어요. 주소창 왼쪽 자물쇠를 눌러 카메라와 마이크를 '허용'으로 바꾼 뒤 새로 고침해 주세요.",
  no_camera: "카메라를 찾지 못했어요. 카메라가 있는 태블릿에서 열어 주세요.",
  busy: "다른 앱이 카메라를 쓰고 있어요. 그 앱을 닫고 '카메라 다시 켜기'를 눌러 주세요.",
  no_media: "이 브라우저는 카메라를 쓸 수 없어요. 크롬이나 삼성 인터넷 최신 버전으로 열어 주세요.",
  other: "카메라를 켜지 못했어요. '카메라 다시 켜기'를 눌러 주세요.",
};

/**
 * @param {object} ctx
 * @param {"teacher"|"student"|"guest"} ctx.role
 * @param {() => void} [ctx.invite]     쌤허브 교사: 공통 학생 초대 창
 * @param {() => void} [ctx.keepAlive]  녹화·합치기 중 자동 로그아웃 미루기(학생)
 */
export async function startApp(ctx = {}) {
  const store = local(APP_SLUG);
  const keepAlive = () => { try { ctx.keepAlive?.(); } catch { /* 무시 */ } };
  let st = cleanState(store.get("state"));
  const save = () => store.set("state", st);
  await loadPhotos();   // 기본 배경 사진 6장(고르기 칸 그림에도 쓴다)
  const clips = { studio: null, street: null };
  const myPhotos = { studio: null, street: null };   // 학생이 고른 배경 사진
  for (const s of SCENES) {
    const c = await store.blobs.get(`clip:${s.id}`);
    if (c?.blob) clips[s.id] = c;
    const p = await store.blobs.get(`photo:${s.id}`);
    if (p instanceof Blob) myPhotos[s.id] = await loadImage(p).catch(() => null);
  }

  const camera = new Camera(), cutout = new Cutout();
  const stage = $("[data-nc-stage]"), stageCtx = stage.getContext("2d");
  let view = "ready", scene = "studio";
  let recorder = null, recTimer = 0, counting = 0, merging = null, final = null, finalUrl = null, opening = false;
  let outQuality = null;   // 완성 영상 화질(처음에는 촬영 화질과 같게)
  const busy = () => !!(recorder || counting || merging);
  // 촬영 화질: 촬영 화면·장면 녹화 크기와 배경 지우기 그림 크기
  const applyQuality = () => { const h = qualityOf(st.quality).h; stage.width = Math.round((h * 16) / 9); stage.height = h; cutout.maxH = h; };
  applyQuality();

  /* ───── 1. 역할 정하기 ───── */
  const showInput = $("[data-nc-show]");
  showInput.oninput = () => { st.show = showInput.value; final = null; save(); };
  const roleInputs = ROLES.map((r) => {
    const field = el("label", "nc-field");
    const label = el("span", "ss-label", r.label);
    label.append(el("small", "nc-note", ` ${r.note}`));
    const input = el("input", "ss-input ss-input--lg");
    input.maxLength = 20; input.autocomplete = "off"; input.placeholder = r.optional ? "비우면 안 나와요" : `${r.label} 이름`;
    input.oninput = () => { st.roles[r.id] = input.value; final = null; save(); };
    field.append(label, input);
    $("[data-nc-roles]").append(field);
    return [r.id, input];
  });
  const fillInputs = () => { showInput.value = st.show; for (const [id, input] of roleInputs) input.value = st.roles[id]; };

  /* ───── 화면 이동 ───── */
  function go(v) {
    if (busy()) return;
    view = v;
    $$("[data-view]").forEach((s) => { s.hidden = s.dataset.view !== v; });
    $$(".nc-step[data-go]").forEach((b) => { if (b.dataset.go === v) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); });
    if (v === "shoot") enterShoot(); else camera.close();
    if (v === "finish") paintFinish();
    $(".nc-main").scrollTo({ top: 0 });
  }
  $$("[data-go]").forEach((b) => { b.onclick = () => go(b.dataset.go); });

  /* ───── 2. 촬영 ───── */
  function loadCutout() {
    if (!st.scenes[scene].useBg || cutout.state === "ready" || cutout.state === "loading") return;
    cutout.load().then(paintShoot);
    paintShoot();
  }
  // 인터뷰(두 사람 이상)와 '그대로 녹화'는 16:9, 아나운서 한 명을 배경에 세울 때는 4:3(머리가 덜 잘림)
  const wantWide = () => scene === "street" || !st.scenes[scene].useBg;

  async function openCamera() {
    if (opening) return;
    opening = true;
    $("[data-nc-cam-msg]").hidden = true;
    try {
      await camera.open(st.facing, wantWide(), qualityOf(st.quality).h);
      // 켜는 동안 다른 화면으로 갔으면 끈다
      if (view !== "shoot") camera.close();
      else {
        $("[data-nc-mic-note]").hidden = camera.hasMic;
        startMicMeter();
        $("[data-nc-facing-set]").hidden = camera.cameraCount === 1;   // 카메라가 하나뿐인 기기는 고르기 칸을 숨긴다
      }
    } catch (e) {
      $("[data-nc-cam-text]").textContent = CAM_ERR[e.kind] || CAM_ERR.other;
      $("[data-nc-cam-msg]").hidden = false;
    }
    opening = false;
    paintShoot();
    if (view === "shoot" && camera.stream && camera.wide !== wantWide()) openCamera();
  }
  function enterShoot() {
    paintShoot();
    loadCutout();
    if (!camera.stream) openCamera();
  }
  /** 장면·배경을 바꾼 뒤: 필요한 카메라 비율이 달라졌으면 다시 켠다 */
  function changed() {
    final = null; save(); paintShoot(); loadCutout();
    if (camera.stream && camera.wide !== wantWide()) openCamera();
  }
  $("[data-nc-cam-retry]").onclick = openCamera;
  $$("[data-nc-usebg]").forEach((b) => { b.onclick = () => { st.scenes[scene].useBg = b.dataset.ncUsebg === "on"; changed(); }; });
  $$("[data-nc-desk]").forEach((b) => { b.onclick = () => { st.scenes.studio.desk = b.dataset.ncDesk === "on"; save(); paintShoot(); }; });
  $$("[data-nc-facing]").forEach((b) => {
    b.onclick = () => {
      if (st.facing === b.dataset.ncFacing && camera.stream) return;
      st.facing = b.dataset.ncFacing; save(); paintShoot(); openCamera();
    };
  });
  // 화질: 촬영 화면 크기·카메라 해상도·녹화 화질이 함께 바뀐다(이미 찍은 장면은 그대로)
  $$("[data-nc-quality]").forEach((b) => {
    b.onclick = () => {
      if (busy() || st.quality === b.dataset.ncQuality) return;
      st.quality = b.dataset.ncQuality; outQuality = null; save();
      applyQuality(); paintShoot();
      if (camera.stream) openCamera();
    };
  });
  $$("[data-nc-pos]").forEach((b) => { b.onclick = () => { st.scenes[scene].pos = b.dataset.ncPos; save(); paintShoot(); }; });
  $$("[data-nc-size]").forEach((b) => { b.onclick = () => { st.scenes[scene].size = b.dataset.ncSize; save(); paintShoot(); }; });

  // 마이크 소리 막대: 카메라와 함께 켠 마이크 소리 크기(녹음되는지 바로 확인)
  let micCtx = null, micAn = null, micBuf = null, micTrack = null, micLevel = 0;
  function startMicMeter() {
    const box = $("[data-nc-mic]");
    if (!camera.audio || camera.audio.readyState !== "live") { box.hidden = true; micAn = null; return; }
    box.hidden = false;
    if (micTrack === camera.audio && micAn) return;
    try {
      micCtx = micCtx || new (window.AudioContext || window.webkitAudioContext)();
      micCtx.resume?.().catch(() => {});
      const src = micCtx.createMediaStreamSource(new MediaStream([camera.audio]));
      micAn = micCtx.createAnalyser(); micAn.fftSize = 512; src.connect(micAn);
      micBuf = new Float32Array(micAn.fftSize); micTrack = camera.audio;
    } catch { box.hidden = true; micAn = null; }
  }
  function paintMic() {
    if (!micAn) return;
    if (micCtx.state === "suspended") micCtx.resume?.().catch(() => {});
    micAn.getFloatTimeDomainData(micBuf);
    let sum = 0; for (let i = 0; i < micBuf.length; i++) sum += micBuf[i] * micBuf[i];
    micLevel = Math.max(Math.min(1, Math.sqrt(sum / micBuf.length) * 5), micLevel * 0.85);   // 천천히 내려가게
    $("[data-nc-mic-level]").value = micLevel;
  }
  const capInput = $("[data-nc-caption]");
  capInput.oninput = () => { st.scenes[scene].caption = capInput.value; save(); };

  // 배경 고르기 칸: 기본 3가지 + 내 사진(고른 뒤에만)
  const thumb = (sceneId, id, draw) => {
    const c = el("canvas"); c.width = 192; c.height = 108;
    const cx = c.getContext("2d"); cx.scale(192 / W, 108 / H); draw(cx);
    if (sceneId === "studio" && st.scenes.studio.desk) drawDesk(cx, id === "photo" ? "blue" : id);   // 데스크를 쓰면 고르기 칸에도 보여 준다
    return c;
  };
  function bgCards() {
    const set = st.scenes[scene], locked = !!(recorder || counting);
    const list = BACKGROUNDS[scene].map((bg) => ({ id: bg.id, label: bg.label, draw: (cx) => drawBackground(cx, scene, bg.id) }));
    if (myPhotos[scene]) list.push({ id: "photo", label: "내 사진", draw: (cx) => drawCover(cx, myPhotos[scene]) });
    return list.map((bg) => {
      const b = button("nc-card", null, () => { st.scenes[scene].bg = bg.id; changed(); });
      b.append(thumb(scene, bg.id, bg.draw), el("span", null, bg.label));
      b.disabled = locked;
      b.setAttribute("aria-pressed", String(bg.id === set.bg));
      return b;
    });
  }
  // 내 사진에서 고르기: 긴 쪽 1920px 로 줄여 이 태블릿에만 저장
  $("[data-nc-photo-slot]").replaceChildren(fileButton("ss-btn nc-photo-btn", "내 사진에서 고르기", "image/*", async (f) => {
    if (!/^image\//.test(f.type)) { toast("사진 파일만 고를 수 있어요."); return; }
    try {
      const small = await shrinkImage(f, 1920);
      myPhotos[scene] = await loadImage(small);
      await store.blobs.put(`photo:${scene}`, small);
      st.scenes[scene].bg = "photo"; st.scenes[scene].useBg = true;
      changed();
      toast("사진을 배경으로 넣었어요.");
    } catch { toast("사진을 열지 못했어요. 다른 사진을 골라 주세요."); }
  }));

  function paintShoot() {
    const set = st.scenes[scene], info = SCENES.find((s) => s.id === scene), locked = !!(recorder || counting);
    $("[data-nc-scenes]").replaceChildren(...SCENES.map((s) => {
      const b = button("nc-scene", null, () => { scene = s.id; changed(); });
      b.setAttribute("aria-pressed", String(s.id === scene));
      b.disabled = locked;
      b.append(el("b", null, `장면 ${s.no} ${s.label}`), el("small", null, clips[s.id] ? `찍었어요 ${timeText(clips[s.id].duration)}` : "아직 안 찍었어요"));
      return b;
    }));
    $("[data-nc-hint]").textContent = info.hint;
    $$("[data-nc-usebg]").forEach((b) => { b.disabled = locked; b.setAttribute("aria-pressed", String((b.dataset.ncUsebg === "on") === set.useBg)); });
    $$("[data-nc-facing]").forEach((b) => { b.disabled = locked; b.setAttribute("aria-pressed", String(b.dataset.ncFacing === st.facing)); });
    $$("[data-nc-quality]").forEach((b) => { b.disabled = locked; b.setAttribute("aria-pressed", String(b.dataset.ncQuality === st.quality)); });
    $("[data-nc-quality-note]").hidden = st.quality !== "high";
    $$("[data-nc-pos]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ncPos === set.pos)));
    $$("[data-nc-size]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ncSize === set.size)));
    $$("[data-nc-lookset]").forEach((r) => { r.hidden = !set.useBg; });   // 서 있는 곳·크기는 배경 사용일 때만
    // 앵커 데스크: 장면 1 뉴스룸에서 배경 사용일 때만
    $("[data-nc-deskset]").hidden = !(scene === "studio" && set.useBg);
    $$("[data-nc-desk]").forEach((b) => { b.disabled = locked; b.setAttribute("aria-pressed", String((b.dataset.ncDesk === "on") === !!st.scenes.studio.desk)); });
    $("[data-nc-bgs]").replaceChildren(...bgCards());
    $("[data-nc-bgset]").hidden = !set.useBg;
    if (document.activeElement !== capInput) capInput.value = set.caption;
    const state = $("[data-nc-cut-state]");
    state.hidden = !(set.useBg && (cutout.state === "loading" || cutout.state === "error"));
    state.textContent = cutout.state === "loading" ? "배경 준비 중…" : "배경을 준비하지 못했어요. 인터넷을 확인하거나 '배경 미사용'으로 찍어요.";
    const rec = $("[data-nc-record]");
    // 배경 사용인데 아직 준비가 안 됐으면 녹화를 막는다(배경 없는 영상이 찍히지 않게)
    rec.disabled = !recorder && !counting && !(canRecord() && camera.ready && (!set.useBg || cutout.state === "ready"));
    rec.textContent = recorder ? "녹화 멈추기" : counting ? "그만하기" : clips[scene] ? "다시 찍기" : "녹화 시작";
    $("[data-nc-play]").hidden = !clips[scene] || locked;
    $("[data-nc-play]").textContent = `▶ 장면 ${info.no} 보기`;
    $("[data-nc-save-clip]").hidden = !clips[scene] || locked;
    $$(".nc-step, .nc-foot button, .nc-photo-btn").forEach((b) => { b.disabled = busy(); });
  }

  (function loop(last) {
    requestAnimationFrame((now) => {
      if (view !== "shoot" || now - last < 31) return loop(last);
      drawStage(stageCtx, { scene, state: st, camera, cutout, myPhotos });
      paintMic();
      loop(now);
    });
  })(0);

  /* ───── 녹화 ───── */
  function stopCount() { clearInterval(counting); counting = 0; $("[data-nc-count]").hidden = true; }
  function countdown() {
    if (!canRecord()) { toast("이 브라우저는 녹화를 할 수 없어요. 크롬 최신 버전으로 열어 주세요."); return; }
    try { $(".nc-frame").scrollIntoView({ block: "start", behavior: "smooth" }); } catch { /* 오래된 브라우저 */ }
    const box = $("[data-nc-count]");
    let n = 3;
    box.textContent = String(n); box.hidden = false;
    counting = setInterval(() => {
      n -= 1;
      if (n > 0) { box.textContent = String(n); return; }
      stopCount(); startRec();
    }, 1000);
    paintShoot();
  }
  function startRec() {
    try {
      recorder = new ClipRecorder(stage, camera.audio, qualityOf(st.quality).clip);
      recorder.start();
    } catch (e) {
      console.warn(e); recorder = null; toast("녹화를 시작하지 못했어요. 다시 눌러 주세요."); paintShoot(); return;
    }
    const badge = $("[data-nc-rec]");
    badge.hidden = false; badge.textContent = "녹화 중 0:00";
    let alive = 0;
    recTimer = setInterval(() => {
      const sec = recorder?.seconds || 0;
      badge.textContent = `녹화 중 ${timeText(sec)} / ${timeText(MAX_CLIP_SEC)}`;
      if (sec - alive > 20) { alive = sec; keepAlive(); }
      if (sec >= MAX_CLIP_SEC) stopRec();
    }, 250);
    paintShoot();
  }
  let stopping = false;
  async function stopRec() {
    if (!recorder || stopping) return;
    stopping = true;
    clearInterval(recTimer);
    $("[data-nc-rec]").hidden = true;
    const which = scene;
    let clip = null;
    try { clip = await recorder.stop(); } catch (e) { console.warn(e); }
    recorder = null; stopping = false;
    if (clip?.blob?.size) {
      clips[which] = clip; final = null;
      const kept = await store.blobs.put(`clip:${which}`, clip);
      const next = SCENES.find((s) => !clips[s.id]);
      toast(!kept ? "장면을 찍었어요. 이 태블릿에 임시 저장이 안 되니 '장면 저장'을 꼭 눌러요."
        : next ? `장면을 찍었어요. 다음은 장면 ${next.no} ${next.label}!` : "모든 장면을 찍었어요. '다음: 완성'을 눌러요.");
    } else toast("녹화가 저장되지 않았어요. 다시 찍어 주세요.");
    paintShoot();
  }
  async function retake(id) {
    if (busy()) return;
    if (clips[id] && !(await ask({ title: "다시 찍을까요?", text: "먼저 찍은 이 장면은 지워져요. 남기려면 '장면 저장'을 먼저 눌러요.", ok: "다시 찍기", danger: true, large: true }))) return;
    scene = id;
    if (view !== "shoot") go("shoot");
    changed();
    // 카메라가 아직 안 켜졌으면(다른 화면에서 왔을 때) 켜진 뒤 학생이 '녹화 시작'을 누른다
    if (camera.ready) countdown(); else toast("카메라가 켜지면 '녹화 시작'을 눌러요.");
  }
  $("[data-nc-record]").onclick = () => {
    if (recorder) return stopRec();
    if (counting) { stopCount(); return paintShoot(); }
    retake(scene);
  };

  /* ───── 장면 보기 · 저장 · 불러오기 ───── */
  function openClip(id) {
    const c = clips[id], s = SCENES.find((x) => x.id === id);
    if (!c) return;
    const url = URL.createObjectURL(c.blob);
    const video = el("video", "nc-video"); video.controls = true; video.playsInline = true; video.src = url;
    const again = button("ss-btn ss-btn--danger", "다시 찍기", () => { m.close(); retake(id); });
    const keep = button("ss-btn ss-btn--main", "이 장면 저장", () => { m.close(); saveClip(id); });
    const m = openModal({ title: `장면 ${s.no} ${s.label}${c.loaded ? " (불러온 영상)" : ""}`, body: video, foot: [again, keep], wide: true, large: true, onClose: () => { video.pause(); URL.revokeObjectURL(url); } });
    video.play().catch(() => {});
  }
  function askSave(blob, base) {
    const ext = extOf(blob.type);
    const input = el("input", "ss-input ss-input--lg"); input.value = base; input.maxLength = 60; input.autocomplete = "off";
    const field = el("label", "nc-field");
    field.append(el("span", "ss-label", `파일 이름 (.${ext})`), input, el("small", "nc-note", "그대로 저장해도 돼요. 갤러리(또는 내 파일 › 다운로드)에 저장돼요."));
    const ok = button("ss-btn ss-btn--main", "태블릿에 저장", () => {
      downloadFile(blob, `${cleanFileName(input.value) || base}.${ext}`);
      m.close();
      toast("저장했어요. 갤러리나 '내 파일 > 다운로드'에서 볼 수 있어요.");
    });
    input.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) ok.click(); };
    const m = openModal({ title: "파일 이름 정하기", body: field, foot: [ok], large: true });
    setTimeout(() => { try { input.focus(); input.select(); } catch { /* 무시 */ } }, 60);
  }
  function saveClip(id) {
    const s = SCENES.find((x) => x.id === id);
    if (clips[id]) askSave(clips[id].blob, baseName(st.show, `장면${s.no}_${s.label.replace(/\s+/g, "")}`));
  }
  /** 저장해 둔 장면 영상을 그 장면 자리에 넣는다(다른 날·다른 태블릿에서 찍은 것도) */
  async function loadClip(id, file) {
    if (!/^video\//.test(file.type) && !/\.(mp4|webm|mov|m4v)$/i.test(file.name)) { toast("동영상 파일만 불러올 수 있어요."); return; }
    toast("영상을 불러오는 중이에요…");
    const duration = await videoDuration(file);
    if (!duration) { toast("이 영상을 열지 못했어요. 이 앱에서 저장한 mp4·webm 영상을 골라 주세요."); return; }
    clips[id] = { blob: file, duration, mime: file.type, loaded: true, hasAudio: true };
    await store.blobs.put(`clip:${id}`, clips[id]);
    final = null;
    paintFinish(); paintShoot();
    toast("장면에 영상을 넣었어요.");
  }
  $("[data-nc-play]").onclick = () => openClip(scene);
  $("[data-nc-save-clip]").onclick = () => saveClip(scene);

  /* ───── 3. 완성 ───── */
  const mergeCanvas = $("[data-nc-merge-canvas]"), finalVideo = $("[data-nc-final]");
  const usedClips = () => SCENES.filter((s) => clips[s.id]).map((s) => clips[s.id]);
  function paintFinish() {
    const rows = SCENES.map((s) => {
      const c = clips[s.id], row = el("div", "nc-cliprow");
      const label = el("span", "nc-cliprow__text");
      label.append(el("b", null, `${c ? "✓ " : ""}장면 ${s.no} ${s.label}`),
        el("small", null, c ? ` ${c.loaded ? "불러온 영상" : "찍은 장면"} ${timeText(c.duration)}${c.hasAudio === false ? " · 소리 없음" : ""}` : " 안 찍음 · 빠져요"));
      const play = button("ss-btn", "▶ 보기", () => openClip(s.id));
      const keep = button("ss-btn", "저장", () => saveClip(s.id));
      const load = fileButton("ss-btn", "불러오기", "video/*", (f) => loadClip(s.id, f));
      play.disabled = keep.disabled = !c || !!merging;
      if (merging) load.classList.add("is-off");
      row.append(label, play, load, keep);
      return row;
    });
    const none = !usedClips().length;
    $("[data-nc-cliplist]").replaceChildren(...rows, ...(none ? [emptyBox("아직 장면이 없어요", "'촬영'에서 찍거나, '불러오기'로 저장해 둔 장면 영상을 넣어요.")] : []));
    $("[data-nc-merge]").disabled = none || !!merging;
    const q = outQuality || st.quality;
    $$("[data-nc-q]").forEach((b) => { b.disabled = !!merging; b.setAttribute("aria-pressed", String(b.dataset.ncQ === q)); });
    $("[data-nc-q-size]").textContent = `완성 영상 1분 약 ${qualityOf(q).mbPerMin}MB`;
    $("[data-nc-download]").disabled = !final || !!merging;
    finalVideo.hidden = !final;
    mergeCanvas.hidden = !!final;
    if (!final && !merging) {
      mergeCanvas.width = W; mergeCanvas.height = H;
      drawTitleCard(mergeCanvas.getContext("2d"), st, 1);
      $("[data-nc-info]").textContent = "'장면 합치기'를 누르면 시작 화면 + 찍은 장면 + 끝 화면이 하나의 영상이 돼요.";
    }
  }
  $("[data-nc-merge]").onclick = async () => {
    const list = usedClips();
    if (!list.length || merging) return;
    // 브라우저는 누른 그 순간에만 소리를 켤 수 있어서 여기서 만든다
    const actx = new (window.AudioContext || window.webkitAudioContext)();
    actx.resume?.();
    merging = { cancelled: false };
    final = null;
    paintFinish(); paintShoot();
    $("[data-nc-merging]").hidden = false;
    let alive = Date.now();
    try {
      const out = await mergeClips({
        actx, canvas: mergeCanvas, clips: list, state: st, quality: outQuality || st.quality, signal: merging,
        onProgress: (p) => {
          $("[data-nc-progress]").value = p;
          $("[data-nc-pct]").textContent = `${Math.round(p * 100)}%`;
          if (Date.now() - alive > 20000) { alive = Date.now(); keepAlive(); }
        },
      });
      if (out?.blob?.size) {
        final = out.blob;
        if (finalUrl) URL.revokeObjectURL(finalUrl);
        finalUrl = URL.createObjectURL(final);
        finalVideo.src = finalUrl;
        const sound = out.withSound === out.clipCount ? "소리 있음" : out.withSound ? "소리 일부만" : "소리 없음";
        $("[data-nc-info]").textContent = `길이 ${timeText(out.seconds)} · 크기 ${sizeText(final.size)} · ${sound}`;
      } else if (!merging.cancelled) toast("영상을 합치지 못했어요. 화면을 켜 둔 채 다시 눌러 주세요.");
    } catch (e) {
      console.warn("merge:", e);
      toast("영상을 합치지 못했어요. 화면을 켜 둔 채 다시 눌러 주세요.");
    } finally {
      merging = null;
      actx.close?.().catch(() => {});
      $("[data-nc-merging]").hidden = true;
      paintFinish(); paintShoot();
    }
  };
  $$("[data-nc-q]").forEach((b) => { b.onclick = () => { if (merging) return; outQuality = b.dataset.ncQ; paintFinish(); }; });
  $("[data-nc-cancel]").onclick =() => { if (merging) merging.cancelled = true; };
  $("[data-nc-download]").onclick = () => { if (final) askSave(final, baseName(st.show, "완성")); };

  /* ───── 위쪽 메뉴: 학생 초대 · 새 방송 ───── */
  if (ctx.role !== "student") {
    const b = $("[data-nc-invite]");
    b.hidden = false;
    // 쌤허브 교사 창: 공통 학생 초대 창(QR·참여 코드). 단독 실행: 이 앱 주소 QR(태블릿으로 열기)
    b.onclick = () => (ctx.invite ? ctx.invite() : showQr());
  }
  $("[data-nc-new]").onclick = async () => {
    if (busy()) return;
    if (!(await ask({ title: "새 방송을 만들까요?", text: "이름·자막과 찍은 장면, 고른 사진이 이 태블릿에서 지워져요. 이미 저장한 영상 파일은 남아요.", ok: "지우고 새로 만들기", danger: true, large: true }))) return;
    st = Object.assign(defaultState(), { facing: st.facing, quality: st.quality });   // 카메라·화질은 기기 설정이라 그대로
    outQuality = null; applyQuality();
    save();
    for (const s of SCENES) {
      clips[s.id] = null; myPhotos[s.id] = null;
      await store.blobs.del(`clip:${s.id}`); await store.blobs.del(`photo:${s.id}`);
    }
    final = null; scene = "studio";
    fillInputs(); go("ready");
  };

  addEventListener("beforeunload", (e) => { if (recorder || merging) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    if (counting) { stopCount(); paintShoot(); }
    if (recorder) stopRec();
  });
  // 태블릿을 돌리면 그 방향에 맞게 카메라를 다시 켠다(녹화 중에는 그대로)
  let turn = 0;
  screen.orientation?.addEventListener?.("change", () => {
    clearTimeout(turn);
    turn = setTimeout(() => { if (view === "shoot" && camera.stream && !recorder && !counting) openCamera(); }, 400);
  });

  if (recoverFromCrash()) toast("지난번에 녹화 중 브라우저가 멈췄어요. 이번에는 다른 영상 형식으로 찍어요.");
  fillInputs();
  $("[data-nc-steps]").hidden = false;
  $("[data-nc-new]").hidden = false;
  go("ready");
}

/** 이 앱 주소(물음표 뒤는 빼고)의 QR 창. 태블릿 카메라로 비추면 이 앱이 열린다 */
async function showQr() {
  const url = location.origin + location.pathname;
  const box = el("div", "nc-qr"), addr = el("input", "ss-input ss-input--lg");
  addr.readOnly = true; addr.value = url;
  box.append(el("p", "nc-note", "QR 만드는 중…"));
  const copy = button("ss-btn", "주소 복사", async () => {
    try { await navigator.clipboard.writeText(url); toast("주소를 복사했어요."); } catch { addr.select(); }
  });
  openModal({ title: "학생 초대", body: [el("p", null, "태블릿 카메라로 QR을 비추고, 뜨는 주소를 눌러 크롬으로 열어요."), box, addr], foot: [copy], large: true });
  try {
    const { QR_URL } = await import("/shared/config.js");
    const { default: qrcode } = await import(QR_URL);
    const qr = qrcode(0, "M");
    qr.addData(url); qr.make();
    const n = qr.getModuleCount(), pad = 3, size = n + pad * 2, NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${size} ${size}`); svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "앱 주소 QR");
    const bg = document.createElementNS(NS, "rect");
    bg.setAttribute("width", size); bg.setAttribute("height", size); bg.setAttribute("fill", "#fff");
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + pad} ${r + pad}h1v1h-1z`;
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d); path.setAttribute("fill", "#000");
    svg.append(bg, path);
    box.replaceChildren(svg);
  } catch {
    box.replaceChildren(el("p", "nc-note", "QR을 만들지 못했어요. 인터넷 연결을 확인하거나, 아래 주소를 복사해 태블릿으로 보내 주세요."));
  }
}

/** 동영상 길이(초). 크롬이 만든 webm 은 길이가 파일에 안 적혀 있어 끝으로 넘겨 알아낸다. 못 열면 0 */
function videoDuration(blob) {
  return new Promise((ok) => {
    const v = document.createElement("video"), url = URL.createObjectURL(blob);
    let done = false;
    const finish = (d) => { if (done) return; done = true; v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url); ok(Number.isFinite(d) && d > 0 ? d : 0); };
    v.preload = "metadata"; v.muted = true;
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration) && v.duration > 0) return finish(v.duration);
      v.ondurationchange = () => { if (Number.isFinite(v.duration) && v.duration > 0) finish(v.duration); };
      try { v.currentTime = 1e7; } catch { finish(0); }
    };
    v.onerror = () => finish(0);
    setTimeout(() => finish(v.duration), 10000);
    v.src = url;
  });
}

function loadImage(blob) {
  return new Promise((ok, fail) => {
    const img = new Image(), url = URL.createObjectURL(blob);
    img.onload = () => ok(img);
    img.onerror = () => { URL.revokeObjectURL(url); fail(new Error("image")); };
    img.src = url;
  });
}
/** 큰 사진은 긴 쪽 max px 안으로 줄여 둔다(메모리·저장 공간 아끼기) */
async function shrinkImage(file, max) {
  const img = await loadImage(file);
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  return new Promise((ok) => c.toBlob((b) => ok(b || file), "image/jpeg", 0.88));
}
