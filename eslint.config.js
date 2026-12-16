import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'dev-dist', 'coverage', 'test-results', 'playwright-report'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2023, globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // A interface não acessa o IndexedDB diretamente (Blueprint §14).
    files: ['src/ui/**/*.{ts,tsx}', 'src/modules/**/ui/**/*.{ts,tsx}', 'src/app/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['dexie'], message: 'A UI não acessa o banco diretamente; use serviços.' },
            {
              group: ['**/infra/db/*'],
              message: 'A UI não acessa o banco diretamente; use serviços (tipos são permitidos).',
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
);
