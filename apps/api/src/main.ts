import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { config as loadDotenv } from 'dotenv';
import { loadEnv } from '@gateway/config';
import { AppModule } from './app.module';
import { GatewayExceptionFilter } from './common/gateway-exception.filter';

// Local/dev convenience only: production supplies real environment variables.
loadDotenv({ path: ['.env', '../../.env'] });

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new GatewayExceptionFilter());
  app.enableShutdownHooks();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Unified LLM Gateway')
    .setDescription('OpenAI-compatible LLM routing and prepaid credit billing')
    .setVersion('0.0.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', description: 'Gateway API key' })
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swaggerConfig), {
    jsonDocumentUrl: 'openapi.json',
  });

  await app.listen(env.PORT);
  // eslint-disable-next-line no-console
  console.log(`api listening on :${env.PORT} (docs at /docs)`);
}

void bootstrap();
