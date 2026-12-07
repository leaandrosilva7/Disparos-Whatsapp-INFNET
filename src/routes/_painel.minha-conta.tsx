import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { KeyRound, ShieldAlert } from "lucide-react";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { PageHeader } from "@/components/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const Route = createFileRoute("/_painel/minha-conta")({
  component: MinhaConta,
});

function MinhaConta() {
  const { user } = Route.useRouteContext();
  const router = useRouter();
  const navigate = useNavigate();
  const forcado = user.trocaObrigatoria;

  const aposTrocar = async () => {
    // Recarrega a sessão para o painel saber que a senha deixou de ser temporária; quem estava preso aqui segue para o painel.
    await router.invalidate();
    if (forcado) await navigate({ to: "/dashboard" });
  };

  return (
    <>
      <PageHeader title="Minha conta" subtitle="Seus dados e a senha de acesso" />
      {forcado && (
        <Alert className="mb-4 border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <ShieldAlert className="size-4" />
          <AlertTitle>Defina uma nova senha para continuar</AlertTitle>
          <AlertDescription>A senha atual foi definida por um administrador e é temporária. Escolha uma senha que só você conheça; depois disso o sistema é liberado.</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Seus dados</CardTitle></CardHeader>
          <CardContent>
            <dl className="space-y-2 text-sm">
              {[
                ["Nome", user.nome],
                ["E-mail", user.email],
                ["Setor", user.conta.nome],
                ["Perfil", user.role === "ADMIN" ? "Administrador" : "Operador"],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><KeyRound className="size-4" /> Alterar senha</CardTitle></CardHeader>
          <CardContent>
            <ChangePasswordForm onChanged={aposTrocar} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
