-- 0083 — 073: fila de ejemplo en conversiones.csv para configurar la conexión
-- HTTPS de Google Ads (pide al menos una fila). Aditiva, apagada por defecto.
ALTER TABLE "lead_web_ajustes" ADD COLUMN IF NOT EXISTS "fila_ejemplo" boolean DEFAULT false NOT NULL;
