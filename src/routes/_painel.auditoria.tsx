import { createFileRoute, redirect } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AUDIT_ACTIONS } from "@/lib/audit";
import { apiFetch } from "@/services/api";

export const Route = createFileRoute("/_painel/auditoria")({
  // Só ADMIN; o servidor também recusa qualquer chamada de OPERADOR.
  beforeLoad: ({ context }) => {
    if (context.user.role !== "ADMIN") throw redirect({ to: "/dashboard" });
  },
  component: Auditoria,
});

type Item = { id: string; criadoEm: string; origem: "usuario" | "sistema"; usuarioNome: string | null; contaNome: string | null; acao: string; descricao: string };
type Pagina = { itens: Item[]; total: number };
type Sistema = {
  agora: string;
  banco: { ok: boolean };
  worker: { ativo: boolean; ultimaBatida: string | null; iniciadoEm: string | null };
  fila: { campanhasEmAndamento: number; campanhasPausadas: number; pendentes: number; enviando: number; enviadasHoje: number; falhasHoje: number; ultimoEnvio: string | null };
  config: { intervaloSegundos: [number, number]; limiteDiario: number; tentativas: number; janela: string | null } | null;
  webhook: {
    estado: "configurado" | "desligado" | "invalido";
    configurado: boolean;
    ultimoAviso: string | null;
    recebidos: { total: number; ignorados: number; segredoInvalido: number; ultimoEm: string | null; ultimoTipo: string | null; ultimoStatus: string | null; ultimoAplicados: number; ultimoSegredoInvalidoEm: string | null };
  };
};
type Usuario = { id: string; nome: string };

const PAGE = 50;
const TODOS = "todos";
const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "medium" }) : "nunca");
const msg = (e: unknown) => (e instanceof Error ? e.message : "Não foi possível carregar.");

function Auditoria() {
  return (
    <>
      <PageHeader title="Auditoria" subtitle="Quem fez o quê e a saúde do sistema de disparos" />
      <Tabs defaultValue="atividade" className="mt-4">
        <TabsList>
          <TabsTrigger value="atividade">Atividade</TabsTrigger>
          <TabsTrigger value="sistema">Sistema</TabsTrigger>
        </TabsList>
        <TabsContent value="atividade"><Atividade /></TabsContent>
        <TabsContent value="sistema"><SistemaTab /></TabsContent>
      </Tabs>
    </>
  );
}

