// Paradas en el editor: tipos, colores por estado y cálculos contra el trazado de
// los ramales. Lo comparten el editor de líneas y la ventana "Editar parada".
import { haversineKm } from "@/lib/street-graph"

// Lo que hace falta de un ramal para asignarle paradas.
export interface StopRamal {
  id: string
  ref: string
  ramalRef?: string
  name: string
  color: string
  points: { lat: number; lon: number }[]
  visible?: boolean
}

export interface StopLineRef {
  ramalRef: string
  // Índice dentro de "points" del ramal donde está esta parada, usado para
  // ordenarla a lo largo del recorrido. Puede haber más de una entrada con
  // el mismo ramalRef cuando el ramal pasa dos veces por la misma parada.
  order: number
}

// Estado de confianza de la parada, mostrado como color del pin:
// violeta = confirmada (se sabe que existe y se usa), amarillo = duda /
// no se sabe bien a qué línea pertenece, rojo = inventada (todavía no
// confirmada en la realidad), negro = en desuso.
export type StopStatus = "confirmed" | "userConfirmed" | "unsure" | "invented" | "unused"

export interface Stop {
  id: string
  lat: number
  lng: number
  name: string
  lines: StopLineRef[]
  status?: StopStatus
  // Nota temporal a mano (ej. "para acá la 218", "falta mapear la X") —
  // no tiene efecto en la app pública, es solo recordatorio para el editor.
  note?: string
  // Descripción pública: aclaraciones que SÍ se ven en la página (en el
  // cartel de la parada y en la lista de paradas del ramal).
  description?: string
  // Marca la parada para el mapa mental (categoría reservada; se usa más adelante).
  mindMap?: boolean
  // Símbolo elegido a mano para el mapa mental (ver lib/mind-map-icons.ts).
  // Vacío = automático, según el comienzo del nombre.
  mindMapIcon?: string
  // Varios símbolos elegidos a mano, en orden (manda sobre mindMapIcon).
  mindMapIcons?: string[]
  // Nombre alternativo para el mapa mental (vacío = el nombre real).
  mindMapName?: string
  // Líneas (ref) en cuyo mapa mental aparece la parada cuando la comparten
  // varias. Vacío o ausente = en todas.
  mindMapLines?: string[]
  // Parada del sistema Metrobús (carril exclusivo).
  metrobus?: boolean
  // Dársena (número, letra o texto corto, ej. "12" o "A - B"). Vacío = no es
  // una dársena. Por ahora queda solo en Ruteo: no se publica en la página.
  darsena?: string
}

// Símbolos elegidos a mano de una parada: la lista nueva o, si es de antes,
// el único que tenía.
export function stopIcons(stop: { mindMapIcon?: string; mindMapIcons?: string[] }): string[] {
  if (Array.isArray(stop.mindMapIcons) && stop.mindMapIcons.length > 0) return stop.mindMapIcons
  return stop.mindMapIcon ? [stop.mindMapIcon] : []
}

// Texto negro o blanco, el que mejor se lee sobre el color de fondo dado
// (las líneas amarillas con texto blanco no se leen).
export function readableTextColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim())
  if (!m) return "#fff"
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? "#111" : "#fff"
}

export const STOP_STATUS_COLORS: Record<StopStatus, string> = {
  confirmed: "#8b5cf6",
  userConfirmed: "#2dd4bf",
  unsure: "#eab308",
  invented: "#ef4444",
  unused: "#111111",
}

export const STOP_STATUS_LABELS: Record<StopStatus, string> = {
  confirmed: "Confirmada",
  userConfirmed: "Confirmada por un usuario",
  unsure: "Duda / no sé la línea",
  invented: "Inventada",
  unused: "En desuso",
}

