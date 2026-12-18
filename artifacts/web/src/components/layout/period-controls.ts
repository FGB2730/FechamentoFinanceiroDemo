const ROUTES_WITHOUT_PERIOD_CONTROLS = new Set(["/receber"]);

export function shouldShowClosingStatus(location: string): boolean {
  return !ROUTES_WITHOUT_PERIOD_CONTROLS.has(location);
}

export function shouldShowPeriodSelector(
  location: string,
  role: "admin" | "viewer" | undefined,
): boolean {
  return shouldShowClosingStatus(location) || role === "viewer";
}