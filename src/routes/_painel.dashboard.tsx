import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCheck, Megaphone, Send } from "lucide-react";
import { CampaignDetail } from "@/components/CampaignDetail";
import { estadoLista, LoadError, SkeletonRows } from "@/components/LoadStates";
import { Skeleton } from "@/components/ui/skeleton";
import { clickableRow, ViewDetailsButton } from "@/components/ViewDetailsButton";
import { hasDetails } from "@/lib/campaign-rules";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, StatusBadge } from "@/components/PageHeader";
import { useStore } from "@/services/store";
import { formatDate } from "@/lib/format";
import { apiFetch } from "@/services/api";

export const Route = createFileRoute("/_painel/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — Disparador WhatsApp" },
      { name: "description", content: "Resumo das campanhas e métricas de envio." },
      { property: "og:title", content: "Dashboard — Disparador WhatsApp" },
      { property: "og:description", content: "Resumo das campanhas e métricas de envio." },
    ],
  }),
  component: Dashboard,
});

const chartConfig = {
  enviados: { label: "Enviadas", color: "var(--chart-1)" },
  entregues: { label: "Entregues", color: "var(--chart-2)" },
  falhas: { label: "Falhas", color: "var(--destructive)" },
} satisfies ChartConfig;

function Dashboard() {
  const { campaigns, loaded, error } = useStore();
  const estado = estadoLista({ loaded, error, total: campaigns.length });
  const sum = (k: "enviados" | "entregues" | "falhas") => campaigns.reduce((a, c) => a + c[k], 0);
  const enviados = sum("enviados");
  const entregues = sum("entregues");
  const falhas = sum("falhas");
  // Envios e falhas por dia, do registro real de envios. Recarrega quando o total enviado muda.
  const [diario, setDiario] = useState<{ dia: string; enviados: number; entregues: number; falhas: number }[] | null>(null);
  const [diarioErro, setDiarioErro] = useState(false);
  useEffect(() => {
    apiFetch<{ diario: NonNullable<typeof diario> }>("/api/dashboard").then((r) => { setDiario(r.diario); setDiarioErro(false); }).catch(() => setDiarioErro(true));
  }, [enviados, entregues, falhas]);
  const [detalheId, setDetalheId] = useState<string | null>(null);
  const fmt = (n: number) => n.toLocaleString("pt-BR");
  const metrics = [
    { label: "Campanhas enviadas", value: campaigns.filter((c) => c.status === "Concluída").length, icon: Megaphone },
    { label: "Mensagens enviadas", value: fmt(enviados), icon: Send },
    { label: "Mensagens entregues", value: fmt(entregues), icon: CheckCheck },
    { label: "Falhas no envio", value: fmt(falhas), icon: AlertTriangle },
  ];
  const grupoNome = (gs: { nome: string }[]) => gs.map((g) => g.nome).join(", ") || "—";
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Visão geral das suas campanhas" />
      {loaded && error && <LoadError mensagem={error} temDados={campaigns.length > 0} />}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {metrics.map((m) => (
          <Card key={m.label}>
            <CardContent className="flex items-center justify-between p-5">
              <div>
                <p className="text-sm text-muted-foreground">{m.label}</p>
                {loaded ? <p className="text-2xl font-semibold">{m.value}</p> : <Skeleton className="mt-1 h-8 w-16" aria-label="Carregando" />}
              </div>
              <div className="rounded-lg bg-accent p-2.5 text-primary"><m.icon className="h-5 w-5" /></div>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card className="mb-6">
        <CardHeader><CardTitle className="text-base">Desempenho dos últimos 7 dias</CardTitle></CardHeader>
        <CardContent>
          {diarioErro && !diario ? (
            <p className="py-16 text-center text-sm text-muted-foreground">Não foi possível carregar o gráfico.</p>
          ) : !diario ? (
            <Skeleton className="h-64 w-full" aria-label="Carregando o gráfico" />
          ) : (
          <ChartContainer config={chartConfig} className="h-64 w-full">
            <LineChart data={diario} margin={{ left: 0, right: 12 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="dia" tickLine={false} axisLine={false} />
              <YAxis tickLine={false} axisLine={false} width={40} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <ChartLegend content={<ChartLegendContent />} />
              <Line dataKey="enviados" stroke="var(--color-enviados)" strokeWidth={2} dot={false} />
              <Line dataKey="entregues" stroke="var(--color-entregues)" strokeWidth={2} dot={false} />
              <Line dataKey="falhas" stroke="var(--color-falhas)" strokeWidth={2} dot={false} />
            </LineChart>
          </ChartContainer>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Campanhas recentes</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow><TableHead>Nome</TableHead><TableHead>Grupo</TableHead><TableHead>Data</TableHead><TableHead className="text-right">Enviadas</TableHead><TableHead>Status</TableHead><TableHead className="w-12"><span className="sr-only">Detalhes</span></TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {estado === "carregando" && <SkeletonRows linhas={3} colunas={6} />}
              {estado !== "carregando" && !campaigns.length && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    {estado === "erro" ? "Não foi possível carregar as campanhas." : "Você ainda não criou nenhuma campanha."}
                  </TableCell>
                </TableRow>
              )}
              {campaigns.slice(0, 5).map((c) => (
                <TableRow key={c.id} {...clickableRow(hasDetails(c), () => setDetalheId(c.id))}>
                  <TableCell className="font-medium">{c.nome}</TableCell>
                  <TableCell className="text-muted-foreground">{grupoNome(c.grupos)}</TableCell>
                  <TableCell>{formatDate(c.criadaEm)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(c.enviados)}/{fmt(c.totalContatos)}</TableCell>
                  <TableCell><StatusBadge status={c.status} /></TableCell>
                  <TableCell className="text-right"><ViewDetailsButton nome={c.nome} disponivel={hasDetails(c)} onOpen={() => setDetalheId(c.id)} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <CampaignDetail campaign={campaigns.find((c) => c.id === detalheId) ?? null} onClose={() => setDetalheId(null)} />
    </>
  );
}
