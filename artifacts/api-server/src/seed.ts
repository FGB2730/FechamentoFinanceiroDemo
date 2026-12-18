import argon2 from "argon2";
import {
  db,
  usersTable,
  cashAccountsTable,
  investmentBanksTable,
  investmentProductsTable,
  managerialCategoriesTable,
  peopleEntitiesTable,
  categoryMappingsTable,
  sourceCategoriesTable,
} from "@workspace/db";
import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { normalizeName } from "./lib/normalizeName";
import { logger } from "./lib/logger";

async function ensureUser(opts: {
  email: string;
  name: string;
  role: "admin" | "viewer";
  password: string;
}) {
  const existing = await db.select().from(usersTable).where(eq(usersTable.email, opts.email));
  const passwordHash = await argon2.hash(opts.password);
  if (existing.length === 0) {
    await db.insert(usersTable).values({
      email: opts.email,
      name: opts.name,
      role: opts.role,
      passwordHash,
      isActive: true,
    });
    logger.info({ email: opts.email }, "seed: user created");
  } else {
    await db
      .update(usersTable)
      .set({ passwordHash, name: opts.name, role: opts.role, isActive: true })
      .where(eq(usersTable.email, opts.email));
    logger.info({ email: opts.email }, "seed: user updated");
  }
}

async function ensureCashAccounts() {
  const existing = await db.select().from(cashAccountsTable);
  if (existing.length > 0) {
    logger.info({ count: existing.length }, "seed: cash accounts already present, skipping");
    return;
  }
  const seedRows = [
    { name: "Banco Alfa — Conta Corrente", kind: "bank" as const, displayOrder: 1 },
    { name: "Banco Beta — Conta Corrente", kind: "bank" as const, displayOrder: 2 },
    { name: "Banco Gama — Conta Corrente", kind: "bank" as const, displayOrder: 3 },
    { name: "Caixa", kind: "cash" as const, displayOrder: 4 },
  ].map((row) => ({
    ...row,
    includedInCashflowTotal: true,
    activeFromYear: 2024,
    activeFromMonth: 1,
  }));
  await db.insert(cashAccountsTable).values(seedRows);
  logger.info({ count: seedRows.length }, "seed: cash accounts inserted");
}

async function ensureInvestments() {
  const banks = await db.select().from(investmentBanksTable);
  if (banks.length > 0) {
    logger.info({ count: banks.length }, "seed: investment banks already present, skipping");
    return;
  }
  const insertedBanks = await db
    .insert(investmentBanksTable)
    .values([
      { name: "Banco Alfa", displayOrder: 1 },
      { name: "Banco Beta", displayOrder: 2 },
      { name: "Banco Gama", displayOrder: 3 },
    ])
    .returning();

  const byName: Record<string, number> = {};
  for (const b of insertedBanks) byName[b.name] = b.id;

  await db.insert(investmentProductsTable).values([
    { bankId: byName["Banco Alfa"]!, name: "CDB Alfa Liquidez Diária", kind: "cdb", principalAmount: "150000.00", activeFromYear: 2024, activeFromMonth: 1 },
    { bankId: byName["Banco Alfa"]!, name: "Fundo Alfa Curto Prazo", kind: "fundo", principalAmount: "100000.00", activeFromYear: 2024, activeFromMonth: 1 },
    { bankId: byName["Banco Beta"]!, name: "Fundo Beta Renda Fixa", kind: "fundo", principalAmount: "80000.00", activeFromYear: 2024, activeFromMonth: 1 },
    { bankId: byName["Banco Beta"]!, name: "CDB Beta DI", kind: "cdb", principalAmount: "120000.00", activeFromYear: 2024, activeFromMonth: 1 },
    { bankId: byName["Banco Gama"]!, name: "CDB Gama Pós-Fixado", kind: "cdb", principalAmount: "50000.00", activeFromYear: 2024, activeFromMonth: 1 },
  ]);
  logger.info("seed: investment banks and products inserted");
}

// ---------------------------------------------------------------------------
// Managerial categories — full CFO hierarchy, idempotent via code upsert
// ---------------------------------------------------------------------------

type CatDef = {
  code: string;
  namePt: string;
  kind: "revenue" | "revenue_financial" | "expense" | "profit_distribution" | "capex" | "investment_movement" | "bank_transfer" | "other";
  affectsOperatingResult?: boolean;
  sortOrder: number;
  parentCode?: string;
};

