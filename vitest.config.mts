import path from 'node:path';
import { defineConfig } from 'vitest/config';

const rootDir = import.meta.dirname;

export default defineConfig({
  oxc: {
    jsx: {
      runtime: 'automatic',
    },
  },
  resolve: {
    alias: {
      '@nexus/shared/failure-lab': path.resolve(
        rootDir,
        'packages/shared/src/types/failure-lab.ts'
      ),
      '@nexus/shared': path.resolve(rootDir, 'packages/shared/src/index.ts'),
      '@nexus/contracts': path.resolve(rootDir, 'packages/contracts/src/index.ts'),
      '@nexus/ai-core': path.resolve(rootDir, 'packages/ai-core/src/index.ts'),
      '@nexus/agent-runtime': path.resolve(rootDir, 'packages/agent-runtime/src/index.ts'),
      '@nexus/tool-registry': path.resolve(rootDir, 'packages/tool-registry/src/index.ts'),
      '@nexus/policy-engine': path.resolve(rootDir, 'packages/policy-engine/src/index.ts'),
      '@nexus/observability': path.resolve(rootDir, 'packages/observability/src/index.ts'),
      '@nexus/evaluations': path.resolve(rootDir, 'packages/evaluations/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: [
      'packages/**/*.test.ts',
      'packages/**/*.test.tsx',
      'apps/**/*.test.ts',
      'apps/**/*.test.tsx',
      'tests/**/*.test.ts',
    ],
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
