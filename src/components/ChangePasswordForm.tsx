import { useState } from "react";
import { Check, Eye, EyeOff, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PASSWORD_MIN, passwordProblem } from "@/lib/password-policy";
import { authService } from "@/services/integrations";

/**
 * Formulário de troca da própria senha. Confere as regras na hora (o servidor confere de novo) e mostra o erro do servidor
 * (senha atual errada, conta bloqueada por tentativas...). O botão só habilita quando tudo está certo.
 */
export function ChangePasswordForm({ onChanged }: { onChanged: () => void | Promise<void> }) {
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [confirma, setConfirma] = useState("");
  const [mostrar, setMostrar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const problema = nova ? passwordProblem(nova) : null;
  const regraOk = nova.length >= PASSWORD_MIN && !problema;
  const divergente = confirma !== "" && confirma !== nova;
  const igualAtual = nova !== "" && nova === atual;
  const podeEnviar = !!atual && regraOk && !!confirma && !divergente && !igualAtual && !enviando;
  const tipo = mostrar ? "text" : "password";

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!podeEnviar) return;
    setErro(null);
    setEnviando(true);
    try {
      await authService.changePassword(atual, nova);
      toast.success("Senha alterada. As suas outras sessões foram encerradas.");
      setAtual("");
      setNova("");
      setConfirma("");
      await onChanged();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível alterar a senha.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <form className="space-y-4" onSubmit={(e) => void enviar(e)} noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="senha-atual">Senha atual</Label>
        <Input id="senha-atual" type={tipo} autoComplete="current-password" value={atual} onChange={(e) => setAtual(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="senha-nova">Nova senha</Label>
        <Input id="senha-nova" type={tipo} autoComplete="new-password" aria-describedby="regras-senha" value={nova} onChange={(e) => setNova(e.target.value)} />
        <ul id="regras-senha" aria-live="polite" className="space-y-0.5 text-xs">
          <li className={`flex items-center gap-1.5 ${regraOk ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}>
            {regraOk ? <Check className="size-3.5" aria-hidden /> : <X className="size-3.5" aria-hidden />} Pelo menos {PASSWORD_MIN} caracteres
          </li>
          {nova && problema && !problema.startsWith("A senha deve ter pelo menos") && (
            <li className="flex items-center gap-1.5 text-destructive"><X className="size-3.5" aria-hidden /> {problema}</li>
          )}
          {igualAtual && <li className="flex items-center gap-1.5 text-destructive"><X className="size-3.5" aria-hidden /> Precisa ser diferente da senha atual</li>}
        </ul>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="senha-confirma">Confirmar a nova senha</Label>
        <Input id="senha-confirma" type={tipo} autoComplete="new-password" aria-invalid={divergente} value={confirma} onChange={(e) => setConfirma(e.target.value)} />
        {divergente && <p role="alert" className="text-xs text-destructive">As senhas não são iguais.</p>}
      </div>

      <Button type="button" variant="ghost" size="sm" className="-ml-2" onClick={() => setMostrar((m) => !m)}>
        {mostrar ? <EyeOff /> : <Eye />} {mostrar ? "Ocultar senhas" : "Mostrar senhas"}
      </Button>

      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      <Button type="submit" disabled={!podeEnviar}>
        {enviando && <Loader2 className="animate-spin" />} Alterar senha
      </Button>
    </form>
  );
}
