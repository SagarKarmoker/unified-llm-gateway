export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface Balance {
  availableMicro: string;
  reservedMicro: string;
  availableUsd: string;
}

export interface Me {
  user: SessionUser;
  balance: Balance;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface UsageTotals {
  requests: number;
  costUsd: string;
  chargedUsd: string;
}

export interface UsageRow {
  id: string;
  requestId: string;
  model: string;
  provider: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: string;
  chargedUsd: string;
  createdAt: string;
}

export interface Usage {
  totals: UsageTotals;
  data: UsageRow[];
  /** Absent on older API builds; the pager then stays hidden. */
  page?: UsagePage;
}

export interface UsagePage {
  limit: number;
  offset: number;
  total: number;
}

export interface DailyUsagePoint {
  day: string;
  requests: number;
  chargedUsd: string;
}

export interface DailyUsage {
  data: DailyUsagePoint[];
}

export interface InvoiceRecord {
  id: string;
  status: string;
  amountMicro: string;
  amountUsd: string;
  provider: string;
  externalId: string | null;
  createdAt: string;
}

export interface ProviderHealthRow {
  id: string;
  models: number;
  healthy: boolean;
  checkedAt: string;
  detail?: string;
}

export interface ProviderRecord {
  id: string;
  name: string;
  adapter: string;
  baseUrl: string | null;
  credentialsEnv: string | null;
  enabled: boolean;
  priority: number;
}

export interface ModelRecord {
  id: string;
  enabled: boolean;
  contextWindow: number | null;
  routes: { providerId: string; providerModel: string; priority: number; enabled: boolean }[];
}

export interface PricingRule {
  id: string;
  modelId: string;
  marginBps: number;
  costPromptMicroPer1k: string;
  costCompletionMicroPer1k: string;
  effectiveFrom: string;
}

export interface PublicModelPricing {
  marginBps: number;
  promptUsdPer1M: string;
  completionUsdPer1M: string;
}

export interface PublicModel {
  id: string;
  provider: { id: string; name: string };
  contextWindow: number | null;
  routes: number;
  pricing: PublicModelPricing | null;
}
