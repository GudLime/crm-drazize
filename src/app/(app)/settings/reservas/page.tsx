import { soloAdminEnPagina } from "@/server/auth/solo-admin";
import { notFound } from "next/navigation";
import { ReservasAjustesClient } from "@/components/settings/reservas-ajustes-client";
import { reservasEnabled } from "@/server/reservas/flag";

export const dynamic = "force-dynamic";

/** 071 — Configuración → Reservas. Sin la bandera, no existe. */
export default async function ReservasSettingsPage() {
  // v11 — El rol de gestión no entra a lo que configura la instancia.
  await soloAdminEnPagina();
  if (!reservasEnabled()) notFound();
  return <ReservasAjustesClient />;
}
