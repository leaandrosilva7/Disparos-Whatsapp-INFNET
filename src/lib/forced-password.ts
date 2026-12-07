/** Rota onde quem tem senha temporária é obrigado a ficar até trocá-la. */
export const CHANGE_PASSWORD_ROUTE = "/minha-conta";

/**
 * Para onde redirecionar quem está com senha temporária: para a página de troca, de qualquer outra tela. `null` = não redirecionar
 * (a pessoa já está na página de troca, ou a senha é própria). O servidor também recusa qualquer outra ação até a troca.
 */
export function forcedPasswordRedirect(user: { trocaObrigatoria: boolean }, pathname: string): typeof CHANGE_PASSWORD_ROUTE | null {
  return user.trocaObrigatoria && pathname !== CHANGE_PASSWORD_ROUTE ? CHANGE_PASSWORD_ROUTE : null;
}