const ROOT_CATEGORIES: CatDef[] = [
  { code: "RECEITA",      namePt: "Receita Operacional",               kind: "revenue",             affectsOperatingResult: true,  sortOrder: 10  },
  { code: "RECEITA_FIN",  namePt: "Receita Financeira",                kind: "revenue_financial",   affectsOperatingResult: false, sortOrder: 20  },
  { code: "DESP_ADM",     namePt: "Despesas Administrativas",          kind: "expense",             affectsOperatingResult: true,  sortOrder: 30  },
  { code: "CPV",          namePt: "Custo de Produtos Vendidos",        kind: "expense",             affectsOperatingResult: true,  sortOrder: 40  },
  { code: "SERV",         namePt: "Serviços",                          kind: "expense",             affectsOperatingResult: true,  sortOrder: 50  },
  { code: "VIAG",         namePt: "Viagens",                          kind: "expense",             affectsOperatingResult: true,  sortOrder: 60  },
  { code: "IMP",          namePt: "Impostos",                          kind: "expense",             affectsOperatingResult: true,  sortOrder: 70  },
  { code: "CAPEX",        namePt: "CAPEX / Imobilizado",               kind: "capex",               affectsOperatingResult: false, sortOrder: 80  },
  { code: "DESP_FIN",     namePt: "Despesas Financeiras",              kind: "expense",             affectsOperatingResult: false, sortOrder: 90  },
  { code: "EMP_FIN",      namePt: "Empréstimos / Financiamentos",      kind: "expense",             affectsOperatingResult: false, sortOrder: 100 },
  { code: "MOV_INV",      namePt: "Movimentação de Investimentos",     kind: "investment_movement", affectsOperatingResult: false, sortOrder: 110 },
  { code: "TRANSF",       namePt: "Transferências entre Bancos",       kind: "bank_transfer",       affectsOperatingResult: false, sortOrder: 120 },
  { code: "PESS_FUNC",    namePt: "Pessoas > Funcionários",            kind: "expense",             affectsOperatingResult: true,  sortOrder: 130 },
  { code: "SOCIOS",       namePt: "Sócios",                            kind: "expense",             affectsOperatingResult: true,  sortOrder: 140 },
  { code: "DISTRIB",      namePt: "Distribuição de Lucros",            kind: "profit_distribution", affectsOperatingResult: false, sortOrder: 150 },
  // Legacy catch-all — kept so existing mappings pointing to DESPESA still resolve
  { code: "DESPESA",      namePt: "Despesa Operacional (Geral)",       kind: "expense",             affectsOperatingResult: true,  sortOrder: 160 },
  // Outras Despesas — for occasional, low-frequency or non-material expenses
  { code: "DESP_OUT",     namePt: "Outras Despesas",                   kind: "expense",             affectsOperatingResult: false, sortOrder: 170 },
];

