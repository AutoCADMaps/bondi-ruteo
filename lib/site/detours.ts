// ARCHIVO COPIADO DEL SITIO por scripts/sync-site-mindmap.mjs: no editar acá,
// editar el original en Página web 2 (se pisa en cada npm run dev).
// Desvíos dibujados de las alertas de servicio. El recorrido publicado nunca se
// modifica: el desvío se guarda en la alerta y, mientras está vigente, el
// recorrido que se muestra se arma acá (original hasta donde se sale, desvío,
// original desde donde vuelve). Al vencer o quitar la alerta se ve lo de siempre.
//
// Lo usan el mapa del sitio y el editor de Ruteo (que tiene una copia hecha por
// scripts/sync-site-mindmap.mjs): sin dependencias del servidor ni de Leaflet.

export type LatLon = [number, number]

export interface DetourStop {
  id: string
  lat: number
  lng: number
  name: string
  // Si es una parada que ya existe, asignada mientras dura el desvío: su id.
  stopId?: string
}

// Lo que se guarda en la alerta (columna "detours" de service_alerts).
export interface Detour {
  id: string
  // Ramales a los que se aplica (uno por sentido, ej. "53" y "53.").
  ramales: { line: string; ramal: string }[]
  // Trazado por tramos, de un punto marcado al siguiente: así se puede volver a
  // editar sin recalcular todo.
  legs: LatLon[][]
  // Mostrar atenuado el tramo original que no se hace.
  showCut: boolean
  // Paradas temporales.
  stops: DetourStop[]
  // Paradas originales del tramo salteado que igual se siguen usando (ids).
  keepStops: string[]
}

// Lo que recibe el navegador, por línea.
export interface PublicDetour {
  ramales: string[]
  path: LatLon[]
  showCut: boolean
  stops: DetourStop[]
  keepStops: string[]
  startsAt: string
  endsAt: string | null
}

// Distancia máxima entre cada punta del desvío y el recorrido para empalmarlos.
export const JOIN_MAX_M = 45
// Una parada pegada al empalme (o el propio punto) se sigue usando.
const CUT_MARGIN_M = 10

const M_PER_DEG = 111320
const cosAt = (lat: number) => Math.cos((lat * Math.PI) / 180)

export function distM(a: LatLon, b: LatLon): number {
  return Math.hypot((b[1] - a[1]) * M_PER_DEG * cosAt((a[0] + b[0]) / 2), (b[0] - a[0]) * M_PER_DEG)
}

export function pathLengthM(path: LatLon[]): number {
  let total = 0
  for (let i = 1; i < path.length; i++) total += distM(path[i - 1], path[i])
  return total
}

// Tramos -> una sola lista de puntos, sin repetir donde se tocan.
export function detourPath(legs: LatLon[][]): LatLon[] {
  const out: LatLon[] = []
  for (const leg of legs) {
    for (const p of leg) {
      const last = out[out.length - 1]
      if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p)
    }
  }
  return out
}

function cumulative(route: LatLon[]): number[] {
  const cum = [0]
  for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + distM(route[i - 1], route[i]))
  return cum
}

interface Projection {
  // Segmento route[seg]–route[seg + 1], punto proyectado, metros desde el
  // comienzo del recorrido y distancia al punto pedido.
  seg: number
  point: LatLon
  pos: number
  dist: number
}

// Todas las pasadas del recorrido cerca de un punto: la mejor de cada acercamiento.
function passes(route: LatLon[], cum: number[], p: LatLon, maxM: number): Projection[] {
  const out: Projection[] = []
  const kx = M_PER_DEG * cosAt(p[0])
  let best: Projection | null = null
  for (let i = 0; i < route.length - 1; i++) {
    const ax = (route[i][1] - p[1]) * kx, ay = (route[i][0] - p[0]) * M_PER_DEG
    const dx = (route[i + 1][1] - route[i][1]) * kx, dy = (route[i + 1][0] - route[i][0]) * M_PER_DEG
    const len2 = dx * dx + dy * dy
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2))
    const dist = Math.hypot(ax + t * dx, ay + t * dy)
    if (dist > maxM) {
      if (best) out.push(best)
      best = null
      continue
    }
    if (!best || dist < best.dist) {
      best = {
        seg: i,
        point: [route[i][0] + t * (route[i + 1][0] - route[i][0]), route[i][1] + t * (route[i + 1][1] - route[i][1])],
        pos: cum[i] + t * (cum[i + 1] - cum[i]),
        dist,
      }
    }
  }
  if (best) out.push(best)
  return out
}

