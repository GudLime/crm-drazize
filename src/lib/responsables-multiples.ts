/**
 * v10 — Un responsable principal y uno o más secundarios. El principal recibe
 * las tareas y suma en Resultados; los secundarios supervisan (ven la
 * oportunidad y su chat). El agente de IA no se combina con personas.
 *
 * PURO: la lógica del desplegable (clic suma o quita; Cmd/Ctrl + clic marca
 * el principal). Se prueba en tests/unit/responsables-multiples.test.ts.
 */

export const AGENTE = "ia";

export type Responsables = { principal: string | null; secundarios: string[] };

/** Todas las personas a cargo, el principal primero. */
export function personasACargo(r: Responsables): string[] {
  return r.principal && r.principal !== AGENTE ? [r.principal, ...r.secundarios] : [];
}

/**
 * Lo que queda al tocar a alguien en el desplegable.
 * - Agente: queda solo el agente (o nadie si ya estaba).
 * - Clic en una persona: la suma (si no hay principal, queda de principal) o
 *   la quita (si era el principal, sube el primer secundario).
 * - Cmd/Ctrl + clic: queda de principal; el anterior pasa a secundario.
 */
export function tocar(r: Responsables, userId: string, comoPrincipal: boolean): Responsables {
  if (userId === AGENTE) {
    return r.principal === AGENTE ? { principal: null, secundarios: [] } : { principal: AGENTE, secundarios: [] };
  }
  const personas = personasACargo(r);
  if (comoPrincipal) {
    return { principal: userId, secundarios: personas.filter((p) => p !== userId) };
  }
  if (personas.includes(userId)) {
    const quedan = personas.filter((p) => p !== userId);
    return { principal: quedan[0] ?? null, secundarios: quedan.slice(1) };
  }
  if (!personas.length) return { principal: userId, secundarios: [] };
  return { principal: personas[0]!, secundarios: [...personas.slice(1), userId] };
}
