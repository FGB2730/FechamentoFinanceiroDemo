// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import * as api from "@workspace/api-client-react";
import { CashflowImportTab } from "./importacao";
import Mapeamento from "./mapeamento";
import { Toast, ToastProvider, ToastViewport } from "@/components/ui/toast";

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  save: vi.fn(async () => ({})),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@workspace/api-client-react", async (original) => ({
  ...await original<typeof import("@workspace/api-client-react")>(),
  useGetMe: () => ({ data: { role: "admin" } }),
  useListImports: () => ({ data: [], isLoading: false }),
  useConfirmCashflowImport: () => ({ isPending: false, mutate: vi.fn() }),
  getImportPreview: vi.fn(),
  cancelImport: vi.fn(),
  customFetch: vi.fn(),
  useListMappings: vi.fn(),
  useListManagerialCategories: () => ({ data: [{ id: 10, code: "RECEITA", namePt: "Receita", kind: "revenue", parentId: null, isActive: true }] }),
  useListPeopleEntities: () => ({ data: [] }),
  useBulkUpsertMappings: () => ({ mutateAsync: mocks.save, isPending: false }),
  useSuggestMapping: () => ({ data: undefined, isLoading: false }),
}));

const current = {
  managerialCategoryId: 10, managerialCategoryCode: "RECEITA", managerialCategoryName: "Receita",
  validFromYear: 2025, validFromMonth: 1, personId: null, personName: null, compensationType: null,
};
const rows = [
  { sourceCategoryId: 1, rawName: "Categoria Nova", rawPath: "Categoria Nova", isNew: true, currentMapping: null },
  { sourceCategoryId: 2, rawName: "Categoria Mapeada", rawPath: "Grupo > Categoria Mapeada", isNew: false, currentMapping: current },
  { sourceCategoryId: 3, rawName: "Categoria Futura", rawPath: "Categoria Futura", isNew: false, currentMapping: null,
    nextMapping: { managerialCategoryCode: "RECEITA", managerialCategoryName: "Receita", validFromYear: 2027, validFromMonth: 1 } },
].map((row) => ({ ...row, normalizedName: row.rawName, firstSeenAt: "2026-01-01", lastSeenAt: "2026-01-01", sampleAmounts: [] }));

const preview: api.CashflowPreview = {
  importId: 42, originalFilename: "teste.csv", bytes: 100, fileHash: "123456789", parsedRowCount: 3,
  errors: [], alreadyImported: false, confirmationBlocked: false, blockingMessage: null,
  authoritativeRange: { year: 2027, startMonth: 1, endMonth: 1 },
  headerPaddingPeriods: [], excludedPeriods: [], periodImpacts: [], coveredPeriods: [],
  blockedPeriods: [], warnings: [], monthlyTotals: [], existingImportId: null,
  categories: {
    new: [{ sourceCategoryId: 1, rawName: "Categoria Nova", rawPath: "Categoria Nova", sampleAmount: "10.00", fullyCovered: false }],
    unmapped: [{ sourceCategoryId: 3, rawName: "Categoria Futura", rawPath: "Categoria Futura", sampleAmount: "10.00" }],
    mapped: [{ sourceCategoryId: 2, rawName: "Categoria Mapeada", rawPath: "Categoria Mapeada", managerialCategoryId: 10, managerialCategoryCode: "RECEITA", managerialCategoryName: "Receita", sampleAmount: "10.00" }],
  },
};

function open(path: string, page: "preview" | "mapping" = "preview") {
  const location = memoryLocation({ path, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><Router hook={location.hook}>
    {page === "preview" ? <CashflowImportTab /> : <Mapeamento />}
  </Router></QueryClientProvider>);
  return { ...view, location };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getImportPreview).mockResolvedValue(preview);
  vi.mocked(api.cancelImport).mockResolvedValue({ removedSourceCategoriesCount: 1 } as Awaited<ReturnType<typeof api.cancelImport>>);
  vi.mocked(api.useListMappings).mockImplementation(((params: { search?: string }) => ({
    data: rows.filter((row) => !params.search || row.rawName.toLowerCase().includes(params.search.toLowerCase())),
    isLoading: false,
  })) as typeof api.useListMappings);
  window.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  // Radix uses these APIs when choosing a category.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
});
afterEach(cleanup);

