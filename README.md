# Fechamento Financeiro · monthly close with bank reconciliation

> **Public demo with fictitious data.** This is a cleaned copy of a system that runs in production for a technical services company in Brazil. The client is anonymized, and every person, supplier, bank and amount in this repository is made up.

**Live demo:** available on request, just send me a message on [LinkedIn](https://www.linkedin.com/in/fernandagaranhani). To run it locally, see "Run it" below; the two demo logins (operator and view-only) are shown on the login page.

![Dashboard](docs/screenshots/dashboard.png)

## The problem

The company closed its books every month in a spreadsheet, built from the files exported from Conta Azul (the ERP). The close took a full working day.

## What I did

I was the product manager on this project, hired from outside. I defined the problem, the business rules and the scope, and built the system with Replit Agent, reviewing every prompt with Claude before sending it. I also validated the numbers. The classification and formula decisions were proposed by me and approved by the investor partner.

## How it works

1. The operator imports the Conta Azul exports (cash flow and accounts receivable).
2. Each source category is mapped to a managerial category. The system suggests the category for known suppliers and people.
3. The operator enters bank balances, investment positions and the month's revenue.
4. **Validate → Publish.** A month can only be published when the bank balances reconcile with the imported cash flow (and the monthly commentary is published). A published month can be reopened, but only with a written reason, which is kept in the audit log.
5. The partners log in with a view-only account and see the published months: cash flow, managerial P&L (cash basis), receivables aging and investment position.

![Reconciliation lock](docs/screenshots/reconciliation-lock.png)

### More screens

![Category mapping](docs/screenshots/import.png)

![Receivables aging](docs/screenshots/receivables.png)

## Rules I cared about

- Money is stored as integer cents in the domain and `numeric(14,2)` in the database. No floats.
- Investments never change the reconciliation difference or the operating result.
- CapEx (land and construction of the future office) stays out of the operating result.
- A month can't be validated without the revenue for the period.
- Parsers, import confirmation, category taxonomy and financial formulas only change through a documented decision.

## A story from go-live

Before going live, I ran an audit with AI over the imported history. It found 6 duplicated entries, worth about R$ 52k at the time, that the reconciliation hadn't caught, because the check only compared the opening and closing balances. I fixed the import rule at the source and turned the balance check into a hard lock on publishing. That's the lock you can see in the last month of this demo, which has a duplicated entry on purpose.

## Results (production)

- In production since September 2026. The spreadsheet was retired.
- The monthly close went from a full day to about 15 minutes when nothing is wrong.
- 23 months published, from January 2025 to November 2026.

## Stack

pnpm monorepo · API: Express, PostgreSQL, Drizzle, Zod · Web: React, Vite, wouter, TanStack Query, shadcn/ui · OpenAPI contract with generated clients · Tests: Vitest and Supertest · Built with Replit Agent and Claude.

## Run it

```sh
pnpm install
pnpm run seed:demo          # creates 13 months of fictitious data
pnpm --filter @workspace/api-server run dev
pnpm --filter @workspace/web run dev
```

`pnpm run demo:reset` recreates the demo data. See `replit.md` for tests and environment variables.

## Resumo em português

Sistema que substituiu a planilha de fechamento financeiro mensal de uma empresa de serviços técnicos. A operadora importa os arquivos do Conta Azul, classifica, lança saldos, investimentos e faturamento, valida e publica. O mês só é publicado quando os saldos bancários conciliam. Fui a PM do projeto: defini o problema, as regras e o escopo, construí com Replit Agent e validei os números. Está em produção desde setembro de 2026, e o fechamento caiu de um dia inteiro para cerca de 15 minutos. Esta é uma cópia pública com dados fictícios e o cliente anônimo. A demo ao vivo está disponível sob pedido pelo LinkedIn.

---

Fernanda Garanhani · Product Manager · [LinkedIn](https://www.linkedin.com/in/fernandagaranhani) · [Portfolio](https://fernanda-garanhani.replit.app)
