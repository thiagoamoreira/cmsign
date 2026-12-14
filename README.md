<p align="center">
  <img src="packages/assets/logo.png" alt="CM Sign" width="420">
</p>

<p align="center">
  Assinatura eletrônica de documentos com validade jurídica, trilha de auditoria e certificado digital.
  <br>
  Desenvolvido pela <strong>CM Solar & Engenharia</strong>.
</p>

## Sobre o CM Sign

O CM Sign é a plataforma de assinatura eletrônica da CM Solar & Engenharia. Ele permite enviar contratos e documentos para assinatura, acompanhar cada etapa e guardar a prova de quem assinou, quando e de onde.

Principais recursos:

- Envio de documentos para um ou vários signatários, com ordem de assinatura, aprovadores e cópias
- Modelos reutilizáveis e links diretos de assinatura
- Assinatura desenhada, digitada ou enviada como imagem, com rubrica manuscrita
- Certificado de assinatura e log de auditoria anexados ao PDF, com assinatura digital (PKCS#12)
- Lembretes, prazos de assinatura e notificações por e-mail
- Organizações, equipes, pastas, webhooks e API
- Interface e e-mails em português do Brasil
- Marca configurável por variáveis de ambiente (white-label)

Em desenvolvimento: validação de identidade do signatário por documento com foto + selfie.

## Marca configurável

Nome, logo, cores e padrões regionais são definidos por variáveis de ambiente, sem recompilar a aplicação. Veja a seção `[[BRANDING]]` do [.env.example](.env.example).

| Variável | Padrão |
| --- | --- |
| `NEXT_PUBLIC_BRAND_NAME` | `CM Sign` |
| `NEXT_PUBLIC_BRAND_COMPANY_NAME` | `CM Solar & Engenharia` |
| `NEXT_PUBLIC_BRAND_WEBSITE_URL` | vazio (oculta links de divulgação) |
| `NEXT_PUBLIC_BRAND_LOGO_URL` / `NEXT_PUBLIC_BRAND_LOGO_ICON_URL` | logo e ícone do pacote `@documenso/assets` |
| `NEXT_PUBLIC_BRAND_PRIMARY_HSL` / `NEXT_PUBLIC_BRAND_PRIMARY_FOREGROUND_HSL` | amarelo `#F4CC15` / azul-marinho `#1C2444` |
| `NEXT_PUBLIC_DEFAULT_LANGUAGE` | `pt-BR` (`auto` detecta pelo navegador) |
| `NEXT_PUBLIC_CERTIFICATE_DATE_FORMAT` | `dd/MM/yyyy HH:mm:ss (ZZZZ)` |
| `NEXT_PUBLIC_DEFAULT_DOCUMENT_TIMEZONE` | `America/Sao_Paulo` |
| `NEXT_PUBLIC_DEFAULT_DOCUMENT_DATE_FORMAT` | `dd/MM/yyyy HH:mm` |

## Tecnologias

- [TypeScript](https://www.typescriptlang.org/), [React Router](https://reactrouter.com/) e [Hono](https://hono.dev/)
- [Prisma](https://www.prisma.io/) com PostgreSQL
- [Tailwind CSS](https://tailwindcss.com/), [shadcn/ui](https://ui.shadcn.com/) e [Radix](https://www.radix-ui.com/)
- [tRPC](https://trpc.io/), [React Email](https://react.email/) e [Lingui](https://lingui.dev/)
- Assinatura digital dos PDFs com certificado PKCS#12 (`packages/signing`)

## Desenvolvimento local

Requisitos: Node.js 24+, npm 11+, Docker e Docker Compose.

1. Clone o repositório:

   ```sh
   git clone https://github.com/thiagoamoreira/cmsign.git
   cd cmsign
   ```

2. Crie o arquivo de ambiente: `cp .env.example .env`
3. Suba o banco e o servidor de e-mail de testes: `npm run dx`
4. Inicie a aplicação: `npm run dev`

Endereços:

- Aplicação: http://localhost:3000
- Caixa de e-mails de teste (Inbucket): http://localhost:9000
- Banco de dados: `localhost:54320`

Comandos úteis:

- `npm run typecheck -w @documenso/remix`: checagem de tipos do app
- `npm run lint` / `npm run format`: lint e formatação
- `npm run translate`: extrai e compila as traduções (`packages/lib/translations`)

## Docker

A imagem é gerada a partir do [Dockerfile](docker/Dockerfile):

```sh
docker build -f docker/Dockerfile -t cmsign:latest .
```

Para produção, configure no `.env` ao menos a URL pública (`NEXT_PUBLIC_WEBAPP_URL`), o banco (`NEXT_PRIVATE_DATABASE_URL`), o SMTP, o armazenamento dos arquivos (S3/MinIO) e o certificado de assinatura (`NEXT_PRIVATE_SIGNING_LOCAL_FILE_PATH`).

## Atualizações do upstream

O CM Sign é um fork do [Documenso](https://github.com/documenso/documenso). As personalizações foram feitas para facilitar a incorporação de novas versões:

- A marca é aplicada aos catálogos de tradução no carregamento (`packages/lib/utils/brand-messages.ts`), sem alterar os textos-fonte.
- Os valores de marca ficam centralizados em `packages/lib/constants/brand.ts`.
- Identificadores técnicos (cabeçalhos `X-Documenso-*`, nomes de pacotes `@documenso/*`) foram mantidos por compatibilidade.

## Licença

Este projeto é distribuído sob a [GNU Affero General Public License v3](LICENSE) (AGPLv3), a mesma licença do Documenso. O código em `packages/ee` segue a [licença própria do Documenso](packages/ee/LICENSE) e não é usado nas personalizações do CM Sign.

Baseado no Documenso © Documenso, Inc. Personalizações © CM Solar & Engenharia.
