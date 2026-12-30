import { PrismaClient } from "@prisma/client";

import { getCurrentUserId } from "@/lib/auth/current-user";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const database =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = database;
}

// ponytail: filter top-level reads/writes once; relations retain context for restoration.
// Raw SQL writers must check deletedAt explicitly.
const trashModels = new Set(["ResumeVersion", "Application", "InterviewSession", "InterviewPreparation", "AgentThread"]);
const activeOperations = new Set(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy", "update", "updateMany"]);

// Every business table carries an optional userId for progressive migration.
// When a request has an authenticated user (injected by src/proxy.ts), all reads and
// writes are scoped to that user, and new rows are stamped with their owner.
const userOwnedModels = new Set([
  "Resume",
  "ResumeVersion",
  "Job",
  "Application",
  "InterviewSession",
  "InterviewPreparation",
  "Settings",
  "AgentThread",
  "TrashSnapshot",
  "CareerProfile",
  "CareerFact",
  "CareerFactField",
  "CareerFactSource",
  "CareerFactVersion",
  "CareerEvidence",
  "CareerFactEvidence",
  "CareerPreference",
  "GrowthEntry",
  "CareerStoryDraft",
  "CareerExpression",
  "CareerExpressionFactRef",
  "ResumeFactLink",
  "AiJob",
  "AiReview",
]);
const whereOperations = new Set([
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany",
  "count", "aggregate", "groupBy", "update", "updateMany", "delete", "deleteMany",
]);

export const prisma = database.$extends({
  query: { $allModels: { async $allOperations({ model, operation, args, query }) {
    if (trashModels.has(model) && activeOperations.has(operation)) {
      const filtered = args as { where?: Record<string, unknown> };
      filtered.where = { ...filtered.where, deletedAt: null };
    }
    if (model && userOwnedModels.has(model)) {
      const userId = await getCurrentUserId();
      if (userId) {
        const payload = args as {
          where?: Record<string, unknown>;
          data?: Record<string, unknown>;
          create?: Record<string, unknown>;
        };
        if (whereOperations.has(operation) && !("userId" in (payload.where ?? {}))) {
          // Scoping must not depend on the caller having written a `where`: a bare
          // findMany/count/updateMany would otherwise return or touch every user's rows.
          payload.where = { ...payload.where, userId };
        }
        if ((operation === "create" || operation === "upsert") && payload.data && !Array.isArray(payload.data) && !("userId" in payload.data)) {
          payload.data = { ...payload.data, userId };
        }
        if (operation === "upsert" && payload.create && !("userId" in payload.create)) {
          payload.create = { ...payload.create, userId };
        }
      }
    }
    return query(args);
  } } },
}) as unknown as PrismaClient;
