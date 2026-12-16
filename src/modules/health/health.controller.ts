import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { HealthService } from './health.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Application and dependency health check',
    description: 'Verifies the API process, PostgreSQL connectivity and Redis connectivity.',
  })
  @ApiOkResponse({ description: 'All dependencies are healthy' })
  @ApiServiceUnavailableResponse({ description: 'One or more dependencies are unhealthy' })
  async check() {
    const result = await this.healthService.check();
    if (result.status !== 'ok') {
      throw new ServiceUnavailableException({
        message: 'One or more dependencies are unhealthy',
        checks: result.checks,
        info: result.info,
      });
    }
    return result;
  }
}
