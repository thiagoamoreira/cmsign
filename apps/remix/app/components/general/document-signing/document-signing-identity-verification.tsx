import { formatPath } from '@documenso/lib/constants/app';
import type { TRecipientIdentityGate } from '@documenso/lib/server-only/identity-verification/get-recipient-identity-gate';
import type { TIdentityChallengeStep } from '@documenso/lib/utils/identity-verification';
import { cn } from '@documenso/ui/lib/utils';
import { Alert, AlertDescription } from '@documenso/ui/primitives/alert';
import { Button } from '@documenso/ui/primitives/button';
import { Checkbox } from '@documenso/ui/primitives/checkbox';
import { Progress } from '@documenso/ui/primitives/progress';
import { Spinner } from '@documenso/ui/primitives/spinner';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Trans } from '@lingui/react/macro';
import { CameraIcon, CheckCircle2Icon, IdCardIcon, ShieldCheckIcon, UserRoundIcon } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

export type DocumentSigningIdentityVerificationProps = {
  gate: TRecipientIdentityGate;
};

const IDENTITY_NAME_RETRIES_BEFORE_REVIEW = 3;

type Capture = {
  front: Blob | null;
  back: Blob | null;
  selfies: Blob[];
};

type Stage =
  | { type: 'intro' }
  | { type: 'document-front'; error?: string; canSendForReview?: boolean }
  | { type: 'document-back' }
  | { type: 'document-checking' }
  | { type: 'live-intro' }
  | { type: 'live' }
  | { type: 'selfie'; index: number }
  | { type: 'review' }
  | { type: 'submitting' }
  | { type: 'failed'; reason: string; attemptsLeft: number; isDocumentProblem: boolean }
  | { type: 'error'; message: string }
  | { type: 'blocked' }
  | { type: 'verified' };

type Frame = {
  blob: Blob;
  step: number;
};

const FRAMES_PER_STEP = 8;
const SELFIE_COUNT = 3;

const sleep = async (ms: number) => await new Promise((resolve) => setTimeout(resolve, ms));

const toJpeg = async (source: CanvasImageSource, width: number, height: number, maxSide = 1600, quality = 0.88) => {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');

  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('jpeg'))), 'image/jpeg', quality);
  });
};

const fileToJpeg = async (file: File) => {
  const url = URL.createObjectURL(file);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('image'));
      element.src = url;
    });

    return await toJpeg(image, image.naturalWidth, image.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
};

const openCamera = async (facingMode: 'user' | 'environment', width: number, height: number) => {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('NotSupportedError');
  }

  return await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: width },
      height: { ideal: height },
    },
    audio: false,
  });
};

/**
 * CM Sign identity check shown before the document: consent, photos of an ID document and a selfie
 * (live, with server-issued head movements, when the face service is enabled).
 */
