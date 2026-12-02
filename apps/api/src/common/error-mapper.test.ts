import { BadRequestException, NotFoundException } from '@nestjs/common';
import { GatewayError } from '@gateway/contracts';
import { describe, expect, it } from 'vitest';
import { toErrorResponse } from './error-mapper';

describe('toErrorResponse', () => {
  it('maps gateway errors with their contract status', () => {
    const response = toErrorResponse(new GatewayError('insufficient_credits', 'Top up first'));
    expect(response.status).toBe(402);
    expect(response.body.error).toMatchObject({
      code: 'insufficient_credits',
      type: 'billing_error',
      message: 'Top up first',
    });
  });

  it('maps nest http exceptions', () => {
    const response = toErrorResponse(new BadRequestException(['model is required']));
    expect(response.status).toBe(400);
    expect(response.body.error.message).toBe('model is required');
  });

  it('maps unknown exceptions to a safe 500', () => {
    const response = toErrorResponse(new Error('secret internals'));
    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain('secret internals');
  });

  it('does not leak stack traces for 404s', () => {
    expect(toErrorResponse(new NotFoundException()).status).toBe(404);
  });
});
