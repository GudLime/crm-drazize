import { notFound } from "next/navigation";
import { TurnosDelDia } from "@/components/turnos/turnos-del-dia";
import { turnosEnabled } from "@/server/turnos/flag";

export const dynamic = "force-dynamic";

/** 072 — La agenda del consultorio: los turnos del día por profesional. Sin la bandera, no existe. */
export default function TurnosPage() {
  if (!turnosEnabled()) notFound();
  return (
    <div className="flex h-full flex-col">
      <header className="border-b px-4 py-3 sm:px-6 sm:py-4">
        <h2 className="text-[17px] font-bold tracking-tight">Agenda</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <TurnosDelDia />
      </div>
    </div>
  );
}
