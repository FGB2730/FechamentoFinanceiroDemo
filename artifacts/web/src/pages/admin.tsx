import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
  getListUsersQueryKey,
  useCreateUser,
  useGetMe,
  useListUsers,
  useUpdateUserPassword,
} from "@workspace/api-client-react";
import type { UserSummary } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, UserPlus } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

const userSchema = z.object({
  name: z.string().trim().min(1, "Nome obrigatório").max(120),
  email: z.string().trim().email("E-mail inválido"),
  password: z.string().min(8, "A senha deve ter pelo menos 8 caracteres").max(200),
  role: z.enum(["admin", "viewer"]),
});

const passwordSchema = z
  .object({
    password: z.string().min(8, "A senha deve ter pelo menos 8 caracteres").max(200),
    confirmPassword: z.string().min(1, "Confirme a nova senha"),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: "As senhas não coincidem",
    path: ["confirmPassword"],
  });

type UserFormValues = z.infer<typeof userSchema>;
type PasswordFormValues = z.infer<typeof passwordSchema>;

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function CreateUserDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const createMutation = useCreateUser();
  const form = useForm<UserFormValues>({
    resolver: zodResolver(userSchema as any),
    defaultValues: {
      name: "",
      email: "",
      password: "",
      role: "viewer",
    },
  });

  useEffect(() => {
    if (!open) form.reset();
  }, [form, open]);

  const onSubmit = async (values: UserFormValues) => {
    try {
      await createMutation.mutateAsync({
        data: {
          name: values.name,
          email: values.email,
          password: values.password,
          role: values.role,
        },
      });
      await queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() });
      toast({
        title: "Usuário criado com sucesso",
        description: `${values.name} já pode acessar o sistema.`,
      });
      form.reset();
      onClose();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Não foi possível criar o usuário",
        description: getErrorMessage(error, "Revise os dados e tente novamente."),
      });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-primary" />
            Criar novo usuário
          </DialogTitle>
          <DialogDescription>
            Cadastre o nome, e-mail, senha inicial e o nível de acesso.
          </DialogDescription>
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
                    <Input placeholder="Nome completo" autoComplete="name" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>E-mail</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      placeholder="nome@empresa.com.br"
                      autoComplete="email"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Senha inicial</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      placeholder="Mínimo de 8 caracteres"
                      autoComplete="new-password"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Perfil de acesso</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="viewer">Visualizador</SelectItem>
                      <SelectItem value="admin">Administrador</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? "Criando..." : "Criar usuário"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function EditPasswordDialog({
  user,
  open,
  onClose,
}: {
  user: UserSummary | null;
  open: boolean;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const updateMutation = useUpdateUserPassword();
  const form = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema as any),
    defaultValues: { password: "", confirmPassword: "" },
  });

  useEffect(() => {
    if (open) form.reset({ password: "", confirmPassword: "" });
  }, [form, open, user?.id]);

  const onSubmit = async (values: PasswordFormValues) => {
    if (!user) return;

    try {
      await updateMutation.mutateAsync({
        id: user.id,
        data: { password: values.password },
      });
      await queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() });
      toast({
        title: "Senha atualizada",
        description: `A nova senha de ${user.name} foi salva.`,
      });
      form.reset();
      onClose();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Não foi possível atualizar a senha",
        description: getErrorMessage(error, "Tente novamente."),
      });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-primary" />
            Editar senha
          </DialogTitle>
          <DialogDescription>
            Defina uma nova senha para <strong>{user?.name}</strong>. A senha atual não é exibida.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Nova senha</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      placeholder="Mínimo de 8 caracteres"
                      autoComplete="new-password"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Confirmar nova senha</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      placeholder="Repita a nova senha"
                      autoComplete="new-password"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="submit" disabled={!user || updateMutation.isPending}>
                {updateMutation.isPending ? "Salvando..." : "Salvar nova senha"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

export default function Admin() {
  const { data: user } = useGetMe();
  const { data: users, isLoading } = useListUsers({
    query: {
      enabled: user?.role === "admin",
      queryKey: getListUsersQueryKey(),
    },
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [passwordTarget, setPasswordTarget] = useState<UserSummary | null>(null);

  if (user?.role !== "admin") {
    return (
      <div className="p-8 max-w-5xl mx-auto w-full">
        <div className="bg-destructive/10 text-destructive p-6 rounded-lg border border-destructive/20 text-center">
          <h2 className="text-lg font-medium">Acesso restrito a administradores</h2>
          <p className="text-sm mt-2 opacity-80">Você não tem permissão para acessar o painel de administração.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 p-8 max-w-5xl mx-auto w-full">
      <div>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">Administração</h1>
            <p className="text-muted-foreground mt-2 text-lg">
              Gerenciamento de usuários e acessos do sistema.
            </p>
          </div>
          <Button onClick={() => setCreateOpen(true)} className="sm:mt-1">
            <UserPlus className="h-4 w-4" />
            Novo usuário
          </Button>
        </div>
      </div>

      <Card className="mt-4 shadow-sm border-muted">
        <CardHeader>
          <CardTitle>Usuários do Sistema</CardTitle>
          <CardDescription>Lista de todos os usuários cadastrados e seus papéis.</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="h-40 flex items-center justify-center text-muted-foreground">
              Carregando usuários...
            </div>
          ) : (
            <div className="border rounded-md">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nome</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Papel</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Criado em</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users?.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell className="font-medium">{u.name}</TableCell>
                      <TableCell className="text-muted-foreground">{u.email}</TableCell>
                      <TableCell>
                        <Badge variant={u.role === "admin" ? "default" : "secondary"}>
                          {u.role === "admin" ? "Administrador" : "Visualizador"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={u.isActive ? "outline" : "destructive"} className={u.isActive ? "bg-green-100 text-green-800 hover:bg-green-100 border-transparent" : ""}>
                          {u.isActive ? "Ativo" : "Inativo"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {format(new Date(u.createdAt), "dd/MM/yyyy", { locale: ptBR })}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setPasswordTarget(u)}
                          aria-label={`Editar senha de ${u.name}`}
                        >
                          <KeyRound className="h-4 w-4" />
                          <span className="hidden lg:inline">Editar senha</span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {(!users || users.length === 0) && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-6 text-muted-foreground">
                        Nenhum usuário encontrado.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <CreateUserDialog open={createOpen} onClose={() => setCreateOpen(false)} />
      <EditPasswordDialog
        user={passwordTarget}
        open={passwordTarget !== null}
        onClose={() => setPasswordTarget(null)}
      />
    </div>
  );
}
