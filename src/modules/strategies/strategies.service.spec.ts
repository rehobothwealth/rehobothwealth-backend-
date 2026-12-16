import { ConflictException, NotFoundException } from '@nestjs/common';
import { StrategyStatus } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StrategiesService } from './strategies.service';

describe('StrategiesService', () => {
  const createService = (overrides?: {
    findFirst?: jest.Mock;
    findUnique?: jest.Mock;
    findMany?: jest.Mock;
    create?: jest.Mock;
    update?: jest.Mock;
    delete?: jest.Mock;
  }) => {
    const prisma = {
      strategy: {
        findFirst: overrides?.findFirst ?? jest.fn().mockResolvedValue(null),
        findUnique: overrides?.findUnique ?? jest.fn().mockResolvedValue(null),
        findMany: overrides?.findMany ?? jest.fn().mockResolvedValue([]),
        create:
          overrides?.create ??
          jest.fn().mockImplementation(({ data }) =>
            Promise.resolve({
              id: 'strategy-1',
              createdAt: new Date('2026-01-01T00:00:00Z'),
              updatedAt: new Date('2026-01-01T00:00:00Z'),
              ...data,
            }),
          ),
        update: overrides?.update ?? jest.fn(),
        delete: overrides?.delete ?? jest.fn(),
      },
    } as unknown as PrismaService;
    const auditService = {
      record: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    return {
      service: new StrategiesService(prisma, auditService),
      prisma,
      auditService,
    };
  };

  it('creates a DRAFT strategy with a generated slug and audits the change', async () => {
    const { service, prisma, auditService } = createService();

    const strategy = await service.create(
      {
        name: '  Stable Yield  ',
        description: '  Low-volatility mandate  ',
        category: '  fixed-income ',
      },
      'admin-1',
    );

    expect(prisma.strategy.create).toHaveBeenCalledWith({
      data: {
        name: 'Stable Yield',
        slug: 'stable-yield',
        description: 'Low-volatility mandate',
        category: 'fixed-income',
        status: StrategyStatus.DRAFT,
      },
    });
    expect(strategy).toMatchObject({
      id: 'strategy-1',
      slug: 'stable-yield',
      status: StrategyStatus.DRAFT,
    });
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'admin-1',
        action: 'strategy.created',
        entityType: 'strategy',
        entityId: 'strategy-1',
      }),
    );
  });

  it('rejects duplicate strategy slugs before creating', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'existing' });
    const { service, prisma } = createService({ findFirst });

    await expect(
      service.create({ name: 'Stable Yield', slug: 'stable-yield' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.strategy.create).not.toHaveBeenCalled();
  });

  it('updates strategy fields, clears nullable fields, and audits the change', async () => {
    const existing = {
      id: 'strategy-1',
      name: 'Stable Yield',
      slug: 'stable-yield',
      description: 'Old',
      category: 'old-category',
      status: StrategyStatus.DRAFT,
    };
    const findUnique = jest.fn().mockResolvedValue(existing);
    const update = jest.fn().mockImplementation(({ data }) =>
      Promise.resolve({
        ...existing,
        ...data,
      }),
    );
    const { service, auditService } = createService({ findUnique, update });

    const result = await service.update(
      'strategy-1',
      {
        name: 'Updated Yield',
        description: null,
        category: null,
        status: StrategyStatus.ACTIVE,
      },
      'admin-1',
    );

    expect(update).toHaveBeenCalledWith({
      where: { id: 'strategy-1' },
      data: {
        name: 'Updated Yield',
        slug: 'stable-yield',
        description: null,
        category: null,
        status: StrategyStatus.ACTIVE,
      },
    });
    expect(result.status).toBe(StrategyStatus.ACTIVE);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'strategy.updated',
        entityId: 'strategy-1',
      }),
    );
  });

  it('throws NotFound when deleting a missing strategy', async () => {
    const { service, prisma } = createService();

    await expect(service.remove('missing', 'admin-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.strategy.delete).not.toHaveBeenCalled();
  });
});
