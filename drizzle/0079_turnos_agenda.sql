-- 0079 — v11: la agenda del consultorio en grilla (072, bandera TURNOS).
-- Horarios fijos y paso propio por profesional, la duración de un tipo con
-- cada profesional, el sobreturno y los turnos del agente en Preagenda.
-- Aditiva y re-ejecutable.
ALTER TABLE "turno_profesional" ADD COLUMN IF NOT EXISTS "paso_minutos" integer;
--> statement-breakpoint
ALTER TABLE "turno_profesional" ADD COLUMN IF NOT EXISTS "grilla" jsonb;
--> statement-breakpoint
ALTER TABLE "turno_tipo" ADD COLUMN IF NOT EXISTS "duraciones" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "turno" ADD COLUMN IF NOT EXISTS "sobreturno" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "turno_ajustes" ADD COLUMN IF NOT EXISTS "agente_en_preagenda" boolean DEFAULT false NOT NULL;
