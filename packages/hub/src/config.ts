import os from 'node:os';
import path from 'node:path';

export interface HubConfig {
  homeDir: string;
  port: number;
  maxBatches: number;
  noClipboard: boolean;
}

function parsePositiveInt(raw: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > max) {
    return fallback;
  }
  return parsed;
}

export function resolveHubConfig(overrides: Partial<HubConfig> = {}): HubConfig {
  const envHome = process.env.POINT2AI_HOME?.trim();
  const homeDir =
    overrides.homeDir ??
    (envHome && envHome.length > 0 ? path.resolve(envHome) : path.join(os.homedir(), '.point2ai'));

  const port =
    overrides.port !== undefined
      ? overrides.port
      : parsePositiveInt(process.env.POINT2AI_PORT, 4242, 65535);

  const maxBatches =
    overrides.maxBatches !== undefined
      ? overrides.maxBatches
      : parsePositiveInt(process.env.POINT2AI_MAX_BATCHES, 50);

  const noClipboard =
    overrides.noClipboard !== undefined
      ? overrides.noClipboard
      : process.env.POINT2AI_NO_CLIPBOARD === '1';

  return {
    homeDir,
    port,
    maxBatches,
    noClipboard,
  };
}
