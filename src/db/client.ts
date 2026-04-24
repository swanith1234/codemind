import { PrismaClient } from '@prisma/client';

/**
 * Singleton Prisma client instance.
 * Use this across the entire Code-Mind engine to avoid connection pool exhaustion.
 */
const prisma = new PrismaClient({
  log: [
    { level: 'warn', emit: 'event' },
    { level: 'error', emit: 'event' },
  ],
});

prisma.$on('warn', (e) => {
  console.warn('[Prisma WARN]', e.message);
});

prisma.$on('error', (e) => {
  console.error('[Prisma ERROR]', e.message);
});

export default prisma;
