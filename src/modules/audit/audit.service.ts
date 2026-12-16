import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditContext } from '../../common/interfaces/audit-context.interface';
import { PrismaService } from '../../infrastructure/database/prisma.service';

export type { AuditContext } from '../../common/interfaces/audit-context.interface';

export interface RecordAuditEvent {
  userId?: string;
  action: string;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
  context?: AuditContext;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(event: RecordAuditEvent): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        ...(event.userId ? { userId: event.userId } : {}),
        action: event.action,
        ...(event.entityType ? { entityType: event.entityType } : {}),
        ...(event.entityId ? { entityId: event.entityId } : {}),
        ...(event.metadata !== undefined
          ? { metadata: event.metadata as Prisma.InputJsonValue }
          : {}),
        ...(event.context?.ipAddress ? { ipAddress: event.context.ipAddress } : {}),
        ...(event.context?.userAgent ? { userAgent: event.context.userAgent } : {}),
        ...(event.context?.requestId ? { requestId: event.context.requestId } : {}),
      },
    });
  }
}
