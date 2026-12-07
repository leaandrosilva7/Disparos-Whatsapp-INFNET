import { z } from "zod";
import type { AdminUserRecord } from "../data/types.ts";
import { json, readJson } from "../http/api.ts";
import { isUuid, parseId } from "../services/access.ts";
import { auditService } from "../services/audit.ts";
import { changeOwnPassword } from "../services/auth.ts";
import { sectorsService } from "../services/sectors.ts";
import { systemService } from "../services/system.ts";
import { usersService } from "../services/users.ts";
import { zapiInstancesService, type ZapiResumo } from "../services/zapi-instances.ts";
import { badRequest } from "../errors.ts";
import type { Def } from "./kit.ts";

const setorId = z.string({ invalid_type_error: "Setor inválido." }).refine(isUuid, "Setor inválido.");

const newUser = z.object({
  nome: z.string({ required_error: "Informe o nome.", invalid_type_error: "Nome inválido." }),
  email: z.string({ required_error: "Informe o e-mail.", invalid_type_error: "E-mail inválido." }),
  senha: z.string({ required_error: "Informe a senha.", invalid_type_error: "Senha inválida." }).max(200, "Senha inválida."),
  setorId: setorId,
});
// `role` não existe nestes schemas de propósito: o papel nunca é aceito de fora.
const patchUser = z.object({
  nome: z.string().optional(),
  email: z.string().optional(),
  setorId: setorId.optional(),
  ativo: z.boolean().optional(),
  senha: z.string().max(200, "Senha inválida.").optional(),
});
const newSector = z.object({ nome: z.string({ required_error: "Informe o nome do setor.", invalid_type_error: "Nome inválido." }) });
const patchSector = z.object({
  nome: z.string().optional(),
  ativo: z.boolean().optional(),
  whatsappNumero: z.string().nullable().optional(),
});

const publicUser = (u: AdminUserRecord, instanciaZapi: ZapiResumo) => ({
  id: u.id,
  nome: u.nome,
  email: u.email,
  role: u.role,
  ativo: u.ativo,
  ultimoLoginEm: u.ultimoLoginEm,
  /** Tem senha temporária: ainda não trocou por uma própria. */
  trocaPendente: u.mustChangePassword,
  conta: { id: u.accountId, nome: u.accountNome },
  instanciaZapi,
});

/** Remove chaves `undefined` (o tipo exige `exactOptionalPropertyTypes`). */
const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };

const trocaSenhaBody = z.object({
  senhaAtual: z.string({ required_error: "Informe a senha atual.", invalid_type_error: "Senha atual inválida." }).min(1, "Informe a senha atual.").max(200, "Senha atual inválida."),
  novaSenha: z.string({ required_error: "Informe a nova senha.", invalid_type_error: "Nova senha inválida." }).max(200, "Nova senha inválida."),
});

export const adminRoutes: Def[] = [
  { method: "GET", path: "/admin/setores", roles: ["ADMIN"], handler: async ({ db, auth }) => json({ setores: await sectorsService.list(db, auth.user) }) },
  {
    method: "POST",
    path: "/admin/setores",
    roles: ["ADMIN"],
    handler: async ({ request, db, auth }) => json({ setor: await sectorsService.create(db, auth.user, (await readJson(request, newSector)).nome) }, { status: 201 }),
  },
  {
    method: "PATCH",
    path: "/admin/setores/:id",
    roles: ["ADMIN"],
    handler: async ({ request, db, auth, params }) =>
      json({ setor: await sectorsService.update(db, auth.user, parseId(params["id"]!), defined(await readJson(request, patchSector))) }),
  },
  {
    method: "DELETE",
    path: "/admin/setores/:id",
    roles: ["ADMIN"],
    handler: async ({ db, auth, params }) => {
      await sectorsService.remove(db, auth.user, parseId(params["id"]!));
      return json({ ok: true });
    },
  },
  {
    method: "GET",
    path: "/admin/usuarios",
    roles: ["ADMIN"],
    handler: async ({ db, auth }) => {
      const [usuarios, resumos] = await Promise.all([usersService.list(db, auth.user), zapiInstancesService.listResumos(db, auth.user)]);
      const vazio = { configurada: false, status: "nao_configurada", validada: false, validadoEm: null, verificadoEm: null, numero: null, mensagem: null } as const;
      return json({ usuarios: usuarios.map((u) => publicUser(u, resumos.get(u.id) ?? vazio)) });
    },
  },
  {
    method: "POST",
    path: "/admin/usuarios",
    roles: ["ADMIN"],
    handler: async ({ request, db, auth }) => {
      const b = await readJson(request, newUser);
      const u = await usersService.create(db, auth.user, b);
      return json({ usuario: { id: u.id, nome: u.nome, email: u.email, role: u.role, ativo: u.ativo, conta: { id: u.accountId } } }, { status: 201 });
    },
  },
  {
    method: "PATCH",
    path: "/admin/usuarios/:id",
    roles: ["ADMIN"],
    handler: async ({ request, db, auth, params }) => {
      const b = defined(await readJson(request, patchUser));
      if (!Object.keys(b).length) throw badRequest("Nada para alterar.");
      const u = await usersService.update(db, auth.user, parseId(params["id"]!), b);
      return json({ usuario: { id: u.id, nome: u.nome, email: u.email, role: u.role, ativo: u.ativo, conta: { id: u.accountId } } });
    },
  },
  // Número e aptidão da PRÓPRIA instância Z-API (qualquer papel). O número vem da instância e só o ADMIN o configura.
  // Página do ADMIN: trilha de auditoria (filtros por período, ação, origem e usuário) e saúde do sistema.
  {
    // Recuperação de acesso sem e-mail: gera uma senha temporária (devolvida UMA vez, nunca guardada em claro).
    method: "POST",
    path: "/admin/usuarios/:id/senha-temporaria",
    roles: ["ADMIN"],
    handler: async ({ db, auth, params }) => {
      const senhaTemporaria = await usersService.resetPassword(db, auth.user, parseId(params["id"]!));
      return json({ senhaTemporaria }, { headers: { "cache-control": "no-store" } });
    },
  },
  {
    // O próprio usuário troca a senha (exige a atual). Também é a ÚNICA ação liberada enquanto a senha for temporária.
    method: "POST",
    path: "/conta/senha",
    handler: async ({ request, db, auth }) => {
      const b = await readJson(request, trocaSenhaBody);
      await changeOwnPassword(db, auth.user, auth.token, { atual: b.senhaAtual, nova: b.novaSenha });
      return json({ ok: true });
    },
  },
  { method: "GET", path: "/admin/auditoria", roles: ["ADMIN"], handler: async ({ db, query }) => json(await auditService.list(db, query)) },
  { method: "GET", path: "/admin/sistema", roles: ["ADMIN"], handler: async ({ db }) => json(await systemService.status(db)) },
  { method: "GET", path: "/conta/whatsapp", handler: async ({ db, auth }) => json(await zapiInstancesService.ownStatus(db, auth.user)) },
];
