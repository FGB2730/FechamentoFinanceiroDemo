import { usePeriod } from "@/contexts/period-context";
import {
  useGetClosingStatus,
  useGetMe,
  getGetClosingStatusQueryKey,
} from "@workspace/api-client-react";
import { Badge } from "@/components/ui/badge";

export function ClosingStatusBadge() {
  const { period } = usePeriod();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  // The closing-status route is admin-only. Requesting it as a viewer returned
  // 403 on every page load, and the error fallback below then labelled the
  // period "Rascunho" — even a published one. The closing lifecycle is
  // operational detail a viewer has no business seeing, so for them the badge
  // is simply absent and the request is never made.
  const { data: status, isLoading, isError } = useGetClosingStatus(period.year, period.month, {
    query: {
      enabled: isAdmin,
      queryKey: getGetClosingStatusQueryKey(period.year, period.month),
    },
  });

  if (!isAdmin) return null;

  const currentState = (!status || isError) ? "draft" : status.state;

  const config = {
    draft: { label: "Rascunho", className: "bg-gray-100 text-gray-800 border-gray-200 hover:bg-gray-100" },
    validated: { label: "Validado", className: "bg-amber-100 text-amber-800 border-amber-200 hover:bg-amber-100" },
    published: { label: "Publicado", className: "bg-green-100 text-green-800 border-green-200 hover:bg-green-100" },
    reopened: { label: "Reaberto", className: "bg-blue-100 text-blue-800 border-blue-200 hover:bg-blue-100" },
  };

  const { label, className } = config[currentState as keyof typeof config] || config.draft;

  if (isLoading) {
    return <div className="w-20 h-6 rounded-full bg-muted animate-pulse"></div>;
  }

  return (
    <Badge variant="outline" className={`px-2.5 py-0.5 rounded-full font-medium shadow-none ${className}`}>
      {label}
    </Badge>
  );
}
