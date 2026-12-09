"use client"

// ARCHIVO COPIADO DEL SITIO por scripts/sync-site-mindmap.mjs: no editar acá,
// editar el original en Página web 2 (se pisa en cada npm run dev).
import type { ReactNode } from "react"
import { CircleHelp } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

// Piezas compartidas de los cuadros de reporte (parada, recorrido, parada que
// falta) y de los botones que los abren, para que tengan la misma estética que
// el resto del sitio: tarjeta del panel lateral, franja y acentos violeta de la
// marca, esquinas redondeadas y el mismo tamaño de texto.

// Violeta de la marca; en el tema oscuro, la versión clara para que se lea.
const BRAND_TEXT = "text-[#7F00FF] dark:text-[#a855f7]"

// Botón-pastilla que invita a reportar (encabezado del panel y lista de paradas).
export function ReportPill({
  label,
  title,
  onClick,
  className,
  icon,
  disabled,
}: {
  label: string
  title?: string
  onClick: () => void
  className?: string
  icon?: ReactNode
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      aria-label={title ?? label}
      className={cn(
        "flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#7F00FF]/50 bg-[#7F00FF]/15 py-1 pl-2 pr-2.5",
        "text-[11px] font-semibold leading-tight transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60",
        BRAND_TEXT,
        className,
      )}
    >
      {icon ?? <CircleHelp size={13} className="shrink-0" />}
      {label}
    </button>
  )
}

// Ventana del reporte: franja de marca arriba, ícono, título y descripción.
export function ReportDialogShell({
  open,
  onClose,
  icon,
  title,
  description,
  children,
}: {
  open: boolean
  onClose: () => void
  icon: ReactNode
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto rounded-2xl border-border bg-sidebar p-0 sm:max-w-sm">
        <div className="h-[3px] w-full shrink-0 bg-[#7F00FF]" />
        <div className="flex items-start gap-3 px-5 pb-3 pt-4">
          <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#7F00FF]/15", BRAND_TEXT)}>{icon}</span>
          <div className="min-w-0 pr-6">
            <DialogTitle className="text-[15px] font-semibold leading-tight">{title}</DialogTitle>
            <DialogDescription className="mt-1 text-xs leading-snug">{description}</DialogDescription>
          </div>
        </div>
        <div className="px-5 pb-5">{children}</div>
      </DialogContent>
    </Dialog>
  )
}

// Opción de una lista de respuestas: tarjeta con un círculo a la izquierda.
export function OptionCard({ name, checked, onChange, children }: { name: string; checked: boolean; onChange: () => void; children: ReactNode }) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#7F00FF]/40",
        checked ? "border-[#7F00FF] bg-[#7F00FF]/10" : "border-border hover:bg-accent",
      )}
    >
      <input type="radio" name={name} checked={checked} onChange={onChange} className="sr-only" />
      <span
        aria-hidden
        className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2", checked ? "border-[#7F00FF]" : "border-muted-foreground/50")}
      >
        {checked && <span className="h-2 w-2 rounded-full bg-[#7F00FF]" />}
      </span>
      <span className="leading-snug">{children}</span>
    </label>
  )
}

export function ReportTextarea(props: React.ComponentProps<"textarea">) {
  return (
    <textarea
      {...props}
      className={cn(
        "w-full resize-none rounded-xl border border-border bg-transparent px-3 py-2 text-sm outline-none transition",
        "placeholder:text-muted-foreground focus:border-[#7F00FF] focus:ring-2 focus:ring-[#7F00FF]/25",
        props.className,
      )}
    />
  )
}

export function PrimaryButton({ children, ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "w-full rounded-xl bg-[#7F00FF] px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-110",
        "disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:brightness-100",
        props.className,
      )}
    >
      {children}
    </button>
  )
}

export function SecondaryButton({ children, ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "flex w-full items-center justify-center gap-2 rounded-xl border border-[#7F00FF]/50 bg-[#7F00FF]/10 px-4 py-2 text-sm font-semibold transition hover:bg-[#7F00FF]/15",
        BRAND_TEXT,
        props.className,
      )}
    >
      {children}
    </button>
  )
}
