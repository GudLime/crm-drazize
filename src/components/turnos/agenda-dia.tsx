"use client";

import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useVocabulario } from "@/components/vocabulario";
import { nombreEstado } from "@/lib/vocabulario";
import {
  aHora,
  colorDe,
  estiloDeTurno,
  estadoVisual,
  seVe,
  type BloqueoDia,
  type Dia,
  type ProfesionalDia,
  type Tipo,
  type TurnoDia,
} from "./agenda-comun";

/**
 * v11 — La vista Día: una columna por profesional con su horario, los huecos
 * libres, los bloqueos y los turnos en su lugar. Como en Google Calendar: un
 * clic en un turno lo abre, un clic en un hueco da un turno ahí, arrastrar un
 * turno lo mueve (con confirmación) y arrastrar desde un hueco o desde la
 * franja libre a la derecha de cada columna elige un rango para dar un turno,
 * un sobreturno o bloquear, aunque pise turnos dados.
 */

/** Píxeles por minuto: 30 px cada 15 minutos. */
const PX = 2;
const ARRASTRE_MINIMO = 6;
/** La franja de la derecha que los turnos no tapan: de ahí sale un rango aunque haya turnos. */
const MARGEN = 26;

export type PedidoNuevo = {
  profesionalId: string;
  /** Minutos del día. */
  desde: number;
  /** Con rango (arrastre): hasta dónde. Sin rango, la duración la pone el tipo. */
  hasta: number | null;
  /** Los tipos que admite el hueco tocado (vacío = cualquiera). */
  tipos: string[];
  /** El rango pisa turnos ya dados. */
  pisa: boolean;
};

type Arrastre = {
  profesionalId: string;
  y0: number;
  desde: number;
  actual: number;
  moviendo: boolean;
  /** Arrastrar un turno lo mueve; arrastrar desde otro lado elige un rango. */
  modo: "rango" | "mover";
  objetivo: { tipo: "turno"; id: string } | { tipo: "bloqueo"; id: string } | { tipo: "celda"; inicio: string } | null;
};

/** Los turnos que se pisan se reparten el ancho, como en un calendario. */
function carriles(turnos: readonly TurnoDia[]): Map<string, { carril: number; de: number }> {
  const out = new Map<string, { carril: number; de: number }>();
  const orden = [...turnos].sort((a, b) => a.desde - b.desde || b.duracionMinutos - a.duracionMinutos);
  let grupo: { id: string; carril: number }[] = [];
  let finesDeCarril: number[] = [];
  let finGrupo = -1;
  const cerrar = () => {
    for (const g of grupo) out.set(g.id, { carril: g.carril, de: finesDeCarril.length });
    grupo = [];
    finesDeCarril = [];
  };
  for (const t of orden) {
    if (t.desde >= finGrupo) {
      cerrar();
      finGrupo = -1;
    }
    let carril = finesDeCarril.findIndex((fin) => fin <= t.desde);
    if (carril === -1) {
      carril = finesDeCarril.length;
      finesDeCarril.push(0);
    }
    finesDeCarril[carril] = t.desde + t.duracionMinutos;
    finGrupo = Math.max(finGrupo, t.desde + t.duracionMinutos);
    grupo.push({ id: t.id, carril });
  }
  cerrar();
  return out;
}

/** Lo que queda fuera del horario de atención dentro de la ventana visible. */
function fueraDeHorario(atencion: readonly { desde: number; hasta: number }[], v: { desde: number; hasta: number }) {
  const huecos: { desde: number; hasta: number }[] = [];
  let cursor = v.desde;
  for (const a of [...atencion].sort((x, y) => x.desde - y.desde)) {
    if (a.desde > cursor) huecos.push({ desde: cursor, hasta: Math.min(a.desde, v.hasta) });
    cursor = Math.max(cursor, a.hasta);
  }
  if (cursor < v.hasta) huecos.push({ desde: cursor, hasta: v.hasta });
  return huecos.filter((h) => h.hasta > h.desde);
}

