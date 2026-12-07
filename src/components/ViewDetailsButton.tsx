import { Eye } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Botão "olhinho" que abre os detalhes de uma campanha. Quando a campanha ainda não tem o que mostrar, ocupa o mesmo espaço
 * (invisível) para as colunas não ficarem desalinhadas. O clique não "vaza" para a linha da tabela (que também abre os detalhes).
 */
export function ViewDetailsButton({ nome, disponivel, onOpen }: { nome: string; disponivel: boolean; onOpen: () => void }) {
  if (!disponivel) return <span className="inline-block size-9 shrink-0" aria-hidden />;
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      aria-label={`Ver detalhes de ${nome}`}
      title="Ver andamento e contatos"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
    >
      <Eye />
    </Button>
  );
}

/** Props da linha da tabela: clicável (com cursor de mãozinha) só quando há detalhes para abrir. */
export const clickableRow = (enabled: boolean, onOpen: () => void) => (enabled ? { className: "cursor-pointer", onClick: onOpen } : {});
