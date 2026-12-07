import { describe, expect, it } from "vitest";
import { classifyAttachment, contentMatchesExtension, extensionOf, formatBytes, sanitizeFileName } from "./attachment";

const bytes = (...b: number[]) => Uint8Array.from([...b, 0, 0, 0, 0, 0, 0, 0, 0]);
const text = (s: string) => new TextEncoder().encode(s);

describe("anexos de template", () => {
  it("a extensão decide o tipo e o limite", () => {
    expect(classifyAttachment("foto.PNG", "image/png")).toMatchObject({ ok: true, info: { tipo: "imagem", extensao: "png", maxBytes: 5 * 1024 * 1024 } });
    expect(classifyAttachment("oferta.pdf", "application/pdf")).toMatchObject({ ok: true, info: { tipo: "documento", maxBytes: 10 * 1024 * 1024 } });
    expect(classifyAttachment("voz.mp3", "audio/mpeg")).toMatchObject({ ok: true, info: { tipo: "audio" } });
    expect(classifyAttachment("foto.jpeg", "image/jpeg")).toMatchObject({ ok: true, info: { extensao: "jpg" } });
  });

  it("recusa extensões fora da lista (inclusive executáveis e dupla extensão)", () => {
    for (const nome of ["virus.exe", "script.js", "pagina.html", "arquivo", "foto.png.exe", "x.svg", "pacote.zip"]) {
      expect(classifyAttachment(nome, "")).toMatchObject({ ok: false });
    }
  });

  it("recusa tipo que não combina com a extensão, mas aceita vazio ou genérico", () => {
    expect(classifyAttachment("foto.png", "application/pdf")).toMatchObject({ ok: false });
    expect(classifyAttachment("planilha.xlsx", "")).toMatchObject({ ok: true });
    expect(classifyAttachment("planilha.xlsx", "application/octet-stream")).toMatchObject({ ok: true });
    expect(classifyAttachment("dados.csv", "text/plain; charset=utf-8")).toMatchObject({ ok: true });
  });

  it("confere os primeiros bytes contra a extensão", () => {
    expect(contentMatchesExtension("png", bytes(0x89, 0x50, 0x4e, 0x47))).toBe(true);
    expect(contentMatchesExtension("pdf", bytes(0x89, 0x50, 0x4e, 0x47))).toBe(false); // PNG com nome de PDF
    expect(contentMatchesExtension("pdf", text("%PDF-1.7 ..."))).toBe(true);
    expect(contentMatchesExtension("jpg", bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
    expect(contentMatchesExtension("webp", text("RIFF\0\0\0\0WEBPVP8 "))).toBe(true);
    expect(contentMatchesExtension("docx", bytes(0x50, 0x4b, 0x03, 0x04))).toBe(true);
    expect(contentMatchesExtension("xls", bytes(0xd0, 0xcf, 0x11, 0xe0))).toBe(true);
    expect(contentMatchesExtension("mp3", text("ID3\x04abc"))).toBe(true);
    expect(contentMatchesExtension("mp3", bytes(0xff, 0xfb, 0x90, 0x00))).toBe(true);
    expect(contentMatchesExtension("ogg", text("OggS\0\x02"))).toBe(true);
    expect(contentMatchesExtension("m4a", text("\0\0\0\x20ftypM4A "))).toBe(true);
    expect(contentMatchesExtension("txt", text("olá, mundo"))).toBe(true);
    expect(contentMatchesExtension("csv", bytes(0x4d, 0x5a, 0x90, 0x00))).toBe(false); // binário (MZ + nulos) com nome de csv
    expect(contentMatchesExtension("png", bytes(0x89))).toBe(false); // curto demais
  });

  it("limpa o nome do arquivo (sem caminho, sem caracteres perigosos, até 120)", () => {
    expect(sanitizeFileName("C:\\Users\\ana\\Relatório final.pdf")).toBe("Relatório final.pdf");
    expect(sanitizeFileName("../../etc/passwd.txt")).toBe("passwd.txt");
    expect(sanitizeFileName('a"b<c>d|e:f*g?.png')).toBe("abcdefg.png");
    const longo = sanitizeFileName(`${"a".repeat(300)}.pdf`);
    expect(longo.length).toBe(120);
    expect(longo.endsWith(".pdf")).toBe(true);
  });

  it("extensionOf e formatBytes", () => {
    expect(extensionOf("A.B.Pdf")).toBe("pdf");
    expect(extensionOf("semextensao")).toBeNull();
    expect(formatBytes(512)).toBe("1 KB");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(3.5 * 1024 * 1024)).toBe("3,5 MB");
  });
});
