const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const rCount = await prisma.restaurant.count();
  const dCount = await prisma.dish.count();
  const firstR = await prisma.restaurant.findFirst({ orderBy: { id: 'asc' } });
  const lastR = await prisma.restaurant.findFirst({ orderBy: { id: 'desc' } });
  const firstD = await prisma.dish.findFirst({ orderBy: { id: 'asc' } });
  const lastD = await prisma.dish.findFirst({ orderBy: { id: 'desc' } });
  console.log('Restaurants:', rCount, 'First:', firstR.id, 'Last:', lastR.id);
  console.log('Dishes:', dCount, 'First:', firstD.id, 'Last:', lastD.id);
}

main().finally(() => prisma.$disconnect());