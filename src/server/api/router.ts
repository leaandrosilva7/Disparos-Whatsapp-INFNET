import { notFound } from "../errors.ts";
import { AppError } from "../errors.ts";
import { json, requireAuth, requireRole, route } from "../http/api.ts";
import { AUDIT_RULES, auditService } from "../services/audit.ts";
import { adminRoutes } from "./admin.ts";
import { campaignRoutes } from "./campanhas.ts";
import { groupRoutes } from "./grupos.ts";
import { hubspotRoutes } from "./hubspot.ts";
import type { Def } from "./kit.ts";
import { templateRoutes } from "./templates.ts";
import { zapiRoutes } from "./zapi.ts";

const LIBERADAS_COM_SENHA_TEMPORARIA = new Set(["POST /conta/senha", "GET /conta/whatsapp"]);

export const API_ROUTES: Def[] = [...templateRoutes, ...groupRoutes, ...campaignRoutes, ...adminRoutes, ...zapiRoutes, ...hubspotRoutes];

function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/").filter(Boolean);
  const s = path.split("/").filter(Boolean);
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    const seg = p[i]!;
    if (seg.startsWith(":")) params[seg.slice(1)] = decodeURIComponent(s[i]!);
    else if (seg !== s[i]) return null;
  }
  return params;
}

/**
 * Entrada única da API de negócio (`/api/*`, exceto /api/auth/*). Ordem fixa e "negado por padrão":
 *  1) origem (CSRF)  2) sessão válida — qualquer rota, até as inexistentes  3) papel exigido pela rota  4) handler.
 * Rotas novas só existem se estiverem em API_ROUTES; sem `roles`, exigem apenas sessão.
 */
export const apiHandler = route(async (request, db) => {
  const auth = await requireAuth(request, db);
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, "");

  let pathMatched = false;
  for (const def of API_ROUTES) {
    let params: Record<string, string> | null;
    try {
      params = match(def.path, path);
    } catch {
      throw notFound(); // percent-encoding malformado
    }
    if (!params) continue;
    pathMatched = true;
    if (def.method !== request.method) continue;
    // Senha temporária: enquanto não for trocada, a conta só pode trocar a senha (e ver o próprio número, que o menu consulta).
    if (auth.user.mustChangePassword && !LIBERADAS_COM_SENHA_TEMPORARIA.has(`${def.method} ${def.path}`)) {
      throw new AppError(403, "troca_de_senha_obrigatoria", "Defina uma nova senha para continuar usando o sistema.");
    }
    if (def.roles) requireRole(auth, ...def.roles);
    // Auditoria: ações que alteram dados são registradas aqui, num ponto só (só se a resposta for de sucesso).
    const rule = AUDIT_RULES[`${def.method} ${def.path}`];
    const nomeAntes = rule ? await auditService.nameBefore(db, rule, params) : null;
    const res = await def.handler({ request, db, auth, params, query: url.searchParams });
    if (rule && res.status >= 200 && res.status < 300) await auditService.afterRequest(db, auth.user, rule, params, nomeAntes, res);
    return res;
  }
  if (pathMatched) return json({ error: { code: "metodo_nao_permitido", message: "Método não permitido." } }, { status: 405 });
  throw notFound("Recurso não encontrado.");
});

