import { NEXT_PUBLIC_WEBAPP_URL } from '@documenso/lib/constants/app';
import { AppErrorCode } from '@documenso/lib/errors/app-error';
import type { TRecipientAccessAuthTypes } from '@documenso/lib/types/document-auth';
import { createRecipientAuthOptions } from '@documenso/lib/utils/document-auth';
import { mapSecondaryIdToDocumentId } from '@documenso/lib/utils/envelope';
import { prisma } from '@documenso/prisma';
import { seedPendingDocumentWithFullFields } from '@documenso/prisma/seed/documents';
import { seedTestEmail, seedUser } from '@documenso/prisma/seed/users';
import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { RecipientIdentityVerificationStatus, SigningStatus } from '@prisma/client';

import { apiSignin, WEBAPP_ORIGIN_HEADERS } from '../fixtures/authentication';

test.describe.configure({ mode: 'parallel', timeout: 60000 });

const WEBAPP_BASE_URL = NEXT_PUBLIC_WEBAPP_URL();

const seedIdentityDocument = async (accessAuth: TRecipientAccessAuthTypes[]) => {
  const { user: owner, team } = await seedUser();

  const { document, recipients } = await seedPendingDocumentWithFullFields({
    owner,
    teamId: team.id,
    recipients: [seedTestEmail()],
    recipientsCreateOptions: [
      {
        authOptions: createRecipientAuthOptions({ accessAuth, actionAuth: [] }),
      },
    ],
    fields: [],
  });

  return {
    owner,
    team,
    envelopeId: document.id,
    documentId: mapSecondaryIdToDocumentId(document.secondaryId),
    recipient: recipients[0],
  };
};

const completeDocument = async (
  request: APIRequestContext,
  { documentId, token }: { documentId: number; token: string },
) => {
  const res = await request.post(`${WEBAPP_BASE_URL}/api/trpc/recipient.completeDocumentWithToken`, {
    headers: {
      ...WEBAPP_ORIGIN_HEADERS,
      'content-type': 'application/json',
    },
    data: JSON.stringify({ json: { token, documentId } }),
  });

  const body = await res.json();

  return res.ok() ? String(body.result.data.json.status) : String(body.error.json.data.code);
};

test('[DOCUMENT_AUTH]: identity verification hides the document and blocks completion until verified', async ({
  page,
  request,
}) => {
  const { documentId, recipient } = await seedIdentityDocument(['IDENTITY_SELFIE']);

  await page.goto(`/sign/${recipient.token}`);

  await expect(page.getByTestId('identity-consent')).toBeVisible();

  expect(await completeDocument(request, { documentId, token: recipient.token })).toBe(AppErrorCode.UNAUTHORIZED);

  await prisma.recipientIdentityVerification.create({
    data: {
      recipientId: recipient.id,
      envelopeId: recipient.envelopeId,
      status: RecipientIdentityVerificationStatus.VERIFIED,
      verifiedAt: new Date(),
    },
  });

  await page.reload();

  await expect(page.getByTestId('identity-consent')).not.toBeVisible();

  expect(await completeDocument(request, { documentId, token: recipient.token })).toBe(SigningStatus.SIGNED);
});

test('[DOCUMENT_AUTH]: a blocked recipient cannot submit more identity evidence', async ({ request }) => {
  const { recipient } = await seedIdentityDocument(['IDENTITY_SELFIE']);

  await prisma.recipientIdentityVerification.create({
    data: {
      recipientId: recipient.id,
      envelopeId: recipient.envelopeId,
      status: RecipientIdentityVerificationStatus.BLOCKED,
      attempts: 3,
    },
  });

  const res = await request.post(`${WEBAPP_BASE_URL}/api/identity/token/${recipient.token}/evidence`, {
    headers: WEBAPP_ORIGIN_HEADERS,
    multipart: {
      consent: '1',
    },
  });

  expect(res.status()).toBe(423);
});

test('[DOCUMENT_AUTH]: identity photos are only visible to the envelope team', async ({ page, request }) => {
  const { envelopeId, team, recipient } = await seedIdentityDocument(['IDENTITY_SELFIE']);
  const { user: outsider, team: outsiderTeam } = await seedUser();

  const verification = await prisma.recipientIdentityVerification.create({
    data: {
      recipientId: recipient.id,
      envelopeId,
      evidence: {
        create: {
          attempt: 1,
          kind: 'document_front',
          storageType: 'BYTES_64',
          storageData: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]).toString('base64'),
          mimeType: 'image/jpeg',
          sha256: '0'.repeat(64),
          size: 12,
        },
      },
    },
    include: {
      evidence: true,
    },
  });

  const photoPath = `/api/identity/envelope/${envelopeId}/evidence/${verification.evidence[0].id}`;

  expect((await request.get(`${WEBAPP_BASE_URL}${photoPath}?teamId=${team.id}`)).status()).toBe(401);

  await apiSignin({ page, email: outsider.email });

  const outsiderResponse = await page.request.get(`${WEBAPP_BASE_URL}${photoPath}?teamId=${outsiderTeam.id}`);

  expect(outsiderResponse.status()).not.toBe(200);
});
