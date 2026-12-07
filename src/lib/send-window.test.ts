import { describe, expect, it } from "vitest";
import { describeSendWindow, isWindowOpen, nextWindowOpening, parseSendWindow } from "./send-window";

// Brasília = UTC-3. 2026-11-09 é segunda-feira; 2026-11-14, sábado.
const w = parseSendWindow("08:00", "18:00", "1,2,3,4,5")!;
const utc = (s: string) => new Date(s);

describe("janela de envio", () => {
  it("sem início e fim não há janela", () => {
    expect(parseSendWindow(undefined, undefined, "1,2,3,4,5")).toBeNull();
    expect(parseSendWindow("08:00", undefined, "1,2,3,4,5")).toBeNull();
  });

  it("abre às 08:00 (inclusive) e fecha às 18:00 (exclusive), no horário de Brasília", () => {
    expect(isWindowOpen(w, utc("2026-11-09T10:59:00Z"))).toBe(false); // 07:59
    expect(isWindowOpen(w, utc("2026-11-09T11:00:00Z"))).toBe(true); // 08:00
    expect(isWindowOpen(w, utc("2026-11-09T20:59:59Z"))).toBe(true); // 17:59:59
    expect(isWindowOpen(w, utc("2026-11-09T21:00:00Z"))).toBe(false); // 18:00
  });

  it("fim de semana fica fechado mesmo no meio do dia", () => {
    expect(isWindowOpen(w, utc("2026-11-14T15:00:00Z"))).toBe(false); // sábado 12:00
    expect(isWindowOpen(w, utc("2026-11-15T15:00:00Z"))).toBe(false); // domingo
  });

  it("calcula quando abre de novo", () => {
    expect(nextWindowOpening(w, utc("2026-11-09T05:30:15Z"))).toEqual(utc("2026-11-09T11:00:00Z")); // segunda 02:30 -> hoje 08:00
    expect(nextWindowOpening(w, utc("2026-11-09T22:00:00Z"))).toEqual(utc("2026-11-10T11:00:00Z")); // segunda 19:00 -> terça 08:00
    expect(nextWindowOpening(w, utc("2026-11-13T22:00:00Z"))).toEqual(utc("2026-11-16T11:00:00Z")); // sexta à noite -> segunda
    expect(nextWindowOpening(w, utc("2026-11-14T15:00:00Z"))).toEqual(utc("2026-11-16T11:00:00Z")); // sábado -> segunda
    const aberta = utc("2026-11-09T14:00:00Z");
    expect(nextWindowOpening(w, aberta)).toBe(aberta);
  });

  it("descreve a janela em texto", () => {
    expect(describeSendWindow(w)).toBe("08:00 às 18:00, seg a sex");
    expect(describeSendWindow(parseSendWindow("09:00", "12:30", "1,3,5")!)).toBe("09:00 às 12:30, seg, qua, sex");
    expect(describeSendWindow(parseSendWindow("08:00", "20:00", "1,2,3,4,5,6,7")!)).toBe("08:00 às 20:00, todos os dias");
  });
});
