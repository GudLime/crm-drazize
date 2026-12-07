"use client";

import { ChevronLeft, Printer } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useVocabulario } from "@/components/vocabulario";
import { formatearTelefono } from "@/lib/telefono-formato";
import { nombreEstado } from "@/lib/vocabulario";
import { aHora, conMayuscula, fechaLarga, mensajeDe, seVe, type Dia } from "./agenda-comun";

/**
 * v11 — La agenda de un día en papel: una hoja por doctor con hora, paciente,
 * teléfono, tipo y estado, y una columna para marcar a mano si vino. Sin
 * `doctor`, todos (cada uno en su hoja).
 */
export function AgendaImprimible() {
  const voc = useVocabulario();
  const params = useSearchParams();
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(params.get("fecha") ?? "") ? params.get("fecha") : null;
  const doctor = params.get("doctor");
  const [dia, setDia] = useState<Dia | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      const res = await fetch(`/api/turnos/dia${fecha ? `?fecha=${fecha}` : ""}`).catch(() => null);
      if (!vivo) return;
      if (!res?.ok) {
        setError(await mensajeDe(res, "No se pudo cargar la agenda"));
        return;
      }
      setDia((await res.json()) as Dia);
    })();
    return () => {
      vivo = false;
    };
  }, [fecha]);

  if (error) return <p className="text-sm text-danger-text">{error}</p>;
  if (!dia) return <p className="text-sm text-text-3">Cargando…</p>;

  const doctores = dia.profesionales.filter((p) => p.activo && (!doctor || p.id === doctor));
  return (
    <div className="mx-auto max-w-3xl space-y-6 print:max-w-none print:space-y-0">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href={`/turnos?fecha=${dia.fecha}`} className={buttonVariants({ variant: "ghost" })}>
          <ChevronLeft className="size-4" /> Volver a la agenda
        </Link>
        <Button onClick={() => window.print()}>
          <Printer className="size-4" /> Imprimir
        </Button>
      </div>

      {doctores.map((p, i) => {
        const turnos = p.turnos.filter((t) => seVe(t) && !t.ausente).sort((a, b) => a.desde - b.desde);
        return (
          <section
            key={p.id}
            data-hoja-imprimible
            className="rounded-xl border bg-card p-5 print:break-after-page print:rounded-none print:border-0 print:bg-white print:p-0 print:text-black"
            style={i === doctores.length - 1 ? { breakAfter: "auto" } : undefined}
          >
            <header className="mb-4 flex items-baseline justify-between gap-3 border-b pb-3">
              <div>
                <h1 className="text-xl font-bold">{p.nombre}</h1>
                <p className="text-sm text-text-2 print:text-black">{conMayuscula(fechaLarga(dia.fecha))}</p>
              </div>
              <p className="text-sm text-text-2 print:text-black">
                {turnos.length === 1 ? "1 turno" : `${turnos.length} turnos`}
                {p.horarioTexto ? ` · ${p.horarioTexto}` : ""}
              </p>
            </header>
            {turnos.length === 0 ? (
              <p className="text-sm text-text-3">Sin turnos dados para este día.</p>
            ) : (
              <table className="w-full border-collapse text-[13.5px]">
                <thead>
                  <tr className="border-b text-left text-[12px] uppercase tracking-wide text-text-3 print:text-black">
                    <th className="py-1.5 pr-3 font-semibold">Hora</th>
                    <th className="py-1.5 pr-3 font-semibold">Paciente</th>
                    <th className="py-1.5 pr-3 font-semibold">Teléfono</th>
                    <th className="py-1.5 pr-3 font-semibold">Consulta</th>
                    <th className="py-1.5 pr-3 font-semibold">Estado</th>
                    <th className="w-14 py-1.5 font-semibold">Vino</th>
                  </tr>
                </thead>
                <tbody>
                  {turnos.map((t) => (
                    <tr key={t.id} className="break-inside-avoid border-b align-top">
                      <td className="py-2 pr-3 font-semibold tabular-nums">{aHora(t.desde)}</td>
                      <td className="py-2 pr-3">
                        {t.nombre}
                        {t.notas ? <span className="block text-[12px] text-text-3 print:text-black">{t.notas}</span> : null}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{t.telefono ? formatearTelefono(t.telefono) : "—"}</td>
                      <td className="py-2 pr-3">
                        {t.tipoNombre}
                        {t.sobreturno ? " (sobreturno)" : ""}
                      </td>
                      <td className="py-2 pr-3">{nombreEstado(voc, t.estado)}</td>
                      <td className="py-2">
                        <span className="inline-block size-4 rounded-sm border border-current" aria-hidden />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
    </div>
  );
}
