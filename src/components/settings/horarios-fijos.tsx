"use client";

import { Plus, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

/**
 * v11 — Los horarios fijos de un profesional, por día: cada uno con su hora,
 * su duración y los tipos de consulta que admite (sin tipos, cualquiera). Un
 * día con horarios fijos manda sobre sus franjas: los turnos de ese día solo
 * empiezan ahí.
 */

export type Dia = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type HorarioFijo = { hora: string; minutos: number; tipos: string[] };
export type Grilla = Partial<Record<Dia, HorarioFijo[]>>;

const quitarCero = (h: string) => h.replace(/^0/, "");

export function HorariosFijos({
  dias,
  grilla,
  tipos,
  disabled,
  onChange,
}: {
  dias: { clave: Dia; corto: string }[];
  grilla: Grilla;
  /** Nombres de los tipos que da este profesional. */
  tipos: string[];
  disabled: boolean;
  onChange: (g: Grilla) => void;
}) {
  const [nuevo, setNuevo] = useState<Partial<Record<Dia, { hora: string; minutos: string; tipos: string[] }>>>({});

  function agregar(dia: Dia) {
    const n = nuevo[dia];
    const minutos = Number.parseInt(n?.minutos ?? "", 10);
    if (!n?.hora || !Number.isFinite(minutos) || minutos < 5) return;
    const lista = [...(grilla[dia] ?? []).filter((h) => h.hora !== n.hora), { hora: n.hora, minutos, tipos: n.tipos }].sort((a, b) =>
      a.hora.localeCompare(b.hora)
    );
    onChange({ ...grilla, [dia]: lista });
    // La próxima arranca donde termina esta, con la misma duración.
    const [h, m] = n.hora.split(":").map(Number);
    const fin = (h ?? 0) * 60 + (m ?? 0) + minutos;
    setNuevo({ ...nuevo, [dia]: { hora: `${String(Math.floor(fin / 60) % 24).padStart(2, "0")}:${String(fin % 60).padStart(2, "0")}`, minutos: String(minutos), tipos: n.tipos } });
  }

  function quitar(dia: Dia, hora: string) {
    const lista = (grilla[dia] ?? []).filter((h) => h.hora !== hora);
    const g = { ...grilla };
    if (lista.length) g[dia] = lista;
    else delete g[dia];
    onChange(g);
  }

  return (
    <div className="space-y-2">
      {dias.map((d) => {
        const lista = grilla[d.clave] ?? [];
        const n = nuevo[d.clave] ?? { hora: "", minutos: "15", tipos: [] };
        return (
          <div key={d.clave} className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="w-10 font-medium text-text-2">{d.corto}</span>
            {lista.length === 0 && <span className="text-text-3">Usa las franjas</span>}
            {lista.map((h) => (
              <span key={h.hora} className="inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-[12.5px]">
                {quitarCero(h.hora)} · {h.minutos} min{h.tipos.length ? ` · ${h.tipos.join(" o ")}` : ""}
                {!disabled && (
                  <button type="button" aria-label={`Quitar el horario de las ${quitarCero(h.hora)}`} className="text-text-3 hover:text-danger-text" onClick={() => quitar(d.clave, h.hora)}>
                    <X className="size-3" />
                  </button>
                )}
              </span>
            ))}
            {!disabled && (
              <span className="inline-flex flex-wrap items-center gap-1">
                <Input type="time" aria-label={`${d.corto}: hora del horario fijo`} className="w-28" value={n.hora} onChange={(e) => setNuevo({ ...nuevo, [d.clave]: { ...n, hora: e.target.value } })} />
                <Input type="number" aria-label={`${d.corto}: minutos`} className="w-20" min={5} step={5} value={n.minutos} onChange={(e) => setNuevo({ ...nuevo, [d.clave]: { ...n, minutos: e.target.value } })} />
                {tipos.length > 1 && (
                  <Select multiple values={n.tipos} onValuesChange={(v) => setNuevo({ ...nuevo, [d.clave]: { ...n, tipos: v } })} placeholder="Cualquier tipo" className="w-48">
                    {tipos.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                )}
                <Button variant="ghost" size="sm" onClick={() => agregar(d.clave)} disabled={!n.hora}>
                  <Plus className="size-3.5" /> Horario
                </Button>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
