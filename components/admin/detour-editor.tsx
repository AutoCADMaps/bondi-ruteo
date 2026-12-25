"use client"

// Dibujar el desvío de una alerta de servicio. No toca el recorrido original: el
// trazado y las paradas temporales se guardan en la alerta, y el empalme con cada
// ramal lo calcula lib/site/detours.ts (el mismo código que usa la página).
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import L from "leaflet"
import "leaflet/dist/leaflet.css"
import { useTheme } from "next-themes"
import { MapPin, Plus, Route, Trash2, Undo2, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox, CheckboxLabel } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import type { Stop } from "@/lib/admin-stops"
import { compareByRef, compareRefValues } from "@/lib/ref-sort"
import { applyDetours, applyStops, detourPath, distM, distToPathM, findJoin, type Detour, type DetourStop, type LatLon } from "@/lib/site/detours"
import { addWaysToGraph, buildStreetGraph, shortestPath, snapNearNeighbors, type StreetGraph } from "@/lib/street-graph"

const CARTO_API_KEY = process.env.NEXT_PUBLIC_CARTO_API_KEY
const CARTO_KEY_PARAM = CARTO_API_KEY ? `?key=${CARTO_API_KEY}` : ""
const tileUrl = (dark: boolean) => `https://{s}.basemaps.cartocdn.com/${dark ? "dark" : "light"}_all/{z}/{x}/{y}{r}.png${CARTO_KEY_PARAM}`
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'

const BRAND = "#7F00FF"
// Paradas ya cargadas (de cualquier línea) que se ofrecen cerca del desvío.
const NEARBY_STOP_M = 40
const STREETS_MIN_ZOOM = 14

// Lo que hace falta de cada ramal guardado en Ruteo.
export interface DetourLine {
  id: string
  ref: string
  ramalRef?: string
  name: string
  color: string
  points: { lat: number; lon: number }[]
  discontinued?: boolean
}

// Un desvío mientras se edita. "off": ramales que empalman pero se destildaron.
interface Draft {
  id: string
  start: LatLon | null // primer punto, mientras no hay ningún tramo
  legs: LatLon[][]
  showCut: boolean
  stops: DetourStop[]
  keepStops: string[]
  off: string[]
}

interface Ramal {
  line: string
  ramal: string
  name: string
  color: string
  route: LatLon[]
}

const normalize = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()
const newId = () => Math.random().toString(36).slice(2, 10)
const emptyDraft = (): Draft => ({ id: newId(), start: null, legs: [], showCut: true, stops: [], keepStops: [], off: [] })
const waypointsOf = (d: Draft): LatLon[] => (d.legs.length > 0 ? [d.legs[0][0], ...d.legs.map((l) => l[l.length - 1])] : d.start ? [d.start] : [])
const isEmpty = (d: Draft) => d.legs.length === 0 && !d.start && d.stops.length === 0

// Dónde queda una parada respecto del desvío: metros desde el comienzo y si está
// en la mano por la que va el colectivo (la derecha) o en la de enfrente.
function placeOnPath(path: LatLon[], p: LatLon): { pos: number; across: boolean } {
  const kx = 111320 * Math.cos((p[0] * Math.PI) / 180), ky = 111320
  let best = Infinity, pos = 0, across = false, done = 0
  for (let i = 1; i < path.length; i++) {
    const dx = (path[i][1] - path[i - 1][1]) * kx, dy = (path[i][0] - path[i - 1][0]) * ky
    const px = (p[1] - path[i - 1][1]) * kx, py = (p[0] - path[i - 1][0]) * ky
    const len = Math.hypot(dx, dy)
    if (len === 0) continue
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (len * len)))
    const dist = Math.hypot(px - t * dx, py - t * dy)
    if (dist < best) {
      best = dist
      pos = done + t * len
      // A la izquierda por más de 3 m; más cerca no se puede asegurar.
      across = (dx * py - dy * px) / len > 3
    }
    done += len
  }
  return { pos, across }
}

export function DetourEditor({
  open,
  onClose,
  lineRefs,
  lines,
  stops,
  initial,
  onSave,
}: {
  open: boolean
  onClose: () => void
  lineRefs: string[]
  lines: DetourLine[]
  stops: Stop[]
  initial: Detour[]
  // Si falla tira el error y la ventana queda abierta con lo dibujado.
  onSave: (detours: Detour[]) => Promise<void> | void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(1200px,96vw)]"
        // Un clic afuera o Escape no pueden tirar un desvío a medio dibujar.
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <Editor lineRefs={lineRefs} lines={lines} stops={stops} initial={initial} onSave={onSave} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}

