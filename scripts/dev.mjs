// 로컬 확인용 서버. 배포에는 쓰지 않는다.
//   node scripts/dev.mjs   → http://localhost:8788/newscaster/  (로그인 없이 열림: 앱이 guest 로 연다)
// 공통 파일(/shared/…)은 옆에 내려받은 포털 저장소(../edu-hub)에서 읽기만 한다.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join, normalize, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const portal = process.env.PORTAL_DIR || join(root, "..", "edu-hub");
const port = Number(process.env.PORT) || 8788;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".json": "application/json", ".webp": "image/webp", ".webmanifest": "application/manifest+json" };
const MOUNTS = [["/newscaster/", join(root, "site")], ["/shared/", join(portal, "packages", "shared")]];

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (path === "/" || path === "/newscaster") { res.writeHead(302, { Location: "/newscaster/" }).end(); return; }
    const mount = MOUNTS.find(([prefix]) => path.startsWith(prefix));
    if (!mount) throw new Error("not found");
    const [prefix, dir] = mount;
    let file = normalize(join(dir, path.slice(prefix.length) || "index.html"));
    if (!file.startsWith(dir + sep)) throw new Error("outside");
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": `${TYPES[extname(file)] || "application/octet-stream"}; charset=utf-8`, "Cache-Control": "no-store" }).end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("없는 파일이에요");
  }
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/newscaster/`));
