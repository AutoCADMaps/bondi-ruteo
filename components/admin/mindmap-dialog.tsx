"use client"

// Ventana del mapa esquemático de una línea: a la izquierda el esquema tal
// como lo dibuja la página (componente copiado del sitio), a la derecha el
// orden de columnas y filas. Cada cambio se ve al instante y se guarda solo;
// se publica con la nube.
import { useState } from "react"

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { MindMapOrderEditor } from "@/components/admin/mindmap-order-editor"
import { MindMapView, type MindMapData } from "@/components/site/mind-map-view"

export function MindMapDialog({
  open,
  onOpenChange,
  lineRef,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  lineRef: string
}) {
  const [view, setView] = useState<MindMapData | null>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[90vh] w-[96vw] max-w-5xl flex-col sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Mapa esquemático{lineRef ? ` · Línea ${lineRef}` : ""}</DialogTitle>
          <DialogDescription>
            Así se va a ver en la página. Se arma con los recorridos y paradas ya publicados; el orden se guarda solo y se
            publica con la nube.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 md:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
            <div className="min-h-0 overflow-auto rounded-xl border bg-sidebar p-2">
              {view && view.nodes.length > 0 ? (
                <MindMapView lineRef={lineRef} preloaded={view} />
              ) : (
                <p className="p-4 text-xs text-muted-foreground">{lineRef ? "Sin esquema para mostrar." : "Elegí una línea en el filtro de carpetas."}</p>
              )}
            </div>
            <div className="flex min-h-0 flex-col">
              <MindMapOrderEditor lineRef={lineRef} onView={setView} />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
