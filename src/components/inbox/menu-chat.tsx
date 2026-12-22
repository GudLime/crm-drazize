"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { MailOpen, Mail, UserPlus } from "lucide-react";

/**
 * Clic derecho en un chat de la Bandeja, como en WhatsApp: marcar como leído
 * o no leído para todo el equipo y, si administra, asignarlo.
 */
export function MenuChat({
  x,
  y,
  noLeido,
  puedeAsignar,
  onMarcar,
  onAsignar,
  onCerrar,
  doctores = [],
  doctorActual = null,
  onDoctor,
}: {
  x: number;
  y: number;
  noLeido: boolean;
  puedeAsignar: boolean;
  onMarcar: (noLeido: boolean) => void;
  onAsignar: () => void;
  onCerrar: () => void;
  /** Turnos — con qué doctor se atiende: la recepción lo elige y la Bandeja lo pinta de su color. */
  doctores?: { id: string; nombre: string; color: string }[];
  doctorActual?: string | null;
  /** `null` = ninguno. */
  onDoctor?: (profesionalId: string | null) => void;
}) {
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fuera = (e: MouseEvent) => {
      if (!caja.current?.contains(e.target as Node)) onCerrar();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    document.addEventListener("mousedown", fuera);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", fuera);
      document.removeEventListener("keydown", esc);
    };
  }, [onCerrar]);

  if (typeof document === "undefined") return null;
  const item = "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13.5px] hover:bg-accent";
  return createPortal(
    <div
      ref={caja}
      role="menu"
      style={{ left: Math.min(x, window.innerWidth - 230), top: Math.min(y, window.innerHeight - 110 - (doctores.length ? doctores.length + 1 : 0) * 38) }}
      className="fixed z-50 w-[220px] rounded-xl border border-border-strong bg-popover p-1.5 text-popover-foreground shadow-xl"
    >
      <button
        type="button"
        role="menuitem"
        className={item}
        onClick={() => {
          onMarcar(!noLeido);
          onCerrar();
        }}
      >
        {noLeido ? <MailOpen className="size-4" strokeWidth={1.7} /> : <Mail className="size-4" strokeWidth={1.7} />}
        {noLeido ? "Marcar como leído" : "Marcar como no leído"}
      </button>
      {puedeAsignar && (
        <button type="button" role="menuitem" className={item} onClick={onAsignar}>
          <UserPlus className="size-4" strokeWidth={1.7} />
          Asignar a…
        </button>
      )}
      {doctores.length > 0 && onDoctor && (
        <>
          <p className="px-2.5 pb-1 pt-2 text-[11.5px] font-semibold uppercase tracking-wide text-text-3">Doctor</p>
          {doctores.map((d) => (
            <button
              key={d.id}
              type="button"
              role="menuitemradio"
              aria-checked={doctorActual === d.id}
              className={item}
              onClick={() => {
                onDoctor(doctorActual === d.id ? null : d.id);
                onCerrar();
              }}
            >
              <span className="size-3 shrink-0 rounded-full" style={{ background: d.color }} />
              <span className="min-w-0 flex-1 truncate">{d.nombre}</span>
              {doctorActual === d.id && <span aria-hidden>✓</span>}
            </button>
          ))}
          <button
            type="button"
            role="menuitemradio"
            aria-checked={doctorActual === null}
            className={item}
            onClick={() => {
              if (doctorActual !== null) onDoctor(null);
              onCerrar();
            }}
          >
            <span className="size-3 shrink-0 rounded-full border border-border-strong" />
            <span className="min-w-0 flex-1 truncate">Ninguno</span>
            {doctorActual === null && <span aria-hidden>✓</span>}
          </button>
        </>
      )}
    </div>,
    document.body
  );
}
