"use client";

import { useVocabulario } from "@/components/vocabulario";
import { nombreConApodo } from "@/lib/vocabulario";
import { colorDe, type Mes } from "./agenda-comun";

/**
 * v11 — La vista Mes: por día y por profesional, los turnos dados sobre los
 * lugares del día, cuántos quedan libres (y de los tipos que tienen horarios
 * propios, como la primera vez) y los bloqueos. Tocar un día lo abre en la
 * vista Día.
 */

const NOMBRES = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

function libresEnTexto(libres: number, escasos: { nombre: string; n: number }[]): string {
  const base = `${libres} ${libres === 1 ? "libre" : "libres"}`;
  return [base, ...escasos.map((e) => `${e.n} de ${e.nombre.toLowerCase()}`)].join(" · ");
}

export function AgendaMes({ mes, visibles, onDia }: { mes: Mes; visibles: Set<string>; onDia: (fecha: string) => void }) {
  const voc = useVocabulario();
  const profesionales = mes.profesionales
    .filter((p) => visibles.has(p.id))
    .map((p) => ({ ...p, nombre: nombreConApodo(p.nombre, voc.aliasProfesionales) }));
  const columnas = mes.columnas.length;
  return (
    <section aria-label="Mes" className="overflow-x-auto rounded-xl border bg-card">
      <div
        className="grid"
        style={{
          gridTemplateColumns: `repeat(${columnas}, minmax(150px, 1fr))`,
          minWidth: columnas * 150,
        }}
      >
        {mes.columnas.map((c) => (
          <span key={c} className="border-b border-r px-3 py-2.5 text-[13px] font-bold text-text-3">
            {NOMBRES[c]}
          </span>
        ))}
        {mes.dias.map((d) => {
          const hoy = d.fecha === mes.hoy;
          const num = Number(d.fecha.slice(8));
          return (
            <button
              key={d.fecha}
              type="button"
              onClick={() => onDia(d.fecha)}
              aria-label={`Abrir el ${num}`}
              className="flex min-h-[132px] flex-col gap-2 border-b border-r px-3 py-2.5 text-left transition-shadow hover:shadow-[inset_0_0_0_2px_var(--border-strong)]"
              style={{
                background: d.feriado ? "var(--cal-off)" : hoy ? "var(--accent-tint)" : !d.delMes ? "var(--bg-subtle)" : undefined,
              }}
            >
              <span className="flex w-full items-center justify-between gap-1.5">
                <strong
                  className={hoy ? "rounded-full px-2 py-0.5 text-[15px] text-white" : `text-[15px] ${d.delMes ? "" : "text-text-3"}`}
                  style={hoy ? { background: "var(--accent)" } : undefined}
                >
                  {num}
                </strong>
                <span className="truncate text-[12px] font-semibold text-text-3">{d.feriado ?? (hoy ? "Hoy" : "")}</span>
              </span>
              {profesionales.map((p) => {
                const x = d.profesionales.find((y) => y.id === p.id);
                if (!x) return null;
                const color = colorDe(p.orden);
                if (!x.atiende) {
                  return (
                    <span key={p.id} className="flex items-center justify-between gap-1.5 text-[12.5px]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />
                        <span className="truncate" title={p.nombre}>{p.nombre}</span>
                      </span>
                      <span className="whitespace-nowrap text-text-3">No atiende</span>
                    </span>
                  );
                }
                const pct = x.capacidad ? Math.min(100, Math.round((x.dados / x.capacidad) * 100)) : 0;
                const completo = x.libres === 0 && !x.bloqueo;
                return (
                  <span key={p.id} className="flex flex-col gap-1">
                    <span className="flex items-center justify-between gap-1.5 text-[12.5px]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />
                        <span className="truncate" title={p.nombre}>{p.nombre}</span>
                      </span>
                      <strong className="whitespace-nowrap tabular-nums">
                        {x.dados} de {x.capacidad}
                      </strong>
                    </span>
                    <span className="h-[5px] overflow-hidden rounded-full bg-subtle">
                      <span className="block h-full" style={{ width: `${pct}%`, background: color }} />
                    </span>
                    {(x.bloqueo || x.libres !== null) && (
                      <span className={completo ? "text-[11.5px] font-semibold text-warning-text" : "text-[11.5px] text-text-3"}>
                        {x.bloqueo ?? (completo ? "Completo" : libresEnTexto(x.libres ?? 0, x.escasos))}
                      </span>
                    )}
                  </span>
                );
              })}
            </button>
          );
        })}
      </div>
    </section>
  );
}
