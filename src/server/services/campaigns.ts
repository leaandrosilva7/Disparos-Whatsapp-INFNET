import { campaignsData, type CampaignWrite } from "../data/campaigns.ts";
import { groupsData } from "../data/groups.ts";
import { templatesData } from "../data/templates.ts";
import type { AuthUser, CampaignRecord, CampaignStatus } from "../data/types.ts";
import { describeSendWindow, isWindowOpen, nextWindowOpening, parseSendWindow } from "../../lib/send-window.ts";
import { dispatchQueue } from "../dispatch/queue.ts";
import { getDispatchEnv } from "../env.ts";
import type { Db } from "../db/client.ts";
import { badRequest, conflict, notFound } from "../errors.ts";
import { allowedFrom, canDo, type CampaignAction, type MessageStatus } from "../../lib/campaign-rules.ts";
import { assertOwnSector, readScope } from "./access.ts";
import { zapiInstancesService } from "./zapi-instances.ts";

export type CampaignInput = {
  nome: string;
  grupoIds: string[];
  templateId: string | null;
  /** rascunho = salva mesmo incompleta; manual = completa, só dispara no Iniciar; agendar = dispara na data escolhida. */
  modo: "rascunho" | "manual" | "agendar";
  agendadaPara: Date | null;
};

/** Antecedência mínima de um agendamento. */
const MIN_AHEAD_MS = 60_000;

/**
 * Campanha + o que o usuário pode fazer com ela. `podeEditar` é decidido aqui: o ADMIN enxerga campanhas de todos
 * os setores, mas só altera as do próprio setor.
 */
export const campaignView = (c: CampaignRecord, user: AuthUser) => ({ ...c, podeEditar: c.accountId === user.accountId });

const ACTION_ERRORS: Record<Exclude<CampaignAction, "edit">, string> = {
  start: "Esta campanha não pode ser iniciada.",
  pause: "Só é possível pausar campanhas em andamento.",
  resume: "Só é possível retomar campanhas pausadas.",
  cancel: "Esta campanha não pode ser cancelada.",
};
const NEXT_STATUS: Record<Exclude<CampaignAction, "edit">, CampaignStatus> = {
  start: "Em andamento",
  pause: "Pausada",
  resume: "Em andamento",
  cancel: "Cancelada",
};

/** A janela de horário de envio vale para o worker; aqui só se informa a tela. Config inválida não derruba a consulta. */
function sendInfo(status: string) {
  try {
    const env = getDispatchEnv();
    const w = parseSendWindow(env.DISPATCH_WINDOW_START, env.DISPATCH_WINDOW_END, env.DISPATCH_WINDOW_DAYS);
    if (!w) return { foraDaJanela: false, janela: null, reabreEm: null };
    const agora = new Date();
    const fora = status === "Em andamento" && !isWindowOpen(w, agora);
    return { foraDaJanela: fora, janela: describeSendWindow(w), reabreEm: fora ? (nextWindowOpening(w, agora)?.toISOString() ?? null) : null };
  } catch {
    return { foraDaJanela: false, janela: null, reabreEm: null };
  }
}

