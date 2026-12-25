// Ramales unificados: variantes chicas de un ramal (por ejemplo, las de la 203
// que pasan por el Hospital Houssay) que para los colectivos en vivo y el mapa
// esquemático cuentan como un solo ramal. Se marcan con el botón "Unificar".
//
// Ramales unidos: tramos distintos que en la realidad son un solo recorrido (por
// ejemplo, los de la 440 en los que el cartel cambia a mitad de camino). También
// cuentan como uno, y además la página los dibuja juntos. Botón "Unir".
//
// Se guardan en "unifiedWith" y "joinedWith" (ids de ramales) y la relación vale para los dos
// lados: si F está unificado con FxH, FxH lo está con F. La ida y la vuelta (la
// vuelta lleva un punto al final) son siempre el mismo ramal. Lógica pura: la
// usan la pantalla, el servidor y la publicación.
export interface UnifyLine { id: string; ref: string; ramalRef?: string; unifiedWith?: string[]; joinedWith?: string[] }
export type LinkField = "unifiedWith" | "joinedWith"

export const ramalBase = (r: string | undefined) => (r ?? "").trim().replace(/\.$/, "")

// Todos los ramales (códigos sin el punto) relacionados entre sí con "base",
// incluido él mismo.
export function linkedGroup(field: LinkField, lines: UnifyLine[], ref: string, base: string): Set<string> {
  const ofLine = lines.filter((l) => l.ref === ref && ramalBase(l.ramalRef) !== "")
  const baseOfId = new Map(ofLine.map((l) => [l.id, ramalBase(l.ramalRef)]))
  const near = new Map<string, Set<string>>()
  const link = (a: string, b: string) => { if (!near.has(a)) near.set(a, new Set()); near.get(a)!.add(b) }
  for (const l of ofLine) {
    for (const id of l[field] ?? []) {
      const other = baseOfId.get(id)
      if (!other) continue
      link(ramalBase(l.ramalRef), other)
      link(other, ramalBase(l.ramalRef))
    }
  }
  const group = new Set([base])
  for (const b of group) for (const o of near.get(b) ?? []) group.add(o)
  return group
}

// Cambios para que el ramal "base" quede relacionado exactamente con "ids" (vacío
// = con ninguno). Los que salen quedan sueltos.
export function linkPatches(field: LinkField, lines: UnifyLine[], ref: string, base: string, ids: string[]): { id: string; ids: string[] }[] {
  if (!base) return []
  const before = linkedGroup(field, lines, ref, base)
  const out: { id: string; ids: string[] }[] = []
  for (const l of lines) {
    const b = ramalBase(l.ramalRef)
    if (l.ref !== ref || !before.has(b)) continue
    const next = b === base ? ids : []
    if (JSON.stringify(l[field] ?? []) !== JSON.stringify(next)) out.push({ id: l.id, ids: next })
  }
  return out
}

// Grupos de dos o más ramales de todas las líneas, para publicar. El primero de
// cada uno le da el nombre al grupo: uno activo, y en el orden de la línea.
export function allLinkedGroups(field: LinkField, lines: (UnifyLine & { discontinued?: boolean; order?: number })[]): { ref: string; ramales: string[] }[] {
  const out: { ref: string; ramales: string[] }[] = []
  const refs = [...new Set(lines.filter((l) => l[field]?.length).map((l) => l.ref))].sort((a, b) => a.localeCompare(b, "es", { numeric: true }))
  for (const ref of refs) {
    const ofLine = lines
      .filter((l) => l.ref === ref && ramalBase(l.ramalRef) !== "")
      .sort((a, b) => Number(a.discontinued === true) - Number(b.discontinued === true) || (a.order ?? 1e9) - (b.order ?? 1e9) || ramalBase(a.ramalRef).localeCompare(ramalBase(b.ramalRef), "es", { numeric: true }))
    const seen = new Set<string>()
    for (const l of ofLine) {
      const base = ramalBase(l.ramalRef)
      if (seen.has(base)) continue
      const group = linkedGroup(field, ofLine, ref, base)
      for (const b of group) seen.add(b)
      if (group.size > 1) out.push({ ref, ramales: [...new Set(ofLine.map((x) => ramalBase(x.ramalRef)))].filter((b) => group.has(b)) })
    }
  }
  return out
}
