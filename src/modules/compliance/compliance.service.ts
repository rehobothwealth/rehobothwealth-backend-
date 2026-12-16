import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ComplianceCheck, ComplianceCheckStatus, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from '../audit/audit.service';
import { COMPLIANCE_STATUS_TRANSITIONS, ComplianceEntityType } from './compliance.constants';
import { CreateComplianceCaseDto } from './dto/create-compliance-case.dto';
import { ListComplianceCasesQueryDto } from './dto/list-compliance-cases.query.dto';
import { ReviewComplianceCaseDto } from './dto/review-compliance-case.dto';

const MAX_DETAILS_BYTES = 10_000;
const SENSITIVE_KEY_PATTERN =
  /(private[-_]?key|secret[-_]?key|secret|seed|mnemonic|passphrase|password|signed[-_]?xdr)/i;

export interface ComplianceActor {
  id: string;
  role: string;
}

@Injectable()
export class ComplianceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async create(
    userId: string,
    dto: CreateComplianceCaseDto,
    context?: AuditContext,
  ): Promise<ComplianceCheck> {
    const entityType = dto.entityType ?? 'USER';
    const entityId = await this.resolveOwnedEntity(userId, entityType, dto.entityId);
    const details = dto.details !== undefined ? this.normalizeDetails(dto.details) : undefined;

    const complianceCase = await this.prisma.complianceCheck.create({
      data: {
        userId,
        entityType,
        entityId,
        checkType: dto.checkType,
        status: ComplianceCheckStatus.PENDING,
        ...(details !== undefined ? { details: details as Prisma.InputJsonValue } : {}),
      },
    });

    await this.auditService.record({
      userId,
      action: 'compliance_case.created',
      entityType: 'compliance_case',
      entityId: complianceCase.id,
      metadata: {
        caseUserId: userId,
        entityType,
        entityId,
        checkType: complianceCase.checkType,
        status: complianceCase.status,
      },
      context,
    });

    return complianceCase;
  }

  async listForActor(
    actor: ComplianceActor,
    query: ListComplianceCasesQueryDto = {},
  ): Promise<ComplianceCheck[]> {
    const where: Prisma.ComplianceCheckWhereInput = {};

    if (!this.isReviewer(actor.role)) {
      where.userId = actor.id;
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.checkType) {
      where.checkType = query.checkType;
    }
    if (query.entityType) {
      where.entityType = query.entityType;
    }

    return this.prisma.complianceCheck.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async findForActor(actor: ComplianceActor, id: string): Promise<ComplianceCheck> {
    const complianceCase = await this.prisma.complianceCheck.findFirst({
      where: {
        id,
        ...(this.isReviewer(actor.role) ? {} : { userId: actor.id }),
      },
    });
    if (!complianceCase) {
      throw new NotFoundException('Compliance case not found');
    }
    return complianceCase;
  }

  async review(
    actorUserId: string,
    id: string,
    dto: ReviewComplianceCaseDto,
    context?: AuditContext,
  ): Promise<ComplianceCheck> {
    const existing = await this.prisma.complianceCheck.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Compliance case not found');
    }

    if (!COMPLIANCE_STATUS_TRANSITIONS[existing.status].includes(dto.status)) {
      throw new ConflictException(
        `Cannot transition compliance case from ${existing.status} to ${dto.status}`,
      );
    }

    const data: Prisma.ComplianceCheckUpdateManyMutationInput = {
      status: dto.status,
      completedAt: dto.status === ComplianceCheckStatus.MANUAL_REVIEW ? null : new Date(),
    };

    if (dto.details !== undefined) {
      const newDetails = this.normalizeDetails(dto.details);
      const existingDetails = this.isPlainObject(existing.details)
        ? (existing.details as Record<string, unknown>)
        : {};
      data.details = {
        ...existingDetails,
        ...newDetails,
      } as Prisma.InputJsonValue;
    }

    const result = await this.prisma.complianceCheck.updateMany({
      where: { id, status: existing.status },
      data,
    });
    if (result.count !== 1) {
      throw new ConflictException('Compliance case status changed during review');
    }

    const updated = await this.prisma.complianceCheck.findUnique({ where: { id } });
    if (!updated) {
      throw new NotFoundException('Compliance case not found');
    }

    await this.auditService.record({
      userId: actorUserId,
      action: 'compliance_case.reviewed',
      entityType: 'compliance_case',
      entityId: updated.id,
      metadata: {
        caseUserId: updated.userId,
        fromStatus: existing.status,
        toStatus: updated.status,
        hasDetailsUpdate: dto.details !== undefined,
      },
      context,
    });

    return updated;
  }

  private isReviewer(role: string): boolean {
    return role === UserRole.ADVISOR || role === UserRole.ADMIN;
  }

  private async resolveOwnedEntity(
    userId: string,
    entityType: ComplianceEntityType,
    entityId?: string,
  ): Promise<string> {
    if (entityType === 'USER') {
      if (entityId && entityId !== userId) {
        throw new NotFoundException('Referenced compliance entity not found');
      }
      return userId;
    }

    if (!entityId) {
      throw new BadRequestException(`entityId is required for entityType ${entityType}`);
    }

    let entity: { id: string } | null = null;
    switch (entityType) {
      case 'WALLET':
        entity = await this.prisma.wallet.findFirst({
          where: { id: entityId, userId },
          select: { id: true },
        });
        break;
      case 'TRANSACTION':
        entity = await this.prisma.transaction.findFirst({
          where: { id: entityId, userId },
          select: { id: true },
        });
        break;
      case 'DEPOSIT':
        entity = await this.prisma.deposit.findFirst({
          where: { id: entityId, userId },
          select: { id: true },
        });
        break;
      case 'WITHDRAWAL':
        entity = await this.prisma.withdrawal.findFirst({
          where: { id: entityId, userId },
          select: { id: true },
        });
        break;
      case 'VAULT':
        entity = await this.prisma.vault.findFirst({
          where: { id: entityId, userId },
          select: { id: true },
        });
        break;
      case 'PORTFOLIO':
        entity = await this.prisma.portfolio.findFirst({
          where: { id: entityId, userId },
          select: { id: true },
        });
        break;
    }

    if (!entity) {
      throw new NotFoundException('Referenced compliance entity not found');
    }
    return entity.id;
  }

  private normalizeDetails(details: Record<string, unknown>): Record<string, unknown> {
    if (!this.isPlainObject(details)) {
      throw new BadRequestException('Compliance details must be a JSON object');
    }
    this.assertNoSensitiveKeys(details);

    let serialized: string;
    try {
      serialized = JSON.stringify(details);
    } catch {
      throw new BadRequestException('Compliance details must be JSON-serializable');
    }
    if (Buffer.byteLength(serialized, 'utf8') > MAX_DETAILS_BYTES) {
      throw new BadRequestException(
        `Compliance details must not exceed ${MAX_DETAILS_BYTES} bytes when serialized`,
      );
    }

    return JSON.parse(serialized) as Record<string, unknown>;
  }

  private assertNoSensitiveKeys(value: unknown): void {
    if (Array.isArray(value)) {
      for (const item of value) {
        this.assertNoSensitiveKeys(item);
      }
      return;
    }
    if (!this.isPlainObject(value)) {
      return;
    }
    for (const [key, nested] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        throw new BadRequestException(
          `Compliance details must not include sensitive field "${key}"`,
        );
      }
      this.assertNoSensitiveKeys(nested);
    }
  }

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
