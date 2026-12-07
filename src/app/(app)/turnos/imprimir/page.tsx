import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AgendaImprimible } from "@/components/turnos/agenda-imprimible";
import { turnosEnabled } from "@/server/turnos/flag";

export const dynamic = "force-dynamic";

/** v11 — La agenda de un día por doctor, lista para imprimir. */
export default function ImprimirAgendaPage() {
  if (!turnosEnabled()) notFound();
  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 print:overflow-visible print:p-0">
      <Suspense fallback={<p className="text-sm text-text-3">Cargando…</p>}>
        <AgendaImprimible />
      </Suspense>
    </div>
  );
}
