import { createHash } from 'node:crypto';

import { z } from 'zod';

import type { LLMStreamEvent } from './streaming';

import type { LLMCompletionRequest, LLMCompletionResponse, LLMProvider } from './index';
export interface LLMVersionManifest {
  readonly promptVersion: string;
  readonly contextVersion: string;
  readonly configurationVersion: string;
  readonly catalogVersion: string;
}
export function versionHash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
const Digest = z.string().regex(/^[a-f0-9]{64}$/);
const CatalogSchema = z
  .object({
    versions: z.array(z.object({ version: Digest, text: z.string().max(16000) }).strict()).max(100),
    active: z.record(Digest, Digest).refine((value) => Object.keys(value).length <= 100),
  })
  .strict();
export class VersionedLLMProvider implements LLMProvider {
  readonly name: string;
  private readonly catalog: z.infer<typeof CatalogSchema>;
  private readonly catalogVersion: string;
  constructor(
    private readonly provider: LLMProvider,
    rawCatalog = '{"versions":[],"active":{}}',
    private readonly configurationSeed = '',
    private readonly prepareContext: (request: LLMCompletionRequest) => LLMCompletionRequest = (
      request
    ) => request
  ) {
    this.name = provider.name;
    this.catalog = CatalogSchema.parse(JSON.parse(rawCatalog));
    const versions = new Map<string, string>();
    for (const entry of this.catalog.versions) {
      if (versions.has(entry.version) || versionHash(entry.text) !== entry.version)
        throw new Error('Invalid immutable prompt version');
      versions.set(entry.version, entry.text);
    }
    for (const target of Object.values(this.catalog.active))
      if (!versions.has(target)) throw new Error('Unknown active prompt version');
    this.catalogVersion = versionHash(
      JSON.stringify({
        versions: [...versions.entries()].sort(([a], [b]) => a.localeCompare(b)),
        active: Object.entries(this.catalog.active).sort(([a], [b]) => a.localeCompare(b)),
      })
    );
  }
  private prepare(request: LLMCompletionRequest): LLMCompletionRequest {
    const target = this.catalog.active[versionHash(request.systemPrompt ?? '')];
    const selected =
      target === undefined
        ? request.systemPrompt
        : this.catalog.versions.find((entry) => entry.version === target)?.text;
    const prepared = this.prepareContext({ ...request, systemPrompt: selected });
    const versions: LLMVersionManifest = {
      promptVersion: versionHash(prepared.systemPrompt ?? ''),
      contextVersion: versionHash(prepared.prompt),
      configurationVersion: versionHash(
        JSON.stringify([
          this.name,
          this.configurationSeed,
          prepared.config?.provider ?? null,
          prepared.config?.model ?? null,
          prepared.config?.temperature ?? null,
          prepared.config?.maxTokens ?? null,
          prepared.responseFormat ?? 'text',
          prepared.contextWindowTokens ?? 5000,
        ])
      ),
      catalogVersion: this.catalogVersion,
    };
    return { ...prepared, versions };
  }
  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const prepared = this.prepare(request);
    if (this.provider.complete === undefined)
      throw new Error('Versioned provider requires completion support');
    const result = await this.provider.complete(prepared);
    return { ...result, versions: prepared.versions };
  }
  stream(request: LLMCompletionRequest): AsyncIterable<LLMStreamEvent> {
    if (this.provider.stream === undefined) throw new Error('Streaming capability unavailable');
    return this.provider.stream(this.prepare(request));
  }
  async generate(prompt: string, config?: Parameters<LLMProvider['generate']>[1]): Promise<string> {
    return (await this.complete({ prompt, config })).content;
  }
}
