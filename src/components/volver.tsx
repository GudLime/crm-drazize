"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

/**
 * v10 — «Volver» vuelve a la página anterior de verdad (por ejemplo, al chat
 * desde donde se abrió la oportunidad), no siempre al listado. Si no hay una
 * página anterior DENTRO del CRM (se abrió un link directo), cae en `destino`.
 *
 * El historial del navegador no dice si la página anterior es de la app, así
 * que se cuentan las navegaciones de esta pestaña (sessionStorage).
 */

const CLAVE = "vocero:navegaciones";

function leer(): number {
  try {
    return Number(sessionStorage.getItem(CLAVE) ?? "0") || 0;
  } catch {
    return 0;
  }
}

/** Va en el layout de la app: cuenta cada cambio de página. */
export function RegistroNavegacion() {
  const pathname = usePathname();
  useEffect(() => {
    try {
      sessionStorage.setItem(CLAVE, String(leer() + 1));
    } catch {
      // Sin sessionStorage, «Volver» cae siempre en el destino por defecto.
    }
  }, [pathname]);
  return null;
}

export function useVolver(destino: string): () => void {
  const router = useRouter();
  return () => {
    if (leer() > 1 && window.history.length > 1) router.back();
    else router.push(destino);
  };
}
