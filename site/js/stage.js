// 무대: 화면에 보이는 그림이 그대로 녹화된다(미리 보기 = 녹화 결과).
//   배경 사용: 배경(기본 그림·사진 또는 내 사진) + 사람(배경 지운 카메라) + 데스크·방송 이름·이름표 + 자막
//   배경 미사용: 카메라 화면 그대로 + 자막(적었을 때만)
import { W, H, drawBackground, drawCover, drawDesk, drawCaption, drawNameTag, drawShowName } from "./art.js";
import { onScreen, POSITIONS, SIZES } from "./data.js";

/** scene = 장면(state.scenes 의 하나), myPhotos = { 장면 번호: 학생이 고른 배경 사진 } */
export function drawStage(ctx, { scene, state, camera, cutout, myPhotos = {} }) {
  const set = scene, type = scene.type;
  ctx.setTransform(ctx.canvas.width / W, 0, 0, ctx.canvas.height / H, 0, 0);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  // 배경 지우기를 아직(또는 끝내) 쓸 수 없으면 카메라 화면을 그대로 보여 준다
  const person = set.useBg && camera.ready ? cutout.person(camera.video) : null;

  if (set.useBg) {
    const mine = set.bg === "photo" ? myPhotos[scene.id] : null;
    if (mine) drawCover(ctx, mine);
    else drawBackground(ctx, type, set.bg === "photo" ? "" : set.bg);
  }

  if (camera.ready && !set.useBg) {
    // 그대로 녹화: 카메라 화면을 잘라내지 않고 가운데에 맞춘다
    const video = camera.video, ratio = video.videoWidth / video.videoHeight;
    const h = Math.min(H, W / ratio), w = h * ratio;
    ctx.save();
    if (camera.mirrored) { ctx.translate(W, 0); ctx.scale(-1, 1); }
    ctx.drawImage(video, (W - w) / 2, (H - h) / 2, w, h);
    ctx.restore();
  } else if (camera.ready) {
    // 배경 사용: 서 있는 곳(왼쪽·가운데·오른쪽)과 크기(작게·보통·크게)는 기상캐스터 스튜디오와 같다.
    // 카메라 화면 맨 위가 영상 안(머리 위 여유 40)에 오게 해 머리가 잘리지 않게, 아래는 화면 밖으로 나가도 된다.
    // 배경 지우기 준비 중에는 카메라 화면을 작게 겹쳐 서는 자리를 맞출 수 있게 한다
    const video = camera.video, ratio = video.videoWidth / video.videoHeight;
    const cx = W * (POSITIONS[set.pos] ?? 0.5);
    const h = person ? H * (SIZES[set.size] ?? 1) : 460, w = h * ratio;
    const y = person ? Math.max(40, H - h) : H - h;
    ctx.save();
    if (camera.mirrored) { ctx.translate(cx * 2, 0); ctx.scale(-1, 1); }
    ctx.drawImage(person || video, cx - w / 2, y, w, h);
    ctx.restore();
  }

  if (set.useBg) {
    // 앵커 데스크(640~)·자막과 겹치지 않게 이름표를 위로. 두 명이면 위로 한 줄 더 쌓는다
    const desk = type === "studio" && !!set.desk;   // 앵커 데스크는 뉴스룸 장면만
    const tagY = desk || set.caption.trim() ? 548 : 610;
    const stack = (list, side) => list.forEach(([role, name], i) => drawNameTag(ctx, role, name, side, tagY - i * 62));
    const tags = (ids, side) => stack(onScreen(scene, ids), side);
    if (desk) drawDesk(ctx, set.bg);
    if (type === "studio") tags(["anchor"], "left");
    else if (type === "street") {
      tags(["reporter", "reporter2"], "left");
      tags(["citizen", "citizen2"], "right");
    } else {
      // 직접 만든 장면: 등장인물을 적은 차례대로 왼쪽·오른쪽에 번갈아
      const all = onScreen(scene);
      stack(all.filter((_, i) => i % 2 === 0), "left");
      stack(all.filter((_, i) => i % 2 === 1), "right");
    }
    drawShowName(ctx, state.show);
  }
  drawCaption(ctx, type, set.caption);
}