const CHILD_CATEGORIES: CatDef[] = [
  // Receita Operacional children
  { code: "RECV_OP_VEND",  namePt: "Vendas",                                     kind: "revenue",   affectsOperatingResult: true, sortOrder: 11, parentCode: "RECEITA" },
  { code: "RECV_OP_FRET",  namePt: "Fretes recebidos",                            kind: "revenue",   affectsOperatingResult: true, sortOrder: 12, parentCode: "RECEITA" },
  { code: "RECV_OP_OUTR",  namePt: "Outras receitas operacionais",                kind: "revenue",   affectsOperatingResult: true, sortOrder: 13, parentCode: "RECEITA" },

  // Despesas Administrativas children
  { code: "DESP_ADM_ALU",  namePt: "Aluguel",                                    kind: "expense",   affectsOperatingResult: true, sortOrder: 31, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_CONT", namePt: "Contabilidade",                               kind: "expense",   affectsOperatingResult: true, sortOrder: 32, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_INT",  namePt: "Internet",                                    kind: "expense",   affectsOperatingResult: true, sortOrder: 33, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_LUZ",  namePt: "Luz",                                         kind: "expense",   affectsOperatingResult: true, sortOrder: 34, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_AGU",  namePt: "Água",                                        kind: "expense",   affectsOperatingResult: true, sortOrder: 35, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_TEL",  namePt: "Telefonia",                                   kind: "expense",   affectsOperatingResult: true, sortOrder: 36, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_MKT",  namePt: "Marketing / Publicidade",                     kind: "expense",   affectsOperatingResult: true, sortOrder: 37, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_LIC",  namePt: "Licenças / Softwares",                        kind: "expense",   affectsOperatingResult: true, sortOrder: 38, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_MAT",  namePt: "Material de Escritório",                      kind: "expense",   affectsOperatingResult: true, sortOrder: 39, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_CUR",  namePt: "Cursos e Treinamentos",                       kind: "expense",   affectsOperatingResult: true, sortOrder: 40, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_CONF", namePt: "Confraternizações / Patrocínios",              kind: "expense",   affectsOperatingResult: true, sortOrder: 41, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_SEDE", namePt: "Sede",                                         kind: "expense",   affectsOperatingResult: true, sortOrder: 42, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_OUT",  namePt: "Outros (Administrativo)",                      kind: "expense",   affectsOperatingResult: true, sortOrder: 43, parentCode: "DESP_ADM" },
  { code: "DESP_ADM_INF",  namePt: "Infrações de Trânsito",                        kind: "expense",   affectsOperatingResult: true, sortOrder: 44, parentCode: "DESP_ADM" },

  // Custo de Produtos Vendidos children
  { code: "CPV_FORN",      namePt: "Fornecedores",                                kind: "expense",   affectsOperatingResult: true, sortOrder: 41, parentCode: "CPV" },
  { code: "CPV_OUT",       namePt: "Outros CPV",                                  kind: "expense",   affectsOperatingResult: true, sortOrder: 43, parentCode: "CPV" },

  // Serviços children
  { code: "SERV_ACES",     namePt: "Acessórios de Instalação",                    kind: "expense",   affectsOperatingResult: true, sortOrder: 51, parentCode: "SERV" },
  { code: "SERV_CREA",     namePt: "CREA / ART",                                 kind: "expense",   affectsOperatingResult: true, sortOrder: 52, parentCode: "SERV" },
  { code: "SERV_CORR",     namePt: "Correios",                                    kind: "expense",   affectsOperatingResult: true, sortOrder: 53, parentCode: "SERV" },
  { code: "SERV_OUT",      namePt: "Outros Serviços",                             kind: "expense",   affectsOperatingResult: true, sortOrder: 54, parentCode: "SERV" },
  { code: "SERV_MAN",      namePt: "Manutenção de Equipamentos",                   kind: "expense",   affectsOperatingResult: true, sortOrder: 55, parentCode: "SERV" },
  { code: "SERV_SEG",      namePt: "Seguro de Equipamentos",                       kind: "expense",   affectsOperatingResult: true, sortOrder: 56, parentCode: "SERV" },

  // Viagens children
  { code: "VIAG_ALIM",     namePt: "Alimentação (Viagem)",                        kind: "expense",   affectsOperatingResult: true, sortOrder: 61, parentCode: "VIAG" },
  { code: "VIAG_HOSP",     namePt: "Hospedagem",                                  kind: "expense",   affectsOperatingResult: true, sortOrder: 62, parentCode: "VIAG" },
  { code: "VIAG_COMB",     namePt: "Combustível",                                 kind: "expense",   affectsOperatingResult: true, sortOrder: 63, parentCode: "VIAG" },
  { code: "VIAG_PASS",     namePt: "Passagens Aéreas",                            kind: "expense",   affectsOperatingResult: true, sortOrder: 64, parentCode: "VIAG" },
  { code: "VIAG_PED",      namePt: "Pedágio / Sem Parar",                         kind: "expense",   affectsOperatingResult: true, sortOrder: 65, parentCode: "VIAG" },
  { code: "VIAG_TAXI",     namePt: "Táxi / Uber",                                 kind: "expense",   affectsOperatingResult: true, sortOrder: 66, parentCode: "VIAG" },
  { code: "VIAG_ESTA",     namePt: "Estacionamento",                              kind: "expense",   affectsOperatingResult: true, sortOrder: 67, parentCode: "VIAG" },
  { code: "VIAG_ALUC",     namePt: "Aluguel de Carro",                            kind: "expense",   affectsOperatingResult: true, sortOrder: 68, parentCode: "VIAG" },
  { code: "VIAG_OUT",      namePt: "Outros (Viagem)",                             kind: "expense",   affectsOperatingResult: true, sortOrder: 69, parentCode: "VIAG" },
  { code: "VIAG_MAN",      namePt: "Manutenção de Veículos",                       kind: "expense",   affectsOperatingResult: true, sortOrder: 70, parentCode: "VIAG" },
  { code: "VIAG_SEG",      namePt: "Seguro de Veículos",                           kind: "expense",   affectsOperatingResult: true, sortOrder: 71, parentCode: "VIAG" },

  // Impostos children
  { code: "IMP_SN",        namePt: "Simples Nacional",                            kind: "expense",   affectsOperatingResult: true, sortOrder: 71, parentCode: "IMP" },
  { code: "IMP_ISS",       namePt: "ISS",                                         kind: "expense",   affectsOperatingResult: true, sortOrder: 72, parentCode: "IMP" },
  { code: "IMP_ALV",       namePt: "Alvará",                                      kind: "expense",   affectsOperatingResult: true, sortOrder: 73, parentCode: "IMP" },
  { code: "IMP_IPVA",      namePt: "IPVA / DPVAT",                                kind: "expense",   affectsOperatingResult: true, sortOrder: 74, parentCode: "IMP" },
  { code: "IMP_GAN",       namePt: "Ganho de Capital",                             kind: "expense",   affectsOperatingResult: false, sortOrder: 75, parentCode: "IMP" },
  { code: "IMP_OUT",       namePt: "Outros (Impostos)",                            kind: "expense",   affectsOperatingResult: true, sortOrder: 76, parentCode: "IMP" },

  // CAPEX level-1 groups
  { code: "CAPEX_EQUIP",   namePt: "Equipamentos",                               kind: "capex",     affectsOperatingResult: false, sortOrder: 81, parentCode: "CAPEX" },
  { code: "CAPEX_VEIC",    namePt: "Veículos",                                   kind: "capex",     affectsOperatingResult: false, sortOrder: 85, parentCode: "CAPEX" },
  // Imóveis / Sede — terreno e obras da futura sede (decisão de produto 2026-12)
  { code: "CAPEX_IMOV",    namePt: "Imóveis / Sede",                             kind: "capex",     affectsOperatingResult: false, sortOrder: 86, parentCode: "CAPEX" },
  { code: "CAPEX_OUT",     namePt: "Outros (CAPEX)",                              kind: "capex",     affectsOperatingResult: false, sortOrder: 89, parentCode: "CAPEX" },

  // Despesas Financeiras children
  { code: "DESP_FIN_TAR",  namePt: "Tarifas Bancárias",                           kind: "expense",   affectsOperatingResult: false, sortOrder: 91, parentCode: "DESP_FIN" },

  // Empréstimos children
  { code: "EMP_FIN_PRON",  namePt: "Pronampe",                                   kind: "expense",   affectsOperatingResult: false, sortOrder: 101, parentCode: "EMP_FIN" },

  // Movimentação de Investimentos children
  { code: "MOV_INV_APL",   namePt: "Aplicação",                                  kind: "investment_movement", affectsOperatingResult: false, sortOrder: 111, parentCode: "MOV_INV" },
  { code: "MOV_INV_RES",   namePt: "Resgate",                                    kind: "investment_movement", affectsOperatingResult: false, sortOrder: 112, parentCode: "MOV_INV" },

  // Pessoas > Funcionários children (level 1)
  { code: "PESS_FUNC_SAL", namePt: "Salários",                                   kind: "expense",   affectsOperatingResult: true, sortOrder: 131, parentCode: "PESS_FUNC" },
  { code: "PESS_FUNC_BEN", namePt: "Benefícios",                                  kind: "expense",   affectsOperatingResult: true, sortOrder: 132, parentCode: "PESS_FUNC" },
  { code: "PESS_FUNC_COM", namePt: "Comissão",                                   kind: "expense",   affectsOperatingResult: true, sortOrder: 135, parentCode: "PESS_FUNC" },
  { code: "PESS_FUNC_ENC", namePt: "Encargos",                                   kind: "expense",   affectsOperatingResult: true, sortOrder: 136, parentCode: "PESS_FUNC" },
  { code: "PESS_FUNC_OBR", namePt: "Obrigações / Deduções vinculadas à folha",   kind: "expense",   affectsOperatingResult: true, sortOrder: 137, parentCode: "PESS_FUNC" },
  { code: "PESS_FUNC_OUT", namePt: "Outros (Funcionários)",                       kind: "expense",   affectsOperatingResult: true, sortOrder: 138, parentCode: "PESS_FUNC" },

  // Sócios children (level 1)
  { code: "SOC_PROLAB",    namePt: "Pró-labore",                                  kind: "expense",   affectsOperatingResult: true, sortOrder: 141, parentCode: "SOCIOS" },
  { code: "SOC_BEN",       namePt: "Benefícios (Sócios)",                         kind: "expense",   affectsOperatingResult: true, sortOrder: 142, parentCode: "SOCIOS" },
  { code: "SOC_OUT",       namePt: "Outros (Sócios)",                             kind: "expense",   affectsOperatingResult: true, sortOrder: 145, parentCode: "SOCIOS" },

  // Outras Despesas children — occasional / non-material expenses; no person_id, no compensationType
  { code: "DESP_OUT_UNI",  namePt: "Uniformes",                                   kind: "expense",   affectsOperatingResult: false, sortOrder: 171, parentCode: "DESP_OUT" },
  { code: "DESP_OUT_REM",  namePt: "Reembolsos / Ajustes pontuais",               kind: "expense",   affectsOperatingResult: false, sortOrder: 172, parentCode: "DESP_OUT" },
  { code: "DESP_OUT_EVT",  namePt: "Despesas eventuais",                           kind: "expense",   affectsOperatingResult: false, sortOrder: 173, parentCode: "DESP_OUT" },
  { code: "DESP_OUT_OUT",  namePt: "Outros",                                       kind: "expense",   affectsOperatingResult: false, sortOrder: 174, parentCode: "DESP_OUT" },
];

