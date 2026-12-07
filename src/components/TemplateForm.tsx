import { useEffect, useRef, useState } from "react";
import { Bold, Code, FileText, Image as ImageIcon, Italic, List, ListOrdered, Loader2, Lock, Music, Paperclip, Plus, Quote, Save, SquareCode, Strikethrough, Users, X } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { WhatsAppPreview, type PreviewAnexo } from "@/components/WhatsAppPreview";
import { ATTACHMENT_ACCEPT, ATTACHMENT_HELP, classifyAttachment, formatBytes } from "@/lib/attachment";
import { SAMPLE_CONTACT, TEMPLATE_MAX_LENGTH, TEMPLATE_VARIABLES, validateTemplateContent } from "@/lib/template";
import { toggleInline, toggleLines, type EditResult, type InlineFormat, type LineFormat } from "@/lib/whatsapp-format";
import { cn } from "@/lib/utils";
import { renderTemplate, type Template } from "@/services/mock-data";
import { isOpen, templatesRepo } from "@/services/repository";
import { useStore } from "@/services/store";

/** Criação/edição de template em uma única tela (nome + mensagem + prévia). Se `template` for informado, edita o existente. */
export function TemplateForm({ template, onDone }: { template?: Template | undefined; onDone: () => void }) {
  const { templates, campaigns } = useStore();
  const [nome, setNome] = useState(template?.nome ?? "");
  const [conteudo, setConteudo] = useState(template?.conteudo ?? "");
  // Novos templates nascem EXCLUSIVOS de quem os cria; o dono pode compartilhar com o setor.
  const [compartilhado, setCompartilhado] = useState(template?.compartilhado ?? false);
  // Template de outra pessoa (compartilhado com o setor): dá para ver e usar, não para alterar.
  const ro = !!template && !template.podeEditar;
  const [tentou, setTentou] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  // Anexo: `arquivo` = escolhido agora (ainda não enviado); `removerAnexo` = tirar o que já existe; `idSalvo` = template criado nesta
  // tela (se o envio do anexo falhar depois de criar, tentar de novo ATUALIZA em vez de criar outro com o mesmo nome).
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erroArquivo, setErroArquivo] = useState<string | null>(null);
  const [removerAnexo, setRemoverAnexo] = useState(false);
  const [idSalvo, setIdSalvo] = useState<string | undefined>(template?.id);
  const [miniatura, setMiniatura] = useState<string | undefined>();
  const inputArquivoRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!arquivo || !arquivo.type.startsWith("image/")) return setMiniatura(undefined);
    const url = URL.createObjectURL(arquivo);
    setMiniatura(url);
    return () => URL.revokeObjectURL(url);
  }, [arquivo]);

  /** O que a prévia e o cartão mostram: o arquivo novo, ou o que já estava salvo (a menos que esteja marcado para remover). */
  const anexoAtual: (PreviewAnexo & { extensao?: string }) | null = (() => {
    if (arquivo) {
      const c = classifyAttachment(arquivo.name, arquivo.type);
      return { tipo: c.ok ? c.info.tipo : "documento", nome: arquivo.name, tamanho: arquivo.size, url: miniatura };
    }
    if (template?.anexo && !removerAnexo) {
      const a = template.anexo;
      return { tipo: a.tipo, nome: a.nome, tamanho: a.tamanho, url: a.tipo === "imagem" && template.id ? templatesRepo.attachmentUrl(template.id) : undefined };
    }
    return null;
  })();

  /** Valida o arquivo na hora (resposta imediata; o servidor valida de novo). */
  const escolherArquivo = (f: File | undefined) => {
    if (!f) return;
    const c = classifyAttachment(f.name, f.type);
    if (!c.ok) return setErroArquivo(c.erro);
    if (f.size === 0) return setErroArquivo("O arquivo está vazio.");
    if (f.size > c.info.maxBytes) return setErroArquivo(`O arquivo tem ${formatBytes(f.size)} e passa do limite de ${formatBytes(c.info.maxBytes)} para este tipo.`);
    setErroArquivo(null);
    setArquivo(f);
    setRemoverAnexo(false);
  };
  const tirarAnexo = () => {
    setArquivo(null);
    setErroArquivo(null);
    if (template?.anexo) setRemoverAnexo(true);
    if (inputArquivoRef.current) inputArquivoRef.current.value = "";
  };

  const emUso = template ? campaigns.filter((c) => c.templateId === template.id && isOpen(c.status)).length : 0;
  const duplicado = templates.some((t) => t.id !== template?.id && t.nome.trim().toLowerCase() === nome.trim().toLowerCase());
  const erros = {
    nome: !nome.trim() ? "Informe o nome do template." : duplicado ? "Já existe um template com esse nome." : null,
    conteudo: validateTemplateContent(conteudo),
  };
  const previa = conteudo.trim() ? renderTemplate(conteudo.trim(), SAMPLE_CONTACT) : null;

  /** Insere a variável na posição do cursor (ou no fim do texto). */
  const inserir = (chave: string) => {
    const el = areaRef.current;
    const token = `{{${chave}}}`;
    const ini = el?.selectionStart ?? conteudo.length;
    const fim = el?.selectionEnd ?? conteudo.length;
    setConteudo(conteudo.slice(0, ini) + token + conteudo.slice(fim));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(ini + token.length, ini + token.length);
    });
  };

  /** Aplica a edição no texto e restaura a seleção, mantendo o foco no campo. */
  const aplicar = (r: EditResult) => {
    setConteudo(r.text);
    requestAnimationFrame(() => {
      areaRef.current?.focus();
      areaRef.current?.setSelectionRange(r.start, r.end);
    });
  };
  const formatar = (f: InlineFormat) => aplicar(toggleInline(conteudo, areaRef.current?.selectionStart ?? conteudo.length, areaRef.current?.selectionEnd ?? conteudo.length, f));
  const formatarLinhas = (f: LineFormat) => aplicar(toggleLines(conteudo, areaRef.current?.selectionStart ?? conteudo.length, areaRef.current?.selectionEnd ?? conteudo.length, f));

  /** Atalhos: Ctrl/⌘+B negrito, +I itálico, +Shift+X tachado, +E monoespaçado. */
  const atalho = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    const f: InlineFormat | null = k === "b" ? "bold" : k === "i" ? "italic" : k === "x" && e.shiftKey ? "strike" : k === "e" ? "mono" : null;
    if (!f) return;
    e.preventDefault();
    formatar(f);
  };

  const salvar = async () => {
    if (erros.nome || erros.conteudo) return setTentou(true);
    setSalvando(true);
    let salvo = false;
    try {
      const t = await templatesRepo.save({ nome, conteudo, compartilhado }, idSalvo);
      salvo = true;
      setIdSalvo(t.id);
      if (arquivo) await templatesRepo.setAttachment(t.id, arquivo);
      else if (removerAnexo && template?.anexo) await templatesRepo.removeAttachment(t.id);
      toast.success(template ? "Template atualizado" : "Template criado");
      onDone();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não foi possível salvar.";
      // O texto já foi salvo; só o anexo falhou. Mantém a tela aberta para tentar de novo sem duplicar o template.
      toast.error(salvo ? `O texto foi salvo, mas o anexo não: ${msg}` : msg);
    } finally {
      setSalvando(false);
    }
  };

  const err = (msg: string | null) => (tentou && msg ? <p className="mt-1.5 text-xs text-destructive">{msg}</p> : null);

  return (
    <>
      <div className="grid gap-5 py-2 sm:grid-cols-2">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="t-nome">Nome</Label>
            <Input id="t-nome" autoFocus={!ro} disabled={ro} placeholder="Ex.: Boas-vindas" value={nome} onChange={(e) => setNome(e.target.value)} aria-invalid={tentou && !!erros.nome} />
            {err(erros.nome)}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="t-msg">Mensagem</Label>
              {TEMPLATE_VARIABLES.map((v) => (
                <Button key={v.chave} type="button" size="sm" variant="outline" disabled={ro} title={v.descricao} onClick={() => inserir(v.chave)}>
                  <Plus /> {`{{${v.chave}}}`}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1 rounded-md border bg-muted/40 p-1" role="toolbar" aria-label="Formatação do WhatsApp">
              {([
                [Bold, "Negrito (Ctrl+B)", () => formatar("bold")],
                [Italic, "Itálico (Ctrl+I)", () => formatar("italic")],
                [Strikethrough, "Tachado (Ctrl+Shift+X)", () => formatar("strike")],
                [SquareCode, "Monoespaçado (Ctrl+E)", () => formatar("mono")],
                [Code, "Código em linha", () => formatar("code")],
                [List, "Lista com marcadores", () => formatarLinhas("bullet")],
                [ListOrdered, "Lista numerada", () => formatarLinhas("numbered")],
                [Quote, "Citação", () => formatarLinhas("quote")],
              ] as const).map(([Icon, titulo, fn]) => (
                <Button key={titulo} type="button" size="icon" variant="ghost" className="size-8" disabled={ro} title={titulo} aria-label={titulo} onMouseDown={(e) => e.preventDefault()} onClick={fn}>
                  <Icon />
                </Button>
              ))}
            </div>
            <Textarea
              id="t-msg"
              disabled={ro}
              onKeyDown={atalho}
              ref={areaRef}
              rows={7}
              value={conteudo}
              onChange={(e) => setConteudo(e.target.value)}
              aria-invalid={tentou && !!erros.conteudo}
            />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">{err(erros.conteudo)}</div>
              <span className={cn("shrink-0 text-xs tabular-nums", conteudo.length > TEMPLATE_MAX_LENGTH ? "text-destructive" : "text-muted-foreground")}>
                {conteudo.length}/{TEMPLATE_MAX_LENGTH}
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="t-anexo">Anexo (opcional)</Label>
            <input ref={inputArquivoRef} id="t-anexo" type="file" accept={ATTACHMENT_ACCEPT} className="sr-only" onChange={(e) => escolherArquivo(e.target.files?.[0])} />
            {anexoAtual ? (
              <div className="flex items-center gap-2 rounded-md border p-2">
                {anexoAtual.tipo === "imagem" ? <ImageIcon className="size-5 shrink-0 text-muted-foreground" /> : anexoAtual.tipo === "audio" ? <Music className="size-5 shrink-0 text-muted-foreground" /> : <FileText className="size-5 shrink-0 text-muted-foreground" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" data-testid="anexo-nome">{anexoAtual.nome}</p>
                  <p className="text-xs text-muted-foreground">{formatBytes(anexoAtual.tamanho)}{arquivo ? " · será enviado ao salvar" : ""}</p>
                </div>
                {!ro && <Button type="button" size="sm" variant="outline" onClick={() => inputArquivoRef.current?.click()}>Trocar</Button>}
                {!ro && <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="Remover anexo" onClick={tirarAnexo}><X /></Button>}
              </div>
            ) : ro ? (
              <p className="text-xs text-muted-foreground">Este template não tem anexo.</p>
            ) : (
              <Button type="button" variant="outline" className="w-full justify-start" onClick={() => inputArquivoRef.current?.click()}>
                <Paperclip /> Escolher arquivo
              </Button>
            )}
            {erroArquivo && <p role="alert" className="text-xs text-destructive">{erroArquivo}</p>}
            {!anexoAtual && !erroArquivo && !ro && <p className="text-xs text-muted-foreground">{ATTACHMENT_HELP}</p>}
            {anexoAtual?.tipo === "audio" && <p className="text-xs text-muted-foreground">O WhatsApp não aceita texto junto com áudio: a mensagem é enviada primeiro e o áudio logo depois.</p>}
            {anexoAtual && anexoAtual.tipo !== "audio" && <p className="text-xs text-muted-foreground">O texto da mensagem vai como legenda do arquivo.</p>}
          </div>

          {ro ? (
            <Alert>
              <AlertDescription>
                Este template é de <strong>{template?.criadoPorNome ?? "outro usuário"}</strong> e foi compartilhado com o seu setor. Você pode usá-lo nas campanhas, mas só quem o criou pode alterá-lo ou excluí-lo.
              </AlertDescription>
            </Alert>
          ) : (
            <div className="flex items-start justify-between gap-3 rounded-md border p-3">
              <div className="space-y-0.5">
                <Label htmlFor="t-compartilhar" className="flex items-center gap-1.5">
                  {compartilhado ? <Users className="size-4" /> : <Lock className="size-4" />} Compartilhar com o meu setor
                </Label>
                <p className="text-xs text-muted-foreground">
                  {compartilhado ? "Todos do seu setor poderão usar este template nas campanhas. Só você poderá editá-lo ou excluí-lo." : "Só você vê e usa este template."}
                </p>
              </div>
              <Switch id="t-compartilhar" checked={compartilhado} onCheckedChange={setCompartilhado} />
            </div>
          )}

          {emUso > 0 && !ro && (
            <Alert>
              <AlertDescription>Este template é usado em {emUso} campanha(s) em aberto. Ao salvar, a nova mensagem vale também para elas.</AlertDescription>
            </Alert>
          )}
        </div>

        <div className="min-w-0">
          <p className="mb-1.5 text-sm font-medium">Prévia</p>
          <WhatsAppPreview mensagem={previa} vazio="" anexo={anexoAtual} />
          <p className="mt-2 text-xs text-muted-foreground">Exemplo para: {SAMPLE_CONTACT.nome}</p>
        </div>
      </div>

      <div className="mt-4 flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={onDone} disabled={salvando}>{ro ? "Fechar" : "Cancelar"}</Button>
        {!ro && (
          <Button onClick={() => void salvar()} disabled={salvando}>
            {salvando ? <Loader2 className="animate-spin" /> : template ? <Save /> : <Plus />}
            {template ? "Salvar alterações" : "Criar template"}
          </Button>
        )}
      </div>
    </>
  );
}
