-- Magpie-style sampling / thinking knobs. Additive only; existing rows keep defaults.
ALTER TABLE "Settings" ADD COLUMN "aiTopP" REAL NOT NULL DEFAULT 1;
ALTER TABLE "Settings" ADD COLUMN "aiMaxOutputTokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Settings" ADD COLUMN "aiThinking" TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE "Settings" ADD COLUMN "aiExtraBody" TEXT NOT NULL DEFAULT '';
