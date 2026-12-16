-- AlterEnum
ALTER TYPE "TransactionStatus" ADD VALUE 'AUTHORIZED';

-- AlterEnum
ALTER TYPE "TransferStatus" ADD VALUE 'AUTHORIZED';

-- AlterTable
ALTER TABLE "deposits" ADD COLUMN     "failure_reason" TEXT,
ADD COLUMN     "reconciled_at" TIMESTAMP(3),
ADD COLUMN     "risk_decision" JSONB,
ADD COLUMN     "submitted_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN     "authorized_at" TIMESTAMP(3),
ADD COLUMN     "failure_reason" TEXT,
ADD COLUMN     "reconciled_at" TIMESTAMP(3),
ADD COLUMN     "risk_decision" JSONB,
ADD COLUMN     "submitted_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "withdrawals" ADD COLUMN     "authorized_at" TIMESTAMP(3),
ADD COLUMN     "failure_reason" TEXT,
ADD COLUMN     "reconciled_at" TIMESTAMP(3),
ADD COLUMN     "risk_decision" JSONB,
ADD COLUMN     "submitted_at" TIMESTAMP(3);
