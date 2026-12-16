/**
 * Serialização JSON determinística (chaves ordenadas), usada para hashes de
 * auditoria, AAD de backup e checksums. `undefined` em objetos é omitido.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new TypeError('Número não finito não é serializável.');
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => (v === undefined ? null : sortValue(v)));
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const v = (value as Record<string, unknown>)[key];
    if (v !== undefined) out[key] = sortValue(v);
  }
  return out;
}
