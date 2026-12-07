import { describe, expect, it } from "vitest";
import { forcedPasswordRedirect } from "./forced-password";

describe("redirecionamento por senha temporária", () => {
  it("com senha temporária, qualquer tela leva a Minha conta", () => {
    for (const p of ["/dashboard", "/campanhas", "/templates", "/grupos", "/usuarios", "/auditoria"]) {
      expect(forcedPasswordRedirect({ trocaObrigatoria: true }, p)).toBe("/minha-conta");
    }
  });
  it("na própria página de troca não redireciona (senão giraria em círculo)", () => {
    expect(forcedPasswordRedirect({ trocaObrigatoria: true }, "/minha-conta")).toBeNull();
  });
  it("com senha própria nunca redireciona", () => {
    expect(forcedPasswordRedirect({ trocaObrigatoria: false }, "/campanhas")).toBeNull();
    expect(forcedPasswordRedirect({ trocaObrigatoria: false }, "/minha-conta")).toBeNull();
  });
});
