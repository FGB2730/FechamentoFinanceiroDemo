// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useUrlTab } from "./use-url-tab";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("URL tabs with browser history", () => {
  it("handles real back/forward navigation, reload state and unrelated query parameters", async () => {
    window.history.replaceState(null, "", "/importacao?tab=fluxo&keep=1");
    const { result, unmount } = renderHook(() => useUrlTab(["fluxo", "receber"], "fluxo"));
    expect(result.current[0]).toBe("fluxo");
    act(() => result.current[1]("receber"));
    expect(window.location.search).toBe("?tab=receber&keep=1");
    expect(result.current[0]).toBe("receber");
    act(() => window.history.back());
    await waitFor(() => expect(result.current[0]).toBe("fluxo"));
    act(() => window.history.forward());
    await waitFor(() => expect(result.current[0]).toBe("receber"));
    unmount();
    const reload = renderHook(() => useUrlTab(["fluxo", "receber"], "fluxo"));
    expect(reload.result.current[0]).toBe("receber");
    act(() => reload.result.current[1]("invalid"));
    expect(window.location.search).toBe("?tab=receber&keep=1");
  });
});
