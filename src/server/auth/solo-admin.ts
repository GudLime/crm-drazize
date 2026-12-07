import { redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import { esAdmin, veTodo } from "@/lib/auth/roles";

/**
 * Visibilidad por rol — para las páginas que son solo del admin
 * (Configuración, Agente, Laboratorio, Pipeline): el operador vuelve a la
 * Bandeja. La API ya responde 403; esto evita una pantalla rota.
 */
export async function soloAdminEnPagina(): Promise<void> {
  const session = await getSessionOrNull();
  if (session && !esAdmin(session.role)) redirect("/inbox");
}

/** v11 — Para Configuración: entra el admin y el rol de gestión (que ve solo lo suyo). */
export async function soloGestionEnPagina(): Promise<string | null> {
  const session = await getSessionOrNull();
  if (session && !veTodo(session.role)) redirect("/inbox");
  return session?.role ?? null;
}
