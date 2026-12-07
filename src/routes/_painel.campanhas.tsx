import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { CalendarClock, CalendarOff, Loader2, Megaphone, MoreHorizontal, Pause, Pencil, Play, Plus, Search, XCircle } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CampaignDetail } from "@/components/CampaignDetail";
import { estadoLista, LoadError, SkeletonRows } from "@/components/LoadStates";
import { clickableRow, ViewDetailsButton } from "@/components/ViewDetailsButton";
import { CampaignForm } from "@/components/CampaignForm";
import { PageHeader, StatusBadge, allStatuses } from "@/components/PageHeader";
import { formatDateTime } from "@/lib/format";
import type { Campaign } from "@/services/mock-data";
import { zapiService, type ConexaoNumero } from "@/services/integrations";
import { hasDetails } from "@/lib/campaign-rules";
import { campaignsRepo, canDo } from "@/services/repository";
import { useStore } from "@/services/store";

export const Route = createFileRoute("/_painel/campanhas")({
  head: () => ({
    meta: [
      { title: "Campanhas — Disparador WhatsApp" },
      { name: "description", content: "Lista de campanhas de WhatsApp." },
      { property: "og:title", content: "Campanhas — Disparador WhatsApp" },
      { property: "og:description", content: "Lista de campanhas de WhatsApp." },
    ],
  }),
  component: Campanhas,
});

type Pending = { campaign: Campaign; action: "start" | "cancel" };

