import { Job } from 'bullmq';
import { ReconciliationJobData } from './reconciliation-queue.service';
import { ReconciliationPendingError, ReconciliationProcessor } from './reconciliation.processor';
import { ReconciliationResult, ReconciliationService } from './reconciliation.service';

describe('ReconciliationProcessor', () => {
  const createProcessor = (result: ReconciliationResult) => {
    const reconcileResource = jest.fn().mockResolvedValue(result);
    const service = { reconcileResource } as unknown as ReconciliationService;
    return {
      processor: new ReconciliationProcessor(service),
      reconcileResource,
    };
  };

  const job = (data: ReconciliationJobData) =>
    ({
      id: 'job-1',
      data,
      opts: { attempts: 5 },
      attemptsMade: 1,
    }) as unknown as Job<ReconciliationJobData>;

  it('returns terminal reconciliation outcomes', async () => {
    const result: ReconciliationResult = {
      resourceType: 'deposit',
      resourceId: 'deposit-1',
      outcome: 'CONFIRMED',
      stellarTxHash: 'a'.repeat(64),
      failureReason: null,
    };
    const { processor, reconcileResource } = createProcessor(result);

    await expect(
      processor.process(job({ resourceType: 'deposit', resourceId: 'deposit-1' })),
    ).resolves.toEqual(result);
    expect(reconcileResource).toHaveBeenCalledWith('deposit', 'deposit-1');
  });

  it('throws a retryable error when Horizon has not indexed the transaction yet', async () => {
    const { processor } = createProcessor({
      resourceType: 'withdrawal',
      resourceId: 'withdrawal-1',
      outcome: 'PENDING',
      stellarTxHash: 'b'.repeat(64),
      failureReason: null,
    });

    await expect(
      processor.process(job({ resourceType: 'withdrawal', resourceId: 'withdrawal-1' })),
    ).rejects.toBeInstanceOf(ReconciliationPendingError);
  });

  it('treats already terminal or missing resources as idempotent skips', async () => {
    const result: ReconciliationResult = {
      resourceType: 'transaction',
      resourceId: 'transaction-1',
      outcome: 'SKIPPED',
    };
    const { processor } = createProcessor(result);

    await expect(
      processor.process(job({ resourceType: 'transaction', resourceId: 'transaction-1' })),
    ).resolves.toEqual(result);
  });
});
