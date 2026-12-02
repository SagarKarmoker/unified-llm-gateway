import { Body, Controller, Headers, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import type { Request } from 'express';
import { SessionGuard, type SessionContext } from '../auth/session.guard';
import { PAYMENT_PROVIDER, PAYMENT_SERVICE } from '../tokens';
import type { PaymentProviderPort } from '@gateway/payments';
import type { PaymentService } from './payments.service';

class CreateIntentDto {
  @IsString()
  @Matches(/^\d+(\.\d{1,6})?$/)
  amountUsd!: string;
}

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    @Inject(PAYMENT_SERVICE) private readonly payments: PaymentService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderPort,
  ) {}

  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  @Post('intents')
  @ApiOperation({ summary: 'Create a crypto top-up invoice for the current user' })
  createIntent(@Req() request: SessionContext, @Body() body: CreateIntentDto) {
    return this.payments.createIntent(request.user.id, body.amountUsd);
  }

  @Post('nowpayments/ipn')
  @HttpCode(200)
  @ApiOperation({ summary: 'NowPayments IPN callback (signature verified over the raw body)' })
  async ipn(
    @Req() request: Request,
    @Headers('x-nowpayments-sig') signature?: string,
  ): Promise<{ ok: true } & Record<string, unknown>> {
    const rawBody = Buffer.isBuffer(request.body)
      ? request.body
      : Buffer.from(typeof request.body === 'string' ? request.body : JSON.stringify(request.body));
    const result = await this.payments.handleIpn(rawBody, signature);
    return { ok: true, provider: this.provider.id, ...result };
  }
}
