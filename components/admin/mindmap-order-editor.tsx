"use client"

// Ajustes a mano del mapa esquemático de una línea: orden de las columnas
// (qué ramal va a la izquierda o a la derecha) y orden de las filas. El
// esquema lo arma Ruteo con el código del sitio copiado en lib/site
// (/api/admin/mindmap-order/preview), así que lo que se ve es lo que va a
// mostrar la página. Si mover una fila rompería el orden real de algún ramal
// (por ejemplo subir una parada por encima de la que la antecede), no se
// acepta y se avisa. Las columnas se pueden ordenar libremente.
//
// Cada cambio se guarda solo en local-data/mindmap-order.json. Se publica al
// sitio con la nube ("Publicar todo"), junto con las líneas y las paradas.
//
// Si después cambian los datos (se borra o recorta un ramal, se marcan o
// desmarcan paradas), lo que ya no existe se ignora y lo nuevo se ubica solo.
import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, GripVertical, RotateCcw } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { MindMapData } from "@/components/site/mind-map-view"

interface Row { key: string; name: string; ramales: string[] }
interface Lane { ramalRef: string; name: string; color?: string }
// Ramal principal y los de su grupo elegidos a mano (ver MindMapAxis en
// lib/site/mind-map.ts). El lado de cada ramal sale de su columna.
interface Axis { principal: string; members: string[] }
interface Preview {
  found: boolean
  view: MindMapData | null
  rows: Row[]
  autoKeys: string[]
  conflicts: string[]
  lanes: Lane[]
  autoLanes: string[]
}

const sameList = (a: string[] | null, b: string[] | null) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]))

// Colores para distinguir ramales en las listas cuando todos los ramales de la
// línea tienen el mismo color (pasa seguido: el color suele ser el de la línea).
const FALLBACK_COLORS = ["#2563eb", "#dc2626", "#16a34a", "#d97706", "#9333ea", "#0891b2", "#db2777", "#65a30d", "#ea580c", "#4f46e5"]

// Texto negro o blanco según el fondo (el amarillo con blanco no se lee).
function readableTextColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim())
  if (!m) return "#fff"
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? "#111" : "#fff"
}

