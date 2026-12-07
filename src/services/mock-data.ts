import type { PhoneIssue } from "@/lib/phone";

/** `telefoneErro` só existe quando o contato não tem telefone utilizável para disparo (nesse caso ele não entra em grupos). */
export type Contact = { id: string; nome: string; telefone: string; email: string; empresa: string; telefoneErro?: PhoneIssue };
/** Grupo salvo no banco do app. `contatoIds` guarda o id do HubSpot ou `manual-<uuid>`; nome e telefone ficam salvos no banco, por conta. */
export type ContactGroup = { id: string; nome: string; descricao: string; contatoIds: string[]; criadoEm: string };
/** Anexo do template (sem o arquivo). O arquivo é baixado de /api/templates/:id/anexo. */
export type TemplateAnexo = { tipo: "imagem" | "documento" | "audio"; nome: string; extensao: string; tamanho: number };
export type Template = {
  id: string;
  nome: string;
  conteudo: string;
  criadoEm: string;
  anexo: TemplateAnexo | null;
  /** true = todo o setor vê e usa; false = só o dono. */
  compartilhado: boolean;
  /** Fui eu que criei. */
  meu: boolean;
  /** Posso editar/excluir (sou o dono, ou o template não tem dono). */
  podeEditar: boolean;
  /** Para templates de outras pessoas: de quem são. */
  criadoPorNome: string | null;
};
export type { CampaignStatus } from "@/lib/campaign-rules";
import type { CampaignStatus } from "@/lib/campaign-rules";
export type Campaign = {
  id: string;
  nome: string;
  /** Setor dono da campanha (o ADMIN enxerga campanhas de todos os setores). */
  contaId: string;
  contaNome: string;
  /** Quem criou a campanha: só essa pessoa a inicia/retoma, com a própria instância Z-API. */
  responsavelId: string | null;
  grupoIds: string[];
  /** Nome dos grupos vindo do servidor: o ADMIN vê campanhas cujos grupos não são do setor dele. */
  grupos: { id: string; nome: string }[];
  templateId: string;
  templateNome: string | null;
  status: CampaignStatus;
  criadaEm: string;
  /** Data/hora local no formato "YYYY-MM-DDTHH:mm". Só preenchida quando status = Agendada. */
  agendadaPara: string | null;
  /** Contatos únicos dos grupos no momento em que a campanha foi salva/iniciada. */
  totalContatos: number;
  enviados: number;
  entregues: number;
  lidos: number;
  falhas: number;
  /** Contatos que responderam (webhook da Z-API). */
  respostas: number;
  /** Código do motivo da pausa automática (ver PAUSE_REASONS), ou null. */
  pausaMotivo: string | null;
  /** Decidido pelo servidor: o ADMIN só altera campanhas do próprio setor. */
  podeEditar: boolean;
};

const nomes = ["Ana Souza", "Bruno Lima", "Carla Mendes", "Diego Rocha", "Elisa Costa", "Felipe Alves", "Gabriela Nunes", "Henrique Dias", "Isabela Martins", "João Pereira", "Karina Ribeiro", "Lucas Ferreira", "Mariana Gomes", "Nicolas Barros", "Olívia Cardoso", "Pedro Teixeira"];
const empresas = ["Acme Ltda", "Nova Tech", "Grupo Sul", "Vértice SA"];

export const contacts: Contact[] = nomes.map((nome, i) => ({
  id: `c${i + 1}`,
  nome,
  telefone: `+55 11 9${String(8000_0000 + i * 1371).slice(0, 4)}-${String(1000 + i * 37).slice(0, 4)}`,
  email: `${nome.split(" ")[0]!.toLowerCase()}@exemplo.com.br`,
  empresa: empresas[i % empresas.length]!,
}));

export { renderTemplate } from "@/lib/template";

