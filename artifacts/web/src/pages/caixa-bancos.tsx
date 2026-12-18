import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Landmark, Wallet, Plus, Pencil, Save, Info } from "lucide-react";
import {
  useGetMe,
  listCashAccounts,
  getCashBalances,
  putCashBalances,
  createCashAccount,
  patchCashAccount,
  getListCashAccountsQueryKey,
  getGetCashBalancesQueryKey,
  getGetReconciliationQueryKey,
  type CashAccount,
  type CashAccountKind,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { formatBRL, formatYearMonthPt } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { usePeriod } from "@/contexts/period-context";

const today = new Date();

export default function CaixaBancos() {
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";
  const { toast } = useToast();
  const qc = useQueryClient();

  // Single period control — global, session-persistent
  const { period } = usePeriod();
  const year = period.year;
  const month = period.month;

  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [editing, setEditing] = useState<CashAccount | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const accountsQuery = useQuery({
    queryKey: getListCashAccountsQueryKey(),
    queryFn: () => listCashAccounts(),
  });

  const balancesQuery = useQuery({
    queryKey: getGetCashBalancesQueryKey(year, month),
    queryFn: () => getCashBalances(year, month),
  });

  const saveBalances = useMutation({
    mutationFn: async () => {
      const balances = Object.entries(drafts)
        .filter(([, v]) => v !== "")
        .map(([id, v]) => ({ cashAccountId: Number(id), balance: v.replace(",", ".") }));
      if (balances.length === 0) return { year, month, upserted: 0 };
      return await putCashBalances(year, month, { balances });
    },
    onSuccess: () => {
      toast({ title: "Saldos salvos", description: `${formatYearMonthPt(year, month)} atualizado.` });
      setDrafts({});
      qc.invalidateQueries({ queryKey: getGetCashBalancesQueryKey(year, month) });
      qc.invalidateQueries({ queryKey: getGetReconciliationQueryKey(year, month) });
    },
    onError: (e: Error) => toast({ variant: "destructive", title: "Erro ao salvar saldos", description: e.message }),
  });

  const rows = balancesQuery.data?.rows ?? [];
  const cashflowSum = useMemo(() => {
    let s = 0;
    for (const r of rows) {
      if (!r.includedInCashflowTotal) continue;
      const draft = drafts[r.cashAccountId];
      const val = draft != null && draft !== "" ? Number(draft.replace(",", ".")) : Number(r.balance ?? 0);
      if (Number.isFinite(val)) s += val;
    }
    return s;
  }, [rows, drafts]);

  return (
    <div className="flex flex-col gap-6 p-8 max-w-6xl mx-auto w-full">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Caixa & Bancos</h1>
          <p className="text-muted-foreground mt-1">
            Cadastro de contas correntes e caixa, com lançamento mensal do saldo.
          </p>
        </div>
        {/* Period controlled exclusively by the global PeriodSelector in the header */}
      </div>

      <Alert>
        <Info className="h-4 w-4" />
        <AlertTitle>Qual saldo informar?</AlertTitle>
        <AlertDescription>
          Para cada conta bancária, copie o <strong>saldo final do extrato do último dia útil do mês</strong>{" "}
          ({formatYearMonthPt(year, month)}). Para caixa físico, informe o saldo conferido na contagem de fechamento.
          Apenas contas marcadas como <em>"Inclui no total"</em> são comparadas com o fluxo de caixa.
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Saldos de {formatYearMonthPt(year, month)}</CardTitle>
            <CardDescription>
              Apenas contas ativas no período. Total para reconciliação:{" "}
              <strong className="text-foreground">{formatBRL(cashflowSum)}</strong>
            </CardDescription>
          </div>
          {isAdmin && (
            <Button onClick={() => saveBalances.mutate()} disabled={saveBalances.isPending || Object.keys(drafts).length === 0} data-testid="save-balances">
              <Save className="w-4 h-4 mr-2" /> Salvar saldos
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {balancesQuery.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : rows.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <Wallet className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p>Nenhuma conta ativa em {formatYearMonthPt(year, month)}.</p>
              {isAdmin && <p className="text-sm mt-1">Cadastre uma conta abaixo para começar.</p>}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Conta</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Inclui no total</TableHead>
                  <TableHead className="text-right">Saldo (R$)</TableHead>
                  <TableHead>Última atualização</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.cashAccountId} data-testid={`balance-row-${r.cashAccountId}`}>
                    <TableCell className="font-medium">{r.accountName}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{r.kind === "bank" ? "Banco" : "Caixa"}</Badge>
                    </TableCell>
                    <TableCell>
                      {r.includedInCashflowTotal ? (
                        <Badge className="bg-secondary/15 text-secondary border-secondary/30">Sim</Badge>
                      ) : (
                        <Badge variant="outline" className="text-muted-foreground">Não</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {isAdmin ? (
                        <Input
                          type="text"
                          inputMode="decimal"
                          className="text-right w-36 ml-auto"
                          placeholder={r.balance ?? "0,00"}
                          defaultValue={r.balance ?? ""}
                          onChange={(e) => setDrafts((d) => ({ ...d, [r.cashAccountId]: e.target.value }))}
                          data-testid={`balance-input-${r.cashAccountId}`}
                        />
                      ) : (
                        <span className="font-mono">{r.balance ? formatBRL(r.balance) : "—"}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {r.enteredAt ? `${new Date(r.enteredAt).toLocaleString("pt-BR")} por ${r.enteredByName ?? "—"}` : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Cadastro de contas</CardTitle>
            <CardDescription>Bancos e caixa físico, com período de vigência.</CardDescription>
          </div>
          {isAdmin && (
            <Button variant="outline" onClick={() => setShowCreate(true)} data-testid="add-account">
              <Plus className="w-4 h-4 mr-2" /> Nova conta
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {accountsQuery.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : !accountsQuery.data || accountsQuery.data.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Landmark className="w-10 h-10 mx-auto mb-2 opacity-30" />
              <p>Nenhuma conta cadastrada.</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Vigência</TableHead>
                  <TableHead>Inclui no total</TableHead>
                  {isAdmin && <TableHead></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {accountsQuery.data.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-medium">{a.name}</TableCell>
                    <TableCell>{a.kind === "bank" ? "Banco" : "Caixa"}</TableCell>
                    <TableCell className="text-sm">
                      {String(a.activeFromMonth).padStart(2, "0")}/{a.activeFromYear} —{" "}
                      {a.activeToYear ? `${String(a.activeToMonth).padStart(2, "0")}/${a.activeToYear}` : "ativa"}
                    </TableCell>
                    <TableCell>{a.includedInCashflowTotal ? "Sim" : "Não"}</TableCell>
                    {isAdmin && (
                      <TableCell className="text-right">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(a)} data-testid={`edit-account-${a.id}`}>
                          <Pencil className="w-4 h-4" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AccountDialog
        open={showCreate || editing != null}
        onOpenChange={(o) => { if (!o) { setShowCreate(false); setEditing(null); } }}
        account={editing}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: getListCashAccountsQueryKey() });
          qc.invalidateQueries({ queryKey: ["/api/cash-balances"] });
        }}
      />
    </div>
  );
}

function AccountDialog({
  open, onOpenChange, account, onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  account: CashAccount | null;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const editing = account != null;
  const [form, setForm] = useState<{
    name: string; kind: CashAccountKind; includedInCashflowTotal: boolean;
    activeFromYear: number; activeFromMonth: number;
    activeToYear: number | null; activeToMonth: number | null;
    notes: string;
  }>(() => account ? {
    name: account.name, kind: account.kind,
    includedInCashflowTotal: account.includedInCashflowTotal,
    activeFromYear: account.activeFromYear, activeFromMonth: account.activeFromMonth,
    activeToYear: account.activeToYear, activeToMonth: account.activeToMonth,
    notes: account.notes ?? "",
  } : {
    name: "", kind: "bank", includedInCashflowTotal: true,
    activeFromYear: today.getFullYear(), activeFromMonth: today.getMonth() + 1,
    activeToYear: null, activeToMonth: null, notes: "",
  });

  // Reset form when account changes
  useMemo(() => {
    if (account) {
      setForm({
        name: account.name, kind: account.kind,
        includedInCashflowTotal: account.includedInCashflowTotal,
        activeFromYear: account.activeFromYear, activeFromMonth: account.activeFromMonth,
        activeToYear: account.activeToYear, activeToMonth: account.activeToMonth,
        notes: account.notes ?? "",
      });
    }
  }, [account]);

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name: form.name.trim(),
        kind: form.kind,
        includedInCashflowTotal: form.includedInCashflowTotal,
        activeFromYear: form.activeFromYear,
        activeFromMonth: form.activeFromMonth,
        activeToYear: form.activeToYear,
        activeToMonth: form.activeToMonth,
        notes: form.notes || null,
      };
      if (editing && account) {
        return await patchCashAccount(account.id, body);
      }
      return await createCashAccount(body);
    },
    onSuccess: () => {
      toast({ title: editing ? "Conta atualizada" : "Conta criada" });
      onOpenChange(false);
      onSaved();
    },
    onError: (e: Error) => toast({ variant: "destructive", title: "Erro", description: e.message }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "Editar conta" : "Nova conta"}</DialogTitle>
          <DialogDescription>Defina o período de vigência e se entra no total reconciliado.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div>
            <Label>Nome</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Banco Alfa — CC 12345-6" data-testid="account-name" />
          </div>
          <div>
            <Label>Tipo</Label>
            <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v as CashAccountKind })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="bank">Banco</SelectItem>
                <SelectItem value="cash">Caixa</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between">
            <Label>Inclui no total para reconciliação</Label>
            <Switch checked={form.includedInCashflowTotal} onCheckedChange={(v) => setForm({ ...form, includedInCashflowTotal: v })} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>Ativa de (mês/ano)</Label>
              <div className="flex gap-1">
                <Input type="number" min={1} max={12} value={form.activeFromMonth} onChange={(e) => setForm({ ...form, activeFromMonth: Number(e.target.value) || 1 })} className="w-16" />
                <Input type="number" min={2024} max={2030} value={form.activeFromYear} onChange={(e) => setForm({ ...form, activeFromYear: Number(e.target.value) || today.getFullYear() })} className="w-24" />
              </div>
            </div>
            <div>
              <Label>Ativa até (opcional)</Label>
              <div className="flex gap-1">
                <Input type="number" min={1} max={12} value={form.activeToMonth ?? ""} placeholder="—" onChange={(e) => setForm({ ...form, activeToMonth: e.target.value ? Number(e.target.value) : null })} className="w-16" />
                <Input type="number" min={2024} max={2030} value={form.activeToYear ?? ""} placeholder="—" onChange={(e) => setForm({ ...form, activeToYear: e.target.value ? Number(e.target.value) : null })} className="w-24" />
              </div>
            </div>
          </div>
          <div>
            <Label>Notas (opcional)</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !form.name.trim()} data-testid="save-account">
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
