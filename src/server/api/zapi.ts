import { z } from "zod";
import { json, readJson } from "../http/api.ts";
import { parseId } from "../services/access.ts";
import { zapiInstancesService } from "../services/zapi-instances.ts";
import type { Def } from "./kit.ts";

// Os tokens só entram aqui (PUT) e nunca voltam: toda resposta traz apenas o estado.
const credenciais = z
  .object({
    instanceId: z.string({ invalid_type_error: "ID da instância inválido." }).max(255, "ID da instância inválido.").optional(),
    token: z.string({ invalid_type_error: "Token inválido." }).max(255, "Token inválido.").optional(),
    clientToken: z.string({ invalid_type_error: "Client-Token inválido." }).max(255, "Client-Token inválido.").optional(),
  })
  .strict("Campo desconhecido.");

/** Instância Z-API de cada usuário: tudo restrito ao ADMIN. */
export const zapiRoutes: Def[] = [
  {
    method: "GET",
    path: "/admin/usuarios/:id/instancia-zapi",
    roles: ["ADMIN"],
    handler: async ({ db, auth, params }) => json({ instanciaZapi: await zapiInstancesService.get(db, auth.user, parseId(params["id"]!)) }),
  },
  {
    method: "PUT",
    path: "/admin/usuarios/:id/instancia-zapi",
    roles: ["ADMIN"],
    handler: async ({ request, db, auth, params }) =>
      json({ instanciaZapi: await zapiInstancesService.save(db, auth.user, parseId(params["id"]!), await readJson(request, credenciais)) }),
  },
  {
    method: "DELETE",
    path: "/admin/usuarios/:id/instancia-zapi",
    roles: ["ADMIN"],
    handler: async ({ db, auth, params }) => json({ instanciaZapi: await zapiInstancesService.remove(db, auth.user, parseId(params["id"]!)) }),
  },
  {
    method: "POST",
    path: "/admin/usuarios/:id/instancia-zapi/testar",
    roles: ["ADMIN"],
    handler: async ({ db, auth, params }) => json({ instanciaZapi: await zapiInstancesService.check(db, auth.user, parseId(params["id"]!)) }),
  },
];
