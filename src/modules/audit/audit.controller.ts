import { Controller, Get, HttpStatus, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AppRequest, AuthenticatedUser } from '../../common/interfaces/app-request.interface';
import { getAuditContext } from '../../common/utils/audit-context.util';
import { AuditLogQueryService } from './audit-log-query.service';
import { ExportAuditLogsQueryDto } from './dto/export-audit-logs.query.dto';
import { ListAuditLogsQueryDto } from './dto/list-audit-logs.query.dto';

@ApiTags('audit-logs')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@ApiForbiddenResponse({ description: 'Admin role required' })
@Roles(UserRole.ADMIN)
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly auditLogQueryService: AuditLogQueryService) {}

  @Get()
  @ApiOperation({
    summary: 'Query audit logs (admin only)',
    description:
      'Returns paginated audit log entries filtered by user, action, entity, request ID, or createdAt range.',
  })
  @ApiOkResponse({ description: 'Paginated audit log entries' })
  @ApiBadRequestResponse({ description: 'Invalid filter or pagination values' })
  list(@Query() query: ListAuditLogsQueryDto) {
    return this.auditLogQueryService.list(query);
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export matching audit logs as CSV (admin only)',
    description:
      'Exports all matching rows (up to 5000) as CSV using the same filters as the query endpoint. Exports are recorded as audit_log.exported events.',
  })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'CSV attachment containing matching audit logs' })
  @ApiBadRequestResponse({
    description: 'Invalid filters, date range, or result exceeds export limit',
  })
  async export(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ExportAuditLogsQueryDto,
    @Req() req: AppRequest,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.auditLogQueryService.exportCsv(query, user.id, getAuditContext(req));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.status(HttpStatus.OK).send(result.csv);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one audit log entry (admin only)' })
  @ApiParam({ name: 'id', description: 'Audit log UUID' })
  @ApiOkResponse({ description: 'Audit log entry' })
  @ApiNotFoundResponse({ description: 'Audit log entry not found' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.auditLogQueryService.findOne(id);
  }
}