const tint = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, transparent)`

// Fondo de una fila según sus ramales: un color tenue si es de uno solo;
// rayado diagonal con los colores de cada uno si la comparten varios.
function rowBackground(colors: string[]): string | undefined {
  if (colors.length === 0) return undefined
  if (colors.length === 1) return tint(colors[0], 16)
  const STRIPE = 7
  const stops = colors.map((c, i) => `${tint(c, 22)} ${i * STRIPE}px ${(i + 1) * STRIPE}px`).join(", ")
  return `repeating-linear-gradient(135deg, ${stops})`
}

export function MindMapOrderEditor({
  lineRef,
  onView,
}: {
  lineRef: string
  // Datos para dibujar el esquema (null mientras carga o si no hay esquema).
  onView: (view: MindMapData | null) => void
}) {
  const [rows, setRows] = useState<Row[]>([])
  const [autoKeys, setAutoKeys] = useState<string[]>([])
  const [lanes, setLanes] = useState<Lane[]>([])
  // Lo que se está editando (null = automático).
  const [order, setOrder] = useState<string[] | null>(null)
  const [laneOrder, setLaneOrder] = useState<string[] | null>(null)
  const [axes, setAxes] = useState<Axis[] | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const reqSeq = useRef(0)
  const onViewRef = useRef(onView)
  onViewRef.current = onView

  const preview = useCallback(async (ref: string, ord: string[] | null, lns: string[] | null, axs: Axis[] | null): Promise<Preview> => {
    const res = await fetch("/api/admin/mindmap-order/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ref, order: ord, lanes: lns, axes: axs }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || "No se pudo armar el esquema")
    return data as Preview
  }, [])

  // Aplica una vista previa al estado. Los órdenes a mano quedan tal como
  // quedaron (ya limpios de lo que no existe); si coinciden con el automático
  // se vuelven null. Devuelve lo que hay que guardar.
  const apply = useCallback((p: Preview, ord: string[] | null, lns: string[] | null) => {
    setRows(p.rows)
    setAutoKeys(p.autoKeys)
    setLanes(p.lanes)
    onViewRef.current(p.view)
    const laneKeys = p.lanes.map((l) => l.ramalRef)
    const nextLanes = lns && !sameList(laneKeys, p.autoLanes) ? laneKeys : null
    const rowKeys = p.rows.map((r) => r.key)
    const nextOrder = ord && !sameList(rowKeys, p.autoKeys) ? rowKeys : null
    setLaneOrder(nextLanes)
    setOrder(nextOrder)
    return { order: nextOrder, lanes: nextLanes }
  }, [])

  // Al cambiar de línea se carga de nuevo lo guardado.
  useEffect(() => {
    setRows([]); setAutoKeys([]); setLanes([]); setOrder(null); setLaneOrder(null); setAxes(null)
    setLoaded(false); setError(null); setNotice(null); setSavedMsg(null)
    onViewRef.current(null)
    if (!lineRef) return
    const seq = ++reqSeq.current
    setBusy(true)
    ;(async () => {
      try {
        const saved = await fetch(`/api/admin/mindmap-order?ref=${encodeURIComponent(lineRef)}`).then((r) => r.json())
        const savedOrder: string[] | null = Array.isArray(saved.order) ? saved.order : null
        const savedLanes: string[] | null = Array.isArray(saved.lanes) ? saved.lanes : null
        const savedAxes: Axis[] | null = Array.isArray(saved.axes) && saved.axes.length > 0 ? saved.axes : null
        const p = await preview(lineRef, savedOrder, savedLanes, savedAxes)
        if (seq !== reqSeq.current) return
        apply(p, savedOrder, savedLanes)
        setAxes(savedAxes)
        setLoaded(true)
        if (p.conflicts.length > 0) {
          setNotice(`Cambió el recorrido y parte del orden guardado ya no se puede respetar (${p.conflicts.join(", ")}). El resto se mantiene.`)
        }
      } catch (e) {
        if (seq === reqSeq.current) setError(e instanceof Error ? e.message : "Error")
      } finally {
        if (seq === reqSeq.current) setBusy(false)
      }
    })()
  }, [lineRef, preview, apply])

  async function run(ord: string[] | null, lns: string[] | null, rejectOnConflict: boolean, axs: Axis[] | null = axes) {
    if (busy) return
    const seq = ++reqSeq.current
    setBusy(true)
    setNotice(null)
    setSavedMsg(null)
    try {
      const p = await preview(lineRef, ord, lns, axs)
      if (seq !== reqSeq.current) return
      if (rejectOnConflict && p.conflicts.length > 0) {
        setNotice(`No se puede: ${p.conflicts.join(" y ")} tienen que quedar en el orden de su ramal.`)
        return
      }
      const next = apply(p, ord, lns)
      setAxes(axs)
      // Guardado automático (sin publicar: eso lo hace la nube).
      const res = await fetch("/api/admin/mindmap-order", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ref: lineRef, order: next.order, lanes: next.lanes, axes: axs }),
      })
      if (!res.ok) throw new Error("No se pudo guardar el orden del esquema")
      if (seq === reqSeq.current) setSavedMsg("Guardado. Se publica con la nube.")
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error")
    } finally {
      if (seq === reqSeq.current) setBusy(false)
    }
  }

  // Filas: mueve la fila "from" al lugar "to".
  function moveRow(from: number, to: number) {
    if (from === to || to < 0 || to >= rows.length) return
    const keys = rows.map((r) => r.key)
    const [k] = keys.splice(from, 1)
    keys.splice(to, 0, k)
    void run(keys, laneOrder, true)
  }

  // Columnas: corre la columna i un lugar a la izquierda (-1) o a la derecha (+1).
  function moveLane(i: number, dir: -1 | 1) {
    const j = i + dir
    if (j < 0 || j >= lanes.length) return
    const keys = lanes.map((l) => l.ramalRef)
    ;[keys[i], keys[j]] = [keys[j], keys[i]]
    // El orden de filas a mano (si hay) se conserva y se reacomoda a las
    // columnas nuevas sin romper ningún ramal.
    void run(order, keys, false)
  }

  // "Ramal" corto: sin el número de la línea (8A -> A), salvo que no lo tenga.
  const shortRamal = (r: string) => (r.startsWith(lineRef) && r.length > lineRef.length ? r.slice(lineRef.length) : r)
  const manual = order !== null || laneOrder !== null || axes !== null

  // Rol de cada ramal en el dibujo: "" (automático: va con el principal más
  // cercano, del lado en que esté su columna), "P" (principal) o "G:8A" (del
  // grupo del principal 8A, solo si hay más de un principal).
  const roleOf = (r: string) => {
    for (const a of axes ?? []) {
      if (a.principal === r) return "P"
      if (a.members.includes(r)) return `G:${a.principal}`
    }
    return ""
  }
  function setRole(r: string, value: string) {
    // Se saca de donde estaba (si era principal, su grupo se deshace) y se
    // pone donde se pidió.
    let next: Axis[] = (axes ?? [])
      .filter((a) => a.principal !== r)
      .map((a) => ({ principal: a.principal, members: a.members.filter((x) => x !== r) }))
    if (value === "P") next = [...next, { principal: r, members: [] }]
    else if (value.startsWith("G:")) {
      const p = value.slice(2)
      next = next.map((a) => (a.principal === p ? { ...a, members: [...a.members, r] } : a))
    }
    // Las columnas quedan donde están (si eran automáticas, se fijan así).
    void run(order, laneOrder ?? lanes.map((l) => l.ramalRef), false, next.length > 0 ? next : null)
  }
  const principals = (axes ?? []).map((a) => a.principal)

  // Color de cada ramal: el suyo si todos los ramales tienen colores distintos;
  // si se repiten, uno de la paleta. La paleta se asigna por nombre del ramal
  // (no por columna), así mover columnas no cambia los colores.
  const ownColors = lanes.map((l) => (l.color ?? "").toLowerCase())
  const distinct = ownColors.every((c) => c !== "") && new Set(ownColors).size === lanes.length
  const byName = [...lanes].map((l) => l.ramalRef).sort((a, b) => a.localeCompare(b, "es", { numeric: true }))
  const colorOf = new Map(
    lanes.map((l) => [l.ramalRef, distinct ? l.color! : FALLBACK_COLORS[byName.indexOf(l.ramalRef) % FALLBACK_COLORS.length]])
  )
  const chipStyle = (ramal: string) => {
    const c = colorOf.get(ramal)
    return c ? { background: c, color: readableTextColor(c) } : undefined
  }

  if (!lineRef) return <p className="text-xs text-muted-foreground">Elegí una línea en el filtro de carpetas.</p>

  return (
    <div className="flex min-h-0 flex-col gap-2">
      {error && <p className="text-xs text-destructive">{error}</p>}
      {notice && <p className="text-xs text-amber-600 dark:text-amber-400">{notice}</p>}
      {!loaded && busy && <p className="text-xs text-muted-foreground">Armando el esquema…</p>}
      {loaded && rows.length === 0 && (
        <p className="text-xs text-muted-foreground">Esta línea todavía no tiene paradas publicadas marcadas para el esquema.</p>
      )}

      {lanes.length > 1 && (
        <div>
          <p className="mb-1 text-xs text-muted-foreground">
            Columnas, de izquierda a derecha{laneOrder ? " · a mano" : " · automático"}. Marcá el principal y ubicá los demás a su izquierda o derecha con las flechas.
          </p>
          <div className={`flex flex-col rounded border text-xs ${busy ? "opacity-60" : ""}`}>
            {lanes.map((l, i) => (
              <div
                key={l.ramalRef}
                className="flex items-center gap-1 border-b px-1 py-0.5 last:border-b-0"
                style={{ background: rowBackground(colorOf.has(l.ramalRef) ? [colorOf.get(l.ramalRef)!] : []) }}
              >
                <span className="w-5 shrink-0 text-right text-muted-foreground">{i + 1}</span>
                <span className="shrink-0 rounded bg-muted px-1 text-[10px] font-semibold leading-4" style={chipStyle(l.ramalRef)}>{shortRamal(l.ramalRef)}</span>
                <span className="min-w-0 flex-1 truncate" title={l.name}>{l.name}</span>
                <select
                  className="h-5 shrink-0 rounded border bg-background px-0.5 text-[10px]"
                  value={roleOf(l.ramalRef)}
                  onChange={(e) => setRole(l.ramalRef, e.target.value)}
                  disabled={busy}
                  title="Principal: su línea no se mueve de la columna. Los demás van del lado del principal en que esté su columna."
                >
                  <option value="">{principals.length > 1 ? "Grupo más cercano" : "—"}</option>
                  <option value="P">Principal</option>
                  {principals.length > 1 &&
                    principals.filter((p) => p !== l.ramalRef).map((p) => (
                      <option key={p} value={`G:${p}`}>Grupo de {shortRamal(p)}</option>
                    ))}
                </select>
                <button className="shrink-0 rounded p-0.5 hover:bg-accent disabled:opacity-30" onClick={() => moveLane(i, -1)} disabled={busy || i === 0} aria-label="A la izquierda">
                  <ArrowLeft className="h-3 w-3" />
                </button>
                <button className="shrink-0 rounded p-0.5 hover:bg-accent disabled:opacity-30" onClick={() => moveLane(i, 1)} disabled={busy || i === lanes.length - 1} aria-label="A la derecha">
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <div className="flex min-h-0 flex-1 flex-col">
          <p className="mb-1 text-xs text-muted-foreground">
            Filas{order ? " · a mano" : " · automático"}. Arrastralas o usá las flechas; el orden de cada ramal no se puede cambiar.
          </p>
          <ol className={`min-h-0 flex-1 overflow-y-auto rounded border text-xs ${busy ? "opacity-60" : ""}`}>
            {rows.map((r, i) => {
              const movedByHand = order !== null && autoKeys.indexOf(r.key) !== i
              const rowColors = r.ramales.map((ra) => colorOf.get(ra)).filter((c): c is string => !!c)
              return (
                <li
                  key={r.key}
                  draggable={!busy}
                  onDragStart={() => setDragFrom(i)}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(i) }}
                  onDragLeave={() => setDragOver((d) => (d === i ? null : d))}
                  onDrop={(e) => { e.preventDefault(); if (dragFrom !== null) moveRow(dragFrom, i); setDragFrom(null); setDragOver(null) }}
                  onDragEnd={() => { setDragFrom(null); setDragOver(null) }}
                  className={`flex items-center gap-1 border-b px-1 py-0.5 last:border-b-0 ${dragFrom === i ? "opacity-50" : ""}`}
                  style={{
                    // Al arrastrar encima, el resaltado de destino gana al color del ramal.
                    background: dragOver === i && dragFrom !== null && dragFrom !== i ? "var(--accent)" : rowBackground(rowColors),
                  }}
                >
                  <GripVertical className="h-3 w-3 shrink-0 cursor-grab text-muted-foreground" />
                  <span className="w-5 shrink-0 text-right text-muted-foreground">{i + 1}</span>
                  <span className={`min-w-0 flex-1 truncate ${movedByHand ? "font-medium" : ""}`} title={r.name}>{r.name}</span>
                  <span className="flex shrink-0 gap-0.5">
                    {r.ramales.map((ra) => (
                      <span key={ra} className="rounded bg-muted px-1 text-[10px] font-semibold leading-4" style={chipStyle(ra)}>{shortRamal(ra)}</span>
                    ))}
                  </span>
                  <button className="shrink-0 rounded p-0.5 hover:bg-accent disabled:opacity-30" onClick={() => moveRow(i, i - 1)} disabled={busy || i === 0} aria-label="Subir">
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button className="shrink-0 rounded p-0.5 hover:bg-accent disabled:opacity-30" onClick={() => moveRow(i, i + 1)} disabled={busy || i === rows.length - 1} aria-label="Bajar">
                    <ArrowDown className="h-3 w-3" />
                  </button>
                </li>
              )
            })}
          </ol>
        </div>
      )}

      {savedMsg && <p className="text-xs text-muted-foreground">{savedMsg}</p>}
      {loaded && manual && (
        <Button size="sm" variant="outline" className="self-start" onClick={() => run(null, null, false, null)} disabled={busy}>
          <RotateCcw className="h-3 w-3" /> Volver todo a automático
        </Button>
      )}
    </div>
  )
}
