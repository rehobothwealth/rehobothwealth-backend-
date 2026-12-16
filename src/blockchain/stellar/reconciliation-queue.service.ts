import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { QUEUE_NAMES } from '../../common/constants/queue.constants';
import { ReconciliationResourceType } from './reconciliation.service';

export interface ReconciliationJobData {
  resourceType: ReconciliationResourceType;
  resourceId: string;
}

@Injectable()
export class ReconciliationQueueService {
  private readonly logger = new Logger(ReconciliationQueueService.name);

  constructor(
    @InjectQueue(QUEUE_NAMES.RECONCILIATION)
    private readonly reconciliationQueue: Queue<ReconciliationJobData>,
    private readonly configService: ConfigService,
  ) {}

  async enqueueReconciliation(
    resourceType: ReconciliationResourceType,
    resourceId: string,
  ): Promise<void> {
    const attempts = this.configService.get<number>('workers.reconciliationMaxAttempts') ?? 5;
    const backoffMs = this.configService.get<number>('workers.reconciliationBackoffMs') ?? 5000;

    try {
      await this.reconciliationQueue.add(
        'reconcile',
        { resourceType, resourceId },
        {
          jobId: `reconcile-${resourceType}-${resourceId}`,
          attempts,
          backoff: { type: 'exponential', delay: backoffMs },
          removeOnComplete: { age: 86400, count: 1000 },
          removeOnFail: { age: 86400, count: 1000 },
        },
      );
    } catch (error) {
      this.logger.warn(
        `Failed to enqueue ${resourceType} ${resourceId} reconciliation: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
