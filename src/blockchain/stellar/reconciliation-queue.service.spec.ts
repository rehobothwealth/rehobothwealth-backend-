import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { ReconciliationJobData, ReconciliationQueueService } from './reconciliation-queue.service';

describe('ReconciliationQueueService', () => {
  const createService = (queueAdd: jest.Mock) => {
    const queue = { add: queueAdd } as unknown as Queue<ReconciliationJobData>;
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'workers.reconciliationMaxAttempts') return 5;
        if (key === 'workers.reconciliationBackoffMs') return 5000;
        return undefined;
      }),
    } as unknown as ConfigService;
    return new ReconciliationQueueService(queue, configService);
  };

  it('enqueues deterministic idempotent jobs with exponential retry backoff', async () => {
    const queueAdd = jest.fn().mockResolvedValue({ id: 'reconcile-deposit-d1' });
    const service = createService(queueAdd);

    await service.enqueueReconciliation('deposit', 'd1');

    expect(queueAdd).toHaveBeenCalledWith(
      'reconcile',
      { resourceType: 'deposit', resourceId: 'd1' },
      expect.objectContaining({
        jobId: 'reconcile-deposit-d1',
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
      }),
    );
  });

  it('does not fail submission when Redis enqueue fails', async () => {
    const queueAdd = jest.fn().mockRejectedValue(new Error('redis down'));
    const service = createService(queueAdd);

    await expect(service.enqueueReconciliation('withdrawal', 'w1')).resolves.toBeUndefined();
  });
});
