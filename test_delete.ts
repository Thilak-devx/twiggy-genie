import { PrismaClient } from '@prisma/client';

async function main() {
  const p = new PrismaClient({
    datasources: {
      db: { url: 'file:./test.db' }
    },
    log: ['query']
  });

  try {
    const result = await p.cartItem.deleteMany();
    console.log('deleteMany worked:', result);
  } catch (e) {
    console.error('Error:', e);
  }
  await p.$disconnect();
}

main();