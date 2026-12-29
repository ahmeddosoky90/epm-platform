-- Boards kept the ids of deleted statuses, and then refused every change to their columns.
UPDATE "BoardColumn" c
SET "statusIds" = ARRAY(SELECT s.id FROM unnest(c."statusIds") WITH ORDINALITY AS s(id, n) WHERE EXISTS (SELECT 1 FROM "WorkflowStatus" w WHERE w.id = s.id) ORDER BY s.n)
WHERE EXISTS (SELECT 1 FROM unnest(c."statusIds") AS s(id) WHERE NOT EXISTS (SELECT 1 FROM "WorkflowStatus" w WHERE w.id = s.id));
