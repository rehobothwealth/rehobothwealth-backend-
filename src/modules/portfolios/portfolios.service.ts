import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Portfolio, Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from '../audit/audit.service';
import { CreatePortfolioDto } from './dto/create-portfolio.dto';
import { UpdatePortfolioDto } from './dto/update-portfolio.dto';

const DEFAULT_BASE_CURRENCY = 'USD';

@Injectable()
export class PortfoliosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async create(
    userId: string,
    dto: CreatePortfolioDto,
    context?: AuditContext,
  ): Promise<Portfolio> {
    const name = this.normalizeName(dto.name);
    const description = this.normalizeDescription(dto.description) ?? null;
    const baseCurrency = this.normalizeCurrency(dto.baseCurrency ?? DEFAULT_BASE_CURRENCY);

    await this.assertUniqueName(userId, name);

    let portfolio: Portfolio;
    try {
      portfolio = await this.prisma.portfolio.create({
        data: { userId, name, description, baseCurrency },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A portfolio with this name already exists');
      }
      throw error;
    }

    await this.auditService.record({
      userId,
      action: 'portfolio.created',
      entityType: 'portfolio',
      entityId: portfolio.id,
      metadata: { name: portfolio.name, baseCurrency: portfolio.baseCurrency },
      context,
    });

    return portfolio;
  }

  listForUser(userId: string): Promise<Portfolio[]> {
    return this.prisma.portfolio.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findForUser(userId: string, portfolioId: string): Promise<Portfolio> {
    const portfolio = await this.prisma.portfolio.findFirst({
      where: { id: portfolioId, userId },
    });

    if (!portfolio) {
      throw new NotFoundException('Portfolio not found');
    }

    return portfolio;
  }

  async update(
    userId: string,
    portfolioId: string,
    dto: UpdatePortfolioDto,
    context?: AuditContext,
  ): Promise<Portfolio> {
    const existing = await this.findForUser(userId, portfolioId);

    const name =
      dto.name !== undefined && dto.name !== null ? this.normalizeName(dto.name) : existing.name;
    const description =
      dto.description !== undefined
        ? this.normalizeDescription(dto.description)
        : existing.description;
    const baseCurrency =
      dto.baseCurrency !== undefined && dto.baseCurrency !== null
        ? this.normalizeCurrency(dto.baseCurrency)
        : existing.baseCurrency;

    if (name !== existing.name) {
      await this.assertUniqueName(userId, name, portfolioId);
    }

    let portfolio: Portfolio;
    try {
      portfolio = await this.prisma.portfolio.update({
        where: { id: portfolioId },
        data: { name, description, baseCurrency },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A portfolio with this name already exists');
      }
      throw error;
    }

    await this.auditService.record({
      userId,
      action: 'portfolio.updated',
      entityType: 'portfolio',
      entityId: portfolio.id,
      metadata: { name: portfolio.name, baseCurrency: portfolio.baseCurrency },
      context,
    });

    return portfolio;
  }

  async remove(userId: string, portfolioId: string, context?: AuditContext): Promise<Portfolio> {
    const existing = await this.findForUser(userId, portfolioId);

    let portfolio: Portfolio;
    try {
      portfolio = await this.prisma.portfolio.delete({ where: { id: portfolioId } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Portfolio not found');
      }
      throw error;
    }

    await this.auditService.record({
      userId,
      action: 'portfolio.deleted',
      entityType: 'portfolio',
      entityId: existing.id,
      metadata: { name: existing.name },
      context,
    });

    return portfolio;
  }

  private normalizeName(value: string): string {
    const name = value.trim();
    if (name.length === 0) {
      throw new BadRequestException('Portfolio name must not be empty');
    }
    return name;
  }

  private normalizeDescription(value?: string | null): string | null {
    if (value === undefined || value === null) {
      return null;
    }
    const description = value.trim();
    return description.length > 0 ? description : null;
  }

  private normalizeCurrency(value: string): string {
    const currency = value.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new BadRequestException('baseCurrency must be a 3-letter currency code');
    }
    return currency;
  }

  private async assertUniqueName(
    userId: string,
    name: string,
    excludePortfolioId?: string,
  ): Promise<void> {
    const duplicate = await this.prisma.portfolio.findFirst({
      where: {
        userId,
        name,
        ...(excludePortfolioId ? { id: { not: excludePortfolioId } } : {}),
      },
    });

    if (duplicate) {
      throw new ConflictException('A portfolio with this name already exists');
    }
  }
}
