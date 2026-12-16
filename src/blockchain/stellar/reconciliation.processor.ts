import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUE_NAMES } from '../../common/constants/queue.constants';
import { ReconciliationJobData } from './reconciliation-queue.service';
import { ReconciliationResult, ReconciliationService } from './reconciliation.service';

export class ReconciliationPendingError extends Error {
  constructor(stellarTxHash?: string) {
    super(
      stellarTxHash
        ? `Stellar transaction ${stellarTxHash} is not yet visible on Horizon`
        : 'Stellar transaction is not yet visible on Horizon',
    );
    this.name = 'ReconciliationPendingError';
  }
}

@Processor(QUEUE_NAMES.RECONCILIATION, { concurrency: 5 })
export class ReconciliationProcessor extends WorkerHost {
  private readonly logger = new Logger(ReconciliationProcessor.name);

  constructor(private readonly reconciliationService: ReconciliationService) {
    super();
  }

  async process(job: Job<ReconciliationJobData>): Promise<ReconciliationResult> {
    const result = await this.reconciliationService.reconcileResource(
      job.data.resourceType,
      job.data.resourceId,
    );
    if (result.outcome === 'PENDING') {
      throw new ReconciliationPendingError(result.stellarTxHash);
    }
    return result;
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<ReconciliationJobData>, error: Error): void {
    const maxAttempts = job.opts.attempts ?? 1;
    this.logger.warn(
      `Reconciliation job ${job.id} (${job.data.resourceType} ${job.data.resourceId}) attempt ${job.attemptsMade}/${maxAttempts} failed: ${error.message}`,
    );
  }
}
