"use client"

// ARCHIVO COPIADO DEL SITIO por scripts/sync-site-mindmap.mjs: no editar acá,
// editar el original en Página web 2 (se pisa en cada npm run dev).
import { useEffect, useRef, useState } from "react"
import { Download, Share2 } from "lucide-react"
import { MindMapIcon } from "@/components/site/mind-map-icon"
import { ReportPill } from "@/components/site/report-ui"
import { formatRefLabel } from "@/lib/site/ref-label"
import { buildMindMapPng, downloadBlob, shareImage } from "@/lib/site/share-mind-map"

interface MindMapNode {
  id: string
  name: string
  layer: number
  lane: number
  lanes: number[]
  // Símbolos de la parada (uno o varios), a la izquierda del nombre.
  icons?: string[]
  // Otras líneas con las que se puede combinar en esta parada.
  combos?: { r: string; c: string }[]
  metrobus?: boolean
}
interface MindMapEdge {
  from: string
  to: string
  ramalRef: string
  color: string
  metrobus?: boolean
  // El ramal no para en este tramo: sigue el trazado de este otro ramal.
  via?: string
}
interface MindMapLane {
  ramalRef: string
  name: string
  color: string
  lane: number
  // Solo con ramales principales (ver lib/mind-map.ts, MindMapAxis): columna
  // donde se dibuja, grupo y lado del principal.
  col?: number
  axis?: number
  side?: "left" | "principal" | "right"
}
export interface MindMapData {
  found: boolean
  nodes: MindMapNode[]
  edges: MindMapEdge[]
  lanes: MindMapLane[]
}

// Esquema tipo diagrama de metro de la línea completa: se arma solo (ver
// app/api/mindmap y lib/mind-map.ts) a partir de las paradas marcadas con
// "Mapa mental" en el editor. Vertical: cada fila es UNA parada del
// recorrido (nunca dos en la misma fila) y cada columna un ramal — se juntan
// donde comparten parada (mismo nombre y misma zona) y se separan donde no.
const ROW_H = 34
const COL_W = 22
const PAD_X = 16
const PAD_Y = 14
const LABEL_W = 190
const ICON_SIZE = 16
const ICON_GAP = 6
// Pastillas de las líneas con las que se combina: van en una segunda línea
// debajo del nombre de la parada, así no ensanchan el esquema.
const CHIP_H = 15
const CHIP_GAP = 4
const CHIP_ROW_EXTRA = 17
// Metrobús (carril exclusivo): banda amarilla debajo del trazado del ramal y el
// logo al lado del nombre de cada parada.
const METRO_YELLOW = "#FFD400"
const METRO_EDGE = "#8a6a00"
const METRO_BAND_W = 12
// El logo va donde va el símbolo de la parada, a la izquierda del nombre (si la
// parada tiene símbolo, el logo lo reemplaza).
const METRO_LOGO_W = 22
const METRO_LOGO_H = 17
// Separación entre símbolos cuando una parada tiene varios.
const ICON_SPACING = 3
// Lo que ocupa a la izquierda del nombre el logo del Metrobús o los símbolos
// (uno al lado del otro).
const leadWidth = (n: { icons?: string[]; metrobus?: boolean }) => {
  if (n.metrobus) return METRO_LOGO_W + ICON_GAP
  const k = n.icons?.length ?? 0
  return k > 0 ? k * ICON_SIZE + (k - 1) * ICON_SPACING + ICON_GAP : 0
}

// Grosor del trazado según cuántos ramales comparten el tramo: el más fino es
// el de un solo ramal y el más grueso, el del tramo más compartido de la línea.
// Entre los dos, proporcional. Con pocos ramales cada uno suma LINE_W_STEP
// (2 ramales: 3 y 5 px); con muchos (30 o más) el reparto se achica para no
// pasar nunca de LINE_W_MAX, que entra en el ancho de un carril (COL_W).
const LINE_W_MIN = 3
const LINE_W_MAX = 8
const LINE_W_STEP = 2
function lineWidthFor(count: number, maxCount: number): number {
  if (maxCount <= 1) return LINE_W_MIN
  const top = Math.min(LINE_W_MAX, LINE_W_MIN + LINE_W_STEP * (maxCount - 1))
  return LINE_W_MIN + ((top - LINE_W_MIN) * (Math.min(count, maxCount) - 1)) / (maxCount - 1)
}
// Radio y aro del punto de una parada, acompañando el grosor del trazado.
const stopRadius = (lineW: number) => lineW * 0.6 + 3
const stopRing = (lineW: number) => 2 + lineW * 0.15

// Texto negro o blanco según el color de fondo (el amarillo con blanco no se lee).
function readableTextColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim())
  if (!m) return "#fff"
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? "#111" : "#fff"
}
// Ancho aproximado de una pastilla según la cantidad de caracteres (fuente de 9px).
const chipWidth = (label: string) => Math.max(20, label.length * 6 + 10)

