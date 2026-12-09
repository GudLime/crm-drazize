-- 0082 — 073: leads de la web y conversiones para Google Ads (bandera
-- LEADS_WEB). Aditiva: sin la bandera las tablas quedan vacías.
CREATE TABLE IF NOT EXISTS "lead_web_ajustes" (
	"organization_id" text PRIMARY KEY NOT NULL REFERENCES "organization"("id") ON DELETE cascade,
	"clave" text NOT NULL UNIQUE,
	"sitios" text DEFAULT '' NOT NULL,
	"google_activo" boolean DEFAULT false NOT NULL,
	"google_usuario" text NOT NULL,
	"google_clave" jsonb NOT NULL,
	"conversiones" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"moneda" text DEFAULT 'ARS' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lead_web" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE cascade,
	"ref" text NOT NULL,
	"nombre" text NOT NULL,
	"apellido" text DEFAULT '' NOT NULL,
	"canal" text NOT NULL,
	"origen_web" text,
	"origen" text,
	"boton" text,
	"motivo" text,
	"gclid" text,
	"gbraid" text,
	"wbraid" text,
	"campana" text,
	"palabra_clave" text,
	"ga_cid" text,
	"contact_id" text REFERENCES "contact"("id") ON DELETE set null,
	"conversation_id" text REFERENCES "conversation"("id") ON DELETE set null,
	"oportunidad_id" text REFERENCES "oportunidad"("id") ON DELETE set null,
	"vinculo" text,
	"vinculado_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_web_ref_uq" ON "lead_web" ("organization_id", "ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_web_contacto_idx" ON "lead_web" ("organization_id", "contact_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_web_oportunidad_idx" ON "lead_web" ("organization_id", "oportunidad_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_web_creado_idx" ON "lead_web" ("organization_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lead_web_conversion" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL REFERENCES "organization"("id") ON DELETE cascade,
	"lead_web_id" text NOT NULL REFERENCES "lead_web"("id") ON DELETE cascade,
	"oportunidad_id" text REFERENCES "oportunidad"("id") ON DELETE set null,
	"etapa" text NOT NULL,
	"ocurrio_at" timestamp NOT NULL,
	"valor_centavos" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_web_conversion_uq" ON "lead_web_conversion" ("organization_id", "lead_web_id", "etapa");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_web_conversion_fecha_idx" ON "lead_web_conversion" ("organization_id", "ocurrio_at");
