-- v9 — Plantillas de tareas en dos modos: sugerencia (la elige el vendedor)
-- o automatización (se crea sola). Las «al asignar» ya se creaban solas.
ALTER TABLE "tarea_plantilla" ADD COLUMN IF NOT EXISTS "modo" text NOT NULL DEFAULT 'sugerencia';--> statement-breakpoint
UPDATE "tarea_plantilla" SET "modo" = 'automatizacion' WHERE "situacion" = 'al_asignar';--> statement-breakpoint
-- Qué automatización ya creó su tarea en qué oportunidad y etapa: no se crea
-- dos veces, aunque se borre la tarea.
CREATE TABLE IF NOT EXISTS "tarea_automatica_creada" (
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "oportunidad_id" text NOT NULL REFERENCES "oportunidad"("id") ON DELETE CASCADE,
  "plantilla_id" text NOT NULL REFERENCES "tarea_plantilla"("id") ON DELETE CASCADE,
  "estado" text NOT NULL,
  "at" timestamp DEFAULT now() NOT NULL,
  PRIMARY KEY ("oportunidad_id", "plantilla_id", "estado")
);
