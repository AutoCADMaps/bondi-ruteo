"use client"

// Buscador de paradas: panel flotante a la derecha del mapa (no es una ventana
// modal, para poder ir tocando resultados y verlos en el mapa). Busca por
// nombre, filtra por Metrobús y por mapa mental, y muestra las líneas de cada
// parada; la flecha despliega los ramales por su nombre (no por su ref).
import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronDown, ChevronRight, Pencil, Search, X } from "lucide-react"

import { CheckToggle } from "@/components/ui/check-toggle"
import { Input } from "@/components/ui/input"

interface SearchStop {
  id: string
  name: string
  lines: { ramalRef: string }[]
  metrobus?: boolean
  mindMap?: boolean
  mindMapName?: string
}
interface SearchLine {
  ref: string
  ramalRef?: string
  name: string
  color: string
  discontinued?: boolean
}
interface Ramal { ramalRef: string; label: string; times: number; discontinued: boolean }
interface LineGroup { ref: string; color: string; ramales: Ramal[] }

// Cuántos resultados se dibujan de entrada (y se suman con "Mostrar más"): con
// las miles de paradas juntas el panel se trababa al escribir.
const PAGE = 60

// Sin tildes ni mayúsculas, para que "estacion" encuentre "Estación".
const normalize = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim()

// Un solo comparador para todo: localeCompare en cada comparación tardaba casi
// un segundo en ordenar todas las paradas.
const byRef = new Intl.Collator("es", { numeric: true }).compare

// Texto negro o blanco según el fondo (el amarillo con blanco no se lee).
function readableTextColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim())
  if (!m) return "#fff"
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? "#111" : "#fff"
}

// Ramales de una parada agrupados por línea.
function groupLines(stop: SearchStop, ramalByRef: Map<string, SearchLine>): LineGroup[] {
  const groups = new Map<string, LineGroup>()
  for (const l of stop.lines) {
    const ramalRef = l.ramalRef.trim()
    const line = ramalByRef.get(ramalRef)
    // Asignada a un ramal que ya no existe: se muestra igual, para detectarla.
    const ref = line?.ref ?? "?"
    if (!groups.has(ref)) groups.set(ref, { ref, color: line?.color ?? "#71717a", ramales: [] })
    const group = groups.get(ref)!
    const existing = group.ramales.find((r) => r.ramalRef === ramalRef)
    // La misma parada dos veces en un ramal = el ramal pasa dos veces por ahí.
    if (existing) { existing.times++; continue }
    group.ramales.push({
      ramalRef,
      label: line ? line.name.trim() || `${ramalRef} (sin nombre)` : `${ramalRef} (el ramal ya no existe)`,
      times: 1,
      discontinued: line?.discontinued === true,
    })
  }
  for (const g of groups.values()) g.ramales.sort((a, b) => byRef(a.ramalRef, b.ramalRef))
  return [...groups.values()].sort((a, b) => byRef(a.ref, b.ref))
}

