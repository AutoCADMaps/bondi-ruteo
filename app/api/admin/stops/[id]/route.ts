import { NextResponse } from "next/server"
import { deleteStop, updateStop } from "@/lib/local-data"
import type { StopLineRef, StopStatus } from "../route"
import { isMindMapIconKey } from "@/lib/mind-map-icons"

const VALID_STATUSES: StopStatus[] = ["confirmed", "userConfirmed", "unsure", "invented", "unused"]

function isValidLines(lines: unknown): lines is StopLineRef[] {
  return (
    Array.isArray(lines) &&
    lines.every((l) => l && typeof l.ramalRef === "string" && typeof l.order === "number")
  )
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 })

  const update: Record<string, unknown> = { updatedAt: Date.now() }
  if (typeof body.lat === "number") update.lat = body.lat
  if (typeof body.lng === "number") update.lng = body.lng
  if (typeof body.name === "string") update.name = body.name
  if (isValidLines(body.lines)) update.lines = body.lines
  if (typeof body.note === "string") update.note = body.note
  if (typeof body.description === "string") update.description = body.description.trim().slice(0, 300)
  if (typeof body.mindMap === "boolean") update.mindMap = body.mindMap
  if (typeof body.metrobus === "boolean") update.metrobus = body.metrobus
  if (typeof body.darsena === "string") update.darsena = body.darsena.trim().slice(0, 60)
  if (typeof body.mindMapName === "string") update.mindMapName = body.mindMapName.trim().slice(0, 80)
  if (Array.isArray(body.mindMapLines)) update.mindMapLines = body.mindMapLines.filter((r: unknown) => typeof r === "string" && r.trim() !== "").slice(0, 60)
  if (typeof body.mindMapIcon === "string") update.mindMapIcon = isMindMapIconKey(body.mindMapIcon) ? body.mindMapIcon : ""
  if (Array.isArray(body.mindMapIcons)) {
    // Varios símbolos: solo claves válidas, sin repetir; el primero también va
    // en mindMapIcon.
    const icons = [...new Set((body.mindMapIcons as unknown[]).filter(isMindMapIconKey))].slice(0, 6)
    update.mindMapIcons = icons
    update.mindMapIcon = icons[0] ?? ""
  }
  if (typeof body.status === "string" && VALID_STATUSES.includes(body.status as StopStatus)) update.status = body.status

  const updated = updateStop(id, update)
  if (!updated) return NextResponse.json({ error: "Parada no encontrada" }, { status: 404 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  deleteStop(id)
  return NextResponse.json({ ok: true })
}
