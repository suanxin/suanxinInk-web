import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, "_site");

const COPY_FILES = [
  ["landing.html", "index.html"],
  ["landing.html", "landing.html"],
  ["board.html", "board.html"],
  ["sdk-demo.html", "sdk-demo.html"],
  ["assets/icon.ico", "favicon.ico"]
];

const COPY_DIRS = [
  "src",
  "assets",
  "docs"
];

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

for (const [srcRel, dstRel] of COPY_FILES) {
  const src = path.join(ROOT, srcRel);
  const dst = path.join(OUT_DIR, dstRel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

for (const dirRel of COPY_DIRS) {
  const src = path.join(ROOT, dirRel);
  const dst = path.join(OUT_DIR, dirRel);
  if (fs.existsSync(src)) {
    fs.cpSync(src, dst, { recursive: true });
  }
}

// Disable Jekyll processing on GitHub Pages
fs.writeFileSync(path.join(OUT_DIR, ".nojekyll"), "");

console.log(`Built static site into ${OUT_DIR}`);
