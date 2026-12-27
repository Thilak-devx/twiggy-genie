-- CreateTable
CREATE TABLE "delivery_address_consents" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "consent_token" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_address_consents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "delivery_address_consents_consent_token_key" ON "delivery_address_consents"("consent_token");
CREATE INDEX "delivery_address_consents_user_id_status_idx" ON "delivery_address_consents"("user_id", "status");
CREATE INDEX "delivery_address_consents_expires_at_idx" ON "delivery_address_consents"("expires_at");

-- AddForeignKey
ALTER TABLE "delivery_address_consents" ADD CONSTRAINT "delivery_address_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