const GRANDCHILD_CATEGORIES: CatDef[] = [
  // CAPEX > Equipamentos children
  { code: "CAPEX_EQUIP_AQ",  namePt: "Aquisição",                                kind: "capex",   affectsOperatingResult: false, sortOrder: 82, parentCode: "CAPEX_EQUIP" },
  { code: "CAPEX_EQUIP_MAN", namePt: "Manutenção",                               kind: "capex",   affectsOperatingResult: false, sortOrder: 83, parentCode: "CAPEX_EQUIP" },
  { code: "CAPEX_EQUIP_SEG", namePt: "Seguro",                                   kind: "capex",   affectsOperatingResult: false, sortOrder: 84, parentCode: "CAPEX_EQUIP" },

  // CAPEX > Veículos children
  { code: "CAPEX_VEIC_AQ",   namePt: "Aquisição",                                kind: "capex",   affectsOperatingResult: false, sortOrder: 86, parentCode: "CAPEX_VEIC" },
  { code: "CAPEX_VEIC_MAN",  namePt: "Manutenção",                               kind: "capex",   affectsOperatingResult: false, sortOrder: 87, parentCode: "CAPEX_VEIC" },
  { code: "CAPEX_VEIC_SEG",  namePt: "Seguro",                                   kind: "capex",   affectsOperatingResult: false, sortOrder: 88, parentCode: "CAPEX_VEIC" },
  { code: "CAPEX_VEIC_INF",  namePt: "Infração",                                 kind: "capex",   affectsOperatingResult: false, sortOrder: 89, parentCode: "CAPEX_VEIC" },

  // CAPEX > Imóveis / Sede children
  { code: "CAPEX_IMOV_TER",  namePt: "Terreno",                                  kind: "capex",   affectsOperatingResult: false, sortOrder: 87, parentCode: "CAPEX_IMOV" },
  { code: "CAPEX_IMOV_OBR",  namePt: "Construção / Obras da Sede",               kind: "capex",   affectsOperatingResult: false, sortOrder: 88, parentCode: "CAPEX_IMOV" },

  // Funcionários > Benefícios children
  { code: "PESS_FUNC_BEN_ALT", namePt: "Alimentação / Transporte",               kind: "expense", affectsOperatingResult: true, sortOrder: 133, parentCode: "PESS_FUNC_BEN" },
  { code: "PESS_FUNC_BEN_SAU", namePt: "Plano de Saúde",                         kind: "expense", affectsOperatingResult: true, sortOrder: 134, parentCode: "PESS_FUNC_BEN" },
  { code: "PESS_FUNC_BEN_ODO", namePt: "Odontológico / Amil",                    kind: "expense", affectsOperatingResult: true, sortOrder: 135, parentCode: "PESS_FUNC_BEN" },
  { code: "PESS_FUNC_BEN_EDU", namePt: "Educação / Faculdade",                   kind: "expense", affectsOperatingResult: true, sortOrder: 136, parentCode: "PESS_FUNC_BEN" },

  // Sócios > Benefícios children
  { code: "SOC_BEN_SAU",    namePt: "Plano de Saúde (Sócios)",                   kind: "expense", affectsOperatingResult: true, sortOrder: 143, parentCode: "SOC_BEN" },
  { code: "SOC_BEN_ODO",    namePt: "Odontológico / Amil (Sócios)",              kind: "expense", affectsOperatingResult: true, sortOrder: 144, parentCode: "SOC_BEN" },

  // CPV > Fornecedores children — one leaf per supplier; no person_id / compensationType
  { code: "CPV_FORN_ABS",  namePt: "Filtros Horizonte",                           kind: "expense", affectsOperatingResult: true, sortOrder: 411, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_IGE",  namePt: "Ar Limpo Componentes",                        kind: "expense", affectsOperatingResult: true, sortOrder: 412, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_LIN",  namePt: "Metalúrgica Vale Azul",                       kind: "expense", affectsOperatingResult: true, sortOrder: 413, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_MUL",  namePt: "Clima Técnico Distribuidora",                 kind: "expense", affectsOperatingResult: true, sortOrder: 414, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_SOL",  namePt: "Elemento Puro Suprimentos",                   kind: "expense", affectsOperatingResult: true, sortOrder: 415, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_SPE",  namePt: "Ventus Equipamentos",                         kind: "expense", affectsOperatingResult: true, sortOrder: 416, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_WR",   namePt: "Exaustores Aurora",                           kind: "expense", affectsOperatingResult: true, sortOrder: 417, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_DIS",  namePt: "Casa do Filtro Azul",                         kind: "expense", affectsOperatingResult: true, sortOrder: 418, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_MP",   namePt: "Filtros Serra Verde",                         kind: "expense", affectsOperatingResult: true, sortOrder: 419, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_FLT",  namePt: "Filtra Mais",                                 kind: "expense", affectsOperatingResult: true, sortOrder: 420, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_OUT",  namePt: "Outros Fornecedores",                         kind: "expense", affectsOperatingResult: true, sortOrder: 421, parentCode: "CPV_FORN" },
];

