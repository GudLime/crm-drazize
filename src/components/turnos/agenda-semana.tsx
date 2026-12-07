"use client";

import { aHora, apellido, colorDe, diaCorto, PREAGENDA, type Semana } from "./agenda-comun";

/**
 * v11 — La vista Semana: un día por columna y, adentro, una subcolumna por
 * profesional con su color. Cada turno dice el apellido. Tocar un día lo abre
 * en la vista Día.
 */

/** Un píxel por minuto: 30 px cada media hora. */
const PX = 1;

function estilo(estado: string, color: string): React.CSSProperties {
  if (estado === "compro") return { background: "var(--success)", color: "#fff" };
  if (estado === "no_calificado")
    return {
      background: "var(--warning-tint)",
      color: "var(--warning-text)",
      border: "1px solid var(--warning)",
    };
  if (PREAGENDA.has(estado))
    return {
      background: "var(--bg-raised)",
      color,
      border: `1.5px dashed ${color}`,
    };
  return { background: color, color: "#fff" };
}

export function AgendaSemana({ semana, visibles, onDia }: { semana: Semana; visibles: Set<string>; onDia: (fecha: string) => void }) {
  const v = semana.ventana;
  const alto = (v.hasta - v.desde) * PX;
  const profesionales = semana.profesionales.filter((p) => visibles.has(p.id));
  const horas: number[] = [];
  for (let m = v.desde; m < v.hasta; m += 60) horas.push(m);
  const lineas = {
    backgroundImage: `repeating-linear-gradient(to bottom, var(--border) 0 1px, transparent 1px ${60 * PX}px), repeating-linear-gradient(to bottom, var(--bg-subtle) 0 1px, transparent 1px ${30 * PX}px)`,
  };

  return (
    <section aria-label="Semana" className="overflow-x-auto rounded-xl border bg-card">
      <div
        className="grid"
        style={{
          gridTemplateColumns: `56px repeat(${semana.dias.length}, minmax(150px, 1fr))`,
          minWidth: 56 + semana.dias.length * 150,
        }}
      >
        <div className="border-b" />
        {semana.dias.map((d) => {
          const total = d.profesionales
            .filter((p) => visibles.has(p.id))
            .reduce((n, p) => n + p.turnos.filter((t) => t.estado !== "no_calificado").length, 0);
          const hoy = d.fecha === semana.hoy;
          return (
            <button
              key={d.fecha}
              type="button"
              onClick={() => onDia(d.fecha)}
              className="flex flex-col items-start gap-0.5 border-b border-l px-3 py-2.5 text-left hover:bg-accent"
              style={hoy ? { background: "var(--accent-tint)" } : undefined}
            >
              <strong className="text-[15px]">{diaCorto(d.fecha)}</strong>
              <span className="text-[12.5px] text-text-3">
                {total} {total === 1 ? "turno" : "turnos"}
                {hoy ? " · hoy" : ""}
              </span>
            </button>
          );
        })}

        <div className="relative border-r" style={{ height: alto }}>
          {horas.map((m) => (
            <span key={m} className="absolute right-1.5 text-[12px] tabular-nums text-text-3" style={{ top: (m - v.desde) * PX + 2 }}>
              {aHora(m)}
            </span>
          ))}
        </div>

        {semana.dias.map((d) => (
          <button
            key={d.fecha}
            type="button"
            onClick={() => onDia(d.fecha)}
            aria-label={`Abrir el ${diaCorto(d.fecha)}`}
            className="grid border-l text-left"
            style={{
              gridTemplateColumns: `repeat(${Math.max(1, profesionales.length)}, minmax(0, 1fr))`,
              background: d.fecha === semana.hoy ? "color-mix(in srgb, var(--accent) 4%, var(--bg-raised))" : undefined,
            }}
          >
            {profesionales.map((p) => {
              const col = d.profesionales.find((x) => x.id === p.id);
              const color = colorDe(p.orden);
              const atencion = col?.atencion ?? [];
              return (
                <div key={p.id} className="relative min-w-0" style={{ height: alto, background: "var(--cal-off)" }}>
                  {atencion.map((a) => (
                    <div
                      key={a.desde}
                      className="absolute inset-x-0 bg-card"
                      style={{
                        top: (Math.max(a.desde, v.desde) - v.desde) * PX,
                        height: (Math.min(a.hasta, v.hasta) - Math.max(a.desde, v.desde)) * PX,
                        ...lineas,
                      }}
                    />
                  ))}
                  {!atencion.length && (
                    <span className="absolute inset-x-0 top-1.5 px-1.5 text-[11.5px] font-semibold text-text-3">No atiende</span>
                  )}
                  {col?.bloqueos.map((b) => (
                    <div
                      key={b.id}
                      className="absolute inset-x-0.5 overflow-hidden rounded px-1.5 py-1 text-[11.5px] text-text-2"
                      style={{
                        top: (Math.max(b.desde, v.desde) - v.desde) * PX,
                        height: Math.max(0, (Math.min(b.hasta, v.hasta) - Math.max(b.desde, v.desde)) * PX),
                        background: "repeating-linear-gradient(135deg, var(--cal-off) 0 6px, var(--bg-hover) 6px 12px)",
                      }}
                    >
                      {b.motivo ?? "Bloqueado"}
                    </div>
                  ))}
                  {col?.turnos.map((t) => (
                    <div
                      key={t.id}
                      className="absolute overflow-hidden text-ellipsis whitespace-nowrap rounded-[5px] px-1.5 text-[11.5px] font-semibold leading-[14px]"
                      title={`${aHora(t.desde)} ${t.nombre}`}
                      style={{
                        ...estilo(t.ausente ? "no_calificado" : t.estado, color),
                        top: (t.desde - v.desde) * PX + 1,
                        height: Math.max(t.minutos * PX - 2, 13),
                        left: t.sobreturno ? "50%" : 2,
                        right: 2,
                        paddingTop: t.minutos >= 20 ? 2 : 0,
                      }}
                    >
                      {apellido(t.nombre)}
                    </div>
                  ))}
                </div>
              );
            })}
          </button>
        ))}
      </div>
    </section>
  );
}
