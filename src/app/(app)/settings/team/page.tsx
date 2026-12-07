import { soloAdminEnPagina } from "@/server/auth/solo-admin";
import { TeamClient } from "@/components/settings/team-client";

export const dynamic = "force-dynamic";

export default async function TeamSettingsPage() {
  // v11 — El rol de gestión no entra a lo que configura la instancia.
  await soloAdminEnPagina();
  return <TeamClient />;
}
