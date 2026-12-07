import { describe, expect, it } from "vitest";
import { PASSWORD_MAX_BYTES, PASSWORD_MIN, passwordProblem } from "./password-policy";

describe("política de senha", () => {
  it("aceita de 10 caracteres em diante", () => {
    expect(passwordProblem("a".repeat(PASSWORD_MIN))).toBeNull();
    expect(passwordProblem("uma senha longa e boa")).toBeNull();
  });
  it("recusa curta demais", () => {
    expect(passwordProblem("curta")).toMatch(/pelo menos 10 caracteres/);
    expect(passwordProblem("a".repeat(PASSWORD_MIN - 1))).not.toBeNull();
  });
  it("recusa acima do limite do bcrypt, contando BYTES (acentos ocupam 2)", () => {
    expect(passwordProblem("a".repeat(PASSWORD_MAX_BYTES))).toBeNull();
    expect(passwordProblem("a".repeat(PASSWORD_MAX_BYTES + 1))).toMatch(/no máximo 72 bytes/);
    expect(passwordProblem("é".repeat(37))).not.toBeNull(); // 74 bytes
    expect(passwordProblem("é".repeat(36))).toBeNull(); // 72 bytes
  });
});
