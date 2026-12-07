import { soloAdminEnPagina } from "@/server/auth/solo-admin";
import { notFound } from "next/navigation";
import { AdsClient } from "@/components/settings/ads-client";
import { atribucionEnabled } from "@/server/attribution/flag";

export const dynamic = "force-dynamic";

export default async function AdsSettingsPage() {
  // v11 — El rol de gestión no entra a lo que configura la instancia.
  await soloAdminEnPagina();
  // Sin la bandera esta pantalla no existe en esta instancia.
  if (!atribucionEnabled()) notFound();
  return <AdsClient />;
}
