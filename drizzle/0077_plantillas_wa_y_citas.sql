-- v9 — Plantillas de WhatsApp: qué dato del CRM va en cada variable
-- ({{1}}, {{2}}…). Un elemento por variable, en orden: «nombre», «edificio»,
-- «ambientes», «vendedor», «fecha_visita», «unidad» o «texto:<fijo>».
ALTER TABLE "template" ADD COLUMN IF NOT EXISTS "mapeo" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- v9 — Un WhatsApp de una tarea puede ser una plantilla (con sus valores).
ALTER TABLE "tarea_venta" ADD COLUMN IF NOT EXISTS "wa_plantilla" jsonb;--> statement-breakpoint
-- v9 — Las visitas viejas sin edificio toman el de su oportunidad, cuando esa
-- oportunidad tiene uno solo. La oportunidad es la abierta del contacto o, si
-- no hay, la última. Re-ejecutable: solo toca las que siguen sin edificio.
WITH op AS (
  SELECT DISTINCT ON (o.contact_id) o.contact_id, o.id, o.edificio_id
  FROM "oportunidad" o
  WHERE o.contact_id IS NOT NULL
  ORDER BY o.contact_id, (o.cerrada_at IS NULL) DESC, o.updated_at DESC
), unico AS (
  SELECT op.contact_id,
    CASE
      WHEN (SELECT count(*) FROM "oportunidad_edificio" oe WHERE oe.oportunidad_id = op.id) = 1
        THEN (SELECT oe.edificio_id FROM "oportunidad_edificio" oe WHERE oe.oportunidad_id = op.id)
      WHEN (SELECT count(*) FROM "oportunidad_edificio" oe WHERE oe.oportunidad_id = op.id) = 0
        THEN op.edificio_id
      ELSE NULL
    END AS edificio_id
  FROM op
)
UPDATE "booking" b
SET "edificio_id" = u.edificio_id, "modo" = coalesce(b."modo", 'visita')
FROM unico u
WHERE b."contact_id" = u.contact_id
  AND b."kind" = 'session'
  AND b."edificio_id" IS NULL
  AND coalesce(b."modo", 'visita') = 'visita'
  AND u.edificio_id IS NOT NULL;
