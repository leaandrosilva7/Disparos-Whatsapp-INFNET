import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CampaignDetail } from "./CampaignDetail";
import type { Campaign } from "@/services/mock-data";
import { campaignsRepo } from "@/services/repository";

vi.mock("@/services/repository", async (orig) => ({
  ...(await orig<typeof import("@/services/repository")>()),
  campaignsRepo: { messages: vi.fn(), retryFailures: vi.fn() },
}));

const base: Campaign = {
  id: "c1", nome: "Black Friday", status: "Concluída", totalContatos: 3, enviados: 2, entregues: 1, lidos: 0, falhas: 1, respostas: 1, pausaMotivo: null,
  podeEditar: true, contaId: "a", contaNome: "Vendas", grupoIds: [], grupos: [], templateId: "t", templateNome: "T", criadaEm: "2026-11-05", agendadaPara: null, responsavelId: "u",
} as Campaign;

const pagina = {
  envio: { foraDaJanela: false, janela: null, reabreEm: null },
  resumo: { pendente: 0, enviando: 0, enviada: 2, falha: 1, cancelada: 0 },
  mensagens: [
    { id: "m1", nome: "Ana Souza", telefone: "+5521988911001", status: "enviada", tentativas: 1, erroCodigo: null, enviadaEm: "2026-11-05T15:00:00.000Z", entregueEm: "2026-11-05T15:00:05.000Z", lidaEm: null, respondidaEm: null },
    { id: "m2", nome: "Beto Lima", telefone: "+5521988911002", status: "falha", tentativas: 1, erroCodigo: "rejeitada_pela_zapi", enviadaEm: null, entregueEm: null, lidaEm: null, respondidaEm: null },
  ],
};

afterEach(cleanup);
beforeEach(() => vi.mocked(campaignsRepo.messages).mockResolvedValue(pagina as never));

describe("CampaignDetail", () => {
  it("mostra o andamento, os contatos, o telefone formatado e o motivo da falha em texto claro", async () => {
    render(<CampaignDetail campaign={base} onClose={() => {}} />);
    expect(await screen.findByText("Ana Souza")).toBeTruthy();
    expect(screen.getByText("+55 21 98891-1001")).toBeTruthy();
    expect(screen.getByText(/A Z-API recusou esta mensagem/)).toBeTruthy();
    expect(screen.getByText(/3 de 3 processados \(100%\)/)).toBeTruthy();
  });

  it("oferece 'Reenviar falhas' só a quem pode editar e quando há falhas", async () => {
    const { rerender } = render(<CampaignDetail campaign={base} onClose={() => {}} />);
    await screen.findByText("Ana Souza");
    expect(screen.getByRole("button", { name: /Reenviar falhas/ })).toBeTruthy();
    rerender(<CampaignDetail campaign={{ ...base, podeEditar: false }} onClose={() => {}} />);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Reenviar falhas/ })).toBeNull());
    rerender(<CampaignDetail campaign={{ ...base, falhas: 0 }} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: /Reenviar falhas/ })).toBeNull();
  });

  it("explica por que uma campanha foi pausada sozinha", async () => {
    render(<CampaignDetail campaign={{ ...base, status: "Pausada", pausaMotivo: "instancia_desconectada" }} onClose={() => {}} />);
    expect(await screen.findByText(/desconectou/)).toBeTruthy();
  });

  it("avisa quando a campanha está esperando o horário de envio abrir", async () => {
    vi.mocked(campaignsRepo.messages).mockResolvedValue({ ...pagina, envio: { foraDaJanela: true, janela: "08:00 às 18:00, seg a sex", reabreEm: "2026-11-16T11:00:00.000Z" } } as never);
    render(<CampaignDetail campaign={{ ...base, status: "Em andamento" }} onClose={() => {}} />);
    expect(await screen.findByText(/Fora do horário de envio \(08:00 às 18:00, seg a sex\)/)).toBeTruthy();
  });

  it("mostra entregues, lidas e respostas, e o estágio de cada mensagem enviada", async () => {
    render(<CampaignDetail campaign={base} onClose={() => {}} />);
    await screen.findByText("Ana Souza");
    expect(screen.getByText("Respostas")).toBeTruthy();
    expect(screen.getByText("Entregue")).toBeTruthy();
  });
});
