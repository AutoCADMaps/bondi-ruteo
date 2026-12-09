// ARCHIVO COPIADO DEL SITIO por scripts/sync-site-mindmap.mjs: no editar acá,
// editar el original en Página web 2 (se pisa en cada npm run dev).
// Excepción: 204 y 228 tienen varias líneas reales distintas cargadas con
// el mismo número base (204A/204B, 228CE/228A/228B/228F) — si les sacamos
// la letra quedan indistinguibles entre sí en el badge, así que para estas
// dos se muestra el ref completo.
const REF_LABEL_EXCEPTIONS = new Set(["204", "228"])

// Para mostrar en pantalla: el "ref" real puede traer un sufijo de letras
// (código de partido como 504MER, o de empresa/ramal como 228CE, 239EVGSJ,
// 585Q) que sirve para distinguir internamente líneas con el mismo número,
// pero no aporta nada visualmente — el usuario solo quiere ver el número.
// No se usa para lógica (matching, alertas, API): solo para el badge.
//
// Dos líneas fusionadas se separaban con "/" (ej. "463/443"), pero ese
// carácter no es válido en nombres de archivo de Windows, así que ahora se
// cargan con "-" (ej. "463-443"). Acá se acepta cualquiera de los dos como
// separador de fusión, pero siempre se normaliza el resultado a "/" — el
// resto de este archivo (el badge que apila los números, alertaPath, el
// miniLabel) sigue buscando "/" sin enterarse del cambio.
export function formatRefLabel(ref: string): string {
  return ref.split(/[/-]/).map(part => {
    // EST tiene el mismo problema que 504MER/228CE pero con base de letras
    // en vez de número: ESTMESA (empresa MESA) y ESTE (Expreso) son dos
    // líneas reales distintas, ambas se muestran como "EST".
    if (/^EST[A-Za-zÑñ]+$/.test(part)) return "EST"
    const base = part.match(/^\d+/)?.[0]
    // Sin número al principio (OE, SUR, NOR, EST...) no hay nada que
    // recortar — de lo contrario el reemplazo de letras al final se come
    // el ref entero y lo deja vacío.
    if (!base) return part
    if (REF_LABEL_EXCEPTIONS.has(base)) return part
    return part.replace(/[A-Za-zÑñ]+$/, "")
  }).join("/")
}
