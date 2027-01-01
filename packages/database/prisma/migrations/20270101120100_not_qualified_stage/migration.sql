-- Apart from the migration before it, because PostgreSQL cannot use a new enum value in the transaction that adds it.

-- A stage someone already made with this name gets the new meaning.
UPDATE "LeadStage" SET "category" = 'NOT_QUALIFIED', "isActive" = true, "updatedAt" = now()
WHERE lower("name") = 'not qualified' AND NOT "isDefault";

-- Only where the pipeline exists. A new installation gets every stage from the seed.
INSERT INTO "LeadStage" ("id", "name", "color", "position", "category", "requiredFields", "updatedAt")
SELECT gen_random_uuid(), 'Not Qualified', 'pink', max("position") + 1, 'NOT_QUALIFIED', ARRAY[]::text[], now()
FROM "LeadStage"
HAVING count(*) > 0 AND count(*) FILTER (WHERE lower("name") = 'not qualified') = 0;