function Campanhas() {
  const { campaigns, loaded, error } = useStore();
  const estado = estadoLista({ loaded, error, total: campaigns.length });
  const { user } = Route.useRouteContext();
  // Aptidão da PRÓPRIA instância Z-API. O servidor revalida tudo; aqui só evitamos oferecer o que será recusado.
  const [conexao, setConexao] = useState<ConexaoNumero | null>(null);
  const carregarConexao = useCallback(() => void zapiService.getConnection().then(setConexao).catch(() => setConexao(null)), []);
  useEffect(carregarConexao, [carregarConexao]);
  const bloqueioDisparo = (c: Campaign) =>
    c.responsavelId !== user.id ? "Somente o responsável pela campanha pode iniciá-la ou retomá-la."
    : conexao?.apta !== true ? "Sua instância Z-API não está configurada, validada e conectada. Procure o administrador."
    : null;
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Campaign | undefined>();
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState("todos");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [detalheId, setDetalheId] = useState<string | null>(null);

  // O andamento das campanhas chega em tempo real pelo layout do painel (services/live.ts).

  const visiveis = campaigns.filter(
    (c) => (filtro === "todos" || c.status === filtro) && c.nome.toLowerCase().includes(busca.toLowerCase()),
  );

  const abrirForm = (c?: Campaign) => { setEditing(c); setFormOpen(true); };

  const executar = async (c: Campaign, action: "start" | "pause" | "resume" | "cancel") => {
    setBusyId(c.id);
    const msgs = { start: "Campanha iniciada", pause: "Campanha pausada", resume: "Campanha retomada", cancel: "Campanha cancelada" };
    try {
      await campaignsRepo[action](c.id);
      toast.success(msgs[action]);
      setPending(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível concluir a operação.");
      carregarConexao(); // o servidor pode ter constatado que a instância caiu
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHeader title="Campanhas" subtitle="Crie, agende e acompanhe seus disparos" action={<Button onClick={() => abrirForm()}><Plus /> Nova campanha</Button>} />

      {loaded && error && <LoadError mensagem={error} temDados={campaigns.length > 0} />}

      {conexao && !conexao.apta && (
        <p role="status" className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          Sua instância Z-API não está configurada, validada e conectada: não é possível iniciar nem retomar campanhas. Procure o administrador.
        </p>
      )}

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar campanha..." value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <Select value={filtro} onValueChange={setFiltro}>
          <SelectTrigger className="sm:w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os status</SelectItem>
            {allStatuses.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Campanha</TableHead>
                <TableHead className="text-center">Enviados</TableHead>
                <TableHead className="hidden text-center md:table-cell">Agendamento</TableHead>
                <TableHead className="text-center">Status</TableHead>
                <TableHead className="text-center">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visiveis.map((c) => {
                const busy = busyId === c.id;
                const bloqueio = bloqueioDisparo(c);
                const detalhes = hasDetails(c);
                const principal = !c.podeEditar ? null : canDo(c.status, "start") ? "start" : canDo(c.status, "pause") ? "pause" : canDo(c.status, "resume") ? "resume" : null;
                return (
                  <TableRow key={c.id} {...clickableRow(detalhes, () => setDetalheId(c.id))}>
                    <TableCell>
                      <p className="font-medium">{c.nome}</p>
                      <p className="text-xs text-muted-foreground">{c.templateNome ?? "Sem template"}{c.contaNome && !c.podeEditar ? ` · Setor: ${c.contaNome}` : ""}</p>
                      {c.status === "Pausada" && c.pausaMotivo && <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">Pausada automaticamente. Veja o motivo nos detalhes.</p>}
                    </TableCell>
                    <TableCell className="text-center tabular-nums">
                      {c.enviados.toLocaleString("pt-BR")}/{c.totalContatos.toLocaleString("pt-BR")}
                      {c.falhas > 0 && <p className="text-xs text-destructive">{c.falhas.toLocaleString("pt-BR")} {c.falhas === 1 ? "falha" : "falhas"}</p>}
                    </TableCell>
                    <TableCell className="hidden text-center md:table-cell">
                      {c.agendadaPara ? (
                        <span className="inline-flex items-center gap-1.5 text-sm font-medium">
                          <CalendarClock className="size-4 text-primary" /> {formatDateTime(c.agendadaPara)}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-sm text-foreground/70">
                          <CalendarOff className="size-4" /> Sem agendamento
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-center"><StatusBadge status={c.status} /></TableCell>
                    <TableCell>
                      <div className="flex items-center justify-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <ViewDetailsButton nome={c.nome} disponivel={detalhes} onOpen={() => setDetalheId(c.id)} />
                        {principal === "start" && <Button size="sm" className="w-28" disabled={busy || !!bloqueio} title={bloqueio ?? undefined} onClick={() => setPending({ campaign: c, action: "start" })}><Play /> Iniciar</Button>}
                        {principal === "pause" && <Button size="sm" variant="outline" className="w-28" disabled={busy} onClick={() => void executar(c, "pause")}>{busy ? <Loader2 className="animate-spin" /> : <Pause />} Pausar</Button>}
                        {principal === "resume" && <Button size="sm" variant="outline" className="w-28" disabled={busy || !!bloqueio} title={bloqueio ?? undefined} onClick={() => void executar(c, "resume")}>{busy ? <Loader2 className="animate-spin" /> : <Play />} Retomar</Button>}
                        {c.podeEditar && (canDo(c.status, "edit") || canDo(c.status, "cancel")) && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button size="icon" variant="ghost" disabled={busy} aria-label={`Mais ações de ${c.nome}`}><MoreHorizontal /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {canDo(c.status, "edit") && <DropdownMenuItem onSelect={() => abrirForm(c)}><Pencil className="size-4" /> Editar</DropdownMenuItem>}
                              {canDo(c.status, "edit") && canDo(c.status, "cancel") && <DropdownMenuSeparator />}
                              {canDo(c.status, "cancel") && (
                                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setPending({ campaign: c, action: "cancel" })}>
                                  <XCircle className="size-4" /> Cancelar campanha
                                </DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {estado === "carregando" && <SkeletonRows linhas={5} colunas={5} />}
              {estado !== "carregando" && !visiveis.length && (
                <TableRow>
                  <TableCell colSpan={5} className="py-12 text-center text-muted-foreground">
                    <Megaphone className="mx-auto mb-2 h-6 w-6" />
                    {estado === "erro" ? "Não foi possível carregar as campanhas." : campaigns.length ? "Nenhuma campanha encontrada." : "Você ainda não criou nenhuma campanha."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <CampaignDetail campaign={campaigns.find((c) => c.id === detalheId) ?? null} onClose={() => setDetalheId(null)} />

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Editar campanha" : "Nova campanha"}</DialogTitle>
            <DialogDescription>Defina o público, a mensagem e quando enviar</DialogDescription>
          </DialogHeader>
          <CampaignForm key={editing?.id ?? "nova"} campaign={editing} onDone={() => setFormOpen(false)} />
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!pending} onOpenChange={(o) => !o && busyId === null && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pending?.action === "start" ? "Iniciar campanha?" : "Cancelar campanha?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {pending?.action === "start"
                ? `“${pending.campaign.nome}” começará a enviar mensagens para os contatos dos grupos selecionados.`
                : `“${pending?.campaign.nome}” será cancelada e não poderá ser retomada.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyId !== null}>Voltar</AlertDialogCancel>
            <Button
              variant={pending?.action === "cancel" ? "destructive" : "default"}
              disabled={busyId !== null}
              onClick={() => pending && void executar(pending.campaign, pending.action)}
            >
              {busyId !== null && <Loader2 className="animate-spin" />}
              {pending?.action === "start" ? "Confirmar e iniciar" : "Cancelar campanha"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
