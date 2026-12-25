"use client"

// Ventana "Editar parada". Está separada del editor de líneas a propósito: los
// campos viven acá, así cada letra redibuja solo esta ventana y no el editor
// entero (panel con miles de ramales), que hacía que escribir fuera lento.
import { useMemo, useRef, useState } from "react"

import { MindMapIconPicker } from "@/components/admin/mind-map-icon-picker"
import { StopStreetView } from "@/components/admin/stop-street-view"
import { Button } from "@/components/ui/button"
import { CheckToggle } from "@/components/ui/check-toggle"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { SelectMenu } from "@/components/ui/select-menu"
import {
  STOP_STATUS_COLORS,
  STOP_STATUS_LABELS,
  findStopPassages,
  nearestPoint,
  readableTextColor,
  sidePassage,
  stopIcons,
  type Stop,
  type StopLineRef,
  type StopRamal,
  type StopStatus,
} from "@/lib/admin-stops"
import { compareByRef } from "@/lib/ref-sort"

type AssignDraft = Record<string, { checked: boolean; choice: "first" | "second" | "both" }>

interface Actions {
  lines: StopRamal[]
  onSave: (updated: Stop) => void
  onClose: () => void
  onDelete: (stop: Stop) => void
}

export function StopDialog({ stop, ...actions }: Actions & { stop: Stop | null }) {
  // Última parada abierta: se sigue viendo mientras la ventana se cierra. El
  // número cambia en cada apertura, para arrancar siempre con los datos guardados.
  const shown = useRef<{ stop: Stop | null; open: boolean; n: number }>({ stop: null, open: false, n: 0 })
  if (stop && (!shown.current.open || shown.current.stop !== stop)) shown.current = { stop, open: true, n: shown.current.n + 1 }
  else if (!stop && shown.current.open) shown.current = { ...shown.current, open: false }

  return (
    <Dialog open={stop !== null} onOpenChange={(open) => !open && actions.onClose()}>
      {/* Alto máximo de la pantalla: el cuerpo se desplaza y el pie (Guardar /
          Cancelar / Borrar) queda siempre a la vista. */}
      <DialogContent className="max-h-[92vh] flex flex-col">
        {shown.current.stop && <StopForm key={shown.current.n} stop={shown.current.stop} {...actions} />}
      </DialogContent>
    </Dialog>
  )
}

// Ramales ya asignados a la parada, con la pasada que corresponde a cada uno.
function initialAssign(stop: Stop, lines: StopRamal[]): AssignDraft {
  const draft: AssignDraft = {}
  for (const l of stop.lines) {
    const existing = draft[l.ramalRef]
    if (existing) {
      existing.choice = "both"
      continue
    }
    // El "order" guardado es el índice de punto real de esa pasada — hay
    // que comparar contra findStopPassages para saber si es la primera o
    // la segunda, en vez de asumir "first" siempre (si no, al reabrir el
    // diálogo una parada guardada como 2ª pasada se mostraba como 1ª).
    let choice: "first" | "second" | "both" = "first"
    const ramal = lines.find((r) => (r.ramalRef ?? "") === l.ramalRef)
    if (ramal) {
      const passages = findStopPassages(stop, ramal)
      if (passages.length > 1 && passages[1] === l.order) choice = "second"
    }
    draft[l.ramalRef] = { checked: true, choice }
  }
  return draft
}

