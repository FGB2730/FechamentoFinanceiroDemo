import { useEffect } from "react";
import { useLocation } from "wouter";
import { useGetMe } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";

export function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { data: user, isLoading } = useGetMe();
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  useEffect(() => {
    if (isLoading) return;
    if (user && user.role !== "admin") {
      toast({
        title: "Acesso restrito a administradores.",
        variant: "destructive",
      });
      setLocation("/");
    }
  }, [user, isLoading, setLocation, toast]);

  if (isLoading) return null;
  if (!user || user.role !== "admin") return null;
  return <>{children}</>;
}
