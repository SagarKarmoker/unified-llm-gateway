/**
 * Generates the committed OpenAPI contract without listening on a port.
 * Run via `pnpm openapi` (SWC register is required for decorator metadata).
 */
import '../src/load-env';
import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '../src/app.module';
import { buildSwaggerConfig } from '../src/swagger';

async function main(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false, logger: false });
  await app.init();

  const config = buildSwaggerConfig();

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
