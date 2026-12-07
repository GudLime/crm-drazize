import { redirect } from "next/navigation";
import { canConfigure } from "@/lib/auth/roles";
import { getSessionOrNull } from "@/lib/auth/session";

export default async function SettingsPage() {
  const session = await getSessionOrNull();
  // v11 — El rol de gestión no ve WhatsApp: arranca en Turnos.
  redirect(session && !canConfigure(session.role) ? "/settings/turnos" : "/settings/whatsapp");
}
