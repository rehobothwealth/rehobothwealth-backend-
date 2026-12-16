import { registerAs } from '@nestjs/config';

export const stellarConfig = registerAs('stellar', () => ({
  network: process.env.STELLAR_NETWORK ?? 'testnet',
  horizonUrl: process.env.STELLAR_HORIZON_URL as string,
  networkPassphrase: process.env.STELLAR_NETWORK_PASSPHRASE as string,
  sorobanRpcUrl: process.env.STELLAR_SOROBAN_RPC_URL || undefined,
}));
