// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import Comentario from "./comentario";
import { PeriodProvider } from "@/contexts/period-context";

const SESSION_KEY = "fechamento-financeiro-period";
const publishMutate = vi.fn();

vi.mock("@workspace/api-client-react", async (importOriginal) => {
  const original = await importOriginal<typeof import("@workspace/api-client-react")>();
  return {
    ...original,
    useGetMonthlyCommentary: () => ({
      data: {
        year: 2026,
        month: 6,
        generatedCommentary: null,
        editedCommentary: "Resumo de junho.",
        publishedCommentary: null,
        status: "draft",
        generator: "manual",
        generatorMeta: null,
        editedBy: 1,
        publishedBy: null,
        publishedAt: null,
        createdAt: "2026-06-30T12:00:00.000Z",
        updatedAt: "2026-06-30T12:00:00.000Z",
      },
      isLoading: false,
      error: null,
    }),
    useSaveMonthlyCommentaryDraft: () => ({
      mutate: vi.fn(),
      isPending: false,
    }),
    usePublishMonthlyCommentary: (options: {
      mutation?: {
        onSuccess?: (
          data: Record<string, unknown>,
          variables: { year: number; month: number },
        ) => void;
      };
    }) => ({
      mutate: (variables: { year: number; month: number }) => {
        publishMutate(variables);
        options.mutation?.onSuccess?.(
          {
            year: variables.year,
            month: variables.month,
            editedCommentary: "Resumo de junho.",
            publishedCommentary: "Resumo de junho.",
            status: "published",
          },
          variables,
        );
      },
      isPending: false,
    }),
  };
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  publishMutate.mockClear();
});

describe("Comentário → publicação do fechamento", () => {
  it("publishes the selected period and returns to closing without resetting it", async () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ year: 2026, month: 6 }));
    const { hook, history } = memoryLocation({
      path: "/comentario",
      record: true,
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          PeriodProvider,
          null,
          createElement(
            Router,
            { hook, children: createElement(Comentario) },
          ),
        ),
      ),
    );

    // Restored global period is June and is consumed by the page.
    expect(screen.getByText(/Redação do Resumo — Junho \/ 2026/i)).toBeTruthy();
    expect(screen.queryByTestId("month-picker-month")).toBeNull();

    fireEvent.click(screen.getByTestId("button-publish-commentary"));

    await waitFor(() => {
      expect(publishMutate).toHaveBeenCalledWith({ year: 2026, month: 6 });
      expect(screen.getByTestId("alert-return-to-closing")).toBeTruthy();
    });

    const returnButton = screen.getByTestId("button-return-to-closing");
    expect(returnButton.textContent).toContain("Voltar para publicação do fechamento");
    fireEvent.click(returnButton);

    expect(history.at(-1)).toBe("/reconciliacao");
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY)!)).toEqual({
      year: 2026,
      month: 6,
    });
  });

  it("explains that saving a draft is not enough to publish", () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ year: 2026, month: 6 }));
    const { hook } = memoryLocation({ path: "/comentario" });
    const queryClient = new QueryClient();
    render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          PeriodProvider,
          null,
          createElement(Router, { hook, children: createElement(Comentario) }),
        ),
      ),
    );
    expect(
      screen.getByText(/salvar rascunho não disponibiliza o texto/i),
    ).toBeTruthy();
    expect(screen.getByTestId("button-save-draft")).toBeTruthy();
    expect(screen.getByTestId("button-publish-commentary").textContent).toContain(
      "Publicar resumo",
    );
  });
});