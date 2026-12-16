import { ConfigService } from '@nestjs/config';
import { NotificationStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationJobData, NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  const createService = (overrides?: {
    findUnique?: jest.Mock;
    create?: jest.Mock;
    findFirst?: jest.Mock;
    findMany?: jest.Mock;
    updateMany?: jest.Mock;
    queueAdd?: jest.Mock;
  }) => {
    const prisma = {
      notification: {
        findUnique: overrides?.findUnique ?? jest.fn().mockResolvedValue(null),
        create:
          overrides?.create ??
          jest.fn().mockImplementation(({ data }) =>
            Promise.resolve({
              id: 'notification-1',
              status: NotificationStatus.PENDING,
              ...data,
            }),
          ),
        findFirst: overrides?.findFirst ?? jest.fn().mockResolvedValue(null),
        findMany: overrides?.findMany ?? jest.fn().mockResolvedValue([]),
        updateMany: overrides?.updateMany ?? jest.fn().mockResolvedValue({ count: 1 }),
      },
    } as unknown as PrismaService;
    const queue = {
      add: overrides?.queueAdd ?? jest.fn().mockResolvedValue({ id: 'job-1' }),
    } as unknown as Queue<NotificationJobData>;
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'workers.notificationMaxAttempts') return 3;
        if (key === 'workers.notificationBackoffMs') return 1000;
        return undefined;
      }),
    } as unknown as ConfigService;
    const auditService = {
      record: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    return {
      service: new NotificationsService(prisma, queue, configService, auditService),
      prisma,
      queue,
      auditService,
    };
  };

  it('creates a pending notification and enqueues idempotent delivery with retries', async () => {
    const { service, prisma, queue } = createService();

    const notification = await service.create({
      userId: 'user-1',
      type: 'deposit.confirmed',
      title: 'Deposit confirmed',
      body: 'Your deposit was confirmed.',
      dedupeKey: 'reconciliation:deposit:d1',
    });

    expect(notification.id).toBe('notification-1');
    expect(prisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'user-1',
          status: NotificationStatus.PENDING,
          dedupeKey: 'reconciliation:deposit:d1',
        }),
      }),
    );
    expect(queue.add).toHaveBeenCalledWith(
      'deliver',
      { notificationId: 'notification-1' },
      expect.objectContaining({
        jobId: 'notification-notification-1',
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      }),
    );
  });

  it('returns the existing notification for a duplicate dedupeKey without re-enqueueing', async () => {
    const existing = {
      id: 'notification-existing',
      status: NotificationStatus.SENT,
      dedupeKey: 'reconciliation:deposit:d1',
    };
    const { service, prisma, queue } = createService({
      findUnique: jest.fn().mockResolvedValue(existing),
    });

    const notification = await service.create({
      userId: 'user-1',
      type: 'deposit.confirmed',
      title: 'Deposit confirmed',
      body: 'Your deposit was confirmed.',
      dedupeKey: 'reconciliation:deposit:d1',
    });

    expect(notification).toBe(existing);
    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('handles a concurrent dedupe unique conflict idempotently', async () => {
    const existing = {
      id: 'notification-existing',
      status: NotificationStatus.PENDING,
      dedupeKey: 'reconciliation:deposit:d1',
    };
    const findUnique = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    const create = jest.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    const { service, queue } = createService({ findUnique, create });

    const notification = await service.create({
      userId: 'user-1',
      type: 'deposit.confirmed',
      title: 'Deposit confirmed',
      body: 'Your deposit was confirmed.',
      dedupeKey: 'reconciliation:deposit:d1',
    });

    expect(notification).toBe(existing);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('keeps the notification pending with an error when enqueueing fails', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const queueAdd = jest.fn().mockRejectedValue(new Error('redis unavailable'));
    const { service, prisma } = createService({ queueAdd, updateMany });

    const notification = await service.create({
      userId: 'user-1',
      type: 'deposit.confirmed',
      title: 'Deposit confirmed',
      body: 'Your deposit was confirmed.',
    });

    expect(notification.id).toBe('notification-1');
    expect(prisma.notification.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'notification-1', status: NotificationStatus.PENDING },
        data: { lastDeliveryError: 'Enqueue failed: redis unavailable' },
      }),
    );
  });

  it('delivers a pending notification exactly once', async () => {
    const pending = { id: 'notification-1', status: NotificationStatus.PENDING };
    const findUnique = jest.fn().mockResolvedValue(pending);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const { service, prisma } = createService({ findUnique, updateMany });

    const result = await service.deliver('notification-1');

    expect(result).toEqual({
      notificationId: 'notification-1',
      delivery: 'DELIVERED',
      status: NotificationStatus.SENT,
    });
    expect(prisma.notification.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'notification-1', status: NotificationStatus.PENDING },
        data: expect.objectContaining({
          status: NotificationStatus.SENT,
          deliveryAttempts: { increment: 1 },
          lastDeliveryError: null,
        }),
      }),
    );
  });

  it('treats already delivered notifications as idempotent no-ops', async () => {
    const findUnique = jest.fn().mockResolvedValue({
      id: 'notification-1',
      status: NotificationStatus.READ,
    });
    const { service, prisma } = createService({ findUnique });

    const result = await service.deliver('notification-1');

    expect(result.delivery).toBe('ALREADY_DELIVERED');
    expect(result.status).toBe(NotificationStatus.READ);
    expect(prisma.notification.updateMany).not.toHaveBeenCalled();
  });

  it('returns SKIPPED when notification delivery loses a status race', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce({ id: 'notification-1', status: NotificationStatus.PENDING })
      .mockResolvedValueOnce({ status: NotificationStatus.SENT });
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const { service } = createService({ findUnique, updateMany });

    const result = await service.deliver('notification-1');

    expect(result).toEqual({
      notificationId: 'notification-1',
      delivery: 'SKIPPED',
      status: NotificationStatus.SENT,
    });
  });

  it('marks a delivered notification as read and audits the change', async () => {
    const sent = {
      id: 'notification-1',
      userId: 'user-1',
      type: 'deposit.confirmed',
      status: NotificationStatus.SENT,
    };
    const read = { ...sent, status: NotificationStatus.READ, readAt: new Date() };
    const findFirst = jest.fn().mockResolvedValueOnce(sent).mockResolvedValueOnce(read);
    const { service, auditService } = createService({ findFirst });

    const result = await service.markRead('user-1', 'notification-1');

    expect(result.status).toBe(NotificationStatus.READ);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        action: 'notification.read',
        entityId: 'notification-1',
      }),
    );
  });
});
