-- CreateTable
CREATE TABLE "delivery_address_consents" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "consent_token" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expires_at" DATETIME NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "delivery_address_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "delivery_address_consents_consent_token_key" ON "delivery_address_consents"("consent_token");
CREATE INDEX "delivery_address_consents_user_id_status_idx" ON "delivery_address_consents"("user_id", "status");
CREATE INDEX "delivery_address_consents_expires_at_idx" ON "delivery_address_consents"("expires_at");
