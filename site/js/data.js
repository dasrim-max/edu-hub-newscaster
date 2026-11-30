// 장면·배경·역할 정의와 저장 값 정리. 화면(DOM)을 쓰지 않는다.
export const APP_SLUG = "newscaster";
export const MAX_CLIP_SEC = 120;

export const SCENES = [
  { id: "studio", no: 1, label: "뉴스룸", hint: "아나운서가 카메라를 보고 뉴스를 전해요. 카메라맨은 화면에 머리가 잘리지 않는지 확인해요." },
  { id: "street", no: 2, label: "기자-시민 인터뷰", hint: "기자는 왼쪽, 시민은 오른쪽에 나란히 서요. 태블릿은 가로로 들어요." },
];

// "photo" = 학생이 고른 내 사진(이 태블릿에만 저장)
export const BACKGROUNDS = {
  studio: [{ id: "gold", label: "골드 뉴스룸" }, { id: "blue", label: "블루 뉴스룸" }, { id: "neon", label: "네온 뉴스룸" }],
  street: [{ id: "school", label: "학교" }, { id: "road", label: "거리" }, { id: "park", label: "공원" }],
};

// optional: 비워 두면 그 역할은 쓰지 않는다(이름표·끝 화면에 안 나옴)
export const ROLES = [
  { id: "anchor", label: "아나운서", note: "장면 1" },
  { id: "camera", label: "카메라맨", note: "촬영 담당" },
  { id: "reporter", label: "기자 1", note: "장면 2" },
  { id: "reporter2", label: "기자 2", note: "없으면 비워 둬요", optional: true },
  { id: "citizen", label: "시민 1", note: "장면 2" },
  { id: "citizen2", label: "시민 2", note: "없으면 비워 둬요", optional: true },
];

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

export const defaultState = () => ({
  show: "우리 반 뉴스",
  roles: Object.fromEntries(ROLES.map((r) => [r.id, ""])),
  scenes: {
    studio: { useBg: true, bg: "gold", caption: "", pos: "center", size: "md", desk: true },
    street: { useBg: true, bg: "school", caption: "", pos: "center", size: "md" },
  },
  facing: "environment",
  quality: "mid",
});

const text = (v, max, fallback = "") => (typeof v === "string" ? v.slice(0, max) : fallback);

/** 저장해 둔 값이 깨졌거나 옛 모양이어도 앱이 열리게, 아는 값만 옮긴다 */
export function cleanState(saved) {
  const st = defaultState();
  if (!saved || typeof saved !== "object") return st;
  st.show = text(saved.show, 12, st.show);
  for (const r of ROLES) st.roles[r.id] = text(saved.roles?.[r.id], 20);
  for (const s of SCENES) {
    const from = saved.scenes?.[s.id], to = st.scenes[s.id];
    if (!from) continue;
    to.useBg = from.useBg !== false;
    if ("desk" in to) to.desk = from.desk !== false;
    if (from.bg === "photo" || BACKGROUNDS[s.id].some((b) => b.id === from.bg)) to.bg = from.bg;
    to.caption = text(from.caption, 30);
    if (Object.hasOwn(POSITIONS, String(from.pos))) to.pos = from.pos;
    if (Object.hasOwn(SIZES, String(from.size))) to.size = from.size;
  }
  if (saved.facing === "user") st.facing = "user";
  if (Object.hasOwn(QUALITIES, String(saved.quality))) st.quality = saved.quality;
  return st;
}

/** 이름표·끝 화면에 나올 사람들: [[역할, 이름], ...] (비운 기자 2·시민 2 는 빠진다) */
export function people(roles, ids) {
  return ROLES.filter((r) => ids.includes(r.id) && (!r.optional || roles[r.id].trim()))
    .map((r) => [r.label.replace(/ \d$/, ""), roles[r.id].trim()]);
}

/** 파일 이름에 쓸 수 없는 글자를 뺀다 */
export const cleanFileName = (v) => String(v || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").replace(/^\.+/, "").trim().slice(0, 60);

export function baseName(show, tail = "") {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return cleanFileName([show || "뉴스", tail, `${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`].filter(Boolean).join("_"));
}
