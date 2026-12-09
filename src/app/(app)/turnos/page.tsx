import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Agenda } from "@/components/turnos/agenda";
import { turnosEnabled } from "@/server/turnos/flag";

export const dynamic = "force-dynamic";

/**
 * 072 — La agenda del consultorio: Día, Semana, Mes y Lista (v11). Sin la
 * bandera, no existe. v2 — Sin título: la barra de la agenda es el encabezado.
 */
export default function TurnosPage() {
  if (!turnosEnabled()) notFound();
  return (
    <div className="flex h-full flex-col">
      <Suspense fallback={<p className="p-6 text-sm text-text-3">Cargando…</p>}>
        <Agenda />
      </Suspense>
    </div>
  );
}
