import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLog, Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from './audit.service';
import { AuditLogFiltersDto } from './dto/audit-log-filters.dto';
import { ListAuditLogsQueryDto } from './dto/list-audit-logs.query.dto';

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 50;
const MAX_EXPORT_ROWS = 5000;

const CSV_HEADER = [
  'id',
  'createdAt',
  'userId',
  'action',
  'entityType',
  'entityId',
  'requestId',
  'ipAddress',
  'userAgent',
  'metadata',
];

export interface AuditLogPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface PaginatedAuditLogs {
  items: AuditLog[];
  pagination: AuditLogPagination;
}

export interface AuditLogExport {
  filename: string;
  csv: string;
  rowCount: number;
}

@Injectable()
export class AuditLogQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async list(query: ListAuditLogsQueryDto = {}): Promise<PaginatedAuditLogs> {
    const { where } = this.buildWhere(query);
    const page = query.page ?? DEFAULT_PAGE;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;

    const [total, items] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    };
  }

  async findOne(id: string): Promise<AuditLog> {
    const entry = await this.prisma.auditLog.findUnique({ where: { id } });
    if (!entry) {
      throw new NotFoundException('Audit log entry not found');
    }
    return entry;
  }

  async exportCsv(
    filters: AuditLogFiltersDto,
    actorUserId: string,
    context?: AuditContext,
  ): Promise<AuditLogExport> {
    const { where, normalizedFilters } = this.buildWhere(filters);
    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: MAX_EXPORT_ROWS + 1,
    });

    if (rows.length > MAX_EXPORT_ROWS) {
      throw new BadRequestException(
        `Audit log export supports at most ${MAX_EXPORT_ROWS} rows; refine filters`,
      );
    }

    const csv = this.toCsv(rows);
    const generatedAt = new Date();
    const timestamp = generatedAt
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z$/, 'Z');

    await this.auditService.record({
      userId: actorUserId,
      action: 'audit_log.exported',
      entityType: 'audit_log',
      metadata: {
        rowCount: rows.length,
        filters: normalizedFilters,
      },
      context,
    });

    return {
      filename: `audit-logs-${timestamp}.csv`,
      csv,
      rowCount: rows.length,
    };
  }

  private buildWhere(query: AuditLogFiltersDto): {
    where: Prisma.AuditLogWhereInput;
    normalizedFilters: Record<string, unknown>;
  } {
    const where: Prisma.AuditLogWhereInput = {};
    const normalizedFilters: Record<string, unknown> = {};

    if (query.userId) {
      where.userId = query.userId;
      normalizedFilters.userId = query.userId;
    }

    const action = query.action?.trim();
    if (action) {
      where.action = action;
      normalizedFilters.action = action;
    }

    const entityType = query.entityType?.trim();
    if (entityType) {
      where.entityType = entityType;
      normalizedFilters.entityType = entityType;
    }

    const entityId = query.entityId?.trim();
    if (entityId) {
      where.entityId = entityId;
      normalizedFilters.entityId = entityId;
    }

    const requestId = query.requestId?.trim();
    if (requestId) {
      where.requestId = requestId;
      normalizedFilters.requestId = requestId;
    }

    const from = this.parseDate(query.from, 'from');
    const to = this.parseDate(query.to, 'to');
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('"from" must be before or equal to "to"');
    }
    if (from || to) {
      where.createdAt = {
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      };
      if (from) {
        normalizedFilters.from = from.toISOString();
      }
      if (to) {
        normalizedFilters.to = to.toISOString();
      }
    }

    return { where, normalizedFilters };
  }

  private parseDate(value: string | undefined, field: string): Date | undefined {
    if (value === undefined) {
      return undefined;
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Invalid "${field}" date`);
    }
    return date;
  }

  private toCsv(rows: AuditLog[]): string {
    const lines = [CSV_HEADER.join(',')];
    for (const row of rows) {
      lines.push(
        [
          row.id,
          row.createdAt.toISOString(),
          row.userId,
          row.action,
          row.entityType,
          row.entityId,
          row.requestId,
          row.ipAddress,
          row.userAgent,
          row.metadata === null ? '' : JSON.stringify(row.metadata),
        ]
          .map((value) => this.csvCell(value))
          .join(','),
      );
    }
    return `${lines.join('\n')}\n`;
  }

  private csvCell(value: string | null | undefined): string {
    let text = value ?? '';
    if (/^[=+\-@\t\r]/.test(text)) {
      text = `'${text}`;
    }
    if (/[",\n\r]/.test(text)) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  }
}
