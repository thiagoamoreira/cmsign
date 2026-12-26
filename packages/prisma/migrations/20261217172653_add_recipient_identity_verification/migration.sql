-- CreateEnum
CREATE TYPE "RecipientIdentityVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'BLOCKED');

-- CreateTable
CREATE TABLE "RecipientIdentityVerification" (
    "id" TEXT NOT NULL,
    "recipientId" INTEGER NOT NULL,
    "envelopeId" TEXT NOT NULL,
    "status" "RecipientIdentityVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "faceMatchScore" DOUBLE PRECISION,
    "challenge" JSONB,
    "challengeIssuedAt" TIMESTAMP(3),
    "consentAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "approvedByUserId" INTEGER,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecipientIdentityVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecipientIdentityEvidence" (
    "id" TEXT NOT NULL,
    "verificationId" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "storageType" "DocumentDataType",
    "storageData" TEXT,
    "mimeType" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecipientIdentityEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecipientIdentityVerification_recipientId_key" ON "RecipientIdentityVerification"("recipientId");

-- CreateIndex
CREATE INDEX "RecipientIdentityVerification_envelopeId_idx" ON "RecipientIdentityVerification"("envelopeId");

-- CreateIndex
CREATE INDEX "RecipientIdentityEvidence_verificationId_idx" ON "RecipientIdentityEvidence"("verificationId");

-- AddForeignKey
ALTER TABLE "RecipientIdentityVerification" ADD CONSTRAINT "RecipientIdentityVerification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Recipient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipientIdentityVerification" ADD CONSTRAINT "RecipientIdentityVerification_envelopeId_fkey" FOREIGN KEY ("envelopeId") REFERENCES "Envelope"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipientIdentityEvidence" ADD CONSTRAINT "RecipientIdentityEvidence_verificationId_fkey" FOREIGN KEY ("verificationId") REFERENCES "RecipientIdentityVerification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
