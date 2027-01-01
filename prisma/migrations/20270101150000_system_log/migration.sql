-- Errors, warnings and milestones of the running system, kept 30 days (src/lib/log.ts).
CREATE TABLE "SystemLog" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "level" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "message" TEXT,
    "requestId" TEXT,
    "method" TEXT,
    "path" TEXT,
    "userId" TEXT,
    "workspaceId" TEXT,
    "data" JSONB,
    "stack" TEXT,
    "release" TEXT,

    CONSTRAINT "SystemLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SystemLog_createdAt_idx" ON "SystemLog"("createdAt");
CREATE INDEX "SystemLog_event_createdAt_idx" ON "SystemLog"("event", "createdAt");
CREATE INDEX "SystemLog_requestId_idx" ON "SystemLog"("requestId");
-- No policies: only the table owner (the app) can read or write it, never Supabase's public API.
ALTER TABLE "SystemLog" ENABLE ROW LEVEL SECURITY;
