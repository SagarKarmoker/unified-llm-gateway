import './load-env';
import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { auth } from '@gateway/auth';
import { loadEnv } from '@gateway/config';
import { createLogger } from '@gateway/observability';
import { toNodeHandler } from 'better-auth/node';
import express from 'express';
import type { RequestHandler } from 'express';
import { AppModule } from './app.module';
import { GatewayExceptionFilter } from './common/gateway-exception.filter';
import { httpObservability } from './observability/http-observability';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await NestFactory.create(AppModule, { bodyParser: false });

  // Better Auth owns /api/auth/* and must see the raw request body.
  app.use('/api/auth', toNodeHandler(auth) as unknown as RequestHandler);
  // IPN handlers need the untouched body for signature verification.
  app.use('/payments/nowpayments/ipn', express.raw({ type: '*/*', limit: '1mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(httpObservability(createLogger(env.LOG_LEVEL)));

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

  await app.listen(env.PORT);
  console.log(`api listening on :${env.PORT} (docs at /docs)`);
}

void bootstrap();
