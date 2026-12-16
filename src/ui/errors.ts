/** Mensagem amigável para exibir ao usuário a partir de um erro qualquer. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'ZodError') return 'Valor inválido. Confira os campos.';
    return error.message;
  }
  return 'Ocorreu um erro inesperado.';
}
