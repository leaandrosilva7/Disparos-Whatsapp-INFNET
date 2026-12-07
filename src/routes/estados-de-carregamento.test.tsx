import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { State } from "@/services/store";

// A loja é simulada para controlar o estado; o resto (componentes, repositório) é de verdade.
let estado: State;
vi.mock("@/services/store", async (orig) => ({ ...(await orig<typeof import("@/services/store")>()), useStore: () => estado }));
// A rota de campanhas consulta o número de WhatsApp ao abrir.
vi.mock("@/services/api", async (orig) => ({ ...(await orig<typeof import("@/services/api")>()), apiFetch: vi.fn().mockResolvedValue({ numero: null, apta: true }) }));

const vazio: State = { groups: [], campaigns: [], templates: [], manualContacts: [], hubspotContacts: [], loaded: true, error: null };
const tpl = { id: "t1", nome: "Boas-vindas", conteudo: "Olá", criadoEm: "2026-11-01", anexo: null, compartilhado: false, meu: true, podeEditar: true, criadoPorNome: null };
const grupo = { id: "g1", nome: "Clientes", quantidade: 3, criadoEm: "2026-11-01", contatoIds: [], podeEditar: true } as never;

afterEach(cleanup);
beforeEach(() => {
  estado = { ...vazio };
});

async function pagina(arquivo: "templates" | "grupos" | "campanhas") {
  const mod = await import(`./_painel.${arquivo}.tsx`);
  // A tela de campanhas lê o usuário do contexto da rota; aqui basta um usuário de mentira.
  mod.Route.useRouteContext = () => ({ user: { id: "u1", nome: "Vera", email: "vera@exemplo.com", role: "OPERADOR", conta: { id: "a1", nome: "Vendas" } } });
  const Pagina = mod.Route.options.component as () => ReactElement;
  return render(<Pagina />);
}

describe.each([
  { arq: "templates" as const, vazioTxt: "Você ainda não criou nenhum template.", erroTxt: "Não foi possível carregar os templates." },
  { arq: "grupos" as const, vazioTxt: "Crie seu primeiro grupo para usá-lo nas campanhas.", erroTxt: "Não foi possível carregar os grupos." },
  { arq: "campanhas" as const, vazioTxt: "Você ainda não criou nenhuma campanha.", erroTxt: "Não foi possível carregar as campanhas." },
])("tela de $arq", ({ arq, vazioTxt, erroTxt }) => {
  it("enquanto carrega mostra esqueleto e NÃO diz que não há nada", async () => {
    estado = { ...vazio, loaded: false };
    await pagina(arq);
    expect(screen.queryByText(vazioTxt)).toBeNull();
    expect(screen.queryByText(erroTxt)).toBeNull();
    expect(screen.getAllByRole("status", { name: "" }).some((e) => e.textContent === "Carregando…")).toBe(true);
  });

  it("carregou e não há nada: mostra a mensagem de vazio, sem aviso de erro", async () => {
    await pagina(arq);
    expect(screen.getByText(vazioTxt)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a carga falhou: mostra o erro com 'Tentar de novo' e NÃO a mensagem de vazio", async () => {
    estado = { ...vazio, error: "Sem conexão com o servidor." };
    await pagina(arq);
    expect(screen.getByRole("alert").textContent).toContain("Sem conexão com o servidor.");
    expect(screen.getByRole("button", { name: /Tentar de novo/ })).toBeTruthy();
    expect(screen.getByText(erroTxt)).toBeTruthy();
    expect(screen.queryByText(vazioTxt)).toBeNull();
  });
});

describe("com dados", () => {
  it("templates: mostra os cards; se uma atualização falhou, mantém os dados e avisa", async () => {
    estado = { ...vazio, templates: [tpl as never], error: "Falha ao atualizar." };
    await pagina("templates");
    expect(screen.getByText("Boas-vindas")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("últimos dados carregados");
    expect(screen.queryByText("Não foi possível carregar os templates.")).toBeNull();
  });

  it("grupos: mostra a lista quando há dados", async () => {
    estado = { ...vazio, groups: [grupo] };
    await pagina("grupos");
    expect(screen.getByText("Clientes")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
