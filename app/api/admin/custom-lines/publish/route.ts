import { NextResponse } from "next/server"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "fs"
import { join } from "path"
import { gzipSync } from "zlib"
import { getAllLines, type CustomLine } from "@/lib/local-data"
import { allLinkedGroups } from "@/lib/ramal-unify"

// Apunta directo a la carpeta public/ del sitio público (proyecto separado),
// no a la de este proyecto de ruteo — así "publicar" deja el resultado listo
// para commitear/deployar sin pasos manuales de copiado.
const SITE_PUBLIC_DIR = "C:\\Users\\nicoc\\Desktop\\Nicolás\\Proyecto bondis\\Blog\\Página web 2\\public"
const VARIANTS_DIR = join(SITE_PUBLIC_DIR, "variants")
const RAMAL_LINKS_FILE = join(SITE_PUBLIC_DIR, "..", "lib", "ramal-links.json")

// Ramales unificados (botón "Unificar") y unidos (botón "Unir"): se escriben en
// las secciones "sameRamal" y "groups" de lib/ramal-links.json del sitio. Un
// grupo que ya estaba con los mismos ramales queda tal cual (con su nota).
function publishLinks() {
  const text = readFileSync(RAMAL_LINKS_FILE, "utf8")
  const data = JSON.parse(text)
  const key = (ids: unknown[]) => ids.map(String).sort().join("|")
  for (const [section, field, label] of [["groups", "joinedWith", "unidos"], ["sameRamal", "unifiedWith", "unificados"]] as const) {
    const old = new Map<string, unknown>((data[section] ?? []).map((g: { relationIds: unknown[] }) => [key(g.relationIds), g]))
    data[section] = allLinkedGroups(field, getAllLines()).map(
      (g) => old.get(key(g.ramales)) ?? { note: `Línea ${g.ref} (${label} en Ruteo)`, relationIds: g.ramales }
    )
  }
  const next = JSON.stringify(data, null, 2) + "\n"
  if (next === text) return
  const tmp = `${RAMAL_LINKS_FILE}.tmp`
  writeFileSync(tmp, next)
  renameSync(tmp, RAMAL_LINKS_FILE)
}

// Convierte las líneas guardadas de un mismo "ref" (línea general) al mismo
// formato que ya usan los archivos de variantes de OSM, para que
// route-sidebar.tsx no tenga que distinguir de dónde vino el archivo.
function toElements(linesForRef: CustomLine[]) {
  // Fraccionados: se guardan por id de ramal y se publican por su código (sin
  // el punto de la vuelta: vale para las dos). Los que ya no existen o están
  // descontinuados se ignoran.
  const base = (l: CustomLine) => (l.ramalRef ?? "").trim().replace(/\.$/, "")
  const codeOfId = new Map(linesForRef.filter((l) => base(l) !== "" && l.discontinued !== true).map((l) => [l.id, base(l)]))
  const fractionOf = new Map<string, Set<string>>()
  for (const l of linesForRef) {
    for (const id of l.fractionOf ?? []) {
      const original = codeOfId.get(id)
      if (!original || original === base(l)) continue
      if (!fractionOf.has(base(l))) fractionOf.set(base(l), new Set())
      fractionOf.get(base(l))!.add(original)
    }
  }
  return linesForRef
    .filter((l) => typeof l.ramalRef === "string" && l.ramalRef.trim() !== "" && l.discontinued !== true)
    .sort((a, b) => {
      const orderDiff = (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)
      if (orderDiff !== 0) return orderDiff
      return (a.createdAt ?? 0) - (b.createdAt ?? 0)
    })
    .map((l) => ({
      type: "relation",
      id: l.ramalRef,
      tags: {
        name: l.name || l.ramalRef,
        colour: l.color,
        ...(fractionOf.has(base(l)) ? { fractionOf: [...fractionOf.get(base(l))!].sort() } : {}),
      },
      members: [
        {
          type: "way",
          geometry: l.points.map((p) => ({ lat: p.lat, lon: p.lon })),
        },
      ],
    }))
}

// NOTA: este endpoint escribe archivos en public/ del filesystem local — solo
// tiene efecto corriendo el admin con `npm run dev` (o similar) en tu
// máquina, nunca en Vercel (filesystem de solo lectura ahí). Después de
// publicar hay que commitear y deployar public/variants/*.json.gz como con
// cualquier otro archivo estático del repo.
//
// Lee de local-data/ (no de Firebase) — ver lib/local-data.ts.
//
// Body: { ref?: string } — con ref, republica solo esa línea (todos sus
// ramales juntos, porque el archivo es por línea, no por ramal individual);
// sin ref, republica TODAS las líneas que tengan al menos un ramal con
// ramalRef cargado.
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const targetRef = typeof body.ref === "string" ? body.ref : null

  const allLines = targetRef ? getAllLines().filter((l) => l.ref === targetRef) : getAllLines()
  const refs = targetRef ? [targetRef] : [...new Set(allLines.map((l) => l.ref).filter(Boolean))]

  mkdirSync(VARIANTS_DIR, { recursive: true })

  let published = 0
  const publishedRefs: string[] = []
  const failed: { ref: string; error: string }[] = []
  for (const ref of refs) {
    // Una línea con datos corridos (ej. "points" vacío/roto de algún guardado
    // viejo) no debe tirar abajo la publicación de las otras 348 — antes un
    // solo error acá crasheaba todo el endpoint (500 sin JSON) y cortaba el
    // resto en seco, dejando publicadas solo las líneas ya escritas hasta
    // ese punto.
    try {
      const elements = toElements(allLines.filter((l) => l.ref === ref))
      if (elements.length === 0) continue
      writeFileSync(join(VARIANTS_DIR, `${ref}.json.gz`), gzipSync(JSON.stringify({ elements })))
      published++
      publishedRefs.push(ref)
    } catch (err) {
      failed.push({ ref, error: err instanceof Error ? err.message : String(err) })
    }
  }

  try {
    publishLinks()
  } catch (err) {
    failed.push({ ref: "ramales unidos/unificados", error: err instanceof Error ? err.message : String(err) })
  }

  return NextResponse.json({ ok: true, published, refs: publishedRefs, failed })
}
