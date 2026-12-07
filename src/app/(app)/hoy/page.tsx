import { notFound } from "next/navigation";
import { HoyClient } from "@/components/hoy/hoy-client";
import { turnosEnabled } from "@/server/turnos/flag";

export const dynamic = "force-dynamic";

/** v11 — Lo que hay que mover hoy en el consultorio. */
export default function HoyPage() {
  if (!turnosEnabled()) notFound();
  return (
    <div className="flex h-full flex-col">
      <header className="border-b px-4 py-3 sm:px-6 sm:py-4">
        <h2 className="text-[17px] font-bold tracking-tight">Hoy</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <HoyClient />
      </div>
    </div>
  );
}
