import { apiError, withAuth } from "@/lib/api";
import { veTodo } from "@/lib/auth/roles";
import type { InicioDto } from "@/lib/inicio";
import {
  contadoresDeInicio,
  derivadasSinTomar,
  etapasDelUsuario,
  widgetDeTareas,
  leadsCalientes,
  nuevasParaVos,
  tuDia,
  tuSemana,
  ventanasPorCerrar,
  visitasDeHoy,
} from "@/server/inicio";
import { listarResponsables, nombreDelAgente } from "@/server/responsables";
import { vocabulario } from "@/server/vocabulario";

export const dynamic = "force-dynamic";

/**
 * Inicio del vendedor: los contadores de quien mira (`?usuario=me`, por
 * defecto). Un admin puede pedir los de otra persona del equipo (`?usuario=<id>`).
 */
export const GET = withAuth(async (session, req: Request) => {
  const org = session.organizationId;
  const admin = veTodo(session.role);
  const pedido = new URL(req.url).searchParams.get("usuario");
  const userId = !pedido || pedido === "me" ? session.userId : pedido;
  if (userId !== session.userId && !admin) {
    return apiError(403, "forbidden", "Solo un admin puede ver el Inicio de otra persona");
  }
  const equipo = await listarResponsables(org);
  const persona = equipo.find((m) => m.userId === userId);
  if (!persona) return apiError(404, "not_found", "Esa persona no es del equipo");
  // Cambios 23/11 — El mini dashboard y el widget, solo si el Inicio de este cliente los usa.
  const bloques = (await vocabulario()).inicio.bloques;
  const [contadores, agente, derivadas, dia, nuevas, calientes, visitas, ventanas, semana, etapas, widget] = await Promise.all([
    contadoresDeInicio(org, userId),
    nombreDelAgente(org),
    derivadasSinTomar(org),
    tuDia(org, userId),
    nuevasParaVos(org, userId),
    leadsCalientes(org, userId),
    visitasDeHoy(org, userId),
    ventanasPorCerrar(org, userId),
    tuSemana(org, userId),
    bloques?.includes("etapas") ? etapasDelUsuario(org, userId) : Promise.resolve(undefined),
    bloques?.includes("tareas") ? widgetDeTareas(org, userId) : Promise.resolve(undefined),
  ]);
  const dto: InicioDto = {
    usuario: { id: userId, nombre: persona.nombre },
    agente,
    admin,
    contadores,
    derivadas,
    tuDia: dia,
    nuevas,
    calientes,
    visitas,
    ventanas,
    semana,
    sesion: session.userId,
    equipo: admin ? equipo : [],
    etapas,
    widget: widget?.items,
    hoy: widget?.hoy,
  };
  return Response.json(dto);
});
