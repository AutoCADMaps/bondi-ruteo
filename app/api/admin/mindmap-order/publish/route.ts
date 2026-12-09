import { NextResponse } from "next/server"
import { publishAllMindMapManual } from "@/lib/mindmap-order"

// POST: publica al sitio (public/mindmap-order/) el orden del esquema de todas
// las líneas. Lo llama la nube ("Publicar todo") después de líneas y paradas.
export async function POST() {
  try {
    return NextResponse.json(publishAllMindMapManual())
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Error" }, { status: 500 })
  }
}
