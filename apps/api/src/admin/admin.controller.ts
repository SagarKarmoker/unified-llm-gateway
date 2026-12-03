import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard, type AdminContext } from './admin.guard';
import {
  AdjustmentDto,
  CreateModelDto,
  CreatePricingRuleDto,
  CreateRouteDto,
  UpdateModelDto,
  SettingsPatchDto,
  UpdateProviderDto,
  UpsertProviderDto,
  ReapHoldsDto,
  ListUsersQueryDto,
  UpdateUserDto,
} from './admin.dto';
import { AdminService } from './admin.service';
import { RateLimitBucket, RateLimitGuard } from '../ratelimit/rate-limit.guard';
import { HoldReaper } from '@gateway/ops';
import { ReconciliationService } from '@gateway/ops';
import { ProviderReconciliationService } from '@gateway/ops';
import { SettingsService } from './settings.service';
import type { LlmProvider } from '@gateway/providers';
import { ProviderRegistryHolder } from '../providers/catalog-loader';
import { PROVIDER_REGISTRY } from '../tokens';
import { getFullOpenApiDocument } from '../swagger';

/** One slow provider must not hang the admin page, so probes are capped. */
export const HEALTH_TIMEOUT_MS = 500;

export interface ProviderHealthRow {
  id: string;
  models: number;
  healthy: boolean;
  checkedAt: string;
  detail?: string;
}

interface HealthSnapshot {
  healthy: boolean;
  checkedAt: string;
  detail?: string;
}

/**
 * TD-20: every admin surface — including ledger inspection and compensating adjustments — is
 * throttled on a dedicated per-user bucket after the session/role check, so a leaked admin cookie
 * cannot be used to hammer the money path. Limits are admin-editable (`rateLimitAdmin*`).
 */
