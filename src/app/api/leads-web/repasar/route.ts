import { withAdmin } from "@/lib/api";
import { leadsWebDisabledResponse, leadsWebEnabled } from "@/server/leads-web/flag";
import { repasarLeads } from "@/server/leads-web/servicio";

export const dynamic = "force-dynamic";

/**
 * 073 — Repaso de Ajustes → Google Ads: ata los registros de la web que no
 * encontraron su chat, vuelve a marcar Google Ads en quienes llegaron por un
 * anuncio y devuelve los que siguen sin chat.
 */
export const POST = withAdmin(async (session) => {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  return Response.json(await repasarLeads(session.organizationId));
});
