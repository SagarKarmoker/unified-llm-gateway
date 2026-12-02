import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength, registerDecorator, type ValidationOptions } from 'class-validator';

/**
 * `input` accepts the OpenAI string-or-array form. A plain `@IsString()` + `@IsArray()` pair
 * cannot express the union (class-validator runs every decorator on the property), and two
 * `@ValidateIf` predicates would cancel each other out, so the union is one validator.
 */
const MAX_INPUTS = 2_048;
const MAX_INPUT_LENGTH = 1_000_000;

export function IsEmbeddingInput(options?: ValidationOptions) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'isEmbeddingInput',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value === 'string') return isAcceptableText(value);
          if (!Array.isArray(value)) return false;
          return (
            value.length > 0 &&
            value.length <= MAX_INPUTS &&
            value.every((item) => typeof item === 'string' && isAcceptableText(item))
          );
        },
        defaultMessage(): string {
          return `${propertyName} must be a non-empty string or a non-empty array of strings`;
        },
      },
    });
  };
}

function isAcceptableText(value: string): boolean {
  return value.length > 0 && value.length <= MAX_INPUT_LENGTH;
}

export class EmbeddingsDto {
  @ApiProperty({ example: 'mock/embed' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  model!: string;

  @ApiProperty({
    description: 'Text to embed: a single string or up to 2048 strings',
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
  })
  @IsEmbeddingInput()
  input!: string | string[];
}
