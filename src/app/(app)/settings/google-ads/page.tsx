import { notFound } from "next/navigation";
import { GoogleAdsClient } from "@/components/settings/google-ads-client";
import { soloAdminEnPagina } from "@/server/auth/solo-admin";
import { leadsWebEnabled } from "@/server/leads-web/flag";

export const dynamic = "force-dynamic";

/** 073 — Ajustes → Google Ads: leads de la web y conversiones offline. Sin la bandera, no existe. */
export default async function GoogleAdsSettingsPage() {
  await soloAdminEnPagina();
  if (!leadsWebEnabled()) notFound();
  return <GoogleAdsClient />;
}
