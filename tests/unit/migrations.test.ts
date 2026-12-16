import { describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  type MigrationStep,
  migrateTables,
  pendingMigrations,
  SCHEMA_VERSION,
  tablesAt,
} from '../../src/infra/db/migrations';

const chain: MigrationStep[] = [
  { version: 1, description: 'v1', destructive: false, stores: { a: 'id', b: 'id' } },
  {
    version: 2,
    description: 'v2: renomeia campo e remove tabela b',
    destructive: true,
    stores: { b: null, c: 'id' },
    transforms: {
      a: (row) => (row.skip ? null : { id: row.id, fullName: row.name }),
    },
  },
];

describe('cadeia de migrações', () => {
  it('a versão atual de produção é a última da cadeia e as versões são únicas e crescentes', () => {
    const versions = MIGRATIONS.map((m) => m.version);
    expect(SCHEMA_VERSION).toBe(Math.max(...versions));
    expect(new Set(versions).size).toBe(versions.length);
    expect([...versions].sort((x, y) => x - y)).toEqual(versions);
  });

  it('nenhuma migração publicada remove tabela sem estar marcada como destrutiva', () => {
    for (const m of MIGRATIONS) {
      if (Object.values(m.stores).includes(null)) expect(m.destructive).toBe(true);
    }
  });

  it('calcula tabelas por versão e migrações pendentes', () => {
    expect(tablesAt(chain, 1)).toEqual(['a', 'b']);
    expect(tablesAt(chain, 2)).toEqual(['a', 'c']);
    expect(pendingMigrations(chain, 1).map((m) => m.version)).toEqual([2]);
  });

  it('converte conteúdo de backup antigo com as mesmas transformações', () => {
    const out = migrateTables(chain, 1, {
      a: [
        { id: '1', name: 'Ana' },
        { id: '2', name: 'X', skip: true },
      ],
      b: [{ id: 'b1' }],
    });
    expect(out).toEqual({ a: [{ id: '1', fullName: 'Ana' }], c: [] });
  });
});
