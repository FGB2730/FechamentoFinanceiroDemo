import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useLogin, getGetMeQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Info, Loader2 } from "lucide-react";

const loginSchema = z.object({
  email: z.string().email("E-mail inválido"),
  password: z.string().min(1, "A senha é obrigatória"),
});

type LoginFormValues = z.infer<typeof loginSchema>;

const DEMO_ACCOUNTS = [
  {
    label: "Administrador (demo-admin)",
    email: "demo-admin@atlas-exemplo.com.br",
    password: "demo1234",
    description: "Acesso completo: importações, mapeamento, saldos e fechamento.",
  },
  {
    label: "Visualização (demo-socio)",
    email: "demo-socio@atlas-exemplo.com.br",
    password: "demo1234",
    description: "Somente leitura dos meses publicados no painel executivo.",
  },
] as const;

export default function Login() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [isLoading, setIsLoading] = useState(false);

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema as any),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const loginMutation = useLogin();

  const fillCredentials = (email: string, password: string) => {
    form.setValue("email", email, { shouldValidate: true });
    form.setValue("password", password, { shouldValidate: true });
  };

  const onSubmit = async (values: LoginFormValues) => {
    setIsLoading(true);
    try {
      await loginMutation.mutateAsync({ data: values });
      await queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() });
      setLocation("/");
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erro ao entrar",
        description: error?.data?.error || error?.message || "Credenciais inválidas. Tente novamente.",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center bg-background relative overflow-hidden py-8">
      {/* Background decorative elements */}
      <div className="absolute top-0 left-0 w-full h-[40vh] bg-sidebar -z-10 skew-y-3 transform origin-top-left border-b-4 border-primary"></div>

      <div className="w-full max-w-md px-6 z-10 flex flex-col items-center">
        <img
          src={`${import.meta.env.BASE_URL}logo-dark.svg`}
          alt="Fechamento Financeiro — Atlas Serviços Técnicos"
          className="h-14 object-contain mb-6"
        />

        <Card className="w-full shadow-xl border-border/50 bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80">
          <CardHeader className="space-y-2 text-center pb-4">
            <div className="inline-flex items-center justify-center gap-1.5 mx-auto rounded-full bg-amber-100 text-amber-900 px-3 py-1 text-xs font-medium border border-amber-200">
              <Info className="h-3.5 w-3.5" />
              Demo com dados fictícios
            </div>
            <CardTitle className="text-2xl font-bold tracking-tight">Fechamento Financeiro</CardTitle>
            <CardDescription className="text-sm">
              Atlas Serviços Técnicos Ltda — entre com uma das contas de demonstração abaixo.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">E-mail corporativo</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="nome@atlas-exemplo.com.br"
                  {...form.register("email")}
                  className={form.formState.errors.email ? "border-destructive" : ""}
                />
                {form.formState.errors.email && (
                  <p className="text-sm text-destructive">{form.formState.errors.email.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Senha</Label>
                </div>
                <Input
                  id="password"
                  type="password"
                  {...form.register("password")}
                  className={form.formState.errors.password ? "border-destructive" : ""}
                />
                {form.formState.errors.password && (
                  <p className="text-sm text-destructive">{form.formState.errors.password.message}</p>
                )}
              </div>
              <Button type="submit" className="w-full text-primary-foreground font-medium" disabled={isLoading}>
                {isLoading ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Entrando...
                  </>
                ) : (
                  "Entrar"
                )}
              </Button>
            </form>

            <div className="rounded-lg border border-border bg-muted/40 p-3.5 space-y-2.5 text-xs">
              <p className="font-semibold text-foreground">Credenciais de demonstração</p>
              {DEMO_ACCOUNTS.map((acc) => (
                <div
                  key={acc.email}
                  className="flex items-start justify-between gap-2 rounded-md border border-border/60 bg-background/80 p-2.5"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{acc.label}</p>
                    <p className="text-muted-foreground">
                      E-mail: <span className="font-mono text-foreground">{acc.email}</span>
                    </p>
                    <p className="text-muted-foreground">
                      Senha: <span className="font-mono text-foreground">{acc.password}</span>
                    </p>
                    <p className="text-muted-foreground mt-0.5">{acc.description}</p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0 h-7 text-xs"
                    onClick={() => fillCredentials(acc.email, acc.password)}
                  >
                    Usar
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
          <CardFooter className="flex justify-center border-t pt-4 text-xs text-muted-foreground">
            Ambiente público de demonstração · Atlas Serviços Técnicos Ltda
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
