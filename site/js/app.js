// 화면 흐름: 1 방송 설정(장면 수·순서·역할 분담) → 2 촬영(장면마다, 장면 더하기) → 3 완성(순서 다듬기·자동 컷 편집·합치기·저장).
// 장면은 스토리보드(카드)로 보여 주고, 카드를 누르면 고르기, 끌면(마우스·손가락) 순서 바꾸기.
// 영상·사진·입력한 글은 서버에 올리지 않고 이 태블릿에만 둔다(공통 local 모듈). 입력한 글은 textContent·캔버스로만 쓴다.
import { local } from "/shared/local.js";
import { ask, openModal, emptyBox } from "/shared/dialog.js";
import { APP_SLUG, SCENE_TYPES, BACKGROUNDS, CUSTOM_PRESETS, MAX_CLIP_SEC, MAX_SCENES, maxCast, onScreen, typeOf, newScene, sceneName, defaultState, cleanState, cleanFileName, baseName, qualityOf } from "./data.js";
import { W, H, drawBackground, drawCover, drawDesk, drawTitleCard, loadPhotos } from "./art.js";
import { drawStage, tagBoxes } from "./stage.js";
import { Camera, Cutout } from "./camera.js";
import { ClipRecorder, mergeClips, canRecord, extOf, downloadFile, sizeText, timeText } from "./record.js";
import { recoverFromCrash } from "./guard.js";
import { CUT_VER, findCuts, activeCuts, keptSeconds, cutEndAt } from "./cut.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const button = (cls, text, onclick) => { const b = el("button", cls, text); b.type = "button"; b.onclick = onclick; return b; };
/** 숫자 뒤 을/를: 장면 2를, 장면 3을 */
const eul = (n) => ("2459".includes(String(n).slice(-1)) ? `${n}를` : `${n}을`);
const toast = (msg) => window.SSUI?.toast?.(msg, { timeout: 3500 });
/** 파일 고르기 단추(label 안에 숨은 input). onFile(file) */
function fileButton(cls, text, accept, onFile) {
  const label = el("label", cls, text), input = el("input", "nc-file");
  input.type = "file"; input.accept = accept;
  input.onchange = () => { const f = input.files?.[0]; input.value = ""; if (f) onFile(f); };
  label.append(input);
  return label;
}

/**
 * 끌어서 순서 바꾸기(마우스·손가락 모두: 포인터 이벤트). box 안의 [data-id] 카드를 끌면 다른 카드 자리로 옮기고,
 * 놓으면 onDone(새 순서의 id 배열). 조금도 끌지 않고 떼면 onTap(id). 키보드는 Enter·스페이스가 onTap.
 */
