-- CreateTable
CREATE TABLE "AiReview" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "kind" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "issueCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "AiReview_userId_createdAt_idx" ON "AiReview"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AiReview_createdAt_idx" ON "AiReview"("createdAt");
