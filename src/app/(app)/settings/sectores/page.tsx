import { soloAdminEnPagina } from "@/server/auth/solo-admin";
import { notFound } from "next/navigation";
import { SectoresClient } from "@/components/settings/sectores-client";
import { reservasEnabled } from "@/server/reservas/flag";

export const dynamic = "force-dynamic";

/** 071 — Configuración → Sectores. Sin la bandera de reservas, no existe. */
export default async function SectoresPage() {
  // v11 — El rol de gestión no entra a lo que configura la instancia.
  await soloAdminEnPagina();
  if (!reservasEnabled()) notFound();
  return <SectoresClient />;
}
