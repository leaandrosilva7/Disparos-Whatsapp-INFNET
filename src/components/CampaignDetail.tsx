import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Ban, Check, CheckCheck, ChevronLeft, ChevronRight, Clock, Eye, Loader2, MessageCircle, RotateCcw, Send, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/PageHeader";
import { PAUSE_REASONS, SEND_ERRORS } from "@/lib/campaign-rules";
import { formatDateTime } from "@/lib/format";
import type { Campaign } from "@/services/mock-data";
import { liveBus } from "@/services/live";
import { campaignsRepo, type MessagesPage, type MessageStatus } from "@/services/repository";

const PAGE = 50;

const STATUS_LABEL: Record<MessageStatus, string> = { pendente: "Na fila", enviando: "Enviando", enviada: "Enviada", falha: "Falha", cancelada: "Cancelada" };
const STATUS_ICON: Record<MessageStatus, LucideIcon> = { pendente: Clock, enviando: Loader2, enviada: Check, falha: AlertTriangle, cancelada: Ban };
const STATUS_STYLE: Record<MessageStatus, string> = {
  pendente: "text-muted-foreground",
  enviando: "text-primary",
  enviada: "text-emerald-600 dark:text-emerald-400",
  falha: "text-destructive",
  cancelada: "text-muted-foreground line-through",
};

/** +5521988911001 -> +55 21 98891-1001 (se não for esse formato, mostra como veio). */
const fone = (t: string) => t.replace(/^\+55(\d{2})(\d{5})(\d{4})$/, "+55 $1 $2-$3");

/** Um número do painel: ícone num círculo colorido ao lado, número em destaque e o nome embaixo. */
function Contador({ nome, Icone, n, cor, fundo }: { nome: string; Icone: LucideIcon; n: number | undefined; cor: string; fundo: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border p-3">
      <span className={`flex size-9 shrink-0 items-center justify-center rounded-full ${fundo}`}>
        <Icone className={`size-4 ${cor}`} aria-hidden />
      </span>
      {/* No HTML o nome vem primeiro (semântica de lista de descrição); a ordem visual (número em cima) é invertida por CSS. */}
      <div className="flex min-w-0 flex-col-reverse">
        <dt className="truncate text-xs text-muted-foreground">{nome}</dt>
        <dd className="text-lg font-semibold leading-tight tabular-nums">{n === undefined ? "–" : n.toLocaleString("pt-BR")}</dd>
      </div>
    </div>
  );
}

type Props = { campaign: Campaign | null; onClose: () => void };