// Parte el nombre en renglones para que no pise el trazado: cuántos caracteres
// entran en `maxPx` con la fuente de 11px (aprox. 5.7px por carácter, algo más
// ancha en negrita). Corta entre palabras; una palabra que sola no entra se
// corta donde haga falta. Más allá de NAME_MAX_LINES renglones, recién ahí "…".
// Servicios que no paran en todas las paradas (semirrápido, expreso, directo,
// rápido, fines de semana, solo estaciones): sus paradas llevan un punto del
// color de la línea adentro del círculo blanco. Se reconocen por la etiqueta
// entre corchetes del nombre del ramal ("[Semirápido]: Liniers → ..."); si no
// tiene, por el nombre entero.
const SPECIAL_SERVICE = /semi\s*-?\s*rapido|expreso|directo|rapido|fines? de semana|solo estaciones/
function isSpecialService(name: string): boolean {
  const n = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  const tags = n.match(/\[[^\]]*\]/g)
  return SPECIAL_SERVICE.test(tags ? tags.join(" ") : n)
}

const NAME_LINE_H = 13
const NAME_MAX_LINES = 3
function wrapName(name: string, maxPx: number, bold: boolean): string[] {
  const perChar = bold ? 6.2 : 5.7
  const max = Math.max(4, Math.floor(maxPx / perChar))
  if (name.length <= max) return [name]
  const lines: string[] = []
  let rest = name.trim()
  while (rest.length > 0 && lines.length < NAME_MAX_LINES) {
    if (rest.length <= max) {
      lines.push(rest)
      rest = ""
      break
    }
    let cut = rest.lastIndexOf(" ", max)
    if (cut <= 0) cut = max
    lines.push(rest.slice(0, cut).trimEnd())
    rest = rest.slice(cut).trimStart()
  }
  if (rest.length > 0) {
    const last = lines[lines.length - 1]
    lines[lines.length - 1] = (last.length >= max ? last.slice(0, max - 1) : last).trimEnd() + "…"
  }
  return lines
}

