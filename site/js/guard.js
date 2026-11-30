// 녹화·합치기 중에 브라우저가 탭을 강제로 끈 경우 대비(record.js 가 쓴다).
// 시작할 때 "하는 중"을 적고 무사히 끝나면 지운다. 다시 열었을 때 남아 있으면 그 영상 형식을 피한다.
import { local } from "/shared/local.js";
import { APP_SLUG } from "./data.js";

const store = local(APP_SLUG);

export function begin(step, info = true) { store.set("running", { ...store.get("running", {}), [step]: info }); }
export function end(step) {
  const r = { ...store.get("running", {}) };
  if (step in r) { delete r[step]; store.set("running", r); }
}
/** 피할 영상 형식 */
export const avoid = () => store.get("avoid", { formats: [] });
/** 지난번에 끝나지 못한 녹화·합치기가 있으면 그 형식을 피하기 목록에 넣고 true */
export function recoverFromCrash() {
  const r = store.get("running", {});
  store.remove("running");
  const bad = r.rec || r.merge;
  if (!bad) return false;
  const a = avoid();
  if (!a.formats.includes(bad)) store.set("avoid", { formats: [...a.formats, bad] });
  return true;
}
/** 영상 형식의 묶음 이름 */
export const family = (mime) => (/mp4/.test(mime) ? "mp4" : /vp9/.test(mime) ? "vp9" : /vp8/.test(mime) ? "vp8" : "webm");