export const campaignsService = {
  /** ADMIN: todos os setores (ou um, via `contaId`). OPERADOR: só o próprio setor; outro `contaId` é recusado. */
  async list(db: Db, user: AuthUser, opts: { contaId?: string | null } = {}) {
    const scope = readScope(user, opts.contaId);
    return (await campaignsData.list(db, scope)).map((c) => campaignView(c, user));
  },

  async get(db: Db, user: AuthUser, id: string) {
    const c = await campaignsData.find(db, readScope(user), id);
    if (!c) throw notFound("Campanha não encontrada.");
    return campaignView(c, user);
  },

  /** Cria (sem `id`) ou atualiza (com `id`) uma campanha do setor da sessão. */
  async save(db: Db, user: AuthUser, input: CampaignInput, id?: string) {
    const nome = input.nome.trim();
    if (!nome) throw badRequest("Informe o nome da campanha.");
    if (nome.length > 120) throw badRequest("O nome da campanha pode ter até 120 caracteres.");

    return db.transaction(async (tx) => {
      if (id) {
        const atual = await campaignsData.find(tx, readScope(user), id);
        if (!atual) throw notFound("Campanha não encontrada.");
        assertOwnSector(user, atual.accountId);
        if (!canDo(atual.status, "edit")) throw conflict("Esta campanha não pode mais ser editada.", "status_invalido");
      }

      // Grupos e template precisam ser do MESMO setor da sessão; ids de outro setor são tratados como inexistentes.
      const grupoIds = [...new Set(input.grupoIds)];
      const proprios = await groupsData.findOwnedIds(tx, user.accountId, grupoIds);
      if (proprios.length !== grupoIds.length) throw badRequest("Um dos grupos selecionados não existe.");
      const template = input.templateId ? await templatesData.find(tx, { accountId: user.accountId, userId: user.id }, input.templateId) : null;
      if (input.templateId && !template) throw badRequest("O template selecionado não existe.");

      const total = await groupsData.countUniqueContacts(tx, grupoIds);
      if (input.modo !== "rascunho") {
        if (!grupoIds.length || !template) throw badRequest("Selecione grupos e um template.");
        if (total === 0) throw badRequest("Os grupos selecionados não têm contatos.");
      }
      if (input.modo === "agendar") {
        if (!input.agendadaPara || Number.isNaN(input.agendadaPara.getTime())) throw badRequest("Informe a data e o horário do agendamento.");
        if (input.agendadaPara.getTime() < Date.now() + MIN_AHEAD_MS) throw badRequest("Escolha uma data e horário futuros.");
      }

      // Nenhum modo inicia o disparo na criação: "manual" fica como Rascunho até alguém clicar em Iniciar.
      // "agendar" só grava a data: o worker (src/server/dispatch) começa a campanha quando a hora chegar.
      const write: CampaignWrite = {
        nome,
        templateId: template?.id ?? null,
        status: input.modo === "agendar" ? "Agendada" : "Rascunho",
        agendadaPara: input.modo === "agendar" ? input.agendadaPara : null,
        totalContatos: total,
        grupoIds,
      };

      let savedId: string;
      if (id) {
        if (!(await campaignsData.update(tx, user.accountId, id, allowedFrom.edit, write))) {
          throw conflict("Esta campanha não pode mais ser editada.", "status_invalido");
        }
        savedId = id;
      } else {
        savedId = await campaignsData.insert(tx, user.accountId, user.id, write);
      }
      return campaignView((await campaignsData.find(tx, user.accountId, savedId))!, user);
    });
  },

  /** start | pause | resume | cancel. A troca de status é atômica: só ocorre se o status de origem ainda for válido. */
  async act(db: Db, user: AuthUser, id: string, action: Exclude<CampaignAction, "edit">) {
    // Novos disparos (iniciar/retomar) exigem a instância Z-API do responsável configurada, validada e conectada.
    // A consulta à Z-API é feita antes da transação para não segurar uma conexão do banco durante a chamada externa.
    if (action === "start" || action === "resume") {
      const previa = await campaignsData.find(db, readScope(user), id);
      if (!previa) throw notFound("Campanha não encontrada.");
      assertOwnSector(user, previa.accountId);
      if (!canDo(previa.status, action)) throw conflict(ACTION_ERRORS[action], "status_invalido");
      await zapiInstancesService.assertCanDispatch(db, user, previa.responsavelId);
    }
    return db.transaction(async (tx) => {
      const atual = await campaignsData.find(tx, readScope(user), id);
      if (!atual) throw notFound("Campanha não encontrada.");
      assertOwnSector(user, atual.accountId);
      if (!canDo(atual.status, action)) throw conflict(ACTION_ERRORS[action], "status_invalido");

      if (action === "start") {
        const grupoIds = atual.grupos.map((g) => g.id);
        if (!grupoIds.length || !atual.templateId) throw badRequest("Selecione grupos e um template.");
        // A lista de destinatários é CONGELADA agora (um por telefone, lida do banco): mudanças posteriores nos grupos não
        // alteram esta campanha. A transação abaixo desfaz tudo se a troca de status falhar.
        if ((await groupsData.countUniqueContacts(tx, grupoIds)) === 0) throw badRequest("Os grupos desta campanha não têm contatos.");
      }

      const ok = await campaignsData.transition(tx, user.accountId, id, allowedFrom[action], NEXT_STATUS[action], {});
      if (!ok) throw conflict(ACTION_ERRORS[action], "status_invalido");
      if (action === "start") await dispatchQueue.materialize(tx, id);
      if (action === "cancel") await dispatchQueue.cancelPending(tx, id, new Date());
      return campaignView((await campaignsData.find(tx, user.accountId, id))!, user);
    });
  },

  /** Andamento e lista de destinatários de uma campanha (mesmo escopo de leitura da listagem). */
  async messages(db: Db, user: AuthUser, id: string, opts: { status?: MessageStatus | undefined; limit: number; offset: number }) {
    const c = await campaignsData.find(db, readScope(user), id);
    if (!c) throw notFound("Campanha não encontrada.");
    const [resumo, mensagens] = await Promise.all([dispatchQueue.summary(db, id), dispatchQueue.list(db, id, opts)]);
    return { resumo, mensagens, envio: sendInfo(c.status) };
  },

  /**
   * "Reenviar falhas": as mensagens com falha voltam para a fila. Em campanha pausada só recoloca na fila (o envio recomeça
   * em "Retomar"); em andamento, recomeça sozinho; concluída é reaberta e, por voltar a enviar, exige a instância pronta.
   */
  async retryFailures(db: Db, user: AuthUser, id: string) {
    const previa = await campaignsData.find(db, readScope(user), id);
    if (!previa) throw notFound("Campanha não encontrada.");
    assertOwnSector(user, previa.accountId);
    if (previa.status !== "Em andamento" && previa.status !== "Pausada" && previa.status !== "Concluída") {
      throw conflict("Só campanhas em andamento, pausadas ou concluídas podem reenviar falhas.", "status_invalido");
    }
    if (previa.status !== "Pausada") await zapiInstancesService.assertCanDispatch(db, user, previa.responsavelId);
    return db.transaction(async (tx) => {
      const atual = await campaignsData.find(tx, user.accountId, id);
      if (!atual) throw notFound("Campanha não encontrada.");
      const n = await dispatchQueue.requeueFailures(tx, id, new Date());
      if (n === 0) throw conflict("Esta campanha não tem mensagens com falha.", "sem_falhas");
      if (atual.status === "Concluída" && !(await campaignsData.reopen(tx, user.accountId, id))) throw conflict("A campanha mudou de status. Recarregue e tente novamente.", "status_invalido");
      await dispatchQueue.refreshCampaign(tx, id, new Date());
      return campaignView((await campaignsData.find(tx, user.accountId, id))!, user);
    });
  },

  /** Métricas e campanhas recentes, no mesmo escopo da listagem (ADMIN: todos os setores ou um; OPERADOR: o seu). */
  async dashboard(db: Db, user: AuthUser, opts: { contaId?: string | null } = {}) {
    const scope = readScope(user, opts.contaId);
    const [m, recentes, diario] = await Promise.all([campaignsData.metrics(db, scope), campaignsData.list(db, scope, { limit: 5 }), campaignsData.dailyPerformance(db, scope, new Date())]);
    return { metricas: m, recentes: recentes.map((c) => campaignView(c, user)), diario };
  },
};