function sortable(box, { onDone, onTap = () => {}, onMove = null, locked = () => false, axis = "x" }) {
  box.addEventListener("pointerdown", (e) => {
    const card = e.target.closest("[data-id]");
    if (!card || !box.contains(card) || e.button > 0 || e.target.closest("button, label, input")) return;
    const x0 = e.clientX, y0 = e.clientY, before = [...box.querySelectorAll("[data-id]")].map((c) => c.dataset.id);
    let dragging = false;
    // 카드를 DOM 에서 옮기면 포인터 잡기(capture)가 풀리므로, 움직임·떼기는 문서 전체에서 받는다(같은 포인터만)
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!dragging) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 10 || locked()) return;
        dragging = true; card.classList.add("is-drag");
      }
      ev.preventDefault();
      // 손가락 아래 카드의 앞(왼쪽 절반) 또는 뒤(오른쪽 절반)로 옮긴다
      for (const other of box.querySelectorAll("[data-id]")) {
        if (other === card) continue;
        const r = other.getBoundingClientRect();
        if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) continue;
        other.before(card);
        if (axis === "y" ? ev.clientY > r.top + r.height / 2 : ev.clientX > r.left + r.width / 2) other.after(card);
        break;
      }
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up);
      card.classList.remove("is-drag");
      const after = [...box.querySelectorAll("[data-id]")].map((c) => c.dataset.id);
      if (!dragging) onTap(card.dataset.id);
      else if (after.join() !== before.join()) onDone(after);
    };
    document.addEventListener("pointermove", move, { passive: false }); document.addEventListener("pointerup", up); document.addEventListener("pointercancel", up);
  });
  box.addEventListener("keydown", (e) => {
    const card = e.target.closest("[data-id]");
    if (!card || e.target.closest("button, label, input")) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onTap(card.dataset.id); }
    // 키보드로 순서 바꾸기: Ctrl + ← / →
    else if (onMove && e.ctrlKey && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) && !locked()) {
      e.preventDefault(); onMove(card.dataset.id, e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1);
    }
  });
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
  const clips = {};      // 장면 번호 → 찍은(불러온) 영상
  // 자동 컷 편집 결과: 장면 번호 → { v, ok, silent, cuts: [{ a, b, kind, on }] } (이 기기에만, 찍은 영상이 바뀌면 다시 찾는다)
  let cuts = cleanCuts(store.get("cuts"));
  const saveCuts = () => store.set("cuts", cuts);
  const myPhotos = {};   // 장면 번호 → 학생이 고른 배경 사진
  for (const s of st.scenes) await loadSceneFiles(s.id);
  async function loadSceneFiles(id) {
    const c = await store.blobs.get(`clip:${id}`);
    if (c?.blob) clips[id] = c;
    const p = await store.blobs.get(`photo:${id}`);
    if (p instanceof Blob) myPhotos[id] = await loadImage(p).catch(() => null);
  }
  async function dropSceneFiles(id) {
    delete clips[id]; delete myPhotos[id];
    if (cuts[id]) { delete cuts[id]; saveCuts(); }
    await store.blobs.del(`clip:${id}`); await store.blobs.del(`photo:${id}`);
  }

  const camera = new Camera(), cutout = new Cutout();
  const stage = $("[data-nc-stage]"), stageCtx = stage.getContext("2d");
  let view = "ready", sceneId = st.scenes[0].id;   // sceneId: 고른 장면(방송 설정·촬영·완성이 함께 쓴다)
  let recorder = null, recTimer = 0, counting = 0, merging = null, final = null, finalUrl = null, opening = false;
  let outQuality = null;   // 완성 영상 화질(처음에는 촬영 화질과 같게)
  const busy = () => !!(recorder || counting || merging);
  const cur = () => st.scenes.find((s) => s.id === sceneId) || st.scenes[0];
  const noOf = (id) => st.scenes.findIndex((s) => s.id === id) + 1;
  const titleOf = (id) => { const s = st.scenes.find((x) => x.id === id); return s ? `장면 ${noOf(id)} ${sceneName(st.scenes, s)}` : ""; };
  // 촬영 화질: 촬영 화면·장면 녹화 크기와 배경 지우기 그림 크기
  const applyQuality = () => { const h = qualityOf(st.quality).h; stage.width = Math.round((h * 16) / 9); stage.height = h; cutout.maxH = h; };
  applyQuality();

  /** 장면 그림(배경 + 뉴스룸이면 데스크). 스토리보드 카드·배경 고르기 칸에 쓴다 */
  function sceneThumb(scene, bgId = scene.bg, w = 192) {
    const c = el("canvas"), h = Math.round((w * 9) / 16); c.width = w; c.height = h;
    const cx = c.getContext("2d"); cx.scale(w / W, h / H);
    const photo = bgId === "photo" ? myPhotos[scene.id] : null;
    if (!scene.useBg && bgId === scene.bg) { cx.fillStyle = "#3a3a3c"; cx.fillRect(0, 0, W, H); }
    else if (photo) drawCover(cx, photo);
    else drawBackground(cx, scene.type, bgId === "photo" ? "" : bgId);
    if (scene.type === "studio" && scene.desk && (scene.useBg || bgId !== scene.bg)) drawDesk(cx, bgId === "photo" ? "blue" : bgId);
    return c;
  }

  /* ───── 스토리보드(방송 설정·완성 같은 모양) ───── */
  function renderBoard(mode) {
    const box = $(`[data-nc-board="${mode}"]`), locked = busy();
    const cards = st.scenes.map((s, i) => {
      const card = el("div", "nc-sb");
      card.dataset.id = s.id; card.tabIndex = 0;
      card.setAttribute("role", "listitem");
      card.setAttribute("aria-current", String(s.id === sceneId));
      const c = clips[s.id];
      const sub = mode === "setup"
        ? onScreen(s).filter(([, name]) => name).map(([role, name]) => `${role} ${name}`).join(" · ") || "역할을 나눠요"
        : c ? `${c.loaded ? "불러온 영상" : "찍었어요"} ${timeText(c.duration)}` : "안 찍음 · 빠져요";
      const shot = el("div", "nc-sb__shot");
      shot.append(sceneThumb(s, s.bg, 240), el("b", "nc-sb__no", String(i + 1)));
      card.append(shot, el("span", "nc-sb__name", sceneName(st.scenes, s)), el("small", `nc-sb__sub${mode === "finish" && !c ? " is-off" : ""}`, sub));
      card.setAttribute("aria-label", `장면 ${i + 1} ${sceneName(st.scenes, s)}, ${typeOf(s).label}. ${sub}`);
      if (locked) card.classList.add("is-locked");
      if (mode === "setup" && st.scenes.length > 1) {
        const del = button("nc-sb__del", "×", () => { if (busy()) return; sceneId = s.id; renderBoard("setup"); renderEditor(); deleteScene(); });
        del.setAttribute("aria-label", `장면 ${i + 1} ${sceneName(st.scenes, s)} 지우기`);
        del.disabled = locked;
        card.append(del);
      }
      return card;
    });
    if (mode === "setup" && st.scenes.length < MAX_SCENES) {
      const add = button("nc-sb nc-sb--add", null, addScene);
      add.append(el("b", "nc-sb__plus", "＋"), el("span", "nc-sb__name", "장면 추가"), el("small", "nc-sb__sub", `${st.scenes.length}/${MAX_SCENES}`));
      add.disabled = locked;
      cards.push(add);
    }
    box.replaceChildren(...cards);
    if (mode === "setup") paintCount();
  }
  /** 장면 수 고르기(－ N ＋): 정한 수만큼 장면을 만들어 촬영 준비를 한다 */
  function paintCount() {
    const n = st.scenes.length, locked = busy();
    $("[data-nc-count-n]").textContent = `${n}개`;
    $("[data-nc-count-dn]").disabled = locked || n <= 1;
    $("[data-nc-count-up]").disabled = locked || n >= MAX_SCENES;
  }
  // 새로 더하는 장면 종류: 뉴스룸 → 기자 인터뷰 → 뉴스룸 … 번갈아(뉴스 순서처럼). 종류는 장면 편집에서 바꾼다
  const nextType = () => (st.scenes[st.scenes.length - 1]?.type === "studio" ? "street" : "studio");
  async function setCount(n) {
    if (busy()) return;
    n = Math.max(1, Math.min(MAX_SCENES, n));
    if (n > st.scenes.length) {
      while (st.scenes.length < n) { const s = newScene(nextType()); st.scenes.push(s); sceneId = s.id; }
      final = null; save(); renderSetup(); paintShoot();
      toast(`장면 ${st.scenes.length}개로 준비했어요. 장면을 눌러 종류·이름·등장인물을 정해요.`);
      return;
    }
    // 줄일 때는 맨 뒤 장면부터 하나씩(찍은 영상·고른 사진이 있으면 묻는다)
    while (st.scenes.length > n) {
      const s = st.scenes[st.scenes.length - 1];
      if ((clips[s.id] || myPhotos[s.id]) && !(await ask({ title: `장면 ${eul(st.scenes.length)} 지울까요?`, text: `${titleOf(s.id)}: 이 장면에서 찍은 영상과 고른 사진도 이 태블릿에서 지워져요. 남기려면 먼저 '장면 저장'을 해요.`, ok: "지우기", danger: true, large: true }))) break;
      st.scenes.pop();
      await dropSceneFiles(s.id);
    }
    if (!st.scenes.some((s) => s.id === sceneId)) sceneId = st.scenes[st.scenes.length - 1].id;
    final = null; save(); renderSetup(); paintShoot();
  }
  $("[data-nc-count-dn]").onclick = () => setCount(st.scenes.length - 1);
  $("[data-nc-count-up]").onclick = () => setCount(st.scenes.length + 1);
  /** 장면 종류 바꾸기: 이름·자막·배치는 그대로, 적어 둔 사람 이름은 등장인물(역할 + 이름)로 옮겨 남긴다 */
  function changeType(s, type) {
    if (busy() || s.type === type) return;
    const fresh = newScene(type, s.id);
    Object.assign(fresh, { name: s.name, caption: s.caption, pos: s.pos, size: s.size, useBg: s.useBg, tags: s.tags || {} });
    if (s.bg === "photo") fresh.bg = "photo";
    const moved = [];
    for (const r of typeOf(s).roles) {
      const name = (s.people[r.id] || "").trim();
      if (!name) continue;
      if (r.id in fresh.people) fresh.people[r.id] = name;
      else moved.push({ role: r.label.replace(/\s*\d+$/, ""), name });
    }
    const cast = [...moved, ...s.cast.filter((c) => c.role.trim() || c.name.trim())];
    if (cast.length || type !== "custom") fresh.cast = cast.slice(0, maxCast(fresh));
    st.scenes[st.scenes.indexOf(s)] = fresh;
    sceneChanged();
  }
  /** 끌어서 바꾼 순서를 저장하고 모든 화면을 다시 그린다 */
  function reorder(ids) {
    st.scenes = ids.map((id) => st.scenes.find((s) => s.id === id)).filter(Boolean);
    final = null; save();
    renderBoard("setup"); renderEditor(); paintShoot(); paintFinish();
  }
  for (const mode of ["setup"]) {
    sortable($(`[data-nc-board="${mode}"]`), {
      locked: busy,
      onDone: reorder,
      onMove: (id, d) => { sceneId = id; moveScene(d); $(`[data-nc-board="${mode}"] [data-id="${id}"]`)?.focus(); },
      onTap: (id) => { if (busy()) return; sceneId = id; renderBoard(mode); if (mode === "setup") renderEditor(); else paintFinish(); },
    });
  }

  // 완성 ① 들어갈 장면: 줄을 위아래로 끌어 순서 바꾸기(방송 설정·촬영 순서도 함께 바뀐다)
  sortable($("[data-nc-fincards]"), {
    locked: busy, onDone: reorder,
    onMove: (id, d) => { sceneId = id; moveScene(d); $(`[data-nc-fincards] [data-id="${id}"]`)?.focus(); },
    onTap: (id) => { if (busy()) return; sceneId = id; paintFinish(); },
  });

  /* ───── 1. 방송 설정 ───── */
  const showInput = $("[data-nc-show]");
  showInput.oninput = () => { st.show = showInput.value; final = null; save(); };

  function addScene() {
    if (busy() || st.scenes.length >= MAX_SCENES) return;
    const pick = (type, preset = null) => {
      m.close();
      const s = newScene(type);
      if (preset) {
        // 미리 정한 장면: 장면 이름·배경·등장인물 역할을 채워 둔다
        s.name = preset.label; s.bg = preset.id;
        s.cast = (CUSTOM_PRESETS[preset.id] || [""]).map((role) => ({ role, name: "" }));
      }
      st.scenes.push(s); sceneId = s.id;
      added(type === "custom" ? `장면 ${eul(st.scenes.length)} 넣었어요. 아래에서 장면 이름과 등장인물을 적어요.` : `장면 ${eul(st.scenes.length)} 넣었어요. 아래에서 장면 이름과 나오는 사람을 정해요.`);
    };
    // 넣은 뒤: 촬영 화면에서 넣었으면 그 장면을 바로 찍을 수 있게 고르고, 이름·등장인물은 방송 설정에서 정한다고 알려 준다
    const added = (msg) => {
      final = null; save();
      if (view === "shoot") { changed(); toast(`장면 ${eul(st.scenes.length)} 넣었어요. 이름·등장인물은 '1 방송 설정'에서 정해요.`); }
      else { renderBoard("setup"); renderEditor(); toast(msg); }
    };
    const choices = el("div", "nc-addtype");
    for (const [type, t] of Object.entries(SCENE_TYPES)) {
      const b = button("nc-addtype__btn", null, () => (type === "custom" ? pickPreset() : pick(type)));
      const who = type === "custom" ? "장면 이름과 등장인물을 직접 적어요" : t.roles.filter((r) => !r.offscreen).map((r) => r.label).join(" · ");
      // 직접 만들기는 사진 대신 같은 크기 칸 가운데에 ＋ 만
      const shot = type === "custom" ? el("span", "nc-addtype__plus", "＋") : sceneThumb(newScene(type, "tmp"), BACKGROUNDS[type][0].id, 240);
      if (type === "custom") shot.setAttribute("aria-hidden", "true");
      b.append(shot, el("b", null, type === "custom" ? "직접 만들기" : t.label), el("small", null, who));
      choices.append(b);
    }
    let m = openModal({ title: "어떤 장면을 넣을까요?", body: choices, large: true, wide: true });   // 세 가지를 가로 한 줄로
    // 직접 만들기: 뉴스 소재가 되는 미리 정한 장면 12가지 중에서 하나를 고른다
    function pickPreset() {
      m.close();
      const grid = el("div", "nc-presets");
      for (const bg of BACKGROUNDS.custom) {
        const b = button("nc-addtype__btn nc-preset", null, () => pick("custom", bg));
        const roles = (CUSTOM_PRESETS[bg.id] || []).join(" · ");
        b.append(sceneThumb({ ...newScene("custom", "tmp"), bg: bg.id }, bg.id, 200), el("b", null, bg.label), el("small", null, roles));
        grid.append(b);
      }
      // 나만의 장면: 태블릿 사진을 골라 그 사진을 배경으로 하는 새 장면(이름·등장인물은 학생이 적는다)
      const mine = fileButton("nc-addtype__btn nc-preset nc-preset--mine", null, "image/*", async (file) => {
        if (!/^image\//.test(file.type)) { toast("사진 파일만 고를 수 있어요."); return; }
        try {
          const small = await shrinkImage(file, 1920), img = await loadImage(small);
          m.close();
          const sc = newScene("custom");
          sc.bg = "photo";
          myPhotos[sc.id] = img;
          await store.blobs.put(`photo:${sc.id}`, small);
          st.scenes.push(sc); sceneId = sc.id;
          added(`장면 ${eul(st.scenes.length)} 넣었어요. 장면 이름과 등장인물을 적어요.`);
        } catch { toast("사진을 열지 못했어요. 다른 사진을 골라 주세요."); }
      });
      const plus = el("span", "nc-addtype__plus", "＋");
      plus.setAttribute("aria-hidden", "true");
      mine.prepend(plus, el("b", null, "나만의 장면"), el("small", null, "내 사진으로 만들어요"));
      grid.append(mine);
      const back = button("ss-btn", "◀ 뒤로", () => { m.close(); addScene(); });
      m = openModal({ title: "어떤 장면을 만들까요?", body: grid, foot: [back], large: true, wide: true });
    }
  }

  /** 고른 장면 고치기(모든 장면 같은 모양): 머리 줄 = "장면 N" + 장면 이름 칸 + 순서 옮기기·지우기,
   *  아래 왼쪽 = 등장인물(역할 옆에 이름 칸), 오른쪽 = 배경 설정 */
  function renderEditor() {
    const s = cur(), box = $("[data-nc-editor]"), n = noOf(s.id), locked = busy();
    const head = el("div", "nc-editor__head");
    head.append(el("h2", "nc-sub", `장면 ${n}`));
    const edited = () => { final = null; save(); renderBoard("setup"); };
    // 역할 이름을 칸 왼쪽에 붙인 한 줄(칸을 줄여 오른쪽 배경 고르기를 넓게)
    const field = (label, input) => {
      const f = el("label", "nc-role");
      f.append(el("span", "nc-role__k", label), input);
      return f;
    };
    const textInput = (value, max, placeholder, onInput, ariaLabel) => {
      const i = el("input", "ss-input ss-input--lg");
      i.maxLength = max; i.autocomplete = "off"; i.value = value; i.placeholder = placeholder;
      if (ariaLabel) i.setAttribute("aria-label", ariaLabel);
      i.oninput = () => { onInput(i.value); edited(); };
      return i;
    };

    // 장면 이름: 머리 줄 "장면 N" 바로 옆
    const custom = s.type === "custom";
    const nameInput = textInput(s.name, 16, custom ? "장면 이름(예: 날씨 예보)" : `장면 이름(${sceneName(st.scenes, { ...s, name: "" })})`, (v) => { s.name = v; }, `장면 ${n} 이름`);
    nameInput.classList.add("nc-editor__name");
    head.append(nameInput);

    // 왼쪽: 등장인물만(모든 장면 같은 모양). 두 칸씩: 정해진 역할 → 더한 등장인물(역할 + 이름) → 카메라맨(맨 뒤)
    const people = el("div", "nc-editor__people");
    // 맨 위 한 줄: 장면 종류(뉴스룸 · 기자 인터뷰 · 직접 만든 장면): 장면 수로 만든 장면도 여기서 바꾼다
    const kind = el("div", "nc-set nc-kind"), kinds = el("div", "nc-mini");
    kinds.setAttribute("role", "group"); kinds.setAttribute("aria-label", `장면 ${n} 종류`);
    for (const [type, t] of Object.entries(SCENE_TYPES)) {
      const b = button("nc-chip", type === "custom" ? "직접 만들기" : t.label, () => changeType(s, type));
      b.setAttribute("aria-pressed", String(s.type === type));
      b.disabled = locked;
      kinds.append(b);
    }
    kind.append(el("span", "nc-set__k", "종류"), kinds);
    const castHead = el("div", "nc-editor__k");
    castHead.append(el("span", null, "등장인물"));
    people.append(castHead);
    const roles = typeOf(s).roles, camRole = roles.find((r) => r.offscreen);
    for (const r of roles.filter((x) => !x.offscreen)) {
      people.append(field(r.label, textInput(s.people[r.id] || "", 20, "이름", (v) => { s.people[r.id] = v; }, `${r.label} 이름`)));
    }
    s.cast.forEach((c, k) => {
      const row = el("div", "nc-cast__row");
      const role = textInput(c.role, 10, "역할", (v) => { c.role = v; }, `더한 등장인물 ${k + 1} 역할`);
      const who = textInput(c.name, 20, "이름", (v) => { c.name = v; }, `더한 등장인물 ${k + 1} 이름`);
      const del = button("ss-btn nc-cast__del", "×", () => {
        s.cast.splice(k, 1);
        if (custom && !s.cast.length) s.cast.push({ role: "", name: "" });   // 직접 만든 장면은 한 줄은 남긴다
        edited(); renderEditor();
      });
      del.setAttribute("aria-label", `더한 등장인물 ${k + 1} 지우기`);
      del.disabled = locked;
      row.append(role, who, del);
      people.append(row);
    });
    // 제목 옆 ＋: 등장인물 더하기(화면 이름표는 장면마다 4명까지)
    if (s.cast.length < maxCast(s)) {
      const add = button("nc-cast__add", "＋", () => { s.cast.push({ role: "", name: "" }); edited(); renderEditor(); box.querySelector(".nc-cast__row:last-of-type input")?.focus(); });
      add.setAttribute("aria-label", `등장인물 더하기 (${s.cast.length}/${maxCast(s)}명 더함)`);
      add.title = "등장인물 더하기";
      add.disabled = locked;
      castHead.append(add);
    }
    // 카메라맨은 늘 맨 아래 줄에 따로(화면 이름표에는 안 나오고 끝 화면에만)
    if (camRole) {
      const cam = field(camRole.label, textInput(s.people[camRole.id] || "", 20, "이름", (v) => { s.people[camRole.id] = v; }, `${camRole.label} 이름 (끝 화면에만 나와요)`));
      cam.classList.add("nc-role--camera");
      cam.title = "끝 화면에만 나와요";
      people.append(cam);
    }

    // 오른쪽: 배경 사용·미사용, 배경 고르기(+ 내 사진), 앵커 데스크
    const bg = el("div", "nc-editor__bg");
    const pair = (label, value, onPick, labels = ["사용", "미사용"]) => {
      const row = el("div", "nc-set"), opts = el("div", "nc-mini");
      opts.setAttribute("role", "group"); opts.setAttribute("aria-label", label);
      [true, false].forEach((v, k) => {
        const b = button("nc-chip", labels[k], () => onPick(v));
        b.setAttribute("aria-pressed", String(value === v));
        b.disabled = locked;
        opts.append(b);
      });
      row.append(el("span", "nc-set__k", label), opts);
      return row;
    };
    // 배경·데스크 고르기는 한 줄에, 왼쪽 "장면 N + 장면 이름" 줄과 같은 높이에
    const top = el("div", "nc-editor__bgrow");
    top.append(pair("배경", s.useBg, (v) => { s.useBg = v; sceneChanged(); }));
    if (s.useBg && s.type === "studio") top.append(pair("데스크", !!s.desk, (v) => { s.desk = v; sceneChanged(); }));   // 앵커 데스크는 뉴스룸만
    if (s.useBg) {
      const cards = el("div", "nc-cards");
      cards.setAttribute("role", "group"); cards.setAttribute("aria-label", "배경 고르기");
      cards.append(...bgCards());
      bg.append(cards);
    } else bg.append(el("p", "nc-note", "배경 없이 카메라 화면 그대로 찍어요. 자막은 적으면 나와요."));

    // 두 칸 두 줄: [장면 N + 이름 | 배경·데스크] / [등장인물 | 배경 고르기]
    const body = el("div", `nc-editor__grid is-${s.type}`);
    body.append(kind, head, top, people, bg);
    box.replaceChildren(body);
    fitCards();   // 그린 바로 뒤 크기를 재서 칸 수를 고른다
  }
  /** 배경 고르기 칸 수를 고른다: 왼쪽 등장인물 칸 높이 안에 들어가는 가장 큰 카드(가로 태블릿).
   *  세로·좁은 화면은 배경 칸이 아래로 가므로 기본 칸 수 */
  function fitCards() {
    // 가로 태블릿: 배경 고르기 칸 높이는 등장인물 칸과 같은 244px(CSS)로 고정. 그 안에서 사진(16:9)이 가장 덜 찌그러지는 칸 수를 고른다
    const cards = $("[data-nc-editor] .nc-editor__bg .nc-cards");
    if (!cards || view !== "ready") return;
    if (matchMedia("(max-width: 900px), (orientation: portrait)").matches) { delete cards.dataset.cols; return; }
    const n = cards.children.length, w = cards.getBoundingClientRect().width, h = cards.getBoundingClientRect().height, gap = 6;
    let best = 7, score = Infinity;
    for (let c = 3; c <= 9; c++) {
      const rows = Math.ceil(n / c), tw = (w - gap * (c - 1)) / c - 8, th = (h - gap * (rows - 1)) / rows - 34;   // 사진 칸(이름 줄 34 빼고)
      if (th < 30) continue;
      const diff = Math.abs(Math.log((tw / th) / (16 / 9)));   // 16:9 와 얼마나 다른지
      if (diff < score) { score = diff; best = c; }
    }
    cards.dataset.cols = String(best);
  }
  addEventListener("resize", () => requestAnimationFrame(fitCards));

  /** 방송 설정에서 장면의 배경을 바꾼 뒤: 스토리보드·편집 칸·촬영 화면을 다시 그린다 */
  function sceneChanged() {
    final = null; save();
    renderBoard("setup"); renderEditor(); paintShoot();
  }
  function moveScene(d) {
    const ids = st.scenes.map((s) => s.id), i = ids.indexOf(sceneId), j = i + d;
    if (busy() || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorder(ids);
  }
  async function deleteScene() {
    const s = cur();
    if (busy() || st.scenes.length <= 1) return;
    const text = clips[s.id] ? "이 장면에서 찍은 영상과 고른 사진도 이 태블릿에서 지워져요. 남기려면 먼저 '장면 저장'을 해요." : "장면과 그 장면의 역할 분담이 지워져요.";
    if (!(await ask({ title: `장면 ${eul(noOf(s.id))} 지울까요?`, text: `${titleOf(s.id)}: ${text}`, ok: "지우기", danger: true, large: true }))) return;
    const i = st.scenes.indexOf(s);
    st.scenes.splice(i, 1);
    await dropSceneFiles(s.id);
    sceneId = st.scenes[Math.min(i, st.scenes.length - 1)].id;
    final = null; save();
    renderBoard("setup"); renderEditor();
    toast("장면을 지웠어요.");
  }
  function renderSetup() { showInput.value = st.show; renderBoard("setup"); renderEditor(); }

  /* ───── 화면 이동 ───── */
  function go(v) {
    if (busy()) return;
    view = v;
    $$("[data-view]").forEach((s) => { s.hidden = s.dataset.view !== v; });
    $$(".nc-step[data-go]").forEach((b) => { if (b.dataset.go === v) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); });
    if (v === "ready") renderSetup();
    if (v === "shoot") enterShoot(); else camera.close();
    if (v === "finish") paintFinish();
    $(".nc-main").scrollTo({ top: 0 });
  }
  $$("[data-go]").forEach((b) => { b.onclick = () => go(b.dataset.go); });

  /* ───── 2. 촬영 ───── */
  function loadCutout() {
    if (!cur().useBg || cutout.state === "ready" || cutout.state === "loading") return;
    cutout.load().then(paintShoot);
    paintShoot();
  }
  // 뉴스룸(아나운서 한 명)을 배경에 세울 때만 4:3(머리가 덜 잘림), 인터뷰·직접 만든 장면(여러 명)·'그대로 녹화'는 16:9
  const wantWide = () => cur().type !== "studio" || !cur().useBg;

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
  $$("[data-nc-pos]").forEach((b) => { b.onclick = () => { cur().pos = b.dataset.ncPos; save(); paintShoot(); }; });
  $$("[data-nc-size]").forEach((b) => { b.onclick = () => { cur().size = b.dataset.ncSize; save(); paintShoot(); }; });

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
  capInput.oninput = () => { cur().caption = capInput.value; final = null; save(); };

  // 배경 고르기 칸(방송 설정의 장면 편집): 기본 사진 + 내 사진(고른 뒤에만) + "＋ 내 사진"
  function bgCards() {
    const s = cur(), locked = busy();
    const list = BACKGROUNDS[s.type].map((bg) => ({ id: bg.id, label: bg.label }));
    if (myPhotos[s.id]) list.push({ id: "photo", label: "내 사진" });
    return list.map((bg) => {
      const b = button("nc-card", null, () => {
        const sc = cur(), labels = BACKGROUNDS[sc.type].map((x) => x.label);
        // 직접 만든 장면: 장면 이름이 비었거나 배경 이름 그대로면, 고른 배경 이름을 장면 이름으로(학생이 고쳐 쓴 이름은 그대로)
        if (sc.type === "custom" && bg.id !== "photo" && (!sc.name.trim() || labels.includes(sc.name.trim()))) sc.name = bg.label;
        sc.bg = bg.id; sceneChanged();
      });
      b.append(sceneThumb({ ...s, useBg: true }, bg.id), el("span", null, bg.label));
      b.disabled = locked;
      b.setAttribute("aria-pressed", String(bg.id === s.bg));
      return b;
    }).concat((() => {
      const add = fileButton("nc-card nc-card--add", null, "image/*", pickPhoto);
      add.prepend(el("b", "nc-card__plus", "＋"), el("span", null, myPhotos[s.id] ? "다른 사진" : "내 사진"));
      if (locked) add.classList.add("is-off");
      return add;
    })());
  }
  // 내 사진에서 고르기: 긴 쪽 1920px 로 줄여 이 태블릿에만 저장(장면마다)
  async function pickPhoto(f) {
    if (!/^image\//.test(f.type)) { toast("사진 파일만 고를 수 있어요."); return; }
    try {
      const s = cur(), small = await shrinkImage(f, 1920);
      myPhotos[s.id] = await loadImage(small);
      await store.blobs.put(`photo:${s.id}`, small);
      s.bg = "photo"; s.useBg = true;
      sceneChanged();
      toast("사진을 배경으로 넣었어요.");
    } catch { toast("사진을 열지 못했어요. 다른 사진을 골라 주세요."); }
  }

  function paintShoot() {
    const set = cur(), locked = !!(recorder || counting);
    // 장면 고르기: 방송 설정 스토리보드와 같은 카드(그림 + 번호 + 이름 + 찍은 상태). 한 줄에 작게
    $("[data-nc-scenes]").replaceChildren(...st.scenes.map((s, i) => {
      const c = clips[s.id], b = button("nc-sb nc-sb--shoot", null, () => { sceneId = s.id; changed(); });
      b.setAttribute("aria-pressed", String(s.id === set.id));
      b.setAttribute("aria-current", String(s.id === set.id));
      b.setAttribute("aria-label", `장면 ${i + 1} ${sceneName(st.scenes, s)}, ${c ? `찍음 ${timeText(c.duration)}` : "안 찍음"}`);
      b.disabled = locked;
      const shot = el("div", "nc-sb__shot");
      shot.append(sceneThumb(s, s.bg, 160), el("b", "nc-sb__no", String(i + 1)));
      const txt = el("span", "nc-sb__txt");
      txt.append(el("span", "nc-sb__name", sceneName(st.scenes, s)), el("small", `nc-sb__sub${c ? " is-done" : " is-off"}`, c ? `✓ ${timeText(c.duration)}` : "안 찍음"));
      b.append(shot, txt);
      return b;
    }), ...(st.scenes.length < MAX_SCENES ? [(() => {
      // 맨 끝: 장면 더하기(촬영하다가 필요한 만큼)
      const add = button("nc-sb nc-sb--shoot nc-sb--add", null, addScene);
      add.append(el("b", "nc-sb__plus", "＋"), el("span", "nc-sb__name", "장면 추가"));
      add.setAttribute("aria-label", `장면 추가 (지금 ${st.scenes.length}개, ${MAX_SCENES}개까지)`);
      add.disabled = locked;
      return add;
    })()] : []));
    $("[data-nc-scenes]").classList.toggle("is-many", st.scenes.length > 4);
    $("[data-nc-hint]").textContent = typeOf(set).hint;
    $$("[data-nc-facing]").forEach((b) => { b.disabled = locked; b.setAttribute("aria-pressed", String(b.dataset.ncFacing === st.facing)); });
    $$("[data-nc-quality]").forEach((b) => { b.disabled = locked; b.setAttribute("aria-pressed", String(b.dataset.ncQuality === st.quality)); });
    $("[data-nc-quality-note]").hidden = st.quality !== "high";
    $$("[data-nc-pos]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ncPos === set.pos)));
    $$("[data-nc-size]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ncSize === set.size)));
    $$("[data-nc-lookset]").forEach((r) => { r.hidden = !set.useBg; });   // 서 있는 곳·크기는 배경 사용일 때만
    if (document.activeElement !== capInput) capInput.value = set.caption;
    const state = $("[data-nc-cut-state]");
    state.hidden = !(set.useBg && (cutout.state === "loading" || cutout.state === "error"));
    state.textContent = cutout.state === "loading" ? "배경 준비 중…" : "배경을 준비하지 못했어요. 인터넷을 확인하거나, 방송 설정에서 이 장면의 배경을 '미사용'으로 바꿔 찍어요.";
    const rec = $("[data-nc-record]");
    // 배경 사용인데 아직 준비가 안 됐으면 녹화를 막는다(배경 없는 영상이 찍히지 않게)
    rec.disabled = !recorder && !counting && !(canRecord() && camera.ready && (!set.useBg || cutout.state === "ready"));
    rec.textContent = recorder ? "녹화 멈추기" : counting ? "그만하기" : clips[set.id] ? "다시 찍기" : "녹화 시작";
    $("[data-nc-play]").hidden = !clips[set.id] || locked;
    $("[data-nc-play]").textContent = `▶ 장면 ${noOf(set.id)} 보기`;
    $("[data-nc-save-clip]").hidden = !clips[set.id] || locked;
    $$(".nc-step, .nc-foot > [data-go]").forEach((b) => { b.disabled = busy(); });
  }

  // 촬영 화면의 이름표·자막·방송 이름: 마우스(손가락)로 끌어 자리 옮기기, 두 번 누르면 처음 자리로. 녹화 중에는 못 옮긴다
  {
    let drag = null;
    const at = (e) => { const r = stage.getBoundingClientRect(); return [(e.clientX - r.left) * 1280 / r.width, (e.clientY - r.top) * 720 / r.height]; };
    const hit = (e) => { const [x, y] = at(e); return [...tagBoxes].reverse().find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h); };
    stage.addEventListener("pointerdown", (e) => {
      const b = !busy() && hit(e);
      if (!b) return;
      const [x, y] = at(e);
      drag = { id: e.pointerId, key: b.key, dx: x - b.x, dy: y - b.y };
      try { stage.setPointerCapture(e.pointerId); } catch { /* 이미 끝난 손가락 */ }
      stage.dataset.drag = "on"; e.preventDefault();
    });
    stage.addEventListener("pointermove", (e) => {
      if (!drag) { stage.dataset.over = !busy() && hit(e) ? "tag" : ""; return; }
      if (e.pointerId !== drag.id) return;
      const [x, y] = at(e), s = cur();
      s.tags = s.tags || {};
      s.tags[drag.key] = [Math.round(x - drag.dx), Math.round(y - drag.dy)];
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const b = tagBoxes.find((t) => t.key === drag.key), s = cur();
      const t = s.tags?.[drag.key];   // 화면 밖으로 끈 것은 안쪽 자리로
      if (b && t) s.tags[drag.key] = [Math.max(0, Math.min(1280 - Math.round(b.w), t[0])), Math.max(0, Math.min(720 - Math.round(b.h), t[1]))];
      drag = null; stage.dataset.drag = ""; save();
    };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);
    stage.addEventListener("dblclick", (e) => {
      const b = !busy() && hit(e), s = cur();
      if (b && s.tags?.[b.key]) { delete s.tags[b.key]; save(); }
    });
  }

  (function loop(last) {
    requestAnimationFrame((now) => {
      if (view !== "shoot" || now - last < 31) return loop(last);
      drawStage(stageCtx, { scene: cur(), state: st, camera, cutout, myPhotos });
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
    const which = sceneId;
    let clip = null;
    try { clip = await recorder.stop(); } catch (e) { console.warn(e); }
    recorder = null; stopping = false;
    if (clip?.blob?.size) {
      clips[which] = clip; final = null;
      resetCut(which);
      const kept = await store.blobs.put(`clip:${which}`, clip);
      const next = st.scenes.find((s) => !clips[s.id]);
      toast(!kept ? "장면을 찍었어요. 이 태블릿에 임시 저장이 안 되니 '장면 저장'을 꼭 눌러요."
        : next ? `장면을 찍었어요. 다음은 ${titleOf(next.id)}!` : "모든 장면을 찍었어요. '다음: 완성'을 눌러요.");
    } else toast("녹화가 저장되지 않았어요. 다시 찍어 주세요.");
    paintShoot();
  }
  async function retake(id) {
    if (busy()) return;
    if (clips[id] && !(await ask({ title: "다시 찍을까요?", text: "먼저 찍은 이 장면은 지워져요. 남기려면 '장면 저장'을 먼저 눌러요.", ok: "다시 찍기", danger: true, large: true }))) return;
    sceneId = id;
    if (view !== "shoot") go("shoot");
    changed();
    // 카메라가 아직 안 켜졌으면(다른 화면에서 왔을 때) 켜진 뒤 학생이 '녹화 시작'을 누른다
    if (camera.ready) countdown(); else toast("카메라가 켜지면 '녹화 시작'을 눌러요.");
  }
  $("[data-nc-record]").onclick = () => {
    if (recorder) return stopRec();
    if (counting) { stopCount(); return paintShoot(); }
    retake(sceneId);
  };

  /* ───── 장면 보기 · 저장 · 불러오기 ───── */
  function openClip(id) {
    const c = clips[id];
    if (!c) return;
    const url = URL.createObjectURL(c.blob);
    const video = el("video", "nc-video"); video.controls = true; video.playsInline = true; video.src = url;
    const again = button("ss-btn ss-btn--danger", "다시 찍기", () => { m.close(); retake(id); });
    const keep = button("ss-btn ss-btn--main", "이 장면 저장", () => { m.close(); saveClip(id); });
    const m = openModal({ title: `${titleOf(id)}${c.loaded ? " (불러온 영상)" : ""}`, body: video, foot: [again, keep], wide: true, large: true, onClose: () => { video.pause(); URL.revokeObjectURL(url); } });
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
    const s = st.scenes.find((x) => x.id === id);
    if (clips[id] && s) askSave(clips[id].blob, baseName(st.show, `장면${noOf(id)}_${sceneName(st.scenes, s).replace(/\s+/g, "")}`));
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
    resetCut(id);
    paintFinish(); paintShoot();
    toast("장면에 영상을 넣었어요.");
  }
  $("[data-nc-play]").onclick = () => openClip(sceneId);
  $("[data-nc-save-clip]").onclick = () => saveClip(sceneId);

  /* ───── 3. 완성 ───── */
  const mergeCanvas = $("[data-nc-merge-canvas]"), finalVideo = $("[data-nc-final]");
  const usedIds = () => st.scenes.filter((s) => clips[s.id]).map((s) => s.id);
  const usedClips = () => usedIds().map((id) => ({ ...clips[id], skip: st.autoCut ? activeCuts(cuts[id]) : [] }));
  function paintFinish() {
    // 위 장면 카드(촬영 화면과 같은 모양): 눌러 고르고, 끌어 순서를 바꾼다. 안 찍은 장면은 빠진다
    const set = cur();
    $("[data-nc-fincards]").replaceChildren(...st.scenes.map((s, i) => {
      const c = clips[s.id], card = el("div", "nc-sb nc-sb--shoot nc-sb--fin");
      card.dataset.id = s.id; card.tabIndex = 0;
      card.setAttribute("role", "listitem");
      card.setAttribute("aria-current", String(s.id === set.id));
      card.setAttribute("aria-label", `장면 ${i + 1} ${sceneName(st.scenes, s)}, ${c ? `찍음 ${timeText(c.duration)}` : "안 찍음, 빠져요"}`);
      if (busy()) card.classList.add("is-locked");
      const shot = el("div", "nc-sb__shot");
      shot.append(sceneThumb(s, s.bg, 160), el("b", "nc-sb__no", String(i + 1)));
      const txt = el("span", "nc-sb__txt");
      txt.append(el("span", "nc-sb__name", sceneName(st.scenes, s)),
        el("small", `nc-sb__sub${c ? " is-done" : " is-off"}`, c ? `${cutLabel(s.id) || `✓ ${timeText(c.duration)}`}${c.loaded ? " 불러옴" : ""}` : "안 찍음 · 빠져요"));
      card.append(shot, txt);
      return card;
    }));
    $("[data-nc-fincards]").classList.toggle("is-many", st.scenes.length > 4);
    paintCut();
    // 오른쪽: 고른 장면의 ▶ 보기 · 불러오기 · 저장
    const c = clips[set.id];
    $("[data-nc-pick]").textContent = `장면 ${noOf(set.id)} ${sceneName(st.scenes, set)} · ${c ? `${c.loaded ? "불러온 영상" : "찍은 장면"} ${timeText(c.duration)}${c.hasAudio === false ? " · 소리 없음" : ""}` : "안 찍음"}`;
    const play = button("nc-chip nc-fin2__play", "▶ 보기", () => openClip(set.id));
    const load = fileButton("nc-chip nc-chip--file", "불러오기", "video/*", (f) => loadClip(set.id, f));
    const keep = button("nc-chip", "저장", () => saveClip(set.id));
    play.disabled = keep.disabled = !c || !!merging;
    if (merging) load.classList.add("is-off");
    $("[data-nc-pick-acts]").replaceChildren(play, load, keep);
    const none = !usedClips().length;
    const noclip = $("[data-nc-noclip]");
    noclip.hidden = !none;
    noclip.replaceChildren(...(none ? [emptyBox("아직 찍은 장면이 없어요", "'촬영'에서 찍거나, '불러오기'로 저장해 둔 장면 영상을 넣어요.")] : []));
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
      const kept = st.autoCut ? usedIds().reduce((t, id) => t + keptOf(id), 0) : 0;
      $("[data-nc-info]").textContent = st.autoCut && kept
        ? `'영상 합치기'를 누르면 자를 곳을 뺀 장면(약 ${timeText(kept)})이 시작·끝 화면과 이어진 영상이 만들어져요.`
        : "'영상 합치기'를 누르면 시작 화면 + 찍은 장면(위 카드 순서대로) + 끝 화면이 이어진 영상이 만들어져요.";
    }
  }
  $("[data-nc-merge]").onclick = async () => {
    if (!usedIds().length || merging) return;
    // 브라우저는 누른 그 순간에만 소리를 켤 수 있어서 여기서 만든다
    const actx = new (window.AudioContext || window.webkitAudioContext)();
    actx.resume?.();
    merging = { cancelled: false };
    final = null;
    paintFinish(); paintShoot();
    $("[data-nc-merging]").hidden = false;
    let alive = Date.now();
    try {
      // 자동 컷 편집: 아직 자를 곳을 찾지 않은 장면이 있으면 먼저 찾는다
      if (st.autoCut) { $("[data-nc-pct]").textContent = "자를 곳 찾는 중"; await ensureAllCuts(); }
      const list = usedClips();
      if (merging.cancelled) throw Object.assign(new Error("cancelled"), { quiet: true });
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
        $("[data-nc-info]").textContent = `길이 ${timeText(out.seconds)} · 크기 ${sizeText(final.size)} · ${sound}${list.some((c) => c.skip.length) ? " · 컷 편집함" : ""}`;
      } else if (!merging.cancelled) toast("영상을 합치지 못했어요. 화면을 켜 둔 채 다시 눌러 주세요.");
    } catch (e) {
      if (!e?.quiet) {
        console.warn("merge:", e);
        toast("영상을 합치지 못했어요. 화면을 켜 둔 채 다시 눌러 주세요.");
      }
    } finally {
      merging = null;
      actx.close?.().catch(() => {});
      $("[data-nc-merging]").hidden = true;
      paintFinish(); paintShoot();
    }
  };
  $$("[data-nc-q]").forEach((b) => { b.onclick = () => { if (merging) return; outQuality = b.dataset.ncQ; paintFinish(); }; });
  $("[data-nc-cancel]").onclick = () => { if (merging) merging.cancelled = true; };
  $("[data-nc-download]").onclick = () => { if (final) askSave(final, baseName(st.show, "완성")); };

  /* ───── 자동 컷 편집(완성): 빈 곳·다시 한 곳을 찾아 자르기. 자를 곳마다 켜고 끌 수 있다 ───── */
  let cutQueue = Promise.resolve();
  const finding = new Set();
  /** 장면 영상이 바뀌면(다시 찍기·불러오기) 찾은 결과를 지우고, 켜 두었으면 다시 찾는다 */
  function resetCut(id) {
    if (cuts[id]) { delete cuts[id]; saveCuts(); }
    ensureCut(id);
  }
  function ensureCut(id) {
    const c = clips[id];
    if (!st.autoCut || !c || cuts[id]?.v === CUT_VER || finding.has(id)) return cutQueue;
    finding.add(id);
    const blob = c.blob;
    cutQueue = cutQueue.then(async () => {
      let r;
      try { r = await findCuts(blob); } catch (e) { console.warn("cut:", e); r = { ok: false, v: CUT_VER, cuts: [] }; }
      finding.delete(id);
      if (clips[id]?.blob !== blob) return;   // 찾는 동안 다시 찍었으면 버린다
      cuts[id] = { v: r.v, ok: !!r.ok, silent: !!r.silent, cuts: r.cuts || [] };
      saveCuts();
      if (!merging) paintFinish();
    });
    return cutQueue;
  }
  const ensureAllCuts = () => { usedIds().forEach(ensureCut); return cutQueue; };
  const keptOf = (id) => keptSeconds(clips[id]?.duration || 0, activeCuts(cuts[id]));
  /** 완성 카드의 길이 글자: 컷 편집을 쓰면 "✂ 0:48" */
  const cutLabel = (id) => (st.autoCut && activeCuts(cuts[id]).length ? `✂ ${timeText(keptOf(id))}` : "");

  $$("[data-nc-autocut]").forEach((b) => {
    b.onclick = () => {
      if (merging) return;
      st.autoCut = b.dataset.ncAutocut === "on"; final = null; save();
      if (st.autoCut) ensureAllCuts();
      paintFinish();
    };
  });
  /** 길이 막대: 남기는 곳(앱 색) · 자르는 곳(빨강) · 끈 자를 곳(테두리 색), t 가 있으면 지금 자리 */
  function drawCutBar(canvas, dur, list, t = -1) {
    const w = canvas.width, h = canvas.height, cx = canvas.getContext("2d"), css = getComputedStyle(canvas);
    const col = (v, d) => css.getPropertyValue(v).trim() || d;
    cx.clearRect(0, 0, w, h);
    cx.fillStyle = col("--as-acc", "#0071e3"); cx.fillRect(0, 0, w, h);
    for (const c of list) {
      cx.fillStyle = c.on ? col("--as-danger", "#d92d20") : col("--as-bd", "#ccc");
      cx.fillRect((c.a / dur) * w, 0, Math.max(2, ((c.b - c.a) / dur) * w), h);
    }
    if (t >= 0) { cx.fillStyle = col("--as-ink", "#000"); cx.fillRect(Math.min(w - 3, (t / dur) * w), 0, 3, h); }
  }
  function paintCut() {
    $$("[data-nc-autocut]").forEach((b) => { b.disabled = !!merging; b.setAttribute("aria-pressed", String((b.dataset.ncAutocut === "on") === st.autoCut)); });
    const box = $("[data-nc-cut]"), id = cur().id, c = clips[id], r = cuts[id];
    box.hidden = !st.autoCut || !c;
    if (box.hidden) { box.replaceChildren(); return; }
    if (!r) { ensureCut(id); box.replaceChildren(el("p", "nc-note nc-note--sm", "자를 곳을 찾는 중…")); return; }
    if (!r.ok || r.silent || !r.cuts.length) {
      box.replaceChildren(el("p", "nc-note nc-note--sm", !r.ok ? "이 장면은 소리를 읽지 못해 자르지 않아요." : r.silent ? "말소리가 없어 자를 곳을 찾지 못했어요." : "자를 곳이 없어요. 그대로 들어가요."));
      return;
    }
    const on = r.cuts.filter((x) => x.on).length;
    const head = el("p", "nc-note nc-note--sm", `자를 곳 ${on}/${r.cuts.length}군데 · ${timeText(c.duration)} → ${timeText(keptOf(id))}`);
    const bar = el("canvas", "nc-cutbar"); bar.width = 600; bar.height = 24;
    bar.setAttribute("role", "img"); bar.setAttribute("aria-label", "장면 길이 막대. 빨간 곳을 잘라요");
    const list = el("div", "nc-cutlist");
    list.setAttribute("role", "group"); list.setAttribute("aria-label", "자를 곳(눌러서 켜고 끄기)");
    r.cuts.forEach((x) => {
      const b = button("nc-cutitem", `${x.on ? "✂" : "○"} ${timeText(x.a)}–${timeText(x.b)} ${x.kind === "retake" ? "다시 한 곳" : "빈 곳"}`, () => {
        if (merging) return;
        x.on = !x.on; saveCuts(); final = null; paintFinish();
      });
      b.setAttribute("aria-pressed", String(x.on));
      b.disabled = !!merging;
      list.append(b);
    });
    const play = button("nc-chip", "▶ 컷 미리 보기", () => previewCut(id));
    play.disabled = !!merging || !on;
    box.replaceChildren(head, bar, list, play);
    drawCutBar(bar, c.duration || 1, r.cuts);
  }
  /** 컷 미리 보기: 장면을 틀면서 자르는 곳은 건너뛴다(넘길 수 있으면 바로, 아니면 빨리 감기) */
  function previewCut(id) {
    const c = clips[id], r = cuts[id];
    if (!c || !r) return;
    const ranges = activeCuts(r), dur = c.duration || 1, url = URL.createObjectURL(c.blob);
    const wrap = el("div", "nc-preview");
    const video = el("video", "nc-video"); video.controls = true; video.playsInline = true; video.src = url;
    const skipMsg = el("div", "nc-preview__skip", "✂ 자르는 곳을 건너뛰는 중");
    skipMsg.hidden = true; skipMsg.setAttribute("aria-live", "polite");
    const bar = el("canvas", "nc-cutbar"); bar.width = 800; bar.height = 20;
    bar.setAttribute("aria-hidden", "true");
    wrap.append(video, skipMsg);
    let raf = 0, fast = false;
    const tick = () => {
      const t = video.currentTime, end = cutEndAt(ranges, t);
      if (end >= 0 && !video.paused) {
        if (end >= dur - 0.2) { video.pause(); fast = false; video.playbackRate = 1; skipMsg.hidden = true; }
        else if (video.seekable.length && video.seekable.end(0) >= end) { video.currentTime = end; }
        else if (!fast) { fast = true; video.playbackRate = 8; video.muted = true; skipMsg.hidden = false; }
      } else if (end < 0 && fast) { fast = false; video.playbackRate = 1; video.muted = false; skipMsg.hidden = true; }
      drawCutBar(bar, dur, r.cuts, t);
      raf = requestAnimationFrame(tick);
    };
    const kept = keptOf(id);
    openModal({
      title: `${titleOf(id)} · 컷 미리 보기`, body: [wrap, bar, el("p", "nc-note nc-note--sm", `빨간 곳을 잘라 ${timeText(dur)} → ${timeText(kept)}. 자를 곳은 오른쪽 목록에서 켜고 꺼요.`)],
      wide: true, large: true,
      onClose: () => { cancelAnimationFrame(raf); video.pause(); URL.revokeObjectURL(url); },
    });
    tick();
    video.play().catch(() => {});
  }

  /* ───── 위쪽 메뉴: 학생 초대 · 새 방송 ───── */
  if (ctx.role !== "student") {
    const b = $("[data-nc-invite]");
    b.hidden = false;
    // 쌤허브 교사 창: 공통 학생 초대 창(QR·참여 코드). 단독 실행: 이 앱 주소 QR(태블릿으로 열기)
    b.onclick = () => (ctx.invite ? ctx.invite() : showQr());
  }
  $("[data-nc-new]").onclick = async () => {
    if (busy()) return;
    if (!(await ask({ title: "새 방송을 만들까요?", text: "장면·역할 분담·자막과 찍은 장면, 고른 사진이 이 태블릿에서 지워져요. 이미 저장한 영상 파일은 남아요.", ok: "지우고 새로 만들기", danger: true, large: true }))) return;
    for (const s of st.scenes) await dropSceneFiles(s.id);
    st = Object.assign(defaultState(), { facing: st.facing, quality: st.quality, autoCut: st.autoCut });   // 카메라·화질·컷 편집은 기기 설정이라 그대로
    for (const s of st.scenes) await dropSceneFiles(s.id);
    outQuality = null; applyQuality();
    cuts = {}; saveCuts();
    save();
    final = null; sceneId = st.scenes[0].id;
    go("ready");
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

/** 저장해 둔 컷 편집 결과 정리(모양이 깨졌으면 버린다. 다시 찾으면 된다) */
function cleanCuts(saved) {
  const out = {};
  if (!saved || typeof saved !== "object") return out;
  for (const [id, r] of Object.entries(saved)) {
    if (!/^[a-z0-9]{1,24}$/.test(id) || !r || typeof r !== "object" || !Array.isArray(r.cuts)) continue;
    const list = r.cuts.filter((c) => c && Number.isFinite(c.a) && Number.isFinite(c.b) && c.b > c.a)
      .map((c) => ({ a: c.a, b: c.b, kind: c.kind === "retake" ? "retake" : "silence", on: c.on !== false }));
    out[id] = { v: Number(r.v) || 0, ok: r.ok !== false, silent: r.silent === true, cuts: list };
  }
  return out;
}
