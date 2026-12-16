import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ComplianceCheckStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ComplianceService } from './compliance.service';

describe('ComplianceService', () => {
  const createService = (overrides?: {
    findUnique?: jest.Mock;
    findFirst?: jest.Mock;
    findMany?: jest.Mock;
    create?: jest.Mock;
    updateMany?: jest.Mock;
    walletFindFirst?: jest.Mock;
  }) => {
    const prisma = {
      complianceCheck: {
        findUnique: overrides?.findUnique ?? jest.fn().mockResolvedValue(null),
        findFirst: overrides?.findFirst ?? jest.fn().mockResolvedValue(null),
        findMany: overrides?.findMany ?? jest.fn().mockResolvedValue([]),
        create:
          overrides?.create ??
          jest.fn().mockImplementation(({ data }) =>
            Promise.resolve({
              id: 'case-1',
              createdAt: new Date('2026-01-01T00:00:00Z'),
              completedAt: null,
              details: null,
              ...data,
            }),
          ),
        updateMany: overrides?.updateMany ?? jest.fn().mockResolvedValue({ count: 1 }),
      },
      wallet: {
        findFirst: overrides?.walletFindFirst ?? jest.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;
    const auditService = {
      record: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    return {
      service: new ComplianceService(prisma, auditService),
      prisma,
      auditService,
    };
  };

  it('creates a PENDING case owned by the user and audits it', async () => {
    const { service, prisma, auditService } = createService();

    const complianceCase = await service.create(
      'user-1',
      {
        checkType: 'KYC',
        details: { jurisdiction: 'US', source: 'self_service' },
      },
      { requestId: 'req-1' },
    );

    expect(prisma.complianceCheck.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        entityType: 'USER',
        entityId: 'user-1',
        checkType: 'KYC',
        status: ComplianceCheckStatus.PENDING,
        details: { jurisdiction: 'US', source: 'self_service' },
      },
    });
    expect(complianceCase).toMatchObject({
      id: 'case-1',
      userId: 'user-1',
      status: ComplianceCheckStatus.PENDING,
    });
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        action: 'compliance_case.created',
        entityType: 'compliance_case',
        entityId: 'case-1',
        context: { requestId: 'req-1' },
      }),
    );
  });

  it('rejects sensitive fields nested inside case details', async () => {
    const { service, prisma } = createService();

    await expect(
      service.create('user-1', {
        checkType: 'KYC',
        details: { wallet: { seedPhrase: 'not-allowed' } },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.complianceCheck.create).not.toHaveBeenCalled();
  });

  it('rejects cases referencing another user’s entity', async () => {
    const walletFindFirst = jest.fn().mockResolvedValue(null);
    const { service, prisma } = createService({ walletFindFirst });

    await expect(
      service.create('user-1', {
        checkType: 'TRANSACTION_REVIEW',
        entityType: 'WALLET',
        entityId: '00000000-0000-4000-8000-000000000001',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(walletFindFirst).toHaveBeenCalledWith({
      where: { id: '00000000-0000-4000-8000-000000000001', userId: 'user-1' },
      select: { id: true },
    });
    expect(prisma.complianceCheck.create).not.toHaveBeenCalled();
  });

  it('scopes regular user listings to their own cases but lets reviewers see all', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { service } = createService({ findMany });

    await service.listForActor(
      { id: 'user-1', role: UserRole.USER },
      { status: ComplianceCheckStatus.PENDING },
    );
    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', status: ComplianceCheckStatus.PENDING },
      }),
    );

    await service.listForActor({ id: 'advisor-1', role: UserRole.ADVISOR }, { checkType: 'KYC' });
    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { checkType: 'KYC' } }),
    );
  });

  it('reviews a pending case, merges details, and audits the transition', async () => {
    const existing = {
      id: 'case-1',
      userId: 'user-1',
      status: ComplianceCheckStatus.PENDING,
      details: { jurisdiction: 'US' },
      completedAt: null,
    };
    const updated = {
      ...existing,
      status: ComplianceCheckStatus.PASSED,
      details: { jurisdiction: 'US', reviewedByHand: true },
      completedAt: new Date('2026-01-02T00:00:00Z'),
    };
    const findUnique = jest.fn().mockResolvedValueOnce(existing).mockResolvedValueOnce(updated);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const { service, auditService } = createService({ findUnique, updateMany });

    const result = await service.review('advisor-1', 'case-1', {
      status: ComplianceCheckStatus.PASSED,
      details: { reviewedByHand: true },
    });

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'case-1', status: ComplianceCheckStatus.PENDING },
      data: expect.objectContaining({
        status: ComplianceCheckStatus.PASSED,
        details: { jurisdiction: 'US', reviewedByHand: true },
        completedAt: expect.any(Date),
      }),
    });
    expect(result.status).toBe(ComplianceCheckStatus.PASSED);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'advisor-1',
        action: 'compliance_case.reviewed',
        entityId: 'case-1',
        metadata: expect.objectContaining({
          fromStatus: ComplianceCheckStatus.PENDING,
          toStatus: ComplianceCheckStatus.PASSED,
          hasDetailsUpdate: true,
        }),
      }),
    );
  });

  it('rejects transitions out of final case statuses', async () => {
    const existing = {
      id: 'case-1',
      userId: 'user-1',
      status: ComplianceCheckStatus.PASSED,
      details: null,
    };
    const findUnique = jest.fn().mockResolvedValue(existing);
    const updateMany = jest.fn();
    const { service } = createService({ findUnique, updateMany });

    await expect(
      service.review('advisor-1', 'case-1', { status: ComplianceCheckStatus.FAILED }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
