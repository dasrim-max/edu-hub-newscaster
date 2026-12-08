// 장면·배경·역할 정의와 저장 값 정리. 화면(DOM)을 쓰지 않는다.
// 방송 = 장면 목록(순서대로, 스토리보드). 장면마다 종류(뉴스룸·기자 인터뷰), 이름, 출연자(역할 분담), 배경·자막·카메라 배치를 가진다.
export const APP_SLUG = "newscaster";
export const MAX_CLIP_SEC = 300;   // 장면 하나를 처음부터 끝까지(다시 한 말 포함) 찍을 수 있게 5분. 자동 컷 편집으로 줄인다
export const MAX_SCENES = 10;
export const MAX_ONSCREEN = 4;   // 한 장면 화면에 이름표가 나오는 사람 수(정해진 역할 + 더한 등장인물)

/** 장면 종류. roles: 그 종류의 장면에 늘 있는 역할(optional 은 비워도 됨, offscreen 은 끝 화면에만).
 *  그 밖의 사람은 장면마다 cast(역할 + 이름)로 더한다(등장인물 ＋) */
export const SCENE_TYPES = {
  studio: {
    label: "뉴스룸",
    hint: "아나운서가 카메라를 보고 뉴스를 전해요. 카메라맨은 화면에 머리가 잘리지 않는지 확인해요.",
    roles: [{ id: "anchor", label: "아나운서" }, { id: "camera", label: "카메라맨", optional: true, offscreen: true }],
  },
  street: {
    label: "기자 인터뷰",
    hint: "기자는 왼쪽, 시민은 오른쪽에 나란히 서요. 태블릿은 가로로 들어요.",
    roles: [
      { id: "reporter", label: "기자 1" }, { id: "citizen", label: "시민 1" },
      { id: "camera", label: "카메라맨", optional: true, offscreen: true },
    ],
  },
  // 직접 만든 장면: 장면 이름(예: 날씨 예보, 스포츠)과 등장인물(역할 + 이름, cast)을 학생이 적는다
  custom: {
    label: "직접 만든 장면",
    hint: "등장인물이 정한 자리에 서요. 여러 명이면 태블릿을 가로로 들어요.",
    roles: [{ id: "camera", label: "카메라맨", optional: true, offscreen: true }],
  },
};
export const typeOf = (scene) => SCENE_TYPES[scene?.type] || SCENE_TYPES.studio;

// "photo" = 학생이 고른 내 사진(이 태블릿에만 저장, 장면마다)
export const BACKGROUNDS = {
  studio: [{ id: "gold", label: "골드 뉴스룸" }, { id: "blue", label: "블루 뉴스룸" }, { id: "neon", label: "네온 뉴스룸" }],
  // 뉴스룸이 아닌 장면(기자 인터뷰·직접 만든 장면)의 배경: 뉴스 소재가 되는 다양한 장면.
  // 학교·거리·공원은 사진이 있고, 나머지는 site/img/bg-<id>.webp 사진을 넣으면 나온다(그 전에는 이름이 적힌 그림)
  street: [
    { id: "school", label: "학교" }, { id: "road", label: "거리" }, { id: "park", label: "공원" },
    { id: "weather", label: "날씨 예보" }, { id: "talk", label: "대담·토론" }, { id: "sports", label: "스포츠" },
    { id: "science", label: "과학·발명" }, { id: "eco", label: "환경" }, { id: "traffic", label: "교통·안전" },
    { id: "shop", label: "생활·맛집" }, { id: "culture", label: "문화·공연" }, { id: "breaking", label: "속보" },
  ],
};
BACKGROUNDS.custom = BACKGROUNDS.street;

/** 직접 만들기에서 고르는 미리 정한 장면: 배경 id → 미리 넣어 둘 등장인물 역할(역할 칸에 다 보이게 4글자까지. 이름은 학생이 적고, 역할도 고칠 수 있다) */
export const CUSTOM_PRESETS = {
  school: ["기자", "선생님"], road: ["기자"], park: ["기자", "시민"],
  weather: ["캐스터"], talk: ["아나운서", "전문가"], sports: ["기자", "선수"],
  science: ["기자", "과학자"], eco: ["기자", "전문가"], traffic: ["기자", "경찰관"],
  shop: ["리포터", "사장님"], culture: ["리포터", "공연자"], breaking: ["아나운서", "현장기자"],
};

/** 화질(기상캐스터 스튜디오와 같음): 촬영 화면·장면 녹화 크기, 카메라 해상도, 녹화 비트레이트가 함께 바뀐다.
 *  clip = 장면 녹화 비트레이트, out = 완성 영상(합치기) 비트레이트, mbPerMin = 완성 영상 1분 크기(대략) */
