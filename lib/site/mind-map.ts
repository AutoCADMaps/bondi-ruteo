// ARCHIVO COPIADO DEL SITIO por scripts/sync-site-mindmap.mjs: no editar acá,
// editar el original en Página web 2 (se pisa en cada npm run dev).
// Generador del "mapa mental" (esquema tipo diagrama de metro) de una línea
// completa. Toma los ramales de la línea con sus paradas marcadas para el
// mapa mental (ver Stop.mindMap en Ruteo) y arma nodos y conexiones para
// dibujar un esquema vertical: cada ramal es una columna de color que sube
// o baja para juntarse con otras donde comparten una parada, y se separa
// donde no.
//
// Todo esto es lógica pura (sin fs, sin red): el caller (la API route) es
// quien lee los archivos estáticos publicados (public/variants,
// public/stops) y le pasa acá los datos ya armados.
import { detectMindMapIcon, isMindMapIconKey } from "./mind-map-icons"

export interface MindMapStopInput {
  lat: number
  lng: number
  name: string
  // Símbolos elegidos a mano en Ruteo (claves de lib/mind-map-icons.ts), uno
  // o varios. Si no hay, el símbolo sale del comienzo del nombre.
  icons?: string[]
  // Nombre real de la parada, cuando "name" es un nombre alternativo puesto a
  // mano para el mapa mental (el símbolo automático mira los dos).
  rawName?: string
  // Líneas que combinan en esta parada (ver stops/publish de Ruteo).
  combos?: MindMapCombo[]
  // Parada del Metrobús (carril exclusivo).
  metrobus?: boolean
  // El tramo desde esta parada hasta la SIGUIENTE de la lista va todo por el
  // Metrobús (no hay ninguna parada común en el medio). Distinto de que las
  // dos paradas sean del Metrobús: pueden ser de corredores distintos.
  metroToNext?: boolean
}

export interface MindMapCombo {
  // Ref de la línea y su color.
  r: string
  c: string
}

export interface MindMapRamalInput {
  // Id del ramal (para el color/leyenda), y su color.
  ramalRef: string
  // Ramal "real" al que pertenece: la ida y la vuelta de un mismo ramal (y los
  // ramales enlazados de lib/ramal-links.json) comparten grupo, y por lo
  // tanto UN solo carril del esquema. Si falta, es el propio ramalRef.
  group?: string
  name: string
  color: string
  // Paradas marcadas para el mapa mental, YA en el orden real del recorrido.
  stops: MindMapStopInput[]
}

export interface MindMapNode {
  id: string
  // Clave estable de la parada para el orden a mano (ver manualOrder): nombre
  // normalizado, zona (si hay dos zonas con el mismo nombre) y pasada. A
  // diferencia de "id", no cambia cuando se marcan o desmarcan otras paradas.
  key: string
  name: string
  lat: number
  lng: number
  // Fila (posición a lo largo del esquema, de arriba/izquierda hacia
  // abajo/derecha) — todas las paradas de una misma fila están "a la misma
  // altura" del recorrido.
  layer: number
  // Carriles (uno por ramal) que pasan por este nodo — determina dónde se
  // dibuja el punto y por dónde curvan las líneas de los demás ramales.
  lanes: number[]
  // Carril horizontal donde se dibuja el punto (el más "tronco" de "lanes").
  lane: number
  // Símbolos de la parada (claves de lib/mind-map-icons.ts), si le corresponde
  // alguno: los elegidos a mano (pueden ser varios) o el automático del nombre.
  icons?: string[]
  // Otras líneas con las que se puede combinar acá (sin la línea del esquema).
  combos?: MindMapCombo[]
  // Alguna de las paradas fundidas en este nodo es del Metrobús.
  metrobus?: boolean
}

export interface MindMapEdge {
  from: string
  to: string
  ramalRef: string
  color: string
  // El tramo va entre dos paradas del Metrobús (carril exclusivo).
  metrobus?: boolean
  // El ramal pasa por acá sin parar (por ejemplo un semirrápido que saltea
  // paradas de otro ramal en el mismo recorrido): sigue el trazado de "via".
  via?: string
}

export interface MindMapResult {
  nodes: MindMapNode[]
  edges: MindMapEdge[]
  // Un carril por ramal, en el mismo orden que se les asignó (para la leyenda).
  // col/axis/side solo vienen si hay ramales principales (ver MindMapAxis):
  // col es la columna donde se dibuja el ramal (de izquierda a derecha), axis
  // el grupo al que pertenece y side de qué lado del principal va.
  lanes: { ramalRef: string; name: string; color: string; lane: number; col?: number; axis?: number; side?: MindMapSide }[]
  // Solo si se pasó un orden a mano: paradas que no pudieron quedar donde se
  // pidió porque eso rompía el orden real de algún ramal.
  manualConflicts?: string[]
}

// Distancia aproximada en metros entre dos coordenadas (fórmula de
// haversine simplificada, suficiente para un radio de agrupado chico).
function distMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)))
}

function normalizeName(name: string): string {
  return name
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
}

// Radio dentro del cual dos paradas con el mismo nombre se consideran "la
// misma área" para el esquema (no hace falta que sea exactamente la misma
// parada — es esquemático).
// Subido de 400 a 1500 m (dic 2026): la parada de la ida y la de la vuelta con
// el mismo nombre a veces quedan a ~500 m (ej. Parque Lezama en la 29) y salían
// como dos filas.
const SAME_AREA_METERS = 1500


interface Instance {
  ramalIdx: number
  posInRamal: number
  name: string
  key: string // nombre normalizado
  lat: number
  lng: number
  manualIcons?: string[]
  rawName?: string
  combos?: MindMapCombo[]
  metrobus?: boolean
  metroToNext?: boolean
  clusterId: string
  // Como clusterId pero sin el número global de cluster (que cambia si se
  // marcan otras paradas): nombre normalizado + "~" + n° de zona de ese nombre.
  stableCluster: string
  nodeId: string // clusterId + "#" + rank (ver abajo)
}

