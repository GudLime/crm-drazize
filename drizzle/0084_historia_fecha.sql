-- 0084 — Coexistencia: la historia importada fallaba al guardar la fecha del
-- último mensaje y las conversaciones quedaban sin `last_message_at`. Se
-- completa con el último mensaje guardado. Re-ejecutable: solo toca las que
-- quedaron atrás.
UPDATE "conversation" c
SET "last_message_at" = m."ultimo"
FROM (
  SELECT "conversation_id", max(coalesce("wa_timestamp", "created_at")) AS "ultimo"
  FROM "message"
  GROUP BY "conversation_id"
) m
WHERE m."conversation_id" = c."id"
  AND (c."last_message_at" IS NULL OR c."last_message_at" < m."ultimo");
