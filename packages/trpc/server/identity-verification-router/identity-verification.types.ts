import { z } from 'zod';

export const ZFindEnvelopeIdentityVerificationsRequestSchema = z.object({
  envelopeId: z.string().min(1),
});

export const ZRecipientIdentityActionRequestSchema = z.object({
  envelopeId: z.string().min(1),
  recipientId: z.number().int(),
});

export type TFindEnvelopeIdentityVerificationsRequest = z.infer<typeof ZFindEnvelopeIdentityVerificationsRequestSchema>;
export type TRecipientIdentityActionRequest = z.infer<typeof ZRecipientIdentityActionRequestSchema>;
