import LogoIconImage from '@documenso/assets/logo_icon.png';
import { BRAND_LOGO_ICON_URL, BRAND_NAME } from '@documenso/lib/constants/brand';
import { cn } from '@documenso/ui/lib/utils';
import type { ImgHTMLAttributes } from 'react';

export type LogoProps = ImgHTMLAttributes<HTMLImageElement>;

export const BrandingLogoIcon = ({ className, ...props }: LogoProps) => {
  return (
    <img
      src={BRAND_LOGO_ICON_URL() || LogoIconImage}
      alt={BRAND_NAME()}
      className={cn('dark:brightness-0 dark:invert', className)}
      {...props}
    />
  );
};