async function upsertCategories(cats: CatDef[], codeToId: Map<string, number>): Promise<void> {
  for (const cat of cats) {
    const parentId = cat.parentCode ? (codeToId.get(cat.parentCode) ?? null) : null;
    const [row] = await db
      .insert(managerialCategoriesTable)
      .values({
        code: cat.code,
        namePt: cat.namePt,
        kind: cat.kind,
        affectsOperatingResult: cat.affectsOperatingResult ?? true,
        sortOrder: cat.sortOrder,
        parentId,
      })
      .onConflictDoUpdate({
        target: managerialCategoriesTable.code,
        set: {
          namePt: cat.namePt,
          kind: cat.kind,
          affectsOperatingResult: cat.affectsOperatingResult ?? true,
          sortOrder: cat.sortOrder,
          parentId,
        },
      })
      .returning({ id: managerialCategoriesTable.id });
    if (row) codeToId.set(cat.code, row.id);
  }
}

async function ensureManagerialCategories() {
  const codeToId = new Map<string, number>();
  // Pass 1: root
  await upsertCategories(ROOT_CATEGORIES, codeToId);
  // Pass 2: level-1 children
  await upsertCategories(CHILD_CATEGORIES, codeToId);
  // Pass 3: level-2 children
  await upsertCategories(GRANDCHILD_CATEGORIES, codeToId);
  logger.info({ count: codeToId.size }, "seed: managerial categories upserted");
}

