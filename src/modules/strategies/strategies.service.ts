import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Strategy, StrategyStatus } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from '../audit/audit.service';
import { CreateStrategyDto } from './dto/create-strategy.dto';
import { ListStrategiesQueryDto } from './dto/list-strategies.query.dto';
import { UpdateStrategyDto } from './dto/update-strategy.dto';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

@Injectable()
export class StrategiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  list(query: ListStrategiesQueryDto = {}): Promise<Strategy[]> {
    const where: Prisma.StrategyWhereInput = {};

    if (query.status) {
      where.status = query.status;
    }
    if (query.category?.trim()) {
      where.category = query.category.trim();
    }

    return this.prisma.strategy.findMany({
      where,
      orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async findOne(id: string): Promise<Strategy> {
    const strategy = await this.prisma.strategy.findUnique({ where: { id } });
    if (!strategy) {
      throw new NotFoundException('Strategy not found');
    }
    return strategy;
  }

  async create(
    dto: CreateStrategyDto,
    actorUserId?: string,
    context?: AuditContext,
  ): Promise<Strategy> {
    const name = this.normalizeName(dto.name);
    const slug = dto.slug !== undefined ? this.normalizeSlug(dto.slug) : this.slugFromName(name);
    const description = this.normalizeDescription(dto.description) ?? null;
    const category = this.normalizeCategory(dto.category) ?? null;
    const status = dto.status ?? StrategyStatus.DRAFT;

    this.assertValidStatus(status);
    await this.assertUniqueSlug(slug);

    let strategy: Strategy;
    try {
      strategy = await this.prisma.strategy.create({
        data: { name, slug, description, category, status },
      });
    } catch (error) {
      this.rethrowIfUniqueConflict(error);
    }

    await this.auditService.record({
      userId: actorUserId,
      action: 'strategy.created',
      entityType: 'strategy',
      entityId: strategy.id,
      metadata: {
        name: strategy.name,
        slug: strategy.slug,
        category: strategy.category,
        status: strategy.status,
      },
      context,
    });

    return strategy;
  }

  async update(
    id: string,
    dto: UpdateStrategyDto,
    actorUserId?: string,
    context?: AuditContext,
  ): Promise<Strategy> {
    const existing = await this.findOne(id);

    let name = existing.name;
    if (dto.name !== undefined) {
      if (dto.name === null) {
        throw new BadRequestException('Strategy name must not be empty');
      }
      name = this.normalizeName(dto.name);
    }

    let slug = existing.slug;
    if (dto.slug !== undefined) {
      if (dto.slug === null) {
        throw new BadRequestException('Strategy slug must not be empty');
      }
      slug = this.normalizeSlug(dto.slug);
    }

    const description =
      dto.description !== undefined
        ? this.normalizeDescription(dto.description)
        : existing.description;
    const category =
      dto.category !== undefined ? this.normalizeCategory(dto.category) : existing.category;

    let status = existing.status;
    if (dto.status !== undefined) {
      if (dto.status === null) {
        throw new BadRequestException('Strategy status is invalid');
      }
      this.assertValidStatus(dto.status);
      status = dto.status;
    }

    if (slug !== existing.slug) {
      await this.assertUniqueSlug(slug, id);
    }

    let strategy: Strategy;
    try {
      strategy = await this.prisma.strategy.update({
        where: { id },
        data: { name, slug, description, category, status },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Strategy not found');
      }
      this.rethrowIfUniqueConflict(error);
    }

    await this.auditService.record({
      userId: actorUserId,
      action: 'strategy.updated',
      entityType: 'strategy',
      entityId: strategy.id,
      metadata: {
        name: strategy.name,
        slug: strategy.slug,
        category: strategy.category,
        status: strategy.status,
      },
      context,
    });

    return strategy;
  }

  async remove(id: string, actorUserId?: string, context?: AuditContext): Promise<Strategy> {
    const existing = await this.findOne(id);

    let strategy: Strategy;
    try {
      strategy = await this.prisma.strategy.delete({ where: { id } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Strategy not found');
      }
      throw error;
    }

    await this.auditService.record({
      userId: actorUserId,
      action: 'strategy.deleted',
      entityType: 'strategy',
      entityId: existing.id,
      metadata: { name: existing.name, slug: existing.slug },
      context,
    });

    return strategy;
  }

  private normalizeName(value: string): string {
    const name = value.trim();
    if (name.length === 0) {
      throw new BadRequestException('Strategy name must not be empty');
    }
    return name;
  }

  private normalizeSlug(value: string): string {
    const slug = value.trim().toLowerCase();
    if (!SLUG_PATTERN.test(slug)) {
      throw new BadRequestException(
        'Strategy slug must contain lowercase letters, numbers, and single hyphens',
      );
    }
    return slug;
  }

  private slugFromName(name: string): string {
    const slug = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!SLUG_PATTERN.test(slug)) {
      throw new BadRequestException(
        'Unable to generate a strategy slug from name; provide an explicit slug',
      );
    }
    return slug;
  }

  private normalizeDescription(value?: string | null): string | null | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return null;
    }
    const description = value.trim();
    return description.length > 0 ? description : null;
  }

  private normalizeCategory(value?: string | null): string | null | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return null;
    }
    const category = value.trim();
    return category.length > 0 ? category : null;
  }

  private assertValidStatus(value: unknown): asserts value is StrategyStatus {
    if (!Object.values(StrategyStatus).includes(value as StrategyStatus)) {
      throw new BadRequestException('Strategy status is invalid');
    }
  }

  private async assertUniqueSlug(slug: string, excludeId?: string): Promise<void> {
    const duplicate = await this.prisma.strategy.findFirst({
      where: {
        slug,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });

    if (duplicate) {
      throw new ConflictException('A strategy with this slug already exists');
    }
  }

  private rethrowIfUniqueConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('A strategy with this slug already exists');
    }
    throw error;
  }
}
