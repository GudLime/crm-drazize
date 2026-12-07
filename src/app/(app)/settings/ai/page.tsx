import { soloAdminEnPagina } from "@/server/auth/solo-admin";
import { AiClient } from "@/components/settings/ai-client";

export const dynamic = "force-dynamic";

export default async function AiSettingsPage() {
  // v11 — El rol de gestión no entra a lo que configura la instancia.
  await soloAdminEnPagina();
  return <AiClient />;
}