// ---------------------------------------------------------------------------
// One-time migration: legacy CPV_SPEED → CPV_FORN_SPE (level-2)
// ---------------------------------------------------------------------------

async function migrateLegacyCpvSupplierToFornecedores(): Promise<void> {
  const [legacyRow] = await db
    .select({ id: managerialCategoriesTable.id })
    .from(managerialCategoriesTable)
    .where(eq(managerialCategoriesTable.code, "CPV_SPEED"));

  if (!legacyRow) {
    return;
  }

  const [fornSpeRow] = await db
    .select({ id: managerialCategoriesTable.id })
    .from(managerialCategoriesTable)
    .where(eq(managerialCategoriesTable.code, "CPV_FORN_SPE"));

  if (!fornSpeRow) {
    logger.warn("migrateLegacyCpvSupplierToFornecedores: CPV_FORN_SPE not found — skipping");
    return;
  }

  const updated = await db
    .update(categoryMappingsTable)
    .set({ managerialCategoryId: fornSpeRow.id })
    .where(eq(categoryMappingsTable.managerialCategoryId, legacyRow.id))
    .returning({ id: categoryMappingsTable.id });

  await db
    .delete(managerialCategoriesTable)
    .where(eq(managerialCategoriesTable.id, legacyRow.id));

  logger.info(
    { migratedMappings: updated.length, from: "CPV_SPEED", to: "CPV_FORN_SPE" },
    "seed: migrated legacy supplier category to CPV > Fornecedores > Ventus Equipamentos",
  );
}

// ---------------------------------------------------------------------------
// People entities — seed initial list, idempotent via name upsert
// ---------------------------------------------------------------------------

type PersonDef = {
  name: string;
  type: "employee" | "partner" | "other";
  activeFromYear: number;
  activeFromMonth: number;
};

