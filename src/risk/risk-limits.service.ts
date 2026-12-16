import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RiskLimit } from '@prisma/client';
import { PrismaService } from '../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from '../modules/audit/audit.service';
import { CreateRiskLimitDto } from './dto/create-risk-limit.dto';
import { UpdateRiskLimitDto } from './dto/update-risk-limit.dto';
import { RiskLimitScope, RiskMetric } from './risk.constants';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class RiskLimitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  list(): Promise<RiskLimit[]> {
    return this.prisma.riskLimit.findMany({
      orderBy: [{ scope: 'asc' }, { metric: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async findOne(id: string): Promise<RiskLimit> {
    const limit = await this.prisma.riskLimit.findUnique({ where: { id } });
    if (!limit) {
      throw new NotFoundException('Risk limit not found');
    }
    return limit;
  }

  async create(
    dto: CreateRiskLimitDto,
    actorUserId?: string,
    context?: AuditContext,
  ): Promise<RiskLimit> {
    const scope = dto.scope;
    const scopeId = await this.resolveScopeId(scope, dto.scopeId);
    const threshold = this.normalizeThreshold(dto.threshold);
    await this.assertUnique(scope, scopeId, dto.metric);

    const limit = await this.prisma.riskLimit.create({
      data: {
        scope,
        scopeId,
        metric: dto.metric,
        threshold,
        enabled: dto.enabled ?? true,
      },
    });

    await this.auditService.record({
      userId: actorUserId,
      action: 'risk_limit.created',
      entityType: 'risk_limit',
      entityId: limit.id,
      metadata: { scope: limit.scope, scopeId: limit.scopeId, metric: limit.metric },
      context,
    });

    return limit;
  }

  async update(
    id: string,
    dto: UpdateRiskLimitDto,
    actorUserId?: string,
    context?: AuditContext,
  ): Promise<RiskLimit> {
    const existing = await this.findOne(id);
    const scope = dto.scope ?? (existing.scope as RiskLimitScope);
    let scopeId: string | null;

    if (scope === RiskLimitScope.GLOBAL) {
      if (dto.scopeId !== undefined && dto.scopeId !== null) {
        throw new BadRequestException('scopeId must not be set for GLOBAL risk limits');
      }
      scopeId = null;
    } else {
      if (dto.scopeId === null) {
        throw new BadRequestException('scopeId is required for USER risk limits');
      }
      scopeId = await this.resolveScopeId(scope, dto.scopeId ?? existing.scopeId ?? undefined);
    }

    const metric = dto.metric ?? (existing.metric as RiskMetric);
    const threshold =
      dto.threshold !== undefined ? this.normalizeThreshold(dto.threshold) : existing.threshold;
    const enabled = dto.enabled ?? existing.enabled;

    await this.assertUnique(scope, scopeId, metric, existing.id);

    const limit = await this.prisma.riskLimit.update({
      where: { id },
      data: {
        scope,
        scopeId,
        metric,
        threshold,
        enabled,
      },
    });

    await this.auditService.record({
      userId: actorUserId,
      action: 'risk_limit.updated',
      entityType: 'risk_limit',
      entityId: limit.id,
      metadata: { scope: limit.scope, scopeId: limit.scopeId, metric: limit.metric },
      context,
    });

    return limit;
  }

  async remove(id: string, actorUserId?: string, context?: AuditContext): Promise<RiskLimit> {
    await this.findOne(id);

    let limit: RiskLimit;
    try {
      limit = await this.prisma.riskLimit.delete({ where: { id } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Risk limit not found');
      }
      throw error;
    }

    await this.auditService.record({
      userId: actorUserId,
      action: 'risk_limit.deleted',
      entityType: 'risk_limit',
      entityId: limit.id,
      metadata: { scope: limit.scope, scopeId: limit.scopeId, metric: limit.metric },
      context,
    });

    return limit;
  }

  private async resolveScopeId(
    scope: RiskLimitScope,
    rawScopeId: string | null | undefined,
  ): Promise<string | null> {
    if (scope === RiskLimitScope.GLOBAL) {
      if (rawScopeId !== undefined && rawScopeId !== null) {
        throw new BadRequestException('scopeId must not be set for GLOBAL risk limits');
      }
      return null;
    }

    const scopeId = rawScopeId?.trim();
    if (!scopeId) {
      throw new BadRequestException('scopeId is required for USER risk limits');
    }
    if (!UUID_PATTERN.test(scopeId)) {
      throw new BadRequestException('scopeId must be a valid UUID');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: scopeId },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    return scopeId;
  }

  private normalizeThreshold(value: string): string {
    const threshold = value.trim();
    const decimal = new Prisma.Decimal(threshold);
    if (decimal.lte(0)) {
      throw new BadRequestException(
        'threshold must be a positive decimal with up to 10 fractional digits',
      );
    }
    return threshold;
  }

  private async assertUnique(
    scope: RiskLimitScope,
    scopeId: string | null,
    metric: RiskMetric,
    excludeId?: string,
  ): Promise<void> {
    const existing = await this.prisma.riskLimit.findFirst({
      where: {
        scope,
        scopeId,
        metric,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('A risk limit for this scope, scopeId and metric already exists');
    }
  }
}
