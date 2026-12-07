import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TemplateForm } from "./TemplateForm";
import type { Template } from "@/services/mock-data";
import { templatesRepo } from "@/services/repository";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/services/repository", async (orig) => ({
  ...(await orig<object>()),
  templatesRepo: { save: vi.fn(), remove: vi.fn(), setAttachment: vi.fn(), removeAttachment: vi.fn(), attachmentUrl: (id: string) => `/api/templates/${id}/anexo` },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(templatesRepo.save).mockResolvedValue({ id: "t1" } as never);
});
afterEach(cleanup);

const base: Template = { id: "t1", nome: "Oferta", conteudo: "Oi {{nome}}", criadoEm: "2026-11-01", anexo: null, compartilhado: false, meu: true, podeEditar: true, criadoPorNome: null };
const preencher = () => {
  fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Oferta" } });
  fireEvent.change(screen.getByLabelText("Mensagem"), { target: { value: "Oi {{nome}}" } });
};
const salvar = async (rotulo: RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name: rotulo })));

describe("TemplateForm: quem pode ver o template", () => {
  it("um template novo nasce EXCLUSIVO (compartilhar desligado) e é salvo assim", async () => {
    const onDone = vi.fn();
    render(<TemplateForm onDone={onDone} />);
    const chave = screen.getByRole("switch", { name: /Compartilhar com o meu setor/ });
    expect(chave.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("Só você vê e usa este template.")).toBeTruthy();
    preencher();
    await salvar(/criar template/i);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(templatesRepo.save).toHaveBeenCalledWith({ nome: "Oferta", conteudo: "Oi {{nome}}", compartilhado: false }, undefined);
  });

  it("ligar 'Compartilhar com o meu setor' explica a consequência e é enviado ao salvar", async () => {
    render(<TemplateForm onDone={() => {}} />);
    fireEvent.click(screen.getByRole("switch", { name: /Compartilhar com o meu setor/ }));
    expect(screen.getByText(/Todos do seu setor poderão usar este template nas campanhas. Só você poderá editá-lo/)).toBeTruthy();
    preencher();
    await salvar(/criar template/i);
    expect(templatesRepo.save).toHaveBeenCalledWith(expect.objectContaining({ compartilhado: true }), undefined);
  });

  it("ao editar o próprio template, a chave mostra o estado atual", () => {
    render(<TemplateForm template={{ ...base, compartilhado: true }} onDone={() => {}} />);
    expect(screen.getByRole("switch", { name: /Compartilhar com o meu setor/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("template compartilhado por OUTRA pessoa abre só para leitura: campos travados, sem salvar, com o nome do dono", () => {
    const deOutro: Template = { ...base, nome: "Oferta da Vera", compartilhado: true, meu: false, podeEditar: false, criadoPorNome: "Vera Vendas", anexo: { tipo: "documento", nome: "tabela.pdf", extensao: "pdf", tamanho: 4096 } };
    const onDone = vi.fn();
    render(<TemplateForm template={deOutro} onDone={onDone} />);
    expect((screen.getByLabelText("Nome") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("Mensagem") as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByText("Vera Vendas")).toBeTruthy();
    expect(screen.getByText(/só quem o criou pode alterá-lo ou excluí-lo/)).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: /salvar alterações/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remover anexo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Trocar" })).toBeNull();
    expect((screen.getByRole("button", { name: "Negrito (Ctrl+B)" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("anexo-nome").textContent).toBe("tabela.pdf"); // o anexo continua visível
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(onDone).toHaveBeenCalled();
    expect(templatesRepo.save).not.toHaveBeenCalled();
  });

  it("template sem dono (do setor) continua editável por todos", () => {
    render(<TemplateForm template={{ ...base, meu: false, podeEditar: true, criadoPorNome: null }} onDone={() => {}} />);
    expect((screen.getByLabelText("Nome") as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByRole("button", { name: /salvar alterações/i })).toBeTruthy();
  });
});
