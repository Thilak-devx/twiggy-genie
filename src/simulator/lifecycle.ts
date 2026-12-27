/**
 * Order Lifecycle Simulator
 * Background job that advances order statuses through the lifecycle:
 * PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
 * CANCELLED is a terminal state (from PLACED/ACCEPTED only)
 */

import prisma from '../common/prisma';
import { Errors } from '../common/errors';
import type { PrismaClient } from '@prisma/client';

// Configuration from environment
const LIFECYCLE_INTERVAL_MS = parseInt(process.env.LIFECYCLE_INTERVAL_MS || '30000', 10);
const LIFECYCLE_STAGES = (process.env.LIFECYCLE_STAGES || 'ACCEPTED,PREPARING,OUT_FOR_DELIVERY,DELIVERED')
  .split(',')
  .map(s => s.trim());

type OrderStatus = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

// Lifecycle stages that the simulator manages (PLACED is the starting state, not managed by simulator)
const SIMULATOR_STAGES: OrderStatus[] = ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

interface LifecycleConfig {
  intervalMs: number;
  stages: OrderStatus[];
}

export class LifecycleSimulator {
  private intervalId: NodeJS.Timeout | null = null;
  private config: LifecycleConfig;
  private isRunning = false;
  private inFlightCycle: Promise<void> | null = null;
  private stopping: Promise<void> | null = null;

  constructor(config?: Partial<LifecycleConfig>, private readonly db: PrismaClient = prisma) {
    const stages = config?.stages ?? LIFECYCLE_STAGES;
    this.config = {
      intervalMs: config?.intervalMs ?? LIFECYCLE_INTERVAL_MS,
      stages: stages as OrderStatus[],
    };
  }

  /**
   * Start the lifecycle simulator
   */
  start(): void {
    if (this.stopping) {
      console.log('[Lifecycle] Simulator is still stopping');
      return;
    }
    if (this.isRunning) {
      console.log('[Lifecycle] Simulator already running');
      return;
    }

    this.isRunning = true;
    console.log(`[Lifecycle] Starting simulator with interval ${this.config.intervalMs}ms`);
    console.log(`[Lifecycle] Stages: ${this.config.stages.join(' → ')}`);

    // Run immediately on start, then at interval
    void this.runCycle();
    this.intervalId = setInterval(() => { void this.runCycle(); }, this.config.intervalMs);
  }

