import LogoImage from '@documenso/assets/logo.png';
import { BRAND_LOGO_URL, BRAND_NAME } from '@documenso/lib/constants/brand';
import { cn } from '@documenso/ui/lib/utils';
import type { ImgHTMLAttributes } from 'react';

export type LogoProps = ImgHTMLAttributes<HTMLImageElement>;

export const BrandingLogo = ({ className, ...props }: LogoProps) => {
  return (
    <img
      src={BRAND_LOGO_URL() || LogoImage}
      alt={`${BRAND_NAME()} Logo`}
      className={cn('dark:brightness-0 dark:invert', className)}
      {...props}
    />
  );
};
