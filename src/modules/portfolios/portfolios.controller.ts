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
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AppRequest, AuthenticatedUser } from '../../common/interfaces/app-request.interface';
import { getAuditContext } from '../../common/utils/audit-context.util';
import { CreatePortfolioDto } from './dto/create-portfolio.dto';
import { UpdatePortfolioDto } from './dto/update-portfolio.dto';
import { PortfoliosService } from './portfolios.service';

@ApiTags('portfolios')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Controller('portfolios')
export class PortfoliosController {
  constructor(private readonly portfoliosService: PortfoliosService) {}

  @Post()
  @ApiOperation({ summary: 'Create a portfolio for the authenticated user' })
  @ApiCreatedResponse({ description: 'Portfolio created' })
  @ApiBadRequestResponse({ description: 'Invalid portfolio payload' })
  @ApiConflictResponse({ description: 'Portfolio name already exists for this user' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePortfolioDto,
    @Req() req: AppRequest,
  ) {
    return this.portfoliosService.create(user.id, dto, getAuditContext(req));
  }

  @Get()
  @ApiOperation({ summary: 'List the authenticated user’s portfolios' })
  @ApiOkResponse({ description: 'Portfolios owned by the authenticated user' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.portfoliosService.listForUser(user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of the authenticated user’s portfolios' })
  @ApiParam({ name: 'id', description: 'Portfolio UUID' })
  @ApiOkResponse({ description: 'Portfolio owned by the authenticated user' })
  @ApiNotFoundResponse({ description: 'Portfolio not found for the authenticated user' })
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.portfoliosService.findForUser(user.id, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update one of the authenticated user’s portfolios' })
  @ApiParam({ name: 'id', description: 'Portfolio UUID' })
  @ApiOkResponse({ description: 'Portfolio updated' })
  @ApiBadRequestResponse({ description: 'Invalid portfolio payload' })
  @ApiNotFoundResponse({ description: 'Portfolio not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Portfolio name already exists for this user' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePortfolioDto,
    @Req() req: AppRequest,
  ) {
    return this.portfoliosService.update(user.id, id, dto, getAuditContext(req));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete one of the authenticated user’s portfolios' })
  @ApiParam({ name: 'id', description: 'Portfolio UUID' })
  @ApiOkResponse({ description: 'Portfolio deleted' })
  @ApiNotFoundResponse({ description: 'Portfolio not found for the authenticated user' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.portfoliosService.remove(user.id, id, getAuditContext(req));
  }
}
