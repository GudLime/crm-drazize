import { notFound } from "next/navigation";
import { TurneraClient } from "@/components/turnera/turnera-client";
import { turnosEnabled } from "@/server/turnos/flag";

export const dynamic = "force-dynamic";

/**
 * La turnera: la lista del día por doctor que miran a la vez la recepción y
 * los consultorios. Llegó, primera vez o ya atendido, medio de pago y las
 * notas internas con el doctor, sin llamarlo en medio de una consulta.
 */
export default function TurneraPage() {
  if (!turnosEnabled()) notFound();
  return (
    <div className="flex h-full flex-col">
      <header className="border-b px-4 py-3 sm:px-6 sm:py-4">
        <h2 className="text-[17px] font-bold tracking-tight">Turnera</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <TurneraClient />
      </div>
    </div>
  );
}
