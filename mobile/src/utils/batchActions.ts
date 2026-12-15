import type { QueryClient } from '@tanstack/react-query';

/**
 * Formats the confirmation prompt before soft-deleting a batch.
 */
export function buildDeleteBatchConfirmMessage(batchName: string, enrolledCount: number): string {
  const safeCount = Math.max(0, Number.isFinite(enrolledCount) ? Math.floor(enrolledCount) : 0);
  const studentLabel = safeCount === 1 ? 'enrolled student' : 'enrolled students';
  return (
    `Are you sure you want to delete '${batchName}'? ` +
    `This batch currently has ${safeCount} ${studentLabel}. ` +
    `Its active students will be safely archived, while student records, payments, receipts, and fee history remain preserved. ` +
    `You can undo within 1 minute or restore anytime from More → Archive.`
  );
}

/**
 * Refreshes all React Query caches impacted when a batch is soft-deleted or restored.
 * When `skipDetailId` is provided (e.g. while popping away from the deleted batch detail screen),
 * its stale detail cache is removed instead of refetched so no transient 404 error renders.
 */
export async function invalidateBatchLifecycleQueries(
  queryClient: QueryClient,
  options?: { restoredBatchId?: string; skipDetailId?: string }
): Promise<void> {
  if (options?.skipDetailId) {
    await queryClient.cancelQueries({ queryKey: ['batch', options.skipDetailId] });
    queryClient.removeQueries({ queryKey: ['batch', options.skipDetailId] });
    queryClient.removeQueries({ queryKey: ['batch-summary', options.skipDetailId] });
  }

  const tasks: Promise<unknown>[] = [
    queryClient.invalidateQueries({ queryKey: ['batches'] }),
    queryClient.invalidateQueries({ queryKey: ['batch-summary'] }),
    queryClient.invalidateQueries({ queryKey: ['branches'] }),
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    queryClient.invalidateQueries({ queryKey: ['reports'] }),
    queryClient.invalidateQueries({ queryKey: ['reports-summary'] }),
    queryClient.invalidateQueries({ queryKey: ['students'] }),
    queryClient.invalidateQueries({ queryKey: ['fee-assignments'] }),
    queryClient.invalidateQueries({ queryKey: ['payments'] }),
    queryClient.invalidateQueries({ queryKey: ['archive'] }),
    queryClient.invalidateQueries({ queryKey: ['activity-logs'] }),
  ];

  if (options?.restoredBatchId) {
    tasks.push(queryClient.invalidateQueries({ queryKey: ['batch', options.restoredBatchId] }));
  }

  await Promise.all(tasks);
}

/**
 * Refreshes all React Query caches impacted when a branch, batch, or student
 * is archived or restored so active screens, dashboard metrics, and Archive list stay synchronized.
 */
export async function invalidateArchiveLifecycleQueries(
  queryClient: QueryClient,
  options?: { studentId?: string; batchId?: string }
): Promise<void> {
  const tasks: Promise<unknown>[] = [
    queryClient.invalidateQueries({ queryKey: ['archive'] }),
    queryClient.invalidateQueries({ queryKey: ['branches'] }),
    queryClient.invalidateQueries({ queryKey: ['batches'] }),
    queryClient.invalidateQueries({ queryKey: ['batch-summary'] }),
    queryClient.invalidateQueries({ queryKey: ['students'] }),
    queryClient.invalidateQueries({ queryKey: ['fee-assignments'] }),
    queryClient.invalidateQueries({ queryKey: ['payments'] }),
    queryClient.invalidateQueries({ queryKey: ['receipts'] }),
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    queryClient.invalidateQueries({ queryKey: ['reports'] }),
    queryClient.invalidateQueries({ queryKey: ['reports-summary'] }),
    queryClient.invalidateQueries({ queryKey: ['activity-logs'] }),
  ];

  if (options?.studentId) {
    tasks.push(queryClient.invalidateQueries({ queryKey: ['student', options.studentId] }));
  }
  if (options?.batchId) {
    tasks.push(queryClient.invalidateQueries({ queryKey: ['batch', options.batchId] }));
  }

  await Promise.all(tasks);
}