// Busca en el trazado de un ramal todas las "pasadas" cerca de una
// parada: agrupa los índices de puntos dentro de un radio corto (una
// pasada real cruza varios puntos seguidos) y se queda con el más
// cercano de cada grupo. Si el ramal pasa dos veces por la misma
// parada (recorrido con loop, ida/vuelta que comparten calle), esto
// devuelve dos índices en vez de uno.
export function findStopPassages(stop: { lat: number; lng: number }, ramal: StopRamal): number[] {
  const THRESHOLD_KM = 0.04
  const hits: number[] = []
  ramal.points.forEach((p, i) => {
    if (haversineKm(stop.lat, stop.lng, p.lat, p.lon) <= THRESHOLD_KM) hits.push(i)
  })
  // También cuenta la cercanía al TRAMO entre dos puntos, no solo a los
  // puntos: en una calle recta con puntos separados, una parada en el medio
  // quedaba a más de 40 m de cualquier punto aunque estuviera sobre la línea.
  // En ese caso cuenta el punto del tramo más cercano a la parada.
  const kmPerDegLat = 111.32
  const kmPerDegLng = 111.32 * Math.cos((stop.lat * Math.PI) / 180)
  for (let i = 0; i < ramal.points.length - 1; i++) {
    const a = ramal.points[i]
    const b = ramal.points[i + 1]
    const ax = (a.lon - stop.lng) * kmPerDegLng, ay = (a.lat - stop.lat) * kmPerDegLat
    const bx = (b.lon - stop.lng) * kmPerDegLng, by = (b.lat - stop.lat) * kmPerDegLat
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    if (len2 === 0) continue
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2))
    if (Math.hypot(ax + t * dx, ay + t * dy) > THRESHOLD_KM) continue
    const closer = haversineKm(stop.lat, stop.lng, a.lat, a.lon) <= haversineKm(stop.lat, stop.lng, b.lat, b.lon) ? i : i + 1
    if (!hits.includes(closer)) hits.push(closer)
  }
  hits.sort((x, y) => x - y)
  if (hits.length === 0) return []
  const groups: number[][] = [[hits[0]]]
  for (let i = 1; i < hits.length; i++) {
    if (hits[i] - hits[i - 1] <= 5) groups[groups.length - 1].push(hits[i])
    else groups.push([hits[i]])
  }
  return groups.map((g) =>
    g.reduce((best, idx) => {
      const p = ramal.points[idx]
      const bp = ramal.points[best]
      return haversineKm(stop.lat, stop.lng, p.lat, p.lon) < haversineKm(stop.lat, stop.lng, bp.lat, bp.lon) ? idx : best
    }, g[0])
  )
}

// Cuando el ramal pasa dos veces por el mismo lugar (va por una calle, da la
// vuelta y vuelve por la misma), dice a cuál de las dos pasadas corresponde
// la parada según la vereda: los colectivos paran a la derecha del sentido
// de marcha. Devuelve 0 (1ª pasada), 1 (2ª) o null si no se puede saber
// (queda a la derecha de las dos, o de ninguna).
export function sidePassage(stop: { lat: number; lng: number }, ramal: StopRamal, passages: number[]): 0 | 1 | null {
  const onRight = passages.slice(0, 2).map((idx) => {
    const a = ramal.points[Math.max(0, idx - 2)]
    const b = ramal.points[Math.min(ramal.points.length - 1, idx + 2)]
    const p = ramal.points[idx]
    const k = Math.cos((p.lat * Math.PI) / 180)
    const dx = (b.lon - a.lon) * k
    const dy = b.lat - a.lat
    const sx = (stop.lng - p.lon) * k
    const sy = stop.lat - p.lat
    // Producto cruz: negativo = la parada está a la derecha del sentido de marcha.
    return dx * sy - dy * sx < 0
  })
  if (onRight.length < 2 || onRight[0] === onRight[1]) return null
  return onRight[0] ? 0 : 1
}

// Punto del trazado más cercano a la parada, sin importar a qué distancia
// esté. Sirve para asignar a mano una parada que findStopPassages no
// reconoce como cercana (el radio de 40 m a veces se queda corto).
export function nearestPoint(stop: { lat: number; lng: number }, ramal: StopRamal): number | null {
  let best: number | null = null
  let bestKm = Infinity
  ramal.points.forEach((p, i) => {
    const d = haversineKm(stop.lat, stop.lng, p.lat, p.lon)
    if (d < bestKm) { bestKm = d; best = i }
  })
  return best
}
