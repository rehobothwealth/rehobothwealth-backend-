import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditLogQueryService } from './audit-log-query.service';
import { AuditService } from './audit.service';

describe('AuditLogQueryService', () => {
  const createService = (overrides?: {
    count?: jest.Mock;
    findMany?: jest.Mock;
    findUnique?: jest.Mock;
  }) => {
    const prisma = {
      auditLog: {
        count: overrides?.count ?? jest.fn().mockResolvedValue(0),
        findMany: overrides?.findMany ?? jest.fn().mockResolvedValue([]),
        findUnique: overrides?.findUnique ?? jest.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;
    const auditService = {
      record: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    return {
      service: new AuditLogQueryService(prisma, auditService),
      prisma,
      auditService,
    };
  };

  it('builds filters and returns paginated audit logs', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'log-1' }]);
    const count = jest.fn().mockResolvedValue(51);
    const { service } = createService({ findMany, count });

    const result = await service.list({
      action: ' compliance_case.created ',
      entityType: 'compliance_case',
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-31T23:59:59.999Z',
      page: 2,
      pageSize: 25,
    });

    const expectedWhere = {
      action: 'compliance_case.created',
      entityType: 'compliance_case',
      createdAt: {
        gte: new Date('2026-01-01T00:00:00.000Z'),
        lte: new Date('2026-01-31T23:59:59.999Z'),
      },
    };
    expect(count).toHaveBeenCalledWith({ where: expectedWhere });
    expect(findMany).toHaveBeenCalledWith({
      where: expectedWhere,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 25,
      take: 25,
    });
    expect(result).toEqual({
      items: [{ id: 'log-1' }],
      pagination: { page: 2, pageSize: 25, total: 51, totalPages: 3 },
    });
  });

  it('rejects inverted date ranges', async () => {
    const { service, prisma } = createService();

    await expect(
      service.list({
        from: '2026-02-01T00:00:00.000Z',
        to: '2026-01-01T00:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('exports escaped CSV, neutralizes spreadsheet formulas, and audits the export', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'log-1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        userId: 'user-1',
        action: '=SUM(A1)',
        entityType: 'compliance_case',
        entityId: 'case-1',
        requestId: 'req,1',
        ipAddress: null,
        userAgent: 'agent "quoted"',
        metadata: { note: 'line\nbreak' },
      },
    ]);
    const { service, auditService } = createService({ findMany });

    const result = await service.exportCsv({ action: 'compliance_case.created' }, 'admin-1', {
      requestId: 'req-export',
    });

    expect(result.rowCount).toBe(1);
    expect(result.filename).toMatch(/^audit-logs-\d{8}T\d{6}Z\.csv$/);
    expect(result.csv).toContain('id,createdAt,userId,action,entityType,entityId,requestId');
    expect(result.csv).toContain("'=SUM(A1)");
    expect(result.csv).toContain('"req,1"');
    expect(result.csv).toContain('"agent ""quoted"""');
    expect(result.csv).toContain('"{""note"":""line\\nbreak""}"');
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'admin-1',
        action: 'audit_log.exported',
        entityType: 'audit_log',
        metadata: expect.objectContaining({
          rowCount: 1,
          filters: { action: 'compliance_case.created' },
        }),
        context: { requestId: 'req-export' },
      }),
    );
  });

  it('rejects exports above the row limit without auditing', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue(Array.from({ length: 5001 }, (_, index) => ({ id: `log-${index}` })));
    const { service, auditService } = createService({ findMany });

    await expect(service.exportCsv({}, 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it('throws NotFound for a missing audit log entry', async () => {
    const { service } = createService();

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });
});
