/** Se `e` for violação de unicidade do Postgres (23505), devolve o nome da restrição/índice (ou "" se desconhecido). */
export function uniqueViolation(e: unknown): string | null {
  if (typeof e !== "object" || e === null) return null;
  const err = e as { code?: unknown; constraint?: unknown };
  return err.code === "23505" ? String(err.constraint ?? "") : null;
}

/** Violação de chave estrangeira do Postgres: 23001 (ON DELETE RESTRICT) ou 23503. Tentou apagar algo que ainda é referenciado. */
export function foreignKeyViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && ["23001", "23503"].includes(String((e as { code?: unknown }).code));
}
