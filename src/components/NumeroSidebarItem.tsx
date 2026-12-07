import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { formatPhoneDisplay } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { zapiService, type ConexaoNumero } from "@/services/integrations";

/** O lucide-react não tem ícones de marcas, então o logo do WhatsApp vem como SVG (Simple Icons, domínio público). */
function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
  );
}

const statusInfo = {
  apta: { label: "Conectado", dot: "bg-emerald-500" },
  inapta: { label: "Indisponível", dot: "bg-red-500" },
  carregando: { label: "Verificando", dot: "bg-muted-foreground/40" },
} as const;

/** Item "Número" da sidebar: mostra, somente leitura, o número da instância Z-API do usuário. Quem configura é o ADMIN. */
export function NumeroSidebarItem() {
  const [open, setOpen] = useState(false);
  const [conexao, setConexao] = useState<ConexaoNumero | null>(null);

  useEffect(() => {
    void zapiService.getConnection().then(setConexao).catch(() => setConexao(null));
  }, []);

  const info = statusInfo[conexao ? (conexao.apta ? "apta" : "inapta") : "carregando"];
  const numeroTexto = conexao?.numero ? formatPhoneDisplay(conexao.numero) : null;

  return (
    <>
      <SidebarMenuItem>
        <SidebarMenuButton tooltip={`Número: ${info.label}`} onClick={() => setOpen(true)}>
          <span className="relative">
            <WhatsAppIcon className="size-4" />
            {/* Com a sidebar recolhida o texto some, então o indicador vai por cima do ícone */}
            <span className={cn("absolute -right-1 -top-1 hidden size-2 rounded-full ring-2 ring-sidebar group-data-[collapsible=icon]:block", info.dot)} />
          </span>
          <span>Número</span>
          <span role="img" aria-label={info.label} title={info.label} className={cn("ml-auto size-2 shrink-0 rounded-full group-data-[collapsible=icon]:hidden", info.dot)} />
        </SidebarMenuButton>
      </SidebarMenuItem>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Número do WhatsApp</DialogTitle>
            <DialogDescription>Número da instância Z-API vinculada ao seu usuário, usado nos seus disparos.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/40 p-4">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Número atual</p>
                <p className="truncate font-semibold tabular-nums">{numeroTexto ?? "Nenhum número disponível"}</p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs font-medium">
                <span className={cn("size-2 rounded-full", info.dot)} /> {info.label}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              O número vem da instância Z-API. A configuração e a troca da instância são feitas somente por um administrador.
              {conexao && !conexao.apta && " Enquanto ela não estiver configurada, validada e conectada, não é possível iniciar campanhas."}
            </p>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>Fechar</Button></DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
