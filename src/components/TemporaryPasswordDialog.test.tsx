import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TemporaryPasswordDialog } from "./TemporaryPasswordDialog";
import { apiFetch } from "@/services/api";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/services/api", async (orig) => ({ ...(await orig<object>()), apiFetch: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiFetch).mockResolvedValue({ senhaTemporaria: "Kf7m-Qw2P-xT9d" } as never);
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(cleanup);

const usuario = { id: "u1", nome: "Carlos Novo" };

describe("diálogo de senha temporária", () => {
  it("primeiro pede confirmação (e explica a consequência) sem gerar nada", () => {
    render(<TemporaryPasswordDialog usuario={usuario} onClose={() => {}} onChanged={() => {}} />);
    expect(screen.getByText(/Gerar uma senha temporária para Carlos Novo\?/)).toBeTruthy();
    expect(screen.getByText(/sessões abertas dessa pessoa são encerradas/)).toBeTruthy();
    expect(apiFetch).not.toHaveBeenCalled();
    expect(screen.queryByTestId("senha-temporaria")).toBeNull();
  });

  it("gera, mostra a senha UMA vez com aviso de canal seguro, e copia", async () => {
    render(<TemporaryPasswordDialog usuario={usuario} onClose={() => {}} onChanged={() => {}} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Gerar senha temporária/ })));
    expect(apiFetch).toHaveBeenCalledWith("/api/admin/usuarios/u1/senha-temporaria", { method: "POST", body: {} });
    expect((await screen.findByTestId("senha-temporaria")).textContent).toBe("Kf7m-Qw2P-xT9d");
    expect(screen.getByText(/só aparece agora/)).toBeTruthy();
    expect(screen.getByText(/obrigado\(a\) a trocá-la no primeiro acesso/)).toBeTruthy();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Copiar/ })));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Kf7m-Qw2P-xT9d");
  });

  it("ao concluir depois de gerar, fecha e atualiza a lista; cancelar antes de gerar não atualiza nada", async () => {
    const onClose = vi.fn();
    const onChanged = vi.fn();
    const { unmount } = render(<TemporaryPasswordDialog usuario={usuario} onClose={onClose} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onChanged).not.toHaveBeenCalled();
    unmount();

    const onClose2 = vi.fn();
    const onChanged2 = vi.fn();
    render(<TemporaryPasswordDialog usuario={usuario} onClose={onClose2} onChanged={onChanged2} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Gerar senha temporária/ })));
    await screen.findByTestId("senha-temporaria");
    fireEvent.click(screen.getByRole("button", { name: "Concluir" }));
    expect(onClose2).toHaveBeenCalled();
    await waitFor(() => expect(onChanged2).toHaveBeenCalled());
  });

  it("mostra o erro do servidor e continua no passo de confirmação", async () => {
    vi.mocked(apiFetch).mockRejectedValue(new Error("Usuário não encontrado."));
    render(<TemporaryPasswordDialog usuario={usuario} onClose={() => {}} onChanged={() => {}} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Gerar senha temporária/ })));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Usuário não encontrado.");
    expect(screen.queryByTestId("senha-temporaria")).toBeNull();
  });

  it("ao abrir para OUTRA pessoa, a senha da anterior não aparece", async () => {
    const { rerender } = render(<TemporaryPasswordDialog usuario={usuario} onClose={() => {}} onChanged={() => {}} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Gerar senha temporária/ })));
    await screen.findByTestId("senha-temporaria");
    rerender(<TemporaryPasswordDialog usuario={{ id: "u2", nome: "Dora" }} onClose={() => {}} onChanged={() => {}} />);
    expect(screen.queryByTestId("senha-temporaria")).toBeNull();
    expect(screen.getByText(/Gerar uma senha temporária para Dora\?/)).toBeTruthy();
  });
});