function Atividade() {
  const [origem, setOrigem] = useState(TODOS);
  const [acao, setAcao] = useState(TODOS);
  const [usuario, setUsuario] = useState(TODOS);
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [pagina, setPagina] = useState(0);
  const [dados, setDados] = useState<Pagina | null>(null);
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ usuarios: Usuario[] }>("/api/admin/usuarios").then((r) => setUsuarios(r.usuarios)).catch(() => undefined);
  }, []);

  const carregar = useCallback(async () => {
    const q = new URLSearchParams({ limite: String(PAGE), pagina: String(pagina) });
    if (origem !== TODOS) q.set("origem", origem);
    if (acao !== TODOS) q.set("acao", acao);
    if (usuario !== TODOS) q.set("usuario", usuario);
    if (de) q.set("de", de);
    if (ate) q.set("ate", ate);
    try {
      setDados(await apiFetch<Pagina>(`/api/admin/auditoria?${q}`));
      setErro(null);
    } catch (e) {
      setErro(msg(e));
    }
  }, [origem, acao, usuario, de, ate, pagina]);
  useEffect(() => void carregar(), [carregar]);

  const muda = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPagina(0);
  };
  const ultima = dados ? Math.max(0, Math.ceil(dados.total / PAGE) - 1) : 0;

  return (
    <div className="mt-4 space-y-4">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
        <Select value={origem} onValueChange={muda(setOrigem)}>
          <SelectTrigger aria-label="Origem"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todas as origens</SelectItem>
            <SelectItem value="usuario">Pessoas</SelectItem>
            <SelectItem value="sistema">Sistema (worker)</SelectItem>
          </SelectContent>
        </Select>
        <Select value={acao} onValueChange={muda(setAcao)}>
          <SelectTrigger aria-label="Ação"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todas as ações</SelectItem>
            {Object.entries(AUDIT_ACTIONS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={usuario} onValueChange={muda(setUsuario)}>
          <SelectTrigger aria-label="Usuário"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos os usuários</SelectItem>
            {usuarios.map((u) => <SelectItem key={u.id} value={u.id}>{u.nome}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input type="date" value={de} onChange={(e) => muda(setDe)(e.target.value)} aria-label="De" />
        <Input type="date" value={ate} onChange={(e) => muda(setAte)(e.target.value)} aria-label="Até" />
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => { setOrigem(TODOS); setAcao(TODOS); setUsuario(TODOS); setDe(""); setAte(""); setPagina(0); }}>Limpar</Button>
          <Button variant="outline" size="icon" onClick={() => void carregar()} aria-label="Atualizar"><RefreshCw /></Button>
        </div>
      </div>

      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-44">Quando</TableHead>
            <TableHead>Quem</TableHead>
            <TableHead>Ação</TableHead>
            <TableHead>O que aconteceu</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {dados?.itens.map((i) => (
            <TableRow key={i.id}>
              <TableCell className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">{quando(i.criadoEm)}</TableCell>
              <TableCell className="text-sm">
                {i.origem === "sistema" ? <Badge variant="secondary">Sistema</Badge> : (
                  <>
                    <p className="font-medium">{i.usuarioNome ?? "Usuário removido"}</p>
                    {i.contaNome && <p className="text-xs text-muted-foreground">{i.contaNome}</p>}
                  </>
                )}
              </TableCell>
              <TableCell className="text-sm">{AUDIT_ACTIONS[i.acao] ?? i.acao}</TableCell>
              <TableCell className="text-sm">{i.descricao}</TableCell>
            </TableRow>
          ))}
          {dados && !dados.itens.length && <TableRow><TableCell colSpan={4} className="py-10 text-center text-sm text-muted-foreground">Nenhum registro neste filtro.</TableCell></TableRow>}
          {!dados && !erro && <TableRow><TableCell colSpan={4} className="py-10 text-center"><Loader2 className="mx-auto animate-spin text-muted-foreground" /></TableCell></TableRow>}
        </TableBody>
      </Table>

      {dados && dados.total > PAGE && (
        <div className="flex items-center justify-between text-sm">
          <Button variant="outline" size="sm" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}><ChevronLeft /> Anterior</Button>
          <span className="text-muted-foreground">Página {pagina + 1} de {ultima + 1} · {dados.total.toLocaleString("pt-BR")} registros</span>
          <Button variant="outline" size="sm" disabled={pagina >= ultima} onClick={() => setPagina((p) => p + 1)}>Próxima <ChevronRight /></Button>
        </div>
      )}
    </div>
  );
}

function SistemaTab() {
  const [d, setD] = useState<Sistema | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(async () => {
    try {
      setD(await apiFetch<Sistema>("/api/admin/sistema"));
      setErro(null);
    } catch (e) {
      setErro(msg(e));
    }
  }, []);
  useEffect(() => {
    void carregar();
    const t = setInterval(() => void carregar(), 10_000);
    return () => clearInterval(t);
  }, [carregar]);

  if (erro) return <p role="alert" className="mt-4 text-sm text-destructive">{erro}</p>;
  if (!d) return <Loader2 className="mx-auto mt-10 animate-spin text-muted-foreground" />;

  const n = (v: number) => v.toLocaleString("pt-BR");
  const cartoes: { titulo: string; estado?: React.ReactNode; linhas: [string, React.ReactNode][]; dica?: string | undefined }[] = [
    {
      titulo: "Worker de disparos",
      estado: d.worker.ativo ? <Badge>Ativo</Badge> : <Badge variant="destructive">Parado</Badge>,
      linhas: [["Última batida", quando(d.worker.ultimaBatida)], ["Iniciado em", quando(d.worker.iniciadoEm)], ["Campanhas em andamento", n(d.fila.campanhasEmAndamento)]],
    },
    {
      titulo: "Fila de envio",
      linhas: [["Na fila", n(d.fila.pendentes)], ["Em envio agora", n(d.fila.enviando)], ["Enviadas hoje", n(d.fila.enviadasHoje)], ["Falhas hoje", n(d.fila.falhasHoje)], ["Campanhas pausadas", n(d.fila.campanhasPausadas)], ["Último envio", quando(d.fila.ultimoEnvio)]],
    },
    {
      titulo: "Ritmo configurado",
      linhas: d.config
        ? [["Intervalo entre mensagens", `${d.config.intervaloSegundos[0]} a ${d.config.intervaloSegundos[1]} s`], ["Limite diário por instância", n(d.config.limiteDiario)], ["Tentativas por mensagem", String(d.config.tentativas)], ["Horário de envio", d.config.janela ?? "Sem restrição"]]
        : [["Configuração", "inválida: confira as variáveis DISPATCH_*"]],
    },
    {
      titulo: "Webhook da Z-API",
      estado: d.webhook.estado === "configurado" ? <Badge>Configurado</Badge> : d.webhook.estado === "invalido" ? <Badge variant="destructive">Segredo inválido</Badge> : <Badge variant="secondary">Desligado</Badge>,
      linhas: [
        ["Última entrega/leitura gravada", quando(d.webhook.ultimoAviso)],
        ["Avisos recebidos (desde que o app iniciou)", n(d.webhook.recebidos.total)],
        ["Último aviso recebido", d.webhook.recebidos.ultimoEm ? `${quando(d.webhook.recebidos.ultimoEm)} · ${d.webhook.recebidos.ultimoTipo ?? "?"}${d.webhook.recebidos.ultimoStatus ? ` (${d.webhook.recebidos.ultimoStatus})` : ""} · ${n(d.webhook.recebidos.ultimoAplicados)} gravado(s)` : "nenhum"],
        ["Avisos ignorados", n(d.webhook.recebidos.ignorados)],
        ["Chamadas com segredo errado", n(d.webhook.recebidos.segredoInvalido)],
      ],
      dica:
        d.webhook.estado === "invalido"
          ? "O ZAPI_WEBHOOK_SECRET do servidor está fora das regras (24 a 200 caracteres; só letras, números, _ e -). Gere um com: openssl rand -hex 24. Base64 não serve."
          : d.webhook.estado === "desligado"
            ? "Defina ZAPI_WEBHOOK_SECRET no .env do servidor e reinicie o app para ligar o webhook."
            : d.webhook.recebidos.segredoInvalido > 0
              ? "Chegaram chamadas com o segredo errado: confira se o endereço cadastrado na Z-API termina com o valor de ZAPI_WEBHOOK_SECRET (e não com outra chave)."
              : d.webhook.recebidos.total === 0
                ? "Nenhum aviso chegou desde que o app iniciou. Confira o endereço cadastrado na Z-API (…/api/webhooks/zapi/<segredo>), o campo \"Receber status da mensagem\" e se o site está acessível pela internet."
                : d.webhook.recebidos.ultimoAplicados === 0 && d.webhook.recebidos.ultimoTipo === "MessageStatusCallback"
                  ? "O último aviso chegou, mas não casou com nenhuma mensagem enviada por este sistema."
                  : undefined,
    },
    { titulo: "Banco de dados", estado: d.banco.ok ? <Badge>Conectado</Badge> : <Badge variant="destructive">Com problema</Badge>, linhas: [["Consulta feita em", quando(d.agora)]] },
  ];

  return (
    <div className="mt-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">Atualiza sozinho a cada 10 segundos.</p>
        <Button variant="outline" size="sm" onClick={() => void carregar()}><RefreshCw /> Atualizar</Button>
      </div>
      {!d.worker.ativo && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          O worker não está batendo. Campanhas em andamento ficam paradas até ele voltar. No servidor: <code>docker compose ps</code> e <code>docker compose logs -f worker</code>.
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {cartoes.map((c) => (
          <Card key={c.titulo}>
            <CardContent className="space-y-2 p-4">
              <div className="flex items-center justify-between">
                <h3 className="font-medium">{c.titulo}</h3>
                {c.estado}
              </div>
              <dl className="space-y-1 text-sm">
                {c.linhas.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="text-right tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
              {c.dica && <p role="status" className="rounded-md bg-muted p-2 text-xs text-muted-foreground">{c.dica}</p>}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
