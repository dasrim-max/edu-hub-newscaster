// 카메라·마이크와 배경 지우기(사람만 남기기).
// 배경 지우기는 MediaPipe 사람 분리 모델(selfie_segmenter)을 쓴다. 모델은 처음 한 번 인터넷에서 내려받고(약 250KB + 엔진),
// 영상은 기기 안에서만 처리한다(서버로 보내지 않음).
export const VISION = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21";
export const MODEL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite";

export class Camera {
  constructor() {
    this.video = document.createElement("video");
    this.video.muted = true; this.video.playsInline = true; this.video.setAttribute("playsinline", "");
    this.video.className = "nc-hidden-media"; document.body.append(this.video);   // 일부 브라우저는 화면에 붙은 동영상만 그림이 잘 나온다
    this.stream = null; this.audio = null; this.facing = "user"; this.hasMic = false;
  }
  get ready() { return !!this.stream && this.video.readyState >= 2 && this.video.videoWidth > 0; }
  // 앞 카메라는 거울처럼 보여 준다. 실제로 켜진 카메라 방향을 알 수 있으면 그것을 따른다(컴퓨터 웹캠 등)
  get mirrored() { return (this.actualFacing || this.facing) === "user"; }

  /** 카메라(+마이크)를 켠다. 마이크가 막혀도 카메라만으로 계속한다 */
  /** @param {number} h 화질(세로 화소 360/720/1080)에 맞춘 카메라 해상도 */
  async open(facing = this.facing, wide = this.wide, h = this.h || 720) {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no_media"), { kind: "no_media" });
    this.facing = facing; this.wide = !!wide; this.h = h;
    // 기본 4:3: 태블릿 카메라 센서 모양 그대로 받아 위아래를 자르지 않는다(머리가 덜 잘림, 기상캐스터 한 명).
    // wide = 16:9: 시민 인터뷰처럼 두 사람이 옆으로 나란히 설 때 가로를 화면 가득 쓴다.
    // 사람은 영상 높이만큼 그려지므로 카메라 세로 화소 = 화질의 세로 화소(360p 는 480 으로 조금 여유)
    const ch = Math.max(480, h);
    const video = this.wide
      ? { facingMode: facing, width: { ideal: Math.round((ch * 16) / 9) }, height: { ideal: ch }, aspectRatio: { ideal: 16 / 9 }, frameRate: { ideal: 30 } }
      : { facingMode: facing, width: { ideal: Math.round((ch * 4) / 3) }, height: { ideal: ch }, aspectRatio: { ideal: 4 / 3 }, frameRate: { ideal: 30 } };
    let stream;
    if (!this.audio) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: { echoCancellation: true, noiseSuppression: true } });
      } catch (e) {
        if (e?.name === "NotAllowedError" || e?.name === "NotFoundError" || e?.name === "NotReadableError" || e?.name === "OverconstrainedError") {
          stream = await navigator.mediaDevices.getUserMedia({ video }).catch((e2) => { throw tag(e2); });
        } else throw tag(e);
      }
      this.audio = stream.getAudioTracks()[0] || null;
      this.hasMic = !!this.audio;
    } else {
      // 안드로이드는 켜진 카메라를 먼저 꺼야 다른 카메라(앞↔뒤)가 켜지는 기기가 많다
      this.stopVideo();
      stream = await navigator.mediaDevices.getUserMedia({ video }).catch((e) => { throw tag(e); });
    }
    this.stopVideo();
    this.stream = new MediaStream(stream.getVideoTracks());
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    await new Promise((ok) => { if (this.video.videoWidth) ok(); else this.video.addEventListener("loadeddata", ok, { once: true }); setTimeout(ok, 3000); });
    // 실제로 켜진 방향. 알 수 없고 카메라가 하나뿐이면(컴퓨터 웹캠) 앞 카메라로 본다
    const fm = this.stream.getVideoTracks()[0]?.getSettings?.().facingMode;
    this.actualFacing = fm === "user" || fm === "environment" ? fm : "";
    this.cameraCount = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "videoinput").length;
    if (!this.actualFacing && this.cameraCount <= 1) this.actualFacing = "user";
    return this;
  }
  stopVideo() { this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; }
  close() { this.stopVideo(); this.audio?.stop(); this.audio = null; this.hasMic = false; }
}
// 브라우저 오류(DOMException)의 code 는 바꿀 수 없어서, 새 오류에 kind 로 종류를 담는다
const tag = (e) => {
  const n = e?.name;
  const kind = n === "NotAllowedError" || n === "SecurityError" ? "denied"
    : n === "NotFoundError" || n === "OverconstrainedError" ? "no_camera" : n === "NotReadableError" ? "busy" : "other";
  return Object.assign(new Error(e?.message || String(e)), { kind, cause: e });
};

