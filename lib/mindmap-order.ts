// Ajustes a mano del mapa esquemático, por línea: orden de filas (claves de
// MindMapNode.key del sitio: nombre normalizado, zona y pasada de la parada),
// orden de columnas (ramales de izquierda a derecha, ej. "8A") y ramales
// principales (cada uno con los suyos a la izquierda y a la derecha, ver
// MindMapAxis del sitio). Se guardan en local-data/mindmap-order.json
// ({ "8": { order, lanes, axes } }) y se publican al sitio como
// public/mindmap-order/{ref}.json. Sin ajustes, el sitio usa el orden
// automático. El sitio ignora lo que ya no exista (paradas desmarcadas, ramales
// borrados o recortados) y ubica solo lo nuevo.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "fs"
import path from "path"
import type { MindMapAxis } from "@/lib/site/mind-map"
import { axisList } from "@/lib/site/mind-map-source"

const FILE = path.join(process.cwd(), "local-data", "mindmap-order.json")
const SITE_PUBLIC_DIR = "C:/Users/nicoc/Desktop/Nicolás/Proyecto bondis/Blog/Página web 2/public"
const SITE_ORDER_DIR = path.join(SITE_PUBLIC_DIR, "mindmap-order")

export interface MindMapManual {
  order: string[] | null
  lanes: string[] | null
  axes: MindMapAxis[] | null
}

const stringList = (v: unknown): string[] | null => {
  if (!Array.isArray(v)) return null
  const list = v.filter((k): k is string => typeof k === "string" && k.trim() !== "")
  return list.length > 0 ? list : null
}

function readAll(): Record<string, unknown> {
  if (!existsSync(FILE)) return {}
  try {
    const data = JSON.parse(readFileSync(FILE, "utf8"))
    return data && typeof data === "object" ? data : {}
  } catch {
    return {}
  }
}

function writeAll(data: Record<string, unknown>) {
  const tmp = `${FILE}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2))
  renameSync(tmp, FILE)
}

export function getMindMapManual(ref: string): MindMapManual {
  const entry = readAll()[ref]
  // Formato anterior: solo la lista de filas.
  if (Array.isArray(entry)) return { order: stringList(entry), lanes: null, axes: null }
  const e = (entry ?? {}) as { order?: unknown; lanes?: unknown; axes?: unknown }
  return { order: stringList(e.order), lanes: stringList(e.lanes), axes: axisList(e.axes) }
}

// Lo que se guarda (y se publica): solo lo que tiene algo.
function compact({ order, lanes, axes }: MindMapManual) {
  return { ...(order ? { order } : {}), ...(lanes ? { lanes } : {}), ...(axes ? { axes } : {}) }
}

// null en todo = volver a todo automático.
export function setMindMapManual(ref: string, manual: MindMapManual) {
  const all = readAll()
  const clean = { order: stringList(manual.order), lanes: stringList(manual.lanes), axes: axisList(manual.axes) }
  if (clean.order || clean.lanes || clean.axes) all[ref] = compact(clean)
  else delete all[ref]
  writeAll(all)
}

// Copia los ajustes guardados al sitio (o borra el archivo si no hay).
export function publishMindMapManual(ref: string): "published" | "removed" | "none" {
  const manual = getMindMapManual(ref)
  const file = path.join(SITE_ORDER_DIR, `${ref}.json`)
  if (!manual.order && !manual.lanes && !manual.axes) {
    if (!existsSync(file)) return "none"
    unlinkSync(file)
    return "removed"
  }
  mkdirSync(SITE_ORDER_DIR, { recursive: true })
  const content = JSON.stringify(compact(manual))
  // Sin cambios no se reescribe (así git no lo marca como modificado).
  if (existsSync(file) && readFileSync(file, "utf8") === content) return "none"
  writeFileSync(file, content)
  return "published"
}

// Lo usa la nube ("Publicar todo"): publica el orden de todas las líneas que
// tienen ajustes y borra del sitio los de las líneas que volvieron a automático.
export function publishAllMindMapManual(): { published: number; removed: number; total: number } {
  const refs = new Set(Object.keys(readAll()))
  if (existsSync(SITE_ORDER_DIR)) {
    for (const f of readdirSync(SITE_ORDER_DIR)) if (f.endsWith(".json")) refs.add(f.slice(0, -5))
  }
  let published = 0
  let removed = 0
  let total = 0
  for (const ref of refs) {
    const r = publishMindMapManual(ref)
    if (r === "published") published++
    if (r === "removed") removed++
    const { order, lanes, axes } = getMindMapManual(ref)
    if (order || lanes || axes) total++
  }
  return { published, removed, total }
}
