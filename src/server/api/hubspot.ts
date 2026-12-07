import { z } from "zod";
import { badRequest } from "../errors.ts";
import { json, readJson } from "../http/api.ts";
import { hubspotClient } from "../services/hubspot-client.ts";
import type { Def } from "./kit.ts";

const DIGITS = /^\d{1,20}$/;
const ids = z.object({ ids: z.array(z.string().max(30), { required_error: "Informe os contatos.", invalid_type_error: "Informe os contatos." }).max(1000, "Contatos demais de uma vez.") });

/**
 * O navegador consulta o HubSpot SOMENTE por aqui (leitura). Qualquer usuário logado pode importar para os grupos do próprio
 * setor; o que vale para as campanhas é o que é salvo no banco ao adicionar ao grupo (POST /grupos/:id/contatos).
 */
export const hubspotRoutes: Def[] = [
  {
    method: "GET",
    path: "/hubspot/listas",
    handler: async ({ query }) => {
      const q = (query.get("q") ?? "").trim().slice(0, 200);
      const offset = Number(query.get("offset") ?? 0);
      if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000) throw badRequest("Página inválida.");
      return json(await hubspotClient.searchLists(q, offset));
    },
  },
  {
    method: "GET",
    path: "/hubspot/listas/:id/contatos",
    handler: async ({ params, query }) => {
      const id = params["id"]!;
      if (!DIGITS.test(id)) throw badRequest("Lista inválida.");
      const after = query.get("after");
      if (after !== null && !/^[A-Za-z0-9_.=-]{1,200}$/.test(after)) throw badRequest("Página inválida.");
      return json(await hubspotClient.getListContacts(id, after ?? undefined));
    },
  },
  {
    method: "POST",
    path: "/hubspot/contatos",
    handler: async ({ request }) => {
      const { ids: lista } = await readJson(request, ids, { maxBytes: 64 * 1024 });
      return json({ contatos: await hubspotClient.getContactsByIds(lista) });
    },
  },
];