const PEOPLE_SEED: PersonDef[] = [
  { name: "Helena",    type: "employee", activeFromYear: 2025, activeFromMonth: 1 },
  { name: "Otávio",   type: "employee", activeFromYear: 2025, activeFromMonth: 1 },
  { name: "Rafael",    type: "partner",  activeFromYear: 2025, activeFromMonth: 1 },
  { name: "Bianca",    type: "employee", activeFromYear: 2025, activeFromMonth: 1 },
  { name: "Marina",   type: "partner",  activeFromYear: 2025, activeFromMonth: 1 },
  { name: "Thiago",   type: "employee", activeFromYear: 2025, activeFromMonth: 1 },
  { name: "Camila",   type: "employee", activeFromYear: 2025, activeFromMonth: 1 },
  { name: "Samuel",    type: "employee", activeFromYear: 2025, activeFromMonth: 1 },
  { name: "Elisa",     type: "employee", activeFromYear: 2025, activeFromMonth: 1 },
  { name: "Davi",    type: "employee", activeFromYear: 2025, activeFromMonth: 1 },
  { name: "Bruno",  type: "employee", activeFromYear: 2025, activeFromMonth: 1 },
];

/**
 * Merge exact-name and accent-variant duplicates in the DB.
 * Canonical: prefers the record with the most mappings, then earliest id.
 * Transfers all category_mappings.person_id references, then deletes duplicates.
 */
async function cleanupDuplicatePeople(): Promise<void> {
  const people = await db
    .select()
    .from(peopleEntitiesTable)
    .orderBy(asc(peopleEntitiesTable.id));

  if (people.length === 0) return;

  // Count mappings per person
  const allMappings = await db
    .select({ personId: categoryMappingsTable.personId })
    .from(categoryMappingsTable);

  const mappingCounts = new Map<number, number>();
  for (const m of allMappings) {
    if (m.personId != null) {
      mappingCounts.set(m.personId, (mappingCounts.get(m.personId) ?? 0) + 1);
    }
  }

  // Group by normalizedName
  const groups = new Map<string, typeof people>();
  for (const person of people) {
    const key = normalizeName(person.name);
    const arr = groups.get(key) ?? [];
    arr.push(person);
    groups.set(key, arr);
  }

  let mergedCount = 0;
  for (const [key, members] of groups) {
    if (members.length <= 1) continue;

    // Skip groups where members have different types — same name, different role
    // means they are genuinely different people (e.g., "Rafael" partner vs employee).
    const types = new Set(members.map((m) => m.type));
    if (types.size > 1) {
      logger.info(
        { normalizedName: key, types: [...types], ids: members.map((m) => m.id) },
        "seed: skipping merge — same name but different types",
      );
      continue;
    }

    // Sort: most mappings first, then lowest id
    const sorted = [...members].sort((a, b) => {
      const cA = mappingCounts.get(a.id) ?? 0;
      const cB = mappingCounts.get(b.id) ?? 0;
      if (cB !== cA) return cB - cA;
      return a.id - b.id;
    });

    const canonical = sorted[0]!;
    const duplicates = sorted.slice(1);

    logger.info(
      {
        normalizedName: key,
        canonical: { id: canonical.id, name: canonical.name },
        removing: duplicates.map((d) => ({ id: d.id, name: d.name })),
      },
      "seed: merging duplicate people",
    );

    // Transfer mappings from all duplicates to canonical
    for (const dup of duplicates) {
      await db
        .update(categoryMappingsTable)
        .set({ personId: canonical.id })
        .where(eq(categoryMappingsTable.personId, dup.id));
    }

    // Delete duplicate records
    await db
      .delete(peopleEntitiesTable)
      .where(inArray(peopleEntitiesTable.id, duplicates.map((d) => d.id)));

    mergedCount++;
  }

  if (mergedCount > 0) {
    logger.info({ mergedCount }, "seed: duplicate people cleanup complete");
  }
}

/**
 * Insert seed people, skipping any whose normalised name already exists.
 * Runs after cleanupDuplicatePeople so normalised-name checks are accurate.
 */
async function ensurePeopleEntities() {
  const existing = await db.select().from(peopleEntitiesTable);
  // Key on name+type so that two people with the same name but different roles
  // (e.g., "Rafael" partner vs "Rafael" employee) can coexist.
  const existingKeys = new Set(existing.map((p) => `${normalizeName(p.name)}|${p.type}`));

  let inserted = 0;
  for (const person of PEOPLE_SEED) {
    const key = `${normalizeName(person.name)}|${person.type}`;
    if (existingKeys.has(key)) continue;
    await db.insert(peopleEntitiesTable).values({
      name: person.name,
      type: person.type,
      activeFromYear: person.activeFromYear,
      activeFromMonth: person.activeFromMonth,
    });
    existingKeys.add(key);
    inserted++;
  }
  logger.info({ total: PEOPLE_SEED.length, inserted }, "seed: people entities checked");
}

