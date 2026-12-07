-- 0080 — v11: la IA prendida «hasta mañana a las 8» o «hasta el lunes».
-- Pasada esa hora el CRM la toma como apagada (y lo guarda). Aditiva.
ALTER TABLE "agent_profile" ADD COLUMN IF NOT EXISTS "encendido_hasta" timestamp with time zone;
