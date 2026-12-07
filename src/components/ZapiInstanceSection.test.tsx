import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useZapiInstance } from "./ZapiInstanceSection";

describe("useZapiInstance", () => {
  it("reset mantém a mesma identidade entre renders (senão os diálogos apagam o que o usuário digita)", () => {
    const { result, rerender } = renderHook(() => useZapiInstance({ resumo: null, ensureUser: async () => null, onChanged: async () => {} }));
    const primeiro = result.current.reset;
    act(() => result.current.setCred({ instanceId: "A", token: "", clientToken: "" }));
    rerender();
    expect(result.current.reset).toBe(primeiro);
    expect(result.current.cred.instanceId).toBe("A");
  });
});
