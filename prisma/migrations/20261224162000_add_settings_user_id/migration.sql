-- Add the missing Settings.userId column (indexes were created by the previous migration).
ALTER TABLE "Settings" ADD COLUMN "userId" TEXT;
