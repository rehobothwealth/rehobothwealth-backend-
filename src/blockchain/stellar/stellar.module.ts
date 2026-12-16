import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUE_NAMES } from '../../common/constants/queue.constants';
import { AuditModule } from '../../modules/audit/audit.module';
import { NotificationsModule } from '../../modules/notifications/notifications.module';
import { ReconciliationProcessor } from './reconciliation.processor';
import { ReconciliationQueueService } from './reconciliation-queue.service';
import { ReconciliationService } from './reconciliation.service';
import { StellarClientService } from './stellar-client.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_NAMES.RECONCILIATION }),
    AuditModule,
    NotificationsModule,
  ],
  providers: [
    StellarClientService,
    ReconciliationService,
    ReconciliationQueueService,
    ReconciliationProcessor,
  ],
  exports: [StellarClientService, ReconciliationService, ReconciliationQueueService],
})
export class StellarModule {}
