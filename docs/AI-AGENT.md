# AI Agent

## Phase 1 scope

The `src/ai` module is a foundation only:

- `AiProvider` interface defines the provider boundary.
- `AiService.getPublicConfiguration()` exposes enabled/provider/model without ever returning API keys.
- `AiService.analyzePortfolio()` throws `NotImplementedException`.
- Configuration is validated by env vars: `AI_ENABLED`, `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`,
  `AI_BASE_URL`. AI is disabled by default (`AI_ENABLED=false`, `AI_PROVIDER=none`).

## Non-negotiable safety rules

1. An AI model must never execute financial transactions directly.
2. Any AI-proposed action must pass deterministic risk policy validation (`src/risk`).
3. Execution requires explicit user authorization.
4. API keys stay server-side and are never returned by API responses or written to logs.

## Planned phases

- Provider adapters (OpenAI/Anthropic or self-hosted) behind `AiProvider`
- Agent orchestration, tools, prompt templates, and memory (Redis-backed)
- Portfolio intelligence, market analysis, yield optimization
- Decision validation pipeline combining the deterministic risk engine (`src/risk`, implemented) +
  explicit user confirmation (`confirm: true`); wiring AI proposals into that pipeline is not implemented
