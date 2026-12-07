import { AlertTriangle, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { TableCell, TableRow } from "@/components/ui/table";
import { store } from "@/services/store";

/**
 * Em que situação está uma lista que vem da loja de dados:
 *  - carregando: os dados ainda não chegaram (mostrar esqueleto, NUNCA "você ainda não criou nada");
 *  - ok: há dados (se a última atualização falhou, um aviso à parte diz isso, mas os dados continuam na tela);
 *  - erro: o carregamento falhou e não há nada para mostrar (a lista vazia seria enganosa);
 *  - vazio: carregou direito e realmente não há nada.
 * A loja marca `loaded` também quando a carga FALHA, por isso `loaded` sozinho não basta para dizer "está vazio".
 */
export type EstadoLista = "carregando" | "ok" | "erro" | "vazio";

export function estadoLista({ loaded, error, total }: { loaded: boolean; error: string | null; total: number }): EstadoLista {
  if (!loaded) return "carregando";
  if (total > 0) return "ok";
  return error ? "erro" : "vazio";
}

/** Faixa de erro com "Tentar de novo". `temDados`: já há dados na tela (a atualização é que falhou). */
export function LoadError({ mensagem, temDados }: { mensagem: string; temDados: boolean }) {
  return (
    <Alert variant="destructive" role="alert" className="mb-4">
      <AlertTriangle className="size-4" />
      <AlertTitle>{temDados ? "Não foi possível atualizar" : "Não foi possível carregar os dados"}</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {mensagem}
          {temDados ? " Você está vendo os últimos dados carregados." : ""}
        </span>
        <Button type="button" size="sm" variant="outline" onClick={() => void store.refresh()}>
          <RefreshCw /> Tentar de novo
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/** Linhas de tabela "esqueleto" enquanto carrega (com aviso para leitores de tela na primeira célula). */
export function SkeletonRows({ linhas = 5, colunas }: { linhas?: number; colunas: number }) {
  return (
    <>
      {Array.from({ length: linhas }, (_, i) => (
        <TableRow key={i} data-testid="linha-esqueleto">
          {Array.from({ length: colunas }, (_, j) => (
            <TableCell key={j}>
              {i === 0 && j === 0 && <span role="status" className="sr-only">Carregando…</span>}
              <Skeleton className={j === 0 ? "h-4 w-40" : "h-4 w-20"} />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

/** Cards "esqueleto" (grade de templates). */
export function SkeletonCards({ n = 6 }: { n?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
      <span role="status" className="sr-only">Carregando…</span>
      {Array.from({ length: n }, (_, i) => (
        <Card key={i} data-testid="card-esqueleto">
          <CardContent className="space-y-3 p-4">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-4 w-1/2" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
