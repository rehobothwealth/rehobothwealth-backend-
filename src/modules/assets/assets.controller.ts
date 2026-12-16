import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AppRequest, AuthenticatedUser } from '../../common/interfaces/app-request.interface';
import { getAuditContext } from '../../common/utils/audit-context.util';
import { AssetsService } from './assets.service';
import { CreateAssetDto } from './dto/create-asset.dto';
import { ListAssetsQueryDto } from './dto/list-assets.query.dto';
import { UpdateAssetDto } from './dto/update-asset.dto';

@ApiTags('assets')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Controller('assets')
export class AssetsController {
  constructor(private readonly assetsService: AssetsService) {}

  @Get()
  @ApiOperation({ summary: 'List assets in the global catalog' })
  @ApiOkResponse({ description: 'Assets matching the optional filters' })
  list(@Query() query: ListAssetsQueryDto) {
    return this.assetsService.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an asset by ID' })
  @ApiParam({ name: 'id', description: 'Asset UUID' })
  @ApiOkResponse({ description: 'Asset record' })
  @ApiNotFoundResponse({ description: 'Asset not found' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.assetsService.findOne(id);
  }

  @Post()
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: 'Create an asset (admin only)',
    description: 'Adds an asset to the global reference catalog.',
  })
  @ApiCreatedResponse({ description: 'Asset created' })
  @ApiBadRequestResponse({ description: 'Invalid asset fields or issuer rules' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiConflictResponse({ description: 'Asset already exists' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAssetDto,
    @Req() req: AppRequest,
  ) {
    return this.assetsService.create(dto, user.id, getAuditContext(req));
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Update an asset (admin only)' })
  @ApiParam({ name: 'id', description: 'Asset UUID' })
  @ApiOkResponse({ description: 'Asset updated' })
  @ApiBadRequestResponse({ description: 'Invalid asset fields or issuer rules' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiNotFoundResponse({ description: 'Asset not found' })
  @ApiConflictResponse({ description: 'Asset already exists' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAssetDto,
    @Req() req: AppRequest,
  ) {
    return this.assetsService.update(id, dto, user.id, getAuditContext(req));
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Delete an asset (admin only)' })
  @ApiParam({ name: 'id', description: 'Asset UUID' })
  @ApiOkResponse({ description: 'Asset deleted' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiNotFoundResponse({ description: 'Asset not found' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.assetsService.remove(id, user.id, getAuditContext(req));
  }
}
