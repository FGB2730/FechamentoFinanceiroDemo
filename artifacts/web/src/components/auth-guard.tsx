import { useEffect } from "react";
import { useLocation } from "wouter";
import { useGetMe, getGetMeQueryKey } from "@workspace/api-client-react";

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const [location, setLocation] = useLocation();
  const { data: user, isLoading, isError } = useGetMe({
    query: {
      retry: false,
      queryKey: getGetMeQueryKey(),
    },
  });

  useEffect(() => {
    if (!isLoading) {
      if (isError || !user) {
        if (location !== "/login") {
          setLocation("/login");
        }
      } else if (location === "/login") {
        setLocation("/");
      }
    }
  }, [user, isLoading, isError, location, setLocation]);

  if (isLoading) {
    return (
      <div className="min-h-screen w-full flex flex-col items-center justify-center bg-sidebar">
        <div className="animate-pulse flex flex-col items-center">
          <img
            src={`${import.meta.env.BASE_URL}logo-dark.svg`}
            alt="Fechamento Financeiro — Atlas"
            className="h-14 mb-8"
          />
          <div className="h-8 w-8 rounded-full border-4 border-primary border-t-transparent animate-spin"></div>
        </div>
      </div>
    );
  }

  // If we are on login page, let it render (it will redirect shortly due to the effect if authenticated)
  // If we are not on login page and not authenticated, return null while redirecting
  if (!user && location !== "/login") {
    return null;
  }

  return <>{children}</>;
}