/**
 * One-time cleanup: clear personId / compensationType from category mappings
 * that belong to non-people managerial categories.
 * Safe to re-run — only touches dirty rows.
 */
async function fixNonPeopleCategoryMappings(): Promise<void> {
  const PEOPLE_PREFIXES = ["PESS_FUNC", "SOC", "SOCIOS", "DISTRIB"];
  const isPeopleCategoryCode = (code: string) =>
    PEOPLE_PREFIXES.some((p) => code === p || code.startsWith(p + "_"));

  const allCats = await db
    .select({ id: managerialCategoriesTable.id, code: managerialCategoriesTable.code })
    .from(managerialCategoriesTable);

  const nonPeopleIds = allCats.filter((c) => !isPeopleCategoryCode(c.code)).map((c) => c.id);

  if (nonPeopleIds.length === 0) return;

  // Update in one shot: non-people categories that have stale person/compensation data
  const result = await db
    .update(categoryMappingsTable)
    .set({ personId: null, compensationType: null })
    .where(
      and(
        inArray(categoryMappingsTable.managerialCategoryId, nonPeopleIds),
        or(
          isNotNull(categoryMappingsTable.personId),
          isNotNull(categoryMappingsTable.compensationType),
        ),
      ),
    )
    .returning({ id: categoryMappingsTable.id });

  if (result.length === 0) {
    logger.info("seed: non-people mapping cleanup — nothing to fix");
  } else {
    logger.info(
      { count: result.length, ids: result.map((r) => r.id) },
      "seed: cleared personId/compensationType from non-people category mappings",
    );
  }
}

/**
 * Repairs the Aluguel source category mapping.
 *
 * The mapping for rawPath="Despesas Administrativas > Aluguel" was historically
 * corrupted by integration tests that grabbed body[0] from GET /mappings (which
 * resolved to Aluguel because it is alphabetically first) and wrote test data
 * (PESS_FUNC_SAL / Bianca / salary) onto it.
 *
 * This function ensures the mapping always points to DESP_ADM_ALU with no
 * person association, regardless of prior test runs.
 */
async function fixAluguelMapping(): Promise<void> {
  const [aluguelSrc] = await db
    .select({ id: sourceCategoriesTable.id })
    .from(sourceCategoriesTable)
    .where(eq(sourceCategoriesTable.rawPath, "Despesas Administrativas > Aluguel"));

  if (!aluguelSrc) {
    logger.info("seed: fixAluguelMapping — source category not found, skipping");
    return;
  }

  const [aluguelMgmt] = await db
    .select({ id: managerialCategoriesTable.id })
    .from(managerialCategoriesTable)
    .where(eq(managerialCategoriesTable.code, "DESP_ADM_ALU"));

  if (!aluguelMgmt) {
    logger.info("seed: fixAluguelMapping — DESP_ADM_ALU category not found, skipping");
    return;
  }

  const result = await db
    .update(categoryMappingsTable)
    .set({
      managerialCategoryId: aluguelMgmt.id,
      personId: null,
      compensationType: null,
      validFromYear: 2025,
      validFromMonth: 1,
      validToYear: null,
      validToMonth: null,
      mappedAt: new Date(),
    })
    .where(eq(categoryMappingsTable.sourceCategoryId, aluguelSrc.id))
    .returning({ id: categoryMappingsTable.id });

  if (result.length > 0) {
    logger.info(
      { ids: result.map((r) => r.id) },
      "seed: fixAluguelMapping — repaired Aluguel mapping → DESP_ADM_ALU",
    );
  } else {
    logger.info("seed: fixAluguelMapping — no mapping rows to repair");
  }
}

async function main() {
  const adminPassword = process.env["ADMIN_PASSWORD"] || "demo1234";
  const viewerPassword = process.env["VIEWER_PASSWORD"] || "demo1234";

  await ensureUser({
    email: "demo-admin@atlas-exemplo.com.br",
    name: "Administrador Atlas",
    role: "admin",
    password: adminPassword,
  });
  await ensureUser({
    email: "demo-socio@atlas-exemplo.com.br",
    name: "Sócio Atlas",
    role: "viewer",
    password: viewerPassword,
  });
  await ensureCashAccounts();
  await ensureInvestments();
  await ensureManagerialCategories();
  await migrateLegacyCpvSupplierToFornecedores();
  await cleanupDuplicatePeople();
  await ensurePeopleEntities();
  await fixAluguelMapping();
  await fixNonPeopleCategoryMappings();
  logger.info("seed: done");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    logger.error({ err }, "seed failed");
    process.exit(1);
  });
