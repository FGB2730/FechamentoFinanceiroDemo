# Fechamento Financeiro — Atlas Serviços Técnicos (Demo)

Dashboard gerencial de fechamento financeiro em versão de demonstração pública com dados 100% fictícios (**Atlas Serviços Técnicos Ltda**). O backend usa Express + PostgreSQL + Drizzle; o frontend usa React + Vite + wouter + TanStack Query + shadcn/ui. O contrato é OpenAPI, com clientes gerados por codegen; testes usam Vitest + Supertest.

## Como executar

Na raiz do workspace:

- Instalar: `pnpm install`
- Aplicar schema no banco de desenvolvimento: `pnpm --filter @workspace/db run push-force`
- Popular base de demonstração (13 meses fictícios via fluxos reais): `pnpm run seed:demo`
- Resetar e repopular a base de demonstração: `pnpm run demo:reset`
- API em desenvolvimento: `pnpm --filter @workspace/api-server run dev`
- Web em desenvolvimento: `pnpm --filter @workspace/web run dev`
- Typecheck completo: `pnpm run typecheck`
- Testes da web: `pnpm --filter @workspace/web run test`
- Regenerar clientes e schemas após editar OpenAPI: `pnpm --filter @workspace/api-spec run codegen`

Os comandos de desenvolvimento também estão configurados nos workflows do Replit. A API usa a porta `PORT` (8080 no workflow atual); o Vite da web aceita `--host 0.0.0.0`.

## Credenciais de demonstração

Criadas automaticamente por `pnpm run seed:demo` e `pnpm run demo:reset` (também exibidas na tela de login):

- **Administrador (`demo-admin`)**: `demo-admin@atlas-exemplo.com.br` / `demo1234`
- **Visualização (`demo-socio`)**: `demo-socio@atlas-exemplo.com.br` / `demo1234`

O seed gera 13 meses (jan/2025 a jan/2026): os 12 meses de 2025 são conciliados, validados e publicados; jan/2026 fica em rascunho com uma divergência proposital de R$ 14.850,00 (lançamento duplicado de fornecedor no CSV) para demonstrar a trava de conciliação do fechamento.

## Regras obrigatórias

- Modele dinheiro como centavos inteiros na camada de domínio e como `numeric` fixo com escala 2 no banco (`numeric(14,2)` em `lib/db/src/schema/`); nunca use `float` para dinheiro.
- Mantenha todos os textos da interface em pt-BR.
- Valide todo body de escrita com Zod; bodies de escrita devem rejeitar campos extras quando o schema exigir.
- OpenAPI é o contrato: depois de editar `lib/api-spec/openapi.yaml`, rode o codegen antes de alterar consumidores.
- `requireAdmin` e `requireAuth` são a fronteira de segurança; não a contorne em rotas ou na interface.
- Investimentos nunca podem alterar `reconciliation.difference` nem o resultado operacional.
- Não altere parsers, confirmação de importações, taxonomia de categorias, regras de validade de mapeamentos ou fórmulas financeiras sem uma decisão deliberada e documentada.

## Taxonomia gerencial — Imóveis / Sede

- Terreno e obras da futura sede são CapEx: `CAPEX_IMOV` (Imóveis / Sede, sob `CAPEX`) com as folhas `CAPEX_IMOV_TER` (Terreno) e `CAPEX_IMOV_OBR` (Construção / Obras da Sede); `kind=capex`, sem efeito no resultado operacional nem no Resultado Gerencial. Mapear somente as folhas.

## Testes compartilhados

As suítes da API são destrutivas e só podem usar um banco de teste isolado, preparado previamente com o mesmo schema e fixtures de autenticação. Configure `TEST_DATABASE_URL` com a conexão desse banco e sinalize intencionalmente seu uso com `DEMO_TEST_DB=1`:

```sh
DEMO_TEST_DB=1 TEST_DATABASE_URL='postgresql://.../demo_test' \
  pnpm --filter @workspace/api-server run test
```

O processo de teste nunca usa `DATABASE_URL` como fallback e aborta se `TEST_DATABASE_URL` apontar para o mesmo banco de `DATABASE_URL`, `DEMO_DEVELOPMENT_DATABASE_URL` ou `DEMO_PRODUCTION_DATABASE_URL`. Em CI ou ambientes que substituam `DATABASE_URL`, mantenha `DEMO_DEVELOPMENT_DATABASE_URL` configurada com a URL operacional protegida. Não reutilize a URL do banco da aplicação.

As suítes compartilham o banco isolado e devem rodar sequencialmente; o `vitest.config.ts` mantém `fileParallelism: false`.
