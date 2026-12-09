"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { aHora, colorDe, seVe, type Dia, type TurnoDia } from "@/components/turnos/agenda-comun";
import { Button } from "@/components/ui/button";
import { useAvisoGuardado } from "@/components/ui/aviso-guardado";
import { useVocabulario } from "@/components/vocabulario";
import { cn } from "@/lib/utils";
import { nombreEstado } from "@/lib/vocabulario";

/**
 * v2 — Hoy, columna derecha: los turnos del día de los dos doctores juntos.
 * Arriba los que ya empezaron, debajo los que faltan; cada uno con Asistió y
 * Ausente mientras siga abierto.
 */

type Fila = TurnoDia & { doctor: string; color: string };

const ABIERTOS = new Set(["visito", "reservo"]);

export function TurnosDeHoy({ rev, onCambio }: { rev: number; onCambio: () => void }) {
  const voc = useVocabulario();
  const avisar = useAvisoGuardado();
  const [dia, setDia] = useState<Dia | null>(null);
  const [error, setError] = useState(false);
  const [enviando, setEnviando] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const res = await fetch("/api/turnos/dia").catch(() => null);
    if (!res?.ok) {
      setError(true);
      return;
    }
    setError(false);
    setDia((await res.json()) as Dia);
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar, rev]);

  async function marcar(t: Fila, accion: "asistio" | "ausente" | "deshacer") {
    setEnviando(t.id);
    const res = await fetch(`/api/turnos/${t.id}/estado`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion }),
    }).catch(() => null);
    setEnviando(null);
    if (!res?.ok) {
      avisar("No se pudo guardar", "error");
      return;
    }
    avisar(`${t.nombre}: ${accion === "asistio" ? "asistió" : accion === "ausente" ? "ausente" : "vuelve a confirmado"}`);
    onCambio();
  }

  if (error) return <p className="text-sm text-danger-text">No se pudieron cargar los turnos de hoy.</p>;
  if (!dia) return <p className="text-sm text-text-3">Cargando…</p>;

  const filas: Fila[] = dia.profesionales
    .flatMap((p) => p.turnos.filter(seVe).map((t) => ({ ...t, doctor: p.nombre, color: colorDe(p.orden) })))
    .sort((a, b) => a.desde - b.desde || a.doctor.localeCompare(b.doctor));
  const ahora = Date.now();
  const pasados = filas.filter((t) => new Date(t.inicio).getTime() <= ahora);
  const proximos = filas.filter((t) => new Date(t.inicio).getTime() > ahora);

  if (!filas.length) return <p className="text-sm text-text-3">Hoy no hay turnos dados.</p>;

  const grupo = (titulo: string, lista: Fila[]) =>
    lista.length > 0 && (
      <div>
        <p className="kicker mb-1">
          {titulo} · {lista.length}
        </p>
        <ul className="divide-y">
          {lista.map((t) => {
            const abierto = !t.ausente && ABIERTOS.has(t.estado);
            return (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="flex min-w-0 items-center gap-3">
                  <strong className="w-12 shrink-0 tabular-nums">{aHora(t.desde)}</strong>
                  <span className="min-w-0">
                    <Link href={`/contacts/${t.contactId}`} className="block truncate font-semibold hover:underline">
                      {t.nombre}
                    </Link>
                    <span className="flex items-center gap-1.5 truncate text-[12.5px] text-text-3">
                      <span className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: t.color }} aria-hidden />
                      {t.doctor} · {t.tipoNombre}
                      {t.sobreturno ? " · sobreturno" : ""}
                    </span>
                  </span>
                </div>
                {abierto ? (
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      className="bg-success text-white hover:bg-success/90"
                      onClick={() => void marcar(t, "asistio")}
                      disabled={enviando === t.id}
                    >
                      Asistió
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void marcar(t, "ausente")} disabled={enviando === t.id}>
                      Ausente
                    </Button>
                  </div>
                ) : (
                  <span className="flex items-center gap-2">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[12px] font-semibold",
                        t.ausente ? "bg-warning-tint text-warning-text" : "bg-success-tint text-success-text"
                      )}
                    >
                      {t.ausente ? "Ausente" : nombreEstado(voc, t.estado)}
                    </span>
                    {(t.ausente || t.estado === "compro") && (
                      <button
                        type="button"
                        className="text-[12px] text-text-3 underline-offset-2 hover:underline"
                        onClick={() => void marcar(t, "deshacer")}
                        disabled={enviando === t.id}
                      >
                        Deshacer
                      </button>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    );

  return (
    <div className="space-y-4">
      {grupo("Ya pasaron", pasados)}
      {grupo("Faltan hoy", proximos)}
    </div>
  );
}
