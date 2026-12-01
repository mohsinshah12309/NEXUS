/**
 * @nexus/contracts - Zod Validation Middleware & Tool Boundary Helpers
 * Phase 7: Zod Validation Contracts Package
 */

import { type ZodError, type ZodTypeAny, type z } from 'zod';

import type { ApiErrorResponseDTO, ZodValidationIssueDTO } from './schemas';

export type ContractValidationResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: ApiErrorResponseDTO };

export interface RequestLike {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

export interface ResponseLike {
  status(code: number): ResponseLike;
  json(payload: unknown): unknown;
}

export type NextFunctionLike = (err?: unknown) => void;

export type RequestValidationTarget = 'body' | 'query' | 'params';

/**
 * Format a ZodError into concise, client-safe issue descriptors.
 */
export function formatZodError(error: ZodError): readonly ZodValidationIssueDTO[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : '<root>',
    message: issue.message,
    code: issue.code,
  }));
}

/**
 * Build the standard NEXUS API 400 validation error envelope.
 */
export function buildValidationErrorPayload(
  error: ZodError,
  message = 'Validation failed',
  code = 'VALIDATION_ERROR'
): ApiErrorResponseDTO {
  return {
    status: 'error',
    message,
    code,
    details: formatZodError(error),
  };
}

/**
 * Safely parse any payload against a Zod contract without throwing.
 */
export function safeParseContract<TSchema extends ZodTypeAny>(
  schema: TSchema,
  payload: unknown,
  errorMessage = 'Validation failed',
  errorCode = 'VALIDATION_ERROR'
): ContractValidationResult<z.infer<TSchema>> {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    return {
      ok: false,
      error: buildValidationErrorPayload(parsed.error, errorMessage, errorCode),
    };
  }

  return {
    ok: true,
    data: parsed.data as z.infer<TSchema>,
  };
}

/**
 * Validate tool input payloads using `.safeParse()` before tool execution.
 */
export function validateToolInput<TSchema extends ZodTypeAny>(
  toolName: string,
  schema: TSchema,
  input: unknown
): ContractValidationResult<z.infer<TSchema>> {
  return safeParseContract(
    schema,
    input,
    `Invalid input for tool "${toolName}"`,
    'TOOL_INPUT_VALIDATION_ERROR'
  );
}

/**
 * Validate tool output payloads using `.safeParse()` before returning results to agents.
 */
export function validateToolOutput<TSchema extends ZodTypeAny>(
  toolName: string,
  schema: TSchema,
  output: unknown
): ContractValidationResult<z.infer<TSchema>> {
  return safeParseContract(
    schema,
    output,
    `Invalid output from tool "${toolName}"`,
    'TOOL_OUTPUT_VALIDATION_ERROR'
  );
}

export interface ToolBoundaryValidator<
  TInputSchema extends ZodTypeAny,
  TOutputSchema extends ZodTypeAny,
> {
  parseInput(input: unknown): ContractValidationResult<z.infer<TInputSchema>>;
  parseOutput(output: unknown): ContractValidationResult<z.infer<TOutputSchema>>;
}

/**
 * Create a reusable input/output `.safeParse()` validator pair for a registered tool.
 */
export function createToolValidator<
  TInputSchema extends ZodTypeAny,
  TOutputSchema extends ZodTypeAny,
>(
  toolName: string,
  inputSchema: TInputSchema,
  outputSchema: TOutputSchema
): ToolBoundaryValidator<TInputSchema, TOutputSchema> {
  return {
    parseInput: (input: unknown): ContractValidationResult<z.infer<TInputSchema>> =>
      validateToolInput(toolName, inputSchema, input),
    parseOutput: (output: unknown): ContractValidationResult<z.infer<TOutputSchema>> =>
      validateToolOutput(toolName, outputSchema, output),
  };
}

/**
 * Express/NestJS-compatible request validation middleware helper.
 * Responds with HTTP 400 and structured Zod error details when validation fails.
 */
export function validateRequest<TSchema extends ZodTypeAny>(
  schema: TSchema,
  target: RequestValidationTarget = 'body'
): (req: RequestLike, res: ResponseLike, next: NextFunctionLike) => void {
  return (req: RequestLike, res: ResponseLike, next: NextFunctionLike): void => {
    const rawValue = req[target];
    const result = safeParseContract(schema, rawValue);

    if (!result.ok) {
      res.status(400).json(result.error);
      return;
    }

    req[target] = result.data;
    next();
  };
}
