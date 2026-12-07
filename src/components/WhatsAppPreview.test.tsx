import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { anexoDoTemplate, WhatsAppPreview } from "./WhatsAppPreview";

afterEach(cleanup);

const tpl = (tipo: "imagem" | "documento" | "audio") => ({ id: "t1", anexo: { tipo, nome: `arquivo.${tipo}`, tamanho: 2048 } });

describe("prévia com anexo", () => {
  it("monta o anexo do template (só imagem recebe endereço) e devolve nulo sem anexo", () => {
    expect(anexoDoTemplate(tpl("imagem"))).toMatchObject({ tipo: "imagem", url: "/api/templates/t1/anexo" });
    expect(anexoDoTemplate(tpl("documento"))!.url).toBeUndefined();
    expect(anexoDoTemplate({ id: "t1", anexo: null })).toBeNull();
    expect(anexoDoTemplate(undefined)).toBeNull();
  });

  it("imagem aparece como figura acima do texto", () => {
    render(<WhatsAppPreview mensagem="Olá Maria" anexo={anexoDoTemplate(tpl("imagem"))} />);
    expect(screen.getByAltText("arquivo.imagem").getAttribute("src")).toBe("/api/templates/t1/anexo");
    expect(screen.getByText("Olá Maria")).toBeTruthy();
  });

  it("documento e áudio aparecem como cartão com nome, tipo e tamanho", () => {
    const { rerender } = render(<WhatsAppPreview mensagem="Olá" anexo={anexoDoTemplate(tpl("documento"))} />);
    expect(screen.getByText("arquivo.documento")).toBeTruthy();
    expect(screen.getByText("Documento · 2 KB")).toBeTruthy();
    rerender(<WhatsAppPreview mensagem="Olá" anexo={anexoDoTemplate(tpl("audio"))} />);
    expect(screen.getByText("Áudio · 2 KB")).toBeTruthy();
  });

  it("sem texto, o anexo sozinho ainda aparece no balão", () => {
    render(<WhatsAppPreview mensagem={null} vazio="" anexo={anexoDoTemplate(tpl("documento"))} />);
    expect(screen.getByText("arquivo.documento")).toBeTruthy();
  });

  it("a foto aparece inteira (sem cortar): object-contain, nunca object-cover", () => {
    const { rerender } = render(<WhatsAppPreview mensagem="Olá" anexo={anexoDoTemplate(tpl("imagem"))} />);
    let img = screen.getByAltText("arquivo.imagem");
    expect(img.className).toContain("object-contain");
    expect(img.className).not.toContain("object-cover");
    expect(img.className).toContain("max-h-80"); // no formulário mantém a proporção, só limita a altura
    rerender(<WhatsAppPreview compacto mensagem="Olá" anexo={anexoDoTemplate(tpl("imagem"))} />);
    img = screen.getByAltText("arquivo.imagem");
    expect(img.className).toContain("object-contain");
    expect(img.className).toContain("h-28"); // no card a área é fixa: cards com foto ficam iguais
  });

  it("com `preencher`, a prévia e o fundo da conversa crescem até ocupar o card", () => {
    const { container, rerender } = render(<WhatsAppPreview compacto mensagem="curta" />);
    const raiz = () => container.firstElementChild as HTMLElement;
    const fundo = () => raiz().lastElementChild as HTMLElement;
    expect(raiz().className).not.toContain("flex-1");
    rerender(<WhatsAppPreview compacto preencher mensagem="curta" />);
    expect(raiz().className).toContain("flex-1");
    expect(raiz().className).toContain("flex-col");
    expect(fundo().className).toContain("flex-1");
    expect(fundo().style.backgroundColor).not.toBe(""); // o fundo do WhatsApp está na área que cresce
  });
});