export const QUALITIES = {
  low: { h: 360, label: "낮음", sub: "360p", clip: 1_200_000, out: 800_000, mbPerMin: 7 },
  mid: { h: 720, label: "중간", sub: "720p", clip: 3_500_000, out: 2_500_000, mbPerMin: 20 },
  high: { h: 1080, label: "높음", sub: "1080p", clip: 7_000_000, out: 5_000_000, mbPerMin: 40 },
};
export const qualityOf = (k) => QUALITIES[k] || QUALITIES.mid;
// 사람이 서는 곳·크기(배경 사용일 때). 기상캐스터 스튜디오와 같은 값
export const POSITIONS = { left: 0.27, center: 0.5, right: 0.73 };
export const SIZES = { sm: 0.8, md: 1, lg: 1.18 };

const has = (obj, key) => Object.hasOwn(obj, String(key));
const text = (v, max, fallback = "") => (typeof v === "string" ? v.slice(0, max) : fallback);
let seq = 0;
/** 새 장면 번호(이 기기 안에서만 쓰는 이름표. 찍은 영상·고른 사진의 저장 이름에 쓴다) */
export const newSceneId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

/** 새 장면. type = "studio" | "street" */
export function newScene(type = "studio", id = newSceneId()) {
  const t = has(SCENE_TYPES, type) ? type : "studio";
  return {
    id, type: t, name: "",
    people: Object.fromEntries(SCENE_TYPES[t].roles.map((r) => [r.id, ""])),
    useBg: true, bg: BACKGROUNDS[t][0].id, caption: "", pos: "center", size: "md",
    desk: t === "studio",   // 앵커 데스크(뉴스룸 장면만 쓴다)
    cast: t === "custom" ? [{ role: "", name: "" }] : [],   // 더한 등장인물(역할 + 이름)
    tags: {},   // 끌어 옮긴 이름표·자막 자리 { 화면 차례 또는 "cap"(자막)·"show"(방송 이름): [x, y] } (1280×720 기준)
  };
}

// 처음 장면 두 개는 예전 판과 같은 번호(studio·street)를 써서, 이 태블릿에 남은 영상·사진을 그대로 이어 쓴다
export const defaultState = () => ({
  show: "우리 반 뉴스",
  scenes: [newScene("studio", "studio"), newScene("street", "street")],
  facing: "environment",
  quality: "mid",
  autoCut: false,   // 자동 컷 편집(완성 화면에서 사용·미사용)
});

function cleanScene(from, fallbackId) {
  if (!from || typeof from !== "object" || !has(SCENE_TYPES, from.type)) return null;
  const id = /^[a-z0-9]{1,24}$/.test(String(from.id)) ? from.id : fallbackId;
  const s = newScene(from.type, id);
  s.name = text(from.name, 16);
  for (const r of SCENE_TYPES[s.type].roles) s.people[r.id] = text(from.people?.[r.id], 20);
  s.useBg = from.useBg !== false;
  if (s.type === "studio" && typeof from.desk === "boolean") s.desk = from.desk;
  if (Array.isArray(from.cast)) s.cast = from.cast.map((c) => ({ role: text(c?.role, 10), name: text(c?.name, 20) }));
  // 예전 판의 기자 2·시민 2 칸은 더한 등장인물로 옮긴다
  if (s.type === "street") {
    for (const [old, role] of [["reporter2", "기자"], ["citizen2", "시민"]]) {
      const name = text(from.people?.[old], 20).trim();
      if (name) s.cast.push({ role, name });
    }
  }
  s.cast = s.cast.slice(0, maxCast(s));
  if (s.type === "custom" && !s.cast.length) s.cast = [{ role: "", name: "" }];
  if (from.bg === "photo" || BACKGROUNDS[s.type].some((b) => b.id === from.bg)) s.bg = from.bg;
  s.caption = text(from.caption, 30);
  for (const [k, v] of Object.entries(from.tags || {})) {
    if (/^(\d|cap|show)$/.test(k) && Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)) s.tags[k] = [Math.round(v[0]), Math.round(v[1])];
  }
  if (has(POSITIONS, from.pos)) s.pos = from.pos;
  if (has(SIZES, from.size)) s.size = from.size;
  return s;
}

/** 저장해 둔 값이 깨졌거나 옛 모양이어도 앱이 열리게, 아는 값만 옮긴다.
 *  옛 모양(장면 2개 고정 + 역할 한 곳)은 장면 목록으로 옮긴다: 역할은 그 장면의 출연자로 */