export interface Join {
  from: Projection
  to: Projection
}

// Dónde se sale y dónde vuelve el desvío a este recorrido, respetando el sentido
// en que se dibujó. null si alguna punta queda lejos o va en sentido contrario.
export function findJoin(route: LatLon[], path: LatLon[]): Join | null {
  if (route.length < 2 || path.length < 2) return null
  const cum = cumulative(route)
  const starts = passes(route, cum, path[0], JOIN_MAX_M)
  const ends = passes(route, cum, path[path.length - 1], JOIN_MAX_M)
  let best: Join | null = null
  let bestScore = Infinity
  for (const from of starts) {
    for (const to of ends) {
      if (to.pos <= from.pos) continue
      // Si pasa más de una vez por el lugar, se corta el tramo más corto.
      const score = (from.dist + to.dist) * 10 + (to.pos - from.pos)
      if (score < bestScore) {
        bestScore = score
        best = { from, to }
      }
    }
  }
  // Un corte larguísimo para un desvío chico es otra pasada, no este desvío
  // (por ejemplo, dibujado en el sentido contrario en un recorrido con vuelta).
  if (best && best.to.pos - best.from.pos > pathLengthM(path) * 6 + 2000) return null
  return best
}

export interface Applied<T> {
  route: LatLon[]
  // Tramos originales que no se hacen, y si se muestran atenuados.
  cuts: { path: LatLon[]; show: boolean }[]
  spans: { from: number; to: number; detour: T }[]
}

// Recorrido con los desvíos empalmados. Los que no empalman se ignoran, y si dos
// se pisan vale el primero de la lista.
export function applyDetours<T extends { path: LatLon[]; showCut: boolean }>(route: LatLon[], detours: T[]): Applied<T> {
  const joins: { join: Join; detour: T }[] = []
  for (const detour of detours) {
    const join = findJoin(route, detour.path)
    if (!join) continue
    if (joins.some((j) => join.from.pos < j.join.to.pos && join.to.pos > j.join.from.pos)) continue
    joins.push({ join, detour })
  }
  if (joins.length === 0) return { route, cuts: [], spans: [] }
  joins.sort((a, b) => a.join.from.pos - b.join.from.pos)

  const out: LatLon[] = []
  const cuts: Applied<T>["cuts"] = []
  let next = 0
  for (const { join, detour } of joins) {
    out.push(...route.slice(next, join.from.seg + 1), join.from.point, ...detour.path, join.to.point)
    cuts.push({ path: [join.from.point, ...route.slice(join.from.seg + 1, join.to.seg + 1), join.to.point], show: detour.showCut })
    next = join.to.seg + 1
  }
  out.push(...route.slice(next))
  return { route: detourPath([out]), cuts, spans: joins.map(({ join, detour }) => ({ from: join.from.pos, to: join.to.pos, detour })) }
}

