/**
 * Demo seed script for Atlas Serviços Técnicos Ltda — Fechamento Financeiro.
 *
 * Generates 13 months of plausible fictional data (Jan/2025–Jan/2026) and
 * drives the REAL application flows via Express routes (import preview,
 * category mapping, import confirm, bank balances, investment positions/events,
 * monthly billing, commentary publication, technical validation & closing
 * publication).
 *
 * - Jan/2025–Dec/2025 (12 months): validated and published.
 * - Jan/2026 (13th month): left in draft with an intentional R$ 14.850,00
 *   reconciliation gap (duplicated supplier payment in the CSV) to demonstrate
 *   the closing lock that prevents publishing while balances diverge.
 */

import argon2 from "argon2";
import request from "supertest";
import * as XLSX from "xlsx";
import { eq } from "drizzle-orm";
import {
  db,
  usersTable,
  managerialCategoriesTable,
  peopleEntitiesTable,
  cashAccountsTable,
  investmentBanksTable,
  investmentProductsTable,
} from "@workspace/db";
import app from "../app";
import { logger } from "../lib/logger";

const DEMO_ADMIN_EMAIL = "demo-admin@atlas-exemplo.com.br";
const DEMO_VIEWER_EMAIL = "demo-socio@atlas-exemplo.com.br";
const DEMO_PASSWORD = "demo1234";

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function formatBr(n: number): string {
  const neg = n < 0;
  const abs = Math.abs(n).toFixed(2);
  const [intPart, dec] = abs.split(".");
  const grouped = intPart!.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}${grouped},${dec}`;
}

function money(n: number): string {
  return n.toFixed(2);
}

// ---------------------------------------------------------------------------
// Base catalog seeding (users, managerial categories, fictional people)
// ---------------------------------------------------------------------------

type CatDef = {
  code: string;
  namePt: string;
  kind:
    | "revenue"
    | "revenue_financial"
    | "expense"
    | "profit_distribution"
    | "capex"
    | "investment_movement"
    | "bank_transfer"
    | "other";
  affectsOperatingResult?: boolean;
  sortOrder: number;
  parentCode?: string;
};

const ROOT_CATEGORIES: CatDef[] = [
  { code: "RECEITA",     namePt: "Receita Operacional",           kind: "revenue",             affectsOperatingResult: true,  sortOrder: 10 },
  { code: "RECEITA_FIN", namePt: "Receita Financeira",            kind: "revenue_financial",   affectsOperatingResult: false, sortOrder: 20 },
  { code: "DESP_ADM",    namePt: "Despesas Administrativas",      kind: "expense",             affectsOperatingResult: true,  sortOrder: 30 },
  { code: "CPV",         namePt: "Custo de Produtos Vendidos",    kind: "expense",             affectsOperatingResult: true,  sortOrder: 40 },
  { code: "SERV",        namePt: "Serviços",                      kind: "expense",             affectsOperatingResult: true,  sortOrder: 50 },
  { code: "VIAG",        namePt: "Viagens",                       kind: "expense",             affectsOperatingResult: true,  sortOrder: 60 },
  { code: "IMP",         namePt: "Impostos",                      kind: "expense",             affectsOperatingResult: true,  sortOrder: 70 },
  { code: "CAPEX",       namePt: "CAPEX / Imobilizado",           kind: "capex",               affectsOperatingResult: false, sortOrder: 80 },
  { code: "DESP_FIN",    namePt: "Despesas Financeiras",          kind: "expense",             affectsOperatingResult: false, sortOrder: 90 },
  { code: "EMP_FIN",     namePt: "Empréstimos / Financiamentos",  kind: "expense",             affectsOperatingResult: false, sortOrder: 100 },
  { code: "MOV_INV",     namePt: "Movimentação de Investimentos", kind: "investment_movement", affectsOperatingResult: false, sortOrder: 110 },
  { code: "TRANSF",      namePt: "Transferências entre Bancos",   kind: "bank_transfer",       affectsOperatingResult: false, sortOrder: 120 },
  { code: "PESS_FUNC",   namePt: "Pessoas > Funcionários",        kind: "expense",             affectsOperatingResult: true,  sortOrder: 130 },
  { code: "SOCIOS",      namePt: "Sócios",                        kind: "expense",             affectsOperatingResult: true,  sortOrder: 140 },
  { code: "DISTRIB",     namePt: "Distribuição de Lucros",        kind: "profit_distribution", affectsOperatingResult: false, sortOrder: 150 },
  { code: "DESPESA",     namePt: "Despesa Operacional (Geral)",   kind: "expense",             affectsOperatingResult: true,  sortOrder: 160 },
  { code: "DESP_OUT",    namePt: "Outras Despesas",               kind: "expense",             affectsOperatingResult: false, sortOrder: 170 },
];

const CHILD_CATEGORIES: CatDef[] = [
  { code: "RECV_OP_VEND",  namePt: "Vendas",                                   kind: "revenue",             affectsOperatingResult: true,  sortOrder: 11,  parentCode: "RECEITA" },
  { code: "RECV_OP_FRET",  namePt: "Fretes recebidos",                         kind: "revenue",             affectsOperatingResult: true,  sortOrder: 12,  parentCode: "RECEITA" },
  { code: "RECV_OP_OUTR",  namePt: "Outras receitas operacionais",             kind: "revenue",             affectsOperatingResult: true,  sortOrder: 13,  parentCode: "RECEITA" },
  { code: "DESP_ADM_ALU",  namePt: "Aluguel",                                  kind: "expense",             affectsOperatingResult: true,  sortOrder: 31,  parentCode: "DESP_ADM" },
  { code: "DESP_ADM_CONT", namePt: "Contabilidade",                            kind: "expense",             affectsOperatingResult: true,  sortOrder: 32,  parentCode: "DESP_ADM" },
  { code: "DESP_ADM_INT",  namePt: "Internet",                                 kind: "expense",             affectsOperatingResult: true,  sortOrder: 33,  parentCode: "DESP_ADM" },
  { code: "DESP_ADM_LUZ",  namePt: "Luz",                                      kind: "expense",             affectsOperatingResult: true,  sortOrder: 34,  parentCode: "DESP_ADM" },
  { code: "DESP_ADM_LIC",  namePt: "Licenças / Softwares",                     kind: "expense",             affectsOperatingResult: true,  sortOrder: 38,  parentCode: "DESP_ADM" },
  { code: "DESP_ADM_OUT",  namePt: "Outros (Administrativo)",                  kind: "expense",             affectsOperatingResult: true,  sortOrder: 43,  parentCode: "DESP_ADM" },
  { code: "CPV_FORN",      namePt: "Fornecedores",                             kind: "expense",             affectsOperatingResult: true,  sortOrder: 41,  parentCode: "CPV" },
  { code: "CPV_OUT",       namePt: "Outros CPV",                               kind: "expense",             affectsOperatingResult: true,  sortOrder: 43,  parentCode: "CPV" },
  { code: "SERV_ACES",     namePt: "Acessórios de Instalação",                 kind: "expense",             affectsOperatingResult: true,  sortOrder: 51,  parentCode: "SERV" },
  { code: "SERV_MAN",      namePt: "Manutenção de Equipamentos",               kind: "expense",             affectsOperatingResult: true,  sortOrder: 55,  parentCode: "SERV" },
  { code: "VIAG_ALIM",     namePt: "Alimentação (Viagem)",                     kind: "expense",             affectsOperatingResult: true,  sortOrder: 61,  parentCode: "VIAG" },
  { code: "VIAG_HOSP",     namePt: "Hospedagem",                               kind: "expense",             affectsOperatingResult: true,  sortOrder: 62,  parentCode: "VIAG" },
  { code: "VIAG_COMB",     namePt: "Combustível",                              kind: "expense",             affectsOperatingResult: true,  sortOrder: 63,  parentCode: "VIAG" },
  { code: "IMP_SN",        namePt: "Simples Nacional",                         kind: "expense",             affectsOperatingResult: true,  sortOrder: 71,  parentCode: "IMP" },
  { code: "IMP_ISS",       namePt: "ISS",                                      kind: "expense",             affectsOperatingResult: true,  sortOrder: 72,  parentCode: "IMP" },
  { code: "CAPEX_EQUIP",   namePt: "Equipamentos",                             kind: "capex",               affectsOperatingResult: false, sortOrder: 81,  parentCode: "CAPEX" },
  { code: "CAPEX_VEIC",    namePt: "Veículos",                                 kind: "capex",               affectsOperatingResult: false, sortOrder: 85,  parentCode: "CAPEX" },
  { code: "CAPEX_IMOV",    namePt: "Imóveis / Sede",                           kind: "capex",               affectsOperatingResult: false, sortOrder: 86,  parentCode: "CAPEX" },
  { code: "DESP_FIN_TAR",  namePt: "Tarifas Bancárias",                        kind: "expense",             affectsOperatingResult: false, sortOrder: 91,  parentCode: "DESP_FIN" },
  { code: "MOV_INV_APL",   namePt: "Aplicação",                                kind: "investment_movement", affectsOperatingResult: false, sortOrder: 111, parentCode: "MOV_INV" },
  { code: "MOV_INV_RES",   namePt: "Resgate",                                  kind: "investment_movement", affectsOperatingResult: false, sortOrder: 112, parentCode: "MOV_INV" },
  { code: "PESS_FUNC_SAL", namePt: "Salários",                                 kind: "expense",             affectsOperatingResult: true,  sortOrder: 131, parentCode: "PESS_FUNC" },
  { code: "PESS_FUNC_BEN", namePt: "Benefícios",                               kind: "expense",             affectsOperatingResult: true,  sortOrder: 132, parentCode: "PESS_FUNC" },
  { code: "PESS_FUNC_ENC", namePt: "Encargos",                                 kind: "expense",             affectsOperatingResult: true,  sortOrder: 136, parentCode: "PESS_FUNC" },
  { code: "SOC_PROLAB",    namePt: "Pró-labore",                               kind: "expense",             affectsOperatingResult: true,  sortOrder: 141, parentCode: "SOCIOS" },
  { code: "SOC_BEN",       namePt: "Benefícios (Sócios)",                      kind: "expense",             affectsOperatingResult: true,  sortOrder: 142, parentCode: "SOCIOS" },
];

const GRANDCHILD_CATEGORIES: CatDef[] = [
  { code: "CAPEX_EQUIP_AQ",    namePt: "Aquisição",                  kind: "capex",   affectsOperatingResult: false, sortOrder: 82,  parentCode: "CAPEX_EQUIP" },
  { code: "CAPEX_IMOV_TER",    namePt: "Terreno",                    kind: "capex",   affectsOperatingResult: false, sortOrder: 87,  parentCode: "CAPEX_IMOV" },
  { code: "CAPEX_IMOV_OBR",    namePt: "Construção / Obras da Sede", kind: "capex",   affectsOperatingResult: false, sortOrder: 88,  parentCode: "CAPEX_IMOV" },
  { code: "PESS_FUNC_BEN_ALT", namePt: "Alimentação / Transporte",   kind: "expense", affectsOperatingResult: true,  sortOrder: 133, parentCode: "PESS_FUNC_BEN" },
  { code: "PESS_FUNC_BEN_SAU", namePt: "Plano de Saúde",             kind: "expense", affectsOperatingResult: true,  sortOrder: 134, parentCode: "PESS_FUNC_BEN" },
  { code: "CPV_FORN_ABS",      namePt: "Filtros Horizonte",          kind: "expense", affectsOperatingResult: true,  sortOrder: 411, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_IGE",      namePt: "Ar Limpo Componentes",       kind: "expense", affectsOperatingResult: true,  sortOrder: 412, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_LIN",      namePt: "Metalúrgica Vale Azul",      kind: "expense", affectsOperatingResult: true,  sortOrder: 413, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_MUL",      namePt: "Clima Técnico Distribuidora", kind: "expense", affectsOperatingResult: true, sortOrder: 414, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_SOL",      namePt: "Elemento Puro Suprimentos",  kind: "expense", affectsOperatingResult: true,  sortOrder: 415, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_SPE",      namePt: "Ventus Equipamentos",        kind: "expense", affectsOperatingResult: true,  sortOrder: 416, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_WR",       namePt: "Exaustores Aurora",          kind: "expense", affectsOperatingResult: true,  sortOrder: 417, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_DIS",      namePt: "Casa do Filtro Azul",        kind: "expense", affectsOperatingResult: true,  sortOrder: 418, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_MP",       namePt: "Filtros Serra Verde",        kind: "expense", affectsOperatingResult: true,  sortOrder: 419, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_FLT",      namePt: "Filtra Mais",                kind: "expense", affectsOperatingResult: true,  sortOrder: 420, parentCode: "CPV_FORN" },
  { code: "CPV_FORN_OUT",      namePt: "Outros Fornecedores",        kind: "expense", affectsOperatingResult: true,  sortOrder: 421, parentCode: "CPV_FORN" },
];

const DEMO_PEOPLE = [
  { name: "Helena", type: "employee" as const },
  { name: "Otávio", type: "employee" as const },
  { name: "Rafael", type: "partner" as const },
  { name: "Bianca", type: "employee" as const },
  { name: "Marina", type: "partner" as const },
  { name: "Thiago", type: "employee" as const },
  { name: "Camila", type: "employee" as const },
  { name: "Samuel", type: "employee" as const },
  { name: "Elisa",  type: "employee" as const },
  { name: "Davi",   type: "employee" as const },
  { name: "Bruno",  type: "employee" as const },
];

async function ensureDemoUsers(): Promise<void> {
  const hash = await argon2.hash(DEMO_PASSWORD);
  const users = [
    { email: DEMO_ADMIN_EMAIL, name: "Administrador Demo", role: "admin" as const },
    { email: DEMO_VIEWER_EMAIL, name: "Sócio Demo", role: "viewer" as const },
  ];
  for (const u of users) {
    const existing = await db.select().from(usersTable).where(eq(usersTable.email, u.email));
    if (existing.length === 0) {
      await db.insert(usersTable).values({ ...u, passwordHash: hash, isActive: true });
    } else {
      await db.update(usersTable).set({ ...u, passwordHash: hash, isActive: true }).where(eq(usersTable.email, u.email));
    }
  }
}

async function ensureCategories(): Promise<Map<string, number>> {
  const codeToId = new Map<string, number>();
  for (const group of [ROOT_CATEGORIES, CHILD_CATEGORIES, GRANDCHILD_CATEGORIES]) {
    for (const cat of group) {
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
      codeToId.set(cat.code, row!.id);
    }
  }
  return codeToId;
}

async function ensurePeople(): Promise<Map<string, number>> {
  const existing = await db.select().from(peopleEntitiesTable);
  const byName = new Map(existing.map((p) => [p.name, p.id]));
  for (const p of DEMO_PEOPLE) {
    if (!byName.has(p.name)) {
      const [row] = await db
        .insert(peopleEntitiesTable)
        .values({ name: p.name, type: p.type, activeFromYear: 2025, activeFromMonth: 1 })
        .returning({ id: peopleEntitiesTable.id });
      byName.set(p.name, row!.id);
    }
  }
  return byName;
}

// ---------------------------------------------------------------------------
// Synthetic 13-month dataset (Jan/2025 – Jan/2026)
// ---------------------------------------------------------------------------

interface MonthPlan {
  year: number;
  month: number;
  // Billing (accrual, R$ 180k–260k)
  billingServicos: number;
  billingProdutos: number;
  // Cashflow receipts
  vendasServicos: number;
  fretes: number;
  // Cashflow expenses (negative)
  aluguel: number;
  contabilidade: number;
  internet: number;
  licencas: number;
  biancaSal: number;
  helenaSal: number;
  otavioSal: number;
  thiagoSal: number;
  elisaBenef: number;
  marinaPro: number;
  rafaelPro: number;
  encargos: number;
  planoSaude: number;
  filtrosHorizonte: number;
  arLimpo: number;
  valeAzul: number;
  ventus: number;
  viagemAlim: number;
  viagemHosp: number;
  viagemComb: number;
  simplesNacional: number;
  iss: number;
  tarifas: number;
  // Non-operating
  capexEquip: number;
  distribuicaoMarina: number;
  distribuicaoRafael: number;
  aporteCdb: number; // negative in cashflow CSV; positive magnitude in investment_events
  // Commentary highlight
  commentary: string;
}

const MONTHS_2025: MonthPlan[] = [
  {
    year: 2025, month: 1,
    billingServicos: 136000, billingProdutos: 52000,
    vendasServicos: 184500, fretes: 4200,
    aluguel: -8500, contabilidade: -2400, internet: -680, licencas: -1850,
    biancaSal: -9200, helenaSal: -8400, otavioSal: -7600, thiagoSal: -7200, elisaBenef: -3400,
    marinaPro: -14000, rafaelPro: -13000, encargos: -11800, planoSaude: -5200,
    filtrosHorizonte: -14800, arLimpo: -11200, valeAzul: -8900, ventus: -12400,
    viagemAlim: -1650, viagemHosp: -2900, viagemComb: -2450,
    simplesNacional: -21400, iss: -3800, tarifas: -480,
    capexEquip: 0, distribuicaoMarina: -4000, distribuicaoRafael: -3500, aporteCdb: 0,
    commentary: "Janeiro iniciou o ano com faturamento de R$ 188,0 mil e margem operacional estável. Todos os saldos bancários no Banco Alfa e Banco Beta conciliaram sem pendências.",
  },
  {
    year: 2025, month: 2,
    billingServicos: 141000, billingProdutos: 55000,
    vendasServicos: 193200, fretes: 4450,
    aluguel: -8500, contabilidade: -2400, internet: -680, licencas: -1850,
    biancaSal: -9200, helenaSal: -8400, otavioSal: -7600, thiagoSal: -7200, elisaBenef: -3400,
    marinaPro: -14000, rafaelPro: -13000, encargos: -11950, planoSaude: -5200,
    filtrosHorizonte: -15600, arLimpo: -10900, valeAzul: -9400, ventus: -11800,
    viagemAlim: -1720, viagemHosp: -3100, viagemComb: -2520,
    simplesNacional: -22100, iss: -3950, tarifas: -460,
    capexEquip: 0, distribuicaoMarina: -5000, distribuicaoRafael: -4500, aporteCdb: -10000,
    commentary: "Fevereiro registrou avanço em contratos recorrentes de qualificação técnica (R$ 196,0 mil faturados). Foi realizado aporte de R$ 10,0 mil no CDB Alfa Liquidez Diária.",
  },
  {
    year: 2025, month: 3,
    billingServicos: 158000, billingProdutos: 64000,
    vendasServicos: 218400, fretes: 5100,
    aluguel: -8500, contabilidade: -2400, internet: -680, licencas: -1950,
    biancaSal: -9500, helenaSal: -8600, otavioSal: -7800, thiagoSal: -7400, elisaBenef: -3500,
    marinaPro: -14000, rafaelPro: -13000, encargos: -12300, planoSaude: -5350,
    filtrosHorizonte: -17900, arLimpo: -12400, valeAzul: -10200, ventus: -14100,
    viagemAlim: -2100, viagemHosp: -3800, viagemComb: -2950,
    simplesNacional: -25400, iss: -4400, tarifas: -510,
    capexEquip: -6800, distribuicaoMarina: -6000, distribuicaoRafael: -5500, aporteCdb: 0,
    commentary: "Março fechou o primeiro trimestre acima da meta (R$ 222,0 mil), com forte demanda hospitalar. Houve investimento em CapEx de R$ 6,8 mil na aquisição de instrumentos de medição.",
  },
  {
    year: 2025, month: 4,
    billingServicos: 149000, billingProdutos: 59000,
    vendasServicos: 206500, fretes: 4800,
    aluguel: -8500, contabilidade: -2400, internet: -680, licencas: -1950,
    biancaSal: -9500, helenaSal: -8600, otavioSal: -7800, thiagoSal: -7400, elisaBenef: -3500,
    marinaPro: -14000, rafaelPro: -13000, encargos: -12200, planoSaude: -5350,
    filtrosHorizonte: -16200, arLimpo: -11800, valeAzul: -9600, ventus: -13500,
    viagemAlim: -1850, viagemHosp: -3300, viagemComb: -2680,
    simplesNacional: -24100, iss: -4150, tarifas: -490,
    capexEquip: 0, distribuicaoMarina: -5500, distribuicaoRafael: -5000, aporteCdb: -15000,
    commentary: "Abril manteve boa conversão de caixa (R$ 211,3 mil recebidos) e permitiu novo aporte de R$ 15,0 mil no CDB Alfa, reforçando a reserva de liquidez.",
  },
  {
    year: 2025, month: 5,
    billingServicos: 166000, billingProdutos: 68000,
    vendasServicos: 231800, fretes: 5350,
    aluguel: -8500, contabilidade: -2400, internet: -680, licencas: -1950,
    biancaSal: -9500, helenaSal: -8600, otavioSal: -7800, thiagoSal: -7400, elisaBenef: -3600,
    marinaPro: -14000, rafaelPro: -13000, encargos: -12450, planoSaude: -5350,
    filtrosHorizonte: -18800, arLimpo: -13100, valeAzul: -11400, ventus: -15200,
    viagemAlim: -2250, viagemHosp: -4100, viagemComb: -3150,
    simplesNacional: -26900, iss: -4600, tarifas: -520,
    capexEquip: 0, distribuicaoMarina: -7000, distribuicaoRafael: -6500, aporteCdb: -10000,
    commentary: "Maio apresentou expansão de margem operacional impulsionada pela entrega de três projetos industriais. Faturamento alcançou R$ 234,0 mil com geração líquida positiva.",
  },
  {
    year: 2025, month: 6,
    billingServicos: 132000, billingProdutos: 51000,
    vendasServicos: 185400, fretes: 4100,
    aluguel: -8500, contabilidade: -2400, internet: -680, licencas: -1950,
    biancaSal: -9500, helenaSal: -8600, otavioSal: -7800, thiagoSal: -7400, elisaBenef: -3600,
    marinaPro: -14000, rafaelPro: -13000, encargos: -12300, planoSaude: -5450,
    filtrosHorizonte: -16400, arLimpo: -12100, valeAzul: -9800, ventus: -13900,
    viagemAlim: -1600, viagemHosp: -2800, viagemComb: -2350,
    simplesNacional: -21900, iss: -3750, tarifas: -470,
    capexEquip: 0, distribuicaoMarina: -3000, distribuicaoRafael: -2500, aporteCdb: 0,
    commentary: "Junho teve sazonalidade mais baixa (R$ 183,0 mil) e compressão temporária de margem por reposição antecipada de filtros. Sem impacto relevante na liquidez consolidada.",
  },
  {
    year: 2025, month: 7,
    billingServicos: 152000, billingProdutos: 61000,
    vendasServicos: 211600, fretes: 4950,
    aluguel: -8900, contabilidade: -2550, internet: -720, licencas: -2050,
    biancaSal: -9500, helenaSal: -8600, otavioSal: -7800, thiagoSal: -7400, elisaBenef: -3600,
    marinaPro: -14000, rafaelPro: -13000, encargos: -12400, planoSaude: -5450,
    filtrosHorizonte: -16900, arLimpo: -12200, valeAzul: -10100, ventus: -13600,
    viagemAlim: -1950, viagemHosp: -3450, viagemComb: -2780,
    simplesNacional: -24600, iss: -4250, tarifas: -490,
    capexEquip: 0, distribuicaoMarina: -5500, distribuicaoRafael: -5000, aporteCdb: 0,
    commentary: "Julho recuperou o ritmo de faturamento (R$ 213,0 mil) mesmo após o reajuste anual de aluguel e contabilidade. Despesas de viagem permaneceram sob controle.",
  },
  {
    year: 2025, month: 8,
    billingServicos: 171000, billingProdutos: 71000,
    vendasServicos: 239400, fretes: 5600,
    aluguel: -8900, contabilidade: -2550, internet: -720, licencas: -2050,
    biancaSal: -9800, helenaSal: -8900, otavioSal: -8100, thiagoSal: -7600, elisaBenef: -3700,
    marinaPro: -15000, rafaelPro: -14000, encargos: -12900, planoSaude: -5450,
    filtrosHorizonte: -19100, arLimpo: -13800, valeAzul: -11200, ventus: -15600,
    viagemAlim: -2300, viagemHosp: -4200, viagemComb: -3200,
    simplesNacional: -27800, iss: -4800, tarifas: -530,
    capexEquip: -9400, distribuicaoMarina: -7000, distribuicaoRafael: -6500, aporteCdb: -15000,
    commentary: "Agosto alcançou R$ 242,0 mil em faturamento com destaque para contratos de certificação em laboratórios farmacêuticos. Realizado aporte de R$ 15,0 mil no CDB Alfa.",
  },
  {
    year: 2025, month: 9,
    billingServicos: 162000, billingProdutos: 66000,
    vendasServicos: 226800, fretes: 5250,
    aluguel: -8900, contabilidade: -2550, internet: -720, licencas: -2050,
    biancaSal: -9800, helenaSal: -8900, otavioSal: -8100, thiagoSal: -7600, elisaBenef: -3700,
    marinaPro: -15000, rafaelPro: -14000, encargos: -12850, planoSaude: -5450,
    filtrosHorizonte: -18200, arLimpo: -12900, valeAzul: -10600, ventus: -14400,
    viagemAlim: -2050, viagemHosp: -3650, viagemComb: -2900,
    simplesNacional: -26300, iss: -4500, tarifas: -500,
    capexEquip: 0, distribuicaoMarina: -6500, distribuicaoRafael: -6000, aporteCdb: 0,
    commentary: "Setembro manteve estabilidade operacional (R$ 228,0 mil faturados) e forte previsibilidade na carteira de recebíveis. Fechamento validado dentro da janela prevista.",
  },
  {
    year: 2025, month: 10,
    billingServicos: 178000, billingProdutos: 74000,
    vendasServicos: 249500, fretes: 5800,
    aluguel: -8900, contabilidade: -2550, internet: -720, licencas: -2150,
    biancaSal: -9800, helenaSal: -8900, otavioSal: -8100, thiagoSal: -7600, elisaBenef: -3750,
    marinaPro: -15000, rafaelPro: -14000, encargos: -13000, planoSaude: -5550,
    filtrosHorizonte: -19800, arLimpo: -14200, valeAzul: -11800, ventus: -16100,
    viagemAlim: -2400, viagemHosp: -4350, viagemComb: -3350,
    simplesNacional: -28900, iss: -4950, tarifas: -540,
    capexEquip: 0, distribuicaoMarina: -8000, distribuicaoRafael: -7500, aporteCdb: -20000,
    commentary: "Outubro atingiu o maior resultado operacional do segundo semestre (faturamento de R$ 252,0 mil), possibilitando aporte de R$ 20,0 mil no CDB Alfa Liquidez Diária.",
  },
  {
    year: 2025, month: 11,
    billingServicos: 184000, billingProdutos: 74000,
    vendasServicos: 254800, fretes: 5950,
    aluguel: -8900, contabilidade: -2550, internet: -720, licencas: -2150,
    biancaSal: -9800, helenaSal: -8900, otavioSal: -8100, thiagoSal: -7600, elisaBenef: -3750,
    marinaPro: -15000, rafaelPro: -14000, encargos: -16800, planoSaude: -5550,
    filtrosHorizonte: -20100, arLimpo: -14500, valeAzul: -11900, ventus: -16400,
    viagemAlim: -2350, viagemHosp: -4150, viagemComb: -3250,
    simplesNacional: -29400, iss: -5050, tarifas: -550,
    capexEquip: 0, distribuicaoMarina: -8000, distribuicaoRafael: -7500, aporteCdb: 0,
    commentary: "Novembro consolidou o pico de demanda do ano (R$ 258,0 mil), absorvendo com folga a primeira parcela de encargos de 13º salário.",
  },
  {
    year: 2025, month: 12,
    billingServicos: 146000, billingProdutos: 58000,
    vendasServicos: 208900, fretes: 4700,
    aluguel: -8900, contabilidade: -2550, internet: -720, licencas: -2150,
    biancaSal: -9800, helenaSal: -8900, otavioSal: -8100, thiagoSal: -7600, elisaBenef: -3750,
    marinaPro: -15000, rafaelPro: -14000, encargos: -17900, planoSaude: -5550,
    filtrosHorizonte: -16500, arLimpo: -11900, valeAzul: -9700, ventus: -13200,
    viagemAlim: -1650, viagemHosp: -2950, viagemComb: -2400,
    simplesNacional: -24200, iss: -4150, tarifas: -510,
    capexEquip: 0, distribuicaoMarina: -6000, distribuicaoRafael: -5500, aporteCdb: 0,
    commentary: "Dezembro encerrou 2025 com caixa sólido, investimentos acima de R$ 240 mil brutos e 12 meses consecutivos conciliados e publicados.",
  },
];

// 13th month (Jan/2026): left in draft with an intentional R$ 14.850,00
// duplicate supplier payment in the CSV so reconciliation fails!
const DUPLICATE_DISCREPANCY = 14850;
const MONTH_2026_01: MonthPlan = {
  year: 2026, month: 1,
  billingServicos: 154000, billingProdutos: 60000,
  vendasServicos: 211200, fretes: 4900,
  aluguel: -9200, contabilidade: -2650, internet: -740, licencas: -2200,
  biancaSal: -10100, helenaSal: -9200, otavioSal: -8400, thiagoSal: -7900, elisaBenef: -3850,
  marinaPro: -15500, rafaelPro: -14500, encargos: -13100, planoSaude: -5700,
  // Real payment to Filtros Horizonte was -14.850,00; CSV has it duplicated (-29.700,00)!
  filtrosHorizonte: -14850 - DUPLICATE_DISCREPANCY,
  arLimpo: -12400, valeAzul: -10200, ventus: -13800,
  viagemAlim: -1850, viagemHosp: -3250, viagemComb: -2650,
  simplesNacional: -24800, iss: -4250, tarifas: -510,
  capexEquip: 0, distribuicaoMarina: -5000, distribuicaoRafael: -4500, aporteCdb: 0,
  commentary: "Rascunho de janeiro/2026: identificada divergência de R$ 14.850,00 entre o extrato do Conta Azul e os saldos bancários reais (lançamento duplicado do fornecedor Filtros Horizonte). Fechamento bloqueado até correção do CSV.",
};

function buildCashflowCsv(
  year: number,
  plans: MonthPlan[],
  openingBalance: number,
): { csv: string; closingBalances: number[] } {
  const monthAbbr = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
  const header = ["Categoria", ...monthAbbr.map((m) => `${m}/${year}`)].join(";");

  const byMonth = new Map(plans.map((p) => [p.month, p]));
  const vals = (fn: (p: MonthPlan) => number): number[] =>
    Array.from({ length: 12 }, (_, idx) => {
      const p = byMonth.get(idx + 1);
      return p ? fn(p) : 0;
    });
  const sum = (...series: number[][]): number[] =>
    Array.from({ length: 12 }, (_, i) =>
      Number(series.reduce((acc, s) => acc + s[i]!, 0).toFixed(2)),
    );
  const line = (label: string, arr: number[]): string => [label, ...arr.map(formatBr)].join(";");

  const vendas = vals((p) => p.vendasServicos);
  const fretes = vals((p) => p.fretes);
  const recVendas = sum(vendas, fretes);
  const totalReceb = recVendas;

  const aluguel = vals((p) => p.aluguel);
  const contab = vals((p) => p.contabilidade);
  const internet = vals((p) => p.internet);
  const licencas = vals((p) => p.licencas);
  const despAdm = sum(aluguel, contab, internet, licencas);

  const bianca = vals((p) => p.biancaSal);
  const helena = vals((p) => p.helenaSal);
  const otavio = vals((p) => p.otavioSal);
  const thiago = vals((p) => p.thiagoSal);
  const elisa = vals((p) => p.elisaBenef);
  const marinaPro = vals((p) => p.marinaPro);
  const rafaelPro = vals((p) => p.rafaelPro);
  const planoSaude = vals((p) => p.planoSaude);
  const remun = sum(bianca, helena, otavio, thiago, elisa, marinaPro, rafaelPro, planoSaude);
  const encargos = vals((p) => p.encargos);
  const despPessoas = sum(remun, encargos);
  const distMarina = vals((p) => p.distribuicaoMarina);
  const distRafael = vals((p) => p.distribuicaoRafael);
  const distLucros = sum(distMarina, distRafael);

  const horizonte = vals((p) => p.filtrosHorizonte);
  const arLimpo = vals((p) => p.arLimpo);
  const valeAzul = vals((p) => p.valeAzul);
  const ventus = vals((p) => p.ventus);
  const fornecedor = sum(horizonte, arLimpo, valeAzul);
  const despProd = sum(fornecedor, ventus);

  const vAlim = vals((p) => p.viagemAlim);
  const vHosp = vals((p) => p.viagemHosp);
  const vComb = vals((p) => p.viagemComb);
  const viagens = sum(vAlim, vHosp, vComb);

  const simples = vals((p) => p.simplesNacional);
  const iss = vals((p) => p.iss);
  const impostos = sum(simples, iss);

  const capexEquip = vals((p) => p.capexEquip);
  const tarifas = vals((p) => p.tarifas);
  const aplicacoes = vals((p) => p.aporteCdb);

  const totalPag = sum(despAdm, despPessoas, distLucros, despProd, viagens, impostos, capexEquip, tarifas, aplicacoes);
  const geracao = sum(totalReceb, totalPag);

  const saldoIni: number[] = [];
  const saldoFin: number[] = [];
  let running = openingBalance;
  for (let i = 0; i < 12; i++) {
    saldoIni.push(running);
    running = Number((running + geracao[i]!).toFixed(2));
    saldoFin.push(running);
  }

  const rows = [
    header,
    line("Saldo do Mês Anterior", saldoIni),
    line("Recebimento de Vendas", recVendas),
    line("Vendas", vendas),
    line("Fretes Recebidos", fretes),
    line("Total de Recebimentos", totalReceb),
    line("Despesas Administrativas", despAdm),
    line("Aluguel", aluguel),
    line("Contabilidade", contab),
    line("Internet", internet),
    line("Licenças / Softwares", licencas),
    line("Despesas com Pessoas", despPessoas),
    line("Remuneração Funcionários", remun),
    line("Bianca - Salário", bianca),
    line("Helena - Salário", helena),
    line("Otávio - Salário", otavio),
    line("Thiago - Salário", thiago),
    line("Elisa - Alimentação/Transporte", elisa),
    line("Marina - Pro Labore", marinaPro),
    line("Rafael - Pro Labore", rafaelPro),
    line("Plano de Saúde", planoSaude),
    line("Encargos Sociais", encargos),
    line("Distribuição de Lucros", distLucros),
    line("Marina - Distribuição de Lucros", distMarina),
    line("Rafael - Distribuição de Lucros", distRafael),
    line("Despesas de Produtos Vendidos", despProd),
    line("Fornecedor", fornecedor),
    line("Filtros Horizonte", horizonte),
    line("Ar Limpo Componentes", arLimpo),
    line("Metalúrgica Vale Azul", valeAzul),
    line("Ventus Equipamentos", ventus),
    line("Viagens", viagens),
    line("Alimentação", vAlim),
    line("Hospedagem", vHosp),
    line("Combustível", vComb),
    line("Impostos", impostos),
    line("Simples Nacional", simples),
    line("ISS", iss),
    line("Aquisição - Equipamentos", capexEquip),
    line("Tarifas Bancárias", tarifas),
    line("Aplicações Financeiras", aplicacoes),
    line("Total de Pagamentos", totalPag),
    line("Geração de Caixa do Período", geracao),
    line("Saldo Final de Caixa", saldoFin),
  ];

  return { csv: rows.join("\r\n"), closingBalances: saldoFin };
}

function buildDemoReceivablesXlsx(): Buffer {
  const headers = [
    "Identificador do cliente", "Nome do cliente", "CPF/CNPJ do cliente", "Código de referência",
    "Data de competência", "Data de vencimento", "Data prevista", "Descrição",
    "Origem do lançamento", "Situação", "Valor original da parcela (R$)", "Forma de recebimento",
    "Valor da parcela em aberto (R$)", "Valor total da parcela em aberto (R$)",
    "Conta bancária", "Nota fiscal", "Categoria 1", "Valor na Categoria 1",
  ];
  // Reference date: 2026-01-31 — spread across Vencido, 0-7, 8-30, >30 days
  const rows = [
    ["CLI-01", "Laboratório Horizonte Ltda", "11.222.333/0001-81", "OS-2501", "10/01/2026", "15/01/2026", "15/01/2026", "Qualificação sala limpa", "Venda", "Atrasado", "12400,00", "Boleto bancário", "12400,00", "12400,00", "Banco Alfa", "NF-1201", "Serviços", "12400,00"],
    ["CLI-02", "Clínica Vida Plena S/A", "22.333.444/0001-92", "OS-2502", "12/01/2026", "24/01/2026", "24/01/2026", "Manutenção preventiva HVAC", "Venda", "Atrasado", "8900,00", "Pix", "8900,00", "8900,00", "Banco Beta", "NF-1202", "Serviços", "8900,00"],
    ["CLI-03", "BioFarma Sul Ltda", "33.444.555/0001-03", "OS-2503", "15/01/2026", "02/02/2026", "02/02/2026", "Fornecimento de filtros HEPA", "Venda", "Em aberto", "18600,00", "Boleto bancário", "18600,00", "18600,00", "Banco Alfa", "NF-1203", "Produtos", "18600,00"],
    ["CLI-04", "Hospital Santa Clara", "44.555.666/0001-14", "OS-2504", "18/01/2026", "05/02/2026", "05/02/2026", "Certificação centro cirúrgico", "Venda", "Em aberto", "26400,00", "Transferência", "26400,00", "26400,00", "Banco Alfa", "NF-1204", "Serviços", "26400,00"],
    ["CLI-05", "Indústria Química Estrela", "55.666.777/0001-25", "OS-2505", "20/01/2026", "07/02/2026", "07/02/2026", "Calibração de sensores", "Venda", "Em aberto", "14200,00", "Boleto bancário", "14200,00", "14200,00", "Banco Beta", "NF-1205", "Serviços", "14200,00"],
    ["CLI-06", "MedTech Diagnósticos", "66.777.888/0001-36", "OS-2506", "20/01/2026", "12/02/2026", "12/02/2026", "Contrato mensal de inspeção", "Venda", "Em aberto", "19800,00", "Boleto bancário", "19800,00", "19800,00", "Banco Alfa", "NF-1206", "Serviços", "19800,00"],
    ["CLI-07", "Farmácia Magistral Nova", "77.888.999/0001-47", "OS-2507", "22/01/2026", "18/02/2026", "18/02/2026", "Troca de filtros absolutos", "Venda", "Em aberto", "11500,00", "Pix", "11500,00", "11500,00", "Banco Beta", "NF-1207", "Produtos", "11500,00"],
    ["CLI-08", "Instituto Pesquisa Verde", "88.999.000/0001-58", "OS-2508", "24/01/2026", "25/02/2026", "25/02/2026", "Laudo ambiental trimestral", "Venda", "Em aberto", "24500,00", "Transferência", "24500,00", "24500,00", "Banco Alfa", "NF-1208", "Serviços", "24500,00"],
    ["CLI-09", "Alimentos Serra Alta", "99.000.111/0001-69", "OS-2509", "25/01/2026", "28/02/2026", "28/02/2026", "Inspeção área limpa", "Venda", "Em aberto", "16900,00", "Boleto bancário", "16900,00", "16900,00", "Banco Alfa", "NF-1209", "Serviços", "16900,00"],
    ["CLI-10", "Hospital Santa Clara", "44.555.666/0001-14", "OS-2510", "28/01/2026", "10/03/2026", "10/03/2026", "Equipamentos de fluxo laminar", "Venda", "Em aberto", "31200,00", "Transferência", "31200,00", "31200,00", "Banco Beta", "NF-1210", "Produtos", "31200,00"],
    ["CLI-11", "BioFarma Sul Ltda", "33.444.555/0001-03", "OS-2511", "29/01/2026", "20/03/2026", "20/03/2026", "Projeto anual de qualificação", "Venda", "Em aberto", "22800,00", "Boleto bancário", "22800,00", "22800,00", "Banco Alfa", "NF-1211", "Serviços", "22800,00"],
    ["CLI-12", "Laboratório Horizonte Ltda", "11.222.333/0001-81", "OS-2512", "30/01/2026", "30/03/2026", "30/03/2026", "Manutenção programada Q1", "Venda", "Em aberto", "15300,00", "Boleto bancário", "15300,00", "15300,00", "Banco Alfa", "NF-1212", "Serviços", "15300,00"],
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  XLSX.utils.book_append_sheet(wb, ws, "Contas a Receber");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

// ---------------------------------------------------------------------------
// Main orchestration — runs through real HTTP endpoints
// ---------------------------------------------------------------------------

async function assertOk(res: request.Response, label: string): Promise<void> {
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`[seed:demo] ${label} failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
}

