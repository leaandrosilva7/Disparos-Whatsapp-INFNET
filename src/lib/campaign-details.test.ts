import { describe, expect, it } from "vitest";
import { hasDetails } from "./campaign-rules";

describe("hasDetails: quais campanhas têm detalhes para ver", () => {
  const c = (status: Parameters<typeof hasDetails>[0]["status"], enviados = 0, falhas = 0) => ({ status, enviados, falhas });

  it("rascunho e agendada ainda não começaram: não são selecionáveis", () => {
    expect(hasDetails(c("Rascunho"))).toBe(false);
    expect(hasDetails(c("Agendada"))).toBe(false);
  });

  it("em andamento, pausada e concluída são selecionáveis, mesmo antes do primeiro envio", () => {
    expect(hasDetails(c("Em andamento"))).toBe(true);
    expect(hasDetails(c("Pausada"))).toBe(true);
    expect(hasDetails(c("Concluída", 10, 2))).toBe(true);
  });

  it("cancelada só é selecionável se chegou a enviar ou falhar alguma mensagem", () => {
    expect(hasDetails(c("Cancelada"))).toBe(false); // cancelada antes de começar: nada para ver
    expect(hasDetails(c("Cancelada", 3, 0))).toBe(true);
    expect(hasDetails(c("Cancelada", 0, 1))).toBe(true);
  });
});
