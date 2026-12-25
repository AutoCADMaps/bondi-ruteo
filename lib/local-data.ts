// Almacén local del editor: líneas, carpetas y paradas viven en
// local-data/ (dentro de este proyecto), NO en Firebase. Las rutas del
// admin (/api/admin/custom-lines, /api/admin/stops, /api/admin/line-folders)
// leen y escriben acá — Firestore queda como backup al que se le pega
// solo con el botón "Sincronizar" (ver app/api/admin/sync/push/route.ts),
// nunca en el uso normal del editor.
//
// Caché en memoria por proceso: se arma una sola vez leyendo local-data/
// (rápido, son archivos chicos) y de ahí en más las lecturas son
// instantáneas; cada escritura actualiza la caché Y el archivo en disco
// (write-through), así que sobrevive a un reinicio del servidor.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync, unlinkSync } from "fs"
import path from "path"
import { randomUUID } from "crypto"
import { getAllSiteLineZones } from "@/lib/zones"

const ROOT = path.join(process.cwd(), "local-data")
const LINES_DIR = path.join(ROOT, "lines")
const FOLDERS_FILE = path.join(ROOT, "folders.json")
const STOPS_FILE = path.join(ROOT, "stops.json")

export interface LatLon { lat: number; lon: number }

export interface CustomLine {
  id: string
  ref: string
  ramalRef?: string
  name: string
  color: string
  points: LatLon[]
  visible: boolean
  discontinued?: boolean
  // Fraccionado: ids de los ramales de los que este hace solo una parte (uno
  // por ramal, ida o vuelta). Vale para la ida y la vuelta. Va por id y no por
  // ref para que no se rompa al cambiarle el ref a un ramal.
  fractionOf?: string[]
  // Unificado: ids de ramales que cuentan como el mismo que este para los
  // colectivos en vivo y el esquema (ver lib/ramal-unify.ts).
  unifiedWith?: string[]
  // Unido: ids de ramales que con este forman un solo recorrido; cuentan como
  // uno y se dibujan juntos en la página (ver lib/ramal-unify.ts).
  joinedWith?: string[]
  folderId: string | null
  order?: number
  createdAt: number
  updatedAt: number
}

export interface LineFolder {
  id: string
  name: string
  createdAt: number
  order: number
  parentId: string | null
}

export type StopStatus = "confirmed" | "userConfirmed" | "unsure" | "invented" | "unused"

export interface StopLineRef { ramalRef: string; order: number }

export interface Stop {
  id: string
  lat: number
  lng: number
  name: string
  lines: StopLineRef[]
  status?: StopStatus
  note?: string
  // Descripción pública (aclaraciones que se ven en la página, ej. "Solo de
  // lunes a viernes"). A diferencia de "note", sale publicada.
  description?: string
  mindMap?: boolean
  // Símbolo elegido a mano para el mapa mental (clave de lib/mind-map-icons.ts).
  // Vacío = el sitio lo decide por el comienzo del nombre de la parada.
  mindMapIcon?: string
  // Símbolos elegidos a mano (uno o varios, en orden). Si está, manda sobre
  // mindMapIcon (que queda con el primero, por compatibilidad).
  mindMapIcons?: string[]
  // Nombre que se muestra en el mapa mental en lugar del nombre real de la
  // parada (ej. "Belgrano y España" -> "Avellaneda"). Vacío = el mismo nombre.
  mindMapName?: string
  // Líneas (ref) en cuyo mapa mental aparece la parada, cuando se comparte entre
  // varias. Vacío o ausente = en todas las que la usan.
  mindMapLines?: string[]
  // Parada del sistema Metrobús (carril exclusivo).
  metrobus?: boolean
  // Dársena (número, letra o texto corto, ej. "12" o "A - B"). Vacío = no es
  // una dársena. Por ahora queda solo en Ruteo: no se publica en la página.
  darsena?: string
  createdAt: number
  updatedAt: number
}

function safeFileName(ref: string): string {
  const clean = String(ref).replace(/[^A-Za-z0-9._-]/g, "_")
  return clean || "_sin-ref"
}

function writeJson(file: string, data: unknown) {
  mkdirSync(path.dirname(file), { recursive: true })
  // Escritura atómica: a un archivo temporal y rename — así un corte a mitad
  // de escritura (cierre del proceso, etc.) nunca deja el archivo real
  // truncado o corrupto.
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(data, null, 1))
  renameSync(tmp, file)
}

function readJson<T>(file: string, fallback: T): T {
  if (!existsSync(file)) return fallback
  try {
    return JSON.parse(readFileSync(file, "utf-8")) as T
  } catch {
    return fallback
  }
}

// ---------------------------------------------------------------- líneas
let linesById: Map<string, CustomLine> | null = null
let lineFileOfId: Map<string, string> | null = null // id -> nombre de archivo (sin .json)