export function StopSearchPanel({
  open,
  onClose,
  stops,
  lines,
  onFocusStop,
  onEditStop,
}: {
  open: boolean
  onClose: () => void
  stops: SearchStop[]
  lines: SearchLine[]
  // Centra el mapa en la parada.
  onFocusStop: (id: string) => void
  // Abre la ventana "Editar parada".
  onEditStop: (id: string) => void
}) {
  // La búsqueda y los filtros se conservan al cerrar y volver a abrir.
  const [query, setQuery] = useState("")
  const [onlyMetrobus, setOnlyMetrobus] = useState(false)
  const [onlyMindMap, setOnlyMindMap] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [focusedId, setFocusedId] = useState<string | null>(null)

  // Al cambiar la búsqueda se vuelve arriba y a la primera tanda.
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setLimit(PAGE)
    listRef.current?.scrollTo({ top: 0 })
  }, [query, onlyMetrobus, onlyMindMap])

  // Las funciones del editor cambian en cada render: por ref, para no rehacer
  // la lista cada vez que se mueve algo en el mapa.
  const actionsRef = useRef({ onFocusStop, onEditStop })
  actionsRef.current = { onFocusStop, onEditStop }

  const ramalByRef = useMemo(() => {
    const map = new Map<string, SearchLine>()
    for (const l of lines) {
      const key = (l.ramalRef ?? "").trim()
      if (key) map.set(key, l)
    }
    return map
  }, [lines])

  const results = useMemo(() => {
    if (!open) return []
    const words = normalize(query).split(" ").filter(Boolean)
    const found: { stop: SearchStop; starts: boolean }[] = []
    for (const stop of stops) {
      if (onlyMetrobus && !stop.metrobus) continue
      if (onlyMindMap && !stop.mindMap) continue
      const name = normalize(stop.name)
      const text = stop.mindMapName ? `${name} ${normalize(stop.mindMapName)}` : name
      if (!words.every((w) => text.includes(w))) continue
      found.push({ stop, starts: words.length > 0 && name.startsWith(words[0]) })
    }
    // Primero las que empiezan con lo buscado; después, alfabético.
    found.sort((a, b) => Number(b.starts) - Number(a.starts) || byRef(a.stop.name, b.stop.name))
    return found.map((f) => f.stop)
  }, [open, stops, query, onlyMetrobus, onlyMindMap])

  const list = useMemo(
    () =>
      results.slice(0, limit).map((stop) => {
        const groups = groupLines(stop, ramalByRef)
        const isOpen = expanded.has(stop.id)
        const toggle = () =>
          setExpanded((prev) => {
            const next = new Set(prev)
            if (next.has(stop.id)) next.delete(stop.id)
            else next.add(stop.id)
            return next
          })
        const altName = stop.mindMapName?.trim()
        return (
          <li key={stop.id} className={`rounded-lg border p-2 ${focusedId === stop.id ? "border-primary/60 bg-primary/10" : "bg-card/60"}`}>
            <div className="flex items-start gap-1">
              <button
                type="button"
                className="min-w-0 flex-1 text-left text-sm font-medium leading-snug hover:underline"
                title="Ver en el mapa"
                onClick={() => { setFocusedId(stop.id); actionsRef.current.onFocusStop(stop.id) }}
              >
                {stop.name.trim() || <span className="italic text-muted-foreground">(sin nombre)</span>}
              </button>
              <button
                type="button"
                className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                title="Editar parada"
                aria-label="Editar parada"
                onClick={() => { setFocusedId(stop.id); actionsRef.current.onEditStop(stop.id) }}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </div>

            {(stop.metrobus || stop.mindMap) && (
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {[
                  stop.metrobus ? "Metrobús" : "",
                  stop.mindMap ? `Mapa mental${altName && altName !== stop.name.trim() ? ` (${altName})` : ""}` : "",
                ].filter(Boolean).join(" · ")}
              </p>
            )}

            {groups.length === 0 ? (
              <p className="mt-1 text-[11px] text-muted-foreground">Sin líneas asignadas</p>
            ) : (
              <button
                type="button"
                className="mt-1.5 flex w-full items-start gap-1 rounded text-left hover:bg-muted/60"
                aria-expanded={isOpen}
                title={isOpen ? "Ocultar ramales" : "Ver ramales"}
                onClick={toggle}
              >
                {isOpen
                  ? <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  : <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                <span className="flex min-w-0 flex-1 flex-wrap gap-1">
                  {groups.map((g) => (
                    <span
                      key={g.ref}
                      className="rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none"
                      style={{ backgroundColor: g.color, color: readableTextColor(g.color) }}
                    >
                      {g.ref}
                    </span>
                  ))}
                </span>
              </button>
            )}

            {isOpen && groups.length > 0 && (
              <div className="mt-2 flex flex-col gap-2 border-t pt-2">
                {groups.map((g) => (
                  <div key={g.ref} className="flex items-start gap-2">
                    <span
                      className="mt-0.5 min-w-[2.25rem] shrink-0 rounded px-1 py-0.5 text-center text-[10px] font-semibold leading-none"
                      style={{ backgroundColor: g.color, color: readableTextColor(g.color) }}
                    >
                      {g.ref}
                    </span>
                    <ul className="min-w-0 flex-1 text-xs leading-snug">
                      {g.ramales.map((r) => (
                        <li key={r.ramalRef} className="py-0.5">
                          {r.label}
                          {(r.times > 1 || r.discontinued) && (
                            <span className="text-muted-foreground">
                              {r.times > 1 ? " · pasa 2 veces" : ""}
                              {r.discontinued ? " · descontinuado" : ""}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </li>
        )
      }),
    [results, limit, ramalByRef, expanded, focusedId]
  )

  if (!open) return null

  return (
    <div
      role="search"
      aria-label="Buscador de paradas"
      className="fixed right-4 top-4 z-[1200] flex max-h-[calc(100vh-2rem)] w-[24rem] max-w-[calc(100vw-2rem)] flex-col rounded-2xl border bg-sidebar shadow-lg"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="flex flex-col gap-2 border-b p-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Buscar paradas</h2>
          <button type="button" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" title="Cerrar" aria-label="Cerrar buscador" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="Nombre de la parada…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CheckToggle checked={onlyMetrobus} onChange={setOnlyMetrobus}>Metrobús</CheckToggle>
          <CheckToggle checked={onlyMindMap} onChange={setOnlyMindMap}>Mapa mental</CheckToggle>
          <span className="ml-auto text-xs text-muted-foreground">
            {results.length} parada{results.length === 1 ? "" : "s"}
          </span>
        </div>
      </div>

      <div ref={listRef} className="sidebar-scroll min-h-0 flex-1 overflow-y-auto p-3">
        {results.length === 0 ? (
          <p className="p-4 text-center text-sm text-muted-foreground">No hay paradas que coincidan.</p>
        ) : (
          <>
            <ul className="flex flex-col gap-2">{list}</ul>
            {results.length > limit && (
              <button
                type="button"
                className="mt-2 w-full rounded-lg border py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => setLimit((n) => n + PAGE)}
              >
                Mostrar más (quedan {results.length - limit})
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
