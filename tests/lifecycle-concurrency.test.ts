import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { cancelOrder } from '../src/orders/service';
import { LifecycleSimulator } from '../src/simulator/lifecycle';
import { setPrismaClient } from '../src/common/prisma';
import { testPrisma } from './setup';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

afterEach(() => {
  vi.useRealTimers();
  setPrismaClient(testPrisma);
});

describe('order lifecycle concurrency', () => {
  it('does not let a stale simulator cycle overwrite a concurrent cancellation', async () => {
    const simulatorAttempted = deferred();
    const releaseSimulator = deferred();
    const row = { id: 'order-race-1', userId: 'user-race-1', status: 'PLACED' };
    const fakeDb = {
      order: {
        findMany: vi.fn(async () => [{ ...row }]),
        findUnique: vi.fn(async () => ({ ...row })),
        updateMany: vi.fn(async ({ where, data }: any) => {
          if (data.status === 'ACCEPTED') {
            simulatorAttempted.resolve();
            await releaseSimulator.promise;
          }
          if (where.id !== row.id || where.status !== row.status || (where.userId && where.userId !== row.userId)) {
            return { count: 0 };
          }
          row.status = data.status;
          return { count: 1 };
        }),
      },
    };

    setPrismaClient(fakeDb as unknown as PrismaClient);
    const simulator = new LifecycleSimulator({ intervalMs: 60_000 }, fakeDb as unknown as PrismaClient);
    simulator.start();
    await simulatorAttempted.promise;

    await expect(cancelOrder(row.userId, row.id)).resolves.toEqual({ orderId: row.id, status: 'CANCELLED' });
    releaseSimulator.resolve();
    await simulator.stop();

    expect(row.status).toBe('CANCELLED');
    expect(fakeDb.order.updateMany).toHaveBeenCalledWith({
      where: { id: row.id, status: 'PLACED' },
      data: { status: 'ACCEPTED' },
    });
    await expect(simulator.advanceOrderManually(row.id)).rejects.toThrow('terminal state: CANCELLED');
  });

  it('retries cancellation against ACCEPTED if the simulator wins the PLACED transition', async () => {
    const row = { id: 'order-race-2', userId: 'user-race-2', status: 'PLACED' };
    let simulatedTransition = false;
    const fakeDb = {
      order: {
        findUnique: vi.fn(async () => ({ ...row })),
        updateMany: vi.fn(async ({ where, data }: any) => {
          if (data.status === 'CANCELLED' && row.status === 'PLACED' && !simulatedTransition) {
            simulatedTransition = true;
            row.status = 'ACCEPTED';
            return { count: 0 };
          }
          if (where.id !== row.id || where.status !== row.status || where.userId !== row.userId) return { count: 0 };
          row.status = data.status;
          return { count: 1 };
        }),
      },
    };

    setPrismaClient(fakeDb as unknown as PrismaClient);
    await expect(cancelOrder(row.userId, row.id)).resolves.toEqual({ orderId: row.id, status: 'CANCELLED' });
    expect(row.status).toBe('CANCELLED');
    expect(fakeDb.order.updateMany).toHaveBeenCalledTimes(2);
  });

  it('waits for an active cycle on shutdown and does not start overlapping cycles', async () => {
    vi.useFakeTimers();
    const cycleStarted = deferred();
    const finishCycle = deferred<any[]>();
    const fakeDb = {
      order: {
        findMany: vi.fn(async () => {
          cycleStarted.resolve();
          return finishCycle.promise;
        }),
      },
    };
    const simulator = new LifecycleSimulator({ intervalMs: 10 }, fakeDb as unknown as PrismaClient);
    simulator.start();
    await cycleStarted.promise;

    await vi.advanceTimersByTimeAsync(100);
    expect(fakeDb.order.findMany).toHaveBeenCalledTimes(1);

    let shutdownFinished = false;
    const shutdown = simulator.stop().then(() => { shutdownFinished = true; });
    expect(shutdownFinished).toBe(false);

    finishCycle.resolve([]);
    await shutdown;
    expect(shutdownFinished).toBe(true);
  });
});
