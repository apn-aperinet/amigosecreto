// Gera os ícones PNG do Amigo Secreto a partir de SVG inline.
// Requer: npm install --save-dev sharp
// Uso: npm run icons
const path = require("path");
const fs = require("fs");

const BRAND = "#B91C1C";
const ICONS_DIR = path.join(__dirname, "..", "public", "icons");

const LOGO_PATHS = `
  <rect x="10" y="27" width="44" height="27" rx="3" fill="white"/>
  <rect x="8"  y="20" width="48" height="10" rx="3" fill="rgba(255,255,255,0.88)"/>
  <rect x="26" y="20" width="12" height="34" fill="#FCD34D"/>
  <rect x="8"  y="23" width="48" height="5"  fill="#FCD34D"/>
  <path d="M32 20 C26 10 12 12 12 20" stroke="#FCD34D" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M32 20 C38 10 52 12 52 20" stroke="#FCD34D" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="32" cy="20" r="5" fill="#F59E0B"/>
`;

function makeSvg(size, pct = 0.6) {
  const margin = ((1 - pct) / 2) * size;
  const logoSize = size * pct;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${size * 0.18}" fill="${BRAND}"/>
  <g transform="translate(${margin},${margin}) scale(${logoSize / 64})">
    ${LOGO_PATHS}
  </g>
</svg>`;
}

async function run() {
  let sharp;
  try { sharp = require("sharp"); }
  catch { console.error("sharp não instalado. Rode: npm install --save-dev sharp"); process.exit(1); }

  fs.mkdirSync(ICONS_DIR, { recursive: true });

  const tasks = [
    { file: "icon-192.png",          size: 192, pct: 0.60 },
    { file: "icon-512.png",          size: 512, pct: 0.60 },
    { file: "icon-512-maskable.png", size: 512, pct: 0.40 },
  ];

  for (const t of tasks) {
    const svg = Buffer.from(makeSvg(t.size, t.pct));
    await sharp(svg).png().toFile(path.join(ICONS_DIR, t.file));
    console.log("Gerado:", t.file);
  }
  console.log("Ícones gerados em", ICONS_DIR);
}

run().catch((e) => { console.error(e); process.exit(1); });
