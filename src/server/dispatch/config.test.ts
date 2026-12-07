// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { getDispatchEnv } from "../env";

const KEYS = ["DISPATCH_WINDOW_START", "DISPATCH_WINDOW_END", "DISPATCH_WINDOW_DAYS", "DISPATCH_DELAY_MIN_MS", "DISPATCH_DELAY_MAX_MS"];
afterEach(() => KEYS.forEach((k) => delete process.env[k]));

describe("configuração do motor (DISPATCH_*)", () => {
  it("padrões: sem janela de horário, 8 a 20 s entre mensagens", () => {
    const c = getDispatchEnv();
    expect(c.DISPATCH_WINDOW_START).toBeUndefined();
    expect(c.DISPATCH_WINDOW_END).toBeUndefined();
    expect(c).toMatchObject({ DISPATCH_WINDOW_DAYS: "1,2,3,4,5", DISPATCH_DELAY_MIN_MS: 8000, DISPATCH_DELAY_MAX_MS: 20000 });
  });

  it("aceita a janela e trata variável vazia como ausente", () => {
    process.env["DISPATCH_WINDOW_START"] = "08:00";
    process.env["DISPATCH_WINDOW_END"] = "18:30";
    process.env["DISPATCH_WINDOW_DAYS"] = "";
    expect(getDispatchEnv()).toMatchObject({ DISPATCH_WINDOW_START: "08:00", DISPATCH_WINDOW_END: "18:30", DISPATCH_WINDOW_DAYS: "1,2,3,4,5" });
  });

  it("recusa início sem fim, início depois do fim, hora ou dia inválidos e intervalo invertido", () => {
    process.env["DISPATCH_WINDOW_START"] = "08:00";
    expect(() => getDispatchEnv()).toThrow(/DISPATCH_WINDOW_START/);
    process.env["DISPATCH_WINDOW_END"] = "07:00";
    expect(() => getDispatchEnv()).toThrow(/DISPATCH_WINDOW_START/);
    process.env["DISPATCH_WINDOW_END"] = "25:00";
    expect(() => getDispatchEnv()).toThrow(/DISPATCH_WINDOW_END/);
    process.env["DISPATCH_WINDOW_END"] = "18:00";
    process.env["DISPATCH_WINDOW_DAYS"] = "0,8";
    expect(() => getDispatchEnv()).toThrow(/DISPATCH_WINDOW_DAYS/);
    delete process.env["DISPATCH_WINDOW_START"];
    delete process.env["DISPATCH_WINDOW_END"];
    delete process.env["DISPATCH_WINDOW_DAYS"];
    process.env["DISPATCH_DELAY_MIN_MS"] = "30000";
    expect(() => getDispatchEnv()).toThrow(/DISPATCH_DELAY_MIN_MS/);
  });
});
