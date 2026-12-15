/**
 * 040 — Parte un texto en tramos de texto y de liga, para pintar las URL de
 * un mensaje como enlaces (p. ej. la liga de un mapa con la dirección).
 * Solo reconoce `http(s)://` y `www.`: nunca otros esquemas, así que de un
 * mensaje del cliente no puede salir un `javascript:` clicable.
 */
export type LinkPart =
  | { type: "text"; text: string }
  | { type: "link"; text: string; href: string };

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;

// Puntuación que casi siempre cierra la frase y no la liga: «ver aquí: https://x.com/a.»
const TRAILING_PUNCT = /[.,;:!?¡¿'"»”’]+$/;

function trimUrl(raw: string): string {
  let url = raw.replace(TRAILING_PUNCT, "");
  // Un «)» final solo es de la liga si abre dentro de ella (Wikipedia, etc.).
  while (url.endsWith(")") && count(url, "(") < count(url, ")")) {
    url = url.slice(0, -1).replace(TRAILING_PUNCT, "");
  }
  return url;
}

function count(s: string, ch: string): number {
  return s.split(ch).length - 1;
}

export function splitLinks(text: string): LinkPart[] {
  const parts: LinkPart[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    const url = trimUrl(match[0]);
    // «www.» suelto, o un «https://» sin nada detrás, no es una liga.
    if (/^(?:https?:\/\/|www\.)$/i.test(url)) continue;
    if (start > last) parts.push({ type: "text", text: text.slice(last, start) });
    const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    parts.push({ type: "link", text: url, href });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ type: "text", text: text.slice(last) });
  return parts;
}

export type TextPart = { type: "text"; text: string } | { type: "phone"; text: string };

// Un número de teléfono escrito en un mensaje: de 10 a 15 dígitos, con
// espacios, guiones, puntos o paréntesis en el medio (11 3857-9239,
// +54 9 11 3857 9239). Con menos de 10 dígitos es un DNI, un precio o una
// fecha, no un teléfono con su característica.
const PHONE_RE = /\+?\(?\d[\d\s().-]{8,20}\d/g;

/** Parte un tramo de texto en texto y teléfonos. */
export function splitPhones(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(PHONE_RE)) {
    const raw = match[0];
    const digitos = raw.replace(/\D/g, "").length;
    if (digitos < 10 || digitos > 15) continue;
    const start = match.index ?? 0;
    if (start > last) parts.push({ type: "text", text: text.slice(last, start) });
    parts.push({ type: "phone", text: raw });
    last = start + raw.length;
  }
  if (last < text.length) parts.push({ type: "text", text: text.slice(last) });
  return parts;
}