export function cleanState(saved) {
  const st = defaultState();
  if (!saved || typeof saved !== "object") return st;
  st.show = text(saved.show, 12, st.show);
  if (Array.isArray(saved.scenes)) {
    const seen = new Set();
    st.scenes = saved.scenes.slice(0, MAX_SCENES).map((s, i) => cleanScene(s, `x${i}`))
      .filter((s) => s && !seen.has(s.id) && seen.add(s.id));
    if (!st.scenes.length) st.scenes = defaultState().scenes;
  } else if (saved.scenes && typeof saved.scenes === "object") {
    const r = saved.roles || {};
    st.scenes = ["studio", "street"].map((type) => cleanScene({ ...saved.scenes[type], id: type, type, people: r }, type) || newScene(type, type));
  }
  if (saved.facing === "user") st.facing = "user";
  if (has(QUALITIES, saved.quality)) st.quality = saved.quality;
  st.autoCut = saved.autoCut === true;
  return st;
}

/** 장면 이름: 적은 이름, 없으면 "뉴스룸 2"처럼 같은 종류 안의 차례로(직접 만든 장면은 "새 장면") */
export function sceneName(scenes, scene) {
  if (scene.name.trim()) return scene.name.trim();
  if (scene.type === "custom") {
    const same = scenes.filter((x) => x.type === "custom" && !x.name.trim());
    return same.length > 1 ? `새 장면 ${same.findIndex((x) => x.id === scene.id) + 1}` : "새 장면";
  }
  const same = scenes.filter((s) => s.type === scene.type);
  return same.length > 1 ? `${typeOf(scene).label} ${same.findIndex((s) => s.id === scene.id) + 1}` : typeOf(scene).label;
}

/** 그 장면 화면에 이름표로 나올 사람들: [[역할, 이름], ...] (카메라맨·비운 기자 2·시민 2 는 빠진다). ids 로 고를 수 있다 */
/** 그 장면에서 더할 수 있는 등장인물 수(화면 이름표가 모두 4명까지) */
export function maxCast(scene) {
  return MAX_ONSCREEN - typeOf(scene).roles.filter((r) => !r.offscreen).length;
}

/** 그 장면 화면에 이름표로 나올 사람들: [[역할, 이름, "left"|"right"], ...] (카메라맨·비운 칸은 빠진다)
 *  뉴스룸: 아나운서 왼쪽, 더한 사람은 오른쪽부터 번갈아. 기자 인터뷰: 기자 왼쪽·시민 오른쪽(더한 사람도 역할 이름으로), 그 밖은 사람이 적은 쪽.
 *  직접 만든 장면: 적은 차례대로 왼쪽·오른쪽 번갈아 */
export function onScreen(scene) {
  const out = [], count = { left: 0, right: 0 };
  const put = (role, name, side) => { out.push([role, name, side]); count[side] += 1; };
  for (const r of typeOf(scene).roles) {
    if (r.offscreen || (r.optional && !scene.people[r.id]?.trim())) continue;
    put(r.label.replace(/ \d$/, ""), (scene.people[r.id] || "").trim(), r.id === "citizen" ? "right" : "left");
  }
  for (const c of scene.cast || []) {
    const role = c.role.trim(), name = c.name.trim();
    if (!role && !name) continue;
    let side;
    if (scene.type === "custom") side = out.length % 2 ? "right" : "left";
    else if (scene.type === "street" && /기자/.test(role)) side = "left";
    else if (scene.type === "street" && /시민/.test(role)) side = "right";
    else side = count.right <= count.left ? "right" : "left";
    put(role || "출연", name, side);
  }
  return out;
}

/** 끝 화면 "함께한 사람들": 모든 장면의 이름을 역할별로 모아 겹치는 것을 뺀다. [[역할, "이름, 이름"], ...] */
export function credits(scenes) {
  // 아나운서·기자·시민 다음에 직접 만든 장면의 역할(적은 차례대로), 카메라맨은 맨 끝
  const by = new Map(["아나운서", "기자", "시민"].map((k) => [k, []]));
  const add = (role, name) => {
    if (!name) return;
    if (!by.has(role)) by.set(role, []);
    if (!by.get(role).includes(name)) by.get(role).push(name);
  };
  for (const s of scenes) {
    for (const r of typeOf(s).roles) if (!r.offscreen) add(r.label.replace(/ \d$/, ""), (s.people[r.id] || "").trim());
    for (const c of s.cast || []) add(c.role.trim() || "출연", c.name.trim());
  }
  by.delete("카메라맨");
  for (const s of scenes) add("카메라맨", (s.people.camera || "").trim());
  return [...by].filter(([, names]) => names.length).map(([k, names]) => [k, names.join(", ")]).slice(0, 7);
}

/** 파일 이름에 쓸 수 없는 글자를 뺀다 */
export const cleanFileName = (v) => String(v || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").replace(/^\.+/, "").trim().slice(0, 60);

export function baseName(show, tail = "") {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return cleanFileName([show || "뉴스", tail, `${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`].filter(Boolean).join("_"));
}
