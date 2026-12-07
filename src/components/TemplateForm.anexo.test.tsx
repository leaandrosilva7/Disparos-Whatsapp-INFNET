import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TemplateForm } from "./TemplateForm";
import type { Template } from "@/services/mock-data";
import { templatesRepo } from "@/services/repository";
import { toast } from "sonner";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/services/repository", async (orig) => ({
  ...(await orig<object>()),
  templatesRepo: { save: vi.fn(), remove: vi.fn(), setAttachment: vi.fn(), removeAttachment: vi.fn(), attachmentUrl: (id: string) => `/api/templates/${id}/anexo` },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(templatesRepo.save).mockResolvedValue({ id: "novo-1" } as never);
  vi.mocked(templatesRepo.setAttachment).mockResolvedValue(undefined as never);
  vi.mocked(templatesRepo.removeAttachment).mockResolvedValue(undefined as never);
  URL.createObjectURL = vi.fn(() => "blob:miniatura");
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

const arquivo = (nome: string, tipo: string, bytes = 1024) => new File([new Uint8Array(bytes)], nome, { type: tipo });
const escolher = (f: File) => fireEvent.change(screen.getByLabelText("Anexo (opcional)"), { target: { files: [f] } });
const preencher = () => {
  fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Oferta" } });
  fireEvent.change(screen.getByLabelText("Mensagem"), { target: { value: "Oi {{nome}}" } });
};
const salvar = async (rotulo = /criar template/i) => act(async () => void fireEvent.click(screen.getByRole("button", { name: rotulo })));

describe("TemplateForm: anexo", () => {
  it("escolhe um PDF, mostra o cartão e envia o arquivo DEPOIS de salvar o template", async () => {
    const onDone = vi.fn();
    render(<TemplateForm onDone={onDone} />);
    preencher();
    const pdf = arquivo("Catálogo.pdf", "application/pdf", 2048);
    escolher(pdf);
    expect(screen.getByTestId("anexo-nome").textContent).toBe("Catálogo.pdf");
    expect(screen.getByText(/será enviado ao salvar/)).toBeTruthy();
    expect(screen.getByText(/legenda do arquivo/)).toBeTruthy();
    await salvar();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(templatesRepo.save).toHaveBeenCalledWith({ nome: "Oferta", conteudo: "Oi {{nome}}", compartilhado: false }, undefined);
    expect(templatesRepo.setAttachment).toHaveBeenCalledWith("novo-1", pdf);
    expect(vi.mocked(templatesRepo.save).mock.invocationCallOrder[0]!).toBeLessThan(vi.mocked(templatesRepo.setAttachment).mock.invocationCallOrder[0]!);
  });

  it("recusa na hora tipo não aceito e arquivo grande demais, sem enviar nada", () => {
    render(<TemplateForm onDone={() => {}} />);
    escolher(arquivo("virus.exe", "application/x-msdownload"));
    expect(screen.getByRole("alert").textContent).toMatch(/Tipo de arquivo não aceito/);
    expect(screen.queryByTestId("anexo-nome")).toBeNull();
    escolher(arquivo("grande.png", "image/png", 6 * 1024 * 1024));
    expect(screen.getByRole("alert").textContent).toMatch(/passa do limite de 5,0 MB/);
    expect(screen.queryByTestId("anexo-nome")).toBeNull();
    escolher(arquivo("vazio.pdf", "application/pdf", 0));
    expect(screen.getByRole("alert").textContent).toMatch(/vazio/);
  });

  it("imagem aparece em miniatura na prévia; áudio avisa que o texto vai antes", () => {
    render(<TemplateForm onDone={() => {}} />);
    escolher(arquivo("foto.png", "image/png"));
    expect(screen.getByAltText("foto.png").getAttribute("src")).toBe("blob:miniatura");
    escolher(arquivo("voz.mp3", "audio/mpeg"));
    expect(screen.getByText(/mensagem é enviada primeiro e o áudio logo depois/)).toBeTruthy();
  });

  it("se o anexo falhar depois de criar o template, mantém a tela e tenta de novo ATUALIZANDO (sem duplicar)", async () => {
    vi.mocked(templatesRepo.setAttachment).mockRejectedValueOnce(new Error("Arquivo corrompido."));
    const onDone = vi.fn();
    render(<TemplateForm onDone={onDone} />);
    preencher();
    escolher(arquivo("a.pdf", "application/pdf"));
    await salvar();
    expect(toast.error).toHaveBeenCalledWith("O texto foi salvo, mas o anexo não: Arquivo corrompido.");
    expect(onDone).not.toHaveBeenCalled();
    await salvar(/criar template/i);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(templatesRepo.save).toHaveBeenLastCalledWith(expect.anything(), "novo-1"); // 2ª vez atualiza o que já foi criado
    expect(vi.mocked(templatesRepo.save).mock.calls[0]![1]).toBeUndefined(); // 1ª vez criou
  });

  it("template com anexo mostra o nome; remover e salvar apaga o anexo no servidor", async () => {
    const t: Template = { id: "t1", nome: "Oferta", conteudo: "Oi", criadoEm: "2026-11-01", compartilhado: false, meu: true, podeEditar: true, criadoPorNome: null, anexo: { tipo: "imagem", nome: "oferta.png", extensao: "png", tamanho: 4096 } };
    vi.mocked(templatesRepo.save).mockResolvedValue(t as never);
    const onDone = vi.fn();
    render(<TemplateForm template={t} onDone={onDone} />);
    expect(screen.getByTestId("anexo-nome").textContent).toBe("oferta.png");
    expect(screen.getByAltText("oferta.png").getAttribute("src")).toBe("/api/templates/t1/anexo");
    fireEvent.click(screen.getByRole("button", { name: "Remover anexo" }));
    expect(screen.queryByTestId("anexo-nome")).toBeNull();
    await salvar(/salvar alterações/i);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(templatesRepo.removeAttachment).toHaveBeenCalledWith("t1");
    expect(templatesRepo.setAttachment).not.toHaveBeenCalled();
  });

  it("sem mexer no anexo, salvar o texto não toca no arquivo", async () => {
    const t: Template = { id: "t1", nome: "Oferta", conteudo: "Oi", criadoEm: "2026-11-01", compartilhado: false, meu: true, podeEditar: true, criadoPorNome: null, anexo: { tipo: "documento", nome: "a.pdf", extensao: "pdf", tamanho: 100 } };
    vi.mocked(templatesRepo.save).mockResolvedValue(t as never);
    const onDone = vi.fn();
    render(<TemplateForm template={t} onDone={onDone} />);
    await salvar(/salvar alterações/i);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(templatesRepo.setAttachment).not.toHaveBeenCalled();
    expect(templatesRepo.removeAttachment).not.toHaveBeenCalled();
  });
});
