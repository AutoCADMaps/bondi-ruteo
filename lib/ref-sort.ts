// Orden de menor a mayor por ref de línea (60, 152, 8…). Un solo Intl.Collator
// para todas las comparaciones: localeCompare con idioma y opciones es mucho más
// lento, y el editor ordena miles de ramales seguido.
const collator = new Intl.Collator("es", { numeric: true })

export function compareRefValues(a: string, b: string): number {
  const aNum = Number(a)
  const bNum = Number(b)
  if (a.trim() !== "" && b.trim() !== "" && !Number.isNaN(aNum) && !Number.isNaN(bNum)) return aNum - bNum
  return collator.compare(a, b)
}

export const compareByRef = (a: { ref: string }, b: { ref: string }) => compareRefValues(a.ref, b.ref)
