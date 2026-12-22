import { PrismaClient } from '@prisma/client';

async function main() {
  const p = new PrismaClient({
    datasources: {
      db: { url: 'file:./test.db' }
    }
  });

  const r = await p.$queryRaw`SELECT name FROM sqlite_master WHERE type='table'`;
  console.log(r);
  await p.$disconnect();
}

main();