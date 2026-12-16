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
import { CreateStrategyDto } from './dto/create-strategy.dto';
import { ListStrategiesQueryDto } from './dto/list-strategies.query.dto';
import { UpdateStrategyDto } from './dto/update-strategy.dto';
import { StrategiesService } from './strategies.service';

@ApiTags('strategies')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Controller('strategies')
export class StrategiesController {
  constructor(private readonly strategiesService: StrategiesService) {}

  @Get()
  @ApiOperation({ summary: 'List strategies in the global catalog' })
  @ApiOkResponse({ description: 'Strategies matching the optional filters' })
  list(@Query() query: ListStrategiesQueryDto) {
    return this.strategiesService.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a strategy by ID' })
  @ApiParam({ name: 'id', description: 'Strategy UUID' })
  @ApiOkResponse({ description: 'Strategy record' })
  @ApiNotFoundResponse({ description: 'Strategy not found' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.strategiesService.findOne(id);
  }

  @Post()
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: 'Create a strategy (admin only)',
    description: 'Adds a strategy to the global catalog.',
  })
  @ApiCreatedResponse({ description: 'Strategy created' })
  @ApiBadRequestResponse({ description: 'Invalid strategy payload' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiConflictResponse({ description: 'Strategy slug already exists' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateStrategyDto,
    @Req() req: AppRequest,
  ) {
    return this.strategiesService.create(dto, user.id, getAuditContext(req));
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Update a strategy (admin only)' })
  @ApiParam({ name: 'id', description: 'Strategy UUID' })
  @ApiOkResponse({ description: 'Strategy updated' })
  @ApiBadRequestResponse({ description: 'Invalid strategy payload' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiNotFoundResponse({ description: 'Strategy not found' })
  @ApiConflictResponse({ description: 'Strategy slug already exists' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStrategyDto,
    @Req() req: AppRequest,
  ) {
    return this.strategiesService.update(id, dto, user.id, getAuditContext(req));
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: 'Delete a strategy (admin only)',
    description: 'Linked vaults have their strategy reference cleared.',
  })
  @ApiParam({ name: 'id', description: 'Strategy UUID' })
  @ApiOkResponse({ description: 'Strategy deleted' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiNotFoundResponse({ description: 'Strategy not found' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.strategiesService.remove(id, user.id, getAuditContext(req));
  }
}