export async function runSeedDemo(): Promise<void> {
  logger.info("seed:demo — starting");

  await ensureDemoUsers();
  const catIdByCode = await ensureCategories();
  const personIdByName = await ensurePeople();

  // 1) Login as demo-admin through real auth endpoint
  const loginRes = await request(app)
    .post("/api/auth/login")
    .send({ email: DEMO_ADMIN_EMAIL, password: DEMO_PASSWORD });
  await assertOk(loginRes, "POST /api/auth/login");
  const cookies = loginRes.headers["set-cookie"] as unknown as string[] | string;
  const cookieArr = Array.isArray(cookies) ? cookies : [cookies];
  const adminCookie = cookieArr.find((c) => c?.startsWith("demo.sid="))!.split(";")[0]!;

  // 2) Ensure 2 fictional bank cash accounts (Banco Alfa & Banco Beta)
  const existingAccounts = await db.select().from(cashAccountsTable);
  let alfaAccountId = existingAccounts.find((a) => a.name.startsWith("Banco Alfa"))?.id;
  let betaAccountId = existingAccounts.find((a) => a.name.startsWith("Banco Beta"))?.id;
  if (!alfaAccountId) {
    const r = await request(app).post("/api/cash-accounts").set("Cookie", adminCookie).send({
      name: "Banco Alfa — Conta Corrente",
      kind: "bank",
      displayOrder: 1,
      includedInCashflowTotal: true,
      activeFromYear: 2025,
      activeFromMonth: 1,
    });
    await assertOk(r, "POST /api/cash-accounts (Banco Alfa)");
    alfaAccountId = r.body.id;
  }
  if (!betaAccountId) {
    const r = await request(app).post("/api/cash-accounts").set("Cookie", adminCookie).send({
      name: "Banco Beta — Conta Corrente",
      kind: "bank",
      displayOrder: 2,
      includedInCashflowTotal: true,
      activeFromYear: 2025,
      activeFromMonth: 1,
    });
    await assertOk(r, "POST /api/cash-accounts (Banco Beta)");
    betaAccountId = r.body.id;
  }

  // 3) Ensure 1 fictional investment bank & CDB product
  const existingBanks = await db.select().from(investmentBanksTable);
  let invBankId = existingBanks.find((b) => b.name === "Banco Alfa")?.id;
  if (!invBankId) {
    const r = await request(app).post("/api/investments/banks").set("Cookie", adminCookie).send({
      name: "Banco Alfa",
      displayOrder: 1,
    });
    await assertOk(r, "POST /api/investments/banks");
    invBankId = r.body.id;
  }
  const existingProducts = await db.select().from(investmentProductsTable);
  let cdbProductId = existingProducts.find((p) => p.name === "CDB Alfa Liquidez Diária")?.id;
  if (!cdbProductId) {
    const r = await request(app).post("/api/investments/products").set("Cookie", adminCookie).send({
      bankId: invBankId,
      name: "CDB Alfa Liquidez Diária",
      kind: "cdb",
      principalAmount: "150000.00",
      // Opening principal anchored in 2024-12 so 2025-01 cross-check stays clean
      activeFromYear: 2024,
      activeFromMonth: 12,
    });
    await assertOk(r, "POST /api/investments/products");
    cdbProductId = r.body.id;
  }

  // 4) Preview 2025 cashflow CSV
  const opening2025 = 62000;
  const { csv: csv2025, closingBalances: closing2025 } = buildCashflowCsv(2025, MONTHS_2025, opening2025);
  const preview2025 = await request(app)
    .post("/api/imports/cashflow/preview")
    .set("Cookie", adminCookie)
    .attach("file", Buffer.from(csv2025, "utf8"), {
      filename: "atlas_fluxo_caixa_2025.csv",
      contentType: "text/csv",
    });
  await assertOk(preview2025, "POST /api/imports/cashflow/preview (2025)");

  // 5) Map all source categories via POST /api/mappings/bulk
  const mappingsListRes = await request(app).get("/api/mappings").set("Cookie", adminCookie);
  await assertOk(mappingsListRes, "GET /api/mappings");

  const mappingRules: Record<string, { code: string; person?: string; comp?: string }> = {
    "Vendas": { code: "RECV_OP_VEND" },
    "Fretes Recebidos": { code: "RECV_OP_FRET" },
    "Aluguel": { code: "DESP_ADM_ALU" },
    "Contabilidade": { code: "DESP_ADM_CONT" },
    "Internet": { code: "DESP_ADM_INT" },
    "Licenças / Softwares": { code: "DESP_ADM_LIC" },
    "Bianca - Salário": { code: "PESS_FUNC_SAL", person: "Bianca", comp: "salary" },
    "Helena - Salário": { code: "PESS_FUNC_SAL", person: "Helena", comp: "salary" },
    "Otávio - Salário": { code: "PESS_FUNC_SAL", person: "Otávio", comp: "salary" },
    "Thiago - Salário": { code: "PESS_FUNC_SAL", person: "Thiago", comp: "salary" },
    "Elisa - Alimentação/Transporte": { code: "PESS_FUNC_BEN_ALT", person: "Elisa", comp: "benefit_food_transport" },
    "Marina - Pro Labore": { code: "SOC_PROLAB", person: "Marina", comp: "pro_labore" },
    "Rafael - Pro Labore": { code: "SOC_PROLAB", person: "Rafael", comp: "pro_labore" },
    "Plano de Saúde": { code: "PESS_FUNC_BEN_SAU", comp: "health_plan" },
    "Marina - Distribuição de Lucros": { code: "DISTRIB", person: "Marina", comp: "profit_distribution" },
    "Rafael - Distribuição de Lucros": { code: "DISTRIB", person: "Rafael", comp: "profit_distribution" },
    "Encargos Sociais": { code: "PESS_FUNC_ENC", comp: "payroll_charges" },
    "Filtros Horizonte": { code: "CPV_FORN_ABS" },
    "Ar Limpo Componentes": { code: "CPV_FORN_IGE" },
    "Metalúrgica Vale Azul": { code: "CPV_FORN_LIN" },
    "Ventus Equipamentos": { code: "CPV_FORN_SPE" },
    "Alimentação": { code: "VIAG_ALIM" },
    "Hospedagem": { code: "VIAG_HOSP" },
    "Combustível": { code: "VIAG_COMB" },
    "Simples Nacional": { code: "IMP_SN" },
    "ISS": { code: "IMP_ISS" },
    "Aquisição - Equipamentos": { code: "CAPEX_EQUIP_AQ" },
    "Tarifas Bancárias": { code: "DESP_FIN_TAR" },
    "Aplicações Financeiras": { code: "MOV_INV_APL" },
  };

  const bulkItems = (mappingsListRes.body as Array<{ sourceCategoryId: number; rawName: string }>)
    .map((row) => {
      const rule = mappingRules[row.rawName];
      if (!rule) return null;
      const managerialCategoryId = catIdByCode.get(rule.code);
      if (!managerialCategoryId) throw new Error(`Missing managerial category ${rule.code}`);
      return {
        sourceCategoryId: row.sourceCategoryId,
        managerialCategoryId,
        validFromYear: 2025,
        validFromMonth: 1,
        ...(rule.person ? { personId: personIdByName.get(rule.person) } : {}),
        ...(rule.comp ? { compensationType: rule.comp } : {}),
      };
    })
    .filter(Boolean);

  const bulkRes = await request(app)
    .post("/api/mappings/bulk")
    .set("Cookie", adminCookie)
    .send({ items: bulkItems });
  await assertOk(bulkRes, "POST /api/mappings/bulk");

  // 6) Confirm 2025 cashflow import
  const confirm2025 = await request(app)
    .post("/api/imports/cashflow/confirm")
    .set("Cookie", adminCookie)
    .send({ importId: preview2025.body.importId });
  await assertOk(confirm2025, "POST /api/imports/cashflow/confirm (2025)");

  // 7) Close & publish all 12 months of 2025
  let cdbGross = 150000;
  let cdbCumYield = 0;

  // Baseline position for 2024-12 so 2025-01 monthly yield derives cleanly
  const pos2024 = await request(app)
    .put("/api/investments/positions/2024/12")
    .set("Cookie", adminCookie)
    .send({
      positions: [{ investmentProductId: cdbProductId, grossValue: "150000.00", irProvision: "0.00" }],
    });
  await assertOk(pos2024, "PUT /api/investments/positions/2024/12");

  for (const plan of MONTHS_2025) {
    const { year, month } = plan;
    const closingTotal = closing2025[month - 1]!;
    const alfaBal = Number((closingTotal * 0.68).toFixed(2));
    const betaBal = Number((closingTotal - alfaBal).toFixed(2));

    // Cash balances
    const balRes = await request(app)
      .put(`/api/cash-balances/${year}/${month}`)
      .set("Cookie", adminCookie)
      .send({
        balances: [
          { cashAccountId: alfaAccountId, balance: money(alfaBal) },
          { cashAccountId: betaAccountId, balance: money(betaBal) },
        ],
      });
    await assertOk(balRes, `PUT /api/cash-balances/${year}/${month}`);

    // Investment aporte event (if any) + monthly position (~0.92% monthly yield)
    const aporte = Math.abs(plan.aporteCdb);
    if (aporte > 0) {
      const evRes = await request(app)
        .post("/api/investments/events")
        .set("Cookie", adminCookie)
        .send({
          investmentProductId: cdbProductId,
          year,
          month,
          kind: "aporte",
          amount: money(aporte),
          notes: "Aporte mensal CDB Alfa",
        });
      await assertOk(evRes, `POST /api/investments/events (${year}-${month})`);
      cdbGross = Number((cdbGross + aporte).toFixed(2));
    }
    const monthYield = Number((cdbGross * 0.0092).toFixed(2));
    cdbGross = Number((cdbGross + monthYield).toFixed(2));
    cdbCumYield = Number((cdbCumYield + monthYield).toFixed(2));
    const irProvision = Number((cdbCumYield * 0.175).toFixed(2));

    const posRes = await request(app)
      .put(`/api/investments/positions/${year}/${month}`)
      .set("Cookie", adminCookie)
      .send({
        positions: [
          {
            investmentProductId: cdbProductId,
            grossValue: money(cdbGross),
            irProvision: money(irProvision),
          },
        ],
      });
    await assertOk(posRes, `PUT /api/investments/positions/${year}/${month}`);

    // Monthly billing (faturamento)
    const fatRes = await request(app)
      .put(`/api/faturamento/${year}/${month}`)
      .set("Cookie", adminCookie)
      .send({
        servicos: money(plan.billingServicos),
        produtos: money(plan.billingProdutos),
      });
    await assertOk(fatRes, `PUT /api/faturamento/${year}/${month}`);

    // Monthly commentary: save draft + publish
    const comDraft = await request(app)
      .put(`/api/commentaries/${year}/${month}`)
      .set("Cookie", adminCookie)
      .send({ body: plan.commentary });
    await assertOk(comDraft, `PUT /api/commentaries/${year}/${month}`);

    const comPub = await request(app)
      .post(`/api/commentaries/${year}/${month}/publish`)
      .set("Cookie", adminCookie)
      .send({});
    await assertOk(comPub, `POST /api/commentaries/${year}/${month}/publish`);

    // Persist reconciliation snapshot
    const recSnap = await request(app)
      .get(`/api/reconciliations/${year}/${month}`)
      .set("Cookie", adminCookie);
    await assertOk(recSnap, `GET /api/reconciliations/${year}/${month}`);

    // Validate & Publish closing
    const valRes = await request(app)
      .post(`/api/closing/${year}/${month}/validate`)
      .set("Cookie", adminCookie)
      .send({});
    await assertOk(valRes, `POST /api/closing/${year}/${month}/validate`);

    const pubRes = await request(app)
      .post(`/api/closing/${year}/${month}/publish`)
      .set("Cookie", adminCookie)
      .send({});
    await assertOk(pubRes, `POST /api/closing/${year}/${month}/publish`);
  }

  // 8) Import & confirm synthetic receivables snapshot (referenceDate 2026-01-31)
  const recBuffer = buildDemoReceivablesXlsx();
  const recPreview = await request(app)
    .post("/api/receivables/imports/preview")
    .set("Cookie", adminCookie)
    .field("referenceDate", "2026-01-31")
    .attach("file", recBuffer, {
      filename: "visao_contas_a_receber_atlas.xlsx",
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  await assertOk(recPreview, "POST /api/receivables/imports/preview");

  const recConfirm = await request(app)
    .post("/api/receivables/imports/confirm")
    .set("Cookie", adminCookie)
    .send({ importId: recPreview.body.importId, referenceDate: "2026-01-31" });
  await assertOk(recConfirm, "POST /api/receivables/imports/confirm");

  // 9) 13th month (Jan/2026): draft with intentional R$ 14.850,00 reconciliation difference
  const opening2026 = closing2025[11]!;
  const { csv: csv2026, closingBalances: closing2026 } = buildCashflowCsv(2026, [MONTH_2026_01], opening2026);
  const preview2026 = await request(app)
    .post("/api/imports/cashflow/preview")
    .set("Cookie", adminCookie)
    .attach("file", Buffer.from(csv2026, "utf8"), {
      filename: "atlas_fluxo_caixa_2026_01.csv",
      contentType: "text/csv",
    });
  await assertOk(preview2026, "POST /api/imports/cashflow/preview (2026-01)");

  const confirm2026 = await request(app)
    .post("/api/imports/cashflow/confirm")
    .set("Cookie", adminCookie)
    .send({ importId: preview2026.body.importId });
  await assertOk(confirm2026, "POST /api/imports/cashflow/confirm (2026-01)");

  // Bank balances reflect the real bank (WITHOUT the duplicated R$ 14.850,00 debit)
  const realClosing2026_01 = Number((closing2026[0]! + DUPLICATE_DISCREPANCY).toFixed(2));
  const alfaJan26 = Number((realClosing2026_01 * 0.68).toFixed(2));
  const betaJan26 = Number((realClosing2026_01 - alfaJan26).toFixed(2));

  await assertOk(
    await request(app)
      .put("/api/cash-balances/2026/1")
      .set("Cookie", adminCookie)
      .send({
        balances: [
          { cashAccountId: alfaAccountId, balance: money(alfaJan26) },
          { cashAccountId: betaAccountId, balance: money(betaJan26) },
        ],
      }),
    "PUT /api/cash-balances/2026/1",
  );

  const jan26Yield = Number((cdbGross * 0.0092).toFixed(2));
  cdbGross = Number((cdbGross + jan26Yield).toFixed(2));
  cdbCumYield = Number((cdbCumYield + jan26Yield).toFixed(2));
  const jan26Ir = Number((cdbCumYield * 0.175).toFixed(2));

  await assertOk(
    await request(app)
      .put("/api/investments/positions/2026/1")
      .set("Cookie", adminCookie)
      .send({
        positions: [{ investmentProductId: cdbProductId, grossValue: money(cdbGross), irProvision: money(jan26Ir) }],
      }),
    "PUT /api/investments/positions/2026/1",
  );

  await assertOk(
    await request(app)
      .put("/api/faturamento/2026/1")
      .set("Cookie", adminCookie)
      .send({
        servicos: money(MONTH_2026_01.billingServicos),
        produtos: money(MONTH_2026_01.billingProdutos),
      }),
    "PUT /api/faturamento/2026/1",
  );

  await assertOk(
    await request(app)
      .put("/api/commentaries/2026/1")
      .set("Cookie", adminCookie)
      .send({ body: MONTH_2026_01.commentary }),
    "PUT /api/commentaries/2026/1",
  );

  const recJan26 = await request(app)
    .get("/api/reconciliations/2026/1")
    .set("Cookie", adminCookie);
  await assertOk(recJan26, "GET /api/reconciliations/2026/1");

  // Confirm the closing lock blocks Jan/2026 validation specifically on reconciliation
  const valJan26 = await request(app)
    .post("/api/closing/2026/1/validate")
    .set("Cookie", adminCookie)
    .send({});
  if (valJan26.status !== 422 || valJan26.body?.checks?.reconciliation?.pass !== false) {
    throw new Error(
      `[seed:demo] Expected Jan/2026 validation to fail on reconciliation (422), got ${valJan26.status}: ${JSON.stringify(valJan26.body)}`,
    );
  }

  logger.info(
    {
      publishedMonths: 12,
      draftMonth: "2026-01",
      jan2026Discrepancy: recJan26.body.difference,
      receivablesCount: recConfirm.body.rowsInserted,
    },
    "seed:demo — completed successfully",
  );
}

const isMain = process.argv[1]?.endsWith("seedDemo.ts");
if (isMain) {
  runSeedDemo()
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error({ err }, "seed:demo failed");
      process.exit(1);
    });
}
