import { AppError } from "../errors.ts";
import { authenticate } from "../services/auth.ts";
import { readScope } from "../services/access.ts";
import type { Ctx } from "./kit.ts";

/**
 * Atualização em tempo real das campanhas (Server-Sent Events). O navegador abre UMA conexão e recebe um aviso curto sempre
 * que uma campanha do seu escopo muda (status ou contadores); ele então recarrega o que mudou pelas rotas normais, que já
 * aplicam todas as regras de acesso. Por isso o aviso carrega só ids, nunca dados.
 *
 * O servidor consulta o banco a cada `intervalMs` (uma consulta leve por conexão) e só escreve quando algo mudou. O worker é
 * outro processo, então não há como ele "empurrar" direto; consultar o banco é o que mantém os dois desacoplados.
 *
 * Protegido por: sessão (a rota passa pelo despachante da API), escopo de setor (ADMIN vê todos), no máximo
 * `MAX_PER_USER` conexões por usuário e revalidação da sessão a cada minuto (sessão encerrada fecha o fluxo).
 */
const MAX_PER_USER = 5;
const open = new Map<string, number>();

type Timing = { intervalMs?: number; keepAliveMs?: number; revalidateMs?: number };
type Row = { id: string; status: string; enviados: number; falhas: number; entregues: number; lidos: number; respostas: number; total_contatos: number; pausa_motivo: string | null; atualizado_em: Date };

export function campaignEventStream({ db, auth, request }: Pick<Ctx, "db" | "auth" | "request">, timing: Timing = {}): Response {
  const intervalMs = timing.intervalMs ?? 2_000;
  const keepAliveMs = timing.keepAliveMs ?? 25_000;
  const revalidateMs = timing.revalidateMs ?? 60_000;
  const scope = readScope(auth.user);

  const atuais = open.get(auth.user.id) ?? 0;
  if (atuais >= MAX_PER_USER) throw new AppError(429, "muitas_conexoes", "Há abas demais abertas com atualização em tempo real. Feche algumas e recarregue.");
  open.set(auth.user.id, atuais + 1);

  const enc = new TextEncoder();
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let keep: ReturnType<typeof setInterval> | undefined;
  let controller!: ReadableStreamDefaultController<Uint8Array>;

  const stop = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    clearInterval(keep);
    const n = (open.get(auth.user.id) ?? 1) - 1;
    if (n <= 0) open.delete(auth.user.id);
    else open.set(auth.user.id, n);
    try {
      controller.close();
    } catch {
      // já fechado pelo cliente
    }
  };
  const send = (texto: string) => {
    try {
      controller.enqueue(enc.encode(texto));
    } catch {
      stop();
    }
  };

  const vistos = new Map<string, string>();
  let primeira = true;
  let falhas = 0;
  let ultimaValidacao = Date.now();

  async function ciclo() {
    if (closed) return;
    try {
      const r = await db.query<Row>(
        `select id, status, enviados, falhas, entregues, lidos, respostas, total_contatos, pausa_motivo, atualizado_em
           from campaigns where ($1::uuid is null or account_id = $1)`,
        [scope],
      );
      const mudou: string[] = [];
      for (const c of r.rows) {
        const assinatura = `${c.status}|${c.enviados}|${c.falhas}|${c.entregues}|${c.lidos}|${c.respostas}|${c.total_contatos}|${c.pausa_motivo ?? ""}|${c.atualizado_em.getTime()}`;
        if (vistos.get(c.id) !== assinatura) {
          vistos.set(c.id, assinatura);
          if (!primeira) mudou.push(c.id);
        }
      }
      primeira = false;
      falhas = 0;
      if (mudou.length) send(`event: campanhas\ndata: ${JSON.stringify({ ids: mudou.slice(0, 200) })}\n\n`);

      if (Date.now() - ultimaValidacao >= revalidateMs) {
        ultimaValidacao = Date.now();
        if (!(await authenticate(db, auth.token))) {
          send("event: sessao_expirada\ndata: {}\n\n");
          return stop();
        }
      }
    } catch {
      if (++falhas >= 5) return stop(); // banco indisponível por muito tempo: fecha; o navegador reconecta sozinho
    }
    if (!closed) timer = setTimeout(() => void ciclo(), intervalMs);
  }

  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      // `retry`: se a conexão cair, o navegador tenta de novo em 3 s. `pronto`: o cliente recarrega os dados (cobre o intervalo
      // entre ele carregar a tela e a conexão abrir).
      send("retry: 3000\n\nevent: pronto\ndata: {}\n\n");
      keep = setInterval(() => send(": ping\n\n"), keepAliveMs);
      void ciclo();
    },
    cancel: stop,
  });
  request.signal.addEventListener("abort", stop, { once: true });

  return new Response(body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no", // proxies não podem segurar o fluxo
    },
  });
}
