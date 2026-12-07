import { z } from "zod";
import { campaignEventStream } from "./eventos.ts";
import type { MessageStatus } from "../../lib/campaign-rules.ts";
import { badRequest } from "../errors.ts";
import { json, readJson } from "../http/api.ts";
import { isUuid, parseId } from "../services/access.ts";
import { campaignsService, type CampaignInput } from "../services/campaigns.ts";
import { optionalAccountId, type Def } from "./kit.ts";

const body = z.object({
  nome: z.string({ required_error: "Informe o nome da campanha.", invalid_type_error: "Nome inválido." }),
  grupoIds: z.array(z.string(), { required_error: "Selecione ao menos um grupo." }).max(100, "Grupos demais."),
  templateId: z.string().nullable().optional(),
  modo: z.enum(["rascunho", "manual", "agendar"], { errorMap: () => ({ message: "Modo de envio inválido." }) }),
  agendadaPara: z.string().nullable().optional(),
});

/** Aceita só instantes com fuso explícito (ISO com Z ou ±hh:mm): hora sem fuso seria ambígua no servidor. */
const WITH_ZONE = /(Z|[+-]\d{2}:\d{2})$/i;

function toInput(b: z.infer<typeof body>): CampaignInput {
  if (b.grupoIds.some((g) => !isUuid(g))) throw badRequest("Um dos grupos selecionados é inválido.");
  if (b.templateId && !isUuid(b.templateId)) throw badRequest("O template selecionado é inválido.");
  let agendadaPara: Date | null = null;
  if (b.agendadaPara) {
    agendadaPara = WITH_ZONE.test(b.agendadaPara) ? new Date(b.agendadaPara) : new Date(Number.NaN);
    if (Number.isNaN(agendadaPara.getTime())) throw badRequest("Data ou horário inválido.");
  }
  return { nome: b.nome, grupoIds: b.grupoIds, templateId: b.templateId || null, modo: b.modo, agendadaPara };
}

const MESSAGE_STATUSES: MessageStatus[] = ["pendente", "enviando", "enviada", "falha", "cancelada"];

const ACTIONS = { iniciar: "start", pausar: "pause", retomar: "resume", cancelar: "cancel" } as const;

export const campaignRoutes: Def[] = [
  {
    method: "GET",
    path: "/campanhas",
    handler: async ({ db, auth, query }) => json({ campanhas: await campaignsService.list(db, auth.user, { contaId: optionalAccountId(query) }) }),
  },
  {
    method: "GET",
    path: "/campanhas/:id",
    handler: async ({ db, auth, params }) => json({ campanha: await campaignsService.get(db, auth.user, parseId(params["id"]!)) }),
  },
  {
    method: "POST",
    path: "/campanhas",
    handler: async ({ request, db, auth }) =>
      json({ campanha: await campaignsService.save(db, auth.user, toInput(await readJson(request, body))) }, { status: 201 }),
  },
  {
    method: "PUT",
    path: "/campanhas/:id",
    handler: async ({ request, db, auth, params }) =>
      json({ campanha: await campaignsService.save(db, auth.user, toInput(await readJson(request, body)), parseId(params["id"]!)) }),
  },
  // Atualização em tempo real (Server-Sent Events): avisa quais campanhas mudaram. Ver eventos.ts.
  { method: "GET", path: "/eventos", handler: async (c) => campaignEventStream(c) },
  {
    // Andamento (contagem por status) e lista de destinatários, paginada e filtrável por status.
    method: "GET",
    path: "/campanhas/:id/mensagens",
    handler: async ({ db, auth, params, query }) => {
      const status = query.get("status");
      if (status !== null && !MESSAGE_STATUSES.includes(status as MessageStatus)) throw badRequest("Status inválido.");
      const limit = Number(query.get("limite") ?? 50);
      const pagina = Number(query.get("pagina") ?? 0);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(pagina) || pagina < 0 || pagina > 100_000) throw badRequest("Paginação inválida.");
      const r = await campaignsService.messages(db, auth.user, parseId(params["id"]!), { status: (status as MessageStatus | null) ?? undefined, limit, offset: pagina * limit });
      return json(r);
    },
  },
  {
    method: "POST",
    path: "/campanhas/:id/reenviar-falhas",
    handler: async ({ db, auth, params }) => json({ campanha: await campaignsService.retryFailures(db, auth.user, parseId(params["id"]!)) }),
  },
  ...(Object.entries(ACTIONS) as [keyof typeof ACTIONS, (typeof ACTIONS)[keyof typeof ACTIONS]][]).map(
    ([verbo, action]): Def => ({
      method: "POST",
      path: `/campanhas/:id/${verbo}`,
      handler: async ({ db, auth, params }) => json({ campanha: await campaignsService.act(db, auth.user, parseId(params["id"]!), action) }),
    }),
  ),
  {
    method: "GET",
    path: "/dashboard",
    handler: async ({ db, auth, query }) => json(await campaignsService.dashboard(db, auth.user, { contaId: optionalAccountId(query) })),
  },
];
