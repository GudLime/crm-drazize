"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * v11 — El interruptor de la IA en el menú, para quien gestiona. Prendida
 * «hasta que la apague», «hasta mañana a las 8» o «hasta el lunes a las 8»:
 * la recepción la deja atendiendo fuera de horario y a la mañana vuelve a
 * atender ella sin acordarse de apagarla. El de cada chat sigue en el chat.
 */

type Estado = { enabled: boolean; hasta: string | null };
type Hasta = "apagar" | "maniana" | "lunes";

const OPCIONES: { hasta: Hasta; label: string }[] = [
  { hasta: "apagar", label: "Hasta que la apague" },
  { hasta: "maniana", label: "Hasta mañana a las 8" },
  { hasta: "lunes", label: "Hasta el lunes a las 8" },
];

function detalle(e: Estado): string {
  if (!e.enabled) return "La IA no contesta";
  if (!e.hasta) return "Hasta que la apagues";
  const d = new Date(e.hasta);
  const dia = new Intl.DateTimeFormat("es-AR", { weekday: "long" }).format(d);
  const hora = new Intl.DateTimeFormat("es-AR", { hour: "numeric", minute: "2-digit" }).format(d);
  const manana = new Date();
  manana.setDate(manana.getDate() + 1);
  const esManana = d.toDateString() === manana.toDateString();
  return `Se apaga sola ${esManana ? "mañana" : `el ${dia}`} a las ${hora}`;
}

export function InterruptorIa({ className }: { className?: string }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const caja = useRef<HTMLDivElement>(null);

  const cargar = useCallback(async () => {
    const res = await fetch("/api/agent/encendido").catch(() => null);
    if (res?.ok) setEstado((await res.json()) as Estado);
  }, []);

  useEffect(() => {
    void cargar();
    const t = window.setInterval(() => void cargar(), 60_000);
    return () => window.clearInterval(t);
  }, [cargar]);

  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => {
      if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false);
    };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [abierto]);

  async function cambiar(enabled: boolean, hasta: Hasta = "apagar") {
    setEnviando(true);
    setError(null);
    const res = await fetch("/api/agent/encendido", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled, hasta }),
    }).catch(() => null);
    setEnviando(false);
    const d = (await res?.json().catch(() => null)) as (Estado & { error?: { message?: string } }) | null;
    if (!res?.ok) {
      setError(d?.error?.message ?? "No se pudo cambiar");
      return;
    }
    if (d) setEstado({ enabled: d.enabled, hasta: d.hasta });
    setAbierto(false);
  }

  if (!estado) return null;
  return (
    <div ref={caja} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setAbierto((x) => !x)}
        aria-expanded={abierto}
        className="flex w-full items-center gap-2.5 rounded-md border px-2.5 py-2 text-left transition-colors hover:bg-accent"
      >
        <span className={cn("size-2.5 shrink-0 rounded-full", estado.enabled ? "bg-success" : "bg-text-3")} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold">{estado.enabled ? "IA atendiendo" : "Atiende el equipo"}</span>
          <span className="block truncate text-[11.5px] text-text-3">{detalle(estado)}</span>
        </span>
      </button>
      {abierto && (
        <div role="dialog" aria-label="La IA" className="absolute bottom-full left-0 z-50 mb-1.5 w-full min-w-56 space-y-1 rounded-lg border bg-card p-2 shadow-lg">
          {estado.enabled ? (
            <button
              type="button"
              disabled={enviando}
              onClick={() => void cambiar(false)}
              className="w-full rounded-md px-2.5 py-2 text-left text-[13px] font-medium hover:bg-accent"
            >
              Apagar la IA: atiende el equipo
            </button>
          ) : (
            <>
              <p className="px-2.5 pb-1 pt-0.5 text-[12px] font-semibold text-text-3">Prender la IA. ¿Hasta cuándo?</p>
              {OPCIONES.map((o) => (
                <button
                  key={o.hasta}
                  type="button"
                  disabled={enviando}
                  onClick={() => void cambiar(true, o.hasta)}
                  className="w-full rounded-md px-2.5 py-2 text-left text-[13px] font-medium hover:bg-accent"
                >
                  {o.label}
                </button>
              ))}
            </>
          )}
          {error && <p className="px-2.5 pb-1 text-[12px] text-danger-text">{error}</p>}
        </div>
      )}
    </div>
  );
}
