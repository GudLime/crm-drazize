-- v10 — Responsables secundarios de una oportunidad: supervisan (ven la
-- oportunidad y su chat, y la pueden editar). El principal sigue en
-- oportunidad.responsable_user_id: recibe las tareas y suma en Resultados.
CREATE TABLE IF NOT EXISTS "oportunidad_secundario" (
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE cascade,
  "oportunidad_id" text NOT NULL REFERENCES "oportunidad"("id") ON DELETE cascade,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "at" timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY ("oportunidad_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oportunidad_secundario_user_idx" ON "oportunidad_secundario" ("organization_id", "user_id");
--> statement-breakpoint
-- v10 — Qué dato del CRM va en cada número ({{1}}, {{2}}…) para todas las
-- plantillas de WhatsApp. Cada plantilla puede cambiar un número (template.mapeo).
CREATE TABLE IF NOT EXISTS "template_mapeo_global" (
  "organization_id" text PRIMARY KEY REFERENCES "organization"("id") ON DELETE cascade,
  "mapeo" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "updated_at" timestamp NOT NULL DEFAULT now()
);