/** Painel lateral com o andamento de uma campanha e o resultado de cada destinatário. Atualiza sozinho enquanto ela envia. */
export function CampaignDetail({ campaign, onClose }: Props) {
  const [filtro, setFiltro] = useState<"todas" | MessageStatus>("todas");
  const [pagina, setPagina] = useState(0);
  const [dados, setDados] = useState<MessagesPage | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const [busy, setBusy] = useState(false);

  const id = campaign?.id;
  const status = campaign?.status;
  const carregar = useCallback(async () => {
    if (!id) return;
    try {
      setDados(await campaignsRepo.messages(id, { status: filtro === "todas" ? undefined : filtro, pagina }));
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar as mensagens.");
    }
  }, [id, filtro, pagina]);

  useEffect(() => {
    setDados(null);
    void carregar();
  }, [carregar]);
  // Em tempo real: recarrega quando o servidor avisa que ESTA campanha mudou (ids vazio = conferência periódica de segurança).
  useEffect(() => {
    if (!id || status !== "Em andamento") return;
    return liveBus.subscribe((ids) => {
      if (ids.length === 0 || ids.includes(id)) void carregar();
    });
  }, [id, status, carregar]);
  // Ao abrir outra campanha, volta ao começo.
  useEffect(() => {
    setFiltro("todas");
    setPagina(0);
  }, [id]);

  if (!campaign) return <Sheet open={false} onOpenChange={() => onClose()} />;

  const resumo = dados?.resumo;
  const noFiltro = resumo ? (filtro === "todas" ? Object.values(resumo).reduce((a, b) => a + b, 0) : resumo[filtro]) : 0;
  const ultimaPagina = Math.max(0, Math.ceil(noFiltro / PAGE) - 1);
  const feitos = campaign.enviados + campaign.falhas;
  const percentual = campaign.totalContatos ? Math.min(100, Math.round((feitos / campaign.totalContatos) * 100)) : 0;
  const podeReenviar = campaign.podeEditar && campaign.falhas > 0 && ["Em andamento", "Pausada", "Concluída"].includes(campaign.status);
  const motivoPausa = campaign.status === "Pausada" && campaign.pausaMotivo ? (PAUSE_REASONS[campaign.pausaMotivo] ?? "A campanha foi pausada automaticamente.") : null;

  const reenviar = async () => {
    setBusy(true);
    try {
      await campaignsRepo.retryFailures(campaign.id);
      toast.success("Mensagens com falha voltaram para a fila");
      setConfirmar(false);
      setPagina(0);
      await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível reenviar.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Sheet open onOpenChange={(o) => !o && onClose()}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2"><Eye className="size-5 shrink-0 text-muted-foreground" aria-hidden /> {campaign.nome}</SheetTitle>
            <SheetDescription>Andamento do envio e resultado de cada contato</SheetDescription>
          </SheetHeader>

          <div className="mt-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <StatusBadge status={campaign.status} />
              <span className="text-sm tabular-nums text-muted-foreground">
                {feitos.toLocaleString("pt-BR")} de {campaign.totalContatos.toLocaleString("pt-BR")} processados ({percentual}%)
              </span>
            </div>
            <Progress value={percentual} aria-label="Andamento da campanha" />

            {motivoPausa && (
              <p role="status" className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {motivoPausa}
              </p>
            )}

            {dados?.envio.foraDaJanela && (
              <p role="status" className="flex gap-2 rounded-md border border-sky-300 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200">
                <Clock className="mt-0.5 size-4 shrink-0" />
                <span>
                  Fora do horário de envio ({dados.envio.janela}). A campanha continua em andamento e retoma {dados.envio.reabreEm ? `em ${formatDateTime(dados.envio.reabreEm)}` : "quando o horário abrir"}.
                </span>
              </p>
            )}

            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Contador nome="Enviadas" Icone={Send} n={resumo?.enviada} cor="text-emerald-600 dark:text-emerald-400" fundo="bg-emerald-100 dark:bg-emerald-950" />
              <Contador nome="Na fila" Icone={Clock} n={resumo ? resumo.pendente + resumo.enviando : undefined} cor="text-muted-foreground" fundo="bg-muted" />
              <Contador nome="Falhas" Icone={AlertTriangle} n={resumo?.falha} cor="text-destructive" fundo="bg-red-100 dark:bg-red-950" />
              <Contador nome="Canceladas" Icone={Ban} n={resumo?.cancelada} cor="text-muted-foreground" fundo="bg-muted" />
            </dl>

            {campaign.enviados > 0 && (
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {/* Dois tiques cinza = entregue; dois tiques azuis = lida, como no WhatsApp. */}
                <Contador nome="Entregues" Icone={CheckCheck} n={campaign.entregues} cor="text-muted-foreground" fundo="bg-muted" />
                <Contador nome="Lidas" Icone={CheckCheck} n={campaign.lidos} cor="text-sky-500" fundo="bg-sky-100 dark:bg-sky-950" />
                <Contador nome="Respostas" Icone={MessageCircle} n={campaign.respostas} cor="text-primary" fundo="bg-primary/10" />
              </dl>
            )}

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <Select value={filtro} onValueChange={(v) => { setFiltro(v as typeof filtro); setPagina(0); }}>
                <SelectTrigger className="sm:w-48" aria-label="Filtrar por status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todas">Todos os contatos</SelectItem>
                  {(Object.keys(STATUS_LABEL) as MessageStatus[]).map((s) => <SelectItem key={s} value={s}>{STATUS_LABEL[s]}</SelectItem>)}
                </SelectContent>
              </Select>
              {podeReenviar && (
                <Button variant="outline" size="sm" onClick={() => setConfirmar(true)}><RotateCcw /> Reenviar falhas</Button>
              )}
            </div>

            {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Contato</TableHead>
                  <TableHead className="text-center">Status</TableHead>
                  <TableHead className="hidden text-center sm:table-cell">Tentativas</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados?.mensagens.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell>
                      <p className="font-medium">{m.nome || "Sem nome"}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">{fone(m.telefone)}</p>
                      {m.erroCodigo && <p className="mt-0.5 text-xs text-destructive">{SEND_ERRORS[m.erroCodigo] ?? m.erroCodigo}</p>}
                    </TableCell>
                    <TableCell className={`text-center text-sm font-medium ${STATUS_STYLE[m.status]}`}>
                      {(() => {
                        const Icone = STATUS_ICON[m.status];
                        return <Icone className={`mr-1 inline size-3.5 align-[-2px] ${m.status === "enviando" ? "animate-spin" : ""}`} aria-hidden />;
                      })()}
                      {STATUS_LABEL[m.status]}
                      {m.enviadaEm && <p className="text-xs font-normal text-muted-foreground">{formatDateTime(m.enviadaEm)}</p>}
                      {m.status === "enviada" && (
                        <p className="text-xs font-normal text-muted-foreground">
                          {[m.entregueEm && "Entregue", m.lidaEm && "Lida", m.respondidaEm && "Respondeu"].filter(Boolean).join(" · ") || "Aguardando entrega"}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="hidden text-center tabular-nums sm:table-cell">{m.tentativas}</TableCell>
                  </TableRow>
                ))}
                {dados && !dados.mensagens.length && (
                  <TableRow>
                    <TableCell colSpan={3} className="py-8 text-center text-sm text-muted-foreground">
                      {resumo && Object.values(resumo).every((n) => n === 0) ? "Os contatos aparecem aqui assim que a campanha for iniciada." : "Nenhum contato neste filtro."}
                    </TableCell>
                  </TableRow>
                )}
                {!dados && !erro && (
                  <TableRow>
                    <TableCell colSpan={3} className="py-8 text-center"><Loader2 className="mx-auto animate-spin text-muted-foreground" /></TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>

            {noFiltro > PAGE && (
              <div className="flex items-center justify-between text-sm">
                <Button variant="outline" size="sm" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}><ChevronLeft /> Anterior</Button>
                <span className="text-muted-foreground">Página {pagina + 1} de {ultimaPagina + 1}</span>
                <Button variant="outline" size="sm" disabled={pagina >= ultimaPagina} onClick={() => setPagina((p) => p + 1)}>Próxima <ChevronRight /></Button>
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirmar} onOpenChange={(o) => !o && !busy && setConfirmar(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reenviar as mensagens com falha?</AlertDialogTitle>
            <AlertDialogDescription>
              Elas voltam para a fila e são enviadas de novo. Atenção: quando o motivo é “não respondeu a tempo” ou “envio interrompido”, a mensagem pode já ter chegado ao contato. Confira no WhatsApp antes de reenviar.
              {campaign.status === "Concluída" && " A campanha será reaberta."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Voltar</AlertDialogCancel>
            <Button disabled={busy} onClick={() => void reenviar()}>{busy && <Loader2 className="animate-spin" />} Reenviar</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
