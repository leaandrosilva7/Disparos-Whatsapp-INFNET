import { useCallback, useState } from "react";
import { CheckCircle2, Loader2, PlugZap, TriangleAlert, Unplug } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime } from "@/lib/format";
import { formatPhoneDisplay } from "@/lib/phone";
import { zapiStatusInfo, type ZapiResumo } from "@/lib/zapi-status";
import { zapiAdminService } from "@/services/integrations";

type Cred = { instanceId: string; token: string; clientToken: string };
const VAZIO: Cred = { instanceId: "", token: "", clientToken: "" };
const msg = (e: unknown) => (e instanceof Error ? e.message : "Não foi possível concluir a ação.");

/**
 * Estado da seção "Instância Z-API" (cadastro/edição + teste de conexão).
 * Os campos nunca são preenchidos com valores existentes: o servidor não devolve credenciais, só o estado.
 * `ensureUser` garante que o usuário exista (no cadastro, cria o usuário antes de gravar a instância).
 */
export function useZapiInstance(opts: { resumo: ZapiResumo | null; ensureUser: () => Promise<string | null>; onChanged: () => Promise<void> }) {
  const [cred, setCred] = useState<Cred>(VAZIO);
  const [resultado, setResultado] = useState<ZapiResumo | null>(null);
  const [testando, setTestando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [removendo, setRemovendo] = useState(false);

  const informado = !!(cred.instanceId.trim() || cred.token.trim() || cred.clientToken.trim());
  const atual = resultado ?? opts.resumo;

  // Precisa ser estável: os diálogos a usam como dependência de useEffect, e uma função nova a cada render reiniciava o formulário a cada tecla.
  const reset = useCallback(() => { setCred(VAZIO); setResultado(null); setErro(null); }, []);

  /** Grava só o que foi preenchido (campo vazio = manter). Limpa os campos após gravar. */
  const salvarSeInformado = async (userId: string) => {
    if (!informado) return;
    const body = Object.fromEntries(Object.entries(cred).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
    setResultado(await zapiAdminService.save(userId, body));
    setCred(VAZIO);
  };

  const testar = async () => {
    setErro(null);
    setTestando(true);
    try {
      const uid = await opts.ensureUser();
      if (!uid) return;
      await salvarSeInformado(uid);
      const r = await zapiAdminService.test(uid);
      setResultado(r);
      if (r.status === "conectada") toast.success("Conexão validada: instância conectada.");
      await opts.onChanged();
    } catch (e) {
      setErro(msg(e));
    } finally {
      setTestando(false);
    }
  };

  /** Desvincula a instância (apaga as credenciais no servidor); depois dá para cadastrar de novo. */
  const desvincular = async (userId: string) => {
    setErro(null);
    setRemovendo(true);
    try {
      setResultado(await zapiAdminService.remove(userId));
      setCred(VAZIO);
      toast.success("Instância desvinculada.");
      await opts.onChanged();
    } catch (e) {
      setErro(msg(e));
    } finally {
      setRemovendo(false);
    }
  };

  return { cred, setCred, atual, informado, testando, removendo, erro, testar, desvincular, salvarSeInformado, reset };
}

export function ZapiInstanceSection({ z, userId }: { z: ReturnType<typeof useZapiInstance>; userId: string | null }) {
  const { cred, setCred, atual, testando, removendo, erro } = z;
  const [confirmando, setConfirmando] = useState(false);
  const configurada = !!atual?.configurada;
  const info = zapiStatusInfo[atual?.status ?? "nao_configurada"];
  const ph = configurada ? "Configurado — preencha só para substituir" : "";
  const campo = (id: keyof Cred, rotulo: string, secreto: boolean) => (
    <div>
      <Label htmlFor={`z-${id}`}>{rotulo}</Label>
      <Input
        id={`z-${id}`}
        type={secreto ? "password" : "text"}
        autoComplete={secreto ? "new-password" : "off"}
        spellCheck={false}
        placeholder={ph}
        value={cred[id]}
        disabled={testando}
        onChange={(e) => setCred({ ...cred, [id]: e.target.value })}
      />
    </div>
  );
  const ok = atual?.status === "conectada";
  const problema = atual?.mensagem && atual.status !== "aguardando_validacao";

  return (
    <fieldset className="space-y-3 rounded-lg border p-4">
      <legend className="px-1 text-sm font-semibold">Instância Z-API</legend>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge className={info.className}>{info.label}</Badge>
        <span className="text-muted-foreground">
          {configurada ? "Credenciais configuradas (não exibidas)." : "Nenhuma credencial cadastrada."}
          {atual?.numero ? ` Número: ${formatPhoneDisplay(atual.numero)}.` : ""}
          {atual?.verificadoEm ? ` Última verificação: ${formatDateTime(atual.verificadoEm)}.` : ""}
        </span>
      </div>
      {campo("instanceId", "ID da instância", false)}
      {campo("token", "Token da instância", true)}
      {campo("clientToken", "Client-Token", true)}
      <p className="text-xs text-muted-foreground">Cada usuário tem a própria instância. Alterar qualquer credencial exige um novo teste de conexão bem-sucedido antes de liberar os disparos.</p>

      {(erro || problema || atual?.status === "aguardando_validacao") && (
        <p role="alert" className={`flex items-start gap-2 rounded-md border p-2 text-sm ${erro || problema ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"}`}>
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> <span>{erro ?? atual?.mensagem}</span>
        </p>
      )}
      {ok && !erro && (
        <p role="status" className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-2 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
          <CheckCircle2 className="size-4 shrink-0" /> Instância validada e conectada: apta para disparos.
        </p>
      )}

      <div className={`grid gap-2 ${configurada && userId ? "sm:grid-cols-2" : ""}`}>
      <Button type="button" variant="outline" className="w-full" disabled={testando || (!configurada && !z.informado)} onClick={() => void z.testar()}>
        {testando ? <Loader2 className="animate-spin" /> : <PlugZap />} Testar conexão
      </Button>
      {configurada && userId && (
        <Button type="button" variant="outline" className="w-full text-destructive hover:text-destructive" disabled={testando || removendo} onClick={() => setConfirmando(true)}>
          {removendo ? <Loader2 className="animate-spin" /> : <Unplug />} Desvincular instância
        </Button>
      )}
      </div>
      <AlertDialog open={confirmando} onOpenChange={setConfirmando}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desvincular a instância Z-API?</AlertDialogTitle>
            <AlertDialogDescription>
              As credenciais salvas serão apagadas e o número deixa de estar vinculado a este usuário. Ele não conseguirá iniciar nem retomar campanhas até uma nova instância ser cadastrada e testada.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction onClick={() => userId && void z.desvincular(userId)}>Desvincular</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </fieldset>
  );
}
