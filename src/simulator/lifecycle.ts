/**
 * Order Lifecycle Simulator
 * Background job that advances order statuses through the lifecycle:
 * PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
 * CANCELLED is a terminal state (from PLACED/ACCEPTED only)
 */

import prisma from '../common/prisma';
import { Errors } from '../common/errors';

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

class LifecycleSimulator {
  private intervalId: NodeJS.Timeout | null = null;
  private config: LifecycleConfig;
  private isRunning = false;

  constructor(config?: Partial<LifecycleConfig>) {
    this.config = {
      intervalMs: config?.intervalMs ?? LIFECYCLE_INTERVAL_MS,
      stages: config?.stages ?? SIMULATOR_STAGES,
    };
  }

  /**
   * Start the lifecycle simulator
   */
  start(): void {
    if (this.isRunning) {
      console.log('[Lifecycle] Simulator already running');
      return;
    }

    this.isRunning = true;
    console.log(`[Lifecycle] Starting simulator with interval ${this.config.intervalMs}ms`);
    console.log(`[Lifecycle] Stages: ${this.config.stages.join(' → ')}`);

    // Run immediately on start, then at interval
    this.runCycle();
    this.intervalId = setInterval(() => this.runCycle(), this.config.intervalMs);
  }

  /**
   * Stop the lifecycle simulator
   */
  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
    console.log('[Lifecycle] Simulator stopped');
  }

  /**
   * Run a single lifecycle advancement cycle
   */
  private async runCycle(): Promise<void> {
    if (!this.isRunning) return;

    try {
      const orders = await prisma.order.findMany({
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
    // Handle PLACED -> ACCEPTED transition
    if (currentStatus === 'PLACED') {
      try {
        await prisma.order.update({
          where: { id: orderId },
          data: { status: 'ACCEPTED' },
        });
        console.log(`[Lifecycle] Order ${orderId}: ${currentStatus} → ACCEPTED`);
      } catch (error) {
        if (!(error instanceof Error && error.message.includes('Record to update not found'))) {
          console.error(`[Lifecycle] Failed to advance order ${orderId}:`, error);
        }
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
      await prisma.order.update({
        where: { id: orderId },
        data: { status: nextStatus },
      });
      console.log(`[Lifecycle] Order ${orderId}: ${currentStatus} → ${nextStatus}`);
    } catch (error) {
      // Ignore race conditions where order was already updated/deleted
      if (!(error instanceof Error && error.message.includes('Record to update not found'))) {
        console.error(`[Lifecycle] Failed to advance order ${orderId}:`, error);
      }
    }
  }

  /**
   * Manually advance a specific order (for testing)
   */
  async advanceOrderManually(orderId: string): Promise<string> {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true },
    });

    if (!order) {
      throw new Error(`Order ${orderId} not found`);
    }

    const currentStatus = order.status;
    
    // Handle PLACED -> ACCEPTED
    if (currentStatus === 'PLACED') {
      await prisma.order.update({
        where: { id: orderId },
        data: { status: 'ACCEPTED' },
      });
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

    await prisma.order.update({
      where: { id: orderId },
      data: { status: nextStatus },
    });

    console.log(`[Lifecycle] Manual advance: Order ${orderId}: ${currentStatus} → ${nextStatus}`);
    return nextStatus;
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
export function getLifecycleSimulator(config?: Partial<{ intervalMs: number; stages: string[] }>): LifecycleSimulator {
  if (!simulatorInstance) {
    simulatorInstance = new LifecycleSimulator(config);
  }
  return simulatorInstance;
}

/**
 * Start the lifecycle simulator (convenience function)
 */
export function startLifecycleSimulator(config?: Partial<{ intervalMs: number; stages: string[] }>): LifecycleSimulator {
  const simulator = getLifecycleSimulator(config);
  simulator.start();
  return simulator;
}

/**
 * Stop the lifecycle simulator (convenience function)
 */
export function stopLifecycleSimulator(): void {
  if (simulatorInstance) {
    simulatorInstance.stop();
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