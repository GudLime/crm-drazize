import { notFound } from "next/navigation";
import { TurnosAjustesClient } from "@/components/settings/turnos-ajustes-client";
import { turnosEnabled } from "@/server/turnos/flag";

export const dynamic = "force-dynamic";

/** 072 — Configuración → Turnos. Sin la bandera, no existe. */
export default function TurnosSettingsPage() {
  if (!turnosEnabled()) notFound();
  return <TurnosAjustesClient />;
}