function Editor({ lineRefs, lines, stops, initial, onSave, onClose }: Omit<Parameters<typeof DetourEditor>[0], "open">) {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === "dark"

  const refsKey = lineRefs.join("|")
  const ramales = useMemo<Ramal[]>(() => {
    const refs = new Set(refsKey.split("|"))
    return lines
      .filter((l) => refs.has(l.ref) && (l.ramalRef ?? "").trim() !== "" && !l.discontinued && l.points.length > 1)
      .sort((a, b) => compareByRef(a, b))
      .map((l) => ({ line: l.ref, ramal: l.ramalRef!.trim(), name: l.name, color: l.color || BRAND, route: l.points.map((p): LatLon => [p.lat, p.lon]) }))
  }, [lines, refsKey])

  const [drafts, setDrafts] = useState<Draft[]>(() => {
    const loaded = initial.map((d): Draft => {
      const path = detourPath(d.legs)
      const on = new Set(d.ramales.map((r) => r.ramal))
      return { id: d.id, start: null, legs: d.legs, showCut: d.showCut, stops: d.stops, keepStops: d.keepStops, off: ramales.filter((r) => !on.has(r.ramal) && findJoin(r.route, path)).map((r) => r.ramal) }
    })
    return loaded.length > 0 ? loaded : [emptyDraft()]
  })
  const [activeId, setActiveId] = useState(() => drafts[0].id)
  const [mode, setMode] = useState<"path" | "stops">("path")
  const [follow, setFollow] = useState(true)
  const [working, setWorking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [focusStop, setFocusStop] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [history, setHistory] = useState<Draft[][]>([])

  const active = drafts.find((d) => d.id === activeId) ?? drafts[0]

  // Los eventos del mapa leen siempre lo último sin volver a armarlo.
  const now = useRef({ drafts, active, mode, follow })
  now.current = { drafts, active, mode, follow }

  const change = useCallback((id: string, fn: (d: Draft) => Draft, remember = true) => {
    const prev = now.current.drafts
    if (remember) setHistory((h) => [...h.slice(-49), prev])
    const next = prev.map((d) => (d.id === id ? fn(d) : d))
    // Varios cambios seguidos antes del próximo redibujo parten del último.
    now.current = { ...now.current, drafts: next, active: next.find((d) => d.id === now.current.active.id) ?? next[0] }
    setDrafts(next)
    setMessage(null)
    setConfirmDiscard(false)
  }, [])

  function undo() {
    const prev = history[history.length - 1]
    if (!prev) return
    setHistory((h) => h.slice(0, -1))
    setDrafts(prev)
    if (!prev.some((d) => d.id === activeId)) setActiveId(prev[0].id)
  }

  // Ctrl+Z deshace acá. Se corta antes de que llegue al editor de atrás, que
  // desharía el ruteo de la línea abierta.
  const undoRef = useRef(undo)
  undoRef.current = undo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase()
      if (!(e.ctrlKey || e.metaKey) || (key !== "z" && key !== "y")) return
      // Escribiendo un nombre, es el deshacer normal del texto.
      if (e.target instanceof HTMLInputElement) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (key === "z" && !e.shiftKey) undoRef.current()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [])

  // ── Calles ──────────────────────────────────────────────────────────────
  const graphRef = useRef<StreetGraph | null>(null)
  const boxesRef = useRef<L.LatLngBounds[]>([])
  const loadStreets = useCallback(async (b: L.LatLngBounds) => {
    graphRef.current ??= buildStreetGraph([])
    if (boxesRef.current.some((x) => x.contains(b))) return
    const res = await fetch(`/api/admin/streets?bbox=${b.getSouth()},${b.getWest()},${b.getNorth()},${b.getEast()}`)
    const data = await res.json().catch(() => ({}))
    if (!res.ok || data.error) throw new Error(data.error || "No se pudieron cargar las calles")
    addWaysToGraph(graphRef.current, data.ways)
    boxesRef.current.push(b)
  }, [])

  const keyAt = useRef(new Map<string, string>()) // punto -> nodo del grafo
  const pointOf = (key: string): LatLon => {
    const n = graphRef.current!.nodes.get(key)!
    const p: LatLon = [n.lat, n.lon]
    keyAt.current.set(p.join(), key)
    return p
  }
  const keyOf = (p: LatLon) => {
    const known = keyAt.current.get(p.join())
    if (known) return known
    const key = snapNearNeighbors(graphRef.current!, p[0], p[1], {})
    if (key) keyAt.current.set(p.join(), key)
    return key
  }

  // Tramo entre dos puntos: por calles o, si se pide (o no hay camino), derecho.
  const legBetween = useCallback(async (a: LatLon, b: LatLon): Promise<{ leg: LatLon[]; straight: boolean }> => {
    if (!now.current.follow) return { leg: [a, b], straight: false }
    await loadStreets(L.latLngBounds([a, b]).pad(0.2).extend([a[0] - 0.01, a[1] - 0.01]).extend([a[0] + 0.01, a[1] + 0.01]).extend([b[0] - 0.01, b[1] - 0.01]).extend([b[0] + 0.01, b[1] + 0.01]))
    const ka = keyOf(a), kb = keyOf(b)
    const mid = ka && kb ? shortestPath(graphRef.current!, ka, kb) : null
    return mid ? { leg: detourPath([[a, ...mid, b]]), straight: false } : { leg: [a, b], straight: true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadStreets])

  const snap = useCallback(async (p: LatLon, prev?: LatLon, next?: LatLon): Promise<LatLon> => {
    if (!now.current.follow) return p
    await loadStreets(L.latLngBounds([p[0] - 0.01, p[1] - 0.01], [p[0] + 0.01, p[1] + 0.01]))
    const key = snapNearNeighbors(graphRef.current!, p[0], p[1], { prev: prev && keyOf(prev), next: next && keyOf(next) })
    if (!key) return p
    const at = pointOf(key)
    // Sin calles cerca, el punto queda donde se tocó.
    return L.latLng(at).distanceTo(p) > 150 ? p : at
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadStreets])

  // Los cambios de trazado esperan calles: van de a uno, en orden.
  const queue = useRef<Promise<void>>(Promise.resolve())
  const edit = useCallback((job: () => Promise<boolean | void>) => {
    queue.current = queue.current.then(async () => {
      setWorking(true)
      try {
        const straight = await job()
        if (straight) setMessage("No encontré camino por las calles en ese tramo: quedó en línea recta.")
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "No se pudo calcular el tramo")
      } finally {
        setWorking(false)
      }
    })
  }, [])

  const get = (id: string) => now.current.drafts.find((d) => d.id === id)

  const addPoint = useCallback((raw: LatLon) => {
    const id = now.current.active.id
    edit(async () => {
      const d = get(id)
      if (!d) return
      const last = waypointsOf(d).pop()
      const p = await snap(raw, last)
      if (!last) return change(id, (x) => ({ ...x, start: p }))
      if (p.join() === last.join()) return
      const { leg, straight } = await legBetween(last, p)
      change(id, (x) => ({ ...x, start: null, legs: [...x.legs, leg] }))
      return straight
    })
  }, [change, edit, legBetween, snap])

  // Mueve el punto i, o agrega uno nuevo en medio del tramo i ("insert").
  const placePoint = useCallback((id: string, i: number, raw: LatLon, insert: boolean) => {
    edit(async () => {
      const d = get(id)
      if (!d) return
      const pts = waypointsOf(d)
      const prev = insert ? pts[i] : pts[i - 1]
      const next = pts[i + 1]
      const p = await snap(raw, prev, next)
      if (!prev && !next) return change(id, (x) => ({ ...x, start: p }))
      const before = prev ? await legBetween(prev, p) : null
      const after = next ? await legBetween(p, next) : null
      change(id, (x) => {
        const legs = [...x.legs]
        const from = insert ? i : Math.max(0, i - 1)
        legs.splice(from, insert ? 1 : (prev ? 1 : 0) + (next ? 1 : 0), ...[before, after].flatMap((l) => (l ? [l.leg] : [])))
        return { ...x, legs }
      })
      return before?.straight || after?.straight
    })
  }, [change, edit, legBetween, snap])

  const removePoint = useCallback((id: string, i: number) => {
    edit(async () => {
      const d = get(id)
      if (!d) return
      const pts = waypointsOf(d)
      if (pts.length <= 1) return change(id, (x) => ({ ...x, start: null }))
      if (pts.length === 2) return change(id, (x) => ({ ...x, legs: [], start: pts[1 - i] }))
      if (i === 0) return change(id, (x) => ({ ...x, legs: x.legs.slice(1) }))
      if (i === pts.length - 1) return change(id, (x) => ({ ...x, legs: x.legs.slice(0, -1) }))
      const { leg, straight } = await legBetween(pts[i - 1], pts[i + 1])
      change(id, (x) => ({ ...x, legs: [...x.legs.slice(0, i - 1), leg, ...x.legs.slice(i + 1)] }))
      return straight
    })
  }, [change, edit, legBetween])

  const addStop = useCallback((p: { lat: number; lng: number; name: string; stopId?: string }) => {
    const stop = { id: newId(), ...p }
    change(now.current.active.id, (d) => ({ ...d, stops: [...d.stops, stop] }))
    if (!p.name && !p.stopId) setFocusStop(stop.id)
  }, [change])

  // Asigna (o saca) paradas que ya existen, solo mientras dura el desvío.
  const assignStops = useCallback((list: Stop[], on: boolean) => {
    const ids = new Set(list.map((s) => s.id))
    change(now.current.active.id, (d) => ({
      ...d,
      stops: [...d.stops.filter((t) => !t.stopId || !ids.has(t.stopId)), ...(on ? list.map((s) => ({ id: newId(), lat: s.lat, lng: s.lng, name: s.name, stopId: s.id })) : [])],
    }))
  }, [change])

  // ── Qué ramales empalman y qué paradas se saltean ───────────────────────
  const paths = useMemo(() => new Map(drafts.map((d) => [d.id, detourPath(d.legs)])), [drafts])
  const fits = useMemo(
    () => new Map(drafts.map((d) => [d.id, new Set(ramales.filter((r) => findJoin(r.route, paths.get(d.id)!)).map((r) => r.ramal))])),
    [drafts, paths, ramales],
  )
  const appliesTo = (d: Draft, r: Ramal) => fits.get(d.id)!.has(r.ramal) && !d.off.includes(r.ramal)

  const applied = useMemo(
    () =>
      ramales.map((r) => ({
        r,
        res: applyDetours(r.route, drafts.filter((d) => appliesTo(d, r)).map((d) => ({ id: d.id, path: paths.get(d.id)!, showCut: d.showCut, stops: [], keepStops: [] }))),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ramales, drafts, paths, fits],
  )

  // Paradas originales de los ramales con desvío: id -> desvíos que la saltean.
  const lineStops = useMemo(() => {
    const out = new Map<string, { stop: Stop; cutBy: Set<string> }>()
    for (const { r, res } of applied) {
      const own = stops.flatMap((s) => s.lines.filter((l) => l.ramalRef.trim() === r.ramal).map((l) => ({ id: s.id, lat: s.lat, lng: s.lng, order: l.order, stop: s })))
      for (const s of own) if (!out.has(s.id)) out.set(s.id, { stop: s.stop, cutBy: new Set() })
      for (const span of res.spans) {
        for (const s of applyStops(own, r.route, [span])) if (s.suspended) out.get(s.id)!.cutBy.add(span.detour.id)
      }
    }
    return out
  }, [applied, stops])

  // Paradas que ya existen y se pueden asignar al desvío. Quedan afuera las que
  // todos los ramales desviados ya usan (no hay nada que asignar).
  const assignedIds = new Set(active.stops.flatMap((t) => (t.stopId ? [t.stopId] : [])))
  const assignable = useMemo(() => {
    if (mode !== "stops") return []
    const on = ramales.filter((r) => appliesTo(active, r)).map((r) => r.ramal)
    return stops.filter((s) => {
      if (on.length === 0 || lineStops.get(s.id)?.cutBy.has(active.id)) return true
      const own = new Set(s.lines.map((l) => l.ramalRef.trim()))
      return !on.every((r) => own.has(r))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, fits, lineStops, mode, ramales, stops])

  // Las que están sobre el desvío.
  const nearby = useMemo(() => {
    const path = paths.get(active.id)!
    if (path.length < 2) return []
    const box = L.latLngBounds(path).pad(0.05)
    return assignable
      .filter((s) => box.contains([s.lat, s.lng]) && distToPathM(path, [s.lat, s.lng], NEARBY_STOP_M) <= NEARBY_STOP_M)
      .map((stop) => ({ stop, ...placeOnPath(path, [stop.lat, stop.lng]) }))
      .sort((a, b) => Number(a.across) - Number(b.across) || a.pos - b.pos)
  }, [active.id, assignable, paths])

  // Las del tramo salteado que no están ya en la lista de arriba.
  const activeCut = [...lineStops.values()].filter((s) => s.cutBy.has(active.id) && !nearby.some((n) => n.stop.id === s.stop.id))

  // Buscador: cualquier otra parada, primero las más cercanas al desvío.
  const [query, setQuery] = useState("")
  const found = useMemo(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean)
    if (words.join("").length < 2) return []
    const path = paths.get(active.id)!
    const from = path[Math.floor(path.length / 2)] ?? waypointsOf(active)[0]
    return assignable
      .filter((s) => { const n = normalize(s.name); return words.every((w) => n.includes(w)) })
      .map((s) => ({ s, m: from ? distM(from, [s.lat, s.lng]) : 0 }))
      .sort((a, b) => a.m - b.m)
      .slice(0, 12)
      .map((x) => x.s)
  }, [active, assignable, paths, query])

  const refOfRamal = useMemo(() => new Map(lines.map((l) => [(l.ramalRef ?? "").trim(), l.ref])), [lines])
  const refsOf = (s: Stop) => [...new Set(s.lines.flatMap((l) => refOfRamal.get(l.ramalRef.trim()) ?? []))].sort(compareRefValues).join(", ")

  // ── Mapa ────────────────────────────────────────────────────────────────
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layerRef = useRef<L.LayerGroup | null>(null)

  useEffect(() => {
    if (!container) return
    const map = L.map(container, { preferCanvas: true }).setView([-34.6, -58.45], 12)
    mapRef.current = map
    map.createPane("desvioParadas").style.zIndex = "450"
    layerRef.current = L.layerGroup().addTo(map)
    const drawn = now.current.drafts.flatMap((d) => detourPath(d.legs))
    const all = drawn.length > 0 ? drawn : ramales.flatMap((r) => r.route)
    if (all.length > 0) map.fitBounds(L.latLngBounds(all), { padding: [40, 40] })
    map.on("click", (e: L.LeafletMouseEvent) => {
      if (now.current.mode === "path") addPoint([e.latlng.lat, e.latlng.lng])
      else addStop({ lat: e.latlng.lat, lng: e.latlng.lng, name: "" })
    })
    // Calles de lo que se está viendo, para que el próximo clic responda ya.
    map.on("moveend", () => {
      if (map.getZoom() >= STREETS_MIN_ZOOM) loadStreets(map.getBounds()).catch(() => {})
    })
    // El diálogo anima su apertura: sin esto el mapa queda con tamaño 0.
    const t = setTimeout(() => {
      map.invalidateSize()
      if (all.length > 0) map.fitBounds(L.latLngBounds(all), { padding: [40, 40] })
    }, 250)
    return () => {
      clearTimeout(t)
      map.remove()
      mapRef.current = null
      layerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const tiles = L.tileLayer(tileUrl(isDark), { attribution: TILE_ATTRIBUTION, maxZoom: 19 }).addTo(map)
    return () => { tiles.remove() }
  }, [container, isDark])

  useEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    layer.clearLayers()
    // Recorridos: como van a quedar en la página los que tienen desvío, y grises
    // los que no.
    for (const { r, res } of applied) {
      if (res.spans.length > 0) continue
      L.polyline(r.route, { color: "#8b8b8b", weight: 3, opacity: 0.6, interactive: false }).addTo(layer)
    }
    for (const { r, res } of applied) {
      if (res.spans.length === 0) continue
      for (const cut of res.cuts) L.polyline(cut.path, { color: r.color, weight: 4, opacity: cut.show ? 0.35 : 0.15, dashArray: cut.show ? undefined : "2 8", interactive: false }).addTo(layer)
      L.polyline(res.route, { color: r.color, weight: 4, opacity: 0.9, interactive: false }).addTo(layer)
    }
    for (const d of drafts) {
      const isActive = d.id === active.id
      d.legs.forEach((leg, i) => {
        const pl = L.polyline(leg, { color: BRAND, weight: isActive ? 6 : 5, opacity: isActive ? 0.95 : 0.5, bubblingMouseEvents: false }).addTo(layer)
        pl.on("click", (e: L.LeafletMouseEvent) => {
          if (!isActive) setActiveId(d.id)
          else if (now.current.mode === "path") placePoint(d.id, i, [e.latlng.lat, e.latlng.lng], true)
          else addStop({ lat: e.latlng.lat, lng: e.latlng.lng, name: "" })
        })
      })
    }
    // Paradas originales; las que se saltean, apagadas y con una cruz al costado.
    const offered = new Set(nearby.map((n) => n.stop.id))
    for (const { stop, cutBy } of lineStops.values()) {
      if (offered.has(stop.id)) continue
      const cut = [...cutBy].some((id) => !drafts.find((d) => d.id === id)?.keepStops.includes(stop.id))
      const mark = L.circleMarker([stop.lat, stop.lng], { pane: "desvioParadas", radius: 5, weight: 1.5, color: cut ? "#ef4444" : "#ffffff", fillColor: cut ? "#9ca3af" : "#111827", fillOpacity: cut ? 0.4 : 1, bubblingMouseEvents: false }).addTo(layer)
      const own = cutBy.has(active.id)
      mark.bindTooltip(`${stop.name || "(sin nombre)"}${cut ? " · no se usa" : ""}`.replace(/</g, "&lt;"), { direction: "top" })
      mark.on("click", () => { if (own) toggleKeep(stop.id) })
    }
    for (const { stop: s } of nearby) {
      if (assignedIds.has(s.id)) continue
      const mark = L.circleMarker([s.lat, s.lng], { pane: "desvioParadas", radius: 6, weight: 2, color: BRAND, fillColor: "#ffffff", fillOpacity: 0.5, dashArray: "2 3", bubblingMouseEvents: false }).addTo(layer)
      mark.bindTooltip(`Asignar esta parada: ${s.name || "(sin nombre)"}`.replace(/</g, "&lt;"), { direction: "top" })
      mark.on("click", () => assignStops([s], true))
    }
    for (const d of drafts) {
      const isActive = d.id === active.id
      d.stops.forEach((s) => {
        const icon = L.divIcon({ className: "", iconSize: [18, 18], iconAnchor: [9, 9], html: `<div style="width:18px;height:18px;border-radius:50%;background:#fff;border:5px solid ${BRAND};box-shadow:0 1px 4px rgba(0,0,0,.5);opacity:${isActive ? 1 : 0.6}"></div>` })
        const m = L.marker([s.lat, s.lng], { icon, draggable: isActive && !s.stopId, zIndexOffset: 500 }).addTo(layer)
        m.bindTooltip((s.name || "Parada temporal").replace(/</g, "&lt;"), { direction: "top", offset: [0, -8] })
        m.on("click", () => { setActiveId(d.id); setMode("stops"); setFocusStop(s.id) })
        m.on("dragend", () => {
          const ll = m.getLatLng()
          change(d.id, (x) => ({ ...x, stops: x.stops.map((y) => (y.id === s.id ? { ...y, lat: ll.lat, lng: ll.lng } : y)) }))
        })
      })
    }
    if (mode === "path") {
      const pts = waypointsOf(active)
      pts.forEach((p, i) => {
        const end = i === 0 || i === pts.length - 1
        const size = end ? 16 : 12
        const icon = L.divIcon({ className: "", iconSize: [size, size], iconAnchor: [size / 2, size / 2], html: `<div style="width:${size}px;height:${size}px;border-radius:4px;background:${i === 0 ? "#16a34a" : end ? "#dc2626" : "#fff"};border:2px solid ${end ? "#fff" : BRAND};box-shadow:0 1px 4px rgba(0,0,0,.5)"></div>` })
        const m = L.marker(p, { icon, draggable: true, zIndexOffset: 1000 }).addTo(layer)
        m.on("dragend", () => { const ll = m.getLatLng(); placePoint(active.id, i, [ll.lat, ll.lng], false) })
        m.on("contextmenu", (e) => { L.DomEvent.preventDefault((e as L.LeafletMouseEvent).originalEvent); removePoint(active.id, i) })
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container, applied, drafts, active, mode, lineStops, nearby])

  function toggleKeep(stopId: string) {
    change(now.current.active.id, (d) => ({ ...d, keepStops: d.keepStops.includes(stopId) ? d.keepStops.filter((x) => x !== stopId) : [...d.keepStops, stopId] }))
  }

  function removeDraft(id: string) {
    const rest = drafts.filter((d) => d.id !== id)
    const next = rest.length > 0 ? rest : [emptyDraft()]
    setHistory((h) => [...h.slice(-49), drafts])
    setDrafts(next)
    if (!next.some((d) => d.id === activeId)) setActiveId(next[0].id)
  }

  async function save() {
    setMessage(null)
    const out: Detour[] = []
    for (const [i, d] of drafts.entries()) {
      if (isEmpty(d)) continue
      const label = `El desvío ${i + 1}`
      if (d.legs.length === 0) return setMessage(`${label} no tiene recorrido: marcá al menos dónde se sale y dónde vuelve.`)
      const on = ramales.filter((r) => appliesTo(d, r))
      if (on.length === 0) return setMessage(`${label} no empalma con ningún ramal tildado.`)
      const cutIds = new Set([...lineStops.values()].filter((s) => s.cutBy.has(d.id)).map((s) => s.stop.id))
      out.push({
        id: d.id,
        ramales: on.map((r) => ({ line: r.line, ramal: r.ramal })),
        legs: d.legs,
        showCut: d.showCut,
        stops: d.stops.map((s) => ({ ...s, name: s.name.trim() })),
        keepStops: d.keepStops.filter((s) => cutIds.has(s)),
      })
    }
    setSaving(true)
    try {
      await onSave(out)
      onClose()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo guardar")
    } finally {
      setSaving(false)
    }
  }

  const points = waypointsOf(active).length
  const activeFits = fits.get(active.id)!
  // Los que empalman, primero: una alerta puede tener decenas de ramales.
  const sortedRamales = [...ramales].sort((a, b) => Number(activeFits.has(b.ramal)) - Number(activeFits.has(a.ramal)))
  const heading = "text-xs font-semibold text-muted-foreground"

  return (
    <>
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <DialogTitle className="text-base">Dibujar desvío</DialogTitle>
          <DialogDescription className="truncate text-xs">
            Línea {lineRefs.join(", ")} · el recorrido original no se modifica
          </DialogDescription>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={undo} disabled={history.length === 0 || working} title="Deshacer el último cambio">
            <Undo2 size={13} /> Deshacer
          </Button>
          <Button size="sm" variant="outline" onClick={() => (history.length > 0 && !confirmDiscard ? setConfirmDiscard(true) : onClose())} disabled={saving}>
            {confirmDiscard ? "¿Descartar cambios?" : "Cancelar"}
          </Button>
          <Button size="sm" onClick={save} disabled={saving || working}>{saving ? "Guardando…" : "Guardar"}</Button>
        </div>
      </div>
      {message && <p className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-700 dark:text-amber-300">{message}</p>}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative min-h-[45%] flex-1">
          <div ref={setContainer} className="absolute inset-0 z-0" style={{ cursor: "crosshair" }} />
          {working && <span className="absolute left-1/2 top-3 z-[1] -translate-x-1/2 rounded-full bg-background/90 px-3 py-1 text-xs shadow">Calculando…</span>}
        </div>

        <div className="sidebar-scroll flex w-full flex-col gap-4 overflow-y-auto border-t p-4 md:w-80 md:border-l md:border-t-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {drafts.map((d, i) => (
              <span key={d.id} className={`inline-flex items-center rounded-full text-xs font-semibold ${d.id === active.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                <button type="button" className="py-1 pl-3 pr-1.5" onClick={() => setActiveId(d.id)}>Desvío {i + 1}</button>
                <button type="button" className="py-1 pl-0.5 pr-2 opacity-70 hover:opacity-100" title={`Borrar el desvío ${i + 1}`} aria-label={`Borrar el desvío ${i + 1}`} onClick={() => removeDraft(d.id)}>
                  <X size={11} />
                </button>
              </span>
            ))}
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              title="Otro desvío (por ejemplo, el de la vuelta)"
              onClick={() => {
                const d = emptyDraft()
                setHistory((h) => [...h.slice(-49), drafts])
                setDrafts([...drafts, d])
                setActiveId(d.id)
                setMode("path")
              }}
            >
              <Plus size={12} /> Otro
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
            {([["path", "Recorrido", Route], ["stops", "Paradas", MapPin]] as const).map(([k, label, Icon]) => (
              <button key={k} type="button" onClick={() => setMode(k)} aria-pressed={mode === k} className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold ${mode === k ? "bg-background shadow-sm" : "text-muted-foreground"}`}>
                <Icon size={13} /> {label}
              </button>
            ))}
          </div>

          {mode === "path" ? (
            <>
              <p className="text-xs text-muted-foreground">
                {points === 0
                  ? "Tocá en el recorrido el punto donde se sale."
                  : points === 1
                    ? "Seguí marcando por dónde va, hasta volver al recorrido."
                    : "Arrastrá un punto para moverlo, clic derecho para borrarlo, clic sobre el desvío para agregar uno en el medio."}
              </p>
              <CheckboxLabel className="text-xs" checked={follow} onCheckedChange={setFollow}>Seguir las calles</CheckboxLabel>
              <CheckboxLabel className="text-xs" checked={active.showCut} onCheckedChange={(v) => change(active.id, (d) => ({ ...d, showCut: v }))}>Mostrar atenuado el tramo que no se hace</CheckboxLabel>

              <div className="flex flex-col gap-1">
                <span className={heading}>Ramales</span>
                {ramales.length === 0 && <p className="text-xs text-muted-foreground">Estas líneas no tienen ramales dibujados en Ruteo.</p>}
                {sortedRamales.map((r) => {
                  const ok = activeFits.has(r.ramal)
                  const on = ok && !active.off.includes(r.ramal)
                  const toggle = () => change(active.id, (d) => ({ ...d, off: on ? [...d.off, r.ramal] : d.off.filter((x) => x !== r.ramal) }))
                  return (
                    <div key={r.ramal} className={`flex items-center gap-2 rounded-lg px-1.5 py-1 text-xs ${ok ? "cursor-pointer hover:bg-muted/60" : "opacity-55"}`} onClick={() => ok && toggle()}>
                      <Checkbox checked={on} disabled={!ok} onCheckedChange={toggle} aria-label={`Aplicar a ${r.name}`} />
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />
                      <span className="shrink-0 font-semibold">{r.ramal}</span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={r.name}>{r.name}</span>
                      {!ok && active.legs.length > 0 && <span className="shrink-0 text-[10px]" title="Las dos puntas tienen que quedar sobre el recorrido, en el sentido en que va.">no empalma</span>}
                    </div>
                  )
                })}
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">Tildá paradas que ya existen para asignarlas mientras dure el desvío, o tocá el mapa para crear una temporal.</p>
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className={heading}>Existentes sobre el desvío ({nearby.length})</span>
                  {(() => {
                    // Solo las de la mano del desvío: las de enfrente son de la vuelta.
                    const mine = nearby.filter((n) => !n.across).map((n) => n.stop)
                    if (mine.length < 2) return null
                    const all = mine.every((s) => assignedIds.has(s.id))
                    return <button type="button" title="Las de la vereda de enfrente no se incluyen" className="text-[11px] font-semibold text-primary hover:underline" onClick={() => assignStops(mine, !all)}>{all ? "Sacar todas" : "Asignar todas"}</button>
                  })()}
                </div>
                {nearby.length === 0 && <p className="text-[11px] text-muted-foreground">{active.legs.length === 0 ? "Dibujá primero el recorrido del desvío." : "No hay paradas cargadas sobre el desvío."}</p>}
                {nearby.map(({ stop: s, across }) => <ExistingStop key={s.id} stop={s} across={across} refs={refsOf(s)} on={assignedIds.has(s.id)} onToggle={(on) => assignStops([s], on)} />)}
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar otra parada por nombre…" aria-label="Buscar otra parada por nombre" className="mt-1 h-8 text-xs" />
                {found.length === 0 && normalize(query).length > 1 && <p className="text-[11px] text-muted-foreground">No encontré paradas con ese nombre.</p>}
                {found.map((s) => <ExistingStop key={s.id} stop={s} refs={refsOf(s)} on={assignedIds.has(s.id)} onToggle={(on) => assignStops([s], on)} onShow={() => mapRef.current?.setView([s.lat, s.lng], 17)} />)}
                {/* Asignadas que no están en la lista de arriba, para poder sacarlas. */}
                {active.stops.filter((t) => t.stopId && !nearby.some((n) => n.stop.id === t.stopId) && !found.some((s) => s.id === t.stopId)).map((t) => (
                  <CheckboxLabel key={t.id} className="px-1.5 py-1 text-xs" checked onCheckedChange={() => change(active.id, (d) => ({ ...d, stops: d.stops.filter((x) => x.id !== t.id) }))}>
                    {t.name || "(sin nombre)"}
                  </CheckboxLabel>
                ))}
              </div>
              <div className="flex flex-col gap-1.5">
                <span className={heading}>Temporales nuevas ({active.stops.filter((s) => !s.stopId).length})</span>
                {active.stops.filter((s) => !s.stopId).map((s) => (
                  <div key={s.id} className="flex items-center gap-1">
                    <Input
                      // El foco va a la recién agregada, para escribirle el nombre.
                      ref={(el) => {
                        if (el && focusStop === s.id) {
                          el.focus()
                          setFocusStop(null)
                        }
                      }}
                      value={s.name}
                      maxLength={120}
                      placeholder="Nombre de la parada"
                      aria-label="Nombre de la parada temporal"
                      className="h-8 text-xs"
                      onChange={(e) => change(active.id, (d) => ({ ...d, stops: d.stops.map((x) => (x.id === s.id ? { ...x, name: e.target.value } : x)) }), false)}
                    />
                    <button type="button" className="rounded p-1.5 text-muted-foreground hover:text-foreground" title="Borrar esta parada temporal" aria-label="Borrar esta parada temporal" onClick={() => change(active.id, (d) => ({ ...d, stops: d.stops.filter((x) => x.id !== s.id) }))}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
              {activeCut.length > 0 && (
                <div className="flex flex-col gap-1">
                  <span className={heading}>Del tramo que no se hace ({activeCut.length})</span>
                  <p className="text-[11px] text-muted-foreground">Tildá las que igual se siguen usando.</p>
                  {activeCut.map(({ stop }) => (
                    <CheckboxLabel key={stop.id} checked={active.keepStops.includes(stop.id)} onCheckedChange={() => toggleKeep(stop.id)}>
                      <span className="text-xs">{stop.name || "(sin nombre)"}</span>
                    </CheckboxLabel>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}

// Una parada que ya existe, con las líneas que paran ahí.
function ExistingStop({ stop, refs, across, on, onToggle, onShow }: { stop: Stop; refs: string; across?: boolean; on: boolean; onToggle: (on: boolean) => void; onShow?: () => void }) {
  return (
    <div className="flex items-start gap-1 rounded-lg px-1.5 py-1 hover:bg-muted/60">
      <CheckboxLabel className="min-w-0 flex-1 items-start text-xs" checked={on} onCheckedChange={onToggle}>
        <span className="min-w-0">
          {stop.name || "(sin nombre)"}
          {(refs || across) && <span className="block text-[11px] text-muted-foreground">{[refs && `Línea ${refs}`, across && "vereda de enfrente"].filter(Boolean).join(" · ")}</span>}
        </span>
      </CheckboxLabel>
      {onShow && (
        <button type="button" className="rounded p-1 text-muted-foreground hover:text-foreground" title="Ver en el mapa" aria-label="Ver en el mapa" onClick={onShow}>
          <MapPin size={12} />
        </button>
      )}
    </div>
  )
}
