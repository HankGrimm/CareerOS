-- Progressive multi-user isolation migration.
-- All existing rows stay untouched; ownership is backfilled by ensureBootstrapAdmin()
-- at application startup so no resume / job / application / interview data is lost.

CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");

CREATE TABLE "Session" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE INDEX "Session_userId_idx" ON "Session"("userId");
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

ALTER TABLE "Resume" ADD COLUMN "userId" TEXT;
CREATE INDEX "Resume_userId_idx" ON "Resume"("userId");

ALTER TABLE "ResumeVersion" ADD COLUMN "userId" TEXT;
CREATE INDEX "ResumeVersion_userId_idx" ON "ResumeVersion"("userId");

ALTER TABLE "Job" ADD COLUMN "userId" TEXT;
CREATE INDEX "Job_userId_idx" ON "Job"("userId");

ALTER TABLE "Application" ADD COLUMN "userId" TEXT;
CREATE INDEX "Application_userId_idx" ON "Application"("userId");

ALTER TABLE "InterviewSession" ADD COLUMN "userId" TEXT;
CREATE INDEX "InterviewSession_userId_idx" ON "InterviewSession"("userId");

ALTER TABLE "InterviewPreparation" ADD COLUMN "userId" TEXT;
CREATE INDEX "InterviewPreparation_userId_idx" ON "InterviewPreparation"("userId");

-- Settings keeps its existing singleton row; it is claimed by the bootstrap admin,
-- and every later user gets one Settings row identified by userId.
CREATE UNIQUE INDEX "Settings_userId_key" ON "Settings"("userId");
CREATE INDEX "Settings_userId_idx" ON "Settings"("userId");

ALTER TABLE "AgentThread" ADD COLUMN "userId" TEXT;
CREATE INDEX "AgentThread_userId_idx" ON "AgentThread"("userId");

ALTER TABLE "TrashSnapshot" ADD COLUMN "userId" TEXT;
CREATE INDEX "TrashSnapshot_userId_idx" ON "TrashSnapshot"("userId");
