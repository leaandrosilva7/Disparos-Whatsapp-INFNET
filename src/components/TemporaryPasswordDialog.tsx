import { useEffect, useState } from "react";
import { Copy, KeyRound, Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiFetch } from "@/services/api";

/**
 * O ADMIN gera uma senha temporária para um usuário (recuperação de acesso sem e-mail). Dois passos: confirmar e, depois, ver a
 * senha UMA vez (ela não fica guardada em claro e não dá para consultar de novo). O usuário é obrigado a trocá-la ao entrar.
 */
export function TemporaryPasswordDialog({ usuario, onClose, onChanged }: { usuario: { id: string; nome: string } | null; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const [senha, setSenha] = useState<string | null>(null);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setSenha(null);
    setErro(null);
    setGerando(false);
  }, [usuario?.id]);

  const gerar = async () => {
    if (!usuario) return;
    setGerando(true);
    setErro(null);
    try {
      setSenha((await apiFetch<{ senhaTemporaria: string }>(`/api/admin/usuarios/${usuario.id}/senha-temporaria`, { method: "POST", body: {} })).senhaTemporaria);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível gerar a senha.");
    } finally {
      setGerando(false);
    }
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(senha!);
      toast.success("Senha copiada");
    } catch {
      toast.error("Não foi possível copiar. Selecione o texto e copie manualmente.");
    }
  };
  const fechar = () => {
    const gerou = senha !== null;
    onClose();
    if (gerou) void onChanged(); // atualiza a lista (aparece "troca pendente")
  };

  return (
    <Dialog open={!!usuario} onOpenChange={(o) => !o && fechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><KeyRound className="size-5" /> Senha temporária</DialogTitle>
          <DialogDescription>
            {senha === null
              ? `Gerar uma senha temporária para ${usuario?.nome ?? ""}? A senha atual deixa de valer e as sessões abertas dessa pessoa são encerradas.`
              : `Senha temporária de ${usuario?.nome ?? ""}:`}
          </DialogDescription>
        </DialogHeader>

        {senha === null ? (
          <>
            {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
            <DialogFooter>
              <Button variant="outline" onClick={fechar} disabled={gerando}>Cancelar</Button>
              <Button onClick={() => void gerar()} disabled={gerando}>{gerando && <Loader2 className="animate-spin" />} Gerar senha temporária</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 rounded-md border bg-muted p-3">
              <code data-testid="senha-temporaria" className="select-all text-lg font-semibold tracking-wider">{senha}</code>
              <Button size="sm" variant="outline" onClick={() => void copiar()}><Copy /> Copiar</Button>
            </div>
            <p role="status" className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span>Ela só aparece agora e não dá para consultar depois. Repasse por um canal seguro (pessoalmente ou mensagem direta). {usuario?.nome} será obrigado(a) a trocá-la no primeiro acesso.</span>
            </p>
            <DialogFooter><Button onClick={fechar}>Concluir</Button></DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
