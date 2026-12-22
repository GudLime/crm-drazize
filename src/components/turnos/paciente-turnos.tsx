"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SeccionPlegable } from "@/components/ui/seccion-plegable";
import { useVocabulario } from "@/components/vocabulario";
import { nombreEstado } from "@/lib/vocabulario";
import type { HistorialPaciente, TurnoDelPaciente } from "@/server/turnos/paciente";

/**
 * v11 — El paciente según sus turnos: doctor habitual, primera y última
 * consulta y el próximo turno; y debajo el historial. En el panel del chat y
 * en la página del paciente.
 */

const fmtFecha = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", year: "numeric" });
const fmtTurno = new Intl.DateTimeFormat("es-AR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

export function useHistorialPaciente(contactId: string, refreshKey = 0, activo = true) {
  const [h, setH] = useState<HistorialPaciente | null>(null);
  useEffect(() => {
    if (!activo) return;
    let vivo = true;
    void fetch(`/api/turnos/paciente/${contactId}`)
      .then((r) => (r.ok ? (r.json() as Promise<HistorialPaciente>) : null))
      .catch(() => null)
      .then((d) => vivo && setH(d));
    return () => {
      vivo = false;
    };
  }, [contactId, refreshKey, activo]);
  return h;
}

function Dato({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div className="flex justify-between gap-3 py-1 text-[13px]">
      <dt className="text-text-3">{etiqueta}</dt>
      <dd className="text-right font-medium">{valor}</dd>
    </div>
  );
}

export function DatosDelPaciente({ h }: { h: HistorialPaciente }) {
  return (
    <dl className="divide-y">
      <Dato etiqueta="Doctor habitual" valor={h.doctorHabitual ?? "—"} />
      <Dato etiqueta="Primera consulta" valor={h.primeraConsulta ? fmtFecha.format(new Date(h.primeraConsulta)) : "Todavía no vino"} />
      <Dato etiqueta="Última consulta" valor={h.ultimaConsulta ? fmtFecha.format(new Date(h.ultimaConsulta)) : "—"} />
      <Dato etiqueta="Próximo turno" valor={h.proximo ? `${fmtTurno.format(new Date(h.proximo.inicio))} · ${h.proximo.profesional}` : "Sin turno"} />
      {h.ausencias > 0 && <Dato etiqueta="Faltó" valor={h.ausencias === 1 ? "1 vez" : `${h.ausencias} veces`} />}
    </dl>
  );
}

export function ListaDeTurnos({ turnos }: { turnos: readonly TurnoDelPaciente[] }) {
  const voc = useVocabulario();
  if (!turnos.length) return <p className="text-[13px] text-text-3">Todavía no tiene turnos.</p>;
  return (
    <ul className="divide-y">
      {[...turnos].reverse().map((t) => (
        <li key={t.id} className="flex items-start justify-between gap-2 py-1.5 text-[13px]">
          <span className="min-w-0">
            <Link href={`/turnos?vista=dia&fecha=${t.inicio.slice(0, 10)}`} className="font-medium hover:underline">
              {fmtTurno.format(new Date(t.inicio))}
            </Link>
            <span className="block truncate text-text-3">
              {t.profesional} · {t.tipo}
              {t.sobreturno ? " · sobreturno" : ""}
            </span>
          </span>
          <span className="whitespace-nowrap text-[12px] text-text-2">{t.ausente ? "Ausente" : nombreEstado(voc, t.estado)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Para el panel del chat: dos secciones plegables. */
export function PacienteYTurnos({ contactId, refreshKey }: { contactId: string; refreshKey?: number }) {
  const h = useHistorialPaciente(contactId, refreshKey);
  if (!h) return null;
  const resumen = h.proximo ? `Próximo: ${fmtTurno.format(new Date(h.proximo.inicio))}` : h.turnos.length ? `${h.turnos.length} turnos` : "Sin turnos";
  return (
    <>
      <SeccionPlegable titulo="Paciente" resumen={h.doctorHabitual ?? (h.asistencias ? undefined : "Nuevo")}>
        <DatosDelPaciente h={h} />
      </SeccionPlegable>
      <SeccionPlegable titulo="Turnos" resumen={resumen}>
        <ListaDeTurnos turnos={h.turnos} />
      </SeccionPlegable>
    </>
  );
}

/** Para la página del paciente: el resumen y el historial, lado a lado. */
export function PacienteEnPagina({ contactId, tarjeta = "rounded-xl border bg-card", refreshKey }: { contactId: string; tarjeta?: string; refreshKey?: number }) {
  const h = useHistorialPaciente(contactId, refreshKey);
  if (!h) return null;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section className={`${tarjeta} p-4`}>
        <p className="kicker mb-2">Paciente</p>
        <DatosDelPaciente h={h} />
      </section>
      <section className={`${tarjeta} p-4`}>
        <p className="kicker mb-2">Historial de turnos</p>
        <ListaDeTurnos turnos={h.turnos} />
        <p className="mt-3 text-[12px] text-text-3">Esto no es una historia clínica: acá van los turnos, no los datos de salud.</p>
      </section>
    </div>
  );
}
