// Grilla de la barra de herramientas de Ruteo: 8 columnas x 2 filas. El último
// cuadrado (fila 2, columna 8) es siempre el botón de acomodar, así que quedan
// 15 lugares libres. Un lugar vacío es "". Lógica pura (sin React ni fs).
export const TOOLBAR_COLS = 8
export const TOOLBAR_FREE = TOOLBAR_COLS * 2 - 1

// Cuadrado de la grilla (0 = fila 1, columna 1) de cada lugar. Del 15 en más
// (si algún día hay más de 15 herramientas) siguen en una tercera fila, después
// del botón de acomodar.
export const cellOfSlot = (slot: number) => (slot < TOOLBAR_FREE ? slot : slot + 1)

// Ubica las herramientas: cada una en su lugar guardado. Una nueva va al primer
// lugar vacío después de la última, sin mover a las demás.
//   slots: lugares guardados (null = todavía no se guardó la grilla)
//   oldOrder: orden de antes de la grilla (una lista corrida)
export function placeTools(ids: string[], slots: string[] | null, oldOrder: string[]): string[] {
  const exists = new Set(ids)
  const used = new Set<string>()
  const take = (id: string) => {
    if (!exists.has(id) || used.has(id)) return ""
    used.add(id)
    return id
  }
  let out: string[]
  if (slots) {
    out = slots.map(take)
  } else {
    // Como se veía la barra corrida: la primera fila llena y el resto pegado a
    // la derecha, al lado del botón de acomodar.
    const known = oldOrder.map(take).filter(Boolean)
    const list = [...known, ...ids.map(take).filter(Boolean)]
    const second = list.slice(TOOLBAR_COLS)
    const gap = Math.max(0, TOOLBAR_FREE - TOOLBAR_COLS - second.length)
    out = list.length > TOOLBAR_COLS ? [...list.slice(0, TOOLBAR_COLS), ...Array<string>(gap).fill(""), ...second] : list
  }
  while (out.length < TOOLBAR_FREE) out.push("")
  for (const id of ids) {
    if (used.has(id)) continue
    used.add(id)
    let last = -1
    out.forEach((x, i) => { if (x) last = i })
    let at = out.indexOf("", last + 1)
    if (at < 0) at = out.indexOf("")
    if (at < 0) at = out.length
    out[at] = id
  }
  return out
}

// Lleva una herramienta a otro lugar; si está ocupado, se intercambian.
export function moveTool(slots: string[], from: number, to: number): string[] {
  const next = [...slots]
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}
