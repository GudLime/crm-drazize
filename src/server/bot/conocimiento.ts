import { conMemoria } from "@/lib/memoria-agente";
import { textoPlantillasParaAgente } from "@/lib/plantillas-agente";
import { plantillasDelAgente } from "@/server/quick-replies";
import { memoriaViejaReemplazada, textoDeObjetosParaAgente } from "@/server/motor/agente";
import { memoriaDeEdificios } from "@/server/ventas";
import { enZona } from "@/lib/reservas";
import { textoDeReservasParaAgente } from "@/lib/reservas-agente";
import { getBranding } from "@/server/branding";
import { reservasEnabled } from "@/server/reservas/flag";
import { leerConfiguracion } from "@/server/reservas/servicio";
import { addDaysISO, dayIsoInTz } from "@/lib/time/slots";
import { textoDeTurnosParaAgente } from "@/lib/turnos";
import { turnosEnabled } from "@/server/turnos/flag";
import { leerConfiguracion as leerConsultorio, listarBloqueos } from "@/server/turnos/servicio";

/** 071 — Los datos del restaurante de Ajustes → Reservas, si el módulo está encendido. */
async function datosDelRestaurante(organizationId: string): Promise<string> {
  if (!reservasEnabled()) return "";
  const [config, branding] = await Promise.all([leerConfiguracion(organizationId), getBranding(organizationId)]);
  return textoDeReservasParaAgente({
    nombre: branding.name,
    ajustes: config.ajustes,
    horarios: config.horarios,
    cierres: config.cierres,
    hoy: enZona(new Date(), config.ajustes.zonaHoraria).fecha,
  });
}

/** 072 — Los datos del consultorio de Ajustes → Turnos, si el módulo está encendido. */
async function datosDelConsultorio(organizationId: string): Promise<string> {
  if (!turnosEnabled()) return "";
  const [config, branding] = await Promise.all([leerConsultorio(organizationId), getBranding(organizationId)]);
  const zona = config.ajustes.zonaHoraria;
  const ahora = new Date();
  const hasta = new Date(ahora.getTime() + (config.ajustes.anticipacionDias + 1) * 86_400_000);
  const bloqueos = await listarBloqueos(organizationId, ahora, hasta);
  const nombre = new Map(config.profesionales.map((p) => [p.id, p.nombre]));
  return textoDeTurnosParaAgente({
    nombre: branding.name,
    ajustes: config.ajustes,
    profesionales: config.profesionales,
    tipos: config.tipos,
    // Solo los bloqueos de al menos un día entero: los de un rato ya los resuelve la disponibilidad.
    ausencias: bloqueos
      .filter((b) => Date.parse(b.hasta) - Date.parse(b.desde) >= 20 * 3_600_000)
      .map((b) => ({
        profesional: b.profesionalId ? (nombre.get(b.profesionalId) ?? null) : null,
        desdeFecha: dayIsoInTz(new Date(b.desde), zona),
        // El fin es exclusivo: el último día es el anterior al instante de fin.
        hastaFecha: dayIsoInTz(new Date(Date.parse(b.hasta) - 1), zona),
        motivo: b.motivo,
      }))
      .filter((a) => a.hastaFecha >= a.desdeFecha && a.desdeFecha <= addDaysISO(dayIsoInTz(ahora, zona), config.ajustes.anticipacionDias)),
  });
}

/**
 * Lo que el agente lee además de su base de conocimiento: la memoria de
 * edificios de antes (WAR) y los objetos del motor visibles para él. Un solo
 * lugar para el perfil del cerebro, el juez del Laboratorio y la vista previa
 * del administrador: los tres ven exactamente lo mismo.
 *
 * Cuando Edificio pasa al motor y se prende para el agente, la memoria vieja
 * se apaga sola (no se manda dos veces).
 */
export type Conocimiento = {
  texto: string;
  memoriaVieja: string;
  motor: string;
};

export async function conocimientoDelAgente(
  organizationId: string,
  kbRenderizado: string,
  opciones: { simular?: string[] } = {}
): Promise<Conocimiento> {
  const [reemplazada, motor, restaurante, consultorio, plantillas] = await Promise.all([
    memoriaViejaReemplazada(organizationId, opciones),
    textoDeObjetosParaAgente(organizationId, opciones),
    datosDelRestaurante(organizationId),
    datosDelConsultorio(organizationId),
    // v7 — Las plantillas marcadas para el agente.
    plantillasDelAgente(organizationId)
      .then(textoPlantillasParaAgente)
      .catch(() => ""),
  ]);
  const memoriaVieja = reemplazada ? "" : await memoriaDeEdificios(organizationId);
  return {
    texto: conMemoria(conMemoria(conMemoria(conMemoria(conMemoria(kbRenderizado, memoriaVieja), motor), restaurante), consultorio), plantillas),
    memoriaVieja,
    motor,
  };
}
