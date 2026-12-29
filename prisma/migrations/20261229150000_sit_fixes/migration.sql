-- Numbers created at the same moment could be duplicated. Keep the oldest and give the others the next free numbers.
WITH d AS (
  SELECT "id", "projectId", ROW_NUMBER() OVER (PARTITION BY "projectId", "number" ORDER BY "createdAt", "id") AS n FROM "public"."Risk"
), m AS (SELECT "projectId", MAX("number") AS mx FROM "public"."Risk" GROUP BY "projectId"),
r AS (SELECT d."id", m.mx + ROW_NUMBER() OVER (PARTITION BY d."projectId" ORDER BY d."id") AS num FROM d JOIN m USING ("projectId") WHERE d.n > 1)
UPDATE "public"."Risk" t SET "number" = r.num FROM r WHERE t."id" = r."id";

WITH d AS (
  SELECT "id", "projectId", ROW_NUMBER() OVER (PARTITION BY "projectId", "number" ORDER BY "createdAt", "id") AS n FROM "public"."ChangeRequest"
), m AS (SELECT "projectId", MAX("number") AS mx FROM "public"."ChangeRequest" GROUP BY "projectId"),
r AS (SELECT d."id", m.mx + ROW_NUMBER() OVER (PARTITION BY d."projectId" ORDER BY d."id") AS num FROM d JOIN m USING ("projectId") WHERE d.n > 1)
UPDATE "public"."ChangeRequest" t SET "number" = r.num FROM r WHERE t."id" = r."id";

-- AlterTable
ALTER TABLE "public"."Approval" ADD COLUMN     "supersededAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "public"."User" ADD COLUMN     "avatarKey" TEXT,
ADD COLUMN     "notificationPrefs" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "public"."SavedReport" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SavedReport_workspaceId_ownerId_idx" ON "public"."SavedReport"("workspaceId", "ownerId");

-- CreateIndex
CREATE INDEX "Approval_gateId_idx" ON "public"."Approval"("gateId");

-- CreateIndex
CREATE INDEX "Approval_changeRequestId_idx" ON "public"."Approval"("changeRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "ChangeRequest_projectId_number_key" ON "public"."ChangeRequest"("projectId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Risk_projectId_number_key" ON "public"."Risk"("projectId", "number");

-- AddForeignKey
ALTER TABLE "public"."SavedReport" ADD CONSTRAINT "SavedReport_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "public"."Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

