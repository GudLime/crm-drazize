"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAvisoGuardado } from "@/components/ui/aviso-guardado";
import { useVocabulario } from "@/components/vocabulario";
import { VentanaMotivoCierre } from "@/components/ventas/ventana-motivo-cierre";
import { cn } from "@/lib/utils";
import { nombreEstado } from "@/lib/vocabulario";
import type { EstadoOportunidad } from "@/lib/ventas";
import type { OportunidadDto } from "@/server/ventas";

/**
 * v11 — Turnos: una columna por etapa abierta (Recibido, Conoce información,
 * Preagenda, Confirmado) y pestañas con los cerrados (Asiste, Cancela, No
 * calificado). Cada tarjeta lleva a lo que sigue: el chat, confirmar el turno
 * o verlo en la agenda; y se puede pasar a No calificado con su motivo.
 */

type TurnoAbierto = {
  turnoId: string;
  oportunidadId: string;
  contactId: string;
  conversationId: string | null;
  inicio: string;
  profesional: string;
  tipo: string;
  estado: string;
  porLaIa: boolean;
};

const AYUDA: Partial<Record<EstadoOportunidad, string>> = {
  recibido: "Escribió o llamó y todavía no recibió la información.",
  conoce_informacion: "Ya le dieron la información que pidió.",
  visito: "Tiene día, horario y doctor. Falta confirmar el turno.",
  reservo: "Tiene el turno confirmado. Se cierra cuando asiste o cancela.",
};

const fmtTurno = new Intl.DateTimeFormat("es-AR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const fmtFecha = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit" });

function hace(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "ayer" : `${d} días`;
}

const CHIP: Partial<Record<EstadoOportunidad, string>> = {
  compro: "bg-success-tint text-success-text",
  perdido: "bg-warning-tint text-warning-text",
  no_calificado: "bg-subtle text-text-2",
};

