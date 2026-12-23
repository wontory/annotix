import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  use: { baseURL: 'http://localhost:5173', viewport: { width: 1600, height: 900 } },
  webServer: {
    // Generate the Panda CSS runtime first: a fresh clone has no styled-system/ yet.
    command:
      'pnpm --filter playground codegen && pnpm --filter playground exec vite --port 5173 --strictPort',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