export function AgendaDia({
  dia,
  visibles,
  elegido,
  onTurno,
  onBloqueo,
  onNuevo,
  onMover,
}: {
  dia: Dia;
  visibles: ProfesionalDia[];
  elegido: string | null;
  onTurno: (t: TurnoDia) => void;
  onBloqueo: (b: BloqueoDia) => void;
  onNuevo: (p: PedidoNuevo) => void;
  /** v11 — Soltar un turno arrastrado en otro horario (o en la columna de otro doctor). */
  onMover?: (t: TurnoDia, desde: number, profesionalId: string) => void;
}) {
  const voc = useVocabulario();
  const v = dia.ventana;
  const alto = (v.hasta - v.desde) * PX;
  const arrastre = useRef<Arrastre | null>(null);
  const [seleccion, setSeleccion] = useState<{
    profesionalId: string;
    desde: number;
    hasta: number;
  } | null>(null);
  const [moviendo, setMoviendo] = useState<{ id: string; desde: number } | null>(null);
  const tipoPorId = new Map<string, Tipo>(dia.tipos.map((t) => [t.id, t]));

  const minutoDe = (el: HTMLElement, clientY: number) => {
    const y = clientY - el.getBoundingClientRect().top;
    const m = v.desde + Math.floor(y / PX / 15) * 15;
    return Math.min(Math.max(m, v.desde), v.hasta - 15);
  };

  function bajar(e: React.PointerEvent<HTMLDivElement>, p: ProfesionalDia) {
    if (e.button !== 0) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-turno],[data-bloqueo],[data-celda]");
    const objetivo: Arrastre["objetivo"] = el?.dataset.turno
      ? { tipo: "turno", id: el.dataset.turno }
      : el?.dataset.bloqueo
        ? { tipo: "bloqueo", id: el.dataset.bloqueo }
        : el?.dataset.celda
          ? { tipo: "celda", inicio: el.dataset.celda }
          : null;
    const desde = minutoDe(e.currentTarget, e.clientY);
    const turno = objetivo?.tipo === "turno" ? p.turnos.find((t) => t.id === objetivo.id) : undefined;
    // Solo se mueve lo que sigue abierto (Preagenda o Confirmado).
    const movible = Boolean(onMover && turno && !turno.ausente && (turno.estado === "visito" || turno.estado === "reservo"));
    arrastre.current = {
      profesionalId: p.id,
      y0: e.clientY,
      desde,
      actual: desde,
      moviendo: false,
      modo: movible ? "mover" : "rango",
      objetivo,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function mover(e: React.PointerEvent<HTMLDivElement>) {
    const a = arrastre.current;
    if (!a) return;
    if (!a.moviendo && Math.abs(e.clientY - a.y0) < ARRASTRE_MINIMO) return;
    a.moviendo = true;
    a.actual = minutoDe(e.currentTarget, e.clientY);
    if (a.modo === "mover" && a.objetivo?.tipo === "turno") {
      const t = visibles.find((x) => x.id === a.profesionalId)?.turnos.find((x) => x.id === (a.objetivo as { id: string }).id);
      if (t) setMoviendo({ id: t.id, desde: destinoDe(t, a) });
      return;
    }
    setSeleccion({
      profesionalId: a.profesionalId,
      desde: Math.min(a.desde, a.actual),
      hasta: Math.max(a.desde, a.actual) + 15,
    });
  }

  /** Adónde cae un turno arrastrado: corrido lo mismo que el puntero, dentro de la ventana. */
  function destinoDe(t: TurnoDia, a: Arrastre): number {
    const nuevo = t.desde + (a.actual - a.desde);
    return Math.min(Math.max(nuevo, v.desde), v.hasta - t.duracionMinutos);
  }

  function soltar(p: ProfesionalDia, e?: React.PointerEvent<HTMLDivElement>) {
    const a = arrastre.current;
    arrastre.current = null;
    setSeleccion(null);
    setMoviendo(null);
    if (!a) return;
    if (a.moviendo && a.modo === "mover" && a.objetivo?.tipo === "turno") {
      const id = a.objetivo.id;
      const t = p.turnos.find((x) => x.id === id);
      if (t && onMover) {
        const desde = destinoDe(t, a);
        // La columna donde se soltó: puede ser la de otro doctor.
        const destino = e
          ? document
              .elementsFromPoint(e.clientX, e.clientY)
              .map((el) => (el as HTMLElement).dataset?.profesional)
              .find(Boolean)
          : undefined;
        const profesionalId = destino ?? p.id;
        if (desde !== t.desde || profesionalId !== p.id) onMover(t, desde, profesionalId);
      }
      return;
    }
    if (a.moviendo) {
      const desde = Math.min(a.desde, a.actual);
      const hasta = Math.max(a.desde, a.actual) + 15;
      const pisa = p.turnos.some((t) => seVe(t) && !t.ausente && t.desde < hasta && desde < t.desde + t.duracionMinutos);
      onNuevo({ profesionalId: p.id, desde, hasta, tipos: [], pisa });
      return;
    }
    const o = a.objetivo;
    if (o?.tipo === "turno") {
      const t = p.turnos.find((x) => x.id === o.id);
      if (t) onTurno(t);
      return;
    }
    if (o?.tipo === "bloqueo") {
      const b = p.bloqueos.find((x) => x.id === o.id);
      if (b) onBloqueo(b);
      return;
    }
    if (o?.tipo === "celda") {
      const c = p.celdas.find((x) => x.inicio === o.inicio);
      if (c)
        onNuevo({
          profesionalId: p.id,
          desde: c.desde,
          hasta: null,
          tipos: c.tipos,
          pisa: false,
        });
      return;
    }
    onNuevo({
      profesionalId: p.id,
      desde: a.desde,
      hasta: null,
      tipos: [],
      pisa: false,
    });
  }

  const horas: number[] = [];
  for (let m = v.desde; m < v.hasta; m += 30) horas.push(m);
  const lineas = {
    backgroundImage: `repeating-linear-gradient(to bottom, var(--border) 0 1px, transparent 1px ${30 * PX}px), repeating-linear-gradient(to bottom, var(--bg-subtle) 0 1px, transparent 1px ${15 * PX}px)`,
  };

  if (!visibles.length) return null;
  return (
    <section aria-label="Turnos del día" className="overflow-x-auto rounded-xl border bg-card">
      <div
        className="grid"
        style={{
          gridTemplateColumns: `64px repeat(${visibles.length}, minmax(220px, 1fr))`,
          minWidth: visibles.length > 1 ? 560 : 300,
        }}
      >
        <div className="border-b" />
        {visibles.map((p) => (
          <div
            key={p.id}
            // v2 — Nombre y horario en una sola línea, como en el diseño.
            className="flex min-w-0 items-baseline gap-2.5 border-b border-l px-3 py-2 text-white"
            style={{ background: colorDe(p.orden) }}
          >
            <span className="shrink-0 whitespace-nowrap font-bold">{p.nombre}</span>
            <span className="min-w-0 truncate text-[12.5px] font-medium opacity-90">{p.horarioTexto}</span>
          </div>
        ))}

        <div className="relative border-r" style={{ height: alto }}>
          {horas.map((m) => (
            <span key={m} className="absolute right-2 text-[12px] tabular-nums text-text-3" style={{ top: (m - v.desde) * PX + 2 }}>
              {aHora(m)}
            </span>
          ))}
        </div>

        {visibles.map((p) => {
          const color = colorDe(p.orden);
          const turnos = p.turnos.filter(seVe);
          const lugar = carriles(turnos);
          return (
            <div
              key={p.id}
              role="grid"
              data-profesional={p.id}
              aria-label={`Agenda de ${p.nombre}`}
              className="relative cursor-pointer select-none border-l"
              style={{ height: alto, touchAction: "pan-y", ...lineas }}
              onPointerDown={(e) => bajar(e, p)}
              onPointerMove={mover}
              onPointerUp={(e) => soltar(p, e)}
              onPointerCancel={() => {
                arrastre.current = null;
                setSeleccion(null);
                setMoviendo(null);
              }}
            >
              {fueraDeHorario(p.atencion, v).map((f) => (
                <div
                  key={f.desde}
                  className="absolute inset-x-0 px-2.5 pt-1.5 text-[12.5px] font-semibold text-text-3"
                  style={{
                    top: (f.desde - v.desde) * PX,
                    height: (f.hasta - f.desde) * PX,
                    background: "var(--cal-off)",
                  }}
                >
                  {(f.hasta - f.desde) * PX >= 28 && (p.atencion.length ? "Fuera de horario" : "No atiende este día")}
                </div>
              ))}

              {p.celdas
                .filter((c) => c.libre && c.desde >= v.desde && c.desde < v.hasta)
                .map((c) => {
                  const nombres = c.tipos.map((id) => tipoPorId.get(id)?.nombre).filter(Boolean);
                  return (
                    <button
                      key={c.inicio}
                      type="button"
                      data-celda={c.inicio}
                      aria-label={`Nuevo turno a las ${aHora(c.desde)} con ${p.nombre}`}
                      onClick={(e) =>
                        e.detail === 0 &&
                        onNuevo({
                          profesionalId: p.id,
                          desde: c.desde,
                          hasta: null,
                          tipos: c.tipos,
                          pisa: false,
                        })
                      }
                      className="absolute inset-x-1 truncate rounded-lg border border-dashed bg-card px-2 text-left text-[12px] text-text-3 transition-colors hover:border-foreground hover:text-foreground"
                      style={{
                        top: (c.desde - v.desde) * PX + 2,
                        height: c.minutos * PX - 4,
                      }}
                    >
                      Libre {aHora(c.desde)}
                      {nombres.length ? ` · ${nombres.join(" o ")}` : ""}
                    </button>
                  );
                })}

              {p.bloqueos.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  data-bloqueo={b.id}
                  onClick={(e) => e.detail === 0 && onBloqueo(b)}
                  className="absolute inset-x-1 z-[1] overflow-hidden rounded-lg px-2.5 py-1.5 text-left text-[13px] text-text-2"
                  style={{
                    top: (Math.max(b.minDesde, v.desde) - v.desde) * PX + 2,
                    height: Math.max(0, (Math.min(b.minHasta, v.hasta) - Math.max(b.minDesde, v.desde)) * PX - 4),
                    background: "repeating-linear-gradient(135deg, var(--cal-off) 0 8px, var(--bg-hover) 8px 16px)",
                  }}
                >
                  <strong>Bloqueado</strong>
                  {b.motivo ? ` · ${b.motivo}` : ""}
                  {b.profesionalId === null ? " (todo el consultorio)" : ""}
                </button>
              ))}

              {turnos.map((t) => {
                const l = lugar.get(t.id) ?? { carril: 0, de: 1 };
                const ancho = 100 / l.de;
                const enMovimiento = moviendo?.id === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    data-turno={t.id}
                    onClick={(e) => e.detail === 0 && onTurno(t)}
                    className={cn(
                      "absolute z-[2] flex flex-col items-start gap-px overflow-hidden rounded-lg px-2 py-1 text-left",
                      (t.estado === "visito" || t.estado === "reservo") && !t.ausente && onMover && "cursor-grab",
                      enMovimiento && "z-[4] cursor-grabbing opacity-90 shadow-lg"
                    )}
                    style={{
                      ...estiloDeTurno(estadoVisual(t), color),
                      top: ((enMovimiento ? moviendo.desde : t.desde) - v.desde) * PX + 2,
                      height: Math.max(t.duracionMinutos * PX - 4, 22),
                      // Los turnos dejan libre la franja de la derecha (MARGEN) para arrastrar un rango encima.
                      left: `calc((100% - ${MARGEN}px) * ${(l.carril * ancho) / 100} + 4px)`,
                      width: `calc((100% - ${MARGEN}px) * ${ancho / 100} - 6px)`,
                      boxShadow: elegido === t.id ? "0 0 0 3px var(--warning)" : undefined,
                    }}
                  >
                    <span className="flex w-full justify-between gap-1.5">
                      <strong className="truncate text-[13.5px]">
                        {aHora(enMovimiento ? moviendo.desde : t.desde)} {t.nombre}
                      </strong>
                      {l.de === 1 && <span className="whitespace-nowrap text-[11.5px] font-bold">{t.ausente ? "Ausente" : nombreEstado(voc, t.estado)}</span>}
                    </span>
                    <span className="truncate text-[12.5px] opacity-85">
                      {t.tipoNombre}
                      {t.sobreturno ? " · sobreturno" : ""}
                    </span>
                  </button>
                );
              })}

              {seleccion?.profesionalId === p.id && (
                <div
                  className="pointer-events-none absolute inset-x-1 z-[3] rounded-lg px-2 py-1 text-right text-[12.5px] font-semibold"
                  style={{
                    top: (seleccion.desde - v.desde) * PX,
                    height: (seleccion.hasta - seleccion.desde) * PX,
                    background: "color-mix(in srgb, var(--accent) 22%, transparent)",
                    border: "1.5px solid var(--accent)",
                  }}
                >
                  {aHora(seleccion.desde)} a {aHora(seleccion.hasta)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
