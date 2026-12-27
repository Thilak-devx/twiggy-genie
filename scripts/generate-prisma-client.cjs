const { spawnSync } = require('node:child_process');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const provider = process.argv[2];
const schemas = {
  sqlite: 'prisma/schema.prisma',
  postgresql: 'prisma/postgres/schema.prisma',
};
const schema = schemas[provider];

if (!schema) {
  process.stderr.write('Choose sqlite or postgresql for Prisma client generation.\n');
  process.exit(2);
}

const prismaCli = require.resolve('prisma');
const codegenUrl = provider === 'sqlite'
  ? 'file:./dev.db'
  : 'postgresql://twiggy_codegen:local_only@127.0.0.1:5432/twiggy_codegen?schema=public';

// Generation is schema-only. Use local placeholders so this command never
// needs or contacts a configured/remote database URL.
const result = spawnSync(
  process.execPath,
  [prismaCli, 'generate', '--schema', schema],
  {
    cwd: projectRoot,
    env: { ...process.env, DATABASE_URL: codegenUrl, DIRECT_URL: codegenUrl },
    stdio: 'inherit',
  },
);

if (result.error) {
  process.stderr.write('Unable to launch the installed Prisma CLI for client generation.\n');
  process.exit(1);
}
process.exit(result.status ?? 1);
