-- 0075 — 072: turnos de consultorio (detrás de la bandera TURNOS). El turno
-- es una oportunidad renombrada; estas tablas agregan profesionales, tipos de
-- consulta, bloqueos, el turno y la oferta por conversación. Aditiva y
-- re-ejecutable.
CREATE TABLE IF NOT EXISTS "turno_ajustes" (
  "organization_id" text PRIMARY KEY NOT NULL REFERENCES "organization"("id") ON DELETE cascade,
  "zona_horaria" text DEFAULT 'America/Argentina/Buenos_Aires' NOT NULL,
  "anticipacion_dias" integer DEFAULT 30 NOT NULL,
  "aviso_minutos" integer DEFAULT 120 NOT NULL,
  "paso_minutos" integer DEFAULT 15 NOT NULL,
  "direccion" text,
  "como_llegar" text,
  "coberturas" text,
  "edades" text,
  "politica_cancelacion" text,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "turno_ajustes_numeros_chk" CHECK ("anticipacion_dias" >= 0 AND "aviso_minutos" >= 0 AND "paso_minutos" > 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "turno_profesional" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE cascade,
  "nombre" text NOT NULL,
  "especialidad" text,
  "horario" jsonb NOT NULL,
  "activo" boolean DEFAULT true NOT NULL,
  "orden" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "turno_profesional_nombre_unico" ON "turno_profesional" ("organization_id","nombre");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "turno_tipo" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE cascade,
  "nombre" text NOT NULL,
  "duracion_minutos" integer NOT NULL,
  "honorario_centavos" integer,
  "por_defecto" boolean DEFAULT false NOT NULL,
  "profesionales" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "orden" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "turno_tipo_numeros_chk" CHECK ("duracion_minutos" > 0 AND ("honorario_centavos" IS NULL OR "honorario_centavos" >= 0))
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "turno_tipo_nombre_unico" ON "turno_tipo" ("organization_id","nombre");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "turno_tipo_por_defecto_unico" ON "turno_tipo" ("organization_id") WHERE "por_defecto" = true;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "turno_bloqueo" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE cascade,
  "profesional_id" text REFERENCES "turno_profesional"("id") ON DELETE cascade,
  "desde" timestamp NOT NULL,
  "hasta" timestamp NOT NULL,
  "motivo" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "turno_bloqueo_rango_chk" CHECK ("hasta" > "desde")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "turno_bloqueo_rango_idx" ON "turno_bloqueo" ("organization_id","desde");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "turno" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE cascade,
  "oportunidad_id" text NOT NULL REFERENCES "oportunidad"("id") ON DELETE cascade,
  "contact_id" text NOT NULL REFERENCES "contact"("id") ON DELETE cascade,
  "conversation_id" text REFERENCES "conversation"("id") ON DELETE set null,
  "profesional_id" text NOT NULL REFERENCES "turno_profesional"("id") ON DELETE restrict,
  "tipo_id" text REFERENCES "turno_tipo"("id") ON DELETE set null,
  "tipo_nombre" text NOT NULL,
  "inicio" timestamp NOT NULL,
  "duracion_minutos" integer NOT NULL,
  "nombre" text NOT NULL,
  "canal" text DEFAULT 'manual' NOT NULL,
  "notas" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "turno_duracion_chk" CHECK ("duracion_minutos" > 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "turno_oportunidad_unica" ON "turno" ("oportunidad_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "turno_profesional_inicio_idx" ON "turno" ("organization_id","profesional_id","inicio");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "turno_inicio_idx" ON "turno" ("organization_id","inicio");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "turno_contacto_idx" ON "turno" ("organization_id","contact_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "turno_ofrecido" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE cascade,
  "conversation_id" text NOT NULL REFERENCES "conversation"("id") ON DELETE cascade,
  "inicio" timestamp NOT NULL,
  "profesional_id" text NOT NULL REFERENCES "turno_profesional"("id") ON DELETE cascade,
  "tipo_id" text NOT NULL REFERENCES "turno_tipo"("id") ON DELETE cascade,
  "etiqueta" text NOT NULL,
  "ofrecido_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "turno_ofrecido_conv_idx" ON "turno_ofrecido" ("conversation_id","inicio");
