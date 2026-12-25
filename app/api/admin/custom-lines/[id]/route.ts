import { NextResponse } from "next/server"
import { deleteLine, getAllLines, getLine, renameStopRamalRef, updateLine } from "@/lib/local-data"
import { linkPatches, ramalBase } from "@/lib/ramal-unify"
import type { LatLon } from "../route"

function isValidPoints(points: unknown): points is LatLon[] {
  return (
    Array.isArray(points) &&
    points.every((p) => p && typeof p.lat === "number" && typeof p.lon === "number")
  )
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 })

  const update: Record<string, unknown> = { updatedAt: Date.now() }
  if (typeof body.ref === "string") update.ref = body.ref
  if (typeof body.ramalRef === "string") update.ramalRef = body.ramalRef
  if (typeof body.name === "string") update.name = body.name
  if (typeof body.color === "string") update.color = body.color
  if (isValidPoints(body.points)) update.points = body.points
  if (typeof body.visible === "boolean") update.visible = body.visible
  if (typeof body.discontinued === "boolean") update.discontinued = body.discontinued
  if (typeof body.folderId === "string" || body.folderId === null) update.folderId = body.folderId
  if (typeof body.order === "number") update.order = body.order
  const fractionOf =
    Array.isArray(body.fractionOf) && body.fractionOf.length <= 60 && body.fractionOf.every((x: unknown) => typeof x === "string" && x !== "")
      ? (body.fractionOf as string[])
      : null
  if (fractionOf) update.fractionOf = fractionOf

  const before = getLine(id)
  const updated = updateLine(id, update)
  if (!updated) return NextResponse.json({ error: "Línea no encontrada" }, { status: 404 })
  // Si cambió el código del ramal, sus paradas pasan al código nuevo acá mismo
  // (ver renameStopRamalRef), en vez de depender del guardado de paradas de la
  // pantalla.
  const oldRamal = (before?.ramalRef ?? "").trim()
  const newRamal = typeof body.ramalRef === "string" ? body.ramalRef.trim() : oldRamal
  const movedStops = oldRamal && newRamal && oldRamal !== newRamal ? renameStopRamalRef(oldRamal, newRamal) : 0
  // "Fraccionado de" se marca una vez y vale para la ida y la vuelta (mismo
  // código, la vuelta con un punto al final).
  if (fractionOf && newRamal) {
    const base = newRamal.replace(/\.$/, "")
    for (const l of getAllLines()) {
      if (l.id === id || l.ref !== updated.ref || (l.ramalRef ?? "").trim().replace(/\.$/, "") !== base) continue
      if (JSON.stringify(l.fractionOf ?? []) !== JSON.stringify(fractionOf)) updateLine(l.id, { fractionOf })
    }
  }
  // "Unificar" y "Unir" valen para los dos lados: también se corrigen los
  // ramales que dejan de estar relacionados con este.
  for (const field of ["unifiedWith", "joinedWith"] as const) {
    const ids = body[field]
    if (!Array.isArray(ids) || ids.length > 60 || !ids.every((x: unknown) => typeof x === "string" && x !== "")) continue
    for (const p of linkPatches(field, getAllLines(), updated.ref, ramalBase(updated.ramalRef), ids)) updateLine(p.id, { [field]: p.ids })
  }
  return NextResponse.json({ ok: true, movedStops })
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  deleteLine(id)
  return NextResponse.json({ ok: true })
}