export function MindMapView({
  lineRef,
  onLineRequest,
  activeRamalRef,
  preloaded,
}: {
  lineRef: string
  onLineRequest?: (ref: string) => void
  // Ramal elegido en la lista (ej. "100-1G" o "100-1G." para el sentido de
  // vuelta): sus paradas se iluminan en el esquema y el resto se atenúa.
  activeRamalRef?: string | null
  // Datos ya armados (los usa Ruteo, que copia este componente y arma el
  // esquema con el orden sin publicar). Sin esto se pide /api/mindmap/{ref}.
  preloaded?: MindMapData | null
}) {
  const [data, setData] = useState<MindMapData | null>(null)
  // El resaltado se enciende un cuadro DESPUÉS de dibujar el esquema: si ya
  // naciera encendido no habría cambio y la transición no se vería.
  const [litReady, setLitReady] = useState(false)
  const [error, setError] = useState(false)
  // Lista completa de combinaciones de una parada: se abre al pasar el mouse
  // (o tocar) sobre sus pastillas. Se posiciona respecto del contenedor, no de
  // la pantalla, porque el panel lateral puede tener transformaciones CSS.
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [pop, setPop] = useState<{ stop: string; combos: { r: string; c: string }[]; top?: number; bottom?: number } | null>(null)
  // "visible" maneja el fundido de salida: al abrirse el panel entra con una
  // animación CSS (mm-pop-in) y, al cerrarse, primero baja a opacidad 0 y
  // recién después se desmonta.
  const [visible, setVisible] = useState(false)
  const unmountTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const FADE_MS = 170
  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    if (unmountTimer.current) clearTimeout(unmountTimer.current)
    closeTimer.current = null
    unmountTimer.current = null
  }
  const scheduleClose = () => {
    cancelClose()
    closeTimer.current = setTimeout(() => {
      setVisible(false)
      unmountTimer.current = setTimeout(() => setPop(null), FADE_MS)
    }, 140)
  }
  const openPop = (el: Element, stop: string, combos: { r: string; c: string }[]) => {
    const wrap = wrapperRef.current
    if (!wrap) return
    cancelClose()
    const w = wrap.getBoundingClientRect()
    const c = el.getBoundingClientRect()
    // En la mitad de abajo del esquema el panel se abre hacia arriba, para
    // que no lo recorte el borde del contenedor.
    const above = c.bottom - w.top > w.height * 0.55
    // El panel ocupa todo el ancho del esquema (el panel lateral es angosto),
    // justo debajo (o encima) de la fila de la parada.
    setPop({
      stop, combos,
      ...(above ? { bottom: w.bottom - c.top + 4 } : { top: c.bottom - w.top + 4 }),
    })
    setVisible(true)
  }
  useEffect(() => () => cancelClose(), [])

  useEffect(() => {
    setPop(null)
    setVisible(false)
    setData(null)
    setLitReady(false)
    setError(false)
    if (preloaded !== undefined) {
      if (preloaded) setData(preloaded)
      return
    }
    let cancelled = false
    fetch(`/api/mindmap/${encodeURIComponent(lineRef)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: MindMapData | null) => { if (!cancelled) { if (d) setData(d); else setError(true) } })
      .catch(() => { if (!cancelled) setError(true) })
    return () => { cancelled = true }
  }, [lineRef, preloaded])

  useEffect(() => {
    if (!data) return
    const id = requestAnimationFrame(() => setLitReady(true))
    return () => cancelAnimationFrame(id)
  }, [data])

  // Moverse por el esquema manteniendo el click apretado (como en un mapa).
  // Solo con mouse: con el dedo el contenedor ya se desplaza solo. Un click
  // sin mover (por ejemplo sobre una pastilla de combinación) sigue siendo un
  // click; recién al pasar unos píxeles se considera arrastre, y en ese caso
  // se descarta el click que cierra el gesto.
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const [dragging, setDragging] = useState(false)
  const [canDrag, setCanDrag] = useState(false)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = () => setCanDrag(el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [data])

  const onDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || !scrollRef.current) return
    const el = scrollRef.current
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false }
  }
  const onDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    const el = scrollRef.current
    if (!d || !el) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 4) return
      d.moved = true
      el.setPointerCapture(e.pointerId)
      setDragging(true)
    }
    el.scrollLeft = d.left - dx
    el.scrollTop = d.top - dy
  }
  const onDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    if (!d?.moved) return
    scrollRef.current?.releasePointerCapture?.(e.pointerId)
    setDragging(false)
    suppressClick.current = true
    setTimeout(() => { suppressClick.current = false }, 0)
  }

  // Compartir / descargar el esquema como imagen.
  const [sharing, setSharing] = useState<"share" | "download" | null>(null)
  const [shareMsg, setShareMsg] = useState<string | null>(null)
  const exportImage = async (mode: "share" | "download") => {
    if (!svgRef.current || sharing) return
    setSharing(mode)
    setShareMsg(null)
    try {
      const label = formatRefLabel(lineRef)
      const blob = await buildMindMapPng(svgRef.current, label)
      const fileName = `esquema-linea-${label.replace(/[^A-Za-z0-9-]/g, "-")}.png`
      if (mode === "download") {
        downloadBlob(blob, fileName)
      } else {
        const text = `Mapa esquemático de la línea ${label} en Bondi Maps: https://www.bondimaps.com.ar/linea/${encodeURIComponent(lineRef)}`
        const result = await shareImage(blob, fileName, text)
        if (result === "downloaded") setShareMsg("Imagen descargada")
      }
    } catch (err) {
      console.error("No se pudo generar la imagen del esquema:", err)
      setShareMsg("No se pudo generar la imagen")
    } finally {
      setSharing(null)
    }
  }

  if (error) {
    return <p className="text-muted-foreground" style={{ margin: 0, fontSize: "11px" }}>No se pudo cargar el mapa mental.</p>
  }
  if (data === null) {
    return <p className="text-muted-foreground" style={{ margin: 0, fontSize: "11px" }}>Cargando…</p>
  }
  if (!data.found || data.nodes.length === 0) {
    return (
      <p className="text-muted-foreground" style={{ margin: 0, fontSize: "11px" }}>
        Todavía no se generó un mapa esquemático
      </p>
    )
  }

  // Columna de cada ramal: la elegida si hay ramales principales; si no, su carril.
  const laneInfo = new Map(data.lanes.map((l) => [l.lane, l]))
  const colOfLane = (lane: number) => laneInfo.get(lane)?.col ?? lane
  const maxCol = Math.max(0, ...data.lanes.map((l) => colOfLane(l.lane)))
  const x = (col: number) => PAD_X + LABEL_W + col * COL_W
  const rowsSorted = [...data.nodes].sort((a, b) => a.layer - b.layer)
  // Cabeceras: en cada carril, la parada de más arriba y la de más abajo, es
  // decir, las puntas que se ven en el esquema (que no siempre son la primera y
  // la última parada real del recorrido: el esquema solo muestra las marcadas).
  const laneEnds = new Set<string>()
  for (const l of data.lanes) {
    const inLane = rowsSorted.filter((n) => n.lanes.includes(l.lane))
    if (inLane.length === 0) continue
    laneEnds.add(inLane[0].id)
    laneEnds.add(inLane[inLane.length - 1].id)
  }
  const firstLayer = rowsSorted[0]?.layer
  const lastLayer = rowsSorted[rowsSorted.length - 1]?.layer
  const isEndNode = (n: MindMapNode) => n.layer === firstLayer || n.layer === lastLayer || laneEnds.has(n.id)
  // Renglones del nombre de cada parada (los largos siguen abajo en vez de
  // cortarse con "…").
  const nameLines = new Map(
    data.nodes.map((n) => {
      const textX = PAD_X + leadWidth(n)
      return [n.id, wrapName(n.name, LABEL_W - (textX - PAD_X) - 10, isEndNode(n))] as const
    })
  )
  const nameExtra = (n: MindMapNode) => ((nameLines.get(n.id)?.length ?? 1) - 1) * NAME_LINE_H
  // Alto de cada fila: las paradas con combinaciones llevan una línea más
  // de pastillas, y las de nombre largo uno o dos renglones más, así que las
  // filas no tienen todas el mismo alto.
  const centerY = new Map<number, number>()
  let cursor = PAD_Y
  for (const n of rowsSorted) {
    const extra = ((n.combos ?? []).length > 0 ? CHIP_ROW_EXTRA : 0) + nameExtra(n)
    centerY.set(n.layer, cursor + ROW_H / 2 - 4)
    cursor += ROW_H + extra
  }
  const y = (layer: number) => centerY.get(layer) ?? PAD_Y
  const byId = new Map(data.nodes.map((n) => [n.id, n]))
  // Columna del punto de una parada para uno de sus ramales. Sin ramales
  // principales, la parada tiene un solo punto, en la columna más a la
  // izquierda de los ramales que pasan. Con principales: si el principal del
  // grupo para ahí, todos los del grupo usan su punto (el principal nunca se
  // mueve); si no, cada lado tiene su propio punto a la misma altura, en la
  // columna más cercana al principal, y las líneas nunca cruzan al otro lado.
  // Cada grupo tiene sus puntos; los ramales sin grupo, uno entre todos.
  const pointCol = (n: MindMapNode, lane: number): number => {
    const info = laneInfo.get(lane)
    if (info?.axis === undefined || info.side === undefined) {
      const free = n.lanes.filter((l) => laneInfo.get(l)?.side === undefined)
      return Math.min(...(free.length > 0 ? free : n.lanes).map(colOfLane))
    }
    const same = n.lanes.filter((l) => laneInfo.get(l)?.axis === info.axis)
    const principal = same.find((l) => laneInfo.get(l)?.side === "principal")
    if (principal !== undefined) return colOfLane(principal)
    const cols = same.filter((l) => laneInfo.get(l)?.side === info.side).map(colOfLane)
    if (cols.length === 0) return colOfLane(lane)
    return info.side === "left" ? Math.max(...cols) : Math.min(...cols)
  }
  // Columnas de todos los puntos de una parada (sin repetir).
  const pointsOf = (n: MindMapNode) => [...new Set(n.lanes.map((l) => pointCol(n, l)))]
  // Punto de una parada al que llega un tramo: el de su ramal; si el ramal no
  // para ahí (sigue el trazado de otro, ver "via"), el de ese otro.
  const laneOfRamal = new Map(data.lanes.map((l) => [l.ramalRef, l.lane]))
  const endCol = (n: MindMapNode, e: MindMapEdge) => {
    const own = laneOfRamal.get(e.ramalRef)
    const via = e.via ? laneOfRamal.get(e.via) : undefined
    const lane = own !== undefined && n.lanes.includes(own) ? own : via !== undefined && n.lanes.includes(via) ? via : n.lanes[0]
    return pointCol(n, lane)
  }
  const nodeAtLayer = new Map(data.nodes.map((n) => [n.layer, n]))
  // Columna por la que baja un tramo que saltea filas (null si no saltea).
  // Si las dos paradas están en la misma columna, va recto por ahí salvo que en
  // el medio haya, en esa columna, una parada que NO es de su ramal (esa sí hay
  // que esquivarla). Las paradas de su propio ramal no se esquivan: la ida y
  // la vuelta de un ramal son un solo hilo aunque cada sentido tenga paradas
  // distintas (antes cada tramo salía a esquivarlas y se armaba una trenza,
  // por ejemplo en la línea 7 entre Av. La Plata y Plaza de Mayo). Si hay
  // que esquivar, baja por la columna de su ramal (o la del ramal cuyo
  // trazado sigue, ver "via").
  const middleLane = (from: MindMapNode, to: MindMapNode, e: MindMapEdge): number | null => {
    if (Math.abs(to.layer - from.layer) <= 1) return null
    const ownLane = laneOfRamal.get(e.via ?? e.ramalRef) ?? from.lane
    const cf = endCol(from, e)
    if (cf === endCol(to, e)) {
      let blocked = false
      for (let layer = Math.min(from.layer, to.layer) + 1; layer < Math.max(from.layer, to.layer); layer++) {
        const n = nodeAtLayer.get(layer)
        if (n && pointsOf(n).includes(cf) && !n.lanes.includes(ownLane)) { blocked = true; break }
      }
      if (!blocked) return cf
    }
    return sharedCol(ownLane, from, to, cf, endCol(to, e))
  }
  // Columna para esquivar: la del ramal, salvo que otros ramales hagan ese mismo
  // tramo; en ese caso van todos por una sola. Si no, cada uno bajaba por la
  // suya y entre las mismas dos paradas salían varias curvas (línea 33: C1 y C2
  // entre Eva Perón y Camino General Belgrano). Se elige la columna de una de las
  // dos paradas y, si no, la más cercana al tronco (o al principal). Siempre
  // está libre: es la de un ramal que no tiene paradas en el medio.
  const lanesByPair = new Map<string, Set<number>>()
  for (const e of data.edges) {
    const lane = laneOfRamal.get(e.via ?? e.ramalRef)
    if (lane === undefined) continue
    for (const k of [`${e.from}|${e.to}`, `${e.to}|${e.from}`]) {
      if (!lanesByPair.has(k)) lanesByPair.set(k, new Set())
      lanesByPair.get(k)!.add(lane)
    }
  }
  const sharedCol = (ownLane: number, from: MindMapNode, to: MindMapNode, c1: number, c2: number): number => {
    const own = laneInfo.get(ownLane)
    // Con ramales principales, solo con los de su mismo grupo y lado.
    const cols = [...(lanesByPair.get(`${from.id}|${to.id}`) ?? [])]
      .filter((l) => laneInfo.get(l)?.axis === own?.axis && laneInfo.get(l)?.side === own?.side)
      .map(colOfLane)
    if (cols.length === 0) return colOfLane(ownLane)
    const atStop = cols.filter((c) => c === c1 || c === c2)
    const options = atStop.length > 0 ? atStop : cols
    return own?.side === "left" ? Math.max(...options) : Math.min(...options)
  }
  // Dibujo de un tramo. Entre dos filas seguidas es una curva suave. Si el
  // tramo saltea filas (paradas de otro ramal en el medio), baja derecho por el
  // carril de SU ramal y recién se curva hacia la parada de destino en la
  // última fila: con una sola curva larga cruzaba en diagonal y parecía que se
  // unía a las paradas del otro ramal que quedaban en el camino.
  const edgePath = (e: MindMapEdge): string | null => {
    const from = byId.get(e.from)
    const to = byId.get(e.to)
    if (!from || !to) return null
    const c1 = endCol(from, e), c2 = endCol(to, e)
    const x1 = x(c1), y1 = y(from.layer)
    const x2 = x(c2), y2 = y(to.layer)
    const curve = (ax: number, ay: number, bx: number, by: number) => {
      const midY = (ay + by) / 2
      return `C ${ax} ${midY}, ${bx} ${midY}, ${bx} ${by}`
    }
    const step = to.layer > from.layer ? 1 : -1
    const mid = middleLane(from, to, e)
    if (mid === null) return `M ${x1} ${y1} ${curve(x1, y1, x2, y2)}`
    if (c1 === c2 && mid === c1) return `M ${x1} ${y1} L ${x2} ${y2}`
    const xl = x(mid)
    const yIn = y(from.layer + step)
    const yOut = y(to.layer - step)
    return `M ${x1} ${y1} ${curve(x1, y1, xl, yIn)} L ${xl} ${yOut} ${curve(xl, yOut, x2, y2)}`
  }
  // Ramal elegido -> su carril en el esquema. Las variantes de ida y de vuelta
  // llevan el mismo código, la de vuelta con un punto al final ("100-1G.").
  const activeKey = (activeRamalRef ?? "").replace(/\.$/, "")
  const activeLaneRaw = activeKey ? data.lanes.find((l) => l.ramalRef === activeKey)?.lane : undefined
  const activeLane = litReady ? activeLaneRaw : undefined
  const isEdgeDim = (ramalRef: string) => activeLane !== undefined && ramalRef !== activeKey
  // Cuántos ramales recorren cada tramo (sin importar el sentido) y cuántos
  // pasan por cada parada: de eso sale el grosor del trazado y del punto.
  const pairKey = (e: MindMapEdge) => (e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`)
  const ramalesByPair = new Map<string, Set<string>>()
  for (const e of data.edges) {
    const k = pairKey(e)
    if (!ramalesByPair.has(k)) ramalesByPair.set(k, new Set())
    ramalesByPair.get(k)!.add(e.ramalRef)
  }
  const maxShared = Math.max(1, ...[...ramalesByPair.values()].map((s) => s.size), ...data.nodes.map((n) => n.lanes.length))
  const edgeWidth = (e: MindMapEdge) => lineWidthFor(ramalesByPair.get(pairKey(e))?.size ?? 1, maxShared)
  // Banda del Metrobús entre filas seguidas que no tienen un tramo propio que
  // las una: pasa cuando la ida y la vuelta tienen paradas de Metrobús
  // distintas (Perón / Av. Córdoba a la ida, Lavalle / Ricardo Rojas a la
  // vuelta) y quedan una pegada a la otra, por ejemplo después de mover filas a
  // mano. Si las dos son del Metrobús, están en la misma columna y son del
  // mismo ramal, la banda sigue de corrido en vez de cortarse.
  const metroLinks: { a: MindMapNode; b: MindMapNode; c: number; w: number; lanes: number[] }[] = []
  for (let i = 0; i < rowsSorted.length - 1; i++) {
    const a = rowsSorted[i], b = rowsSorted[i + 1]
    if (!a.metrobus || !b.metrobus) continue
    const lanes = a.lanes.filter((l) => b.lanes.includes(l))
    const sameCol = lanes.find((l) => pointCol(a, l) === pointCol(b, l))
    if (sameCol === undefined) continue
    const joined = data.edges.some((e) => e.metrobus && ((e.from === a.id && e.to === b.id) || (e.from === b.id && e.to === a.id)))
    if (joined) continue
    metroLinks.push({ a, b, c: pointCol(a, sameCol), w: lineWidthFor(lanes.length, maxShared), lanes })
  }
  // Las filas se encienden en cascada, de arriba hacia abajo.
  const rowRank = new Map(rowsSorted.map((n, i) => [n.layer, i]))
  const waveDelay = (layer: number) => Math.min((rowRank.get(layer) ?? 0) * 24, 480)
  const W = PAD_X * 2 + LABEL_W + (maxCol + 1) * COL_W
  const H = cursor + PAD_Y - 6

  return (
    <div ref={wrapperRef} style={{ position: "relative", display: "flex", flexDirection: "column", gap: "8px" }}>
      {data.lanes.length > 1 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
          {data.lanes.map((l) => (
            <span key={l.ramalRef} style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "10px" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: l.color, flexShrink: 0 }} />
              <span className="text-muted-foreground">{l.name || l.ramalRef}</span>
            </span>
          ))}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
        <ReportPill
          label={sharing === "share" ? "Generando…" : "Compartir"}
          title="Compartir el esquema como imagen (WhatsApp, redes…)"
          icon={<Share2 size={13} className="shrink-0" />}
          disabled={sharing !== null}
          onClick={() => exportImage("share")}
        />
        <button
          type="button"
          onClick={() => exportImage("download")}
          disabled={sharing !== null}
          title="Descargar el esquema como imagen"
          aria-label="Descargar el esquema como imagen"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#7F00FF]/50 bg-[#7F00FF]/15 text-[#7F00FF] transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60 dark:text-[#a855f7]"
        >
          <Download size={13} />
        </button>
        {shareMsg && <span className="text-muted-foreground" style={{ fontSize: "10px" }}>{shareMsg}</span>}
      </div>
      <div style={{ position: "relative" }}>
      <div
        ref={scrollRef}
        className="mm-scroll"
        // Sin selección de texto: al arrastrar se resaltaban los nombres de las
        // paradas y molestaba. Va siempre (no solo durante el arrastre) porque
        // la selección empieza apenas se aprieta el botón.
        style={{ maxHeight: "420px", overflow: "auto", cursor: canDrag ? (dragging ? "grabbing" : "grab") : undefined, userSelect: "none", WebkitUserSelect: "none" }}
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        onClickCapture={(e) => { if (suppressClick.current) { e.stopPropagation(); e.preventDefault() } }}
      >
        <svg ref={svgRef} width={W} height={H} style={{ display: "block" }}>
          {/* Tramos del Metrobús: banda amarilla con borde oscuro, debajo del
              trazado de cada ramal (así se sigue viendo de qué ramal es).
              Primero se dibujan TODOS los bordes y recién después TODO el
              amarillo: si cada tramo llevara su borde y su relleno juntos, el
              borde del tramo siguiente taparía el extremo amarillo del
              anterior y quedaría un arco oscuro sobre cada parada. Así la
              banda es una sola línea continua y el borde redondeado solo se
              ve en los extremos del corredor. */}
          {(["edge", "fill"] as const).map((pass) =>
            data.edges.filter((e) => e.metrobus).map((e, i) => {
              const d = edgePath(e)
              if (!d) return null
              const bandStyle = { opacity: isEdgeDim(e.ramalRef) ? 0.2 : 1, transition: "opacity .55s ease" }
              // La banda siempre sobresale del trazado, aunque el tramo sea grueso.
              const bandW = Math.max(METRO_BAND_W, edgeWidth(e) + 7)
              return pass === "edge" ? (
                <path key={`mbe${i}`} d={d} stroke={METRO_EDGE} strokeWidth={bandW + 3} strokeLinecap="round" fill="none" style={bandStyle} />
              ) : (
                <path key={`mbf${i}`} d={d} stroke={METRO_YELLOW} strokeWidth={bandW} strokeLinecap="round" fill="none" style={bandStyle} />
              )
            }).concat(
              metroLinks.map(({ a, b, c, w, lanes }, i) => {
                const d = `M ${x(c)} ${y(a.layer)} L ${x(c)} ${y(b.layer)}`
                const dim = activeLane !== undefined && !lanes.includes(activeLane)
                const bandStyle = { opacity: dim ? 0.2 : 1, transition: "opacity .55s ease" }
                const bandW = Math.max(METRO_BAND_W, w + 7)
                return pass === "edge" ? (
                  <path key={`mle${i}`} d={d} stroke={METRO_EDGE} strokeWidth={bandW + 3} strokeLinecap="round" fill="none" style={bandStyle} />
                ) : (
                  <path key={`mlf${i}`} d={d} stroke={METRO_YELLOW} strokeWidth={bandW} strokeLinecap="round" fill="none" style={bandStyle} />
                )
              }),
            )
          )}
          {/* Aristas: curva suave entre una fila y la siguiente. */}
          {data.edges.map((e, i) => {
            const d = edgePath(e)
            if (!d) return null
            const dim = isEdgeDim(e.ramalRef)
            return (
              <path
                key={i}
                d={d}
                stroke={e.color}
                strokeLinecap="round"
                fill="none"
                style={{
                  opacity: dim ? 0.2 : 0.95,
                  strokeWidth: edgeWidth(e) + (activeLane !== undefined && !dim ? 1 : 0),
                  transition: "opacity .55s ease, stroke-width .55s ease",
                }}
              />
            )
          })}
          {/* Nodos: un punto por carril que pasa, más el nombre a la izquierda. */}
          {data.nodes.map((n) => {
            const cy = y(n.layer)
            const textX = PAD_X + leadWidth(n)
            const combos = n.combos ?? []
            const isEnd = isEndNode(n)
            const lines = nameLines.get(n.id) ?? [n.name]
            const linesExtra = nameExtra(n)
            // Un punto por columna (con ramales principales, uno por lado si el
            // principal no para acá). Cada uno con el color del ramal de esa
            // columna y del tamaño según cuántos ramales llegan a él.
            const points = pointsOf(n).map((c) => {
              const lanesHere = n.lanes.filter((l) => pointCol(n, l) === c)
              const main = lanesHere.find((l) => colOfLane(l) === c) ?? lanesHere[0]
              const lineW = lineWidthFor(lanesHere.length, maxShared)
              // Si para acá un servicio especial, el punto de adentro va con su color.
              const special = lanesHere.find((l) => isSpecialService(laneInfo.get(l)?.name ?? ""))
              return {
                c, color: laneInfo.get(main)?.color ?? "#7F00FF", r: stopRadius(lineW), ring: stopRing(lineW),
                inner: special !== undefined ? laneInfo.get(special)?.color ?? "#7F00FF" : null,
              }
            })
            const { r } = points[0]
            const rowExtra = (combos.length > 0 ? CHIP_ROW_EXTRA : 0) + linesExtra
            // Resaltado del ramal elegido: sus paradas se iluminan (halo y pulso)
            // y las demás filas se atenúan, todo con transiciones y en cascada.
            const active = activeLane !== undefined && n.lanes.includes(activeLane)
            const dimRow = activeLane !== undefined && !active
            const delay = waveDelay(n.layer)
            const haloX = x(active && activeLane !== undefined ? pointCol(n, activeLane) : points[0].c)
            const haloTransition = "opacity .6s ease, transform .6s cubic-bezier(.34,1.56,.64,1)"
            const haloBase = { transformBox: "fill-box" as const, transformOrigin: "center", transition: haloTransition, transitionDelay: `${delay}ms` }
            return (
              <g key={n.id} className="mm-row" style={{ opacity: dimRow ? 0.35 : 1, transition: "opacity .55s ease", transitionDelay: `${delay}ms` }}>
                <circle cx={haloX} cy={cy} r={Math.max(12, r + 7)} fill="#a855f7" style={{ ...haloBase, opacity: active ? 0.24 : 0, transform: active ? "scale(1)" : "scale(0.35)" }} />
                <circle cx={haloX} cy={cy} r={Math.max(9, r + 4)} fill="none" stroke="#a855f7" strokeWidth={1.5} style={{ ...haloBase, opacity: active ? 0.8 : 0, transform: active ? "scale(1)" : "scale(0.5)" }} />
                {active && <circle key={`pulse-${activeKey}`} className="mm-pulse" cx={haloX} cy={cy} r={Math.max(8, r + 3)} fill="none" stroke="#c4b5fd" strokeWidth={2} style={{ animationDelay: `${delay}ms` }} />}
                <rect className="mm-row-bg" x={4} y={cy - ROW_H / 2 + 3} width={W - 8} height={ROW_H + rowExtra - 4} rx={8} />
                {n.metrobus ? (
                  // Parada del Metrobús: el logo va al lado del nombre, en el
                  // lugar del símbolo (si la parada tiene uno, lo reemplaza).
                  <image
                    href="/metrobus.png"
                    x={PAD_X}
                    y={cy - METRO_LOGO_H / 2}
                    width={METRO_LOGO_W}
                    height={METRO_LOGO_H}
                    style={{ pointerEvents: "none" }}
                  >
                    <title>Metrobús</title>
                  </image>
                ) : (
                  // Uno o varios símbolos, uno al lado del otro.
                  (n.icons ?? []).map((k, i) => (
                    <MindMapIcon
                      key={k}
                      iconKey={k}
                      size={ICON_SIZE}
                      x={PAD_X + i * (ICON_SIZE + ICON_SPACING)}
                      y={cy - ICON_SIZE / 2}
                      color="var(--primary, #bf00ff)"
                      strokeWidth={2}
                    />
                  ))
                )}
                <text x={textX} y={cy} dy="0.32em" fontSize={11} fontWeight={isEnd ? 700 : 400} fill="var(--sidebar-foreground, #eee)">
                  <title>{n.name}</title>
                  {lines.map((line, i) => (
                    <tspan key={i} x={textX} dy={i === 0 ? undefined : NAME_LINE_H}>{line}</tspan>
                  ))}
                </text>
                {combos.length > 0 && (() => {
                  // Pastillas en una segunda línea; las que no entran en el
                  // ancho disponible se resumen en un "+N".
                  const rowY = cy + 10 + linesExtra
                  const available = PAD_X + LABEL_W - textX - 6
                  let cx = textX
                  const els: React.ReactNode[] = []
                  let shown = 0
                  for (const c of combos) {
                    const w = chipWidth(c.r)
                    const restAfter = combos.length - shown - 1
                    const reserve = restAfter > 0 ? chipWidth(`+${restAfter}`) + CHIP_GAP : 0
                    if (cx - textX + w + reserve > available && shown > 0) break
                    els.push(
                      <g
                        key={c.r}
                        transform={`translate(${cx}, ${rowY})`}
                        style={{ cursor: onLineRequest ? "pointer" : "default" }}
                        onClick={onLineRequest ? () => onLineRequest(c.r) : undefined}
                      >
                        <rect width={w} height={CHIP_H} rx={4} fill={c.c} />
                        <text x={w / 2} y={CHIP_H / 2} dy="0.35em" textAnchor="middle" fontSize={9} fontWeight={700} fill={readableTextColor(c.c)}>
                          {c.r}
                        </text>
                      </g>
                    )
                    cx += w + CHIP_GAP
                    shown += 1
                  }
                  if (shown < combos.length) {
                    const label = `+${combos.length - shown}`
                    const w = chipWidth(label)
                    els.push(
                      <g
                        key="more"
                        transform={`translate(${cx}, ${rowY})`}
                        style={{ cursor: "pointer" }}
                        onMouseEnter={(e) => openPop(e.currentTarget, n.name, combos)}
                        onMouseLeave={scheduleClose}
                        onClick={(e) => openPop(e.currentTarget, n.name, combos)}
                      >
                        <rect width={w} height={CHIP_H} rx={4} fill="rgba(120,120,120,0.55)" />
                        <text x={w / 2} y={CHIP_H / 2} dy="0.35em" textAnchor="middle" fontSize={9} fontWeight={700} fill="#fff">{label}</text>
                      </g>
                    )
                  }
                  return els
                })()}
                {points.map((p) =>
                  isEnd ? (
                    // Cabecera de cualquier ramal: punto más grande, lleno, con aro blanco.
                    <circle key={p.c} cx={x(p.c)} cy={cy} r={p.r + 2} fill={p.color} stroke="#fff" strokeWidth={p.ring} />
                  ) : (
                    // Parada: punto blanco con aro del color del ramal. El tamaño
                    // crece con la cantidad de ramales que pasan por ella. Si para
                    // un servicio especial, lleva un punto de color adentro.
                    <g key={p.c}>
                      <circle cx={x(p.c)} cy={cy} r={p.r} fill="#fff" stroke={p.color} strokeWidth={p.ring} />
                      {p.inner && <circle cx={x(p.c)} cy={cy} r={Math.max(1.5, (p.r - p.ring / 2) * 0.55)} fill={p.inner} />}
                    </g>
                  )
                )}
              </g>
            )
          })}
        </svg>
      </div>
      </div>
      <style>{`.mm-row-bg{fill:transparent;transition:fill .15s ease}.mm-row:hover .mm-row-bg{fill:color-mix(in oklab,var(--brand,#7f00ff) 12%,transparent)}.mm-scroll{scrollbar-width:thin;scrollbar-color:var(--border,#444) transparent}.mm-pulse{opacity:0;transform-box:fill-box;transform-origin:center;animation:mm-pulse .95s ease-out forwards}@keyframes mm-pulse{0%{opacity:.9;transform:scale(.7)}100%{opacity:0;transform:scale(2.4)}}@media (prefers-reduced-motion:reduce){.mm-pulse{animation:none}}@keyframes mm-pop-in{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:translateY(0)}}@keyframes mm-pop-in-up{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}`}</style>
      {pop && (
        <div
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: pop.top,
            bottom: pop.bottom,
            zIndex: 30,
            boxSizing: "border-box",
            padding: "8px 10px",
            borderRadius: 10,
            background: "var(--popover, #1c1c1f)",
            color: "var(--popover-foreground, #eee)",
            border: "1px solid var(--border, rgba(255,255,255,0.14))",
            boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
            // Fundido (y un pequeño desplazamiento) al abrir y cerrar.
            opacity: visible ? 1 : 0,
            transform: visible ? "translateY(0)" : pop.bottom !== undefined ? "translateY(4px)" : "translateY(-4px)",
            transition: `opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease`,
            animation: `${pop.bottom !== undefined ? "mm-pop-in-up" : "mm-pop-in"} ${FADE_MS}ms ease`,
            pointerEvents: visible ? "auto" : "none",
          }}
        >
          <div style={{ fontSize: 10, marginBottom: 6, opacity: 0.75, whiteSpace: "normal", overflowWrap: "anywhere" }}>
            En <b style={{ fontWeight: 600 }}>{pop.stop}</b> combina con {pop.combos.length} {pop.combos.length === 1 ? "línea" : "líneas"}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {pop.combos.map((c) => (
              <button
                key={c.r}
                type="button"
                onClick={onLineRequest ? () => onLineRequest(c.r) : undefined}
                style={{
                  background: c.c,
                  color: readableTextColor(c.c),
                  fontSize: 10,
                  fontWeight: 700,
                  lineHeight: 1,
                  padding: "4px 6px",
                  borderRadius: 5,
                  border: "none",
                  cursor: onLineRequest ? "pointer" : "default",
                }}
              >
                {c.r}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
