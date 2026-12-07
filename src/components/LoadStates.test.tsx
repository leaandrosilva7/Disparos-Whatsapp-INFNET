import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Table, TableBody } from "@/components/ui/table";
import { store } from "@/services/store";
import { estadoLista, LoadError, SkeletonCards, SkeletonRows } from "./LoadStates";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("estadoLista: nunca dizer 'vazio' antes de saber", () => {
  it("enquanto não carregou, é 'carregando' (mesmo com a lista vazia)", () => {
    expect(estadoLista({ loaded: false, error: null, total: 0 })).toBe("carregando");
  });
  it("carregou e não há nada: 'vazio'", () => {
    expect(estadoLista({ loaded: true, error: null, total: 0 })).toBe("vazio");
  });
  it("a carga falhou e não há dados: 'erro', e NÃO 'vazio' (a loja marca loaded=true mesmo na falha)", () => {
    expect(estadoLista({ loaded: true, error: "Sem conexão", total: 0 })).toBe("erro");
  });
  it("há dados: 'ok', mesmo que a última atualização tenha falhado (os dados continuam na tela)", () => {
    expect(estadoLista({ loaded: true, error: null, total: 3 })).toBe("ok");
    expect(estadoLista({ loaded: true, error: "Sem conexão", total: 3 })).toBe("ok");
  });
});

describe("faixa de erro", () => {
  it("mostra a mensagem e recarrega tudo ao clicar em 'Tentar de novo'", () => {
    const refresh = vi.spyOn(store, "refresh").mockResolvedValue(undefined);
    render(<LoadError mensagem="Sem conexão com o servidor." temDados={false} />);
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível carregar os dados");
    expect(screen.getByRole("alert").textContent).toContain("Sem conexão com o servidor.");
    fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/ }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("com dados já na tela, diz que são os últimos carregados", () => {
    render(<LoadError mensagem="Falha ao atualizar." temDados />);
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível atualizar");
    expect(screen.getByRole("alert").textContent).toContain("últimos dados carregados");
  });
});

describe("esqueletos", () => {
  it("linhas de tabela com o número pedido de linhas e colunas, e um aviso para leitor de tela", () => {
    const { container } = render(
      <Table>
        <TableBody>
          <SkeletonRows linhas={3} colunas={4} />
        </TableBody>
      </Table>,
    );
    expect(screen.getAllByTestId("linha-esqueleto")).toHaveLength(3);
    expect(container.querySelectorAll("tr:first-child td")).toHaveLength(4);
    expect(screen.getByRole("status").textContent).toBe("Carregando…");
  });

  it("cards de carregamento", () => {
    render(<SkeletonCards n={4} />);
    expect(screen.getAllByTestId("card-esqueleto")).toHaveLength(4);
  });
});
