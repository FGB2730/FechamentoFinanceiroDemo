/**
 * Person-suggestion and category-suggestion logic for the mapping UI.
 *
 * Rules:
 * - Never mutates rawName / rawPath.
 * - Normalises by: trim, collapse multiple spaces, strip diacritics (for comparison only).
 * - Person detected by leading "Name - " or "Name  - " pattern in rawName,
 *   OR by detecting a known-person segment in rawPath.
 * - Category/compensationType inferred from keywords in the normalised rawName + rawPath.
 */

import { db, peopleEntitiesTable } from "@workspace/db";
import type { PersonEntity } from "@workspace/db";
import { normalizeName } from "./normalizeName";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Collapse multi-space, trim, lower-case, strip combining diacritics. */
function norm(s: string): string {
  return s
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

// normaliseName for matching: uses shared normalizeName (strips accents + lowercases)
// so "Otávio" and "Otavio" both normalise to "Otavio" without manual aliases.
const normaliseName = normalizeName;

// ---------------------------------------------------------------------------
// Person extraction from rawName / rawPath
// ---------------------------------------------------------------------------

/**
 * Attempts to extract a person's first name from a rawName such as:
 *   "Bianca - Salário"
 *   "Marina - Pro Labore"
 *   "Elisa  - Alimentação/Transporte"   (double space)
 *
 * Returns the raw (pre-normalised) name token if found, otherwise null.
 */
export function extractPersonNameFromRawName(rawName: string): string | null {
  // Pattern: one or more capitalised words before " - " (with optional extra spaces)
  const match = rawName.match(/^([A-ZÀ-ÚA-Za-zà-ú][a-zà-ú]*(?:\s+[A-ZÀ-Úa-zA-Zà-ú][a-zà-ú]*)*)\s{1,4}-\s/);
  if (match && match[1]) {
    const candidate = match[1]!.trim();
    // Guard: must be a plausible name (≤ 3 words, no digits)
    if (candidate.split(/\s+/).length <= 3 && !/\d/.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Common business/expense/category nouns in pt-BR that look like capitalised
 * proper nouns but are never person names. Stored normalised (lowercase, no accents)
 * so comparison is accent-insensitive.
 */
const CATEGORY_NOUN_BLOCKLIST = new Set([
  "aluguel",
  "internet",
  "contabilidade",
  "combustivel",
  "hospedagem",
  "telefonia",
  "marketing",
  "imposto",
  "impostos",
  "tarifa",
  "tarifas",
  "fornecedor",
  "fornecedores",
  "transferencia",
  "aplicacao",
  "resgate",
  "receita",
  "receitas",
  "despesa",
  "despesas",
  "capex",
  "servico",
  "servicos",
  "viagem",
  "viagens",
  "veiculo",
  "veiculos",
  "equipamento",
  "equipamentos",
  "assessoria",
  "assessorias",
  "associacao",
  "associacoes",
  "confraternizacao",
  "confraternizacoes",
  "patrocinio",
  "treinamento",
  "treinamentos",
  "curso",
  "cursos",
  "seguro",
  "seguros",
  "energia",
  "agua",
  "limpeza",
  "manutencao",
  "manutencoes",
  "remuneracao",
  "salario",
  "salarios",
  "distribuicao",
  "lucros",
  "dividendos",
  "investimento",
  "investimentos",
  "funcionario",
  "funcionarios",
  "socio",
  "socios",
  "beneficio",
  "beneficios",
  "outros",
  "outras",
  "encargos",
  "encargo",
  "comissao",
  "comissoes",
  "prolabore",
  "pensao",
  "deducao",
  "obrigacao",
]);

/**
 * Tries to extract a person name from rawPath segments.
 * E.g. "Despesas com Pessoas › Marina › Amil/Plano de Saúde" → "Marina"
 */
export function extractPersonNameFromRawPath(rawPath: string): string | null {
  // Split by › or >
  const parts = rawPath.split(/\s*[›>]\s*/).map((p) => p.trim());
  // Person segment heuristic: a segment that looks like a name (1–3 cap words, no numbers)
  for (const part of parts) {
    if (
      /^[A-ZÀ-Ú][a-zà-ú]+(?: [A-ZÀ-Ú][a-zà-ú]+){0,2}$/.test(part) &&
      !part.includes("Despesa") &&
      !part.includes("Receita") &&
      !part.includes("Serviço") &&
      !part.includes("Viagem") &&
      !part.includes("Pessoa") &&
      !part.includes("Sócio") &&
      !part.includes("Imposto") &&
      !part.includes("CAPEX") &&
      !CATEGORY_NOUN_BLOCKLIST.has(norm(part)) &&
      part.length > 2
    ) {
      return part;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Keyword → compensationType mapping
// ---------------------------------------------------------------------------

export type CompensationTypeKey =
  | "salary"
  | "benefit_food_transport"
  | "health_plan"
  | "dental_plan"
  | "commission"
  | "payroll_charges"
  | "pro_labore"
  | "profit_distribution"
  | "pension_or_payroll_deduction"
  | "other_people_expense"
  | "not_applicable";

interface KeywordRule {
  keywords: string[];
  compensationType: CompensationTypeKey;
  /** Managerial category code to suggest */
  categoryCode: string;
}

const KEYWORD_RULES: KeywordRule[] = [
  {
    keywords: ["salario", "salarios", "salary"],
    compensationType: "salary",
    categoryCode: "PESS_FUNC_SAL",
  },
  {
    keywords: ["alimentacao", "alimentacao/transporte", "transporte", "vale alimentacao", "vale transporte", "vt ", "va "],
    compensationType: "benefit_food_transport",
    categoryCode: "PESS_FUNC_BEN_ALT",
  },
  {
    keywords: ["plano de saude", "plano saude", "saude", "health plan", "convenio saude"],
    compensationType: "health_plan",
    categoryCode: "PESS_FUNC_BEN_SAU",
  },
  {
    keywords: ["amil", "odontologico", "dental", "odonto", "plano dental", "convenio odonto"],
    compensationType: "dental_plan",
    categoryCode: "PESS_FUNC_BEN_ODO",
  },
  {
    keywords: ["comissao", "comissoes", "commission"],
    compensationType: "commission",
    categoryCode: "PESS_FUNC_COM",
  },
  {
    keywords: ["encargo", "encargos", "fgts", "inss", "gps", "esocial"],
    compensationType: "payroll_charges",
    categoryCode: "PESS_FUNC_ENC",
  },
  {
    keywords: ["pro labore", "pro-labore", "prolabore", "pro labore socio", "remuneracao socio"],
    compensationType: "pro_labore",
    categoryCode: "SOC_PROLAB",
  },
  {
    keywords: ["distribuicao de lucros", "distribuicao lucros", "lucros", "dividendos"],
    compensationType: "profit_distribution",
    categoryCode: "DISTRIB",
  },
  {
    keywords: ["pensao alimenticia", "pensao", "alimentos", "deducao folha", "obrigacao folha"],
    compensationType: "pension_or_payroll_deduction",
    categoryCode: "PESS_FUNC_OBR",
  },
  {
    keywords: ["faculdade", "educacao", "bolsa de estudo", "bolsa estudo"],
    compensationType: "other_people_expense",
    categoryCode: "PESS_FUNC_BEN_EDU",
  },
  // Non-people tax rules — compensationType is "not_applicable" and will be
  // stripped at save time (proceedWithSave only sends person fields for people categories).
  {
    keywords: ["imposto ganho capital", "ganho de capital", "ganho capital"],
    compensationType: "not_applicable",
    categoryCode: "IMP_GAN",
  },
];

/**
 * Given a combined search text (rawName + " " + rawPath), returns the best
 * matching compensationType and category code, or null if no match.
 */
function matchesKeyword(text: string, kw: string): boolean {
  const trimmed = kw.trim();
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(text);
}

export function inferCompensationType(rawName: string, rawPath: string): KeywordRule | null {
  const text = norm(rawName + " " + rawPath);
  for (const rule of KEYWORD_RULES) {
    if (rule.keywords.some((kw) => matchesKeyword(text, kw))) {
      return rule;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// CPV supplier inference from rawPath
// ---------------------------------------------------------------------------

/**
 * Supplier name tokens (normalised) → managerial category code.
 * Evaluated only when rawPath already contains a "fornecedor" segment AND a
 * product-cost context word (produto / cpv / custo).
 */
const CPV_SUPPLIER_MAP: [string[], string][] = [
  [["filtros horizonte", "horizonte"], "CPV_FORN_ABS"],
  [["ar limpo componentes", "ar limpo"], "CPV_FORN_IGE"],
  [["metalurgica vale azul", "vale azul"], "CPV_FORN_LIN"],
  [["clima tecnico distribuidora", "clima tecnico"], "CPV_FORN_MUL"],
  [["elemento puro suprimentos", "elemento puro"], "CPV_FORN_SOL"],
  [["ventus equipamentos", "ventus"], "CPV_FORN_SPE"],
  [["exaustores aurora", "aurora"], "CPV_FORN_WR"],
  [["casa do filtro azul", "filtro azul"], "CPV_FORN_DIS"],
  [["filtros serra verde", "serra verde"], "CPV_FORN_MP"],
  [["filtra mais", "filtramais"], "CPV_FORN_FLT"],
  [["outros fornecedores", "outros fornecedor"], "CPV_FORN_OUT"],
];

/**
 * Given a rawPath such as
 *   "Despesas de Produtos Vendidos › Fornecedor › Filtros Horizonte"
 * returns the matching CPV_FORN_* code, or "CPV_FORN" when the path has
 * supplier/fornecedor context but no specific supplier match, or null when
 * the path does not look like a CPV supplier entry at all.
 */
export function inferCpvSupplier(rawPath: string): string | null {
  const p = norm(rawPath);
  if (!p.includes("fornecedor")) return null;
  if (!p.includes("produto") && !p.includes("cpv") && !p.includes("custo")) return null;

  for (const [names, code] of CPV_SUPPLIER_MAP) {
    if (names.some((n) => p.includes(n))) return code;
  }
  return "CPV_FORN";
}

// ---------------------------------------------------------------------------
// Person matching against DB
// ---------------------------------------------------------------------------

export interface PersonSuggestion {
  personId: number;
  name: string;
  type: PersonEntity["type"];
  matchedAlias: string;
}

/**
 * Finds a matching person entity from the DB given a raw name token.
 * Uses alias normalisation so "Otávio" matches "Otavio".
 */
export async function matchPerson(
  rawToken: string,
  allPeople: PersonEntity[],
): Promise<PersonSuggestion | null> {
  const normalised = normaliseName(rawToken);
  for (const person of allPeople) {
    if (normaliseName(person.name) === normalised) {
      return {
        personId: person.id,
        name: person.name,
        type: person.type,
        matchedAlias: rawToken,
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Main suggestion entrypoint
// ---------------------------------------------------------------------------

export interface MappingSuggestion {
  personId: number | null;
  personName: string | null;
  /** Extracted name token even when no DB match — enables "create and select" UI. */
  suggestedPersonName: string | null;
  personType: PersonEntity["type"] | null;
  compensationType: CompensationTypeKey | null;
  suggestedCategoryCode: string | null;
}

/**
 * Given rawName + rawPath, returns structured suggestions for the mapping UI.
 * Does NOT write to the DB — purely reads people_entities.
 */
export async function suggestMapping(
  rawName: string,
  rawPath: string,
): Promise<MappingSuggestion> {
  // 1. Load all active people (cheap — small table)
  const allPeople = await db.select().from(peopleEntitiesTable);

  // 2. Detect person name
  const nameToken =
    extractPersonNameFromRawName(rawName) ?? extractPersonNameFromRawPath(rawPath);

  let personMatch: PersonSuggestion | null = null;
  if (nameToken) {
    personMatch = await matchPerson(nameToken, allPeople);
  }

  // 3. Detect compensation type + category via keyword rules
  const rule = inferCompensationType(rawName, rawPath);

  // 3b. If no keyword rule matched, try CPV supplier path inference
  const supplierCode = rule ? null : inferCpvSupplier(rawPath);

  // 4. If the person is a partner AND the rule suggests an employee benefit,
  //    upgrade category to the partner-benefit equivalent.
  let suggestedCode = rule?.categoryCode ?? supplierCode ?? null;
  if (personMatch?.type === "partner" && rule) {
    if (rule.compensationType === "health_plan") suggestedCode = "SOC_BEN_SAU";
    else if (rule.compensationType === "dental_plan") suggestedCode = "SOC_BEN_ODO";
    else if (rule.compensationType === "salary") suggestedCode = "SOC_PROLAB"; // edge: partners don't have salary, map to pro_labore
  }

  return {
    personId: personMatch?.personId ?? null,
    personName: personMatch?.name ?? null,
    suggestedPersonName: nameToken ?? null,
    personType: personMatch?.type ?? null,
    compensationType: rule?.compensationType ?? null,
    suggestedCategoryCode: suggestedCode,
  };
}
