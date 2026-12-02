import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    reporters: ['default'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'text'],
      include: ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts'],
      exclude: [
        '**/*.test.ts',
        '**/index.ts',
        // Browser bundle: verified by `pnpm build`, never imported by vitest.
        'apps/web/**',
        // Composition roots and decorator-only modules: no branching logic to cover.
        'apps/*/src/main.ts',
        'apps/*/src/load-env.ts',
        'apps/api/src/app.module.ts',
        'apps/api/src/db.module.ts',
        'apps/api/src/providers.module.ts',
        'apps/api/src/tokens.ts',
        '**/*.dto.ts',
        // Schema and migrations are exercised by the DB suites, not by unit tests.
        'packages/db/src/**',
      ],
      thresholds: {
        statements: 85,
        branches: 80,
        functions: 80,
        lines: 85,
      },
    },
  },
});
