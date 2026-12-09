import { NextResponse } from "next/server"
import { axisList, buildLineMindMap } from "@/lib/site/mind-map-source"

// Vista previa del mapa esquemático con un orden de filas y de columnas todavía
// sin publicar. Lo arma Ruteo solo, con el código del sitio copiado en lib/site
// (scripts/sync-site-mindmap.mjs) y los recorridos y paradas ya publicados en
// public/ del sitio. No hace falta tener el sitio prendido.
//
// POST { ref, order: string[] | null, lanes: string[] | null, axes: MindMapAxis[] | null }
//   -> { found, view, rows, autoKeys, conflicts, lanes, autoLanes }
//   view: los datos que dibuja el esquema (los mismos que /api/mindmap del sitio)
//   rows: filas en el orden final (con los dos órdenes a mano aplicados)
//   autoKeys: filas con el orden de columnas pedido pero sin orden de filas a
//     mano (para saber qué se movió a mano)
//   lanes: columnas finales, de izquierda a derecha; autoLanes: las automáticas
const stringList = (v: unknown): string[] | null =>
  Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : null

export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  const ref = typeof body?.ref === "string" ? body.ref.trim() : ""
  if (!ref) return NextResponse.json({ error: "Falta ref" }, { status: 400 })
  const order = stringList(body.order)
  const lanes = stringList(body.lanes)
  const axes = axisList(body.axes)

  const fullAuto = buildLineMindMap(ref, null)
  if (!fullAuto) {
    return NextResponse.json({ found: false, view: null, rows: [], autoKeys: [], conflicts: [], lanes: [], autoLanes: [] })
  }
  const lanesOnly = (lanes && lanes.length > 0) || axes ? buildLineMindMap(ref, { order: null, lanes, axes }) ?? fullAuto : fullAuto
  const result = order && order.length > 0 ? buildLineMindMap(ref, { order, lanes, axes }) ?? lanesOnly : lanesOnly
  const laneRef = new Map(result.lanes.map((l) => [l.lane, l.ramalRef]))
  // Columnas en el orden en que se dibujan (con principales, agrupadas).
  const byLane = <T extends { lane: number; col?: number }>(ls: T[]) => [...ls].sort((a, b) => (a.col ?? a.lane) - (b.col ?? b.lane))
  return NextResponse.json({
    found: true,
    view: { found: true, nodes: result.nodes, edges: result.edges, lanes: result.lanes },
    rows: [...result.nodes]
      .sort((a, b) => a.layer - b.layer)
      .map((n) => ({ key: n.key, name: n.name, ramales: n.lanes.map((l) => laneRef.get(l) ?? "") })),
    autoKeys: [...lanesOnly.nodes].sort((a, b) => a.layer - b.layer).map((n) => n.key),
    conflicts: result.manualConflicts ?? [],
    lanes: byLane(result.lanes).map((l) => ({ ramalRef: l.ramalRef, name: l.name, color: l.color, side: l.side, axis: l.axis })),
    autoLanes: byLane(fullAuto.lanes).map((l) => l.ramalRef),
  })
}
