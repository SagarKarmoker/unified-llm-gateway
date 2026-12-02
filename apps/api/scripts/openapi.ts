/**
 * Generates the committed OpenAPI contract without listening on a port.
 * Run via `pnpm openapi` (SWC register is required for decorator metadata).
 */
import '../src/load-env';
import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '../src/app.module';

async function main(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false, logger: false });
  await app.init();

  const config = new DocumentBuilder()
    .setTitle('Unified LLM Gateway')
    .setDescription('OpenAI-compatible LLM routing and prepaid credit billing')
    .setVersion('0.1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', description: 'Gateway API key' })
    .addCookieAuth('better-auth.session_token')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  const target = resolve(process.cwd(), '../../docs/requirements/contracts/openapi.json');
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`);
  console.log(`openapi written to ${target}`);

  await app.close();
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
