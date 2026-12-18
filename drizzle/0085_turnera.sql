ALTER TABLE "turno" ADD COLUMN IF NOT EXISTS "medio_pago" text;--> statement-breakpoint
ALTER TABLE "turno" ADD COLUMN IF NOT EXISTS "nota_interna" text;--> statement-breakpoint
ALTER TABLE "turno" ADD COLUMN IF NOT EXISTS "nota_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "turno" ADD COLUMN IF NOT EXISTS "nota_respuesta" text;--> statement-breakpoint
ALTER TABLE "turno" ADD COLUMN IF NOT EXISTS "respuesta_at" timestamp with time zone;
