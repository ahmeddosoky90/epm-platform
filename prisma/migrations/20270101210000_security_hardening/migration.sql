-- Access is switched off per workspace, so the administrator of one workspace cannot shut someone out of another.
ALTER TABLE "WorkspaceMember" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
UPDATE "WorkspaceMember" m SET "isActive" = false FROM "User" u WHERE u."id" = m."userId" AND NOT u."isActive";
ALTER TABLE "User" DROP COLUMN "isActive";

-- The workspace that created an account manages its sign-in (password links, unlocking, name). For existing accounts that is the first one they joined.
ALTER TABLE "User" ADD COLUMN "homeWorkspaceId" TEXT;
ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);
ALTER TABLE "PasswordResetToken" ADD COLUMN "shown" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD CONSTRAINT "User_homeWorkspaceId_fkey" FOREIGN KEY ("homeWorkspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "User_homeWorkspaceId_idx" ON "User"("homeWorkspaceId");
UPDATE "User" u SET "homeWorkspaceId" = (SELECT m."workspaceId" FROM "WorkspaceMember" m WHERE m."userId" = u."id" ORDER BY m."createdAt", m."id" LIMIT 1);

-- Supabase publishes the public schema through a web API. Only the app, which owns the tables, may use them: no policies means nobody else can.
DO $$
DECLARE t record; r text;
BEGIN
  FOR t IN SELECT c.oid::regclass AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t.name);
  END LOOP;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- Two workspaces may both have a project ABC, so both have an issue ABC-1
DROP INDEX "Issue_key_key";
CREATE INDEX "Issue_key_idx" ON "Issue"("key");
