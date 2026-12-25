/**
 * Application Entry Point
 */

// Load local .env before app modules capture authentication or provider config.
import 'dotenv/config';
import { buildApp } from './server';
import prisma from './common/prisma';

async function main() {
  const app = await buildApp();

  const port = parseInt(process.env.PORT || '3000', 10);
  const host = process.env.HOST || '0.0.0.0';

  try {
    await app.listen({ port, host });
    console.log(`🚀 Server running at http://${host}:${port}`);
    console.log(`Health: http://${host}:${port}/health | Readiness: http://${host}:${port}/ready`);

    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      try {
        await app.close();
      } catch (err) {
        app.log.error(err, 'Graceful shutdown failed');
        process.exitCode = 1;
      } finally {
        try {
          await prisma.$disconnect();
        } catch (err) {
          app.log.error(err, 'Database shutdown failed');
          process.exitCode = 1;
        }
      }
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

main();
