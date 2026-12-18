import { useState, useMemo, useEffect, useRef } from "react";
import { useLocation, useSearch } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Check, ChevronsUpDown, User, Lightbulb, Search, AlertTriangle, UserPlus, X } from "lucide-react";

import {
  useGetMe,
  useListMappings,
  useListManagerialCategories,
  useBulkUpsertMappings,
  useListPeopleEntities,
  useSuggestMapping,
  useCreatePeopleEntity,
  getSuggestMappingQueryKey,
  getListMappingsQueryKey,
  getListImportsQueryKey,
  getListPeopleEntitiesQueryKey,
} from "@workspace/api-client-react";
import type {
  ManagerialCategory,
  MappingRow,
  CompensationType,
  MappingSuggestion,
  PeopleEntity,
} from "@workspace/api-client-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { buildCategoryPaths, matchesCategorySearch } from "@/lib/categorySearch";
import { formatBRL, formatYearMonthPt } from "@/lib/format";
import { countMappingRows } from "@/lib/sourceCategoryStatus";
import { useQueryClient } from "@tanstack/react-query";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PEOPLE_CATEGORY_PREFIXES = ["PESS_FUNC", "SOC", "SOCIOS", "DISTRIB"];

function isPeopleCategory(code: string, kind?: string): boolean {
  if (kind === "profit_distribution") return true;
  return PEOPLE_CATEGORY_PREFIXES.some((p) => code === p || code.startsWith(p + "_"));
}

const COMPENSATION_TYPE_LABELS: Record<string, string> = {
  salary: "Salário",
  benefit_food_transport: "Alimentação / Transporte",
  health_plan: "Plano de Saúde",
  dental_plan: "Odontológico / Amil",
  commission: "Comissão",
  payroll_charges: "Encargos",
  pro_labore: "Pró-labore",
  profit_distribution: "Distribuição de Lucros",
  pension_or_payroll_deduction: "Pensão / Dedução na folha",
  other_people_expense: "Outras despesas com pessoas",
  not_applicable: "Não aplicável",
};

const KIND_LABELS: Record<string, string> = {
  revenue: "Receita",
  revenue_financial: "Receita Financeira",
  expense: "Despesa",
  profit_distribution: "Distribuição de Lucros",
  capex: "CAPEX",
  investment_movement: "Movimentação de Investimentos",
  bank_transfer: "Transferências",
  other: "Outros",
};

// ---------------------------------------------------------------------------
// Category combobox
// ---------------------------------------------------------------------------

interface CategoryComboboxProps {
  value: number | null;
  onChange: (id: number) => void;
  categories: ManagerialCategory[];
  categoryPaths: Map<number, string>;
}

