"use client";

import type { TurnosResultadosDto } from "@/server/analytics/turnos";
import { Section, Subhead } from "./section";
import { StatCard } from "./stat-card";

/**
 * v11 — Los números del consultorio: consultas, turnos, quiénes vinieron, el
 * ausentismo y lo cobrado; por doctor; y el origen de las consultas mes a mes.
 */

const COLORES = ["#0b1f66", "#3f6fd8", "#8fb3f5", "#0e6378", "#9aa6c4", "#c9d3e6"];
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function plata(centavos: number): string {
  return `$ ${Math.round(centavos / 100).toLocaleString("es-AR")}`;
}

export function TurnosSection({ data, loading, error }: { data: TurnosResultadosDto | null; loading: boolean; error: string | null }) {
  const d = data;
  const maxDoctor = Math.max(1, ...(d?.porDoctor.map((x) => x.turnos) ?? [1]));
  // Los cinco orígenes que más traen, el resto junto.
  const totales = new Map<string, number>();
  for (const m of d?.origenPorMes ?? []) for (const o of m.origenes) totales.set(o.origen, (totales.get(o.origen) ?? 0) + o.n);
  const principales = [...totales.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([o]) => o);
  const conOtros = [...totales.keys()].some((o) => !principales.includes(o));
  const series = conOtros ? [...principales, "Otros"] : principales;
  const meses = (d?.origenPorMes ?? []).map((m) => {
    const por = new Map<string, number>();
    for (const o of m.origenes) {
      const k = principales.includes(o.origen) ? o.origen : "Otros";
      por.set(k, (por.get(k) ?? 0) + o.n);
    }
    const [, mm] = m.mes.split("-").map(Number);
    return { label: MES[(mm ?? 1) - 1] ?? m.mes, total: m.origenes.reduce((a, o) => a + o.n, 0), por };
  });
  const maxMes = Math.max(1, ...meses.map((m) => m.total));

  return (
    <Section title="El consultorio" hint="Del período elegido, comparado con el anterior." loading={loading} error={error} hasData={Boolean(d)}>
      {d && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <StatCard label="Consultas nuevas" value={String(d.consultas.current)} compare={d.consultas} />
            <StatCard label="Turnos dados" value={String(d.turnosDados.current)} compare={d.turnosDados} />
            <StatCard label="Vinieron" value={String(d.vinieron.current)} compare={d.vinieron} hint={d.pasados ? `de ${d.pasados} turnos ya pasados` : undefined} />
            <StatCard
              label="Ausentismo"
              value={d.ausentismo === null ? "—" : `${d.ausentismo}%`}
              hint={d.ausentes === 1 ? "1 no vino" : `${d.ausentes} no vinieron`}
            />
            <StatCard label="Cobrado" value={plata(d.cobradoCentavos.current)} compare={d.cobradoCentavos} hint="con el valor de cada consulta" />
            <StatCard
              label="Primera respuesta"
              value={d.primeraRespuestaMin === null ? "—" : d.primeraRespuestaMin < 60 ? `${d.primeraRespuestaMin} min` : `${Math.round(d.primeraRespuestaMin / 60)} h`}
              hint="mediana, IA y recepción"
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div>
              <Subhead>Por doctor</Subhead>
              {d.porDoctor.length === 0 ? (
                <p className="text-sm text-text-3">Sin turnos en este período.</p>
              ) : (
                <ul className="space-y-3">
                  {d.porDoctor.map((x) => (
                    <li key={x.nombre}>
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="truncate font-medium">{x.nombre}</span>
                        <span className="text-[12.5px] text-text-3">
                          {x.turnos} turnos · {x.ausentes === 1 ? "1 ausente" : `${x.ausentes} ausentes`} · {plata(x.cobradoCentavos)}
                        </span>
                      </div>
                      <div className="mt-1 h-2 w-full overflow-hidden rounded bg-subtle" aria-hidden>
                        <div className="h-full rounded bg-brand" style={{ width: `${(x.turnos / maxDoctor) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <Subhead>Consultas por origen, mes a mes</Subhead>
              {meses.length === 0 ? (
                <p className="text-sm text-text-3">Todavía no hay consultas.</p>
              ) : (
                <>
                  <div className="flex h-44 items-end gap-3" role="img" aria-label="Consultas por origen en los últimos meses">
                    {meses.map((m) => (
                      <div key={m.label} className="flex flex-1 flex-col items-center gap-1">
                        <span className="text-[11.5px] tabular-nums text-text-3">{m.total}</span>
                        <div className="flex w-full max-w-10 flex-col-reverse overflow-hidden rounded" style={{ height: `${(m.total / maxMes) * 140}px` }}>
                          {series.map((s, i) => {
                            const n = m.por.get(s) ?? 0;
                            return n ? <span key={s} title={`${s}: ${n}`} style={{ flex: n, background: COLORES[i] }} /> : null;
                          })}
                        </div>
                        <span className="text-[12px] text-text-2">{m.label}</span>
                      </div>
                    ))}
                  </div>
                  <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-text-2">
                    {series.map((s, i) => (
                      <li key={s} className="flex items-center gap-1.5">
                        <span className="inline-block size-3 rounded-sm" style={{ background: COLORES[i] }} />
                        {s}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </Section>
  );
}
