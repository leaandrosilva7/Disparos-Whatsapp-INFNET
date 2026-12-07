import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// O roteador é simulado: a página só precisa de useRouter/useNavigate e do usuário do contexto da rota.
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ invalidate: vi.fn() }), useNavigate: () => vi.fn() }));
vi.mock("@/services/integrations", async (orig) => ({ ...(await orig<object>()), authService: { changePassword: vi.fn(), login: vi.fn(), logout: vi.fn() } }));

afterEach(cleanup);

async function pagina(user: object) {
  const mod = await import("./_painel.minha-conta.tsx");
  mod.Route.useRouteContext = () => ({ user }) as never;
  const Pagina = mod.Route.options.component as () => React.ReactElement;
  return render(<Pagina />);
}
const base = { id: "u1", nome: "Vera Vendas", email: "vera@exemplo.com", role: "OPERADOR", conta: { id: "a1", nome: "Vendas" } };

describe("página Minha conta", () => {
  it("mostra os dados da pessoa e o formulário de troca de senha", async () => {
    await pagina({ ...base, trocaObrigatoria: false });
    expect(screen.getByText("Vera Vendas")).toBeTruthy();
    expect(screen.getByText("vera@exemplo.com")).toBeTruthy();
    expect(screen.getByText("Vendas")).toBeTruthy();
    expect(screen.getByText("Operador")).toBeTruthy();
    expect(screen.getByLabelText("Senha atual")).toBeTruthy();
    expect(screen.queryByText("Defina uma nova senha para continuar")).toBeNull();
  });

  it("com senha temporária, explica que é preciso trocar antes de continuar", async () => {
    await pagina({ ...base, trocaObrigatoria: true });
    expect(screen.getByText("Defina uma nova senha para continuar")).toBeTruthy();
    expect(screen.getByText(/foi definida por um administrador e é temporária/)).toBeTruthy();
  });

  it("o administrador aparece como Administrador", async () => {
    await pagina({ ...base, role: "ADMIN", trocaObrigatoria: false });
    expect(screen.getByText("Administrador")).toBeTruthy();
  });
});
