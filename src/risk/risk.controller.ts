import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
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
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AppRequest, AuthenticatedUser } from '../common/interfaces/app-request.interface';
import { getAuditContext } from '../common/utils/audit-context.util';
import { CreateRiskLimitDto } from './dto/create-risk-limit.dto';
import { UpdateRiskLimitDto } from './dto/update-risk-limit.dto';
import { RiskLimitsService } from './risk-limits.service';

@ApiTags('risk')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@ApiForbiddenResponse({ description: 'Admin role required' })
@Roles(UserRole.ADMIN)
@Controller('risk/limits')
export class RiskController {
  constructor(private readonly riskLimitsService: RiskLimitsService) {}

  @Get()
  @ApiOperation({ summary: 'List configured risk limits (admin only)' })
  @ApiOkResponse({ description: 'Risk limits' })
  list() {
    return this.riskLimitsService.list();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a risk limit (admin only)' })
  @ApiParam({ name: 'id', description: 'Risk limit UUID' })
  @ApiOkResponse({ description: 'Risk limit' })
  @ApiNotFoundResponse({ description: 'Risk limit not found' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.riskLimitsService.findOne(id);
  }

  @Post()
  @ApiOperation({
    summary: 'Create a deterministic risk limit (admin only)',
    description:
      'Risk limits only tighten environment-configured policy ceilings; evaluation is deterministic.',
  })
  @ApiCreatedResponse({ description: 'Risk limit created' })
  @ApiConflictResponse({ description: 'Duplicate limit for scope, scopeId and metric' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateRiskLimitDto,
    @Req() req: AppRequest,
  ) {
    return this.riskLimitsService.create(dto, user.id, getAuditContext(req));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a deterministic risk limit (admin only)' })
  @ApiParam({ name: 'id', description: 'Risk limit UUID' })
  @ApiOkResponse({ description: 'Risk limit updated' })
  @ApiNotFoundResponse({ description: 'Risk limit not found' })
  @ApiConflictResponse({ description: 'Duplicate limit for scope, scopeId and metric' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRiskLimitDto,
    @Req() req: AppRequest,
  ) {
    return this.riskLimitsService.update(id, dto, user.id, getAuditContext(req));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a risk limit (admin only)' })
  @ApiParam({ name: 'id', description: 'Risk limit UUID' })
  @ApiOkResponse({ description: 'Risk limit deleted' })
  @ApiNotFoundResponse({ description: 'Risk limit not found' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.riskLimitsService.remove(id, user.id, getAuditContext(req));
  }
}
