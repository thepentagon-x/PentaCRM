import js from '@eslint/js';
import next from '@next/eslint-plugin-next';
import hooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import ts from 'typescript-eslint';

/** Keeps dependencies pointing inward. See ARCHITECTURE.md. */
const forbid = (files, group, message) => ({
  files,
  ignores: ['**/*.test.ts'],
  rules: { 'no-restricted-imports': ['error', { patterns: [{ group, message }] }] },
});

export default ts.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/.next/**', '**/generated/**', '**/next-env.d.ts', 'coverage/**'],
  },
  js.configs.recommended,
  ts.configs.recommended,
  {
    languageOptions: { globals: globals.node },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': 'error',
    },
  },
  {
    // Runs on other people's websites, where the console is the only place to explain a mistake.
    files: ['apps/web/public/*.js'],
    languageOptions: { globals: globals.browser, sourceType: 'script' },
    rules: { 'no-console': 'off' },
  },
  { files: ['**/prisma/*.ts', 'infrastructure/**', 'e2e/**'], rules: { 'no-console': 'off' } },
  {
    files: ['apps/web/**/*.{ts,tsx}', 'packages/ui/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': hooks, '@next/next': next },
    settings: { next: { rootDir: 'apps/web' } },
    rules: {
      ...hooks.configs.recommended.rules,
      ...next.configs.recommended.rules,
      '@next/next/no-html-link-for-pages': 'off',
      // Signing in and out reload the page on purpose, which clears the previous user's cached data.
      '@next/next/no-location-assign-relative-destination': 'off',
    },
  },
  forbid(['packages/domain/**'], ['@pentacrm/*', '@prisma/*'], 'Domain rules stay independent of everything else.'),
  forbid(['packages/contracts/**'], ['@pentacrm/*'], 'Contracts depend on nothing.'),
  forbid(
    ['packages/connector-sdk/**', 'packages/connectors/**'],
    ['@pentacrm/database', '@pentacrm/application', '@pentacrm/contracts'],
    'Connectors reach the CRM only through the SDK.',
  ),
  forbid(
    ['packages/application/**'],
    ['@pentacrm/connector-*', '!@pentacrm/connector-sdk'],
    'Use the connector registry, not a specific connector.',
  ),
  forbid(
    ['apps/web/**', 'packages/ui/**'],
    ['@pentacrm/database', '@pentacrm/application', '@pentacrm/auth'],
    'The web app talks to the API.',
  ),
);
