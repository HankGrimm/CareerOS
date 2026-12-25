-- P3: Career Storyteller draft persistence (additive only).
-- Drafts are explicit proposal records; they never write CareerFact until a user confirms
-- required fields and calls commitCareerFacts with a matching idempotency key.

CREATE TABLE "CareerStoryDraft" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "profileId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'EXTRACTING',
    "sourceText" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "threadId" TEXT NOT NULL DEFAULT '',
    "messageId" TEXT NOT NULL DEFAULT '',
    "interviewSessionId" TEXT NOT NULL DEFAULT '',
    "questionId" TEXT NOT NULL DEFAULT '',
    "resumeVersionId" TEXT NOT NULL DEFAULT '',
    "items" JSONB NOT NULL,
    "missingFields" JSONB NOT NULL,
    "conflicts" JSONB NOT NULL,
    "questions" JSONB NOT NULL,
    "idempotencyKey" TEXT NOT NULL DEFAULT '',
    "committedAt" DATETIME,
    "committedFactIds" JSONB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CareerStoryDraft_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CareerProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CareerStoryDraft_userId_idx" ON "CareerStoryDraft"("userId");
CREATE INDEX "CareerStoryDraft_profileId_status_updatedAt_idx" ON "CareerStoryDraft"("profileId", "status", "updatedAt");
CREATE INDEX "CareerStoryDraft_threadId_idx" ON "CareerStoryDraft"("threadId");
CREATE INDEX "CareerStoryDraft_idempotencyKey_idx" ON "CareerStoryDraft"("idempotencyKey");
