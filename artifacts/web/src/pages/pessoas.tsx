import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Plus, Pencil, UserCheck, UserX, AlertTriangle, Merge, Trash2, BanIcon } from "lucide-react";
import {
  useListPeopleEntities,
  useCreatePeopleEntity,
  usePatchPeopleEntity,
  useDeletePeopleEntity,
  useMergePeopleEntities,
  useListPeopleEntityDuplicates,
  getListPeopleEntitiesQueryKey,
  getListPeopleEntityDuplicatesQueryKey,
} from "@workspace/api-client-react";
import type { PeopleEntity } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
import { useToast } from "@/hooks/use-toast";
import { useGetMe } from "@workspace/api-client-react";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const TYPE_LABELS: Record<string, string> = {
  employee: "Funcionário",
  partner: "Sócio",
  other: "Outro",
};

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const personSchema = z.object({
  name: z.string().min(1, "Nome obrigatório").max(200),
  type: z.enum(["employee", "partner", "other"]),
  activeFromYear: z.coerce.number().min(2000).max(2100),
  activeFromMonth: z.coerce.number().min(1).max(12),
  activeToYear: z.coerce.number().nullable().optional(),
  activeToMonth: z.coerce.number().nullable().optional(),
  notes: z.string().optional(),
});
type PersonFormValues = z.infer<typeof personSchema>;

const inativarSchema = z.object({
  activeToYear: z.coerce.number().min(2000).max(2100),
  activeToMonth: z.coerce.number().min(1).max(12),
});
type InativarValues = z.infer<typeof inativarSchema>;

// ---------------------------------------------------------------------------
// Create / Edit dialog
// ---------------------------------------------------------------------------

interface PersonDialogProps {
  open: boolean;
  onClose: () => void;
  existing?: PeopleEntity;
}

