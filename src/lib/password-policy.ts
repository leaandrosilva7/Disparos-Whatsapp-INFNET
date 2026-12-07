/**
 * Política de senha. Compartilhada: a tela confere na hora (resposta imediata); o servidor confere de novo (é ele quem vale).
 * bcrypt só considera os primeiros 72 BYTES da senha; acima disso rejeitamos em vez de truncar em silêncio.
 */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX_BYTES = 72;

/** Texto do problema com a senha, ou null se ela é aceitável. */
export function passwordProblem(senha: string): string | null {
  if (senha.length < PASSWORD_MIN) return `A senha deve ter pelo menos ${PASSWORD_MIN} caracteres.`;
  if (new TextEncoder().encode(senha).length > PASSWORD_MAX_BYTES) return `A senha deve ter no máximo ${PASSWORD_MAX_BYTES} bytes (cerca de ${PASSWORD_MAX_BYTES} caracteres simples).`;
  return null;
}
