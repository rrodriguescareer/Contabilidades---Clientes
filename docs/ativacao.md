# Pôr as plataformas a funcionar

## Variáveis no Coolify

Todas só em execução (*runtime*), nunca na compilação.

| Variável | IRS | Gestão | Empresas |
|---|---|---|---|
| `DATABASE_URL` (utilizador `rr_app`) | sim | sim | sim |
| `DATABASE_URL_DONO` (dono da base, para as migrações) | — | sim | — |
| `INTEGRATION_ENCRYPTION_KEY` (64 hexadecimais, a mesma) | sim | sim | sim |
| `RESEND_API_KEY` | sim | sim | sim |
| `AUTH_EMAIL_BRANDING_READY=true` | sim | sim | sim |
| `STRIPE_SECRET_KEY` | sim | sim | — |
| `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | sim | — | — |
| `CEGID_CLIENT_ID`, `CEGID_CLIENT_SECRET` | sim | sim | — |
| `MODO_TESTE` (`true` só em ensaios) | sim | — | — |

A `INTEGRATION_ENCRYPTION_KEY` cifra as senhas das Finanças, as credenciais do
Cegid e os segredos dos dois fatores, e assina os endereços dos ficheiros.
Guarde uma cópia fora do servidor: sem ela, esses dados não se recuperam, nem
com uma cópia de segurança da base.

## Email

As mensagens saem pelo Resend com o domínio `rr-contabilidade.com`, que tem de
estar verificado (registos DNS no Cloudflare). Os emails da conta (confirmar,
recuperar, convidar, mudar de endereço) são escritos em
`lib/bd/emails-conta.ts`.

## Cópias de segurança

O Coolify guarda uma cópia da base todas as noites. Leva dados e ficheiros.
Convém ter também uma cópia fora do servidor.

## Stripe

Webhook em `https://irs.rr-contabilidade.com/api/stripe`.
