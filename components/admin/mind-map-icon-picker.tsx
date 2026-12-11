"use client"

// Selector de los símbolos de una parada para el mapa mental. Por defecto es
// "Automático": el sitio público elige el símbolo según cómo empieza el
// nombre de la parada (Estación, Hospital, Plaza...). A mano se pueden elegir
// uno o varios (se dibujan uno al lado del otro, en el orden en que se
// tildaron).
//
// Viene plegado (una sola línea con los símbolos actuales) para no alargar el
// diálogo de la parada; la grilla completa se abre con "Cambiar".
import { useState } from "react"
import { detectMindMapIcon, MIND_MAP_ICONS } from "@/lib/mind-map-icons"
import { MindMapIcon } from "@/components/admin/mind-map-icon"

const AUTO_KEYS = MIND_MAP_ICONS.filter((i) => i.auto)
const MANUAL_KEYS = MIND_MAP_ICONS.filter((i) => !i.auto)
const labelOf = (key: string) => MIND_MAP_ICONS.find((i) => i.key === key)?.label ?? key

export function MindMapIconPicker({
  stopName, value, onChange,
}: {
  stopName: string
  // Claves elegidas a mano (en orden), o [] para automático.
  value: string[]
  onChange: (keys: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const detected = detectMindMapIcon(stopName)
  const effective = value.length > 0 ? value : detected ? [detected] : []

  const btn = (key: string, label: string) => {
    const pos = value.indexOf(key)
    const selected = pos >= 0
    return (
      <button
        key={key}
        type="button"
        title={label}
        // Tilda o destilda; la grilla queda abierta para elegir varios.
        onClick={() => onChange(selected ? value.filter((k) => k !== key) : [...value, key])}
        className={`relative flex items-center justify-center rounded border ${selected ? "border-primary bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-muted"}`}
        style={{ width: 30, height: 30 }}
      >
        <MindMapIcon iconKey={key} size={18} />
        {selected && value.length > 1 && (
          // Orden en que se dibuja (con más de uno elegido).
          <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-primary text-[9px] font-semibold leading-none text-primary-foreground">
            {pos + 1}
          </span>
        )}
      </button>
    )
  }

  return (
    <div className="mt-2 rounded border p-2">
      <div className="flex items-center gap-2 text-xs">
        <span className="flex h-7 min-w-7 flex-none items-center justify-center gap-0.5 rounded border px-0.5 text-primary">
          {effective.length > 0
            ? effective.map((k) => <MindMapIcon key={k} iconKey={k} size={18} />)
            : <span className="text-muted-foreground">–</span>}
        </span>
        <span className="min-w-0 flex-1 truncate" title={effective.map(labelOf).join(", ")}>
          {value.length > 1
            ? `Símbolos: ${value.map(labelOf).join(", ")} (a mano)`
            : value.length === 1
              ? `Símbolo: ${labelOf(value[0])} (a mano)`
              : detected
                ? `Símbolo: ${labelOf(detected)} (automático)`
                : "Sin símbolo (el nombre no coincide con ninguno)"}
        </span>
        {value.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="flex-none rounded border px-2 py-0.5 text-muted-foreground hover:bg-muted">
            Automático
          </button>
        )}
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex-none rounded border px-2 py-0.5 text-muted-foreground hover:bg-muted">
          {open ? "Listo" : "Cambiar"}
        </button>
      </div>
      {open && (
        <div className="mt-2 max-h-48 overflow-y-auto">
          <p className="text-[11px] text-muted-foreground">Podés tildar varios; se dibujan en el orden en que los elegiste.</p>
          <p className="mt-1 text-[11px] font-medium text-muted-foreground">Se reconocen por el nombre</p>
          <div className="mt-1 flex flex-wrap gap-1">{AUTO_KEYS.map((i) => btn(i.key, i.label))}</div>
          <p className="mt-2 text-[11px] font-medium text-muted-foreground">Solo para elegir a mano</p>
          <div className="mt-1 flex flex-wrap gap-1">{MANUAL_KEYS.map((i) => btn(i.key, i.label))}</div>
        </div>
      )}
    </div>
  )
}
