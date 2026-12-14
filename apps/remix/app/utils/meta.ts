import { NEXT_PUBLIC_WEBAPP_URL } from '@documenso/lib/constants/app';
import { BRAND_COMPANY_NAME, BRAND_NAME } from '@documenso/lib/constants/brand';
import { i18n, type MessageDescriptor } from '@lingui/core';

export const appMetaTags = (title?: MessageDescriptor) => {
  const brandName = BRAND_NAME();

  const description = `${brandName} - assinatura eletrônica de documentos com validade jurídica, trilha de auditoria e certificado digital.`;

  return [
    {
      title: title ? `${i18n._(title)} - ${brandName}` : brandName,
    },
    {
      name: 'description',
      content: description,
    },
    {
      name: 'keywords',
      content: `${brandName}, assinatura eletrônica, assinatura digital, contratos, documentos`,
    },
    {
      name: 'author',
      content: BRAND_COMPANY_NAME(),
    },
    {
      name: 'robots',
      content: 'index, follow',
    },
    {
      property: 'og:title',
      content: brandName,
    },
    {
      property: 'og:description',
      content: description,
    },
    {
      property: 'og:image',
      content: `${NEXT_PUBLIC_WEBAPP_URL()}/opengraph-image.jpg`,
    },
    {
      property: 'og:type',
      content: 'website',
    },
    {
      name: 'twitter:card',
      content: 'summary_large_image',
    },
    {
      name: 'twitter:description',
      content: description,
    },
    {
      name: 'twitter:image',
      content: `${NEXT_PUBLIC_WEBAPP_URL()}/opengraph-image.jpg`,
    },
  ];
};
