import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class UpsertProviderDto {
  @ApiProperty({ example: 'mock' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[a-z0-9][a-z0-9-]*$/)
  id!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: ['mock', 'openai', 'anthropic', 'google'] })
  @IsIn(['mock', 'openai', 'anthropic', 'google'])
  adapter!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  baseUrl?: string;

  @ApiPropertyOptional({ description: 'Env var name holding the credential; never the secret' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  credentialsEnv?: string;

  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  priority?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateProviderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  priority?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class CreateModelDto {
  @ApiProperty({ example: 'mock/echo' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  id!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  contextWindow?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class CreateRouteDto {
  @ApiProperty({ example: 'mock' })
  @IsString()
  @MinLength(1)
  providerId!: string;

  @ApiProperty({ example: 'echo' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  providerModel!: string;

  @ApiPropertyOptional({ default: 100, description: 'Lower value is tried first' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  priority?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateModelDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  contextWindow?: number;
}

export class CreatePricingRuleDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  modelId!: string;

  @ApiProperty({ default: 1000, description: 'Platform margin in basis points' })
  @IsInt()
  @Min(0)
  @Max(10_000)
  marginBps!: number;

  @ApiProperty({ description: 'Provider cost in micro-USD per 1k prompt tokens', example: '1000' })
  @IsString()
  @Matches(/^\d+$/)
  costPromptMicroPer1k!: string;

  @ApiProperty({ description: 'Provider cost in micro-USD per 1k completion tokens', example: '2000' })
  @IsString()
  @Matches(/^\d+$/)
  costCompletionMicroPer1k!: string;
}

export class AdjustmentDto {
  @ApiProperty({ description: 'Signed micro-USD; positive credits, negative debits', example: '5000000' })
  @IsString()
  @Matches(/^-?\d+$/)
  amountMicro!: string;

  @ApiProperty({ example: 'Goodwill credit for incident 2026-12-02' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({ description: 'Idempotency key; generated when omitted' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  ref?: string;
}

export class SettingsPatchDto {
  @ApiPropertyOptional({ description: 'Default margin in basis points (0-10000)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  marginBps?: number;

  @ApiPropertyOptional({ description: 'Token bucket size per API key' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  rateLimitBurst?: number;

  @ApiPropertyOptional({ description: 'Sustained requests per minute per API key' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  rateLimitPerMinute?: number;

  @ApiPropertyOptional({ description: 'Token bucket size per client IP (pre-auth)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  rateLimitIpBurst?: number;

  @ApiPropertyOptional({ description: 'Sustained requests per minute per client IP (pre-auth)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  rateLimitIpPerMinute?: number;

  @ApiPropertyOptional({ description: 'Token bucket size for the session-authenticated admin surface' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  rateLimitAdminBurst?: number;

  @ApiPropertyOptional({ description: 'Sustained requests per minute for the admin surface' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  rateLimitAdminPerMinute?: number;

  @ApiPropertyOptional({ description: 'Token bucket size for the NowPayments IPN endpoint per client IP' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  rateLimitIpnBurst?: number;

  @ApiPropertyOptional({ description: 'Sustained IPN callbacks per minute per client IP' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  rateLimitIpnPerMinute?: number;

  @ApiPropertyOptional({
    description: 'Reject signed IPN events older than this many seconds (0 disables the check)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(86_400)
  ipnMaxAgeSeconds?: number;

  @ApiPropertyOptional({ description: 'Minimum top-up in micro-USD' })
  @IsOptional()
  @Matches(/^\d+$/)
  minTopupMicro?: string;
}

export class ReapHoldsDto {
  @ApiPropertyOptional({ default: 15, maximum: 35791, description: '>= 1, at most ~24 days' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(35_791)
  olderThanMinutes?: number;
}


export class ListUsersQueryDto {
  @ApiPropertyOptional({ description: 'Match name or email (case-insensitive)' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  query?: string;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class UpdateUserDto {
  @ApiPropertyOptional({ enum: ['user', 'admin'] })
  @IsOptional()
  @IsIn(['user', 'admin'])
  role?: 'user' | 'admin';

  @ApiPropertyOptional({ description: 'Disable or re-enable console and API access' })
  @IsOptional()
  @IsBoolean()
  disabled?: boolean;

  @ApiPropertyOptional({ description: 'Shown to the operator in the audit log', maximum: 280 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(280)
  reason?: string;
}