/** 사람만 남기는 도구. person(video) 은 사람만 남은 캔버스를 돌려준다 */
export class Cutout {
  constructor() {
    this.seg = null; this.state = "off"; // off | loading | ready | error
    this.small = document.createElement("canvas");
    this.mask = document.createElement("canvas");
    this.out = document.createElement("canvas");
    this.prev = null; this.lastTs = 0; this.lastVideoTime = -1;
    this.cost = 0; this.lastRun = 0;   // 배경 지우기 한 번에 걸린 시간(평균). 느린 기기는 덜 자주 돌린다
  }

  async load() {
    if (this.state === "ready" || this.state === "loading") return this.loading;
    this.state = "loading";
    this.loading = (async () => {
      try {
        const { FilesetResolver, ImageSegmenter } = await import(`${VISION}/vision_bundle.mjs`);
        const files = await FilesetResolver.forVisionTasks(`${VISION}/wasm`);
        const make = (delegate) => ImageSegmenter.createFromOptions(files, {
          baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: "VIDEO", outputCategoryMask: false, outputConfidenceMasks: true,
        });
        // 모델에 넣는 그림이 작아(256px) CPU 로도 충분히 빠르다. GPU 는 그래픽 카드에 따라 브라우저가 멈추는 일이 있어 쓰지 않는다
        this.seg = await make("CPU");
        this.state = "ready";
      } catch (e) {
        console.warn("cutout:", e?.message || e);
        this.state = "error";
      }
    })();
    return this.loading;
  }

  /** 사람만 남긴 그림(카메라와 같은 크기 캔버스). 준비가 안 됐으면 null */
  person(video) {
    if (this.state !== "ready" || !video.videoWidth) return null;
    const vw = video.videoWidth, vh = video.videoHeight;
    // 모델에는 작은 그림을 넣는다(빠름). 가장자리는 크게 늘릴 때 부드러워진다
    const sw = 256, sh = Math.max(64, Math.round((256 * vh) / vw));
    if (this.small.width !== sw || this.small.height !== sh) { this.small.width = sw; this.small.height = sh; this.prev = null; }
    const now = performance.now();
    const gap = Math.min(150, this.cost * 1.5);   // 빠른 기기는 매번, 느린 기기는 사이를 두고(그동안은 앞 모양을 그대로 씀)
    if (video.currentTime !== this.lastVideoTime && now - this.lastRun >= gap) {
      this.lastVideoTime = video.currentTime;
      this.lastRun = now;
      const sc = this.small.getContext("2d", { willReadFrequently: true });
      sc.drawImage(video, 0, 0, sw, sh);
      const ts = Math.max(this.lastTs + 1, performance.now());
      this.lastTs = ts;
      try {
        this.seg.segmentForVideo(this.small, ts, (res) => {
          const m = res.confidenceMasks?.[0];
          if (!m) return;
          const data = m.getAsFloat32Array(), mw = m.width, mh = m.height;
          if (this.mask.width !== mw || this.mask.height !== mh) { this.mask.width = mw; this.mask.height = mh; this.prev = null; }
          const mc = this.mask.getContext("2d");
          const img = mc.createImageData(mw, mh), px = img.data;
          if (!this.prev || this.prev.length !== data.length) this.prev = new Float32Array(data.length);
          const prev = this.prev;
          for (let i = 0; i < data.length; i++) {
            // 가장자리를 또렷하게(0.3~0.75 사이를 부드럽게 잇기) + 앞 장면과 섞어 깜빡임을 줄인다
            let v = (data[i] - 0.3) / 0.45; v = v < 0 ? 0 : v > 1 ? 1 : v; v = v * v * (3 - 2 * v);
            v = prev[i] * 0.35 + v * 0.65; prev[i] = v;
            const j = i * 4; px[j] = px[j + 1] = px[j + 2] = 255; px[j + 3] = v * 255;
          }
          mc.putImageData(img, 0, 0);
          m.close?.();
        });
      } catch (e) { console.warn("segment:", e?.message || e); }
      const spent = performance.now() - now;
      this.cost = this.cost ? this.cost * 0.8 + spent * 0.2 : spent;
    }
    if (!this.mask.width) return null;
    // 사람 그림은 영상 높이(this.maxH: 화질)까지만 만든다. 낮은 화질에서는 작게 만들어 태블릿 부담을 줄인다
    const k = Math.min(1, (this.maxH || 720) * 1.2 / vh), ow = Math.round(vw * k), oh = Math.round(vh * k);
    if (this.out.width !== ow || this.out.height !== oh) { this.out.width = ow; this.out.height = oh; }
    const oc = this.out.getContext("2d");
    oc.globalCompositeOperation = "copy";
    oc.imageSmoothingEnabled = true; oc.imageSmoothingQuality = "medium";
    oc.drawImage(this.mask, 0, 0, ow, oh);
    oc.globalCompositeOperation = "source-in";
    oc.drawImage(video, 0, 0, ow, oh);
    oc.globalCompositeOperation = "source-over";
    return this.out;
  }
}
