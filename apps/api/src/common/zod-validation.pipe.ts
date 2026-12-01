/**
 * @nexus/api - NestJS Zod Validation Pipe
 * Phase 7: Zod Validation Contracts Package
 */

import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';
import type { ZodTypeAny, z } from 'zod';

import { safeParseContract } from '@nexus/contracts';

@Injectable()
export class ZodValidationPipe<TSchema extends ZodTypeAny> implements PipeTransform<
  unknown,
  z.infer<TSchema>
> {
  constructor(private readonly schema: TSchema) {}

  transform(value: unknown): z.infer<TSchema> {
    const result = safeParseContract(this.schema, value);
    if (!result.ok) {
      throw new BadRequestException(result.error);
    }
    return result.data;
  }
}
