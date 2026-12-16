import type { Bytes } from '../../shared/bytes';
import { BACKUP_LIMITS, BackupLimitError, formatMiB } from './limits';

/** gzip via Compression Streams API (nativa no navegador e no Node 22). */
export async function gzip(data: Bytes): Promise<Bytes> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export interface GunzipLimits {
  maxBytes: number;
  maxRatio: number;
  ratioGraceBytes: number;
}

/**
 * Descompressão com contador: lê em blocos e interrompe assim que o total
 * ultrapassa o limite absoluto ou, passado o período de tolerância, a taxa de
 * compressão máxima. Protege contra bombas de descompressão sem nunca
 * materializar o conteúdo inteiro além do limite.
 */
export async function gunzip(
  data: Bytes,
  limits: GunzipLimits = {
    maxBytes: BACKUP_LIMITS.maxDecompressedBytes,
    maxRatio: BACKUP_LIMITS.maxCompressionRatio,
    ratioGraceBytes: BACKUP_LIMITS.ratioGraceBytes,
  },
): Promise<Bytes> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limits.maxBytes) {
        throw new BackupLimitError(`conteúdo descomprimido excede ${formatMiB(limits.maxBytes)}.`);
      }
      if (total > limits.ratioGraceBytes && total > data.length * limits.maxRatio) {
        throw new BackupLimitError(`taxa de compressão anômala (acima de ${limits.maxRatio}:1).`);
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
