import { InjectQueue } from '@nestjs/bullmq';
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Notification, NotificationStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { QUEUE_NAMES } from '../../common/constants/queue.constants';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from '../audit/audit.service';

export interface NotificationJobData {
  notificationId: string;
}

export interface CreateNotificationInput {
  userId: string;
  type: string;
  title: string;
  body: string;
  metadata?: Record<string, unknown>;
  dedupeKey?: string;
}

export interface NotificationDeliveryResult {
  notificationId: string;
  delivery: 'DELIVERED' | 'ALREADY_DELIVERED' | 'SKIPPED';
  status: string;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_NAMES.NOTIFICATIONS)
    private readonly notificationsQueue: Queue<NotificationJobData>,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
  ) {}

  async create(input: CreateNotificationInput): Promise<Notification> {
    if (input.dedupeKey) {
      const existing = await this.prisma.notification.findUnique({
        where: { dedupeKey: input.dedupeKey },
      });
      if (existing) {
        return existing;
      }
    }

    let notification: Notification;
    try {
      notification = await this.prisma.notification.create({
        data: {
          userId: input.userId,
          type: input.type,
          title: input.title,
          body: input.body,
          status: NotificationStatus.PENDING,
          ...(input.metadata !== undefined
            ? { metadata: input.metadata as Prisma.InputJsonValue }
            : {}),
          ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
        },
      });
    } catch (error) {
      if (
        input.dedupeKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.notification.findUnique({
          where: { dedupeKey: input.dedupeKey },
        });
        if (existing) {
          return existing;
        }
      }
      throw error;
    }

    await this.tryEnqueueDelivery(notification.id);
    return notification;
  }

  listForUser(userId: string): Promise<Notification[]> {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findForUser(userId: string, notificationId: string): Promise<Notification> {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    return notification;
  }

  async markRead(
    userId: string,
    notificationId: string,
    context?: AuditContext,
  ): Promise<Notification> {
    const existing = await this.findForUser(userId, notificationId);
    if (existing.status === NotificationStatus.READ) {
      return existing;
    }
    if (existing.status !== NotificationStatus.SENT) {
      throw new ConflictException('Only delivered notifications can be marked as read');
    }

    const result = await this.prisma.notification.updateMany({
      where: {
        id: notificationId,
        userId,
        status: NotificationStatus.SENT,
      },
      data: {
        status: NotificationStatus.READ,
        readAt: new Date(),
      },
    });
    if (result.count !== 1) {
      const current = await this.findForUser(userId, notificationId);
      if (current.status === NotificationStatus.READ) {
        return current;
      }
      throw new ConflictException('Notification status changed while marking as read');
    }

    await this.auditService.record({
      userId,
      action: 'notification.read',
      entityType: 'notification',
      entityId: existing.id,
      metadata: { type: existing.type },
      context,
    });

    return this.findForUser(userId, notificationId);
  }

  async deliver(notificationId: string): Promise<NotificationDeliveryResult> {
    try {
      const notification = await this.prisma.notification.findUnique({
        where: { id: notificationId },
      });
      if (!notification) {
        return { notificationId, delivery: 'SKIPPED', status: 'MISSING' };
      }
      if (
        notification.status === NotificationStatus.SENT ||
        notification.status === NotificationStatus.READ
      ) {
        return {
          notificationId,
          delivery: 'ALREADY_DELIVERED',
          status: notification.status,
        };
      }

      const deliveredAt = new Date();
      const result = await this.prisma.notification.updateMany({
        where: { id: notificationId, status: NotificationStatus.PENDING },
        data: {
          status: NotificationStatus.SENT,
          deliveredAt,
          deliveryAttempts: { increment: 1 },
          lastDeliveryError: null,
        },
      });
      if (result.count === 1) {
        return { notificationId, delivery: 'DELIVERED', status: NotificationStatus.SENT };
      }

      const current = await this.prisma.notification.findUnique({
        where: { id: notificationId },
        select: { status: true },
      });
      return {
        notificationId,
        delivery: 'SKIPPED',
        status: current?.status ?? 'MISSING',
      };
    } catch (error) {
      await this.recordDeliveryFailure(notificationId, this.errorMessage(error));
      throw error;
    }
  }

  async markDeliveryFailed(notificationId: string, errorMessage?: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { id: notificationId, status: NotificationStatus.PENDING },
      data: {
        status: NotificationStatus.FAILED,
        lastDeliveryError: errorMessage ?? 'Notification delivery failed',
      },
    });
  }

  private async recordDeliveryFailure(notificationId: string, errorMessage: string): Promise<void> {
    try {
      await this.prisma.notification.updateMany({
        where: { id: notificationId, status: NotificationStatus.PENDING },
        data: {
          deliveryAttempts: { increment: 1 },
          lastDeliveryError: errorMessage,
        },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to record notification delivery error for ${notificationId}: ${this.errorMessage(error)}`,
      );
    }
  }

  private async tryEnqueueDelivery(notificationId: string): Promise<void> {
    const attempts = this.configService.get<number>('workers.notificationMaxAttempts') ?? 3;
    const backoffMs = this.configService.get<number>('workers.notificationBackoffMs') ?? 1000;
    try {
      await this.notificationsQueue.add(
        'deliver',
        { notificationId },
        {
          jobId: `notification-${notificationId}`,
          attempts,
          backoff: { type: 'exponential', delay: backoffMs },
          removeOnComplete: { age: 86400, count: 1000 },
          removeOnFail: { age: 86400, count: 1000 },
        },
      );
    } catch (error) {
      const message = this.errorMessage(error);
      this.logger.warn(`Failed to enqueue notification delivery for ${notificationId}: ${message}`);
      await this.prisma.notification
        .updateMany({
          where: { id: notificationId, status: NotificationStatus.PENDING },
          data: { lastDeliveryError: `Enqueue failed: ${message}` },
        })
        .catch(() => undefined);
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'unknown error';
  }
}
