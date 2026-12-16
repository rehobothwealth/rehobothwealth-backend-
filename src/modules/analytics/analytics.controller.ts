import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/interfaces/app-request.interface';
import { AnalyticsService } from './analytics.service';

@ApiTags('analytics')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('overview')
  @ApiOperation({
    summary: 'Get lifecycle analytics for the authenticated user',
    description:
      'Aggregates persisted deposits, withdrawals, and transaction intents. Confirmed net units are reported per asset without price conversion.',
  })
  @ApiOkResponse({ description: 'User lifecycle overview and confirmed net units' })
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getOverview(user.id);
  }

  @Get('portfolios/:portfolioId')
  @ApiOperation({
    summary: 'Get lifecycle analytics for one owned portfolio',
    description:
      'Aggregates deposits and withdrawals linked to the portfolio’s vaults. Confirmed net units are reported per asset without price conversion.',
  })
  @ApiParam({ name: 'portfolioId', description: 'Portfolio UUID' })
  @ApiOkResponse({ description: 'Portfolio analytics summary' })
  @ApiNotFoundResponse({ description: 'Portfolio not found for the authenticated user' })
  portfolio(
    @CurrentUser() user: AuthenticatedUser,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
  ) {
    return this.analyticsService.getPortfolioSummary(user.id, portfolioId);
  }
}