function CategoryCombobox({ value, onChange, categories, categoryPaths }: CategoryComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const selectedPath = value ? categoryPaths.get(value) : null;

  const filtered = useMemo(() => {
    if (!query.trim()) return categories;
    return categories.filter((c) =>
      matchesCategorySearch(query, c, categoryPaths.get(c.id) ?? ""),
    );
  }, [categories, categoryPaths, query]);

  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setQuery(""); }}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal h-10 px-3"
        >
          <span className="truncate text-left text-sm">
            {selectedPath ?? (
              <span className="text-muted-foreground">Selecione uma categoria...</span>
            )}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0 w-[var(--radix-popover-trigger-width)] max-w-[600px]"
        align="start"
        side="bottom"
        avoidCollisions
      >
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Buscar por nome, código ou caminho..."
            value={query}
            onValueChange={setQuery}
          />
          <CommandList className="max-h-72">
            <CommandEmpty>Nenhuma categoria encontrada.</CommandEmpty>
            <CommandGroup>
              {filtered.map((cat) => {
                const path = categoryPaths.get(cat.id) ?? cat.namePt;
                const isSelected = cat.id === value;
                return (
                  <CommandItem
                    key={cat.id}
                    value={String(cat.id)}
                    onSelect={() => {
                      onChange(cat.id);
                      setOpen(false);
                      setQuery("");
                    }}
                    className="flex items-start gap-2 py-2"
                  >
                    <Check
                      className={cn(
                        "mt-0.5 h-4 w-4 shrink-0",
                        isSelected ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <div className="flex flex-col min-w-0">
                      <span className="text-sm truncate">{path}</span>
                      <span className="font-mono text-[10px] text-muted-foreground/60 mt-0.5">
                        {cat.code}
                      </span>
                    </div>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// Form schemas
// ---------------------------------------------------------------------------

const compensationTypeValues = [
  "salary",
  "benefit_food_transport",
  "health_plan",
  "dental_plan",
  "commission",
  "payroll_charges",
  "pro_labore",
  "profit_distribution",
  "pension_or_payroll_deduction",
  "other_people_expense",
  "not_applicable",
] as const;

const formSchema = z.object({
  managerialCategoryId: z.coerce.number().min(1, "Selecione uma categoria gerencial"),
  personId: z.coerce.number().nullable().optional(),
  compensationType: z.enum(compensationTypeValues).nullable().optional(),
  validFromMonth: z.coerce.number().min(1).max(12),
  validFromYear: z.coerce.number().min(2000).max(2100),
  validToMonth: z.coerce.number().nullable().optional(),
  validToYear: z.coerce.number().nullable().optional(),
  notes: z.string().optional(),
});
type FormValues = z.infer<typeof formSchema>;

const inlinePersonSchema = z.object({
  name: z.string().min(1, "Nome obrigatório").max(200),
  type: z.enum(["employee", "partner", "other"]),
  activeFromYear: z.coerce.number().min(2000).max(2100),
  activeFromMonth: z.coerce.number().min(1).max(12),
  notes: z.string().optional(),
});
type InlinePersonValues = z.infer<typeof inlinePersonSchema>;

// ---------------------------------------------------------------------------
// Suggestion panel
// ---------------------------------------------------------------------------

interface SuggestionPanelProps {
  rawName: string;
  rawPath: string;
  people: Array<{ id: number; name: string; type: string }>;
  categories: ManagerialCategory[];
  categoryPaths: Map<number, string>;
  onApply: (
    personId: number | null,
    compensationType: CompensationType | null,
    categoryCode: string | null,
  ) => void;
  onCreateAndSelect: (name: string, compensationType: CompensationType | null) => void;
}

function SuggestionPanel({ rawName, rawPath, people, categories, categoryPaths, onApply, onCreateAndSelect }: SuggestionPanelProps) {
  const { data: suggestion } = useSuggestMapping(
    { rawName, rawPath: rawPath || "" },
    {
      query: {
        enabled: !!rawName,
        staleTime: 60_000,
        queryKey: getSuggestMappingQueryKey({ rawName, rawPath: rawPath || "" }),
      },
    },
  );

  if (!suggestion) return null;
  const hasAnySignal =
    suggestion.personId ||
    suggestion.suggestedPersonName ||
    suggestion.compensationType ||
    suggestion.suggestedCategoryCode;
  if (!hasAnySignal) return null;

  const isNewPerson = !suggestion.personId && !!suggestion.suggestedPersonName;

  const suggestedCat = suggestion.suggestedCategoryCode
    ? categories.find((c) => c.code === suggestion.suggestedCategoryCode)
    : null;
  const suggestedCatPath = suggestedCat ? categoryPaths.get(suggestedCat.id) : null;

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-md p-3 flex items-start gap-3 text-sm">
      <Lightbulb className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="font-medium text-amber-800 mb-1">Sugestão automática</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-amber-700">
          {suggestion.personId ? (
            <span>
              <span className="font-medium">Pessoa:</span> {suggestion.personName}{" "}
              {suggestion.personType === "partner" ? "(Sócio)" : "(Funcionário)"}
            </span>
          ) : suggestion.suggestedPersonName ? (
            <span>
              <span className="font-medium">Pessoa detectada:</span>{" "}
              <span className="font-semibold">{suggestion.suggestedPersonName}</span>{" "}
              <Badge className="text-[10px] bg-amber-200 text-amber-900 border-transparent ml-1 align-middle">
                nova pessoa
              </Badge>
            </span>
          ) : null}
          {suggestion.compensationType && (
            <span>
              <span className="font-medium">Tipo:</span>{" "}
              {COMPENSATION_TYPE_LABELS[suggestion.compensationType] ?? suggestion.compensationType}
            </span>
          )}
          {suggestedCatPath && (
            <span className="truncate max-w-xs">
              <span className="font-medium">Categoria:</span>{" "}
              {suggestedCatPath}
            </span>
          )}
        </div>
      </div>
      <div className="flex gap-2 shrink-0">
        {isNewPerson ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="border-amber-300 text-amber-800 hover:bg-amber-100 h-7 text-xs gap-1"
            onClick={() =>
              onCreateAndSelect(
                suggestion.suggestedPersonName!,
                (suggestion.compensationType as CompensationType) ?? null,
              )
            }
          >
            <UserPlus className="h-3 w-3" />
            Criar e selecionar
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="border-amber-300 text-amber-800 hover:bg-amber-100 h-7 text-xs"
            onClick={() =>
              onApply(
                suggestion.personId ?? null,
                (suggestion.compensationType as CompensationType) ?? null,
                suggestion.suggestedCategoryCode ?? null,
              )
            }
          >
            Aplicar
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inline person creation panel
// ---------------------------------------------------------------------------

interface InlineCreatePersonProps {
  initialName: string;
  onCreated: (personId: number, personName: string) => void;
  onCancel: () => void;
}

function InlineCreatePerson({ initialName, onCreated, onCancel }: InlineCreatePersonProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const createMutation = useCreatePeopleEntity();

  const form = useForm<InlinePersonValues>({
    resolver: zodResolver(inlinePersonSchema as any),
    defaultValues: {
      name: initialName,
      type: "employee",
      activeFromYear: 2025,
      activeFromMonth: 1,
      notes: "",
    },
  });

  const [existingMatch, setExistingMatch] = useState<PeopleEntity | null>(null);

  const onSubmit = async (values: InlinePersonValues) => {
    try {
      setExistingMatch(null);
      const created = await createMutation.mutateAsync({
        data: {
          name: values.name,
          type: values.type,
          activeFromYear: values.activeFromYear,
          activeFromMonth: values.activeFromMonth,
          notes: values.notes || null,
        },
      });
      queryClient.invalidateQueries({ queryKey: getListPeopleEntitiesQueryKey() });
      toast({ title: `Pessoa "${created.name}" criada e selecionada.` });
      onCreated(created.id, created.name);
    } catch (err: any) {
      const body = err?.response?.data ?? err?.body;
      if (body?.existingPerson) {
        setExistingMatch(body.existingPerson as PeopleEntity);
        return;
      }
      toast({ variant: "destructive", title: "Erro ao criar pessoa." });
    }
  };

  return (
    <div className="border border-blue-200 bg-blue-50/50 rounded-md p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-blue-800 flex items-center gap-1.5">
          <UserPlus className="h-4 w-4" />
          Criar nova pessoa
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 w-6 p-0"
          onClick={onCancel}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      {existingMatch && (
        <div className="bg-amber-50 border border-amber-200 rounded-md p-3">
          <p className="text-sm font-medium text-amber-800 mb-2">
            Já existe uma pessoa com nome similar:
            <span className="ml-1 font-semibold">"{existingMatch.name}"</span>
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onCreated(existingMatch.id, existingMatch.name);
              }}
            >
              Usar "{existingMatch.name}"
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setExistingMatch(null)}
            >
              Criar com outro nome
            </Button>
          </div>
        </div>
      )}

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">Nome</FormLabel>
                  <FormControl>
                    <Input className="h-8 text-sm" autoFocus {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="type"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">Tipo</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger className="h-8 text-sm">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="employee">Funcionário</SelectItem>
                      <SelectItem value="partner">Sócio</SelectItem>
                      <SelectItem value="other">Outro</SelectItem>
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex gap-2 items-end">
              <FormField
                control={form.control}
                name="activeFromMonth"
                render={({ field }) => (
                  <FormItem className="flex-1">
                    <FormLabel className="text-xs">Mês início</FormLabel>
                    <Select onValueChange={field.onChange} value={String(field.value)}>
                      <FormControl>
                        <SelectTrigger className="h-8 text-sm">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {Array.from({ length: 12 }).map((_, i) => (
                          <SelectItem key={i + 1} value={String(i + 1)}>
                            {String(i + 1).padStart(2, "0")}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="activeFromYear"
                render={({ field }) => (
                  <FormItem className="flex-1">
                    <FormLabel className="text-xs">Ano</FormLabel>
                    <FormControl>
                      <Input className="h-8 text-sm" type="number" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>
            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">Notas (opcional)</FormLabel>
                  <FormControl>
                    <Input className="h-8 text-sm" placeholder="Cargo..." {...field} />
                  </FormControl>
                </FormItem>
              )}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              Cancelar
            </Button>
            <Button type="submit" size="sm" disabled={createMutation.isPending}>
              {createMutation.isPending ? "Criando..." : "Criar e selecionar"}
            </Button>
          </div>
        </form>
      </Form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function Mapeamento() {
  const [, setLocation] = useLocation();
  const searchParams = new URLSearchParams(useSearch());
  const focusId = searchParams.get("focus")
    ? parseInt(searchParams.get("focus")!, 10)
    : null;
  const fromImport = searchParams.get("fromImport");
  const returnImportId = fromImport && /^[1-9]\d*$/.test(fromImport) ? fromImport : null;
  const handledFocus = useRef<number | null>(null);
  const [savedFromImport, setSavedFromImport] = useState(false);

  const { data: user } = useGetMe();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "mapped" | "unmapped">("all");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [dialogOpen, setDialogOpen] = useState(false);
  const [mappingTargets, setMappingTargets] = useState<MappingRow[]>([]);

  // Inline person creation state
  const [inlineCreate, setInlineCreate] = useState<{
    open: boolean;
    initialName: string;
    pendingCompType: CompensationType | null;
  }>({ open: false, initialName: "", pendingCompType: null });

  // Warning state (person detected but not selected)
  const [pendingSubmit, setPendingSubmit] = useState<FormValues | null>(null);

  const { data: mappings, isLoading: isLoadingMappings } = useListMappings({
    status: "all",
    search: search.length > 1 ? search : undefined,
  });
  const { data: categories } = useListManagerialCategories();
  const { data: people } = useListPeopleEntities();
  const bulkUpsert = useBulkUpsertMappings();

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema as any),
    defaultValues: {
      managerialCategoryId: 0,
      personId: null,
      compensationType: null,
      validFromMonth: 1,
      validFromYear: 2025,
      validToMonth: null,
      validToYear: null,
      notes: "",
    },
  });

  const selectedCategoryId = form.watch("managerialCategoryId");
  const selectedCompensationType = form.watch("compensationType");

  const selectedCategory = useMemo(
    () => categories?.find((c) => c.id === Number(selectedCategoryId)),
    [categories, selectedCategoryId],
  );

  const showPeopleFields =
    (selectedCategory
      ? isPeopleCategory(selectedCategory.code, selectedCategory.kind)
      : false) || selectedCompensationType === "profit_distribution";

  const categoryPaths = useMemo(
    () => buildCategoryPaths(categories ?? []),
    [categories],
  );

  const filteredMappings = useMemo(() => {
    if (!mappings) return [];
    return mappings.filter((m) =>
      statusFilter === "mapped" ? m.currentMapping !== null :
      statusFilter === "unmapped" ? m.currentMapping === null && !m.isNew : true,
    );
  }, [mappings, statusFilter]);

  // New categories (awaiting their first confirmed import) are not "unmapped".
  const counts = useMemo(() => countMappingRows(mappings), [mappings]);

  const singleTarget = mappingTargets.length === 1 ? mappingTargets[0] : null;

  const handleSelectAll = (checked: boolean) => {
    if (checked) setSelectedIds(new Set(filteredMappings.map((m) => m.sourceCategoryId)));
    else setSelectedIds(new Set());
  };

  const toggleRow = (id: number) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const openMappingDialog = (targets: MappingRow[]) => {
    setMappingTargets(targets);
    const firstMapping = targets.length === 1 ? targets[0]?.currentMapping : null;
    form.reset({
      managerialCategoryId: firstMapping?.managerialCategoryId ?? 0,
      personId: firstMapping?.personId ?? null,
      compensationType: (firstMapping?.compensationType as CompensationType) ?? null,
      validFromMonth: firstMapping?.validFromMonth ?? 1,
      validFromYear: firstMapping?.validFromYear ?? 2025,
      validToMonth: firstMapping?.validToMonth ?? null,
      validToYear: firstMapping?.validToYear ?? null,
      notes: "",
    });
    setInlineCreate({ open: false, initialName: "", pendingCompType: null });
    setPendingSubmit(null);
    setDialogOpen(true);
  };

  const closeDialog = () => {
    setDialogOpen(false);
    setInlineCreate({ open: false, initialName: "", pendingCompType: null });
    setPendingSubmit(null);
  };

  useEffect(() => {
    if (!focusId) {
      handledFocus.current = null;
      return;
    }
    if (handledFocus.current === focusId) return;
    setSearch("");
    setStatusFilter("all");
    // Wait for the unfiltered request, not a cached search result.
    if (search !== "" || statusFilter !== "all") return;
    const target = mappings?.find((row) => row.sourceCategoryId === focusId);
    if (!target) return;
    handledFocus.current = focusId;
    document.getElementById(`mapping-row-${focusId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    openMappingDialog([target]);
  }, [focusId, mappings, search, statusFilter]);

  const proceedWithSave = async (values: FormValues) => {
    if (mappingTargets.length === 0) return;
    try {
      // Only send person/compensation fields when the selected category actually
      // requires them. This prevents stale form state from being silently saved
      // when the user switches from a people category to a non-people one.
      const selectedCat = categories?.find((c) => c.id === values.managerialCategoryId);
      const needsPeople = selectedCat
        ? isPeopleCategory(selectedCat.code, selectedCat.kind)
        : false;

      await bulkUpsert.mutateAsync({
        data: {
          items: mappingTargets.map((t) => ({
            sourceCategoryId: t.sourceCategoryId,
            managerialCategoryId: values.managerialCategoryId,
            validFromMonth: values.validFromMonth,
            validFromYear: values.validFromYear,
            validToMonth: values.validToMonth || null,
            validToYear: values.validToYear || null,
            notes: values.notes || null,
            personId: needsPeople ? (values.personId || null) : null,
            compensationType: needsPeople ? (values.compensationType || null) : null,
          })),
        },
      });
      toast({
        title: "Mapeamento atualizado",
        description: `${mappingTargets.length} ${mappingTargets.length === 1 ? "categoria mapeada" : "categorias mapeadas"}.`,
        action: returnImportId ? (
          <ToastAction
            altText="Voltar para a prévia"
            onClick={() => setLocation(`/importacao?tab=fluxo&resume=${returnImportId}`)}
          >
            Voltar para a prévia
          </ToastAction>
        ) : undefined,
      });
      queryClient.invalidateQueries({ queryKey: getListMappingsQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListImportsQueryKey() });
      closeDialog();
      setSavedFromImport(true);
      setSelectedIds(new Set());
    } catch (error) {
      const anyErr = error as { status?: number; data?: { error?: string } };
      if (anyErr.status === 409) {
        // A selected source category no longer exists; nothing was saved.
        queryClient.invalidateQueries({ queryKey: getListMappingsQueryKey() });
        toast({
          variant: "destructive",
          title: "Erro ao mapear categorias.",
          description: anyErr.data?.error,
        });
        return;
      }
      toast({ variant: "destructive", title: "Erro ao mapear categorias." });
    }
  };

  const onSubmit = async (values: FormValues) => {
    // Soft warning: people category, no person selected, but name was detected
    if (showPeopleFields && !values.personId && singleTarget) {
      const rawName = singleTarget.rawName;
      const rawPath = singleTarget.rawPath;
      // Check if a name was likely in the category label
      const hasDash = /^[A-ZÀ-Ú][a-zà-úA-ZÀ-Ú\s]+\s*-\s/.test(rawName);
      if (hasDash) {
        setPendingSubmit(values);
        return;
      }
    }
    await proceedWithSave(values);
  };

  const handleApplySuggestion = (
    personId: number | null,
    compensationType: CompensationType | null,
    categoryCode: string | null,
  ) => {
    if (categoryCode) {
      const cat = categories?.find((c) => c.code === categoryCode);
      if (cat) form.setValue("managerialCategoryId", cat.id);
    }
    if (personId !== null) form.setValue("personId", personId);
    if (compensationType !== null) form.setValue("compensationType", compensationType);
  };

  const handleCreateAndSelect = (name: string, compensationType: CompensationType | null) => {
    setInlineCreate({ open: true, initialName: name, pendingCompType: compensationType });
  };

  const handlePersonCreated = (personId: number, _personName: string) => {
    form.setValue("personId", personId);
    if (inlineCreate.pendingCompType) {
      form.setValue("compensationType", inlineCreate.pendingCompType);
    }
    setInlineCreate({ open: false, initialName: "", pendingCompType: null });
  };

  if (user?.role !== "admin") {
    return (
      <div className="p-8 max-w-5xl mx-auto w-full">
        <div className="bg-destructive/10 text-destructive p-6 rounded-lg border border-destructive/20 text-center">
          <h2 className="text-lg font-medium">Acesso restrito a administradores</h2>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full">
      <div className="p-6 md:p-8 max-w-[1400px] mx-auto w-full space-y-6">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Mapeamento de Categorias</h1>
          <p className="text-muted-foreground mt-2">
            Associe as categorias do sistema de origem às categorias gerenciais do painel.
          </p>
        </div>

        {/* Stats + filters */}
        <div className="flex flex-col md:flex-row gap-4 items-center justify-between bg-card p-4 rounded-lg border shadow-sm">
          <div className="flex items-center gap-6 text-sm">
            <div className="flex flex-col">
              <span className="text-muted-foreground">Sem mapeamento</span>
              <span className="font-semibold text-xl text-yellow-600">{counts.unmapped}</span>
            </div>
            <div className="h-10 w-px bg-border" />
            <div className="flex flex-col">
              <span className="text-muted-foreground">Mapeadas</span>
              <span className="font-semibold text-xl text-green-600">{counts.mapped}</span>
            </div>
            <div className="h-10 w-px bg-border" />
            <div className="flex flex-col">
              <span className="text-muted-foreground">Total</span>
              <span className="font-semibold text-xl">{counts.total}</span>
            </div>
          </div>
          <div className="flex items-center gap-3 w-full md:w-auto">
            <div className="relative w-full md:w-64">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                type="search"
                placeholder="Buscar por nome ou caminho..."
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Tabs value={statusFilter} onValueChange={(v: any) => setStatusFilter(v)}>
              <TabsList>
                <TabsTrigger value="all">Todas</TabsTrigger>
                <TabsTrigger value="unmapped">Sem mapeamento</TabsTrigger>
                <TabsTrigger value="mapped">Mapeadas</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </div>

        {/* Table */}
        <div className="bg-card rounded-lg border shadow-sm overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">
                  <Checkbox
                    checked={
                      filteredMappings.length > 0 &&
                      selectedIds.size === filteredMappings.length
                    }
                    onCheckedChange={handleSelectAll}
                  />
                </TableHead>
                <TableHead>Categoria de Origem</TableHead>
                <TableHead>Mapeamento Atual</TableHead>
                <TableHead>Últimas Movimentações</TableHead>
                <TableHead className="w-24 text-right">Ação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoadingMappings ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell><Skeleton className="h-4 w-4" /></TableCell>
                    <TableCell><Skeleton className="h-10 w-full" /></TableCell>
                    <TableCell><Skeleton className="h-8 w-32" /></TableCell>
                    <TableCell><Skeleton className="h-6 w-24" /></TableCell>
                    <TableCell><Skeleton className="h-8 w-20" /></TableCell>
                  </TableRow>
                ))
              ) : filteredMappings.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-32 text-center text-muted-foreground">
                    Nenhuma categoria encontrada.
                  </TableCell>
                </TableRow>
              ) : (
                filteredMappings.map((row) => {
                  const isSelected = selectedIds.has(row.sourceCategoryId);
                  const isFocused = focusId === row.sourceCategoryId;
                  return (
                    <TableRow
                      key={row.sourceCategoryId}
                      id={`mapping-row-${row.sourceCategoryId}`}
                      className={isFocused ? "bg-primary/5" : ""}
                    >
                      <TableCell>
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => toggleRow(row.sourceCategoryId)}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col">
                          {row.rawPath !== row.rawName && <span className="text-xs text-muted-foreground mb-1">
                            {row.rawPath.endsWith(` > ${row.rawName}`) ? row.rawPath.slice(0, -(` > ${row.rawName}`).length) : row.rawPath}
                          </span>}
                          <span className="font-semibold">{row.rawName}</span>
                          {row.isNew && (
                            <Badge
                              variant="outline"
                              className="mt-1 w-fit border-blue-200 bg-blue-50 text-[10px] font-medium text-blue-700"
                            >
                              Nova — aguardando importação
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {row.currentMapping ? (
                          <div className="flex flex-col gap-1 items-start">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Badge
                                variant="outline"
                                className="bg-primary/10 border-primary/20 font-mono text-xs"
                              >
                                {row.currentMapping.managerialCategoryCode}
                              </Badge>
                              <span className="font-medium text-sm">
                                {row.currentMapping.managerialCategoryName}
                              </span>
                            </div>
                            {row.currentMapping.personName && (
                              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                                <User className="h-3 w-3" />
                                <span>{row.currentMapping.personName}</span>
                                {row.currentMapping.compensationType && (
                                  <span className="opacity-60">
                                    —{" "}
                                    {COMPENSATION_TYPE_LABELS[
                                      row.currentMapping.compensationType
                                    ] ?? row.currentMapping.compensationType}
                                  </span>
                                )}
                              </div>
                            )}
                            <span className="text-[10px] text-muted-foreground">
                              Vigente desde{" "}
                              {formatYearMonthPt(
                                row.currentMapping.validFromYear,
                                row.currentMapping.validFromMonth,
                              )}
                            </span>
                          </div>
                        ) : row.nextMapping ? (
                          <div className="flex flex-col gap-1">
                            <span className="text-xs font-mono text-muted-foreground">{row.nextMapping.managerialCategoryCode}</span>
                            <span className="font-medium">{row.nextMapping.managerialCategoryName}</span>
                            <span className="text-xs text-muted-foreground">
                              Próxima vigência: a partir de {String(row.nextMapping.validFromMonth).padStart(2, "0")}/{row.nextMapping.validFromYear}
                            </span>
                          </div>
                        ) : (
                          <Badge
                            variant="secondary"
                            className="bg-yellow-100 text-yellow-800 border-transparent"
                          >
                            Sem mapeamento
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {row.sampleAmounts.slice(0, 3).map((sample, i) => (
                            <Badge
                              key={i}
                              variant="outline"
                              className="text-[10px] bg-muted/50 whitespace-nowrap"
                            >
                              {formatYearMonthPt(sample.year, sample.month)}:{" "}
                              {formatBRL(sample.amount)}
                            </Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openMappingDialog([row])}
                        >
                          Mapear
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* One fixed stack lets both action bars grow/wrap without overlapping. */}
      {((savedFromImport && returnImportId) || selectedIds.size > 0) && (
        <div
          data-testid="mapping-action-bars"
          className="fixed bottom-0 left-0 right-0 md:left-64 bg-card border-t shadow-[0_-4px_15px_-3px_rgba(0,0,0,0.1)] flex flex-col divide-y pb-[env(safe-area-inset-bottom)] z-10 animate-in slide-in-from-bottom-full"
        >
          {savedFromImport && returnImportId && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 p-4">
              <span className="text-sm">Mapeamento salvo. Continue a importação para conferir a cobertura.</span>
              <Button onClick={() => setLocation(`/importacao?tab=fluxo&resume=${returnImportId}`)}>
                Voltar para a prévia
              </Button>
            </div>
          )}
          {selectedIds.size > 0 && (
            <div data-testid="mapping-bulk-bar" className="p-4 flex flex-wrap gap-3 items-center justify-between">
              <span className="font-medium text-sm">
                {selectedIds.size}{" "}
                {selectedIds.size === 1 ? "categoria selecionada" : "categorias selecionadas"}
              </span>
              <div className="flex items-center gap-3">
                <Button variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
                  Limpar
                </Button>
                <Button
                  size="sm"
                  onClick={() =>
                    openMappingDialog(
                      filteredMappings.filter((m) => selectedIds.has(m.sourceCategoryId)),
                    )
                  }
                >
                  Mapear {selectedIds.size} categorias
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Mapping dialog ─────────────────────────────────────────────────── */}
      <Dialog open={dialogOpen} onOpenChange={(v) => { if (!v) closeDialog(); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Mapear Categorias</DialogTitle>
            <DialogDescription>
              Defina a categoria gerencial e a vigência para as categorias selecionadas.
            </DialogDescription>
          </DialogHeader>

          {/* Selected categories preview */}
          <div className="bg-muted/30 p-3 rounded-md border text-sm max-h-32 overflow-y-auto">
            <p className="font-medium text-xs text-muted-foreground mb-2 uppercase tracking-wider">
              Categorias selecionadas
            </p>
            <ul className="space-y-1">
              {mappingTargets.slice(0, 5).map((t) => (
                <li key={t.sourceCategoryId} className="truncate">
                  {t.rawPath !== t.rawName && <span className="opacity-60">
                    {t.rawPath.replace(` > ${t.rawName}`, " › ")}
                  </span>}
                  <span className="font-medium">{t.rawName}</span>
                </li>
              ))}
              {mappingTargets.length > 5 && (
                <li className="text-muted-foreground italic">
                  + {mappingTargets.length - 5} outras...
                </li>
              )}
            </ul>
          </div>

          {/* Suggestion panel — only for single target */}
          {singleTarget && (
            <SuggestionPanel
              rawName={singleTarget.rawName}
              rawPath={singleTarget.rawPath}
              people={people ?? []}
              categories={categories ?? []}
              categoryPaths={categoryPaths}
              onApply={handleApplySuggestion}
              onCreateAndSelect={handleCreateAndSelect}
            />
          )}

          {/* Inline person creation */}
          {inlineCreate.open && (
            <InlineCreatePerson
              initialName={inlineCreate.initialName}
              onCreated={handlePersonCreated}
              onCancel={() =>
                setInlineCreate({ open: false, initialName: "", pendingCompType: null })
              }
            />
          )}

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
              {/* Category searchable combobox */}
              <FormField
                control={form.control}
                name="managerialCategoryId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Categoria Gerencial</FormLabel>
                    <FormControl>
                      <CategoryCombobox
                        value={field.value || null}
                        onChange={(id) => field.onChange(id)}
                        categories={categories ?? []}
                        categoryPaths={categoryPaths}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* People dimension — shown for people/distribution categories */}
              {showPeopleFields && (
                <div className="border rounded-md p-4 space-y-4 bg-blue-50/40 border-blue-200/60">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-blue-700 uppercase tracking-wider flex items-center gap-1.5">
                      <User className="h-3.5 w-3.5" />
                      Dimensão Pessoa
                    </p>
                    {!inlineCreate.open && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 text-xs text-blue-700 hover:bg-blue-100 gap-1"
                        onClick={() =>
                          setInlineCreate({
                            open: true,
                            initialName: "",
                            pendingCompType: null,
                          })
                        }
                      >
                        <UserPlus className="h-3 w-3" />
                        Nova pessoa
                      </Button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <FormField
                      control={form.control}
                      name="personId"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Pessoa relacionada</FormLabel>
                          <Select
                            onValueChange={(v) =>
                              field.onChange(v && v !== "none" ? parseInt(v) : null)
                            }
                            value={field.value ? String(field.value) : "none"}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue placeholder="Nenhuma pessoa" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="none">Nenhuma pessoa</SelectItem>
                              {(people ?? []).map((p) => (
                                <SelectItem key={p.id} value={String(p.id)}>
                                  {p.name}
                                  <span className="text-muted-foreground text-xs ml-1">
                                    {p.type === "partner" ? "(Sócio)" : p.type === "employee" ? "(Func.)" : "(Outro)"}
                                  </span>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="compensationType"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Tipo de Remuneração</FormLabel>
                          <Select
                            onValueChange={(v) =>
                              field.onChange(
                                v && v !== "none" ? (v as CompensationType) : null,
                              )
                            }
                            value={field.value ?? "none"}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue placeholder="Não especificado" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="none">Não especificado</SelectItem>
                              {compensationTypeValues.map((v) => (
                                <SelectItem key={v} value={v}>
                                  {COMPENSATION_TYPE_LABELS[v] ?? v}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </FormItem>
                      )}
                    />
                  </div>
                </div>
              )}

              {/* Validity period */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-3">
                  <h4 className="text-sm font-medium">Vigência Inicial</h4>
                  <div className="flex gap-2">
                    <FormField
                      control={form.control}
                      name="validFromMonth"
                      render={({ field }) => (
                        <FormItem className="flex-1">
                          <Select
                            onValueChange={field.onChange}
                            value={String(field.value)}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {Array.from({ length: 12 }).map((_, i) => (
                                <SelectItem key={i + 1} value={String(i + 1)}>
                                  {String(i + 1).padStart(2, "0")}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="validFromYear"
                      render={({ field }) => (
                        <FormItem className="flex-1">
                          <FormControl>
                            <Input type="number" {...field} />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                  </div>
                </div>
                <div className="space-y-3">
                  <h4 className="text-sm font-medium">
                    Vigência Final{" "}
                    <span className="font-normal text-xs text-muted-foreground">(Opcional)</span>
                  </h4>
                  <div className="flex gap-2">
                    <FormField
                      control={form.control}
                      name="validToMonth"
                      render={({ field }) => (
                        <FormItem className="flex-1">
                          <Select
                            onValueChange={(v) =>
                              field.onChange(v === "none" ? null : parseInt(v))
                            }
                            value={field.value ? String(field.value) : "none"}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue placeholder="Mês" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="none">—</SelectItem>
                              {Array.from({ length: 12 }).map((_, i) => (
                                <SelectItem key={i + 1} value={String(i + 1)}>
                                  {String(i + 1).padStart(2, "0")}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="validToYear"
                      render={({ field }) => (
                        <FormItem className="flex-1">
                          <FormControl>
                            <Input
                              type="number"
                              placeholder="Ano"
                              value={field.value || ""}
                              onChange={(e) =>
                                field.onChange(
                                  e.target.value ? parseInt(e.target.value) : null,
                                )
                              }
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                  </div>
                </div>
              </div>

              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Notas (Opcional)</FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder="Detalhes sobre este mapeamento..."
                        className="resize-none"
                        {...field}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              <DialogFooter>
                <Button type="button" variant="outline" onClick={closeDialog}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={bulkUpsert.isPending}>
                  {bulkUpsert.isPending ? "Salvando..." : "Confirmar Mapeamento"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Warning: person detected but not selected */}
      <AlertDialog
        open={!!pendingSubmit}
        onOpenChange={(v) => { if (!v) setPendingSubmit(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Pessoa não selecionada
            </AlertDialogTitle>
            <AlertDialogDescription>
              Esta categoria parece estar vinculada a uma pessoa específica (o nome aparece
              no título). Deseja salvar o mapeamento sem vincular uma pessoa?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setPendingSubmit(null)}>
              Voltar e selecionar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (pendingSubmit) await proceedWithSave(pendingSubmit);
                setPendingSubmit(null);
              }}
            >
              Salvar assim mesmo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
