import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Asset, AssetType, Prisma } from '@prisma/client';
import { StellarClientService } from '../../blockchain/stellar/stellar-client.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from '../audit/audit.service';
import { CreateAssetDto } from './dto/create-asset.dto';
import { ListAssetsQueryDto } from './dto/list-assets.query.dto';
import { UpdateAssetDto } from './dto/update-asset.dto';

const DEFAULT_DECIMALS = 7;

@Injectable()
export class AssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stellarClient: StellarClientService,
    private readonly auditService: AuditService,
  ) {}

  list(query: ListAssetsQueryDto = {}): Promise<Asset[]> {
    const where: Prisma.AssetWhereInput = {};

    if (query.symbol?.trim()) {
      where.symbol = query.symbol.trim();
    }
    if (query.network?.trim()) {
      where.network = query.network.trim();
    }
    if (query.assetType) {
      where.assetType = query.assetType;
    }
    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }

    return this.prisma.asset.findMany({
      where,
      orderBy: { symbol: 'asc' },
    });
  }

  async findOne(id: string): Promise<Asset> {
    const asset = await this.prisma.asset.findUnique({ where: { id } });
    if (!asset) {
      throw new NotFoundException('Asset not found');
    }
    return asset;
  }

  async create(dto: CreateAssetDto, actorUserId?: string, context?: AuditContext): Promise<Asset> {
    const symbol = this.normalizeSymbol(dto.symbol);
    const name = this.normalizeName(dto.name);
    const issuer = this.normalizeIssuer(dto.issuer) ?? null;
    const contractAddress = this.normalizeContractAddress(dto.contractAddress) ?? null;
    const network =
      dto.network !== undefined && dto.network !== null
        ? this.normalizeNetwork(dto.network)
        : this.stellarClient.getNetworkInfo().network;

    this.validateAssetTypeRules(dto.assetType, issuer);
    await this.assertUnique(symbol, issuer, network);

    let asset: Asset;
    try {
      asset = await this.prisma.asset.create({
        data: {
          symbol,
          name,
          assetType: dto.assetType,
          issuer,
          contractAddress,
          network,
          decimals: dto.decimals ?? DEFAULT_DECIMALS,
          isActive: dto.isActive ?? true,
        },
      });
    } catch (error) {
      this.rethrowIfUniqueConflict(error);
    }

    await this.auditService.record({
      userId: actorUserId,
      action: 'asset.created',
      entityType: 'asset',
      entityId: asset.id,
      metadata: { symbol: asset.symbol, network: asset.network },
      context,
    });

    return asset;
  }

  async update(
    id: string,
    dto: UpdateAssetDto,
    actorUserId?: string,
    context?: AuditContext,
  ): Promise<Asset> {
    const existing = await this.findOne(id);

    const symbol =
      dto.symbol !== undefined && dto.symbol !== null
        ? this.normalizeSymbol(dto.symbol)
        : existing.symbol;
    const name =
      dto.name !== undefined && dto.name !== null ? this.normalizeName(dto.name) : existing.name;
    const assetType = dto.assetType ?? existing.assetType;
    const issuer =
      dto.issuer !== undefined ? (this.normalizeIssuer(dto.issuer) ?? null) : existing.issuer;
    const contractAddress =
      dto.contractAddress !== undefined
        ? (this.normalizeContractAddress(dto.contractAddress) ?? null)
        : existing.contractAddress;
    const network =
      dto.network !== undefined && dto.network !== null
        ? this.normalizeNetwork(dto.network)
        : existing.network;
    const decimals =
      dto.decimals !== undefined && dto.decimals !== null ? dto.decimals : existing.decimals;
    const isActive =
      dto.isActive !== undefined && dto.isActive !== null ? dto.isActive : existing.isActive;

    this.validateAssetTypeRules(assetType, issuer);

    if (symbol !== existing.symbol || issuer !== existing.issuer || network !== existing.network) {
      await this.assertUnique(symbol, issuer, network, id);
    }

    let asset: Asset;
    try {
      asset = await this.prisma.asset.update({
        where: { id },
        data: {
          symbol,
          name,
          assetType,
          issuer,
          contractAddress,
          network,
          decimals,
          isActive,
        },
      });
    } catch (error) {
      this.rethrowIfUniqueConflict(error);
    }

    await this.auditService.record({
      userId: actorUserId,
      action: 'asset.updated',
      entityType: 'asset',
      entityId: asset.id,
      metadata: { symbol: asset.symbol, network: asset.network },
      context,
    });

    return asset;
  }

  async remove(id: string, actorUserId?: string, context?: AuditContext): Promise<Asset> {
    const existing = await this.findOne(id);

    let asset: Asset;
    try {
      asset = await this.prisma.asset.delete({ where: { id } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Asset not found');
      }
      throw error;
    }

    await this.auditService.record({
      userId: actorUserId,
      action: 'asset.deleted',
      entityType: 'asset',
      entityId: existing.id,
      metadata: { symbol: existing.symbol, network: existing.network },
      context,
    });

    return asset;
  }

  private normalizeSymbol(value: string): string {
    const symbol = value.trim();
    if (symbol.length < 1 || symbol.length > 12 || !/^[A-Za-z0-9]+$/.test(symbol)) {
      throw new BadRequestException('Asset symbol must be 1-12 alphanumeric characters');
    }
    return symbol;
  }

  private normalizeName(value: string): string {
    const name = value.trim();
    if (name.length === 0) {
      throw new BadRequestException('Asset name must not be empty');
    }
    return name;
  }

  private normalizeIssuer(value: string | null | undefined): string | null | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return null;
    }

    const issuer = value.trim();
    if (issuer.length === 0) {
      return null;
    }
    if (!this.stellarClient.isValidPublicKey(issuer)) {
      throw new BadRequestException('Asset issuer must be a valid Stellar public key');
    }
    return issuer;
  }

  private normalizeContractAddress(value: string | null | undefined): string | null | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return null;
    }

    const contractAddress = value.trim();
    return contractAddress.length > 0 ? contractAddress : null;
  }

  private normalizeNetwork(value: string): string {
    const network = value.trim();
    if (network.length === 0) {
      throw new BadRequestException('Asset network must not be empty');
    }
    return network;
  }

  private validateAssetTypeRules(assetType: AssetType, issuer: string | null): void {
    if (assetType === AssetType.NATIVE && issuer !== null) {
      throw new BadRequestException('Native assets must not have an issuer');
    }
    if (assetType === AssetType.STELLAR_CREDIT && issuer === null) {
      throw new BadRequestException('Stellar credit assets require an issuer');
    }
  }

  private async assertUnique(
    symbol: string,
    issuer: string | null,
    network: string,
    excludeId?: string,
  ): Promise<void> {
    const duplicate = await this.prisma.asset.findFirst({
      where: {
        symbol,
        issuer,
        network,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });

    if (duplicate) {
      throw new ConflictException('An asset with this symbol, issuer and network already exists');
    }
  }

  private rethrowIfUniqueConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('An asset with this symbol, issuer and network already exists');
    }
    throw error;
  }
}