// Ajustes a mano del esquema, elegidos en Ruteo (ver public/mindmap-order).
// Todo es tolerante a cambios en los datos: lo que ya no existe (una parada
// desmarcada, un ramal borrado o recortado) se ignora, y lo nuevo se ubica solo.
export interface MindMapManual {
  // Orden de filas (claves de nodo, ver MindMapNode.key). Se respeta en todo
  // lo que no rompa el orden real de cada ramal.
  order?: string[] | null
  // Orden de columnas, de izquierda a derecha (ramal sin el punto final, ej.
  // "8A"). Los ramales que no figuran van después, en el orden automático.
  lanes?: string[] | null
  // Ramales principales, solo para el dibujo: cada uno es el eje de su grupo y
  // su línea nunca se mueve de su columna. Las columnas van en el orden de
  // "lanes" y cada ramal queda del lado (izquierda o derecha) de su principal
  // en el que esté su columna. Puede haber ninguno, uno o varios.
  axes?: MindMapAxis[] | null
}

export type MindMapSide = "left" | "principal" | "right"

export interface MindMapAxis {
  principal: string
  // Ramales de su grupo elegidos a mano (con varios principales). Los que no
  // figuran en ningún grupo van con el principal más cercano en columnas.
  members?: string[]
}

// currentRef: ref de la línea que se está dibujando; se saca de las
// combinaciones de cada parada (no tiene sentido "combinar" con uno mismo).
export function buildMindMap(ramales: MindMapRamalInput[], currentRef?: string, manual?: MindMapManual | null): MindMapResult {
  const manualOrder = manual?.order ?? null
  const manualLanes = manual?.lanes ?? null
  const sameRef = (r: string) => !!currentRef && r.trim().toLowerCase() === currentRef.trim().toLowerCase()
  // 1) Todas las apariciones de todas las paradas, con su ramal y posición.
  const instances: Instance[] = []
  ramales.forEach((r, ramalIdx) => {
    r.stops.forEach((s, posInRamal) => {
      const name = s.name.trim() || "(sin nombre)"
      instances.push({
        ramalIdx, posInRamal, name, key: normalizeName(name),
        lat: s.lat, lng: s.lng, manualIcons: s.icons, rawName: s.rawName, combos: s.combos, metrobus: s.metrobus, metroToNext: s.metroToNext,
        clusterId: "", stableCluster: "", nodeId: "",
      })
    })
  })

  // 2) Agrupar por "misma área": mismo nombre normalizado y cerca en el
  // mapa. Con el mismo nombre pero lejos (dos localidades distintas con una
  // parada que se llama igual) NO se juntan.
  const byName = new Map<string, Instance[]>()
  for (const inst of instances) {
    if (!byName.has(inst.key)) byName.set(inst.key, [])
    byName.get(inst.key)!.push(inst)
  }
  let clusterSeq = 0
  for (const [key, group] of byName) {
    const clusters: Instance[][] = []
    for (const inst of group) {
      let found = clusters.find((c) =>
        c.some((other) => distMeters(inst.lat, inst.lng, other.lat, other.lng) <= SAME_AREA_METERS)
      )
      if (!found) { found = []; clusters.push(found) }
      found.push(inst)
    }
    clusters.forEach((cluster, zoneIdx) => {
      const id = `c${clusterSeq++}:${key}`
      for (const inst of cluster) {
        inst.clusterId = id
        inst.stableCluster = `${key}~${zoneIdx}`
      }
    })
  }

  // 3) Dentro de un mismo cluster, un ramal puede aparecer más de una vez
  // (pasa dos veces por la misma área — ej. una vuelta con loop). Esas
  // apariciones NO se funden entre sí: se separan por "ranking" (1ª vez que
  // ese ramal pasa por ahí, 2ª vez...). Dos ramales distintos que comparten
  // el mismo ranking en el mismo cluster sí se funden en un solo nodo — así
  // "antes" queda antes y "después" queda después, como se pidió.
  const rankCounters = new Map<string, number>() // `${clusterId}:${ramalIdx}` -> próximo rank
  for (const inst of instances) {
    const rankKey = `${inst.clusterId}:${inst.ramalIdx}`
    const rank = rankCounters.get(rankKey) ?? 0
    rankCounters.set(rankKey, rank + 1)
    inst.nodeId = `${inst.clusterId}#${rank}`
  }

  // 4) Carriles: uno por GRUPO de ramal (la ida y la vuelta de un mismo
  // ramal van por el mismo carril — son el mismo servicio en sentidos
  // opuestos, ya alineados al mismo sentido). El grupo con más paradas es el
  // "tronco" (carril 0) y los demás se ordenan igual, así las líneas más
  // largas quedan más derechas y las cortas se ven como ramales que se
  // separan del tronco.
  const groupOf = (r: MindMapRamalInput) => r.group ?? r.ramalRef.replace(/\.$/, "")
  const groups = new Map<string, { count: number; first: number; ida: number | null }>()
  ramales.forEach((r, idx) => {
    const g = groupOf(r)
    const entry = groups.get(g) ?? { count: 0, first: idx, ida: null }
    entry.count += r.stops.length
    if (entry.ida === null && !r.ramalRef.endsWith(".")) entry.ida = idx
    groups.set(g, entry)
  })
  // Con orden de columnas a mano, los ramales listados van primero en ese
  // orden y el resto después, como siempre.
  const manualLanePos = new Map((manualLanes ?? []).map((g, i) => [g.replace(/\.$/, ""), i]))
  const lanePos = (g: string) => manualLanePos.get(g) ?? Infinity
  const autoSorted = [...groups.entries()]
    .sort((a, b) => {
      const pa = lanePos(a[0]), pb = lanePos(b[0])
      if (pa !== pb) return pa < pb ? -1 : 1
      return b[1].count - a[1].count || a[1].first - b[1].first
    })
  // 4b) Ramales principales (ver MindMapAxis). Para ubicar las filas, los
  // principales son el "tronco" (primeros carriles); para dibujar, las
  // columnas siguen el orden elegido y cada ramal queda del lado de su
  // principal en el que cae su columna.
  const roleOfGroup = new Map<string, { axis: number; side: MindMapSide }>()
  {
    const colAuto = new Map(autoSorted.map(([g], i) => [g, i]))
    const principals: { g: string; members: string[] }[] = []
    for (const a of manual?.axes ?? []) {
      const p = (a.principal ?? "").replace(/\.$/, "")
      if (!groups.has(p) || principals.some((x) => x.g === p)) continue
      principals.push({ g: p, members: (a.members ?? []).map((m) => m.replace(/\.$/, "")) })
    }
    // Grupos numerados de izquierda a derecha.
    principals.sort((a, b) => colAuto.get(a.g)! - colAuto.get(b.g)!)
    principals.forEach((p, axis) => roleOfGroup.set(p.g, { axis, side: "principal" }))
    if (principals.length > 0) {
      for (const [g] of autoSorted) {
        if (roleOfGroup.has(g)) continue
        const c = colAuto.get(g)!
        let axis = principals.findIndex((p) => p.members.includes(g))
        if (axis < 0) {
          // El principal más cercano (a igual distancia, el de la izquierda).
          axis = 0
          principals.forEach((p, i) => {
            if (Math.abs(colAuto.get(p.g)! - c) < Math.abs(colAuto.get(principals[axis].g)! - c)) axis = i
          })
        }
        roleOfGroup.set(g, { axis, side: c < colAuto.get(principals[axis].g)! ? "left" : "right" })
      }
    }
  }
  const isPrincipal = (g: string) => roleOfGroup.get(g)?.side === "principal"
  const internalOrder = roleOfGroup.size === 0
    ? autoSorted
    : [
        ...autoSorted.filter(([g]) => isPrincipal(g)).sort((a, b) => roleOfGroup.get(a[0])!.axis - roleOfGroup.get(b[0])!.axis),
        ...autoSorted.filter(([g]) => !isPrincipal(g)),
      ]
  const groupOrder = internalOrder.map(([g, info], lane) => ({ g, lane, info }))
  const laneOfGroup = new Map(groupOrder.map((x) => [x.g, x.lane]))
  // Columna de dibujo: el orden elegido (con principales, el carril interno
  // cambia porque los principales van primero, pero la columna no).
  const colOfGroup = new Map<string, number>(roleOfGroup.size === 0 ? [] : autoSorted.map(([g], col) => [g, col] as const))
  const roleOfLane = new Map(groupOrder.filter((x) => roleOfGroup.has(x.g)).map((x) => [x.lane, roleOfGroup.get(x.g)!]))
  // ¿Un ramal puede seguir el trazado de otro (ver 6c)? Sin principales,
  // siempre. Con principales, nunca del otro lado del eje: un ramal de un lado
  // sigue a los de su mismo lado o al principal de su grupo; el principal no
  // sigue a nadie (nunca se mueve de su columna); los ramales sin grupo, solo a
  // otros sin grupo.
  const canFollow = (own: number, other: number) => {
    if (roleOfLane.size === 0) return true
    const ro = roleOfLane.get(own)
    const rt = roleOfLane.get(other)
    if (!ro) return !rt
    if (ro.side === "principal" || !rt) return false
    return rt.axis === ro.axis && (rt.side === "principal" || rt.side === ro.side)
  }
  const laneOfIdx = ramales.map((r) => laneOfGroup.get(groupOf(r)) ?? 0)

  // 5) Nodos: uno por nodeId, con el nombre/posición del primero que
  // aparece y la lista de carriles que pasan por él.
  const nodesById = new Map<string, MindMapNode>()
  // Nodos con algún símbolo elegido a mano (ganan sobre el automático).
  const manualIconNodes = new Set<string>()
  for (const inst of instances) {
    let node = nodesById.get(inst.nodeId)
    if (!node) {
      const key = inst.stableCluster + inst.nodeId.slice(inst.nodeId.lastIndexOf("#"))
      node = { id: inst.nodeId, key, name: inst.name, lat: inst.lat, lng: inst.lng, layer: 0, lanes: [], lane: 0 }
      nodesById.set(inst.nodeId, node)
    }
    const lane = laneOfIdx[inst.ramalIdx]
    if (!node.lanes.includes(lane)) node.lanes.push(lane)
    if (inst.metrobus) node.metrobus = true
    // Símbolo: el elegido a mano gana sobre el del nombre; si varias paradas
    // se funden en un nodo, alcanza con que una lo tenga.
    // Con varios símbolos elegidos a mano van todos (y si se funden paradas con
    // símbolos a mano distintos, la unión).
    const manual = (inst.manualIcons ?? []).filter(isMindMapIconKey)
    if (manual.length > 0) {
      if (!manualIconNodes.has(node.id)) { node.icons = []; manualIconNodes.add(node.id) }
      for (const k of manual) if (!node.icons!.includes(k)) node.icons!.push(k)
    } else if (!manualIconNodes.has(node.id) && !node.icons) {
      const auto = detectMindMapIcon(inst.name) ?? (inst.rawName ? detectMindMapIcon(inst.rawName) : null)
      if (auto) node.icons = [auto]
    }
    // Combinaciones: la unión de las de todas las paradas que se funden acá.
    for (const c of inst.combos ?? []) {
      if (sameRef(c.r)) continue
      if (!node.combos) node.combos = []
      if (!node.combos.some((x) => x.r === c.r)) node.combos.push(c)
    }
  }
  // Cada nodo se dibuja en el carril más "tronco" de los que pasan por él;
  // los demás curvan hacia ahí.
  for (const node of nodesById.values()) node.lane = Math.min(...node.lanes)


  // 6) Aristas: consecutivas dentro de cada ramal (saltando repeticiones
  // inmediatas, por si dos paradas seguidas cayeron en el mismo nodo). Una
  // misma arista recorrida por la ida y por la vuelta de un ramal se dibuja
  // una sola vez.
  const edges: MindMapEdge[] = []
  const seenEdges = new Set<string>()
  const adjacency = new Map<string, Set<string>>()
  const edgeByKey = new Map<string, MindMapEdge>()
  const addEdge = (from: string, to: string, ramalIdx: number, metrobus = false) => {
    if (from === to) return
    const r = ramales[ramalIdx]
    const key = `${from}>${to}@${laneOfIdx[ramalIdx]}`
    if (seenEdges.has(key)) {
      // La misma arista por la ida y por la vuelta: alcanza con que una la marque.
      if (metrobus) edgeByKey.get(key)!.metrobus = true
      return
    }
    seenEdges.add(key)
    const edge: MindMapEdge = { from, to, ramalRef: groupOf(r), color: r.color, ...(metrobus ? { metrobus: true } : {}) }
    edgeByKey.set(key, edge)
    edges.push(edge)
    if (!adjacency.has(from)) adjacency.set(from, new Set())
    adjacency.get(from)!.add(to)
  }
  ramales.forEach((_, ramalIdx) => {
    const seq = instances.filter((i) => i.ramalIdx === ramalIdx).sort((a, b) => a.posInRamal - b.posInRamal)
    for (let i = 0; i < seq.length - 1; i++) addEdge(seq[i].nodeId, seq[i + 1].nodeId, ramalIdx, !!seq[i].metroToNext)
  })

  // 6b) Atajos: una parada marcada en un solo sentido (por ejemplo solo en la
  // vuelta) hace que el otro sentido "salte" de la anterior a la siguiente, y
  // quedan dos conexiones para lo mismo: A → C directo y A → B → C. Si en el
  // mismo carril ya se llega de A a C pasando por otras paradas, el tramo
  // directo sobra y no se dibuja.
  {
    const laneOfEdge = (e: MindMapEdge) => laneOfGroup.get(e.ramalRef) ?? 0
    const byLane = new Map<number, Map<string, Set<string>>>()
    for (const e of edges) {
      const lane = laneOfEdge(e)
      if (!byLane.has(lane)) byLane.set(lane, new Map())
      const adj = byLane.get(lane)!
      if (!adj.has(e.from)) adj.set(e.from, new Set())
      adj.get(e.from)!.add(e.to)
    }
    const reachesWithout = (adj: Map<string, Set<string>>, from: string, to: string) => {
      const seen = new Set<string>([from])
      const stack = [...(adj.get(from) ?? [])].filter((t) => t !== to)
      while (stack.length > 0) {
        const cur = stack.pop()!
        if (cur === to) return true
        if (seen.has(cur)) continue
        seen.add(cur)
        for (const t of adj.get(cur) ?? []) stack.push(t)
      }
      return false
    }
    for (let k = edges.length - 1; k >= 0; k--) {
      const e = edges[k]
      const adj = byLane.get(laneOfEdge(e))!
      if (!reachesWithout(adj, e.from, e.to)) continue
      adj.get(e.from)!.delete(e.to)
      edges.splice(k, 1)
    }
    adjacency.clear()
    for (const e of edges) {
      if (!adjacency.has(e.from)) adjacency.set(e.from, new Set())
      adjacency.get(e.from)!.add(e.to)
    }
  }

  // 6c) Ramales que saltean paradas de otro ramal (semirrápidos, o una
  // parada marcada solo en un ramal): si un ramal va de A a C directo y otro
  // ramal llega de A a C pasando por otras paradas, el primero no se dibuja
  // aparte (quedaba una línea vacía al costado): sigue el trazado del otro,
  // sin parar en las del medio. La bifurcación solo aparece si el ramal tiene
  // una parada propia que lo diferencie (en ese caso el tramo no es directo).
  {
    const laneOfEdge = (e: MindMapEdge) => laneOfGroup.get(e.ramalRef) ?? 0
    const original = [...edges]
    // Camino más corto (en tramos) de "from" a "to" usando solo tramos de
    // otras columnas; null si no hay o si es el mismo tramo directo.
    // restricted: solo los ramales que puede seguir según su lado del principal
    // (ver canFollow).
    const pathVia = (e: MindMapEdge, restricted: boolean): MindMapEdge[] | null => {
      const lane = laneOfEdge(e)
      const out = new Map<string, MindMapEdge[]>()
      for (const o of original) {
        if (laneOfEdge(o) === lane || (restricted && !canFollow(lane, laneOfEdge(o)))) continue
        if (!out.has(o.from)) out.set(o.from, [])
        out.get(o.from)!.push(o)
      }
      const prev = new Map<string, MindMapEdge>()
      const seen = new Set<string>([e.from])
      let frontier = [e.from]
      for (let depth = 0; depth < 60 && frontier.length > 0 && !prev.has(e.to); depth++) {
        const next: string[] = []
        for (const id of frontier) {
          for (const o of out.get(id) ?? []) {
            if (seen.has(o.to)) continue
            seen.add(o.to)
            prev.set(o.to, o)
            next.push(o.to)
          }
        }
        frontier = next
      }
      if (!prev.has(e.to)) return null
      const path: MindMapEdge[] = []
      for (let cur = e.to; cur !== e.from; cur = prev.get(cur)!.from) path.unshift(prev.get(cur)!)
      // No importa por qué calles vaya cada uno: lo que define la bifurcación
      // son las paradas. Sin una parada propia en el medio, va junto al otro.
      return path.length >= 2 ? path : null
    }
    // Tramos con los "via" aplicados (null si no cambió nada).
    const withVia = (restricted: boolean): MindMapEdge[] | null => {
      const replaced = new Set<MindMapEdge>()
      const added: MindMapEdge[] = []
      const addedKeys = new Set(original.map((e) => `${e.from}>${e.to}@${e.ramalRef}`))
      for (const e of original) {
        const path = pathVia(e, restricted)
        if (!path) continue
        replaced.add(e)
        for (const p of path) {
          const key = `${p.from}>${p.to}@${e.ramalRef}`
          if (addedKeys.has(key)) continue
          addedKeys.add(key)
          added.push({ from: p.from, to: p.to, ramalRef: e.ramalRef, color: e.color, via: p.ramalRef, ...(e.metrobus ? { metrobus: true } : {}) })
        }
      }
      return replaced.size > 0 ? [...original.filter((e) => !replaced.has(e)), ...added] : null
    }
    // Las filas se ordenan siempre igual, haya o no ramales principales (los
    // principales solo cambian el dibujo); el dibujo usa los tramos que
    // respetan los lados.
    const forOrder = withVia(false)
    if (forOrder) {
      adjacency.clear()
      for (const e of forOrder) {
        if (!adjacency.has(e.from)) adjacency.set(e.from, new Set())
        adjacency.get(e.from)!.add(e.to)
      }
    }
    const forDrawing = roleOfLane.size > 0 ? withVia(true) ?? original : forOrder ?? original
    edges.splice(0, edges.length, ...forDrawing)
  }

  // 7) Filas: UNA fila por nodo (nunca dos paradas en la misma altura, o los
  // nombres se pisarían). Se ordena topológicamente (cada parada después de
  // las que la anteceden en algún ramal) y, entre las que podrían ir en
  // cualquier orden, va primero la que está más adelantada en su recorrido:
  // el "avance" de un nodo es el promedio de su posición relativa (0 = primera
  // parada marcada, 1 = última) en los ramales por los que pasa.
  const progressSum = new Map<string, { sum: number; n: number }>()
  ramales.forEach((r, ramalIdx) => {
    const len = Math.max(1, r.stops.length - 1)
    for (const inst of instances) {
      if (inst.ramalIdx !== ramalIdx) continue
      const e = progressSum.get(inst.nodeId) ?? { sum: 0, n: 0 }
      e.sum += inst.posInRamal / len
      e.n += 1
      progressSum.set(inst.nodeId, e)
    }
  })
  // Posición de las paradas que NO están en el ramal más largo (el "tronco"),
  // estimada a partir de las que sí: una parada que solo aparece en un tramo
  // corto (por ejemplo la única parada marcada de la vuelta entre dos del
  // tronco) no debe medirse contra su propio ramal, donde es la primera y
  // entonces parece estar al principio de todo el recorrido. Se interpola entre
  // sus vecinas del tronco, o queda apenas antes/después de la más cercana.
  const trunkIdx = ramales.reduce((best, r, i) => (r.stops.length > ramales[best].stops.length ? i : best), 0)
  const trunkScore = new Map<string, number>()
  {
    // El avance de cada parada del tronco es la fracción de la distancia total
    // que ya se recorrió al llegar a ella (no su número de orden), para que sea
    // comparable con el de las paradas que se ubican entre ellas por distancia.
    const trunkSeq = instances.filter((i) => i.ramalIdx === trunkIdx)
    const cum: number[] = []
    trunkSeq.forEach((inst, k) => {
      cum.push(k === 0 ? 0 : cum[k - 1] + distMeters(trunkSeq[k - 1].lat, trunkSeq[k - 1].lng, inst.lat, inst.lng))
    })
    const trunkTotal = cum[cum.length - 1] || 0
    const trunkLen = Math.max(1, ramales[trunkIdx].stops.length - 1)
    trunkSeq.forEach((inst, k) => {
      if (!trunkScore.has(inst.nodeId)) trunkScore.set(inst.nodeId, trunkTotal > 0 ? cum[k] / trunkTotal : inst.posInRamal / trunkLen)
    })
  }
  const interpolated = new Map<string, { sum: number; n: number }>()
  ramales.forEach((_, ramalIdx) => {
    if (ramalIdx === trunkIdx) return
    const seq = instances.filter((i) => i.ramalIdx === ramalIdx).sort((x, y) => x.posInRamal - y.posInRamal)
    seq.forEach((inst, i) => {
      if (trunkScore.has(inst.nodeId)) return
      let p = i - 1
      while (p >= 0 && !trunkScore.has(seq[p].nodeId)) p--
      let n = i + 1
      while (n < seq.length && !trunkScore.has(seq[n].nodeId)) n++
      const prev = p >= 0 ? trunkScore.get(seq[p].nodeId)! : null
      const next = n < seq.length ? trunkScore.get(seq[n].nodeId)! : null
      let s: number | null = null
      if (prev !== null && next !== null) {
        // Entre las dos vecinas del tronco, la parada va a la fracción del
        // camino que ya recorrió (por distancia real, no por cantidad de
        // paradas): una que está a 400 m de la primera vecina y a 6 km de la
        // segunda queda pegada a la primera, aunque haya otra parada marcada
        // en el medio.
        let before = 0
        let total = 0
        for (let k = p; k < n; k++) {
          const d = distMeters(seq[k].lat, seq[k].lng, seq[k + 1].lat, seq[k + 1].lng)
          total += d
          if (k < i) before += d
        }
        s = prev + (next - prev) * (total > 0 ? before / total : (i - p) / (n - p))
      } else if (next !== null) s = next - 0.001 * (n - i)
      else if (prev !== null) s = prev + 0.001 * (i - p)
      if (s === null) return
      const e = interpolated.get(inst.nodeId) ?? { sum: 0, n: 0 }
      e.sum += s
      e.n += 1
      interpolated.set(inst.nodeId, e)
    })
  })
  const progress = (id: string) => {
    const tr = trunkScore.get(id)
    if (tr !== undefined) return tr
    const ip = interpolated.get(id)
    if (ip) return ip.sum / ip.n
    const e = progressSum.get(id)
    return e ? e.sum / e.n : 0
  }
  const indegreeLeft = new Map<string, number>([...nodesById.keys()].map((id) => [id, 0]))
  for (const tos of adjacency.values()) for (const to of tos) indegreeLeft.set(to, (indegreeLeft.get(to) ?? 0) + 1)
  const remaining = new Set(nodesById.keys())
  const order: string[] = []
  // Cuando el esquema se abre en ramas, cada rama se completa antes de pasar
  // a la siguiente (en vez de intercalar fila por fila): entre las paradas
  // listas para ubicar, se prefiere la que sigue en el mismo carril que la
  // anterior, y recién después la de menor avance.
  let lastLane: number | null = null
  const better = (a: string, b: string) => {
    const aStay = lastLane !== null && nodesById.get(a)!.lane === lastLane ? 0 : 1
    const bStay = lastLane !== null && nodesById.get(b)!.lane === lastLane ? 0 : 1
    return aStay !== bStay ? aStay < bStay : progress(a) < progress(b)
  }
  while (remaining.size > 0) {
    let pick: string | null = null
    for (const id of remaining) {
      if ((indegreeLeft.get(id) ?? 0) !== 0) continue
      if (pick === null || better(id, pick)) pick = id
    }
    if (pick === null) {
      // Ciclo (ramales que recorren las mismas paradas en sentido contrario):
      // se corta por el nodo con menos predecesores pendientes.
      for (const id of remaining) {
        if (pick === null) { pick = id; continue }
        const dIn = (indegreeLeft.get(id) ?? 0) - (indegreeLeft.get(pick) ?? 0)
        if (dIn < 0 || (dIn === 0 && progress(id) < progress(pick))) pick = id
      }
    }
    const id = pick!
    remaining.delete(id)
    order.push(id)
    lastLane = nodesById.get(id)!.lane
    for (const to of adjacency.get(id) ?? []) indegreeLeft.set(to, Math.max(0, (indegreeLeft.get(to) ?? 0) - 1))
  }
  // 7b) Ramas paralelas: entre una bifurcación y el punto donde se vuelven a
  // juntar, las paradas de la rama lateral se reparten entre las del tronco
  // (en vez de quedar todas juntas debajo), así las dos ramas corren una al
  // lado de la otra. Cada parada sigue teniendo su propia fila, así que los
  // nombres no se pisan. Si no se puede identificar la bifurcación o no hay
  // por dónde intercalar, el orden queda como está.
  const succOf = (id: string) => [...(adjacency.get(id) ?? [])]
  const predOf = (id: string) => [...adjacency].filter(([, tos]) => tos.has(id)).map(([from]) => from)
  const laneOfNode = (id: string) => nodesById.get(id)!.lane
  function spread<T>(long: T[], short: T[]): T[] {
    // Reparte los elementos de "short" a intervalos parejos dentro de "long".
    const n = long.length
    const m = short.length
    const out: T[] = []
    let ti = 0
    for (let j = 0; j < m; j++) {
      const k = Math.max(ti, Math.min(n, Math.round(((j + 1) * n) / (m + 1))))
      while (ti < k) out.push(long[ti++])
      out.push(short[j])
    }
    while (ti < n) out.push(long[ti++])
    return out
  }
  for (let i = 0; i < order.length; ) {
    const lane = laneOfNode(order[i])
    if (lane === 0) { i++; continue }
    let j = i
    while (j + 1 < order.length && laneOfNode(order[j + 1]) === lane) j++
    const run = order.slice(i, j + 1)
    const inRun = new Set(run)
    // Bifurcación: el nodo anterior a la rama que también sigue por otro lado.
    let fork: string | undefined = predOf(run[0])
      .filter((p) => !inRun.has(p) && succOf(p).some((t) => !inRun.has(t) && t !== run[0]))
      .sort((a, b) => order.indexOf(b) - order.indexOf(a))[0]
    // Unión: el nodo, fuera de la rama, al que llega su último tramo.
    let merge: string | undefined = succOf(run[run.length - 1])
      .filter((t) => !inRun.has(t))
      .sort((a, b) => order.indexOf(a) - order.indexOf(b))[0]
    // Con paradas marcadas a medias (un sentido con dos o tres y el otro con
    // el resto) la rama puede no estar encadenada de punta a punta: la primera
    // o la última parada quedan sueltas y por ahí no se encuentra la
    // bifurcación ni la unión. En ese caso se busca desde cualquier parada de
    // la rama: la bifurcación más cercana hacia atrás y la unión más cercana
    // hacia adelante.
    if (!fork || order.indexOf(fork) >= i) {
      fork = run
        .flatMap((id) => predOf(id))
        .filter((p) => !inRun.has(p) && order.indexOf(p) < i && succOf(p).some((t) => !inRun.has(t)))
        .sort((a, b) => order.indexOf(b) - order.indexOf(a))[0]
    }
    if (!merge || order.indexOf(merge) <= j) {
      merge = run
        .flatMap((id) => succOf(id))
        .filter((t) => !inRun.has(t) && order.indexOf(t) > j)
        .sort((a, b) => order.indexOf(a) - order.indexOf(b))[0]
    }
    const hasFork = !!fork && order.indexOf(fork) < i
    const hasMerge = !!merge && order.indexOf(merge) > j
    if (!hasFork && !hasMerge) { i = j + 1; continue }
    // Rama que no se vuelve a juntar (termina en su propia cabecera): se
    // intercala con lo que sigue del tronco después de la bifurcación. Rama que
    // no sale de una bifurcación (arranca en su propia cabecera): con lo que
    // hay del tronco antes de la unión. Si el tronco quedó ordenado del otro
    // lado de la rama, se toma ese tramo.
    let from = hasFork ? order.indexOf(fork!) + 1 : i
    let to = hasMerge ? order.indexOf(merge!) : j + 1
    if (!hasMerge && from === i && j + 1 < order.length) {
      const next = laneOfNode(order[j + 1])
      while (to < order.length && laneOfNode(order[to]) === next) to++
    }
    if (!hasFork && to === j + 1 && i > 0) {
      const prev = laneOfNode(order[i - 1])
      while (from > 0 && laneOfNode(order[from - 1]) === prev) from--
    }
    const trunk = order.slice(from, to).filter((id) => !inRun.has(id))
    if (trunk.length === 0) { i = j + 1; continue }
    const merged = trunk.length >= run.length ? spread(trunk, run) : spread(run, trunk)
    // Nunca a costa del sentido del recorrido: si al intercalar alguna parada
    // quedara antes que una que la antecede, el tramo se deja como estaba.
    const backwards = (seg: string[]) => {
      const pos = new Map(seg.map((id, k) => [id, k]))
      let n = 0
      for (const id of seg) for (const t of adjacency.get(id) ?? []) if (pos.has(t) && pos.get(t)! < pos.get(id)!) n++
      return n
    }
    if (backwards(merged) > backwards(order.slice(from, to))) { i = j + 1; continue }
    order.splice(from, to - from, ...merged)
    i = from + merged.length
  }

  // 7c) Orden a mano (Ruteo). Cada parada de la lista tiene la prioridad de su
  // lugar en la lista; las que no están, la de la última de la lista que tenían
  // antes en el orden automático (así una parada recién marcada queda al lado
  // de sus vecinas). Después se vuelve a ordenar topológicamente con esas
  // prioridades, de modo que nunca una parada queda antes que otra que la
  // antecede en su ramal: si lo pedido rompe eso, gana el recorrido y la parada
  // se informa en manualConflicts.
  let manualConflicts: string[] | undefined
  if (manualOrder && manualOrder.length > 0) {
    const idByKey = new Map([...nodesById.values()].map((n) => [n.key, n.id]))
    const wanted: string[] = []
    for (const k of manualOrder) {
      const id = idByKey.get(k)
      if (id && !wanted.includes(id)) wanted.push(id)
    }
    const wantedPos = new Map(wanted.map((id, i) => [id, i]))
    const prio = new Map<string, number>()
    let lastListed = -1
    let sub = 0
    for (const id of order) {
      const p = wantedPos.get(id)
      if (p !== undefined) { prio.set(id, p); lastListed = p; sub = 0 }
      else prio.set(id, lastListed + ++sub * 1e-4)
    }
    // Reglas de orden: los tramos de cada ramal, menos los que ya van al revés
    // en el orden automático (en un ciclo, un ramal que pasa dos veces por la
    // misma zona, alguno tiene que ir al revés sí o sí). Lo que queda nunca
    // tiene ciclos, y el orden a mano no puede dejar más tramos al revés que el
    // automático, por más que lo pedido sea cualquier cosa o que los datos
    // hayan cambiado (ramales recortados, paradas que ya no están).
    const autoPos = new Map(order.map((id, i) => [id, i]))
    const rules = new Map<string, Set<string>>()
    for (const [from, tos] of adjacency) {
      for (const to of tos) {
        if (autoPos.get(from)! > autoPos.get(to)!) continue
        if (!rules.has(from)) rules.set(from, new Set())
        rules.get(from)!.add(to)
      }
    }
    // Prioridad efectiva: una parada hereda la más baja de las que vienen
    // después en su ramal, así lo que se sube a mano "arrastra" a las que
    // tienen que ir antes (en vez de quedar trabada esperándolas).
    const eff = new Map(prio)
    for (let pass = 0; pass < order.length; pass++) {
      let changed = false
      for (const [from, tos] of rules) {
        for (const to of tos) {
          if (eff.get(to)! < eff.get(from)!) { eff.set(from, eff.get(to)!); changed = true }
        }
      }
      if (!changed) break
    }
    const before = (a: string, b: string) =>
      eff.get(a)! !== eff.get(b)! ? eff.get(a)! < eff.get(b)! : prio.get(a)! < prio.get(b)!
    const indeg = new Map<string, number>(order.map((id) => [id, 0]))
    for (const tos of rules.values()) for (const to of tos) indeg.set(to, (indeg.get(to) ?? 0) + 1)
    const rest = new Set(order)
    const manual: string[] = []
    while (rest.size > 0) {
      let pick: string | null = null
      for (const id of rest) if ((indeg.get(id) ?? 0) === 0 && (pick === null || before(id, pick))) pick = id
      // Ciclo (un ramal que pasa dos veces por la misma zona): como en el
      // orden automático, se corta por la que tiene menos tramos pendientes
      // de entrada, y entre esas por la de menor prioridad.
      if (pick === null) {
        for (const id of rest) {
          if (pick === null) { pick = id; continue }
          const d = (indeg.get(id) ?? 0) - (indeg.get(pick) ?? 0)
          if (d < 0 || (d === 0 && before(id, pick))) pick = id
        }
      }
      rest.delete(pick!)
      manual.push(pick!)
      for (const to of rules.get(pick!) ?? []) indeg.set(to, Math.max(0, (indeg.get(to) ?? 0) - 1))
    }
    order.splice(0, order.length, ...manual)
    // Lo pedido que no se pudo respetar: pares seguidos de la lista que quedaron al revés.
    const finalPos = new Map(order.map((id, i) => [id, i]))
    const bad = new Set<string>()
    for (let i = 1; i < wanted.length; i++) {
      if (finalPos.get(wanted[i])! < finalPos.get(wanted[i - 1])!) {
        bad.add(nodesById.get(wanted[i - 1])!.name)
        bad.add(nodesById.get(wanted[i])!.name)
      }
    }
    manualConflicts = [...bad]
  }

  order.forEach((id, row) => {
    nodesById.get(id)!.layer = row
  })

  // 8) Una sola línea por ramal. La ida y la vuelta se unen solo donde
  // comparten paradas; si entre dos paradas comunes cada sentido tiene paradas
  // distintas (la 8B: la ida por Belgrano/Bolívar/Perú…, la vuelta por
  // Moreno/Av. La Plata), quedaban dos caminos del mismo ramal y el de la
  // vuelta se dibujaba como una línea suelta de una punta a la otra. Para esos
  // ramales, las paradas se unen en el orden de las filas, sin importar de qué
  // sentido es cada una. Si el ramal ya es un solo camino, no se toca.
  {
    const groupsInEdges = new Set(edges.map((e) => e.ramalRef))
    const rebuilt: MindMapEdge[] = []
    const removed = new Set<MindMapEdge>()
    for (const g of groupsInEdges) {
      const lane = laneOfGroup.get(g)
      if (lane === undefined) continue
      const own = edges.filter((e) => e.ramalRef === g)
      // ¿Ya es un solo camino? (cada parada con a lo sumo dos vecinos, y una
      // parada menos de tramos que de paradas.)
      const degree = new Map<string, number>()
      for (const e of own) {
        degree.set(e.from, (degree.get(e.from) ?? 0) + 1)
        degree.set(e.to, (degree.get(e.to) ?? 0) + 1)
      }
      const isPath = [...degree.values()].every((d) => d <= 2) && own.length === degree.size - 1
      if (isPath) continue

      const chain = [...nodesById.values()]
        .filter((n) => n.lanes.includes(lane))
        .sort((a, b) => a.layer - b.layer)
      if (chain.length < 2) continue
      const color = own[0]?.color ?? "#7F00FF"
      // Metrobús: un tramo nuevo lo es si sus dos paradas son del Metrobús y
      // quedan dentro de un tramo de Metrobús que ya tenía el ramal (al
      // intercalar paradas de la ida y de la vuelta cambian los pares, pero el
      // corredor es el mismo).
      const metroSpans = own
        .filter((e) => e.metrobus)
        .map((e) => {
          const la = nodesById.get(e.from)!.layer
          const lb = nodesById.get(e.to)!.layer
          return [Math.min(la, lb), Math.max(la, lb)] as const
        })
      const isMetro = (a: string, b: string) => {
        const na = nodesById.get(a)!
        const nb = nodesById.get(b)!
        if (!na.metrobus || !nb.metrobus) return false
        const lo = Math.min(na.layer, nb.layer)
        const hi = Math.max(na.layer, nb.layer)
        return metroSpans.some(([s, t]) => s <= lo && t >= hi)
      }
      // Tramos "via" (sigue el trazado de otro ramal sin parar): si unían dos
      // paradas que quedan seguidas en la cadena, se conservan tal cual.
      const viaOut = new Map<string, MindMapEdge[]>()
      for (const e of own) {
        if (!e.via) continue
        if (!viaOut.has(e.from)) viaOut.set(e.from, [])
        viaOut.get(e.from)!.push(e)
      }
      const viaPath = (from: string, to: string): MindMapEdge[] | null => {
        const path: MindMapEdge[] = []
        let cur = from
        for (let guard = 0; guard < 60 && cur !== to; guard++) {
          const next = viaOut.get(cur)?.find((e) => !nodesById.get(e.to)!.lanes.includes(lane) || e.to === to)
          if (!next) return null
          path.push(next)
          cur = next.to
        }
        return cur === to && path.length > 0 ? path : null
      }
      own.forEach((e) => removed.add(e))
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i].id
        const b = chain[i + 1].id
        const via = viaPath(a, b)
        if (via) {
          rebuilt.push(...via)
          continue
        }
        rebuilt.push({ from: a, to: b, ramalRef: g, color, ...(isMetro(a, b) ? { metrobus: true } : {}) })
      }
    }
    if (removed.size > 0) {
      const kept = edges.filter((e) => !removed.has(e))
      edges.splice(0, edges.length, ...kept, ...rebuilt)
    }
  }

  // 9) Semirrápidos, otra vez y ya con cada ramal en una sola línea: un tramo
  // que saltea filas sigue la línea de otro ramal si entre esas dos filas hay
  // un camino por paradas de otros ramales, sin importar en qué sentido estén
  // cargados (el 6c solo los encuentra en el mismo sentido: el 8E, cargado de
  // Liniers a Plaza de Mayo, no seguía al 8A entre Villa Luro y Congreso; y el
  // 8D no seguía al 8A por Av. Córdoba, que es solo de su vuelta). Solo cambia
  // el dibujo: las filas ya están puestas. Respeta los lados del principal
  // (canFollow) y nunca pasa por una parada propia.
  {
    const laneOfEdge = (e: MindMapEdge) => laneOfGroup.get(e.ramalRef) ?? 0
    const drawnLane = (e: MindMapEdge) => laneOfGroup.get(e.via ?? e.ramalRef) ?? 0
    const snapshot = [...edges]
    const out: MindMapEdge[] = []
    const keys = new Set<string>()
    const push = (e: MindMapEdge) => {
      const k = `${e.from}>${e.to}@${e.ramalRef}`
      const kr = `${e.to}>${e.from}@${e.ramalRef}`
      if (keys.has(k) || keys.has(kr)) return
      keys.add(k)
      out.push(e)
    }
    for (const e of snapshot) {
      const a = nodesById.get(e.from)!
      const b = nodesById.get(e.to)!
      const lo = Math.min(a.layer, b.layer)
      const hi = Math.max(a.layer, b.layer)
      const lane = laneOfEdge(e)
      if (hi - lo <= 1) { push(e); continue }
      // Vecinos (en los dos sentidos) por tramos de otros ramales, dentro de
      // las filas que saltea el tramo y sin paradas propias en el medio.
      const inSpan = (id: string) => {
        const n = nodesById.get(id)!
        return n.layer >= lo && n.layer <= hi && (id === e.from || id === e.to || !n.lanes.includes(lane))
      }
      const nbrs = new Map<string, { to: string; o: MindMapEdge }[]>()
      for (const o of snapshot) {
        if (laneOfEdge(o) === lane || !canFollow(lane, drawnLane(o))) continue
        if (!inSpan(o.from) || !inSpan(o.to)) continue
        if (!nbrs.has(o.from)) nbrs.set(o.from, [])
        if (!nbrs.has(o.to)) nbrs.set(o.to, [])
        nbrs.get(o.from)!.push({ to: o.to, o })
        nbrs.get(o.to)!.push({ to: o.from, o })
      }
      // El camino que pasa por MÁS paradas, siempre hacia adelante en las
      // filas (no el más corto: si dos rápidos saltean las mismas paradas, el
      // más corto era el salto directo del otro rápido, y ninguno de los dos
      // seguía a los comunes; quedaban bajando aparte, caso 21G/21H).
      const [startId, endId] = a.layer <= b.layer ? [e.from, e.to] : [e.to, e.from]
      const inPath = [...nbrs.keys()].sort((x, y) => nodesById.get(x)!.layer - nodesById.get(y)!.layer)
      const best = new Map<string, number>([[startId, 0]])
      const prev = new Map<string, { from: string; o: MindMapEdge }>()
      for (const id of inPath) {
        const here = best.get(id)
        if (here === undefined) continue
        const lay = nodesById.get(id)!.layer
        for (const { to, o } of nbrs.get(id) ?? []) {
          if (nodesById.get(to)!.layer <= lay) continue
          if ((best.get(to) ?? -1) < here + 1) {
            best.set(to, here + 1)
            prev.set(to, { from: id, o })
          }
        }
      }
      const path: MindMapEdge[] = []
      if (prev.has(endId)) {
        for (let cur = endId; cur !== startId; cur = prev.get(cur)!.from) {
          const { from, o } = prev.get(cur)!
          path.unshift({
            from, to: cur, ramalRef: e.ramalRef, color: e.color, via: o.via ?? o.ramalRef,
            ...(e.metrobus && o.metrobus ? { metrobus: true } : {}),
          })
        }
        // Mismo sentido que el tramo original.
        if (startId !== e.from) {
          path.reverse()
          for (let i = 0; i < path.length; i++) path[i] = { ...path[i], from: path[i].to, to: path[i].from }
        }
      }
      if (path.length >= 2) path.forEach(push)
      else push(e)
    }
    edges.splice(0, edges.length, ...out)
  }

  return {
    ...(manualConflicts ? { manualConflicts } : {}),
    nodes: [...nodesById.values()].sort((a, b) => a.layer - b.layer),
    edges,
    lanes: groupOrder.map(({ g, lane, info }) => {
      // Nombre y color de la leyenda: los de la ida del ramal (o del primero).
      const r = ramales[info.ida ?? info.first]
      const role = roleOfGroup.get(g)
      return {
        ramalRef: g, name: r.name, color: r.color, lane,
        ...(colOfGroup.size > 0 ? { col: colOfGroup.get(g)!, ...(role ? { axis: role.axis, side: role.side } : {}) } : {}),
      }
    }),
  }
}
