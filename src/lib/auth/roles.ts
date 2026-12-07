/**
 * Quién puede CONFIGURAR la instancia: conectar el número, pegar la llave de
 * IA, escribir el agente, encenderlo. En la raíz son dos roles: el `owner`
 * que crea la organización en el primer registro y el `admin` que Better Auth
 * conoce (hoy nadie lo asigna, pero es un rol de configuración y no de
 * operación). Un `member` del equipo atiende la Bandeja: no puede hacer
 * ninguno de los pasos de la guía de inicio, así que no se le enseña.
 *
 * Vive en `lib/` porque lo consultan los dos lados: el menú (cliente) y la
 * redirección de la raíz (servidor).
 */
export function canConfigure(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Visibilidad por rol: el admin (`owner` o `admin`) ve y edita todo; el
 * operador (`member`) ve solo lo que tiene asignado — sus oportunidades, los
 * chats y contactos de esas oportunidades, sus tareas y sus Resultados — y,
 * de todos, solo en lectura: las visitas (Agenda y tareas de tipo Visita) y
 * los edificios. Ver `server/acceso.ts`.
 */
export function esAdmin(role: string | null | undefined): boolean {
  return canConfigure(role);
}

/**
 * v11 — El rol «gestion»: el equipo de un negocio que ve y opera TODO (todos
 * los chats, contactos y oportunidades, la agenda, Resultados) y prende o
 * apaga la IA, pero no configura la instancia: ni el agente ni el
 * Laboratorio, ni la llave de IA, el número, la marca o el equipo. En
 * Ajustes ve solo lo operativo (`AJUSTES_DE_GESTION`). Lo crea el owner.
 */
export const ROL_GESTION = "gestion";

/** Los roles que el owner puede dar al crear o cambiar una cuenta. */
export const ROLES_ASIGNABLES = [
  { rol: "member", nombre: "Miembro", detalle: "Ve lo que tiene asignado." },
  { rol: ROL_GESTION, nombre: "Gestión", detalle: "Ve y gestiona todo. No configura el agente ni las conexiones." },
] as const;

export function nombreDeRol(role: string | null | undefined): string {
  if (role === "owner") return "Propietario";
  if (role === "admin") return "Administrador";
  if (role === ROL_GESTION) return "Gestión";
  return "Miembro";
}

/** v11 — Ve todo (no solo lo asignado): quien configura y el rol de gestión. */
export function veTodo(role: string | null | undefined): boolean {
  return canConfigure(role) || role === ROL_GESTION;
}

/** v11 — Las secciones de Ajustes que el rol de gestión ve y edita. */
export const AJUSTES_DE_GESTION = [
  "/settings/turnos",
  "/settings/quick-replies",
  "/settings/templates",
  "/settings/origenes",
  "/settings/appearance",
] as const;

/** v11 — ¿Puede entrar a esta sección de Ajustes? */
export function puedeVerAjuste(role: string | null | undefined, href: string): boolean {
  if (canConfigure(role)) return true;
  return role === ROL_GESTION && (AJUSTES_DE_GESTION as readonly string[]).includes(href);
}
