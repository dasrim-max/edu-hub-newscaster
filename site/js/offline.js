// 오프라인 저장 켜기(기상캐스터 스튜디오와 같은 방식): 서비스 워커(sw.js)를 등록하고, 배경 지우기 파일을 미리 받아 둔다.
// 처음 다 받아지면 한 번 "이제 인터넷 없이도 열 수 있어요"라고 알려 준다.
import { local } from "/shared/local.js";
import { VISION, MODEL } from "./camera.js";
import { APP_SLUG } from "./data.js";

/** 이 기기가 SIMD(빠른 계산) 엔진을 쓰는지. MediaPipe 와 같은 방법으로 확인해 맞는 파일 하나만 받는다 */
function simdSupported() {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  } catch { return false; }
}

export async function setupOffline(onReady) {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  try {
    const reg = await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    const sw = reg.active || navigator.serviceWorker.controller;
    if (!sw) return;
    const kind = simdSupported() ? "" : "_nosimd";
    const urls = [`${VISION}/vision_bundle.mjs`, `${VISION}/wasm/vision_wasm${kind}_internal.js`, `${VISION}/wasm/vision_wasm${kind}_internal.wasm`, MODEL];
    navigator.serviceWorker.addEventListener("message", (e) => {
      if (e.data?.type !== "warmed" || !e.data.ok) return;
      const store = local(APP_SLUG);
      if (store.get("offline-ready")) return;
      store.set("offline-ready", true);
      onReady?.();
    });
    sw.postMessage({ type: "warm", urls });
  } catch (e) {
    console.warn("offline:", e?.message || e);
  }
}
