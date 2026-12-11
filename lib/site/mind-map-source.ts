// ARCHIVO COPIADO DEL SITIO por scripts/sync-site-mindmap.mjs: no editar acá,
// editar el original en Página web 2 (se pisa en cada npm run dev).
// Arma los datos de entrada del mapa mental (ver lib/mind-map.ts) leyendo
// archivos ya publicados en public/ — variants (trazado/ramales de la línea)
// y stops (paradas por ramal, con la marca "mindMap"). Solo lee disco, nunca
// pega a Firebase ni a ninguna API externa: exactamente los mismos archivos
// estáticos que ya sirve el sitio.
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import { buildMindMap, type MindMapAxis, type MindMapManual, type MindMapResult } from "./mind-map"
import { ramalGroupOf } from "./ramal-utils"

const PUBLIC_DIR = "C:/Users/nicoc/Desktop/Nicolás/Proyecto bondis/Blog/Página web 2/public"

interface StopFileRow {
  lat: number
  lng: number
  name?: string
  order: number
  mindMap?: boolean
  // Símbolo elegido a mano (formato anterior, uno solo) y símbolos (varios).
  mindMapIcon?: string
  mindMapIcons?: string[]
  mindMapName?: string
  combos?: { r: string; c: string }[]
  // Parada del Metrobús (carril exclusivo): se marca en Ruteo.
  metrobus?: boolean
}

function readGz(rel: string): unknown | null {
  const file = path.join(PUBLIC_DIR, rel)
  if (!existsSync(file)) return null
  try {
    return JSON.parse(gunzipSync(readFileSync(file)).toString("utf-8"))
  } catch {
    return null
  }
}

const stringList = (v: unknown): string[] | null =>
  Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : null

// Ramales principales (ver MindMapAxis): lista de { principal, members? }
// ("left"/"right", de una versión anterior, cuentan como miembros).
export function axisList(v: unknown): MindMapAxis[] | null {
  if (!Array.isArray(v)) return null
  const list = v
    .filter((a): a is { principal: string; members?: unknown; left?: unknown; right?: unknown } => !!a && typeof a === "object" && typeof (a as { principal?: unknown }).principal === "string")
    .map((a) => ({ principal: a.principal, members: [...(stringList(a.members) ?? []), ...(stringList(a.left) ?? []), ...(stringList(a.right) ?? [])] }))
  return list.length > 0 ? list : null
}

// Orden de filas y de columnas y ramales principales elegidos a mano en Ruteo
// (public/mindmap-order/{ref}.json: { order?, lanes?, axes? }, lo escribe Ruteo al
// publicar). Sin archivo, o con un archivo roto, todo es automático.
export function readMindMapManual(ref: string): MindMapManual | null {
  const file = path.join(PUBLIC_DIR, "mindmap-order", `${ref}.json`)
  if (!existsSync(file)) return null
  try {
    const data = JSON.parse(readFileSync(file, "utf-8")) as { order?: unknown; lanes?: unknown; axes?: unknown }
    const order = stringList(data?.order)
    const lanes = stringList(data?.lanes)
    const axes = axisList(data?.axes)
    return order || lanes || axes ? { order, lanes, axes } : null
  } catch {
    return null
  }
}

// manual: undefined = lo publicado; null = nada (automático); un objeto = esos
// ajustes (vista previa desde Ruteo, sin publicar).
export function buildLineMindMap(ref: string, manual?: MindMapManual | null): MindMapResult | null {
  const variants = readGz(`variants/${ref}.json.gz`) as
    | { elements?: { type: string; id: string | number; tags?: { name?: string; colour?: string } }[] }
    | null
  const relations = (variants?.elements ?? []).filter((e) => e.type === "relation")
  if (relations.length === 0) return null

  // Ida y vuelta de un mismo ramal recorren las mismas paradas en sentido
  // contrario. Antes se usaba una sola dirección y se tiraba la otra
  // entera para no formar un ciclo — pero eso perdía las paradas
  // marcadas que estuvieran solo en la dirección descartada. En vez de
  // tirar una, se normalizan las dos al mismo sentido: la vuelta (id que
  // termina en ".") se recorre al revés, así queda alineada con la ida y
  // ninguna parada marcada se pierde.
  const ramales = relations
    .map((rel) => {
      const id = String(rel.id)
      const rows = (readGz(`stops/${id}.json.gz`) as StopFileRow[] | null) ?? []
      const isVuelta = id.endsWith(".")
      let marked = rows.filter((r) => r.mindMap === true).sort((a, b) => a.order - b.order)
      if (isVuelta) marked = marked.reverse()
      // Si la parada tiene un nombre propio para el mapa mental, ese es el que
      // se dibuja y con el que se funden paradas de distintos ramales.
      // Metrobús: un tramo entre dos paradas marcadas es de Metrobús solo si TODAS
      // las paradas del ramal que hay entre una y otra también lo son. Si en el
      // medio hay una parada común, el carril exclusivo se cortó (son corredores
      // distintos) y la banda no los une.
      const allSorted = [...rows].sort((a, b) => a.order - b.order)
      const metroBetween = (a: StopFileRow, b: StopFileRow) => {
        if (a.metrobus !== true || b.metrobus !== true) return false
        const lo = Math.min(a.order, b.order)
        const hi = Math.max(a.order, b.order)
        return allSorted.every((r) => r.order <= lo || r.order >= hi || r.metrobus === true)
      }
      const stops = marked.map((r, i) => {
        const alias = r.mindMapName?.trim()
        return {
          lat: r.lat, lng: r.lng,
          name: alias || (r.name ?? ""),
          rawName: alias ? r.name ?? "" : undefined,
          icons: Array.isArray(r.mindMapIcons) && r.mindMapIcons.length > 0
            ? r.mindMapIcons
            : r.mindMapIcon ? [r.mindMapIcon] : undefined,
          combos: r.combos,
          metrobus: r.metrobus === true,
          metroToNext: i < marked.length - 1 ? metroBetween(r, marked[i + 1]) : false,
        }
      })
      return {
        ramalRef: id,
        // Ida y vuelta de un mismo ramal (y los ramales enlazados) van por el
        // mismo carril del esquema.
        group: ramalGroupOf(id),
        name: rel.tags?.name ?? id,
        color: rel.tags?.colour ? `#${rel.tags.colour.replace(/^#/, "")}` : "#7F00FF",
        stops,
      }
    })
    .filter((r) => r.stops.length > 0)

  if (ramales.length === 0) return null
  return buildMindMap(ramales, ref, manual === undefined ? readMindMapManual(ref) : manual)
}
