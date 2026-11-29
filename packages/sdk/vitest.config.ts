import { defineProject } from 'vitest/config'

export default defineProject({
  test: {
    name: '@gscdump/sdk',
    globals: true,
    // The root Vitest run uses the same worker limit for both projects.
    maxWorkers: 4,
    setupFiles: ['../../vitest.setup.ts'],
    typecheck: {
      enabled: true,
      include: ['**/*.test-d.ts'],
      tsconfig: './tsconfig.test.json',
    },
  },
})
