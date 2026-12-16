/**
 * Migrações versionadas do schema IndexedDB (ADR 0006).
 *
 * Cada passo declara:
 * - `stores`: o schema Dexie da versão (tabelas novas/alteradas; `null` remove a tabela);
 * - `transforms`: funções puras por tabela que convertem um registro da versão
 *   anterior para esta (retornar `null` remove o registro).
 *
 * As MESMAS funções são usadas (1) no upgrade do banco local e (2) para converter
 * backups de versões anteriores antes da restauração. Um único código de migração,
 * testado uma vez, serve aos dois caminhos.
 *
 * Regras:
 * - Migrações são aditivas por padrão.
 * - `destructive: true` (remove tabela, apaga ou reduz dados) exige backup
 *   exportado antes da atualização; o app bloqueia até isso ser feito.
 * - Nunca editar um passo já publicado; criar um novo.
 */
export type RowTransform = (row: Record<string, unknown>) => Record<string, unknown> | null;

export interface MigrationStep {
  version: number;
  description: string;
  stores: Record<string, string | null>;
  transforms?: Record<string, RowTransform>;
  destructive: boolean;
}

export const MIGRATIONS: readonly MigrationStep[] = [
  {
    version: 1,
    description: 'Fundação: meta, chaveiro, administrador, auditoria e histórico de backups.',
    destructive: false,
    stores: {
      meta: 'key',
      keyring: 'id',
      admin: 'id',
      auditLog: '++seq, &id, at, action, [entity+entityId]',
      backupLog: 'id, at, kind',
    },
  },
];

export function latestVersion(migrations: readonly MigrationStep[]): number {
  return migrations.reduce((max, m) => Math.max(max, m.version), 0);
}

export const SCHEMA_VERSION = latestVersion(MIGRATIONS);

/** Tabelas existentes ao final da cadeia de migrações. */
export function tablesAt(migrations: readonly MigrationStep[], version: number): string[] {
  const tables = new Set<string>();
  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    if (m.version > version) break;
    for (const [name, def] of Object.entries(m.stores)) {
      if (def === null) tables.delete(name);
      else tables.add(name);
    }
  }
  return [...tables].sort();
}

export function pendingMigrations(
  migrations: readonly MigrationStep[],
  fromVersion: number,
): MigrationStep[] {
  return [...migrations]
    .filter((m) => m.version > fromVersion)
    .sort((a, b) => a.version - b.version);
}

/**
 * Converte o conteúdo de um backup de `fromVersion` até a versão mais recente,
 * aplicando as mesmas transformações das migrações do banco.
 */
export function migrateTables(
  migrations: readonly MigrationStep[],
  fromVersion: number,
  tables: Record<string, Record<string, unknown>[]>,
): Record<string, Record<string, unknown>[]> {
  let current: Record<string, Record<string, unknown>[]> = { ...tables };
  for (const step of pendingMigrations(migrations, fromVersion)) {
    const next: Record<string, Record<string, unknown>[]> = { ...current };
    for (const [name, def] of Object.entries(step.stores)) {
      if (def === null) delete next[name];
      else next[name] ??= [];
    }
    for (const [name, transform] of Object.entries(step.transforms ?? {})) {
      next[name] = (next[name] ?? [])
        .map((row) => transform(structuredClone(row)))
        .filter((row): row is Record<string, unknown> => row !== null);
    }
    current = next;
  }
  return current;
}

/** Definição Dexie (string) de cada tabela existente na versão indicada. */
export function storeSpecsAt(
  migrations: readonly MigrationStep[],
  version: number,
): Record<string, string> {
  const specs: Record<string, string> = {};
  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    if (m.version > version) break;
    for (const [name, def] of Object.entries(m.stores)) {
      if (def === null) delete specs[name];
      else specs[name] = def;
    }
  }
  return specs;
}

/**
 * Caminhos de chave que precisam ser únicos numa tabela: a chave primária
 * (com ou sem `++`) e os índices `&`. Índices compostos `[a+b]` viram listas.
 */
export function uniqueKeyPaths(spec: string): (string | string[])[] {
  const parts = spec.split(',').map((p) => p.trim());
  const paths: (string | string[])[] = [];
  parts.forEach((part, index) => {
    const isPrimary = index === 0;
    if (!isPrimary && !part.startsWith('&')) return;
    const path = part.replace(/^(\+\+|&)/, '');
    if (path === '' || path.startsWith('*')) return;
    paths.push(path.startsWith('[') ? path.slice(1, -1).split('+') : path);
  });
  return paths;
}
