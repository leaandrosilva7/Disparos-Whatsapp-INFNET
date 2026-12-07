import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangePasswordForm } from "./ChangePasswordForm";
import { authService } from "@/services/integrations";
import { toast } from "sonner";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/services/integrations", async (orig) => ({ ...(await orig<object>()), authService: { changePassword: vi.fn(), login: vi.fn(), logout: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(authService.changePassword).mockResolvedValue(undefined);
});
afterEach(cleanup);

const campo = (rotulo: string) => screen.getByLabelText(rotulo) as HTMLInputElement;
const botao = () => screen.getByRole("button", { name: "Alterar senha" }) as HTMLButtonElement;
const preencher = (atual: string, nova: string, confirma: string) => {
  fireEvent.change(campo("Senha atual"), { target: { value: atual } });
  fireEvent.change(campo("Nova senha"), { target: { value: nova } });
  fireEvent.change(campo("Confirmar a nova senha"), { target: { value: confirma } });
};

describe("formulário de troca de senha", () => {
  it("o botão só habilita com tudo certo", () => {
    render(<ChangePasswordForm onChanged={() => {}} />);
    expect(botao().disabled).toBe(true);
    preencher("senha-atual-123", "curta", "curta");
    expect(botao().disabled).toBe(true); // nova senha curta
    preencher("senha-atual-123", "uma-senha-nova-boa", "outra-coisa-aqui");
    expect(botao().disabled).toBe(true); // confirmação diferente
    preencher("senha-atual-123", "uma-senha-nova-boa", "uma-senha-nova-boa");
    expect(botao().disabled).toBe(false);
    preencher("", "uma-senha-nova-boa", "uma-senha-nova-boa");
    expect(botao().disabled).toBe(true); // falta a atual
  });

  it("mostra as regras ao vivo: 10 caracteres, confirmação e senha igual à atual", () => {
    render(<ChangePasswordForm onChanged={() => {}} />);
    fireEvent.change(campo("Nova senha"), { target: { value: "123" } });
    expect(screen.getByText(/Pelo menos 10 caracteres/).className).toContain("text-muted-foreground");
    fireEvent.change(campo("Nova senha"), { target: { value: "dez-chars-ok" } });
    expect(screen.getByText(/Pelo menos 10 caracteres/).className).toContain("text-emerald");
    fireEvent.change(campo("Confirmar a nova senha"), { target: { value: "diferente" } });
    expect(screen.getByRole("alert").textContent).toBe("As senhas não são iguais.");
    fireEvent.change(campo("Senha atual"), { target: { value: "dez-chars-ok" } });
    expect(screen.getByText("Precisa ser diferente da senha atual")).toBeTruthy();
  });

  it("limite de 72 bytes do bcrypt: avisa em vez de truncar em silêncio", () => {
    render(<ChangePasswordForm onChanged={() => {}} />);
    fireEvent.change(campo("Nova senha"), { target: { value: "a".repeat(73) } });
    expect(screen.getByText(/no máximo 72 bytes/)).toBeTruthy();
  });

  it("envia a senha atual e a nova, limpa os campos e avisa quem chamou", async () => {
    const onChanged = vi.fn();
    render(<ChangePasswordForm onChanged={onChanged} />);
    preencher("senha-atual-123", "uma-senha-nova-boa", "uma-senha-nova-boa");
    await act(async () => void fireEvent.click(botao()));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(authService.changePassword).toHaveBeenCalledWith("senha-atual-123", "uma-senha-nova-boa");
    expect(toast.success).toHaveBeenCalled();
    expect(campo("Senha atual").value).toBe("");
    expect(campo("Nova senha").value).toBe("");
  });

  it("mostra o erro do servidor (senha atual errada) e NÃO limpa o que foi digitado", async () => {
    vi.mocked(authService.changePassword).mockRejectedValue(new Error("A senha atual está incorreta."));
    const onChanged = vi.fn();
    render(<ChangePasswordForm onChanged={onChanged} />);
    preencher("senha-errada-123", "uma-senha-nova-boa", "uma-senha-nova-boa");
    await act(async () => void fireEvent.click(botao()));
    expect(await screen.findByText("A senha atual está incorreta.")).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
    expect(campo("Nova senha").value).toBe("uma-senha-nova-boa");
  });

  it("os campos são de senha (ocultos) e dá para mostrar e ocultar", () => {
    render(<ChangePasswordForm onChanged={() => {}} />);
    expect(campo("Senha atual").type).toBe("password");
    expect(campo("Senha atual").autocomplete).toBe("current-password");
    expect(campo("Nova senha").autocomplete).toBe("new-password");
    fireEvent.click(screen.getByRole("button", { name: /Mostrar senhas/ }));
    expect(campo("Nova senha").type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: /Ocultar senhas/ }));
    expect(campo("Nova senha").type).toBe("password");
  });
});