function StopForm({ stop, lines, onSave, onClose, onDelete }: Actions & { stop: Stop }) {
  const [stopNameDraft, setStopNameDraft] = useState(stop.name)
  const [stopNoteDraft, setStopNoteDraft] = useState(stop.note ?? "")
  const [stopDescriptionDraft, setStopDescriptionDraft] = useState(stop.description ?? "")
  const [stopMindMapDraft, setStopMindMapDraft] = useState(!!stop.mindMap)
  const [stopMindMapIconsDraft, setStopMindMapIconsDraft] = useState<string[]>(() => stopIcons(stop))
  const [stopMetrobusDraft, setStopMetrobusDraft] = useState(!!stop.metrobus)
  const [stopIsDarsenaDraft, setStopIsDarsenaDraft] = useState(!!stop.darsena)
  const [stopDarsenaDraft, setStopDarsenaDraft] = useState(stop.darsena ?? "")
  const [stopMindMapNameDraft, setStopMindMapNameDraft] = useState(stop.mindMapName ?? "")
  const [stopMindMapLinesDraft, setStopMindMapLinesDraft] = useState<string[]>(stop.mindMapLines ?? [])
  const [stopStatusDraft, setStopStatusDraft] = useState<StopStatus>(stop.status ?? "confirmed")
  // Por ramalRef: si está tildado y, si el ramal pasa más de una vez cerca
  // de la parada, cuál de las pasadas (o ambas) se usa.
  const [stopAssignDraft, setStopAssignDraft] = useState<AssignDraft>(() => initialAssign(stop, lines))

  function toggleStopAssign(ramalRef: string, checked: boolean) {
    // Al tildar un ramal que pasa dos veces, la pasada sale de la vereda de la
    // parada (se puede cambiar a mano en el desplegable).
    let auto: "first" | "second" = "first"
    const ramal = lines.find((l) => (l.ramalRef ?? "").trim() === ramalRef)
    if (checked && ramal) {
      const passages = findStopPassages(stop, ramal)
      if (passages.length > 1 && sidePassage(stop, ramal, passages) === 1) auto = "second"
    }
    setStopAssignDraft((prev) => ({
      ...prev,
      [ramalRef]: { checked, choice: prev[ramalRef]?.choice ?? auto },
    }))
  }

  function setStopAssignChoice(ramalRef: string, choice: "first" | "second" | "both") {
    setStopAssignDraft((prev) => ({ ...prev, [ramalRef]: { checked: true, choice } }))
  }

  function saveStopAssign() {
    const newLines: StopLineRef[] = []
    for (const [ramalRef, sel] of Object.entries(stopAssignDraft)) {
      if (!sel.checked) continue
      const ramal = lines.find((l) => (l.ramalRef ?? "") === ramalRef)
      if (!ramal) continue
      let passages = findStopPassages(stop, ramal)
      if (passages.length === 0) {
        // Asignación a mano: la parada no está cerca del trazado según el
        // cálculo. Si ya estaba asignada se respeta tal cual; si es nueva, va
        // al punto más cercano del recorrido.
        const kept = stop.lines.filter((x) => x.ramalRef === ramalRef)
        if (kept.length > 0) {
          for (const x of kept) newLines.push({ ramalRef, order: x.order })
          continue
        }
        const np = nearestPoint(stop, ramal)
        if (np === null) continue
        passages = [np]
      }
      if (sel.choice === "both" && passages.length > 1) {
        newLines.push({ ramalRef, order: passages[0] }, { ramalRef, order: passages[1] })
      } else if (sel.choice === "second" && passages.length > 1) {
        newLines.push({ ramalRef, order: passages[1] })
      } else {
        newLines.push({ ramalRef, order: passages[0] })
      }
    }

    // Líneas que siguen usando la parada; si la elección cubre a todas (o a
    // ninguna) no hace falta guardarla: vale para todas.
    const refsNow = new Set(
      newLines.map((nl) => lines.find((r) => (r.ramalRef ?? "") === nl.ramalRef)?.ref).filter((r): r is string => !!r),
    )
    let mindMapLines = stopMindMapDraft ? stopMindMapLinesDraft.filter((r) => refsNow.has(r)) : []
    if (mindMapLines.length >= refsNow.size) mindMapLines = []

    const updated: Stop = {
      ...stop,
      name: stopNameDraft.trim(),
      lines: newLines,
      note: stopNoteDraft,
      description: stopDescriptionDraft.trim(),
      mindMap: stopMindMapDraft,
      mindMapIcon: stopMindMapDraft ? stopMindMapIconsDraft[0] ?? "" : "",
      mindMapIcons: stopMindMapDraft ? stopMindMapIconsDraft : [],
      metrobus: stopMetrobusDraft,
      darsena: stopIsDarsenaDraft ? stopDarsenaDraft.trim() : "",
      mindMapName: stopMindMapDraft ? stopMindMapNameDraft.trim() : "",
      mindMapLines,
      status: stopStatusDraft,
    }
    onSave(updated)
  }

  // La cercanía a cada ramal se calcula una vez por parada, no en cada letra.
  // Los ramales que sí pasan cerca van primero: son los candidatos reales.
  const candidates = useMemo(
    () =>
      lines
        .filter((l) => l.visible !== false && (l.ramalRef ?? "").trim() !== "")
        .map((l) => ({ line: l, passages: findStopPassages(stop, l) }))
        .sort((a, b) => (b.passages.length > 0 ? 1 : 0) - (a.passages.length > 0 ? 1 : 0) || compareByRef(a.line, b.line)),
    [lines, stop]
  )
  const rows = useMemo(
    () =>
      candidates.map(({ line: l, passages }) => {
        const ramalRef = (l.ramalRef ?? "").trim()
        const sel = stopAssignDraft[ramalRef]
        return (
          <div
            key={l.id}
            className={`flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-xs transition-colors ${sel?.checked ? "bg-primary/10" : "hover:bg-muted/60"}`}
            onClick={(e) => {
              // Toda la fila tilda/destilda (salvo el selector de pasada).
              // La lista de pasadas se abre fuera de la fila, pero en
              // React el clic igual llega hasta acá: si el clic no fue
              // dentro de la fila, no se toca (antes elegir "Ambas"
              // destildaba el ramal).
              if (!e.currentTarget.contains(e.target as Node)) return
              if ((e.target as HTMLElement).closest('[role="checkbox"],[data-slot="dropdown-menu-trigger"],button')) return
              toggleStopAssign(ramalRef, !(sel?.checked ?? false))
            }}
          >
            <Checkbox
              checked={sel?.checked ?? false}
              onCheckedChange={(v) => toggleStopAssign(ramalRef, v)}
            />
            <span
              className="inline-flex items-center justify-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-sm"
              style={{ backgroundColor: l.color, minWidth: "2.5rem" }}
            >
              {l.ref}
            </span>
            <span className="text-muted-foreground truncate">{l.name}</span>
            {sel?.checked && passages.length > 1 && (
              <div className="ml-auto w-28 shrink-0">
                <SelectMenu
                  size="sm"
                  value={sel.choice}
                  onChange={(v) => setStopAssignChoice(ramalRef, v as "first" | "second" | "both")}
                  options={[
                    { value: "first", label: "1ª pasada" },
                    { value: "second", label: "2ª pasada" },
                    { value: "both", label: "Ambas" },
                  ]}
                />
              </div>
            )}
            {passages.length === 0 && (
              <span
                className={"ml-auto shrink-0 text-[10px] " + (sel?.checked ? "text-muted-foreground" : "text-destructive")}
                title="El cálculo no la ve cerca del trazado, pero podés asignarla igual: queda en el punto más cercano del recorrido."
              >
                {sel?.checked ? "asignada a mano" : "no pasa cerca"}
              </span>
            )}
          </div>
        )
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [candidates, stopAssignDraft]
  )

  return (
    <>
      <DialogHeader>
        <DialogTitle>Editar parada</DialogTitle>
        <DialogDescription>Cambiá el nombre, el estado o los ramales asignados a esta parada.</DialogDescription>
      </DialogHeader>
      <div className="sidebar-scroll min-h-0 flex-1 overflow-y-auto pr-1">
      <Input
        placeholder="Nombre de la parada (ej. Estación Temperley)"
        value={stopNameDraft}
        onChange={(e) => setStopNameDraft(e.target.value)}
        autoFocus
      />
      <div className="flex items-center gap-2 mt-2">
        {(Object.keys(STOP_STATUS_COLORS) as StopStatus[]).map((status) => (
          <button
            key={status}
            type="button"
            title={STOP_STATUS_LABELS[status]}
            onClick={() => setStopStatusDraft(status)}
            className="flex items-center justify-center rounded-full transition-transform"
            style={{
              width: 22,
              height: 22,
              backgroundColor: STOP_STATUS_COLORS[status],
              border: stopStatusDraft === status ? "2px solid var(--foreground)" : "2px solid transparent",
              transform: stopStatusDraft === status ? "scale(1.1)" : undefined,
            }}
          />
        ))}
        <span className="text-xs text-muted-foreground">{STOP_STATUS_LABELS[stopStatusDraft]}</span>
      </div>
      <textarea
        placeholder="Descripción pública (aclaraciones que se ven en la página; ej: solo de lunes a viernes, parada sobre la colectora)"
        className="w-full text-xs border rounded px-2 py-1.5 mt-2 bg-background resize-none"
        rows={2}
        maxLength={300}
        value={stopDescriptionDraft}
        onChange={(e) => setStopDescriptionDraft(e.target.value)}
      />
      <textarea
        placeholder="Nota temporal (ej: acá para la 218, todavía no la mapeé) — solo para vos, no sale en la app pública"
        className="w-full text-xs border rounded px-2 py-1.5 mt-2 bg-background resize-none"
        rows={2}
        value={stopNoteDraft}
        onChange={(e) => setStopNoteDraft(e.target.value)}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <CheckToggle checked={stopMetrobusDraft} onChange={setStopMetrobusDraft}>Metrobús</CheckToggle>
        <CheckToggle checked={stopMindMapDraft} onChange={setStopMindMapDraft}>Mapa mental</CheckToggle>
        <CheckToggle checked={stopIsDarsenaDraft} onChange={setStopIsDarsenaDraft}>Dársena</CheckToggle>
      </div>
      {stopIsDarsenaDraft && (
        <Input
          className="mt-2 h-8 text-xs"
          placeholder="Número o letra de dársena (ej: 12, A, 3 a 5)"
          aria-label="Número o letra de dársena"
          maxLength={60}
          value={stopDarsenaDraft}
          onChange={(e) => setStopDarsenaDraft(e.target.value)}
        />
      )}
      {stopMindMapDraft && (
        <Input
          className="mt-2 h-8 text-xs"
          placeholder={`Nombre en el mapa mental (opcional; vacío = "${stopNameDraft.trim() || "el mismo"}")`}
          value={stopMindMapNameDraft}
          onChange={(e) => setStopMindMapNameDraft(e.target.value)}
        />
      )}
      {stopMindMapDraft && (
        <MindMapIconPicker
          stopName={stopNameDraft}
          value={stopMindMapIconsDraft}
          onChange={setStopMindMapIconsDraft}
        />
      )}
      {stopMindMapDraft && (() => {
        // Líneas (no ramales) que usan la parada, según los ramales tildados abajo.
        const used = new Map<string, string>()
        for (const [ramalRef, sel] of Object.entries(stopAssignDraft)) {
          if (!sel.checked) continue
          const l = lines.find((x) => (x.ramalRef ?? "") === ramalRef)
          if (l && !used.has(l.ref)) used.set(l.ref, l.color)
        }
        if (used.size < 2) return null
        const picked = stopMindMapLinesDraft.filter((r) => used.has(r))
        const all = picked.length === 0 || picked.length >= used.size
        const toggle = (ref: string) => {
          const next = picked.includes(ref) ? picked.filter((r) => r !== ref) : [...picked, ref]
          setStopMindMapLinesDraft(next.length >= used.size ? [] : next)
        }
        return (
          <div className="mt-2 rounded border p-2">
            <p className="text-xs text-muted-foreground">
              Esta parada la comparten varias líneas. Elegí en el mapa mental de cuáles aparece:
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setStopMindMapLinesDraft([])}
                className={"rounded-full border px-2.5 py-0.5 text-xs font-semibold " + (all ? "bg-primary text-primary-foreground" : "hover:bg-muted")}
              >
                Todas
              </button>
              {[...used.entries()]
                .sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true }))
                .map(([ref, color]) => {
                  const on = !all && picked.includes(ref)
                  return (
                    <button
                      key={ref}
                      type="button"
                      onClick={() => toggle(ref)}
                      className={"rounded-full border px-2.5 py-0.5 text-xs font-semibold " + (on ? "" : "hover:bg-muted")}
                      style={on ? { backgroundColor: color, color: readableTextColor(color), borderColor: color } : undefined}
                    >
                      {ref}
                    </button>
                  )
                })}
            </div>
          </div>
        )
      })()}
      <StopStreetView lat={stop.lat} lng={stop.lng} />
      <p className="text-xs text-muted-foreground mt-2">
        Ramales visibles (apagá con el ojo los que no quieras ver acá):
      </p>
      <div className="sidebar-scroll max-h-[40vh] overflow-y-auto flex flex-col gap-1">
        {rows}
      </div>
      </div>
      <DialogFooter className="mt-2">
        <Button
          variant="outline"
          className="mr-auto text-destructive"
          onClick={() => onDelete(stop)}
        >
          Borrar parada
        </Button>
        <Button variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button onClick={saveStopAssign}>
          Guardar
        </Button>
      </DialogFooter>
    </>
  )
}
