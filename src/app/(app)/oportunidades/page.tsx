import Link from "next/link";
import { OportunidadesClient } from "@/components/ventas/oportunidades-client";
import { TableroTurnos } from "@/components/turnos/tablero-turnos";
import { reservasEnabled } from "@/server/reservas/flag";
import { turnosEnabled } from "@/server/turnos/flag";
import { vocabulario } from "@/server/vocabulario";

export const dynamic = "force-dynamic";

/**
 * Las oportunidades. v11 — Con Turnos, se abre en el tablero por etapa; la
 * lista de siempre (filtros, columnas, importar) sigue en `?vista=lista`.
 */
export default async function OportunidadesPage({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const { vista } = await searchParams;
  if (!turnosEnabled() || vista === "lista") return <OportunidadesClient reservas={reservasEnabled()} />;
  const voc = await vocabulario();
  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-6 sm:py-4">
        <div>
          <h2 className="text-[17px] font-bold tracking-tight">{voc.plural}</h2>
          <p className="text-[13px] text-text-3">Quién escribió o llamó y en qué etapa está.</p>
        </div>
        <Link href="/oportunidades?vista=lista" className="text-[13px] font-medium text-text-2 underline-offset-2 hover:underline">
          Ver como lista
        </Link>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <TableroTurnos />
      </div>
    </div>
  );
}
