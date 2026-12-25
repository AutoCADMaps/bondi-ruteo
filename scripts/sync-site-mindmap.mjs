// Copia del sitio (Página web 2) el código del mapa esquemático, para que Ruteo
// lo arme y lo dibuje solo, sin tener el sitio prendido. El original es el del
// sitio: estas copias NO se editan a mano (se pisan cada vez que corre esto).
//
// Corre solo antes de `npm run dev` (predev). A mano:
//   node scripts/sync-site-mindmap.mjs
//
// Destino: lib/site/ y components/site/ (más public/metrobus.png y
// public/bondi-maps-logo.png). Los imports
// entre archivos copiados se reescriben para apuntar a las copias; el resto
// (por ejemplo @/components/ui/dialog o @/lib/utils) usa los de Ruteo.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs"
import { dirname, join, resolve } from "path"
import { fileURLToPath } from "url"

const RUTEO = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SITE = resolve(RUTEO, "..", "Página web 2")

const LIB = ["detours.ts", "mind-map.ts", "mind-map-source.ts", "mind-map-icons.ts", "ramal-utils.ts", "ramal-links.json", "ref-label.ts", "share-mind-map.ts"]
const COMPONENTS = ["mind-map-view.tsx", "mind-map-icon.tsx", "report-ui.tsx"]

const HEADER = "// ARCHIVO COPIADO DEL SITIO por scripts/sync-site-mindmap.mjs: no editar acá,\n// editar el original en Página web 2 (se pisa en cada npm run dev).\n"

if (!existsSync(join(SITE, "lib", "mind-map.ts"))) {
  console.log(`sync-site-mindmap: no encontré el sitio en ${SITE}; se usan las copias que ya hay.`)
  process.exit(0)
}

const libNames = new Set(LIB.map((f) => f.replace(/\.(tsx?|json)$/, "")))
const compNames = new Set(COMPONENTS.map((f) => f.replace(/\.tsx?$/, "")))

function rewriteImports(src) {
  return src
    .replace(/(["'])@\/lib\/([\w-]+)\1/g, (m, q, name) => (libNames.has(name) ? `${q}@/lib/site/${name}${q}` : m))
    .replace(/(["'])@\/components\/([\w-]+)\1/g, (m, q, name) => (compNames.has(name) ? `${q}@/components/site/${name}${q}` : m))
}

function writeIfChanged(file, content) {
  if (existsSync(file) && readFileSync(file, "utf8") === content) return false
  writeFileSync(file, content)
  return true
}

let changed = 0
const outLib = join(RUTEO, "lib", "site")
const outComp = join(RUTEO, "components", "site")
mkdirSync(outLib, { recursive: true })
mkdirSync(outComp, { recursive: true })

for (const f of LIB) {
  let src = readFileSync(join(SITE, "lib", f), "utf8")
  if (f.endsWith(".json")) {
    if (writeIfChanged(join(outLib, f), src)) changed++
    continue
  }
  src = rewriteImports(src)
  if (f === "mind-map-source.ts") {
    // En Ruteo los archivos publicados están en public/ del sitio, no del proceso.
    const from = 'const PUBLIC_DIR = path.join(process.cwd(), "public")'
    if (!src.includes(from)) throw new Error("sync-site-mindmap: cambió PUBLIC_DIR en lib/mind-map-source.ts del sitio; actualizar este script.")
    src = src.replace(from, `const PUBLIC_DIR = ${JSON.stringify(join(SITE, "public").replace(/\\/g, "/"))}`)
  }
  // "use client" tiene que seguir siendo la primera línea.
  const m = /^(\s*["']use client["'];?\s*\r?\n)/.exec(src)
  src = m ? m[1] + HEADER + src.slice(m[1].length) : HEADER + src
  if (writeIfChanged(join(outLib, f), src)) changed++
}

for (const f of COMPONENTS) {
  let src = rewriteImports(readFileSync(join(SITE, "components", f), "utf8"))
  const m = /^(\s*["']use client["'];?\s*\r?\n)/.exec(src)
  src = m ? m[1] + HEADER + src.slice(m[1].length) : HEADER + src
  if (writeIfChanged(join(outComp, f), src)) changed++
}

// Imágenes que usa el esquema: el logo del Metrobús (dibujo) y el de Bondi
// Maps (pie de la imagen al compartir o descargar).
for (const img of ["metrobus.png", "bondi-maps-logo.png"]) {
  const from = join(SITE, "public", img)
  const to = join(RUTEO, "public", img)
  if (existsSync(from) && (!existsSync(to) || !readFileSync(from).equals(readFileSync(to)))) {
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
    changed++
  }
}

console.log(`sync-site-mindmap: ${changed === 0 ? "sin cambios" : `${changed} archivo(s) actualizado(s)`}`)