function loadLines() {
  if (linesById) return
  linesById = new Map()
  lineFileOfId = new Map()
  mkdirSync(LINES_DIR, { recursive: true })
  for (const f of readdirSync(LINES_DIR)) {
    if (!f.endsWith(".json")) continue
    const file = f.replace(/\.json$/, "")
    const data = readJson<{ ref: string; lines: CustomLine[] }>(path.join(LINES_DIR, f), { ref: "", lines: [] })
    for (const line of data.lines) {
      linesById.set(line.id, line)
      lineFileOfId.set(line.id, file)
    }
  }
}

function persistLineFile(file: string) {
  const group = [...linesById!.values()].filter((l) => lineFileOfId!.get(l.id) === file)
  if (group.length === 0) {
    const p = path.join(LINES_DIR, `${file}.json`)
    if (existsSync(p)) unlinkSync(p)
    return
  }
  writeJson(path.join(LINES_DIR, `${file}.json`), { ref: group[0].ref, lines: group })
}

export function getAllLines(): CustomLine[] {
  loadLines()
  return [...linesById!.values()]
}

export function getLine(id: string): CustomLine | null {
  loadLines()
  return linesById!.get(id) ?? null
}

export function createLine(input: Omit<CustomLine, "id">): CustomLine {
  loadLines()
  const line: CustomLine = { ...input, id: randomUUID() }
  const file = safeFileName(line.ref)
  linesById!.set(line.id, line)
  lineFileOfId!.set(line.id, file)
  persistLineFile(file)
  return line
}

export function updateLine(id: string, patch: Partial<Omit<CustomLine, "id">>): CustomLine | null {
  loadLines()
  const current = linesById!.get(id)
  if (!current) return null
  const updated: CustomLine = { ...current, ...patch }
  linesById!.set(id, updated)

  const oldFile = lineFileOfId!.get(id)!
  const newFile = safeFileName(updated.ref)
  if (newFile !== oldFile) {
    lineFileOfId!.set(id, newFile)
    persistLineFile(oldFile) // ya sin esta línea
    persistLineFile(newFile)
  } else {
    persistLineFile(oldFile)
  }
  return updated
}

export function deleteLine(id: string): boolean {
  loadLines()
  if (!linesById!.has(id)) return false
  const file = lineFileOfId!.get(id)!
  linesById!.delete(id)
  lineFileOfId!.delete(id)
  persistLineFile(file)
  return true
}

// Actualiza varias líneas a la vez (reorder): agrupa por archivo para
// escribir cada uno una sola vez, no una vez por línea.
export function updateLinesBulk(patches: { id: string; patch: Partial<Omit<CustomLine, "id">> }[]) {
  loadLines()
  const touchedFiles = new Set<string>()
  for (const { id, patch } of patches) {
    const current = linesById!.get(id)
    if (!current) continue
    const updated = { ...current, ...patch }
    linesById!.set(id, updated)
    const oldFile = lineFileOfId!.get(id)!
    const newFile = safeFileName(updated.ref)
    if (newFile !== oldFile) {
      lineFileOfId!.set(id, newFile)
      touchedFiles.add(oldFile)
    }
    touchedFiles.add(newFile)
  }
  for (const f of touchedFiles) persistLineFile(f)
}

// ---------------------------------------------------------------- carpetas
let folders: LineFolder[] | null = null

function loadFolders() {
  if (folders) return
  folders = readJson<LineFolder[]>(FOLDERS_FILE, [])
}
function persistFolders() {
  writeJson(FOLDERS_FILE, folders)
}

export function getFolders(): LineFolder[] {
  loadFolders()
  return [...folders!]
}
export function createFolder(input: Omit<LineFolder, "id">): LineFolder {
  loadFolders()
  const folder: LineFolder = { ...input, id: randomUUID() }
  folders!.push(folder)
  persistFolders()
  return folder
}
export function updateFolder(id: string, patch: Partial<Omit<LineFolder, "id">>): LineFolder | null {
  loadFolders()
  const idx = folders!.findIndex((f) => f.id === id)
  if (idx === -1) return null
  folders![idx] = { ...folders![idx], ...patch }
  persistFolders()
  return folders![idx]
}
export function deleteFolder(id: string) {
  loadFolders()
  folders = folders!.filter((f) => f.id !== id)
  persistFolders()
}
export function updateFoldersBulk(patches: { id: string; patch: Partial<Omit<LineFolder, "id">> }[]) {
  loadFolders()
  for (const { id, patch } of patches) {
    const idx = folders!.findIndex((f) => f.id === id)
    if (idx !== -1) folders![idx] = { ...folders![idx], ...patch }
  }
  persistFolders()
}

// ---------------------------------------------------------------- paradas
let stopsById: Map<string, Stop> | null = null

