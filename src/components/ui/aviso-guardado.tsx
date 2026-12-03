"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Aviso temporal de estado («Cambios aplicados», «Oportunidad asignada», un
 * error…). v10 — Es el ÚNICO formato de aviso del CRM: baja desde arriba,
 * centrado en la parte superior de la pantalla, y se va solo a los pocos
 * segundos. Uno a la vez: el último reemplaza al anterior. Puede llevar una
 * acción («Deshacer»). Se usa con `useAvisoGuardado()` desde cualquier
 * pantalla de la app (el proveedor está en el layout).
 */

export type AccionAviso = { etiqueta: string; onClick: () => void };
type Aviso = { id: number; texto: string; tipo: "ok" | "error"; accion?: AccionAviso };
type Avisar = (texto?: string, tipo?: "ok" | "error", opciones?: { accion?: AccionAviso; duracionMs?: number }) => void;

const Contexto = createContext<Avisar>(() => {});

export function useAvisoGuardado(): Avisar {
  return useContext(Contexto);
}

const DURACION_MS = 3000;

export function AvisoGuardadoProvider({ children }: { children: React.ReactNode }) {
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const avisar = useCallback<Avisar>((texto = "Cambios aplicados", tipo = "ok", opciones) => {
    if (timer.current) clearTimeout(timer.current);
    setAviso({ id: Date.now(), texto, tipo, accion: opciones?.accion });
    const duracion = opciones?.duracionMs ?? (tipo === "error" || opciones?.accion ? DURACION_MS * 2 : DURACION_MS);
    timer.current = setTimeout(() => setAviso(null), duracion);
  }, []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  return (
    <Contexto.Provider value={avisar}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-3 z-[70] flex justify-center px-4">
        {aviso && (
          <div
            key={aviso.id}
            role={aviso.tipo === "error" ? "alert" : "status"}
            className={cn(
              "pointer-events-auto flex max-w-[min(560px,100%)] items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium shadow-lg",
              "animate-in fade-in slide-in-from-top-4 duration-300",
              aviso.tipo === "ok"
                ? "border-success-soft bg-success-tint text-success-text"
                : "border-danger-soft bg-danger-tint text-danger-text"
            )}
          >
            {aviso.tipo === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" strokeWidth={2} />
            )}
            <span className="min-w-0">{aviso.texto}</span>
            {aviso.accion && (
              <button
                type="button"
                onClick={() => {
                  const accion = aviso.accion;
                  setAviso(null);
                  accion?.onClick();
                }}
                className="ml-1 shrink-0 font-semibold underline-offset-2 hover:underline"
              >
                {aviso.accion.etiqueta}
              </button>
            )}
          </div>
        )}
      </div>
    </Contexto.Provider>
  );
}
