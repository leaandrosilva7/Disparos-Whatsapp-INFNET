import { z } from "zod";
import { json, readJson } from "../http/api.ts";
import { parseId } from "../services/access.ts";
import { attachmentBody, ATTACHMENT_REQUEST_MAX, templateAttachmentsService } from "../services/template-attachments.ts";
import { templatesService } from "../services/templates.ts";
import type { Def } from "./kit.ts";

const body = z.object({
  nome: z.string({ required_error: "Informe o nome do template.", invalid_type_error: "Nome inválido." }),
  conteudo: z.string({ required_error: "Escreva a mensagem do template.", invalid_type_error: "Mensagem inválida." }),
  /** Compartilhar com o setor. Ausente: criação = exclusivo; edição = mantém. */
  compartilhado: z.boolean({ invalid_type_error: "Valor inválido para compartilhar." }).optional(),
});

export const templateRoutes: Def[] = [
  { method: "GET", path: "/templates", handler: async ({ db, auth }) => json({ templates: await templatesService.list(db, auth.user) }) },
  {
    method: "POST",
    path: "/templates",
    handler: async ({ request, db, auth }) => json({ template: await templatesService.create(db, auth.user, await readJson(request, body)) }, { status: 201 }),
  },
  {
    method: "PUT",
    path: "/templates/:id",
    handler: async ({ request, db, auth, params }) =>
      json({ template: await templatesService.update(db, auth.user, parseId(params["id"]!), await readJson(request, body)) }),
  },
  {
    method: "DELETE",
    path: "/templates/:id",
    handler: async ({ db, auth, params }) => {
      await templatesService.remove(db, auth.user, parseId(params["id"]!));
      return json({ ok: true });
    },
  },
  {
    // Anexo do template (um por template): envia, baixa e remove. O arquivo vai em base64 dentro do JSON.
    method: "PUT",
    path: "/templates/:id/anexo",
    handler: async ({ request, db, auth, params }) => {
      const meta = await templateAttachmentsService.set(db, auth.user, parseId(params["id"]!), await readJson(request, attachmentBody, { maxBytes: ATTACHMENT_REQUEST_MAX }));
      return json({ anexo: meta });
    },
  },
  {
    method: "GET",
    path: "/templates/:id/anexo",
    handler: async ({ db, auth, params }) => {
      const a = await templateAttachmentsService.get(db, auth.user, parseId(params["id"]!));
      const ascii = a.nome.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
      return new Response(new Uint8Array(a.conteudo), {
        headers: {
          "content-type": a.mime,
          // Imagem e áudio podem aparecer na tela; documento só baixa. `nosniff` + CSP/sandbox: o navegador nunca "interpreta" o arquivo.
          "content-disposition": `${a.tipo === "documento" ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.nome)}`,
          "content-length": String(a.conteudo.length),
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox",
          "cache-control": "private, no-store",
        },
      });
    },
  },
  {
    method: "DELETE",
    path: "/templates/:id/anexo",
    handler: async ({ db, auth, params }) => {
      await templateAttachmentsService.remove(db, auth.user, parseId(params["id"]!));
      return json({ ok: true });
    },
  },
];
