# Validação de identidade (documento + selfie)

Recurso do CM Sign: antes de ver o documento, o signatário fotografa um documento com foto e faz uma selfie ao vivo. As fotos ficam guardadas fora do PDF assinado, e o log de auditoria registra os hashes SHA-256 delas.

## Como o remetente usa

No editor do envelope, em **Acesso ao documento**, escolha uma opção:

| Opção | O que o signatário faz |
| --- | --- |
| (nenhuma das duas) | Fluxo padrão do Documenso, sem validação de identidade |
| Exigir verificação de identidade (documento + selfie) | Foto do documento (frente e, se houver, verso) e selfie ao vivo |
| Exigir verificação de identidade (documento + selfie + comparação facial) | O mesmo, e a selfie precisa corresponder à foto do documento |

As duas opções de identidade se excluem; podem ser combinadas com "Exigir conta" ou 2FA. Pela API (v2), os tipos são `IDENTITY_SELFIE` e `IDENTITY_FACE_MATCH` em `globalAccessAuth` (envelope) ou `accessAuth` (destinatário).

Não vale para links diretos de modelo nem para assinatura incorporada (embed): nesses casos o acesso é recusado.

## Fluxo do signatário

1. Abre o link de assinatura e vê só a tela de verificação; nenhum dado do documento é carregado antes.
2. Aceita o termo de consentimento (LGPD), que cita a empresa (`NEXT_PUBLIC_BRAND_COMPANY_NAME`) e, se configurada, a política de privacidade.
3. Fotografa a frente (o lado com foto) e o verso do documento (o verso pode ser pulado). Com o serviço de rosto ligado, as fotos são conferidas na hora, sem gastar tentativa: precisa haver uma foto 3x4 pequena (um rosto grande demais é selfie, não documento) e texto impresso de documento (como "República Federativa do Brasil", "Carteira Nacional de Habilitação", "Registro Geral", CPF, datas). Se não reconhecer, pede para fotografar de novo. O nome do signatário também precisa aparecer no documento (a comparação ignora acentos e "de/da/dos" e tolera erros de leitura). Depois de 3 fotos recusadas só por causa do nome, aparece "Enviar estas fotos para análise": a tentativa é reprovada, mas as fotos ficam guardadas para o remetente conferir e aprovar manualmente, e um nome digitado errado no envio fica visível como "Nome não encontrado no documento".
4. Selfie:
   - **Com o serviço de rosto ligado:** selfie ao vivo. O servidor sorteia 3 movimentos (de frente + dois entre esquerda, direita e cima), válidos por 10 minutos e para um único envio. O navegador grava 8 quadros por movimento.
   - **Sem o serviço:** 3 selfies comuns. Só disponível para "documento + selfie".
5. Aprovado, a página recarrega e mostra o documento. Reprovado, pode tentar de novo; após 3 tentativas fica bloqueado.

## O que o remetente vê

Na página do documento, o quadro **Verificação de identidade** mostra, por destinatário: status, tentativas, semelhança facial, se o nome foi encontrado no documento e as fotos de cada tentativa. Ações:

- **Aprovar manualmente:** libera o destinatário depois de conferir as fotos (por exemplo, documento antigo que o serviço não lê).
- **Liberar novas tentativas:** zera o contador de quem foi bloqueado.

Tentativas reprovadas também guardam um quadro de cada movimento, para essa conferência.

## Garantias no servidor

- O envio das fotos confere o documento de novo (a checagem da tela é só para orientar); foto que não é documento, ou sem o nome do signatário, reprova a tentativa.
- Assinar campos e concluir o documento exigem a verificação aprovada (`assertRecipientIdentityVerified`), mesmo chamando a API direto.
- As fotos só são servidas a membros da equipe com acesso ao envelope (`/api/identity/envelope/:envelopeId/evidence/:evidenceId`).
- Envio de fotos e pedido de desafio têm limite de taxa por IP e por link.

## Evidências

- Log de auditoria: `DOCUMENT_ACCESS_AUTH_IDENTITY_VERIFIED`, `_FAILED`, `_APPROVED` e `_RESET`, com método, tentativa, semelhança, motivo da falha e SHA-256 de cada foto.
- Certificado de assinatura: o "Nível de autenticação" do signatário passa a ser, por exemplo, "Verificação de identidade: documento, selfie ao vivo e comparação facial (72%)".
- Fotos: no mesmo armazenamento dos documentos (S3/MinIO ou banco), tabela `RecipientIdentityEvidence`.

## Configuração

| Variável | Padrão | Uso |
| --- | --- | --- |
| `NEXT_PRIVATE_IDENTITY_FACE_SERVICE_URL` | vazio | Endereço do serviço de rosto (`http://face:3011` no compose de produção) |
| `NEXT_PRIVATE_IDENTITY_FACE_MATCH_MIN_SCORE` | `0.35` | Semelhança mínima entre selfie e foto do documento |
| `NEXT_PRIVATE_IDENTITY_EVIDENCE_RETENTION_DAYS` | vazio (guarda sempre) | Dias para apagar as fotos após o documento concluído ou recusado; os hashes continuam no log |
| `NEXT_PUBLIC_IDENTITY_PRIVACY_POLICY_URL` | vazio | Link da política de privacidade no termo de consentimento |

O serviço de rosto está em [`apps/face-service`](../apps/face-service/README.md) (InsightFace, roda sem internet; as imagens não saem do servidor).

## Onde está o código

| Parte | Caminho |
| --- | --- |
| Tipos de acesso | `packages/lib/types/document-auth.ts` |
| Regras e envio das fotos | `packages/lib/server-only/identity-verification/` |
| Rotas HTTP | `apps/remix/server/api/identity/identity.ts` |
| Rotas do remetente (tRPC) | `packages/trpc/server/identity-verification-router/` |
| Tela do signatário | `apps/remix/app/components/general/document-signing/document-signing-identity-verification.tsx` |
| Quadro do remetente | `apps/remix/app/components/general/document/document-page-view-identity-verification.tsx` |
| Limpeza das fotos | `packages/lib/jobs/definitions/internal/purge-identity-evidence.ts` (diário, 03:17) |
| Banco | migração `20261217172653_add_recipient_identity_verification` |
| Testes | `packages/lib/utils/identity-verification.test.ts`, `packages/app-tests/e2e/document-auth/access-auth-identity.spec.ts` |

## Origem

Substitui o serviço separado `cmsign-verify` (`/opt/cmsign-verify` no lservidor), que criava o envelope no Documenso pela API depois da verificação. A lógica de captura e do serviço de rosto foi reaproveitada; a API `/api/v1/requests` desse serviço foi descontinuada.
