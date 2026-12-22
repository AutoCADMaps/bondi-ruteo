import { existsSync, readFileSync, renameSync, writeFileSync } from "fs"
import path from "path"
import { NextResponse } from "next/server"

// Preferencias de la pantalla de Ruteo (local-data/ui-settings.json). Va en un
// archivo y no en el navegador para que no se pierda al borrar sus datos.
//   toolbarSlots: lugar de cada herramienta en la grilla de la barra, "" = vacío
//     (ver lib/toolbar-slots.ts)
//   toolbar: orden de antes de la grilla (una lista corrida); solo se lee, para
//     armar la grilla la primera vez
const FILE = path.join(process.cwd(), "local-data", "ui-settings.json")

function read(): Record<string, unknown> {
  if (!existsSync(FILE)) return {}
  return JSON.parse(readFileSync(FILE, "utf8"))
}

const idList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === "string" && x.length <= 60) ? (v as string[]) : null

export async function GET() {
  const data = read()
  return NextResponse.json({ toolbar: idList(data.toolbar) ?? [], toolbarSlots: idList(data.toolbarSlots) })
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => null)
  const toolbarSlots = idList(body?.toolbarSlots)
  if (!toolbarSlots) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 })
  const tmp = `${FILE}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify({ ...read(), toolbarSlots }, null, 1))
  renameSync(tmp, FILE)
  return NextResponse.json({ ok: true })
}