  /**
   * Stop the lifecycle simulator
   */
  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
    const inFlight = this.inFlightCycle;
    this.stopping = (async () => {
      if (inFlight) await inFlight;
      console.log('[Lifecycle] Simulator stopped');
    })().finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }

  /**
   * Run a single lifecycle advancement cycle
   */
  private runCycle(): Promise<void> {
    if (!this.isRunning) return Promise.resolve();
    if (this.inFlightCycle) return this.inFlightCycle;

    const cycle = this.runCycleInternal().finally(() => {
      if (this.inFlightCycle === cycle) this.inFlightCycle = null;
    });
    this.inFlightCycle = cycle;
    return cycle;
  }

  private async runCycleInternal(): Promise<void> {

    try {
      const orders = await this.db.order.findMany({
        where: {
          status: {
            in: ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'],
          },
        },
        select: {
          id: true,
          status: true,
          userId: true,
        },
      });

      for (const order of orders) {
        await this.advanceOrderIfNeeded(order.id, order.status);
      }
    } catch (error) {
      console.error('[Lifecycle] Error in cycle:', error);
    }
  }

  /**
   * Advance a single order to its next lifecycle stage if enough time has passed
   */
  private async advanceOrderIfNeeded(orderId: string, currentStatus: string): Promise<void> {
    // Cancelled and delivered orders are terminal: the simulator must never
    // resurrect a cancelled order or advance past a final state.
    if (currentStatus === 'CANCELLED' || currentStatus === 'DELIVERED') return;

    // Handle PLACED -> ACCEPTED transition
    if (currentStatus === 'PLACED') {
      try {
        const result = await this.db.order.updateMany({
          where: { id: orderId, status: 'PLACED' },
          data: { status: 'ACCEPTED' },
        });
        if (result.count === 1) console.log(`[Lifecycle] Order ${orderId}: ${currentStatus} → ACCEPTED`);
      } catch (error) {
        console.error(`[Lifecycle] Failed to advance order ${orderId}:`, error);
      }
      return;
    }
    
    const stageIndex = this.config.stages.indexOf(currentStatus as any);
    
    // If status is not in our lifecycle stages (e.g., DELIVERED, CANCELLED), skip
    if (stageIndex === -1) return;

    const nextStageIndex = stageIndex + 1;
    if (nextStageIndex >= this.config.stages.length) return; // Already at final stage

    const nextStatus = this.config.stages[nextStageIndex];

    try {
      const result = await this.db.order.updateMany({
        where: { id: orderId, status: currentStatus },
        data: { status: nextStatus },
      });
      if (result.count === 1) console.log(`[Lifecycle] Order ${orderId}: ${currentStatus} → ${nextStatus}`);
    } catch (error) {
      console.error(`[Lifecycle] Failed to advance order ${orderId}:`, error);
    }
  }

  /**
   * Manually advance a specific order (for testing)
   */
  async advanceOrderManually(orderId: string): Promise<string> {
    const order = await this.db.order.findUnique({
      where: { id: orderId },
      select: { status: true },
    });

    if (!order) {
      throw new Error(`Order ${orderId} not found`);
    }

    const currentStatus = order.status;
    
    // Handle PLACED -> ACCEPTED
    if (currentStatus === 'PLACED') {
      const result = await this.db.order.updateMany({
        where: { id: orderId, status: currentStatus },
        data: { status: 'ACCEPTED' },
      });
      if (result.count !== 1) return this.throwIfStateChanged(orderId, currentStatus);
      console.log(`[Lifecycle] Manual advance: Order ${orderId}: PLACED → ACCEPTED`);
      return 'ACCEPTED';
    }
    
    const stageIndex = this.config.stages.indexOf(currentStatus as any);
    
    if (stageIndex === -1) {
      throw new Error(`Order ${orderId} is in terminal state: ${currentStatus}`);
    }

    const nextStageIndex = stageIndex + 1;
    if (nextStageIndex >= this.config.stages.length) {
      throw new Error(`Order ${orderId} is already at final stage: ${currentStatus}`);
    }

    const nextStatus = this.config.stages[nextStageIndex];

    const result = await this.db.order.updateMany({
      where: { id: orderId, status: currentStatus },
      data: { status: nextStatus },
    });
    if (result.count !== 1) return this.throwIfStateChanged(orderId, currentStatus);

    console.log(`[Lifecycle] Manual advance: Order ${orderId}: ${currentStatus} → ${nextStatus}`);
    return nextStatus;
  }

  private async throwIfStateChanged(orderId: string, expectedStatus: string): Promise<never> {
    const latest = await this.db.order.findUnique({ where: { id: orderId }, select: { status: true } });
    if (!latest) throw new Error(`Order ${orderId} not found`);
    if (latest.status === 'CANCELLED' || latest.status === 'DELIVERED') {
      throw new Error(`Order ${orderId} is in terminal state: ${latest.status}`);
    }
    throw new Error(`Order ${orderId} status changed from ${expectedStatus} to ${latest.status} while advancing`);
  }

  /**
   * Get current simulator status
   */
  getStatus(): { running: boolean; config: LifecycleConfig } {
    return {
      running: this.isRunning,
      config: this.config,
    };
  }
}

// Singleton instance
let simulatorInstance: LifecycleSimulator | null = null;

/**
 * Get or create the lifecycle simulator singleton
 */
export function getLifecycleSimulator(config?: Partial<LifecycleConfig>): LifecycleSimulator {
  if (!simulatorInstance) {
    simulatorInstance = new LifecycleSimulator(config);
  }
  return simulatorInstance;
}

/**
 * Start the lifecycle simulator (convenience function)
 */
export function startLifecycleSimulator(config?: Partial<LifecycleConfig>): LifecycleSimulator {
  const simulator = getLifecycleSimulator(config);
  simulator.start();
  return simulator;
}

/**
 * Stop the lifecycle simulator (convenience function)
 */
export async function stopLifecycleSimulator(): Promise<void> {
  if (simulatorInstance) {
    const stoppingInstance = simulatorInstance;
    await stoppingInstance.stop();
    if (simulatorInstance !== stoppingInstance) return;
    simulatorInstance = null;
  }
}

/**
 * Manually advance an order (for testing)
 */
export async function advanceOrderManually(orderId: string): Promise<string> {
  const simulator = getLifecycleSimulator();
  return simulator.advanceOrderManually(orderId);
}

// Export types for external use
export type { LifecycleConfig };
export type { OrderStatus };
