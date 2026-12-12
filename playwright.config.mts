import { defineConfig } from '@playwright/test'
// Specs import app code that uses the shared core, which is TypeScript under node_modules: load it (runner and workers).
import 'simple-viz-to-budget-core/node'

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/tmp-root.ts',
  timeout: 120_000,
  workers: 1,
  // CI runners are slower and noisier than a desktop: a test that passes on retry is reported as flaky, not hidden.
  retries: process.env.CI ? 2 : 0,
  // On CI, failures also become GitHub annotations, which are public (job logs need sign-in).
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: { trace: 'retain-on-failure' }
})