describe("cash-flow preview UX", () => {
  it("resumes once, consumes only resume and does not resume on reload", async () => {
    const view = open("/importacao?tab=fluxo&resume=42&keep=yes");
    await screen.findByTestId("preview-section");
    expect(api.getImportPreview).toHaveBeenCalledExactlyOnceWith(42);
    expect(view.location.history?.at(-1)).toBe("/importacao?tab=fluxo&keep=yes");
    view.rerender(<div />);
    view.unmount();
    open("/importacao?tab=fluxo&keep=yes");
    expect(api.getImportPreview).toHaveBeenCalledTimes(1);
  });

  it("uses the existing resume error toast and still consumes the parameter", async () => {
    vi.mocked(api.getImportPreview).mockRejectedValue({ data: { error: "Prévia não está pendente" } });
    const { location } = open("/importacao?tab=fluxo&resume=42");
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Não foi possível retomar a prévia", description: "Prévia não está pendente",
    })));
    expect(location.history?.at(-1)).toBe("/importacao?tab=fluxo");
    expect(screen.queryByTestId("preview-section")).toBeNull();
  });

  it("keeps a preview pending when choosing continue later", async () => {
    open("/importacao?resume=42");
    await screen.findByTestId("preview-section");
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    expect(screen.getByRole("dialog", { name: "O que fazer com esta prévia?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Manter para continuar depois" }));
    await waitFor(() => expect(screen.queryByTestId("preview-section")).toBeNull());
    expect(api.cancelImport).not.toHaveBeenCalled();
  });

  it("cancels with the existing endpoint and removed-category toast", async () => {
    open("/importacao?resume=42");
    await screen.findByTestId("preview-section");
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar prévia" }));
    await waitFor(() => expect(api.cancelImport).toHaveBeenCalledExactlyOnceWith(42));
    await waitFor(() => expect(screen.queryByTestId("preview-section")).toBeNull());
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Prévia cancelada", description: expect.stringContaining("1 categoria nova sem vínculo foi removida"),
    }));
  });

  it("keeps the preview on cancellation failure and can close the dialog", async () => {
    vi.mocked(api.cancelImport).mockRejectedValue({ data: { error: "Falha de rede" } });
    open("/importacao?resume=42");
    await screen.findByTestId("preview-section");
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar prévia" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Erro ao cancelar", description: "Falha de rede" })));
    expect(screen.getByTestId("preview-section")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("preview-section")).toBeTruthy();
  });

  it("includes preview identity in mapping links and shows a root name once", async () => {
    const { location } = open("/importacao?resume=42");
    await screen.findByTestId("preview-section");
    fireEvent.click(screen.getByRole("button", { name: /Novas \(ainda não usadas/ }));
    fireEvent.click(screen.getByRole("button", { name: /Já Mapeadas/ }));
    expect(screen.getAllByText("Categoria Nova")).toHaveLength(1);
    expect(screen.getAllByText("Categoria Futura")).toHaveLength(1);
    expect(screen.getAllByText("Categoria Mapeada")).toHaveLength(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Mapear Agora" })[0]!);
    expect(location.history?.at(-1)).toBe("/mapeamento?focus=3&fromImport=42");
  });

  it.each([
    { action: "Mapear Agora", fullyCovered: false },
    { action: "Revisar", fullyCovered: true },
  ])("passes fromImport in the new-category $action link", async ({ action, fullyCovered }) => {
    vi.mocked(api.getImportPreview).mockResolvedValue({
      ...preview,
      categories: {
        ...preview.categories,
        new: preview.categories.new.map((category) => ({ ...category, fullyCovered })),
      },
    });
    const { location } = open("/importacao?resume=42");
    await screen.findByTestId("preview-section");
    fireEvent.click(screen.getByRole("button", { name: /Novas \(ainda não usadas/ }));
    const category = screen.getByText("Categoria Nova").parentElement!.parentElement!;
    fireEvent.click(within(category).getByRole("button", { name: action }));
    expect(location.history?.at(-1)).toBe("/mapeamento?focus=1&fromImport=42");
  });
});

describe("mapping UX", () => {
  it("opens the focused category once, scrolls to its listed row and stays closed", async () => {
    const { container, location } = open("/mapeamento?focus=1", "mapping");
    await screen.findByRole("dialog", { name: "Mapear Categorias" });
    expect(container.querySelector("#mapping-row-1")).toBeTruthy();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(within(screen.getByRole("dialog")).getAllByText("Categoria Nova")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await act(async () => location.navigate("/mapeamento?focus=1&other=yes"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByText("Categoria Nova")).toHaveLength(1);
  });

  it("clears search and switches to Todas when a new focus arrives", async () => {
    const { location, container } = open("/mapeamento", "mapping");
    fireEvent.change(screen.getByPlaceholderText("Buscar por nome ou caminho..."), { target: { value: "Mapeada" } });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Mapeadas" }), { button: 0, ctrlKey: false });
    await act(async () => location.navigate("/mapeamento?focus=1"));
    await screen.findByRole("dialog", { name: "Mapear Categorias" });
    expect((screen.getByPlaceholderText("Buscar por nome ou caminho...") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("tab", { name: "Todas", hidden: true }).getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector("#mapping-row-1")).toBeTruthy();
  });

  it("shows future validity and keeps counters identical across tabs and search", async () => {
    const { container } = open("/mapeamento", "mapping");
    expect(screen.getByText("Próxima vigência: a partir de 01/2027")).toBeTruthy();
    const counters = () => [...container.querySelectorAll("span.text-xl")].map((node) => node.textContent);
    expect(counters()).toEqual(["1", "1", "3"]);
    for (const name of ["Sem mapeamento", "Mapeadas", "Todas"]) {
      fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false });
      expect(counters()).toEqual(["1", "1", "3"]);
    }
    fireEvent.change(screen.getByPlaceholderText("Buscar por nome ou caminho..."), { target: { value: "Futura" } });
    expect(counters()).toEqual(["1", "0", "1"]);
    expect(api.useListMappings).toHaveBeenLastCalledWith({ status: "all", search: "Futura" });
  });

  it("offers return to the same preview after saving without changing save payload rules", async () => {
    const user = userEvent.setup();
    const { location } = open("/mapeamento?focus=2&fromImport=42", "mapping");
    const dialog = await screen.findByRole("dialog", { name: "Mapear Categorias" });
    expect(screen.queryByRole("button", { name: "Voltar para a prévia" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Confirmar Mapeamento" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    const bar = await screen.findByTestId("mapping-action-bars");
    expect(bar.className).toContain("fixed");
    expect(bar.className).toContain("bottom-0");
    expect(within(bar).getByRole("status").textContent).toContain("Mapeamento salvo.");
    await user.click(await screen.findByRole("button", { name: "Voltar para a prévia" }));
    expect(location.history?.at(-1)).toBe("/importacao?tab=fluxo&resume=42");
    expect(mocks.save).toHaveBeenCalledWith({ data: { items: [expect.objectContaining({ sourceCategoryId: 2, managerialCategoryId: 10 })] } });
  });

  it("stacks the saved-preview and bulk bars in one fixed column without overlap", async () => {
    const user = userEvent.setup();
    const { container } = open("/mapeamento?focus=2&fromImport=42", "mapping");
    const dialog = await screen.findByRole("dialog", { name: "Mapear Categorias" });
    await user.click(within(dialog).getByRole("button", { name: "Confirmar Mapeamento" }));
    const stack = await screen.findByTestId("mapping-action-bars");
    const savedBar = within(stack).getByRole("status");
    expect(screen.queryByTestId("mapping-bulk-bar")).toBeNull();
    await user.click(within(container.querySelector("#mapping-row-1") as HTMLElement).getByRole("checkbox"));
    const bulkBar = screen.getByTestId("mapping-bulk-bar");
    expect(stack.className).toContain("flex-col");
    expect(stack.className).toContain("md:left-64");
    expect([...stack.children]).toEqual([savedBar, bulkBar]);
    expect(savedBar.className).not.toContain("fixed");
    expect(bulkBar.className).not.toContain("fixed");
    await user.click(within(bulkBar).getByRole("button", { name: "Limpar" }));
    expect(screen.queryByTestId("mapping-bulk-bar")).toBeNull();
    expect(within(stack).getByRole("button", { name: "Voltar para a prévia" })).toBeTruthy();
  });

  it("returns to the same preview through the success toast action", async () => {
    const user = userEvent.setup();
    const { location } = open("/mapeamento?focus=2&fromImport=42", "mapping");
    const dialog = await screen.findByRole("dialog", { name: "Mapear Categorias" });
    await user.click(within(dialog).getByRole("button", { name: "Confirmar Mapeamento" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Mapeamento atualizado" })));
    const toast = mocks.toast.mock.calls.find(([value]) => value.title === "Mapeamento atualizado")![0];
    const view = render(<ToastProvider><Toast open duration={Infinity}>{toast.action}</Toast><ToastViewport /></ToastProvider>);
    await user.click(within(view.container).getByRole("button", { name: "Voltar para a prévia" }));
    expect(location.history?.at(-1)).toBe("/importacao?tab=fluxo&resume=42");
  });

  it("shows neither return bar nor toast action when fromImport is absent", async () => {
    const user = userEvent.setup();
    open("/mapeamento?focus=2", "mapping");
    const dialog = await screen.findByRole("dialog", { name: "Mapear Categorias" });
    await user.click(within(dialog).getByRole("button", { name: "Confirmar Mapeamento" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Mapeamento atualizado" })));
    expect(screen.queryByTestId("mapping-action-bars")).toBeNull();
    const toast = mocks.toast.mock.calls.find(([value]) => value.title === "Mapeamento atualizado")![0];
    expect(toast.action).toBeUndefined();
  });

  it("does not offer return after a failed save even with fromImport", async () => {
    mocks.save.mockRejectedValueOnce(new Error("Falha ao salvar"));
    const user = userEvent.setup();
    open("/mapeamento?focus=2&fromImport=42", "mapping");
    const dialog = await screen.findByRole("dialog", { name: "Mapear Categorias" });
    await user.click(within(dialog).getByRole("button", { name: "Confirmar Mapeamento" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" })));
    expect(screen.queryByTestId("mapping-action-bars")).toBeNull();
    expect(screen.queryByRole("button", { name: "Voltar para a prévia" })).toBeNull();
    expect(mocks.toast.mock.calls.every(([value]) => !value.action)).toBe(true);
  });
});
