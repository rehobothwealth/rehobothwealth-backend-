import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUE_NAMES } from '../../common/constants/queue.constants';
import {
  NotificationDeliveryResult,
  NotificationJobData,
  NotificationsService,
} from './notifications.service';

@Processor(QUEUE_NAMES.NOTIFICATIONS)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(private readonly notificationsService: NotificationsService) {
    super();
  }

  process(job: Job<NotificationJobData>): Promise<NotificationDeliveryResult> {
    return this.notificationsService.deliver(job.data.notificationId);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<NotificationJobData>, error: Error): Promise<void> {
    const maxAttempts = job.opts.attempts ?? 1;
    this.logger.warn(
      `Notification job ${job.id} attempt ${job.attemptsMade}/${maxAttempts} failed: ${error.message}`,
    );
    if (job.attemptsMade >= maxAttempts) {
      try {
        await this.notificationsService.markDeliveryFailed(job.data.notificationId, error.message);
      } catch (markError) {
        this.logger.error(
          `Failed to mark notification ${job.data.notificationId} as failed: ${
            markError instanceof Error ? markError.message : 'unknown error'
          }`,
        );
      }
    }
  }
}
