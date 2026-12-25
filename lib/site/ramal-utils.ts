// ARCHIVO COPIADO DEL SITIO por scripts/sync-site-mindmap.mjs: no editar acá,
// editar el original en Página web 2 (se pisa en cada npm run dev).
// Compartido entre servidor (lib/ramal-geometry.ts) y cliente
// (components/transit-map.tsx) — sin fs/zlib, así que se puede importar
// desde un componente "use client" sin arrastrar Node al bundle.
import ramalLinksData from "./ramal-links.json"

// Los ramales trazados a mano (public/variants/*.json.gz) usan un
// relationId de texto por SENTIDO, no por ramal: "132A" (ida) y "132A."
// (vuelta, con un punto al final) son el mismo ramal real recorrido en
// sentidos opuestos. Se agrupan para la clasificación por GPS porque ida y
// vuelta suelen ir por calles paralelas a metros de distancia (a veces la
// misma, en sentido contrario) — separarlas por posición no es confiable
// (medido: hasta 94-99% de puntos "ambiguos" entre ida y su propia vuelta),
// mientras que agrupadas sí se puede distinguir un ramal de otro en los
// tramos donde de verdad se separan. Las líneas circulares (sin vuelta, ids
// sin punto final) quedan cada una en su propio grupo sin cambios.
//
// Además, los ramales enlazados en lib/ramal-links.json (un mismo recorrido
// continuo cargado como dos códigos porque el cartel cambia a mitad de
// camino) se tratan como UN solo ramal: todos comparten el grupo del primero
// de su lista, así un colectivo que cambia de cartel no "salta" de ramal.
const LINKED_GROUP: Map<string, string> = (() => {
  const map = new Map<string, string>()
  // "groups" (mismo recorrido continuo con cartel que cambia) y "sameRamal"
  // (variantes del mismo ramal, como un desvío chico): los dos cuentan como un
  // solo ramal para clasificar; solo "groups" se dibuja junto en el mapa.
  const all = [...(ramalLinksData.groups || []), ...((ramalLinksData as { sameRamal?: Array<{ relationIds: Array<string | number> }> }).sameRamal || [])]
  for (const group of all as Array<{ relationIds: Array<string | number> }>) {
    const ids = group.relationIds.map((id) => String(id).replace(/\.$/, ""))
    // Si alguno ya estaba en otro grupo, se juntan los dos enteros.
    const roots = new Set(ids.map((id) => map.get(id) ?? id))
    const root = map.get(ids[0]) ?? ids[0]
    for (const [id, r] of map) if (roots.has(r)) map.set(id, root)
    for (const id of ids) map.set(id, root)
  }
  return map
})()

export function ramalGroupOf(relationId: string | number): string {
  const base = String(relationId).replace(/\.$/, "")
  return LINKED_GROUP.get(base) ?? base
}
