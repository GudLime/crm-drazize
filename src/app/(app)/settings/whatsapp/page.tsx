import { soloAdminEnPagina } from "@/server/auth/solo-admin";
import { WhatsappWizard } from "@/components/settings/whatsapp-wizard";

export const dynamic = "force-dynamic";

export default async function WhatsappSettingsPage() {
  // v11 — El rol de gestión no entra a lo que configura la instancia.
  await soloAdminEnPagina();
  return <WhatsappWizard />;
}
