/**
 * Anexos de template: quais arquivos são aceitos, limites de tamanho e conferência do conteúdo.
 * Compartilhado: a tela valida ANTES de enviar (resposta imediata ao usuário); o servidor valida de novo (é ele quem vale).
 * A extensão decide o tipo; o `mime` informado pelo navegador só é aceito se combinar; e os primeiros bytes do arquivo
 * precisam ser coerentes com a extensão (um .pdf que não começa como PDF é recusado).
 */
export type AttachmentKind = "imagem" | "documento" | "audio";

const MB = 1024 * 1024;

type Def = { tipo: AttachmentKind; mimes: string[]; max: number; rotulo: string };

export const ATTACHMENT_TYPES: Record<string, Def> = {
  jpg: { tipo: "imagem", mimes: ["image/jpeg"], max: 5 * MB, rotulo: "JPEG" },
  jpeg: { tipo: "imagem", mimes: ["image/jpeg"], max: 5 * MB, rotulo: "JPEG" },
  png: { tipo: "imagem", mimes: ["image/png"], max: 5 * MB, rotulo: "PNG" },
  webp: { tipo: "imagem", mimes: ["image/webp"], max: 5 * MB, rotulo: "WebP" },
  pdf: { tipo: "documento", mimes: ["application/pdf"], max: 10 * MB, rotulo: "PDF" },
  doc: { tipo: "documento", mimes: ["application/msword"], max: 10 * MB, rotulo: "Word" },
  docx: { tipo: "documento", mimes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"], max: 10 * MB, rotulo: "Word" },
  xls: { tipo: "documento", mimes: ["application/vnd.ms-excel"], max: 10 * MB, rotulo: "Excel" },
  xlsx: { tipo: "documento", mimes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], max: 10 * MB, rotulo: "Excel" },
  ppt: { tipo: "documento", mimes: ["application/vnd.ms-powerpoint"], max: 10 * MB, rotulo: "PowerPoint" },
  pptx: { tipo: "documento", mimes: ["application/vnd.openxmlformats-officedocument.presentationml.presentation"], max: 10 * MB, rotulo: "PowerPoint" },
  txt: { tipo: "documento", mimes: ["text/plain"], max: 10 * MB, rotulo: "Texto" },
  csv: { tipo: "documento", mimes: ["text/csv", "application/csv", "text/plain"], max: 10 * MB, rotulo: "CSV" },
  mp3: { tipo: "audio", mimes: ["audio/mpeg", "audio/mp3"], max: 5 * MB, rotulo: "MP3" },
  ogg: { tipo: "audio", mimes: ["audio/ogg", "application/ogg"], max: 5 * MB, rotulo: "OGG" },
  m4a: { tipo: "audio", mimes: ["audio/mp4", "audio/x-m4a", "audio/m4a"], max: 5 * MB, rotulo: "M4A" },
};

/** Lista para mostrar ao usuário, ex.: "imagens (JPG, PNG, WebP), documentos (...) e áudios (...)". */
export const ATTACHMENT_HELP = "Imagem (JPG, PNG, WebP; até 5 MB), documento (PDF, Word, Excel, PowerPoint, TXT, CSV; até 10 MB) ou áudio (MP3, OGG, M4A; até 5 MB).";
/** Valor para o atributo `accept` do campo de arquivo. */
export const ATTACHMENT_ACCEPT = Object.keys(ATTACHMENT_TYPES).map((e) => `.${e}`).join(",");

export type AttachmentInfo = { tipo: AttachmentKind; extensao: string; mime: string; maxBytes: number };

/** "Relatório final.PDF" -> "pdf"; sem extensão -> null. */
export const extensionOf = (nome: string) => {
  const m = /\.([A-Za-z0-9]{2,5})$/.exec(nome.trim());
  return m ? m[1]!.toLowerCase() : null;
};

/** Nome seguro para guardar e para exibir: sem caminho, sem caracteres de controle, no máximo 120 caracteres. */
export function sanitizeFileName(nome: string): string {
  const base = nome.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const limpo = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").replace(/\s+/g, " ").trim();
  if (limpo.length <= 120) return limpo;
  const ext = extensionOf(limpo);
  return ext ? `${limpo.slice(0, 120 - ext.length - 1)}.${ext}` : limpo.slice(0, 120);
}

/** Decide se o arquivo é aceito pelo nome e tipo informados. O tamanho é conferido à parte (`maxBytes`). */
export function classifyAttachment(nome: string, mime: string): { ok: true; info: AttachmentInfo } | { ok: false; erro: string } {
  const ext = extensionOf(nome);
  const def = ext ? ATTACHMENT_TYPES[ext] : undefined;
  if (!ext || !def) return { ok: false, erro: `Tipo de arquivo não aceito. ${ATTACHMENT_HELP}` };
  const m = mime.trim().toLowerCase().split(";")[0]!;
  // Navegadores às vezes mandam o tipo vazio ou genérico para docx/csv; vazio e octet-stream valem, qualquer outro tem de combinar.
  if (m && m !== "application/octet-stream" && !def.mimes.includes(m)) return { ok: false, erro: "O tipo do arquivo não combina com a extensão." };
  return { ok: true, info: { tipo: def.tipo, extensao: ext === "jpeg" ? "jpg" : ext, mime: def.mimes[0]!, maxBytes: def.max } };
}

const starts = (b: Uint8Array, ...bytes: number[]) => bytes.every((x, i) => b[i] === x);
const ascii = (b: Uint8Array, from: number, texto: string) => [...texto].every((c, i) => b[from + i] === c.charCodeAt(0));

/** Os primeiros bytes combinam com o que a extensão promete? (Não é antivírus: só impede arquivo trocado de nome.) */
export function contentMatchesExtension(extensao: string, b: Uint8Array): boolean {
  if (b.length < 4) return false;
  switch (extensao) {
    case "jpg":
    case "jpeg":
      return starts(b, 0xff, 0xd8, 0xff);
    case "png":
      return starts(b, 0x89, 0x50, 0x4e, 0x47);
    case "webp":
      return ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP");
    case "pdf":
      return ascii(b, 0, "%PDF");
    case "docx":
    case "xlsx":
    case "pptx":
      return starts(b, 0x50, 0x4b, 0x03, 0x04); // zip
    case "doc":
    case "xls":
    case "ppt":
      return starts(b, 0xd0, 0xcf, 0x11, 0xe0); // OLE2
    case "mp3":
      return ascii(b, 0, "ID3") || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0);
    case "ogg":
      return ascii(b, 0, "OggS");
    case "m4a":
      return ascii(b, 4, "ftyp");
    case "txt":
    case "csv":
      // Texto puro: nada de byte nulo nos primeiros 2 KB (isso indicaria binário disfarçado).
      return !b.subarray(0, 2048).includes(0);
    default:
      return false;
  }
}

export const formatBytes = (n: number) => (n >= MB ? `${(n / MB).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
