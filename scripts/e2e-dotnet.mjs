// Runs the browser tests against the .NET backend.
//   node scripts/e2e-dotnet.mjs [playwright arguments]
// It builds the browser code and the .NET projects first.

import { spawnSync } from 'node:child_process';

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', shell: true, env: { ...process.env, ...env } });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('npm', ['run', 'build']);
run('dotnet', ['build', 'dotnet/NumberQuest.slnx', '--nologo', '-v', 'q']);
run('npx', ['playwright', 'test', ...process.argv.slice(2)], { NQ_BACKEND: 'dotnet' });