export const DocumentSigningIdentityVerification = ({ gate }: DocumentSigningIdentityVerificationProps) => {
  const { _ } = useLingui();

  const [stage, setStage] = useState<Stage>(() =>
    gate.status === 'BLOCKED' ? { type: 'blocked' } : { type: 'intro' },
  );
  const [hasConsent, setHasConsent] = useState(false);

  const capture = useRef<Capture>({ front: null, back: null, selfies: [] });
  const frames = useRef<Frame[]>([]);
  const isDocumentChecked = useRef(false);
  const nameRetries = useRef(0);
  const photosForReview = useRef<Pick<Capture, 'front' | 'back'> | null>(null);

  const baseUrl = formatPath(`/api/identity/token/${encodeURIComponent(gate.token)}`);

  const notADocumentMessage = _(
    msg`We could not recognise an ID document in the photo. Photograph the document itself (ID card or driver's license), inside the frame, with the photo and the text readable.`,
  );

  const nameNotFoundMessage = _(
    msg`We could not find your name on the document. Photograph it with more light and without glare. If the name in the request is wrong, ask the sender to correct it.`,
  );

  const reasonMessage = (reason: string | null) => {
    if (reason === 'NOT_A_DOCUMENT') {
      return notADocumentMessage;
    }

    if (reason === 'NAME_NOT_FOUND') {
      return nameNotFoundMessage;
    }

    if (reason === 'FACE_MISMATCH') {
      return _(
        msg`We could not confirm that the selfie matches the photo on the document. Try again with more light and the document photo clearly visible.`,
      );
    }

    if (reason === 'SERVICE_UNAVAILABLE') {
      return _(msg`The verification service is unavailable right now. Please try again in a few minutes.`);
    }

    return _(
      msg`We could not confirm the face movements. Do each movement calmly, in good light, with only you in the picture.`,
    );
  };

  const submit = async () => {
    setStage({ type: 'submitting' });

    const form = new FormData();
    form.set('consent', '1');

    if (capture.current.front) {
      form.set('front', capture.current.front, 'front.jpg');
    }

    if (capture.current.back) {
      form.set('back', capture.current.back, 'back.jpg');
    }

    if (gate.liveness) {
      frames.current.forEach((frame, index) => {
        form.set(`frame${index}`, frame.blob, `f${index}.jpg`);
      });

      form.set('steps', JSON.stringify(frames.current.map((frame) => frame.step)));
    } else {
      capture.current.selfies.forEach((selfie, index) => {
        form.set(`selfie${index + 1}`, selfie, `selfie${index + 1}.jpg`);
      });
    }

    try {
      const response = await fetch(`${baseUrl}/evidence`, { method: 'POST', body: form });
      const body = await response.json().catch(() => null);

      if (response.status === 423) {
        setStage({ type: 'blocked' });
        return;
      }

      if (!response.ok) {
        setStage({
          type: 'error',
          message:
            response.status === 409
              ? _(msg`The verification expired. Please start the selfie again.`)
              : _(msg`We could not send your photos. Please try again.`),
        });
        return;
      }

      if (body?.verified) {
        setStage({ type: 'verified' });
        setTimeout(() => window.location.reload(), 1500);
        return;
      }

      if (body?.blocked) {
        setStage({ type: 'blocked' });
        return;
      }

      setStage({
        type: 'failed',
        reason: reasonMessage(body?.reason ?? null),
        attemptsLeft: body?.attemptsLeft ?? 0,
        isDocumentProblem: body?.reason === 'NOT_A_DOCUMENT' || body?.reason === 'NAME_NOT_FOUND',
      });
    } catch {
      setStage({ type: 'error', message: _(msg`We could not send your photos. Please try again.`) });
    }
  };

  const restartDocument = (error?: string, canSendForReview = false) => {
    photosForReview.current = canSendForReview ? { front: capture.current.front, back: capture.current.back } : null;
    capture.current = { front: null, back: null, selfies: [] };
    frames.current = [];
    isDocumentChecked.current = false;
    setStage({ type: 'document-front', error, canSendForReview });
  };

  // After repeated name misses the recipient can still submit; the attempt fails and keeps the photos,
  // so the sender can review them and approve manually instead of the recipient being stuck.
  const sendForReview = () => {
    if (!photosForReview.current?.front) {
      return;
    }

    capture.current = { ...photosForReview.current, selfies: [] };
    isDocumentChecked.current = true;
    restartSelfie();
  };

  const checkDocumentPhotos = async () => {
    setStage({ type: 'document-checking' });

    const form = new FormData();

    if (capture.current.front) {
      form.set('front', capture.current.front, 'front.jpg');
    }

    if (capture.current.back) {
      form.set('back', capture.current.back, 'back.jpg');
    }

    try {
      const response = await fetch(`${baseUrl}/document`, { method: 'POST', body: form });
      const body = await response.json().catch(() => null);

      if (response.status === 423) {
        setStage({ type: 'blocked' });
        return;
      }

      if (response.status === 429) {
        setStage({ type: 'error', message: _(msg`Too many tries in a short time. Please wait a few minutes.`) });
        return;
      }

      if (!response.ok || body?.isServiceUnavailable) {
        setStage({
          type: 'error',
          message: _(msg`The verification service is unavailable right now. Please try again in a few minutes.`),
        });
        return;
      }

      if (!body?.isDocument) {
        restartDocument(notADocumentMessage);
        return;
      }

      if (body?.problem === 'NAME_NOT_FOUND') {
        nameRetries.current += 1;
        restartDocument(nameNotFoundMessage, nameRetries.current >= IDENTITY_NAME_RETRIES_BEFORE_REVIEW);
        return;
      }

      isDocumentChecked.current = true;
      restartSelfie();
    } catch {
      setStage({ type: 'error', message: _(msg`We could not send your photos. Please try again.`) });
    }
  };

  const restartSelfie = () => {
    frames.current = [];
    capture.current.selfies = [];
    setStage(gate.liveness ? { type: 'live-intro' } : { type: 'selfie', index: 0 });
  };

  const firstName = gate.recipientName.split(' ')[0] || gate.recipientName;

  if (!gate.isAvailable) {
    return (
      <div className="mx-auto w-full max-w-lg px-4 py-8 md:py-16">
        <StepCard step={0} icon={<ShieldCheckIcon className="h-6 w-6" />}>
          <h2 className="font-semibold text-xl">
            <Trans>Identity verification unavailable</Trans>
          </h2>

          <p className="mt-3">
            <Trans>
              This document requires face matching, which is not available right now. Please contact the person who sent
              you the document.
            </Trans>
          </p>
        </StepCard>
      </div>
    );
  }

  const content = (() => {
    switch (stage.type) {
      case 'intro':
        return (
          <StepCard step={0} icon={<ShieldCheckIcon className="h-6 w-6" />}>
            <h1 className="font-semibold text-2xl">
              {firstName ? <Trans>Hi, {firstName}!</Trans> : <Trans>Hi!</Trans>}
            </h1>

            <p className="mt-3">
              <Trans>
                Before you can view and sign "{gate.documentTitle}", we need to confirm your identity. It takes about 2
                minutes.
              </Trans>
            </p>

            <p className="mt-2 text-muted-foreground text-sm">
              <Trans>
                You will need an ID document with a photo (such as an ID card or driver's license) and good lighting.
              </Trans>
            </p>

            <label
              className="mt-6 flex cursor-pointer items-start gap-3 rounded-lg border p-4 text-sm"
              htmlFor="identity-consent"
            >
              <Checkbox
                id="identity-consent"
                className="mt-0.5"
                checked={hasConsent}
                onCheckedChange={(checked) => setHasConsent(checked === true)}
                data-testid="identity-consent"
              />

              <span>
                <Trans>
                  I authorize {gate.controllerName} to collect and store photos of my ID document and my face to confirm
                  my identity for this signature. The photos are kept in restricted storage, outside the document, and
                  are only used if this signature is disputed (LGPD, Law 13.709/2018).
                </Trans>{' '}
                {gate.privacyPolicyUrl && (
                  <a href={gate.privacyPolicyUrl} target="_blank" rel="noopener noreferrer" className="underline">
                    <Trans>Privacy policy</Trans>
                  </a>
                )}
              </span>
            </label>

            <Button className="mt-6 w-full" disabled={!hasConsent} onClick={() => setStage({ type: 'document-front' })}>
              <Trans>Start</Trans>
            </Button>
          </StepCard>
        );

      case 'document-front':
        return (
          <CameraCapture
            key="document-front"
            step={1}
            facing="environment"
            title={_(msg`Front of the document`)}
            help={_(msg`The side with your photo. Place the ID document inside the frame, well lit and without glare.`)}
            error={stage.error}
            skipLabel={stage.canSendForReview ? _(msg`Send these photos for review`) : undefined}
            onSkip={stage.canSendForReview ? sendForReview : undefined}
            onCapture={(blob) => {
              capture.current.front = blob;
              setStage({ type: 'document-back' });
            }}
          />
        );

      case 'document-back':
        return (
          <CameraCapture
            key="document-back"
            step={1}
            facing="environment"
            title={_(msg`Back of the document`)}
            help={_(msg`Now the back, also inside the frame.`)}
            skipLabel={_(msg`My document has no back`)}
            onCapture={(blob) => {
              capture.current.back = blob;
              void checkDocumentPhotos();
            }}
            onSkip={() => {
              capture.current.back = null;
              void checkDocumentPhotos();
            }}
          />
        );

      case 'document-checking':
        return (
          <StepCard step={1}>
            <div className="flex flex-col items-center py-6 text-center">
              <Spinner className="h-8 w-8" />
              <p className="mt-4">
                <Trans>Checking the document…</Trans>
              </p>
            </div>
          </StepCard>
        );

      case 'live-intro':
        return (
          <StepCard step={2} icon={<UserRoundIcon className="h-6 w-6" />}>
            <h2 className="font-semibold text-xl">
              <Trans>Now, your face</Trans>
            </h2>

            <p className="mt-3">
              <Trans>
                We will ask for 3 simple face movements. You don't need to touch anything: just follow the instructions
                on the screen.
              </Trans>
            </p>

            <p className="mt-2 text-muted-foreground text-sm">
              <Trans>
                Stay in a well-lit place, alone, with your face inside the circle and without sunglasses or a cap.
              </Trans>
            </p>

            <Button className="mt-6 w-full" onClick={() => setStage({ type: 'live' })}>
              <Trans>Start</Trans>
            </Button>
          </StepCard>
        );

      case 'live':
        return (
          <LiveSelfieCapture
            challengeUrl={`${baseUrl}/challenge`}
            onBlocked={() => setStage({ type: 'blocked' })}
            onError={(message) => setStage({ type: 'error', message })}
            onDone={(captured) => {
              frames.current = captured;
              void submit();
            }}
          />
        );

      case 'selfie':
        return (
          <CameraCapture
            key={`selfie-${stage.index}`}
            step={2}
            facing="user"
            title={_(msg`Selfie ${stage.index + 1} of ${SELFIE_COUNT}`)}
            help={
              [
                _(msg`Look at the camera, with your face inside the circle.`),
                _(msg`Turn your face slightly to the side.`),
                _(msg`Now smile, looking at the camera.`),
              ][stage.index]
            }
            onCapture={(blob) => {
              capture.current.selfies.push(blob);
              setStage(
                stage.index + 1 < SELFIE_COUNT ? { type: 'selfie', index: stage.index + 1 } : { type: 'review' },
              );
            }}
          />
        );

      case 'review':
        return (
          <ReviewPhotos capture={capture.current} onRestart={() => restartDocument()} onSubmit={() => void submit()} />
        );

      case 'submitting':
        return (
          <StepCard step={3}>
            <div className="flex flex-col items-center py-6 text-center">
              <Spinner className="h-8 w-8" />
              <p className="mt-4">
                <Trans>Sending and checking your photos…</Trans>
              </p>
            </div>
          </StepCard>
        );

      case 'failed':
        return (
          <StepCard step={3}>
            <h2 className="font-semibold text-xl">
              <Trans>We could not confirm your identity</Trans>
            </h2>

            <Alert variant="destructive" className="mt-4">
              <AlertDescription>{stage.reason}</AlertDescription>
            </Alert>

            <p className="mt-3 text-muted-foreground text-sm">
              {stage.attemptsLeft === 1 ? (
                <Trans>You have 1 attempt left.</Trans>
              ) : (
                <Trans>You have {stage.attemptsLeft} attempts left.</Trans>
              )}
            </p>

            <Button
              className="mt-6 w-full"
              onClick={() => (stage.isDocumentProblem ? restartDocument() : restartSelfie())}
            >
              <Trans>Try again</Trans>
            </Button>
          </StepCard>
        );

      case 'error':
        return (
          <StepCard step={3}>
            <h2 className="font-semibold text-xl">
              <Trans>Something went wrong</Trans>
            </h2>

            <Alert variant="destructive" className="mt-4">
              <AlertDescription>{stage.message}</AlertDescription>
            </Alert>

            <Button
              className="mt-6 w-full"
              onClick={() => {
                if (isDocumentChecked.current) {
                  restartSelfie();
                  return;
                }

                if (capture.current.front) {
                  void checkDocumentPhotos();
                  return;
                }

                restartDocument();
              }}
            >
              <Trans>Try again</Trans>
            </Button>
          </StepCard>
        );

      case 'blocked':
        return (
          <StepCard step={3}>
            <h2 className="font-semibold text-xl">
              <Trans>Verification paused</Trans>
            </h2>

            <Alert variant="destructive" className="mt-4">
              <AlertDescription>
                <Trans>We could not confirm your identity after several attempts.</Trans>
              </AlertDescription>
            </Alert>

            <p className="mt-3">
              <Trans>Please contact the person who sent you the document so they can review your photos.</Trans>
            </p>
          </StepCard>
        );

      case 'verified':
        return (
          <StepCard step={4}>
            <div className="flex flex-col items-center py-6 text-center">
              <CheckCircle2Icon className="h-10 w-10 text-documenso-600" />
              <h2 className="mt-4 font-semibold text-xl">
                <Trans>Identity confirmed</Trans>
              </h2>
              <p className="mt-2 text-muted-foreground">
                <Trans>Opening the document…</Trans>
              </p>
            </div>
          </StepCard>
        );
    }
  })();

  return <div className="mx-auto w-full max-w-lg px-4 py-8 md:py-16">{content}</div>;
};

const StepCard = ({ step, icon, children }: { step: number; icon?: ReactNode; children: ReactNode }) => (
  <div className="rounded-xl border bg-background p-6 shadow-sm">
    <div className="mb-6 flex items-center gap-1.5" aria-hidden="true">
      {[0, 1, 2, 3].map((index) => (
        <span
          key={index}
          className={cn('h-1.5 flex-1 rounded-full bg-muted', {
            'bg-primary': index <= step,
          })}
        />
      ))}
    </div>

    {icon && <div className="mb-4 inline-flex rounded-full bg-primary/15 p-3 text-navy-800">{icon}</div>}

    {children}
  </div>
);

type CameraCaptureProps = {
  step: number;
  facing: 'user' | 'environment';
  title: string;
  help: string;
  skipLabel?: string;
  error?: string;
  onCapture: (blob: Blob) => void;
  onSkip?: () => void;
};

const CameraCapture = ({ step, facing, title, help, skipLabel, error, onCapture, onSkip }: CameraCaptureProps) => {
  const { _ } = useLingui();

  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [isReady, setIsReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null);

  const isSelfie = facing === 'user';

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((track) => {
      track.stop();
    });
    streamRef.current = null;
  };

  useEffect(() => {
    if (preview) {
      return;
    }

    let isCancelled = false;

    void (async () => {
      try {
        const stream = await openCamera(facing, 1920, 1080);

        if (isCancelled) {
          stream.getTracks().forEach((track) => {
            track.stop();
          });
          return;
        }

        streamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }

        setIsReady(true);
      } catch (error) {
        const name = error instanceof Error ? error.name || error.message : '';

        setCameraError(
          name === 'NotAllowedError'
            ? _(msg`Camera access was blocked. Allow the camera in your browser settings, or use the button below.`)
            : _(msg`We could not open the camera. You can use your device camera with the button below.`),
        );
      }
    })();

    return () => {
      isCancelled = true;
      stopCamera();
    };
  }, [facing, preview]);

  const takePhoto = async () => {
    const video = videoRef.current;

    if (!video || !video.videoWidth) {
      return;
    }

    const blob = await toJpeg(video, video.videoWidth, video.videoHeight);
    stopCamera();
    setPreview({ blob, url: URL.createObjectURL(blob) });
  };

  const onFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }

    try {
      const blob = await fileToJpeg(file);
      stopCamera();
      setPreview({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setCameraError(_(msg`This image could not be read. Please try another photo.`));
    }
  };

  if (preview) {
    return (
      <StepCard step={step}>
        <h2 className="font-semibold text-xl">
          <Trans>Is the photo sharp?</Trans>
        </h2>

        <p className="mt-2 text-muted-foreground text-sm">
          {isSelfie ? (
            <Trans>Your whole face must be visible and well lit, without sunglasses.</Trans>
          ) : (
            <Trans>The data and the photo on the document must be readable, without glare.</Trans>
          )}
        </p>

        <img src={preview.url} alt={title} className="mt-4 w-full rounded-lg border object-contain" />

        <div className="mt-6 grid grid-cols-2 gap-3">
          <Button
            variant="secondary"
            onClick={() => {
              URL.revokeObjectURL(preview.url);
              setIsReady(false);
              setPreview(null);
            }}
          >
            <Trans>Take another</Trans>
          </Button>

          <Button
            onClick={() => {
              URL.revokeObjectURL(preview.url);
              onCapture(preview.blob);
            }}
          >
            <Trans>Use this photo</Trans>
          </Button>
        </div>
      </StepCard>
    );
  }

  return (
    <StepCard step={step} icon={isSelfie ? <CameraIcon className="h-6 w-6" /> : <IdCardIcon className="h-6 w-6" />}>
      <h2 className="font-semibold text-xl">{title}</h2>
      <p className="mt-2 text-muted-foreground text-sm">{help}</p>

      {error && (
        <Alert variant="destructive" className="mt-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div
        className={cn('relative mt-4 overflow-hidden rounded-lg bg-black', isSelfie ? 'aspect-[3/4]' : 'aspect-[4/3]')}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={cn('h-full w-full object-cover', { '-scale-x-100': isSelfie })}
        />
        <CaptureGuide isSelfie={isSelfie} />
      </div>

      {cameraError && (
        <Alert variant="neutral" className="mt-4">
          <AlertDescription>{cameraError}</AlertDescription>
        </Alert>
      )}

      <Button className="mt-4 w-full" disabled={!isReady} onClick={() => void takePhoto()}>
        <Trans>Take photo</Trans>
      </Button>

      <div className="mt-3 flex flex-col gap-2">
        {cameraError && (
          <Button variant="secondary" onClick={() => fileRef.current?.click()}>
            <Trans>Use the device camera</Trans>
          </Button>
        )}

        {skipLabel && onSkip && (
          <Button
            variant="ghost"
            onClick={() => {
              stopCamera();
              onSkip();
            }}
          >
            {skipLabel}
          </Button>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture={facing}
        hidden
        onChange={(event) => void onFile(event.target.files?.[0])}
      />
    </StepCard>
  );
};

const CaptureGuide = ({ isSelfie }: { isSelfie: boolean }) => (
  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
    <span
      className={cn('border-4 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]', {
        'h-[70%] w-[62%] rounded-[50%]': isSelfie,
        'h-[70%] w-[88%] rounded-xl': !isSelfie,
      })}
    />
  </div>
);

type LiveSelfieCaptureProps = {
  challengeUrl: string;
  onDone: (frames: Frame[]) => void;
  onBlocked: () => void;
  onError: (message: string) => void;
};

/**
 * Records a few frames per movement while the person follows the instructions. The server issued the
 * movements and checks them, so nothing here decides whether the person passed.
 */
const LiveSelfieCapture = ({ challengeUrl, onDone, onBlocked, onError }: LiveSelfieCaptureProps) => {
  const { _ } = useLingui();

  const videoRef = useRef<HTMLVideoElement>(null);

  const [prompt, setPrompt] = useState(_(msg`Get ready…`));
  const [progress, setProgress] = useState(0);

  const labels: Record<TIdentityChallengeStep, string> = {
    front: _(msg`Look at the camera`),
    right: _(msg`Turn your face to your right`),
    left: _(msg`Turn your face to your left`),
    up: _(msg`Raise your chin, looking up`),
  };

  useEffect(() => {
    let stream: MediaStream | null = null;
    let isCancelled = false;

    void (async () => {
      let steps: TIdentityChallengeStep[];

      try {
        const response = await fetch(challengeUrl, { method: 'POST' });

        if (response.status === 423) {
          onBlocked();
          return;
        }

        if (!response.ok) {
          throw new Error(String(response.status));
        }

        steps = (await response.json()).steps;
      } catch {
        onError(_(msg`We could not start the verification. Please try again.`));
        return;
      }

      try {
        stream = await openCamera('user', 1280, 720);
        const video = videoRef.current;

        if (!video || isCancelled) {
          return;
        }

        video.srcObject = stream;
        await video.play().catch(() => undefined);

        for (let wait = 0; wait < 50 && !video.videoWidth; wait++) {
          await sleep(100);
        }

        if (!video.videoWidth) {
          throw new Error('no video');
        }
      } catch (error) {
        const name = error instanceof Error ? error.name : '';

        onError(
          name === 'NotAllowedError'
            ? _(msg`Camera access was blocked. Allow the camera in your browser settings and try again.`)
            : _(msg`We could not open the camera.`),
        );
        return;
      }

      const video = videoRef.current;
      const captured: Frame[] = [];
      const total = steps.length * FRAMES_PER_STEP;

      for (let count = 3; count >= 1; count--) {
        setPrompt(_(msg`Get ready… ${count}`));
        await sleep(800);
      }

      for (const [index, step] of steps.entries()) {
        setPrompt(labels[step]);
        navigator.vibrate?.(60);
        await sleep(index === 0 ? 600 : 1100);

        for (let shot = 0; shot < FRAMES_PER_STEP; shot++) {
          if (isCancelled || !video) {
            return;
          }

          captured.push({ blob: await toJpeg(video, video.videoWidth, video.videoHeight, 640, 0.8), step: index });
          setProgress(Math.round((captured.length / total) * 100));
          await sleep(250);
        }
      }

      stream?.getTracks().forEach((track) => {
        track.stop();
      });
      onDone(captured);
    })();

    return () => {
      isCancelled = true;
      stream?.getTracks().forEach((track) => {
        track.stop();
      });
    };
  }, []);

  return (
    <StepCard step={2}>
      <h2 className="font-semibold text-xl">
        <Trans>Follow the instructions</Trans>
      </h2>

      <p className="mt-3 rounded-lg bg-primary/15 px-4 py-3 text-center font-semibold text-lg" aria-live="assertive">
        {prompt}
      </p>

      <div className="relative mt-4 aspect-[3/4] overflow-hidden rounded-lg bg-black">
        <video ref={videoRef} autoPlay playsInline muted className="h-full w-full -scale-x-100 object-cover" />
        <CaptureGuide isSelfie />
      </div>

      <Progress value={progress} className="mt-4" />
    </StepCard>
  );
};

type ReviewPhotosProps = {
  capture: Capture;
  onRestart: () => void;
  onSubmit: () => void;
};

const ReviewPhotos = ({ capture, onRestart, onSubmit }: ReviewPhotosProps) => {
  const { _ } = useLingui();

  const [urls] = useState(() => {
    const photos: { label: string; blob: Blob }[] = [];

    if (capture.front) {
      photos.push({ label: _(msg`Front`), blob: capture.front });
    }

    if (capture.back) {
      photos.push({ label: _(msg`Back`), blob: capture.back });
    }

    capture.selfies.forEach((selfie, index) => {
      photos.push({ label: _(msg`Selfie ${index + 1}`), blob: selfie });
    });

    return photos.map((photo) => ({ label: photo.label, url: URL.createObjectURL(photo.blob) }));
  });

  useEffect(
    () => () => {
      urls.forEach((photo) => {
        URL.revokeObjectURL(photo.url);
      });
    },
    [urls],
  );

  return (
    <StepCard step={3}>
      <h2 className="font-semibold text-xl">
        <Trans>All good?</Trans>
      </h2>
      <p className="mt-2 text-muted-foreground text-sm">
        <Trans>Check the photos before sending.</Trans>
      </p>

      <div className="mt-4 grid grid-cols-3 gap-2">
        {urls.map((photo) => (
          <figure key={photo.url} className="text-center text-xs">
            <img src={photo.url} alt={photo.label} className="aspect-square w-full rounded-md border object-cover" />
            <figcaption className="mt-1 text-muted-foreground">{photo.label}</figcaption>
          </figure>
        ))}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3">
        <Button variant="secondary" onClick={onRestart}>
          <Trans>Start over</Trans>
        </Button>
        <Button onClick={onSubmit}>
          <Trans>Send for verification</Trans>
        </Button>
      </div>
    </StepCard>
  );
};
