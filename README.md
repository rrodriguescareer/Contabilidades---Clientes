# Contabilidades — Gestão de Clientes

A aplicação do contabilista: processos de IRS, empresas, utilizadores e
acessos, preços e descontos, pagamentos, faturação e Secretária Virtual. A
administração pertence à conta `contabilidade.rubenrodrigues@gmail.com`; os
contabilistas convidados acedem ao acompanhamento do IRS.

## Onde corre

No servidor próprio (Coolify, projeto **RR Contabilidade**), em três aplicações
e um PostgreSQL privado, sem porta pública:

| Aplicação | Endereço | Repositório |
|---|---|---|
| IRS | irs.rr-contabilidade.com | Contabilidades---IRS |
| Gestão | gestao.rr-contabilidade.com | Contabilidades---Clientes |
| Empresas | portal.rr-contabilidade.com | Contabilidades---Empresas |

Um push para `main` publica. O `Dockerfile` compila, e o Coolify só troca a
versão quando `/api/saude` responde. Os endereços públicos (`NEXT_PUBLIC_…`)
estão no `Dockerfile`; os segredos, nas variáveis do Coolify, só em execução
(lista em `.env.example`).

## Base de dados

A pasta `lib/bd` é o acesso à base e é **igual nas três aplicações** (há um
teste que o confirma): consultas, contas e sessões, dois fatores e ficheiros. A
aplicação entra com um utilizador sem privilégios (`rr_app`) e, em cada pedido,
veste o papel de quem o faz (`anon`, `authenticated` ou `service_role`): o que
cada um vê é decidido pelas regras de acesso da própria base. Os ficheiros dos
clientes também estão na base (`storage.contents`), por isso uma cópia de
segurança leva tudo.

### Migrações

Este repositório é a fonte do esquema das três plataformas:

- `db/base.sql`: papéis, contas (`auth`) e ficheiros (`storage`). Corre uma vez.
- `db/migrations/`: as migrações, por ordem.
- `scripts/migrar.mjs`: aplica as que faltam sempre que a Gestão arranca, antes
  da aplicação, e cria o utilizador `rr_app` com a palavra-passe da
  `DATABASE_URL`.
- `db/install.sql`: tudo num ficheiro, só para os testes (`npm run db:bundle`
  depois de acrescentar uma migração).

Uma migração nova tem de ir para produção **antes** (ou ao mesmo tempo) do
código do IRS ou do Empresas que precise dela: publica-se primeiro a Gestão.

### Tarefa da hora

O Coolify corre `node scripts/tarefas.mjs` de hora a hora no contentor da
Gestão: envia os pedidos e lembretes da Secretária que estiverem marcados.

## Testes

```sh
npm run typecheck
node --test tests/*.test.mjs
npm run build
```

Os testes contra um PostgreSQL a sério (contas, sessões, regras de acesso,
ficheiros) pedem o endereço de um servidor de testes; criam uma base à parte e
apagam-na no fim:

```sh
RR_TESTE_BD=postgres://utilizador:senha@localhost:5432/postgres node --test tests/bd.test.mjs
```
