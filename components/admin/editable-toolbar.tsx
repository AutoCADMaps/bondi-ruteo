"use client"

// Barra de herramientas en una grilla de 8 x 2 que se acomoda a gusto. El
// último cuadrado es siempre el botón de acomodar: ahí se ven los cuadrados, los
// botones no hacen nada y se arrastran a cualquier lugar, dejando huecos si se
// quiere (o se mueven con las flechas del teclado). Si el lugar está ocupado,
// se intercambian.
//
// Los lugares se guardan en local-data/ui-settings.json, por el id de cada
// botón y no por su lugar en el código: aunque el código se reordene, la barra
// queda como se dejó. Un botón nuevo ocupa un hueco, sin mover a los demás.
// Por eso, NO cambiar los ids de botones que ya existen.
import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react"
import { Check, Move } from "lucide-react"

import { cellOfSlot, moveTool, placeTools, TOOLBAR_COLS, TOOLBAR_FREE } from "@/lib/toolbar-slots"

export interface ToolbarItem { id: string; label: string; node: ReactNode }

const at = (cell: number): CSSProperties => ({
  gridColumn: (cell % TOOLBAR_COLS) + 1,
  gridRow: Math.floor(cell / TOOLBAR_COLS) + 1,
})

export function EditableToolbar({ items }: { items: ToolbarItem[] }) {
  const [saved, setSaved] = useState<{ slots: string[] | null; oldOrder: string[] }>({ slots: null, oldOrder: [] })
  const [editing, setEditing] = useState(false)
  // Lugar que se está arrastrando y lugar sobre el que está.
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Si ya se movió algo, la respuesta de la carga inicial no lo pisa.
  const touchedRef = useRef(false)

  useEffect(() => {
    fetch("/api/admin/ui-settings")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (touchedRef.current) return
        setSaved({ slots: Array.isArray(d.toolbarSlots) ? d.toolbarSlots : null, oldOrder: Array.isArray(d.toolbar) ? d.toolbar : [] })
      })
      .catch((err) => {
        console.error("No se pudo leer el orden de la barra:", err)
        setError("No se pudo leer el orden guardado de la barra.")
      })
  }, [])

  const byId = new Map(items.map((i) => [i.id, i]))
  const slots = placeTools(items.map((i) => i.id), saved.slots, saved.oldOrder)

  async function move(from: number, to: number) {
    if (from === to || to < 0 || to >= slots.length) return
    const next = moveTool(slots, from, to)
    touchedRef.current = true
    setSaved((prev) => ({ ...prev, slots: next }))
    setError(null)
    try {
      const res = await fetch("/api/admin/ui-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolbarSlots: next }),
      })
      if (!res.ok) throw new Error(String(res.status))
    } catch (err) {
      console.error("No se pudo guardar el orden de la barra:", err)
      setError("No se pudo guardar el orden de la barra.")
    }
  }

  // Soltar sobre un cuadrado (esté vacío u ocupado).
  const dropProps = (slot: number) =>
    editing
      ? {
          onDragOver: (e: DragEvent) => {
            if (dragFrom === null) return
            e.preventDefault()
            if (dragOver !== slot) setDragOver(slot)
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault()
            if (dragFrom !== null) void move(dragFrom, slot)
            setDragFrom(null)
            setDragOver(null)
          },
        }
      : {}

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <div className="grid auto-rows-[1.75rem] gap-0.5" style={{ gridTemplateColumns: `repeat(${TOOLBAR_COLS}, 1.75rem)` }}>
        {/* Los cuadrados, solo mientras se acomoda. */}
        {editing && slots.map((_, slot) => (
          <div
            key={`lugar-${slot}`}
            style={at(cellOfSlot(slot))}
            className={`rounded border ${dragOver === slot ? "border-primary bg-primary/25" : "border-dashed border-muted-foreground/50"}`}
            {...dropProps(slot)}
          />
        ))}

        {slots.map((id, slot) => {
          const item = id ? byId.get(id) : undefined
          if (!item) return null
          return (
            <div
              key={id}
              style={at(cellOfSlot(slot))}
              draggable={editing}
              tabIndex={editing ? 0 : undefined}
              title={editing ? `${item.label}: arrastralo a otro cuadrado, o usá las flechas del teclado` : undefined}
              className={`flex items-center justify-center rounded ${editing ? "cursor-grab outline-none focus-visible:ring-2 focus-visible:ring-ring" : ""} ${dragFrom === slot ? "opacity-40" : ""}`}
              onDragStart={editing ? (e) => {
                e.dataTransfer.effectAllowed = "move"
                // Firefox no arranca el arrastre sin datos.
                e.dataTransfer.setData("text/plain", id)
                setDragFrom(slot)
              } : undefined}
              onDragEnd={editing ? () => { setDragFrom(null); setDragOver(null) } : undefined}
              onKeyDown={editing ? (e) => {
                const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -TOOLBAR_COLS, ArrowDown: TOOLBAR_COLS }[e.key]
                if (step === undefined) return
                e.preventDefault()
                void move(slot, slot + step)
              } : undefined}
              {...dropProps(slot)}
            >
              {/* Acomodando, los botones no responden: solo se mueven. */}
              <div className="flex items-center" inert={editing}>{item.node}</div>
            </div>
          )
        })}

        <button
          type="button"
          style={at(TOOLBAR_FREE)}
          title={editing ? "Terminar de acomodar" : "Acomodar los botones de esta barra"}
          aria-label={editing ? "Terminar de acomodar" : "Acomodar los botones de esta barra"}
          aria-pressed={editing}
          className={`flex items-center justify-center rounded ${editing ? "bg-primary text-primary-foreground" : "text-muted-foreground/60 hover:text-foreground"}`}
          onClick={() => setEditing((v) => !v)}
        >
          {editing ? <Check className="h-4 w-4" /> : <Move className="h-4 w-4" />}
        </button>
      </div>
      {error && <p className="max-w-60 text-right text-xs text-destructive">{error}</p>}
    </div>
  )
}
