import { Injectable, NotImplementedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class AiService {
  constructor(private readonly configService: ConfigService) {}

  getPublicConfiguration(): { enabled: boolean; provider: string; model: string | null } {
    return {
      enabled: this.configService.getOrThrow<boolean>('ai.enabled'),
      provider: this.configService.getOrThrow<string>('ai.provider'),
      model: this.configService.get<string>('ai.model') ?? null,
    };
  }

  // AI output must never trigger financial transactions without deterministic risk-policy
  // validation and explicit user authorization. Analysis features are not implemented in Phase 1.
  analyzePortfolio(): never {
    throw new NotImplementedException('AI portfolio analysis is not implemented in Phase 1');
  }
}
