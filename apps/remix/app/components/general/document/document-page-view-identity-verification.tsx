import { formatPath } from '@documenso/lib/constants/app';
import { trpc } from '@documenso/trpc/react';
import { cn } from '@documenso/ui/lib/utils';
import { Badge } from '@documenso/ui/primitives/badge';
import { Button } from '@documenso/ui/primitives/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@documenso/ui/primitives/dialog';
import { useToast } from '@documenso/ui/primitives/use-toast';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Trans } from '@lingui/react/macro';
import { SigningStatus } from '@prisma/client';
import { ShieldCheckIcon } from 'lucide-react';
import { DateTime } from 'luxon';
import { useState } from 'react';

import { useCurrentTeam } from '~/providers/team';

export type DocumentPageViewIdentityVerificationProps = {
  envelopeId: string;
};

/**
 * CM Sign: identity verification status of each recipient, with the photos for review and the
 * manual actions a team member can take when a recipient is stuck.
 */
export const DocumentPageViewIdentityVerification = ({ envelopeId }: DocumentPageViewIdentityVerificationProps) => {
  const { _, i18n } = useLingui();
  const { toast } = useToast();
  const team = useCurrentTeam();

  const [reviewRecipientId, setReviewRecipientId] = useState<number | null>(null);

  const { data: verifications, refetch } = trpc.identityVerification.find.useQuery({ envelopeId });

  const onSuccess = async () => {
    await refetch();
  };

  const onError = () => {
    toast({
      title: _(msg`Something went wrong`),
      description: _(msg`The identity verification could not be updated. Please try again.`),
      variant: 'destructive',
    });
  };

  const { mutate: approve, isPending: isApproving } = trpc.identityVerification.approve.useMutation({
    onSuccess,
    onError,
  });

  const { mutate: reset, isPending: isResetting } = trpc.identityVerification.reset.useMutation({
    onSuccess,
    onError,
  });

  if (!verifications || verifications.length === 0) {
    return null;
  }

  const reviewed = verifications.find((item) => item.recipientId === reviewRecipientId);

  const evidenceUrl = (evidenceId: string) =>
    formatPath(`/api/identity/envelope/${envelopeId}/evidence/${evidenceId}?teamId=${team.id}`);

  const evidenceLabel = (kind: string) => {
    if (kind === 'document_front') {
      return _(msg`Document front`);
    }

    if (kind === 'document_back') {
      return _(msg`Document back`);
    }

    return _(msg`Selfie ${kind.replace('selfie_', '')}`);
  };

  return (
    <section className="flex flex-col rounded-xl border border-border bg-widget dark:bg-background">
      <div className="flex flex-row items-center gap-2 px-4 py-3">
        <ShieldCheckIcon className="h-4 w-4 text-foreground" />
        <h1 className="font-medium text-foreground">
          <Trans>Identity verification</Trans>
        </h1>
      </div>

      <ul className="divide-y border-t text-muted-foreground">
        {verifications.map((item) => (
          <li key={item.recipientId} className="flex flex-col gap-2 px-4 py-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-foreground">{item.name || item.email}</p>
                <p className="text-xs">
                  {item.method === 'FACE_MATCH' ? <Trans>ID + selfie + face match</Trans> : <Trans>ID + selfie</Trans>}
                  {item.faceMatchScore !== null && <> · {Math.round(item.faceMatchScore * 100)}%</>}
                </p>
                {item.documentNameMatch !== null && (
                  <p className={cn('text-xs', { 'text-destructive': !item.documentNameMatch })}>
                    {item.documentNameMatch ? (
                      <Trans>Name found on the document</Trans>
                    ) : (
                      <Trans>Name not found on the document</Trans>
                    )}
                  </p>
                )}
              </div>

              {item.status === 'VERIFIED' && (
                <Badge variant="default" size="small">
                  {item.approvedManually ? <Trans>Approved manually</Trans> : <Trans>Verified</Trans>}
                </Badge>
              )}

              {item.status === 'BLOCKED' && (
                <Badge variant="destructive" size="small">
                  <Trans>Blocked</Trans>
                </Badge>
              )}

              {item.status === 'PENDING' && (
                <Badge variant="neutral" size="small">
                  <Trans>
                    Pending ({item.attempts}/{item.maxAttempts})
                  </Trans>
                </Badge>
              )}
            </div>

            {item.verifiedAt && (
              <p className="text-xs">
                <Trans>Verified on {i18n.date(item.verifiedAt, DateTime.DATETIME_SHORT)}</Trans>
              </p>
            )}

            {item.evidence.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setReviewRecipientId(item.recipientId)}>
                  <Trans>View photos</Trans>
                </Button>

                {item.status !== 'VERIFIED' && item.signingStatus === SigningStatus.NOT_SIGNED && (
                  <Button
                    size="sm"
                    loading={isApproving}
                    onClick={() => approve({ envelopeId, recipientId: item.recipientId })}
                  >
                    <Trans>Approve manually</Trans>
                  </Button>
                )}

                {item.status === 'BLOCKED' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={isResetting}
                    onClick={() => reset({ envelopeId, recipientId: item.recipientId })}
                  >
                    <Trans>Allow new attempts</Trans>
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      <Dialog open={reviewed !== undefined} onOpenChange={(open) => !open && setReviewRecipientId(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              <Trans>Identity photos of {reviewed?.name || reviewed?.email}</Trans>
            </DialogTitle>
            <DialogDescription>
              <Trans>
                The photos are stored outside the document. Their SHA-256 fingerprints are recorded in the audit log.
              </Trans>
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[70vh] space-y-6 overflow-y-auto">
            {[...new Set(reviewed?.evidence.map((photo) => photo.attempt))].map((attempt) => (
              <div key={attempt}>
                <p className="mb-2 font-medium text-sm">
                  <Trans>Attempt {attempt}</Trans>
                </p>

                <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                  {reviewed?.evidence
                    .filter((photo) => photo.attempt === attempt)
                    .map((photo) => (
                      <figure key={photo.id} className="text-xs">
                        {photo.isAvailable ? (
                          <a href={evidenceUrl(photo.id)} target="_blank" rel="noopener noreferrer">
                            <img
                              src={evidenceUrl(photo.id)}
                              alt={evidenceLabel(photo.kind)}
                              className="aspect-[4/3] w-full rounded-md border object-cover"
                              loading="lazy"
                            />
                          </a>
                        ) : (
                          <div className="flex aspect-[4/3] items-center justify-center rounded-md border text-muted-foreground">
                            <Trans>Deleted after the retention period</Trans>
                          </div>
                        )}
                        <figcaption className="mt-1 text-muted-foreground">{evidenceLabel(photo.kind)}</figcaption>
                      </figure>
                    ))}
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
};