export function TableroTurnos() {
  const voc = useVocabulario();
  const avisar = useAvisoGuardado();
  const [abiertas, setAbiertas] = useState<OportunidadDto[] | null>(null);
  const [cerradas, setCerradas] = useState<OportunidadDto[] | null>(null);
  const [turnos, setTurnos] = useState<TurnoAbierto[]>([]);
  const [pestana, setPestana] = useState<"abiertas" | EstadoOportunidad>("abiertas");
  const [descartando, setDescartando] = useState<OportunidadDto | null>(null);
  const [enviando, setEnviando] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const [ra, rc, rt] = await Promise.all([
      fetch("/api/oportunidades?situacion=abiertas").catch(() => null),
      fetch("/api/oportunidades?situacion=cerradas").catch(() => null),
      fetch("/api/turnos/abiertos").catch(() => null),
    ]);
    if (ra?.ok) setAbiertas(((await ra.json()) as { oportunidades: OportunidadDto[] }).oportunidades);
    if (rc?.ok) setCerradas(((await rc.json()) as { oportunidades: OportunidadDto[] }).oportunidades);
    if (rt?.ok) setTurnos(((await rt.json()) as { turnos: TurnoAbierto[] }).turnos);
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const turnoDe = useMemo(() => new Map(turnos.map((t) => [t.oportunidadId, t])), [turnos]);
  const columnas = voc.abiertosLista;
  const cierres = (["compro", "perdido", "no_calificado"] as const).filter((e) => voc.cierres.includes(e));

  async function confirmar(t: TurnoAbierto, nombre: string) {
    setEnviando(t.turnoId);
    const res = await fetch(`/api/turnos/${t.turnoId}/estado`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion: "confirmar" }),
    }).catch(() => null);
    setEnviando(null);
    if (!res?.ok) {
      avisar("No se pudo confirmar el turno", "error");
      return;
    }
    avisar(`${nombre}: ${nombreEstado(voc, "reservo").toLowerCase()}`);
    await cargar();
  }

  async function descartar(o: OportunidadDto, motivo: string | null): Promise<boolean> {
    const res = await fetch(`/api/oportunidades/${o.id}/estado`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ estado: "no_calificado", motivoCierre: motivo }),
    }).catch(() => null);
    if (!res?.ok) {
      avisar("No se pudo cerrar", "error");
      return false;
    }
    avisar(`${o.contactoNombre ?? o.nombre}: ${nombreEstado(voc, "no_calificado").toLowerCase()}`);
    setDescartando(null);
    await cargar();
    return true;
  }

  if (!abiertas) return <p className="text-sm text-text-3">Cargando…</p>;

  const contar = (e: EstadoOportunidad) => (cerradas ?? []).filter((o) => o.estado === e).length;
  const tabs: { id: "abiertas" | EstadoOportunidad; label: string; n: number }[] = [
    { id: "abiertas", label: "Abiertos", n: abiertas.length },
    ...cierres.map((e) => ({ id: e, label: nombreEstado(voc, e), n: contar(e) })),
  ];

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Qué turnos ver" className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={pestana === t.id}
            onClick={() => setPestana(t.id)}
            className={cn(
              "flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13.5px] font-medium transition-colors",
              pestana === t.id ? "border-foreground bg-foreground text-background" : "bg-card hover:bg-accent"
            )}
          >
            {t.label} <strong>{t.n}</strong>
          </button>
        ))}
      </div>

      {pestana === "abiertas" ? (
        <div className="grid items-start gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr))]">
          {columnas.map((estado) => {
            const items = abiertas
              .filter((o) => o.estado === estado)
              .sort((a, b) => {
                const ta = turnoDe.get(a.id)?.inicio;
                const tb = turnoDe.get(b.id)?.inicio;
                if (ta && tb) return ta.localeCompare(tb);
                return b.ultimaInteraccion.localeCompare(a.ultimaInteraccion);
              });
            return (
              <section key={estado} aria-label={nombreEstado(voc, estado)} className="flex flex-col gap-2.5 rounded-xl bg-subtle p-3">
                <div className="flex items-center justify-between px-1">
                  <strong>{nombreEstado(voc, estado)}</strong>
                  <span className="font-bold text-text-2">{items.length}</span>
                </div>
                {AYUDA[estado] && <p className="px-1 text-[12.5px] leading-snug text-text-3">{AYUDA[estado]}</p>}
                {items.length === 0 && <p className="px-1 text-[13px] text-text-3">Nadie en esta etapa.</p>}
                {items.map((o) => {
                  const t = turnoDe.get(o.id);
                  const nombre = o.contactoNombre ?? o.nombre;
                  return (
                    <article key={o.id} className="flex flex-col gap-2 rounded-xl border bg-card p-3">
                      <div className="flex justify-between gap-2">
                        {o.contactId ? (
                          <Link href={`/contacts/${o.contactId}`} className="font-semibold hover:underline">
                            {nombre}
                          </Link>
                        ) : (
                          <strong className="font-semibold">{nombre}</strong>
                        )}
                        <span className="whitespace-nowrap text-[12.5px] text-text-3">{t ? fmtTurno.format(new Date(t.inicio)) : hace(o.ultimaInteraccion)}</span>
                      </div>
                      {t && (
                        <span className="text-[13px] text-text-2">
                          {t.profesional} · {t.tipo}
                          {t.porLaIa && estado === "visito" ? " · lo dio la IA" : ""}
                        </span>
                      )}
                      {o.origen && <span className="text-[12.5px] text-text-3">{o.origen}</span>}
                      <div className="flex flex-wrap gap-1.5">
                        {estado === "visito" && t ? (
                          <Button size="sm" onClick={() => void confirmar(t, nombre)} disabled={enviando === t.turnoId}>
                            Confirmar turno
                          </Button>
                        ) : estado === "reservo" && t ? (
                          <Link href={`/turnos?vista=dia&fecha=${t.inicio.slice(0, 10)}`} className={buttonVariants({ size: "sm" })}>
                            Ver en la agenda
                          </Link>
                        ) : o.contactId ? (
                          <Link href={`/inbox?contact=${o.contactId}`} className={buttonVariants({ size: "sm" })}>
                            Ver el chat
                          </Link>
                        ) : null}
                        {/* Confirmado se cierra en la agenda (Asiste o Cancela). */}
                        {estado !== "reservo" && voc.cierres.includes("no_calificado") && (
                          <Button size="sm" variant="outline" onClick={() => setDescartando(o)}>
                            {nombreEstado(voc, "no_calificado")}
                          </Button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </section>
            );
          })}
        </div>
      ) : (
        <section className="rounded-xl border bg-card">
          {(cerradas ?? []).filter((o) => o.estado === pestana).length === 0 ? (
            <p className="p-4 text-sm text-text-3">Todavía no hay ninguno.</p>
          ) : (
            <ul className="divide-y">
              {(cerradas ?? [])
                .filter((o) => o.estado === pestana)
                .sort((a, b) => b.ultimaInteraccion.localeCompare(a.ultimaInteraccion))
                .map((o) => (
                  <li key={o.id} className="grid grid-cols-[1.4fr_auto_1.6fr_auto] items-center gap-3 px-4 py-2.5 text-[14px]">
                    {o.contactId ? (
                      <Link href={`/contacts/${o.contactId}`} className="truncate font-semibold hover:underline">
                        {o.contactoNombre ?? o.nombre}
                      </Link>
                    ) : (
                      <strong className="truncate font-semibold">{o.contactoNombre ?? o.nombre}</strong>
                    )}
                    <Badge className={cn("font-bold", CHIP[o.estado])}>{nombreEstado(voc, o.estado)}</Badge>
                    <span className="truncate text-text-2">{o.motivoCierre ?? o.origen ?? ""}</span>
                    <span className="text-text-3 tabular-nums">{fmtFecha.format(new Date(o.ultimaInteraccion))}</span>
                  </li>
                ))}
            </ul>
          )}
        </section>
      )}

      {descartando && (
        <VentanaMotivoCierre
          cierre={nombreEstado(voc, "no_calificado")}
          motivos={voc.motivos}
          obligatorio
          onConfirmar={(m) => descartar(descartando, m)}
          onCerrar={() => setDescartando(null)}
        />
      )}
    </div>
  );
}