function PersonDialog({ open, onClose, existing }: PersonDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const createMutation = useCreatePeopleEntity();
  const patchMutation = usePatchPeopleEntity();

  const form = useForm<PersonFormValues>({
    resolver: zodResolver(personSchema as any),
    defaultValues: {
      name: existing?.name ?? "",
      type: (existing?.type as "employee" | "partner" | "other") ?? "employee",
      activeFromYear: existing?.activeFromYear ?? 2025,
      activeFromMonth: existing?.activeFromMonth ?? 1,
      activeToYear: existing?.activeToYear ?? null,
      activeToMonth: existing?.activeToMonth ?? null,
      notes: existing?.notes ?? "",
    },
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: getListPeopleEntitiesQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListPeopleEntityDuplicatesQueryKey() });
  };

  const onSubmit = async (values: PersonFormValues) => {
    try {
      if (existing) {
        await patchMutation.mutateAsync({
          id: existing.id,
          data: {
            name: values.name,
            type: values.type,
            activeToYear: values.activeToYear || null,
            activeToMonth: values.activeToMonth || null,
            notes: values.notes || null,
          },
        });
        toast({ title: "Pessoa atualizada com sucesso." });
      } else {
        await createMutation.mutateAsync({
          data: {
            name: values.name,
            type: values.type,
            activeFromYear: values.activeFromYear,
            activeFromMonth: values.activeFromMonth,
            notes: values.notes || null,
          },
        });
        toast({ title: "Pessoa criada com sucesso." });
      }
      invalidate();
      onClose();
    } catch (err: any) {
      const body = err?.response?.data ?? err?.body;
      if (body?.existingPerson) {
        toast({
          variant: "destructive",
          title: "Nome similar já existe",
          description: `Já existe a pessoa "${body.existingPerson.name}" com nome similar. Use Mesclar se for duplicado.`,
        });
        return;
      }
      toast({ variant: "destructive", title: "Erro ao salvar pessoa." });
    }
  };

  const isPending = createMutation.isPending || patchMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{existing ? "Editar Pessoa" : "Nova Pessoa"}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Nome</FormLabel>
                  <FormControl>
                    <Input placeholder="Ex: Davi" autoFocus {...field} />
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
                  <FormLabel>Tipo</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger>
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
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm font-medium mb-2">Ativo desde</p>
                <div className="flex gap-2">
                  <FormField
                    control={form.control}
                    name="activeFromMonth"
                    render={({ field }) => (
                      <FormItem className="flex-1">
                        <Select onValueChange={field.onChange} value={String(field.value)}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Mês" />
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
                        <FormControl>
                          <Input type="number" disabled={!!existing} {...field} />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </div>
              </div>
              <div>
                <p className="text-sm font-medium mb-2">
                  Ativo até{" "}
                  <span className="font-normal text-muted-foreground text-xs">(Opcional)</span>
                </p>
                <div className="flex gap-2">
                  <FormField
                    control={form.control}
                    name="activeToMonth"
                    render={({ field }) => (
                      <FormItem className="flex-1">
                        <Select
                          onValueChange={(v) => field.onChange(v === "none" ? null : parseInt(v))}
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
                    name="activeToYear"
                    render={({ field }) => (
                      <FormItem className="flex-1">
                        <FormControl>
                          <Input
                            type="number"
                            placeholder="Ano"
                            value={field.value ?? ""}
                            onChange={(e) =>
                              field.onChange(e.target.value ? parseInt(e.target.value) : null)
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
                      placeholder="Cargo, observações..."
                      className="resize-none"
                      rows={2}
                      {...field}
                    />
                  </FormControl>
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Salvando..." : existing ? "Salvar alterações" : "Criar pessoa"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Inativar dialog (simpler — just asks for activeToYear/Month)
// ---------------------------------------------------------------------------

interface InativarDialogProps {
  open: boolean;
  person: PeopleEntity | null;
  onClose: () => void;
}

function InativarDialog({ open, person, onClose }: InativarDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const patchMutation = usePatchPeopleEntity();

  const form = useForm<InativarValues>({
    resolver: zodResolver(inativarSchema as any),
    defaultValues: { activeToYear: new Date().getFullYear(), activeToMonth: new Date().getMonth() + 1 },
  });

  const onSubmit = async (values: InativarValues) => {
    if (!person) return;
    try {
      await patchMutation.mutateAsync({
        id: person.id,
        data: { activeToYear: values.activeToYear, activeToMonth: values.activeToMonth },
      });
      toast({ title: `${person.name} inativado(a) com sucesso.` });
      queryClient.invalidateQueries({ queryKey: getListPeopleEntitiesQueryKey() });
      onClose();
    } catch {
      toast({ variant: "destructive", title: "Erro ao inativar pessoa." });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BanIcon className="h-5 w-5 text-amber-500" />
            Inativar {person?.name}
          </DialogTitle>
          <DialogDescription>
            A pessoa será marcada como inativa a partir do período indicado. O histórico de
            mapeamentos é preservado.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <p className="text-sm font-medium">Ativo até:</p>
            <div className="flex gap-3">
              <FormField
                control={form.control}
                name="activeToMonth"
                render={({ field }) => (
                  <FormItem className="flex-1">
                    <FormLabel className="text-xs text-muted-foreground">Mês</FormLabel>
                    <Select onValueChange={field.onChange} value={String(field.value)}>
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
                name="activeToYear"
                render={({ field }) => (
                  <FormItem className="flex-1">
                    <FormLabel className="text-xs text-muted-foreground">Ano</FormLabel>
                    <FormControl>
                      <Input type="number" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={patchMutation.isPending}
              >
                {patchMutation.isPending ? "Inativando..." : "Confirmar inativação"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Mesclar (merge) dialog
// ---------------------------------------------------------------------------

interface MesclarDialogProps {
  open: boolean;
  duplicate: PeopleEntity | null;
  allPeople: PeopleEntity[];
  onClose: () => void;
}

function MesclarDialog({ open, duplicate, allPeople, onClose }: MesclarDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const mergeMutation = useMergePeopleEntities();
  const [canonicalId, setCanonicalId] = useState<string>("");

  const candidates = allPeople.filter((p) => p.id !== duplicate?.id);
  const selectedCanonical = candidates.find((p) => p.id === parseInt(canonicalId));

  const handleMerge = async () => {
    if (!duplicate || !canonicalId) return;
    try {
      const result = await mergeMutation.mutateAsync({
        data: { canonicalId: parseInt(canonicalId), duplicateId: duplicate.id },
      });
      toast({
        title: "Mesclagem concluída",
        description: `${result.transferredCount} mapeamento(s) transferido(s) para "${result.canonical.name}". O registro "${duplicate.name}" foi removido.`,
      });
      queryClient.invalidateQueries({ queryKey: getListPeopleEntitiesQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListPeopleEntityDuplicatesQueryKey() });
      onClose();
    } catch {
      toast({ variant: "destructive", title: "Erro ao mesclar pessoas." });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) {
          setCanonicalId("");
          onClose();
        }
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Merge className="h-5 w-5 text-blue-500" />
            Mesclar cadastros
          </DialogTitle>
          <DialogDescription>
            Selecione o cadastro correto (canônico) para manter. Os mapeamentos de{" "}
            <strong>{duplicate?.name}</strong> serão transferidos para o cadastro selecionado,
            e o duplicado será removido.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="bg-muted/40 rounded-md p-3 border">
            <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider mb-1">
              Cadastro a remover (duplicado)
            </p>
            <p className="font-medium">{duplicate?.name}</p>
            <p className="text-xs text-muted-foreground">
              {TYPE_LABELS[duplicate?.type ?? ""] ?? duplicate?.type} · criado em id#{duplicate?.id}
            </p>
          </div>

          <div>
            <p className="text-sm font-medium mb-2">Manter este cadastro (canônico):</p>
            <Select onValueChange={setCanonicalId} value={canonicalId}>
              <SelectTrigger>
                <SelectValue placeholder="Selecione a pessoa para manter..." />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {p.name}{" "}
                    <span className="text-muted-foreground text-xs ml-1">
                      ({TYPE_LABELS[p.type] ?? p.type} · id#{p.id})
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {selectedCanonical && (
            <div className="bg-blue-50 border border-blue-200 rounded-md p-3 text-sm text-blue-800">
              <p>
                Esta ação irá transferir os vínculos de mapeamento de{" "}
                <strong>{duplicate?.name}</strong> para <strong>{selectedCanonical.name}</strong> e
                remover o cadastro duplicado. O histórico financeiro será preservado.
              </p>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setCanonicalId("");
              onClose();
            }}
          >
            Cancelar
          </Button>
          <Button
            onClick={handleMerge}
            disabled={!canonicalId || mergeMutation.isPending}
          >
            {mergeMutation.isPending ? "Mesclando..." : "Confirmar mesclagem"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function Pessoas() {
  const { data: user } = useGetMe();
  const { data: people, isLoading } = useListPeopleEntities();
  const { data: duplicateGroups } = useListPeopleEntityDuplicates();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const deleteMutation = useDeletePeopleEntity();

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "employee" | "partner" | "other" | "duplicates">("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<PeopleEntity | null>(null);
  const [inativarTarget, setInativarTarget] = useState<PeopleEntity | null>(null);
  const [excluirTarget, setExcluirTarget] = useState<PeopleEntity | null>(null);
  const [mesclarTarget, setMesclarTarget] = useState<PeopleEntity | null>(null);

  // Delete confirm dialog — shows blocking message if person has mappings
  const [deleteBlocked, setDeleteBlocked] = useState<{ person: PeopleEntity; mappingCount: number } | null>(null);

  if (user?.role !== "admin") {
    return (
      <div className="p-8 max-w-5xl mx-auto w-full">
        <div className="bg-destructive/10 text-destructive p-6 rounded-lg border border-destructive/20 text-center">
          <h2 className="text-lg font-medium">Acesso restrito a administradores</h2>
        </div>
      </div>
    );
  }

  const duplicatePersonIds = new Set(
    (duplicateGroups ?? []).flatMap((g) => g.people.map((p: any) => p.id)),
  );

  const filtered = (people ?? []).filter((p) => {
    const matchesSearch = p.name.toLowerCase().includes(search.toLowerCase());
    const matchesType =
      typeFilter === "all"
        ? true
        : typeFilter === "duplicates"
        ? duplicatePersonIds.has(p.id)
        : p.type === typeFilter;
    return matchesSearch && matchesType;
  });

  const isActive = (p: PeopleEntity) => {
    if (!p.activeToYear) return true;
    const now = new Date();
    const toDate = new Date(p.activeToYear, (p.activeToMonth ?? 12) - 1, 1);
    return toDate >= now;
  };

  const counts = {
    total: (people ?? []).length,
    active: (people ?? []).filter(isActive).length,
    partners: (people ?? []).filter((p) => p.type === "partner").length,
    employees: (people ?? []).filter((p) => p.type === "employee").length,
  };

  const handleDelete = async (p: PeopleEntity) => {
    try {
      await deleteMutation.mutateAsync({ id: p.id });
      toast({ title: `"${p.name}" excluído com sucesso.` });
      queryClient.invalidateQueries({ queryKey: getListPeopleEntitiesQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListPeopleEntityDuplicatesQueryKey() });
      setExcluirTarget(null);
    } catch (err: any) {
      const body = err?.response?.data ?? err?.body;
      if (body?.mappingCount && body.mappingCount > 0) {
        setExcluirTarget(null);
        setDeleteBlocked({ person: p, mappingCount: body.mappingCount });
        return;
      }
      toast({ variant: "destructive", title: "Erro ao excluir pessoa." });
    }
  };

  return (
    <div className="p-6 md:p-8 max-w-[1200px] mx-auto w-full space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Gestão de Pessoas</h1>
          <p className="text-muted-foreground mt-1">
            Cadastre, edite, inative, mescle ou exclua as pessoas do painel.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)} className="shrink-0">
          <Plus className="h-4 w-4 mr-2" />
          Nova Pessoa
        </Button>
      </div>

      {/* Duplicates banner */}
      {(duplicateGroups ?? []).length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-amber-500 mt-0.5 shrink-0" />
          <div className="flex-1">
            <p className="font-medium text-amber-800">
              {duplicateGroups!.length} grupo(s) de possíveis duplicados detectados
            </p>
            <p className="text-sm text-amber-700 mt-0.5">
              {duplicateGroups!.map((g: any) => g.people.map((p: any) => p.name).join(" / ")).join(" · ")}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="border-amber-300 text-amber-800 hover:bg-amber-100 shrink-0"
            onClick={() => setTypeFilter("duplicates")}
          >
            Ver duplicados
          </Button>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Total", value: counts.total },
          { label: "Ativos", value: counts.active },
          { label: "Funcionários", value: counts.employees },
          { label: "Sócios", value: counts.partners },
        ].map((stat) => (
          <div key={stat.label} className="bg-card border rounded-lg p-4 shadow-sm">
            <p className="text-sm text-muted-foreground">{stat.label}</p>
            <p className="text-2xl font-semibold mt-0.5">{stat.value}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 flex-wrap">
        <Input
          type="search"
          placeholder="Buscar por nome..."
          className="max-w-xs"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="flex items-center gap-1 bg-muted rounded-md p-1">
          {(["all", "employee", "partner", "other", "duplicates"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTypeFilter(t)}
              className={`px-3 py-1 rounded text-sm transition-colors ${
                typeFilter === t
                  ? "bg-background shadow text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t === "all"
                ? "Todos"
                : t === "employee"
                ? "Funcionários"
                : t === "partner"
                ? "Sócios"
                : t === "other"
                ? "Outros"
                : `Duplicados${duplicatePersonIds.size ? ` (${duplicatePersonIds.size})` : ""}`}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-card rounded-lg border shadow-sm overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nome</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead>Ativo desde</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Ações</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i}>
                  {Array.from({ length: 5 }).map((_, j) => (
                    <TableCell key={j}>
                      <Skeleton className="h-5 w-full" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                  Nenhuma pessoa encontrada.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((p) => {
                const active = isActive(p);
                const isDuplicate = duplicatePersonIds.has(p.id);
                return (
                  <TableRow key={p.id} className={!active ? "opacity-60" : ""}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{p.name}</span>
                        {isDuplicate && (
                          <Badge className="text-[10px] bg-amber-100 text-amber-800 border-transparent">
                            duplicado
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">
                        {TYPE_LABELS[p.type] ?? p.type}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {String(p.activeFromMonth).padStart(2, "0")}/{p.activeFromYear}
                      {p.activeToYear && (
                        <span className="ml-2 text-xs">
                          → {String(p.activeToMonth ?? 12).padStart(2, "0")}/{p.activeToYear}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {active ? (
                        <Badge className="bg-green-100 text-green-800 border-transparent hover:bg-green-100/80 gap-1">
                          <UserCheck className="h-3 w-3" />
                          Ativo
                        </Badge>
                      ) : (
                        <Badge
                          variant="secondary"
                          className="bg-zinc-100 text-zinc-600 border-transparent gap-1"
                        >
                          <UserX className="h-3 w-3" />
                          Inativo
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => setEditTarget(p)}
                          title="Editar"
                        >
                          <Pencil className="h-3.5 w-3.5 mr-1" />
                          Editar
                        </Button>
                        {active && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs text-amber-700 hover:text-amber-800 hover:bg-amber-50"
                            onClick={() => setInativarTarget(p)}
                            title="Inativar"
                          >
                            <BanIcon className="h-3.5 w-3.5 mr-1" />
                            Inativar
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-blue-700 hover:text-blue-800 hover:bg-blue-50"
                          onClick={() => setMesclarTarget(p)}
                          title="Mesclar"
                        >
                          <Merge className="h-3.5 w-3.5 mr-1" />
                          Mesclar
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
                          onClick={() => setExcluirTarget(p)}
                          title="Excluir"
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-1" />
                          Excluir
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Create dialog */}
      <PersonDialog open={createOpen} onClose={() => setCreateOpen(false)} />

      {/* Edit dialog */}
      {editTarget && (
        <PersonDialog open onClose={() => setEditTarget(null)} existing={editTarget} />
      )}

      {/* Inativar dialog */}
      <InativarDialog
        open={!!inativarTarget}
        person={inativarTarget}
        onClose={() => setInativarTarget(null)}
      />

      {/* Mesclar dialog */}
      <MesclarDialog
        open={!!mesclarTarget}
        duplicate={mesclarTarget}
        allPeople={people ?? []}
        onClose={() => setMesclarTarget(null)}
      />

      {/* Excluir confirm */}
      <AlertDialog open={!!excluirTarget} onOpenChange={(v) => { if (!v) setExcluirTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Trash2 className="h-5 w-5 text-destructive" />
              Excluir {excluirTarget?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja excluir esta pessoa? Esta ação deve ser usada apenas para
              cadastros criados por engano. Se a pessoa possuir mapeamentos vinculados, a exclusão
              será bloqueada automaticamente.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => excluirTarget && handleDelete(excluirTarget)}
              className="bg-destructive hover:bg-destructive/90"
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete blocked dialog */}
      <AlertDialog
        open={!!deleteBlocked}
        onOpenChange={(v) => { if (!v) setDeleteBlocked(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Exclusão bloqueada
            </AlertDialogTitle>
            <AlertDialogDescription>
              <strong>{deleteBlocked?.person.name}</strong> possui{" "}
              <strong>{deleteBlocked?.mappingCount}</strong>{" "}
              {deleteBlocked?.mappingCount === 1 ? "mapeamento vinculado" : "mapeamentos vinculados"}.
              Para remover, use <strong>Mesclar</strong> (transfere os mapeamentos para outro
              cadastro) ou <strong>Inativar</strong> (mantém o histórico sem aparecer em novos
              mapeamentos).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Fechar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleteBlocked) {
                  setMesclarTarget(deleteBlocked.person);
                  setDeleteBlocked(null);
                }
              }}
            >
              Ir para Mesclar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
