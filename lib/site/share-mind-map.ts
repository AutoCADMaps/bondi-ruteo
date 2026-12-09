"use client"

// ARCHIVO COPIADO DEL SITIO por scripts/sync-site-mindmap.mjs: no editar acá,
// editar el original en Página web 2 (se pisa en cada npm run dev).
// Exportación del mapa esquemático como imagen (PNG) para compartir por
// WhatsApp, redes o descargar. Se arma a partir del propio <svg> del
// esquema, pero como una imagen sola ya no tiene acceso a los estilos de la
// página (variables de color, tipografía), hay que dejarlo autosuficiente:
// colores fijos sobre fondo oscuro, logo del Metrobús incrustado, una
// cabecera con la línea y el sitio al pie.

const BG = "#171717"
const TEXT = "#f5f5f5"
const MUTED = "#a1a1aa"
const BRAND = "#7F00FF"
const BRAND_LIGHT = "#c4b5fd"
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"

const MARGIN = 20
const HEADER_H = 62
const FOOTER_H = 38
const MIN_WIDTH = 340
// Logo de Bondi Maps, en la esquina superior derecha.
const LOGO_SIZE = 40
const LOGO_TOP = 14
// Con 2x se ve nítida en pantallas de celular sin pasarse de peso.
const SCALE = 2

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string))

async function toDataUri(url: string): Promise<string> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`No se pudo leer ${url}`)
  const blob = await res.blob()
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

// `label`: cómo se llama la línea en pantalla (ej. "100").
export async function buildMindMapPng(svg: SVGSVGElement, label: string): Promise<Blob> {
  const w = Number(svg.getAttribute("width")) || svg.getBoundingClientRect().width
  const h = Number(svg.getAttribute("height")) || svg.getBoundingClientRect().height

  const clone = svg.cloneNode(true) as SVGSVGElement
  // El fondo de la fila al pasar el mouse depende de una regla CSS de la
  // página; sin ella quedaría negro y taparía todo.
  clone.querySelectorAll(".mm-row-bg").forEach((n) => n.remove())
  clone.removeAttribute("style")
  clone.setAttribute("x", String(MARGIN))
  clone.setAttribute("y", String(HEADER_H))

  let inner = new XMLSerializer().serializeToString(clone)
  // Variables de color de la página -> colores fijos. Primero las más
  // específicas (--sidebar-foreground antes que --sidebar).
  inner = inner
    .replace(/var\(--sidebar-foreground[^)]*\)/g, TEXT)
    .replace(/var\(--primary[^)]*\)/g, BRAND_LIGHT)
    .replace(/var\(--sidebar[^)]*\)/g, BG)
    .replace(/var\(--[a-z-]+,\s*([^)]+)\)/g, "$1")
  if (inner.includes("/metrobus.png")) {
    const logo = await toDataUri("/metrobus.png")
    inner = inner.split("/metrobus.png").join(logo)
  }

  const totalW = Math.max(w + MARGIN * 2, MIN_WIDTH)
  const totalH = HEADER_H + h + FOOTER_H
  const logo = await toDataUri("/bondi-maps-logo.png")
  const outer =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}" font-family="${esc(FONT)}">` +
    `<rect width="${totalW}" height="${totalH}" fill="${BG}"/>` +
    `<rect width="${totalW}" height="4" fill="${BRAND}"/>` +
    `<text x="${MARGIN}" y="38" font-size="20" font-weight="700" fill="${TEXT}">Línea ${esc(label)}</text>` +
    `<text x="${MARGIN}" y="55" font-size="12" fill="${MUTED}">Mapa esquemático</text>` +
    `<image href="${logo}" x="${totalW - MARGIN - LOGO_SIZE}" y="${LOGO_TOP}" width="${LOGO_SIZE}" height="${LOGO_SIZE}"/>` +
    inner +
    `<text x="${MARGIN}" y="${totalH - 14}" font-size="12" font-weight="600" fill="${BRAND_LIGHT}">bondimaps.com.ar</text>` +
    `</svg>`

  const img = new Image()
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(outer)
  await img.decode()

  const canvas = document.createElement("canvas")
  canvas.width = Math.round(totalW * SCALE)
  canvas.height = Math.round(totalH * SCALE)
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("Sin canvas")
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo generar la imagen"))), "image/png")
  })
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export type ShareResult = "shared" | "downloaded" | "cancelled"

// En el celular (y donde el navegador lo permite) abre el menú de compartir del
// sistema con la imagen adjunta: WhatsApp, Telegram, X, etc. Si no se puede,
// se descarga el archivo.
export async function shareImage(blob: Blob, fileName: string, text: string): Promise<ShareResult> {
  const file = new File([blob], fileName, { type: "image/png" })
  if (typeof navigator.share === "function" && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text })
      return "shared"
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return "cancelled"
      // Otro error: se cae a la descarga.
    }
  }
  downloadBlob(blob, fileName)
  return "downloaded"
}
