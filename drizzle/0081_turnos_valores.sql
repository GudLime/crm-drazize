-- 0081 — v11: el valor de la consulta con cada profesional, el importe del
-- turno que asistió y dar turnos solo hasta el fin del mes siguiente. Aditiva.
ALTER TABLE "turno_tipo" ADD COLUMN IF NOT EXISTS "honorarios" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "turno" ADD COLUMN IF NOT EXISTS "importe_centavos" integer;
--> statement-breakpoint
ALTER TABLE "turno_ajustes" ADD COLUMN IF NOT EXISTS "hasta_mes_siguiente" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "turno" ADD COLUMN IF NOT EXISTS "confirmacion_enviada_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "turno_ajustes" ADD COLUMN IF NOT EXISTS "plantilla_confirmacion" text;
