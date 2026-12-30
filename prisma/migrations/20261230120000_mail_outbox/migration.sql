-- Messages waiting for the send-mail Supabase function. Rows last seconds: the function deletes each one as it sends it.
CREATE TABLE "MailOutbox" (
    "id" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "html" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MailOutbox_pkey" PRIMARY KEY ("id")
);
-- No policies: only the table owner (the app and the function) can read or write it, never Supabase's public API.
ALTER TABLE "MailOutbox" ENABLE ROW LEVEL SECURITY;
