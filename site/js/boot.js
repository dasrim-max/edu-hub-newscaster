// 앱 입구. 누구로 열렸는지는 공통 initApp 이 가른다.
//   쌤허브 교사(launch=hub·flow=): 로그인·이름표·수업 흐름 위젯 / 학생(as=student): 참여 코드 세션
//   그 밖의 주소(태블릿에 설치한 앱 포함): 로그인 없이(guest) — 인터넷 없이도 열린다
// 영상을 서버에 올리지 않아 학생 서버 함수(me.call)는 쓰지 않는다.
import { initApp } from "/shared/app.js";
import { errorBox, loadingBox } from "/shared/dialog.js";
import { APP_SLUG } from "./data.js";
import { startApp } from "./app.js";
import { setupOffline } from "./offline.js";

const $ = (s) => document.querySelector(s);
const status = $("[data-nc-status]");
status.replaceChildren(loadingBox());

// '앱으로 설치' 단추: 설치할 수 있을 때만 보이고, 설치한 앱으로 열었으면 숨긴다
function installButton() {
  const btn = $("[data-nc-install]");
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const show = () => { btn.hidden = !(window.__ncInstall && !standalone()); };
  document.addEventListener("nc:installable", show);
  show();
  btn.onclick = async () => {
    const e = window.__ncInstall;
    if (!e) return;
    e.prompt();
    const r = await e.userChoice.catch(() => null);
    window.__ncInstall = null; show();
    if (r?.outcome === "accepted") window.SSUI?.toast?.("설치했어요. 홈 화면의 '뉴스캐스터' 아이콘으로 열어요.", { timeout: 6000 });
  };
  addEventListener("appinstalled", () => { window.__ncInstall = null; show(); });
}

try {
  const app = await initApp({ appSlug: APP_SLUG, appVersion: "1.2", appHome: "./", guest: true });
  const ctx = { role: app.role };
  if (app.role === "student") {
    ctx.keepAlive = () => app.me.idle?.extend?.();
    $("[data-nc-install]").remove();   // 학생 화면에는 설치 단추를 두지 않는다
  } else installButton();
  if (app.role === "teacher") {
    const { APP_ENTRY_ID } = await import("/shared/config.js");
    ctx.invite = () => app.hub.openInvite({ appSlug: APP_SLUG, contentId: APP_ENTRY_ID, title: "뉴스캐스터" });
  }
  await startApp(ctx);
  status.remove();
  // 오프라인 저장: 처음 한 번 인터넷으로 열면 그 뒤로는 인터넷 없이도 열린다
  setupOffline(() => window.SSUI?.toast?.("이제 인터넷 없이도 열 수 있어요. '앱으로 설치' 또는 크롬 메뉴의 '홈 화면에 추가'로 앱처럼 쓸 수 있어요.", { timeout: 7000 }));
} catch (e) {
  console.error(e);
  status.replaceChildren(errorBox("앱을 열지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.", () => location.reload()));
}
