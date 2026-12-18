import { useLocation, useSearch } from "wouter";

/** URL is the source of truth, including reloads and browser back/forward. */
export function useUrlTab<const T extends string>(allowed: readonly T[], fallback: T) {
  const [pathname, navigate] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const requested = params.get("tab");
  const tab = allowed.includes(requested as T) ? (requested as T) : fallback;

  const setTab = (value: string) => {
    if (!allowed.includes(value as T)) return;
    const next = new URLSearchParams(search);
    next.set("tab", value);
    navigate(`${pathname.split("?")[0]}?${next.toString()}`);
  };
  return [tab, setTab] as const;
}
