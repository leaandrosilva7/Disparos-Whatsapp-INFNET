import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { clickableRow, ViewDetailsButton } from "./ViewDetailsButton";

afterEach(cleanup);

/** Uma linha como a da lista de campanhas: clicável, com o olhinho e um botão de ação no meio. */
function Linha({ detalhes, abrir, acao }: { detalhes: boolean; abrir: () => void; acao: () => void }) {
  return (
    <Table>
      <TableBody>
        <TableRow data-testid="linha" {...clickableRow(detalhes, abrir)}>
          <TableCell>Black Friday</TableCell>
          <TableCell>
            <div onClick={(e) => e.stopPropagation()}>
              <ViewDetailsButton nome="Black Friday" disponivel={detalhes} onOpen={abrir} />
              <button onClick={acao}>Pausar</button>
            </div>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

describe("linha clicável com o olhinho", () => {
  it("clicar em qualquer ponto da linha abre os detalhes, e a linha mostra a mãozinha", () => {
    const abrir = vi.fn();
    render(<Linha detalhes abrir={abrir} acao={() => {}} />);
    const linha = screen.getByTestId("linha");
    expect(linha.className).toContain("cursor-pointer");
    fireEvent.click(screen.getByText("Black Friday"));
    expect(abrir).toHaveBeenCalledTimes(1);
  });

  it("o olhinho tem nome acessível e abre os detalhes UMA vez só (o clique não vaza para a linha)", () => {
    const abrir = vi.fn();
    render(<Linha detalhes abrir={abrir} acao={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Ver detalhes de Black Friday" }));
    expect(abrir).toHaveBeenCalledTimes(1);
  });

  it("os botões de ação da linha não abrem os detalhes", () => {
    const abrir = vi.fn();
    const acao = vi.fn();
    render(<Linha detalhes abrir={abrir} acao={acao} />);
    fireEvent.click(screen.getByRole("button", { name: "Pausar" }));
    expect(acao).toHaveBeenCalledTimes(1);
    expect(abrir).not.toHaveBeenCalled();
  });

  it("sem detalhes: linha sem mãozinha, sem olhinho, e clicar não faz nada", () => {
    const abrir = vi.fn();
    render(<Linha detalhes={false} abrir={abrir} acao={() => {}} />);
    expect(screen.getByTestId("linha").className).not.toContain("cursor-pointer");
    expect(screen.queryByRole("button", { name: /Ver detalhes/ })).toBeNull();
    fireEvent.click(screen.getByText("Black Friday"));
    expect(abrir).not.toHaveBeenCalled();
  });
});
