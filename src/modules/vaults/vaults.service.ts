import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Vault, VaultStatus } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from '../audit/audit.service';
import { CreateVaultDto } from './dto/create-vault.dto';
import { UpdateVaultDto } from './dto/update-vault.dto';

@Injectable()
export class VaultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async create(userId: string, dto: CreateVaultDto, context?: AuditContext): Promise<Vault> {
    const name = this.normalizeName(dto.name);
    const description = this.normalizeDescription(dto.description) ?? null;
    const portfolioId = dto.portfolioId ?? null;
    const strategyId = dto.strategyId ?? null;

    if (portfolioId !== null) {
      await this.assertPortfolioOwned(userId, portfolioId);
    }

    if (strategyId !== null) {
      await this.assertStrategyExists(strategyId);
    }

    const vault = await this.prisma.vault.create({
      data: {
        userId,
        name,
        description,
        portfolioId,
        strategyId,
        status: VaultStatus.ACTIVE,
      },
    });

    await this.auditService.record({
      userId,
      action: 'vault.created',
      entityType: 'vault',
      entityId: vault.id,
      metadata: {
        name: vault.name,
        portfolioId: vault.portfolioId,
        strategyId: vault.strategyId,
        status: vault.status,
      },
      context,
    });

    return vault;
  }

  listForUser(userId: string): Promise<Vault[]> {
    return this.prisma.vault.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findForUser(userId: string, vaultId: string): Promise<Vault> {
    const vault = await this.prisma.vault.findFirst({
      where: { id: vaultId, userId },
    });

    if (!vault) {
      throw new NotFoundException('Vault not found');
    }

    return vault;
  }

  async update(
    userId: string,
    vaultId: string,
    dto: UpdateVaultDto,
    context?: AuditContext,
  ): Promise<Vault> {
    const existing = await this.findForUser(userId, vaultId);

    let name = existing.name;
    if (dto.name !== undefined) {
      if (dto.name === null || typeof dto.name !== 'string') {
        throw new BadRequestException('Vault name must not be empty');
      }
      name = this.normalizeName(dto.name);
    }

    const description =
      dto.description !== undefined
        ? this.normalizeDescription(dto.description)
        : existing.description;

    let portfolioId = existing.portfolioId;
    if (dto.portfolioId !== undefined) {
      if (dto.portfolioId === null) {
        portfolioId = null;
      } else {
        await this.assertPortfolioOwned(userId, dto.portfolioId);
        portfolioId = dto.portfolioId;
      }
    }

    let strategyId = existing.strategyId;
    if (dto.strategyId !== undefined) {
      if (dto.strategyId === null) {
        strategyId = null;
      } else {
        await this.assertStrategyExists(dto.strategyId);
        strategyId = dto.strategyId;
      }
    }

    const status = dto.status !== undefined ? dto.status : existing.status;

    const vault = await this.prisma.vault.update({
      where: { id: vaultId },
      data: { name, description, portfolioId, strategyId, status },
    });

    await this.auditService.record({
      userId,
      action: 'vault.updated',
      entityType: 'vault',
      entityId: vault.id,
      metadata: {
        name: vault.name,
        portfolioId: vault.portfolioId,
        strategyId: vault.strategyId,
        status: vault.status,
      },
      context,
    });

    return vault;
  }

  async remove(userId: string, vaultId: string, context?: AuditContext): Promise<Vault> {
    const existing = await this.findForUser(userId, vaultId);

    const vault = await this.prisma.vault.delete({ where: { id: existing.id } });

    await this.auditService.record({
      userId,
      action: 'vault.deleted',
      entityType: 'vault',
      entityId: existing.id,
      metadata: { name: existing.name },
      context,
    });

    return vault;
  }

  private normalizeName(value: string): string {
    const name = value.trim();
    if (name.length === 0) {
      throw new BadRequestException('Vault name must not be empty');
    }
    return name;
  }

  private normalizeDescription(value: string | null | undefined): string | null | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return null;
    }
    const description = value.trim();
    return description.length > 0 ? description : null;
  }

  private async assertPortfolioOwned(userId: string, portfolioId: string): Promise<void> {
    const portfolio = await this.prisma.portfolio.findFirst({
      where: { id: portfolioId, userId },
    });

    if (!portfolio) {
      throw new NotFoundException('Portfolio not found');
    }
  }

  private async assertStrategyExists(strategyId: string): Promise<void> {
    const strategy = await this.prisma.strategy.findUnique({ where: { id: strategyId } });

    if (!strategy) {
      throw new NotFoundException('Strategy not found');
    }
  }
}
