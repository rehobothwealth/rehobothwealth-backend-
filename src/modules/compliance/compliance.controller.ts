import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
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
import { ComplianceService } from './compliance.service';
import { CreateComplianceCaseDto } from './dto/create-compliance-case.dto';
import { ListComplianceCasesQueryDto } from './dto/list-compliance-cases.query.dto';
import { ReviewComplianceCaseDto } from './dto/review-compliance-case.dto';

@ApiTags('compliance')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Controller('compliance/cases')
export class ComplianceController {
  constructor(private readonly complianceService: ComplianceService) {}

  @Post()
  @ApiOperation({
    summary: 'Open a compliance case for the authenticated user',
    description:
      'Creates a PENDING compliance review case. Cases always start PENDING; status is reviewer-controlled.',
  })
  @ApiCreatedResponse({ description: 'Compliance case created' })
  @ApiBadRequestResponse({ description: 'Invalid case payload or sensitive details field' })
  @ApiNotFoundResponse({ description: 'Referenced owned entity not found' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateComplianceCaseDto,
    @Req() req: AppRequest,
  ) {
    return this.complianceService.create(user.id, dto, getAuditContext(req));
  }

  @Get()
  @ApiOperation({
    summary: 'List compliance cases visible to the authenticated user',
    description: 'Regular users see only their own cases; ADVISOR and ADMIN users see all cases.',
  })
  @ApiOkResponse({ description: 'Compliance cases matching the optional filters' })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListComplianceCasesQueryDto) {
    return this.complianceService.listForActor({ id: user.id, role: user.role }, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get one compliance case',
    description:
      'Regular users can only read their own cases; ADVISOR and ADMIN users can read any case.',
  })
  @ApiParam({ name: 'id', description: 'Compliance case UUID' })
  @ApiOkResponse({ description: 'Compliance case record' })
  @ApiNotFoundResponse({ description: 'Compliance case not found for this user' })
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.complianceService.findForActor({ id: user.id, role: user.role }, id);
  }

  @Post(':id/review')
  @Roles(UserRole.ADVISOR, UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Review a compliance case (advisor/admin only)',
    description:
      'Transitions a case between PENDING, MANUAL_REVIEW, and final PASSED/FAILED states. Final states cannot be changed.',
  })
  @ApiParam({ name: 'id', description: 'Compliance case UUID' })
  @ApiOkResponse({ description: 'Compliance case updated' })
  @ApiBadRequestResponse({ description: 'Invalid review payload or sensitive details field' })
  @ApiForbiddenResponse({ description: 'Advisor or admin role required' })
  @ApiNotFoundResponse({ description: 'Compliance case not found' })
  @ApiConflictResponse({ description: 'Transition not allowed from the current status' })
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewComplianceCaseDto,
    @Req() req: AppRequest,
  ) {
    return this.complianceService.review(user.id, id, dto, getAuditContext(req));
  }
}
