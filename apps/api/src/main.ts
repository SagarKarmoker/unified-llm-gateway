import './load-env';
import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { auth } from '@gateway/auth';
import { loadEnv } from '@gateway/config';
import { createLogger } from '@gateway/observability';
import { RedisTokenBucket } from '@gateway/ratelimit';
import { RedisConnection } from './redis';
import { toNodeHandler } from 'better-auth/node';
import express from 'express';
import type { RequestHandler } from 'express';
import { AppModule } from './app.module';
import { GatewayExceptionFilter } from './common/gateway-exception.filter';
import { httpObservability } from './observability/http-observability';
import { ipRateLimit, isLoopback } from './ratelimit/ip-rate-limit.middleware';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  const logger = createLogger(env.LOG_LEVEL);

  // Order matters: observe first (so throttled requests are logged and counted), then the
  // per-IP limit before body parsing/auth, so a flood costs a Redis call and nothing else.
  app.use(httpObservability(logger));
  const ipRedis = new RedisConnection(env.REDIS_URL);
  const ipLimiter = new RedisTokenBucket(ipRedis.client, (error: unknown) =>
    console.error('ip_rate_limit_redis_error', error),
  );
  app.use(
    ipRateLimit(
      ipLimiter,
      async () => ({
        rateLimitIpBurst: env.RATE_LIMIT_IP_BURST,
        rateLimitIpPerMinute: env.RATE_LIMIT_IP_PER_MINUTE,
      }),
      // Local smoke/load traffic comes from loopback; never bypass in production.
      {
        skip: (request) =>
          env.NODE_ENV !== 'production' && isLoopback(request.socket?.remoteAddress),
        trustForwardedHeaders: env.TRUST_PROXY_HEADERS,
      },
    ),
  );

  // Better Auth owns /api/auth/* and must see the raw request body.
  app.use('/api/auth', toNodeHandler(auth) as unknown as RequestHandler);
  // IPN handlers need the untouched body for signature verification.
  app.use('/payments/nowpayments/ipn', express.raw({ type: '*/*', limit: '1mb' }));
  app.use(express.json({ limit: '1mb' }));

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new GatewayExceptionFilter());
  app.enableCors({ origin: env.TRUSTED_ORIGINS.split(','), credentials: true });
  app.enableShutdownHooks();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Unified LLM Gateway')
    .setDescription('OpenAI-compatible LLM routing and prepaid credit billing')
    .setVersion('0.1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', description: 'Gateway API key' })
    .addCookieAuth('better-auth.session_token')
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swaggerConfig), {
    jsonDocumentUrl: 'openapi.json',
  });

  const closeRedis = () => {
    void ipRedis.onApplicationShutdown();
  };
  process.once('SIGTERM', closeRedis);
  process.once('SIGINT', closeRedis);

  await app.listen(env.PORT);
  console.log(`api listening on :${env.PORT} (docs at /docs)`);
}

void bootstrap();
