/**
 * Limites de importação de backup (revisão de homologação, achado 3 — aprovados
 * pela Central de Comando). Protegem contra arquivos gigantes, bombas de
 * descompressão e estruturas JSON patológicas. Válidos para o formato 1 (Fase 1);
 * devem ser revistos quando houver anexos (Fase 2+, ADR 0007/0008).
 */
const MiB = 1024 * 1024;

export const BACKUP_LIMITS = Object.freeze({
  /** Tamanho máximo do arquivo de backup. */
  maxFileBytes: 64 * MiB,
  /** Tamanho máximo do conteúdo após descomprimir. */
  maxDecompressedBytes: 256 * MiB,
  /** Taxa máxima descomprimido/comprimido, verificada após `ratioGraceBytes`. */
  maxCompressionRatio: 100,
  ratioGraceBytes: 1 * MiB,
  /** Total de registros somando todas as tabelas. */
  maxTotalRows: 2_000_000,
  /** Maior string individual no conteúdo (caracteres). */
  maxStringLength: 1 * MiB,
  /** Profundidade máxima de aninhamento do JSON do conteúdo. */
  maxJsonDepth: 32,
  /** Comprimento máximo de chaves de objeto no conteúdo. */
  maxKeyLength: 256,
});

export type BackupLimits = typeof BACKUP_LIMITS;

export class BackupLimitError extends Error {
  constructor(message: string) {
    super(`Backup recusado por segurança: ${message}`);
    this.name = 'BackupLimitError';
  }
}

export function formatMiB(bytes: number): string {
  return `${Math.round(bytes / MiB)} MiB`;
}

/**
 * Percorre o JSON já analisado de forma iterativa (sem recursão, para não
 * estourar a pilha) e aplica os limites de profundidade e de tamanho de strings.
 */
export function assertJsonLimits(value: unknown, limits: BackupLimits = BACKUP_LIMITS): void {
  const stack: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  while (stack.length > 0) {
    const { value: current, depth } = stack.pop()!;
    if (typeof current === 'string') {
      if (current.length > limits.maxStringLength)
        throw new BackupLimitError('texto excessivamente longo no conteúdo.');
      continue;
    }
    if (current === null || typeof current !== 'object') continue;
    if (depth >= limits.maxJsonDepth)
      throw new BackupLimitError('estrutura aninhada além do permitido.');
    if (Array.isArray(current)) {
      for (const item of current) stack.push({ value: item, depth: depth + 1 });
    } else {
      for (const [key, item] of Object.entries(current)) {
        if (key.length > limits.maxKeyLength)
          throw new BackupLimitError('nome de campo excessivamente longo.');
        stack.push({ value: item, depth: depth + 1 });
      }
    }
  }
}
