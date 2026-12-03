"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { AGENTE, personasACargo, tocar, type Responsables } from "@/lib/responsables-multiples";

/**
 * v10 — El desplegable de responsables: el agente o una o más personas. El
 * principal va en negrita. Clic suma o quita; Cmd/Ctrl + clic marca el
 * principal. `lista` = los elementos (sin el disparador), para incrustarla en
 * otro menú (el clic derecho de la Bandeja).
 */

type Persona = { userId: string; nombre: string };

export function ListaResponsables({
  valor,
  equipo,
  agente,
  onCambio,
  conAgente = true,
}: {
  valor: Responsables;
  equipo: readonly Persona[];
  agente: string;
  onCambio: (r: Responsables) => void;
  conAgente?: boolean;
}) {
  const personas = personasACargo(valor);
  const fila = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent";
  return (
    <div role="listbox" aria-multiselectable aria-label="Responsables" className="space-y-0.5">
      {conAgente && (
        <button
          type="button"
          role="option"
          aria-selected={valor.principal === AGENTE}
          onClick={() => onCambio(tocar(valor, AGENTE, false))}
          className={fila}
        >
          <Marca activo={valor.principal === AGENTE} />
          <Sparkles className="size-3.5 text-text-3" />
          <span className={cn("truncate", valor.principal === AGENTE && "font-semibold")}>{agente} (IA)</span>
        </button>
      )}
      {equipo.map((p) => {
        const activo = personas.includes(p.userId);
        const principal = valor.principal === p.userId;
        return (
          <button
            key={p.userId}
            type="button"
            role="option"
            aria-selected={activo}
            title={principal ? "Principal" : activo ? "Secundario · Cmd/Ctrl + clic: principal" : "Clic: sumar · Cmd/Ctrl + clic: principal"}
            onClick={(e) => onCambio(tocar(valor, p.userId, e.metaKey || e.ctrlKey))}
            className={fila}
          >
            <Marca activo={activo} />
            <span className={cn("min-w-0 flex-1 truncate", principal && "font-bold")}>{p.nombre}</span>
            {principal && <span className="shrink-0 text-[11px] font-medium text-text-3">Principal</span>}
          </button>
        );
      })}
      <p className="px-2 pt-1 text-[11px] text-text-3">Clic suma o quita · Cmd/Ctrl + clic: principal</p>
    </div>
  );
}

function Marca({ activo }: { activo: boolean }) {
  return (
    <span
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded border",
        activo ? "border-brand bg-brand text-brand-fg" : "border-border-strong"
      )}
    >
      {activo && <Check className="size-3" strokeWidth={3} />}
    </span>
  );
}

/** Cómo se muestran: «Sebastián, Gloria» (el principal en negrita). */
export function NombresResponsables({
  valor,
  equipo,
  agente,
}: {
  valor: Responsables;
  equipo: readonly Persona[];
  agente: string;
}) {
  if (valor.principal === AGENTE) return <span>{agente} (IA)</span>;
  const nombre = (id: string) => equipo.find((p) => p.userId === id)?.nombre ?? "—";
  const personas = personasACargo(valor);
  if (!personas.length) return <span className="font-normal text-text-3">Sin responsable</span>;
  return (
    <span className="truncate">
      <span className="font-bold">{nombre(personas[0]!)}</span>
      {personas.slice(1).map((id) => (
        <span key={id} className="font-normal">
          , {nombre(id)}
        </span>
      ))}
    </span>
  );
}

/** El desplegable completo: el botón con los nombres y la lista abajo. */
export function SelectorResponsables({
  valor,
  equipo,
  agente,
  onCambio,
}: {
  valor: Responsables;
  equipo: readonly Persona[];
  agente: string;
  onCambio: (r: Responsables) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => {
      if (!caja.current?.contains(e.target as Node)) setAbierto(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAbierto(false);
    document.addEventListener("mousedown", fuera);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", fuera);
      document.removeEventListener("keydown", esc);
    };
  }, [abierto]);
  return (
    <div ref={caja} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={abierto}
        aria-label="Responsables"
        onClick={() => setAbierto((v) => !v)}
        className="flex h-7 min-w-[150px] max-w-[320px] items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-[13px] hover:bg-accent"
      >
        <NombresResponsables valor={valor} equipo={equipo} agente={agente} />
        <ChevronDown className="ml-auto size-3.5 shrink-0 text-text-3" />
      </button>
      {abierto && (
        <div className="absolute left-0 top-[calc(100%+4px)] z-40 w-[260px] rounded-xl border border-border-strong bg-popover p-1.5 text-popover-foreground shadow-xl">
          <ListaResponsables valor={valor} equipo={equipo} agente={agente} onCambio={onCambio} />
        </div>
      )}
    </div>
  );
}
