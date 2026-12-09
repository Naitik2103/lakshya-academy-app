ALTER TABLE "payment_links"
ADD COLUMN IF NOT EXISTS "encryptedToken" TEXT;