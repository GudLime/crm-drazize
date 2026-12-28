ALTER TABLE "conversation" ADD COLUMN IF NOT EXISTS "seguimiento_texto" text;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN IF NOT EXISTS "seguimiento_para" timestamp;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN IF NOT EXISTS "seguimiento_guardado_at" timestamp;
