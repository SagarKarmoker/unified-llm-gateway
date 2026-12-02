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
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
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
} from './admin.dto';
import { AdminService } from './admin.service';
import { HoldReaper } from '@gateway/ops';
import { ReconciliationService } from '@gateway/ops';
import { ProviderReconciliationService } from '@gateway/ops';
import { SettingsService } from './settings.service';
import { ProviderRegistryHolder } from '../providers/catalog-loader';
import { PROVIDER_REGISTRY } from '../tokens';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(AdminGuard)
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
  reap(@Body() body: { olderThanMinutes?: number }) {
    const threshold = body?.olderThanMinutes ?? 15;
    return this.reaper.reap(threshold * 60_000);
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
