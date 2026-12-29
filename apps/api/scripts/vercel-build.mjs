import { spawnSync } from 'node:child_process';

function run(command, args) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (process.env.VERCEL_ENV === 'production') {
  if (process.env.CONNECTORS_MIGRATION === 'check') {
    run('npx', ['prisma', 'migrate', 'status']);
  }

  if (process.env.CONNECTORS_MIGRATION === 'apply') {
    run('npx', ['prisma', 'migrate', 'deploy']);
  }
}

run('npx', ['prisma', 'generate']);
