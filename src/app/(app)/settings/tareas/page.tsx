import { soloAdminEnPagina } from "@/server/auth/solo-admin";
import { PlantillasTareasClient } from "@/components/settings/plantillas-tareas-client";

export const dynamic = "force-dynamic";

/** 0059 — Configuración → Plantillas de tareas (solo admin: el layout de Ajustes lo exige). */
export default async function PlantillasTareasPage() {
  // v11 — El rol de gestión no entra a lo que configura la instancia.
  await soloAdminEnPagina();
  return <PlantillasTareasClient />;
}