// Paradas del ramal con los desvíos: las del tramo salteado quedan marcadas como
// suspendidas y las temporales entran en su lugar, en orden de recorrido.
export function applyStops<S extends { lat: number; lng: number; order?: number; id?: string }, T extends { path: LatLon[]; stops: DetourStop[]; keepStops: string[] }>(
  stops: S[],
  route: LatLon[],
  spans: { from: number; to: number; detour: T }[],
): (S & { suspended?: boolean; temporary?: boolean })[] {
  if (spans.length === 0) return stops
  const assigned = new Set(spans.flatMap((s) => s.detour.stops.flatMap((t) => (t.stopId ? [t.stopId] : []))))
  const cum = cumulative(route)
  const out: (S & { suspended?: boolean; temporary?: boolean })[] = []
  // Dónde van las temporales: después de la última parada anterior a la salida.
  const all: { stop: S & { suspended?: boolean }; pos: number }[] = stops.map((stop) => {
    const at: LatLon = [stop.lat, stop.lng]
    let pos: number
    if (typeof stop.order === "number" && route[stop.order] && distM(route[stop.order], at) < 150) pos = cum[stop.order]
    else {
      const near = passes(route, cum, at, 300).sort((a, b) => a.dist - b.dist)[0]
      pos = near ? near.pos : -1
    }
    const cut = spans.some((s) => pos > s.from + CUT_MARGIN_M && pos < s.to - CUT_MARGIN_M && !(stop.id && s.detour.keepStops.includes(stop.id)))
    return { stop: cut ? { ...stop, suspended: true } : stop, pos }
  })
  // Una parada existente asignada al desvío puede ser también de este ramal: si se
  // sigue usando no se repite, y si es del tramo salteado vale la temporal.
  const placed = all.filter(({ stop }) => !(stop.suspended && stop.id && assigned.has(stop.id)))
  const inUse = new Set(placed.filter(({ stop }) => !stop.suspended).map(({ stop }) => stop.id))
  const pending = spans.map((s) => {
    const pathCum = cumulative(s.detour.path)
    return {
      from: s.from,
      stops: s.detour.stops
        .filter((st) => !st.stopId || !inUse.has(st.stopId))
        .map((st) => ({ st, at: passes(s.detour.path, pathCum, [st.lat, st.lng], 1000).sort((a, b) => a.dist - b.dist)[0]?.pos ?? Infinity }))
        .sort((a, b) => a.at - b.at)
        .map(({ st }) => ({ lat: st.lat, lng: st.lng, name: st.name, ...(st.stopId ? { id: st.stopId } : {}), temporary: true }) as unknown as S & { temporary: boolean }),
    }
  })
  for (const { stop, pos } of placed) {
    while (pending.length > 0 && pos > pending[0].from + CUT_MARGIN_M) out.push(...pending.shift()!.stops)
    out.push(stop)
  }
  for (const p of pending) out.push(...p.stops)
  return out
}

// ── Validación de lo que llega del editor ────────────────────────────────
const round = (n: number) => Math.round(n * 1e6) / 1e6
const okLat = (v: unknown): v is number => typeof v === "number" && v > -36.5 && v < -33
const okLon = (v: unknown): v is number => typeof v === "number" && v > -60.5 && v < -56.5
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

// Deja solo los campos conocidos; un desvío sin trazado o sin ramales se descarta.
export function cleanDetours(input: unknown): Detour[] {
  const out: Detour[] = []
  for (const raw of list(input).slice(0, 20)) {
    if (!raw || typeof raw !== "object") continue
    const d = raw as Record<string, unknown>
    const legs = list(d.legs)
      .slice(0, 300)
      .map((leg) => list(leg).filter((p): p is LatLon => Array.isArray(p) && okLat(p[0]) && okLon(p[1])).slice(0, 3000).map((p): LatLon => [round(p[0]), round(p[1])]))
      .filter((leg) => leg.length >= 2)
    const ramales = list(d.ramales)
      .map((r) => (r ?? {}) as Record<string, unknown>)
      .filter((r) => typeof r.line === "string" && typeof r.ramal === "string" && r.ramal !== "")
      .map((r) => ({ line: r.line as string, ramal: r.ramal as string }))
    if (legs.length === 0 || ramales.length === 0) continue
    out.push({
      id: String(d.id ?? "").slice(0, 60) || `d${out.length + 1}`,
      ramales,
      legs,
      showCut: d.showCut !== false,
      stops: list(d.stops)
        .slice(0, 100)
        .map((s) => (s ?? {}) as Record<string, unknown>)
        .filter((s) => okLat(s.lat) && okLon(s.lng))
        .map((s, i) => ({ id: String(s.id ?? `p${i + 1}`).slice(0, 60), lat: round(s.lat as number), lng: round(s.lng as number), name: String(s.name ?? "").trim().slice(0, 120), ...(typeof s.stopId === "string" && s.stopId ? { stopId: s.stopId.slice(0, 60) } : {}) })),
      keepStops: list(d.keepStops).filter((s): s is string => typeof s === "string").slice(0, 200),
    })
  }
  return out
}

// Distancia de un punto a un trazado, en metros (Infinity si está lejos).
export function distToPathM(path: LatLon[], p: LatLon, maxM: number): number {
  return Math.min(Infinity, ...passes(path, cumulative(path), p, maxM).map((x) => x.dist))
}