@ApiTags('admin')
@ApiCookieAuth('cookie')
@UseGuards(AdminGuard, RateLimitGuard)
@RateLimitBucket('admin')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly reaper: HoldReaper,
    private readonly reconciliation: ReconciliationService,
    private readonly settings: SettingsService,
    private readonly providerReconciliation: ProviderReconciliationService,
    @Inject(PROVIDER_REGISTRY) private readonly registry: ProviderRegistryHolder,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: 'Platform counters' })
  overview() {
    return this.admin.overview();
  }

  @Get('providers')
  @ApiOperation({ summary: 'List providers (credentials are referenced by env var, never stored)' })
  providers() {
    return this.admin.listProviders();
  }

  @Get('providers/health')
  @ApiOperation({ summary: 'Live provider health, one 500 ms probe per registered provider' })
  async providerHealth(): Promise<{ data: ProviderHealthRow[] }> {
    const counts = new Map<string, number>();
    for (const { providerId } of this.registry.listModels()) {
      counts.set(providerId, (counts.get(providerId) ?? 0) + 1);
    }

    const data = await Promise.all(
      this.registry.list().map(async (provider) => ({
        id: provider.id,
        models: counts.get(provider.id) ?? 0,
        ...(await this.healthWithin(provider, HEALTH_TIMEOUT_MS)),
      })),
    );

    return { data };
  }

  /**
   * Resolves to a degraded row instead of throwing: the endpoint reports what it could measure.
   * `clearTimeout` keeps a fast probe from holding the process open in tests.
   */
  private async healthWithin(provider: LlmProvider, timeoutMs: number): Promise<HealthSnapshot> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const health = await Promise.race([
        provider.health(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`health check timed out after ${timeoutMs} ms`)),
            timeoutMs,
          );
        }),
      ]);
      return {
        healthy: health.healthy,
        checkedAt: health.checkedAt,
        ...(health.detail ? { detail: health.detail } : {}),
      };
    } catch (cause) {
      return {
        healthy: false,
        checkedAt: new Date().toISOString(),
        detail: cause instanceof Error ? cause.message : 'health check failed',
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  @Post('providers')
  @ApiOperation({ summary: 'Register a provider' })
  createProvider(@Body() body: UpsertProviderDto) {
    return this.admin.createProvider(body);
  }

  @Patch('providers/:id')
  @ApiOperation({ summary: 'Enable/disable or reprioritise a provider' })
  updateProvider(@Param('id') id: string, @Body() body: UpdateProviderDto) {
    return this.admin.updateProvider(id, body);
  }

  @Get('models')
  @ApiOperation({ summary: 'List model aliases' })
  models() {
    return this.admin.listModels();
  }

  @Post('models')
  @ApiOperation({ summary: 'Alias a provider model' })
  createModel(@Body() body: CreateModelDto) {
    return this.admin.createModel(body);
  }

  @Post('models/:id/routes')
  @ApiOperation({ summary: 'Bind an alias to a provider (lowest priority is tried first)' })
  addRoute(@Param('id') id: string, @Body() body: CreateRouteDto) {
    return this.admin.addRoute(id, body);
  }

  @Delete('models/:id/routes/:providerId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a provider binding from an alias' })
  async removeRoute(@Param('id') id: string, @Param('providerId') providerId: string): Promise<void> {
    await this.admin.removeRoute(id, providerId);
  }

  @Patch('models/:id')
  @ApiOperation({ summary: 'Enable/disable an alias or change its upstream id' })
  updateModel(@Param('id') id: string, @Body() body: UpdateModelDto) {
    return this.admin.updateModel(id, body);
  }

  @Get('models/:id/pricing')
  @ApiOperation({ summary: 'Pricing history for a model (append-only)' })
  pricing(@Param('id') id: string) {
    return this.admin.listPricing(id);
  }

  @Post('pricing')
  @ApiOperation({ summary: 'Append a pricing rule' })
  createPricing(@Req() request: AdminContext, @Body() body: CreatePricingRuleDto) {
    return this.admin.createPricingRule(request.user.id, body);
  }

  @Post('holds/reap')
  @ApiOperation({ summary: 'Release holds older than the threshold (default 15 minutes)' })
  reap(@Body() body: ReapHoldsDto) {
    const minutes = Math.min(body?.olderThanMinutes ?? 15, 35_791);
    return this.reaper.reap(minutes * 60_000);
  }

  @Post('registry/reload')
  @ApiOperation({ summary: 'Reload the provider/model catalog into the routing registry' })
  reloadRegistry() {
    return this.registry.reload();
  }

  @Get('settings')
  @ApiOperation({ summary: 'Platform settings (margin, rate limits, minimum top-up)' })
  getSettings() {
    return this.settings.get();
  }

  @Put('settings')
  @ApiOperation({ summary: 'Update platform settings; takes effect without a restart' })
  updateSettings(@Req() request: AdminContext, @Body() body: SettingsPatchDto) {
    return this.settings.update(body, request.user.id);
  }

  @Get('contract')
  @ApiOperation({
    summary: 'Complete OpenAPI document',
    description:
      'The unfiltered contract, including operator and infrastructure paths. `/docs` and `/openapi.json` serve the customer-facing subset only.',
  })
  contract() {
    return getFullOpenApiDocument();
  }

  @Get('reconciliation')
  @ApiOperation({ summary: 'Run the internal money-path consistency check' })
  reconcile() {
    return this.reconciliation.run();
  }

  @Get('reconciliation/provider')
  @ApiOperation({ summary: 'Read-only comparison of stored events against provider status' })
  reconcileProvider() {
    return this.providerReconciliation.run();
  }

  @Get('users')
  @ApiOperation({ summary: 'Platform users with balance, activity and access state' })
  users(@Query() query: ListUsersQueryDto) {
    return this.admin.listUsers(query);
  }

  @Get('users/:id')
  @ApiOperation({ summary: 'One user with sessions, keys and recent usage' })
  user(@Param('id') id: string) {
    return this.admin.userDetail(id);
  }

  @Patch('users/:id')
  @ApiOperation({ summary: 'Change a user role or disable/re-enable access' })
  updateUser(
    @Req() request: AdminContext,
    @Param('id') id: string,
    @Body() body: UpdateUserDto,
  ) {
    return this.admin.updateUser(request.user.id, id, body);
  }

  @Post('users/:id/sessions/revoke')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign a user out everywhere (cookies only; API keys unaffected)' })
  revokeSessions(@Req() request: AdminContext, @Param('id') id: string) {
    return this.admin.revokeUserSessions(request.user.id, id);
  }

  @Get('users/:id/ledger')
  @ApiOperation({ summary: 'Balance, recent entries and holds for a user' })
  ledger(@Param('id') id: string) {
    return this.admin.userLedger(id);
  }

  @Post('users/:id/adjustments')
  @ApiOperation({ summary: 'Compensating credit or debit with an audit row' })
  adjust(@Req() request: AdminContext, @Param('id') id: string, @Body() body: AdjustmentDto) {
    return this.admin.adjust(request.user.id, id, body);
  }
}
