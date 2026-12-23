// Installs the git hooks (lefthook) on `pnpm install`, but only inside a git checkout:
// deploy builds (e.g. Vercel) install without a .git folder.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (existsSync('.git')) execSync('pnpm exec lefthook install', { stdio: 'inherit' });
