-- CreateTable
CREATE TABLE "wallet_verification_challenges" (
    "id" UUID NOT NULL,
    "wallet_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "nonce" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_verification_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wallet_verification_challenges_nonce_key" ON "wallet_verification_challenges"("nonce");

-- CreateIndex
CREATE INDEX "wallet_verification_challenges_wallet_id_expires_at_idx" ON "wallet_verification_challenges"("wallet_id", "expires_at");

-- CreateIndex
CREATE INDEX "wallet_verification_challenges_user_id_idx" ON "wallet_verification_challenges"("user_id");

-- AddForeignKey
ALTER TABLE "wallet_verification_challenges" ADD CONSTRAINT "wallet_verification_challenges_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "wallets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_verification_challenges" ADD CONSTRAINT "wallet_verification_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
