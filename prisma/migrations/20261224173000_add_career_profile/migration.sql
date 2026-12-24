-- P1: Career profile data layer (additive only; no existing table/column is altered).
-- All new tables carry userId so the request-scoped isolation in src/lib/db.ts applies.
-- Explicit deletedAt indexes are added per CAREER_PROFILE_DESIGN.md §2.
-- P7 may add CareerFact / CareerEvidence / CareerPreference / GrowthEntry to trashModels;
-- until then profile-repository.ts filters deletedAt explicitly.

CREATE TABLE "CareerProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "name" TEXT NOT NULL DEFAULT '',
    "headline" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "CareerProfile_userId_key" ON "CareerProfile"("userId");
CREATE INDEX "CareerProfile_userId_idx" ON "CareerProfile"("userId");

CREATE TABLE "CareerFact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "profileId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "title" TEXT NOT NULL DEFAULT '',
    "data" JSONB NOT NULL,
    "identityKey" TEXT NOT NULL DEFAULT '',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "startDate" TEXT NOT NULL DEFAULT '',
    "endDate" TEXT NOT NULL DEFAULT '',
    "confirmedAt" DATETIME,
    "confirmedBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "CareerFact_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CareerProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CareerFact_userId_idx" ON "CareerFact"("userId");
CREATE INDEX "CareerFact_profileId_kind_status_idx" ON "CareerFact"("profileId", "kind", "status");
CREATE INDEX "CareerFact_profileId_status_updatedAt_idx" ON "CareerFact"("profileId", "status", "updatedAt");
CREATE INDEX "CareerFact_identityKey_idx" ON "CareerFact"("identityKey");
CREATE INDEX "CareerFact_deletedAt_idx" ON "CareerFact"("deletedAt");

CREATE TABLE "CareerFactField" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "factId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AI_INFERRED',
    "value" JSONB,
    "note" TEXT NOT NULL DEFAULT '',
    "sourceId" TEXT,
    "confirmedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CareerFactField_factId_path_key" UNIQUE ("factId", "path"),
    CONSTRAINT "CareerFactField_factId_fkey" FOREIGN KEY ("factId") REFERENCES "CareerFact" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CareerFactField_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "CareerFactSource" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "CareerFactField_userId_idx" ON "CareerFactField"("userId");
CREATE INDEX "CareerFactField_status_updatedAt_idx" ON "CareerFactField"("status", "updatedAt");

CREATE TABLE "CareerFactSource" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "factId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "refType" TEXT NOT NULL DEFAULT '',
    "refId" TEXT NOT NULL DEFAULT '',
    "quote" TEXT NOT NULL DEFAULT '',
    "capturedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "CareerFactSource_factId_fkey" FOREIGN KEY ("factId") REFERENCES "CareerFact" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CareerFactSource_userId_idx" ON "CareerFactSource"("userId");
CREATE INDEX "CareerFactSource_factId_idx" ON "CareerFactSource"("factId");
CREATE INDEX "CareerFactSource_type_refType_refId_idx" ON "CareerFactSource"("type", "refType", "refId");

CREATE TABLE "CareerFactVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "factId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "changeReason" TEXT NOT NULL DEFAULT '',
    "actor" TEXT NOT NULL DEFAULT 'user',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CareerFactVersion_factId_version_key" UNIQUE ("factId", "version"),
    CONSTRAINT "CareerFactVersion_factId_fkey" FOREIGN KEY ("factId") REFERENCES "CareerFact" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CareerFactVersion_userId_idx" ON "CareerFactVersion"("userId");
CREATE INDEX "CareerFactVersion_factId_createdAt_idx" ON "CareerFactVersion"("factId", "createdAt");

CREATE TABLE "CareerEvidence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "profileId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "url" TEXT NOT NULL DEFAULT '',
    "filePath" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "issuedAt" TEXT NOT NULL DEFAULT '',
    "issuer" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "CareerEvidence_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CareerProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CareerEvidence_userId_idx" ON "CareerEvidence"("userId");
CREATE INDEX "CareerEvidence_profileId_kind_idx" ON "CareerEvidence"("profileId", "kind");
CREATE INDEX "CareerEvidence_deletedAt_idx" ON "CareerEvidence"("deletedAt");

CREATE TABLE "CareerFactEvidence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "factId" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "relation" TEXT NOT NULL DEFAULT 'proves',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CareerFactEvidence_factId_evidenceId_key" UNIQUE ("factId", "evidenceId"),
    CONSTRAINT "CareerFactEvidence_factId_fkey" FOREIGN KEY ("factId") REFERENCES "CareerFact" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CareerFactEvidence_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "CareerEvidence" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CareerFactEvidence_userId_idx" ON "CareerFactEvidence"("userId");
CREATE INDEX "CareerFactEvidence_evidenceId_idx" ON "CareerFactEvidence"("evidenceId");

CREATE TABLE "CareerPreference" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "profileId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "sourceId" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "CareerPreference_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CareerProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CareerPreference_userId_idx" ON "CareerPreference"("userId");
CREATE INDEX "CareerPreference_profileId_category_idx" ON "CareerPreference"("profileId", "category");
CREATE INDEX "CareerPreference_deletedAt_idx" ON "CareerPreference"("deletedAt");

CREATE TABLE "GrowthEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "profileId" TEXT NOT NULL,
    "occurredAt" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "relatedFactId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "sourceId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "GrowthEntry_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CareerProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "GrowthEntry_userId_idx" ON "GrowthEntry"("userId");
CREATE INDEX "GrowthEntry_profileId_occurredAt_idx" ON "GrowthEntry"("profileId", "occurredAt");
CREATE INDEX "GrowthEntry_deletedAt_idx" ON "GrowthEntry"("deletedAt");