function loadStops() {
  if (stopsById) return
  const list = readJson<Stop[]>(STOPS_FILE, [])
  stopsById = new Map(list.map((s) => [s.id, s]))
}
function persistStops() {
  writeJson(STOPS_FILE, [...stopsById!.values()])
}

export function getAllStops(): Stop[] {
  loadStops()
  return [...stopsById!.values()]
}
export function createStop(input: Omit<Stop, "id">): Stop {
  loadStops()
  const stop: Stop = { ...input, id: randomUUID() }
  stopsById!.set(stop.id, stop)
  persistStops()
  return stop
}
export function updateStop(id: string, patch: Partial<Omit<Stop, "id">>): Stop | null {
  loadStops()
  const current = stopsById!.get(id)
  if (!current) return null
  const updated = { ...current, ...patch }
  stopsById!.set(id, updated)
  persistStops()
  return updated
}
export function deleteStop(id: string): boolean {
  loadStops()
  if (!stopsById!.has(id)) return false
  stopsById!.delete(id)
  persistStops()
  return true
}
// Cambia el código de ramal en todas las paradas asignadas a él (mismo punto
// del trazado), de una sola vez y en el servidor. Lo usa el guardado de un
// ramal cuando cambia su código: antes eso lo hacía solo la pantalla de Ruteo
// y dependía de que después se guardaran las paradas; si ese guardado no
// llegaba, el disco quedaba con las paradas en el código viejo y al reusar ese
// código otro ramal se las quedaba (caso 29A / 29A., dic 2026).
export function renameStopRamalRef(oldRef: string, newRef: string): number {
  loadStops()
  const from = oldRef.trim(), to = newRef.trim()
  if (!from || !to || from === to) return 0
  let changed = 0
  const now = Date.now()
  for (const [id, s] of stopsById!) {
    if (!s.lines.some((l) => l.ramalRef.trim() === from)) continue
    stopsById!.set(id, { ...s, lines: s.lines.map((l) => (l.ramalRef.trim() === from ? { ...l, ramalRef: to } : l)), updatedAt: now })
    changed++
  }
  if (changed > 0) persistStops()
  return changed
}

// ---------------------------------------------------------------- zonas
// Partidos y localidades de cada línea (por "ref", no por ramal). Se guardan
// aparte de las líneas para no tocar sus archivos; se publican a
// public/lines.json del sitio con /api/admin/line-zones/publish.
// Los nombres son los mismos que usa el sitio: "Partido de La Plata",
// "Comuna 4", "Villa Adelina (Vicente López)" para localidades homónimas.
const ZONES_FILE = path.join(ROOT, "line-zones.json")

// operator (empresa) y owner (grupo) solo se guardan si se cambiaron en Ruteo
// respecto de lines.json; sin ellos, manda lo que dice lines.json.
export interface LineZones { partidos: string[]; localidades: string[]; description?: string; operator?: string; owner?: string }

let zonesByRef: Record<string, LineZones> | null = null
function loadZones() {
  if (zonesByRef) return
  const saved = readJson<Record<string, LineZones>>(ZONES_FILE, {})
  // Primera vez (o línea nueva en lines.json): se toman los partidos y
  // localidades que ya estaban anotados en public/lines.json, para no volver a
  // asignar las líneas. Lo ya guardado en Ruteo nunca se pisa.
  // La descripción se siembra igual; si lo guardado en Ruteo es de antes de
  // que existiera la descripción, se completa desde lines.json.
  let seeded = 0
  for (const [ref, z] of Object.entries(getAllSiteLineZones())) {
    if (saved[ref]) {
      if (saved[ref].description === undefined && z.description) {
        saved[ref].description = z.description
        seeded++
      }
      continue
    }
    if (z.partidos.length === 0 && z.localidades.length === 0 && !z.description) continue
    saved[ref] = { partidos: [...z.partidos], localidades: [...z.localidades], description: z.description }
    seeded++
  }
  zonesByRef = saved
  if (seeded > 0) writeJson(ZONES_FILE, saved)
}

export function getAllLineZones(): Record<string, LineZones> {
  loadZones()
  return { ...zonesByRef! }
}

export function getLineZones(ref: string): LineZones | null {
  loadZones()
  return zonesByRef![ref] ?? null
}

export function setLineZones(ref: string, zones: LineZones) {
  loadZones()
  zonesByRef![ref] = {
    partidos: [...new Set(zones.partidos)].sort((a, b) => a.localeCompare(b, "es")),
    localidades: [...new Set(zones.localidades)].sort((a, b) => a.localeCompare(b, "es")),
    description: (zones.description ?? "").trim(),
    ...(zones.operator !== undefined ? { operator: zones.operator.trim() } : {}),
    ...(zones.owner !== undefined ? { owner: zones.owner.trim() } : {}),
  }
  writeJson(ZONES_FILE, zonesByRef)
}
