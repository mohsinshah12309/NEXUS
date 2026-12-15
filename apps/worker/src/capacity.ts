import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';

import { z } from 'zod';
export function workerCapacity(env: Readonly<Record<string, string | undefined>> = process.env): {
  identity: string;
  maxConcurrentActivityTaskExecutions: number;
  maxConcurrentWorkflowTaskExecutions: number;
  maxConcurrentLocalActivityExecutions: number;
  shutdownGraceTime: number;
  shutdownForceTime: number;
} {
  const slots = z.coerce
    .number()
    .int()
    .min(2)
    .max(100)
    .parse(env['WORKER_ACTIVITY_SLOTS'] ?? 8);
  const grace = z.coerce
    .number()
    .int()
    .min(1000)
    .max(300000)
    .parse(env['WORKER_DRAIN_MS'] ?? 30000);
  return {
    identity: `nexus-${hostname()}-${process.pid}-${randomUUID()}`,
    maxConcurrentActivityTaskExecutions: slots,
    maxConcurrentWorkflowTaskExecutions: 8,
    maxConcurrentLocalActivityExecutions: slots,
    shutdownGraceTime: grace,
    shutdownForceTime: grace + 10000,
  };
}
