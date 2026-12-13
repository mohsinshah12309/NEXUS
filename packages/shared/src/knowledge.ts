import { createHash } from 'node:crypto';

import { z } from 'zod';

import { redactSensitiveText } from './redaction';
export const KnowledgeInputSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
    expectedVersion: z.number().int().min(0),
    title: z.string().min(1).max(200),
    content: z.string().min(1).max(100000),
    source: z.string().min(1).max(500),
    resources: z
      .array(z.string().regex(/^[a-zA-Z0-9_.:/-]{1,100}$/))
      .min(1)
      .max(50),
  })
  .strict();
export interface KnowledgeChunk {
  id: string;
  text: string;
  embedding: number[];
  start: number;
  end: number;
}
export interface KnowledgeDocument {
  id: string;
  organizationId: string;
  version: number;
  title: string;
  source: string;
  resources: string[];
  contentHash: string;
  embeddingVersion: 'lexical-hash-v1';
  chunks: KnowledgeChunk[];
  updatedAt: string;
}
/** Local lexical feature hashing; no remote embedding service or semantic-model claim. */
export function embedKnowledge(text: string): number[] {
  const vector: number[] = Array.from({ length: 64 }, () => 0);
  for (const token of text.toLowerCase().match(/[a-z0-9_]+/g) ?? []) {
    const hash = createHash('sha256').update(token).digest();
    const index = hash.readUInt16BE(0) % 64;
    vector[index] = (vector[index] ?? 0) + ((hash[2] ?? 0) % 2 === 0 ? 1 : -1);
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return norm === 0 ? vector : vector.map((value) => value / norm);
}
export function prepareKnowledge(organizationId: string, raw: unknown): KnowledgeDocument {
  if (organizationId.trim().length === 0) throw new Error('Knowledge tenant required');
  const input = KnowledgeInputSchema.parse(raw),
    content = redactSensitiveText(input.content);
  const version = input.expectedVersion + 1,
    contentHash = createHash('sha256').update(content).digest('hex');
  const chunks: KnowledgeChunk[] = [];
  for (let start = 0; start < content.length; start += 900) {
    const end = Math.min(start + 1000, content.length),
      text = content.slice(start, end);
    chunks.push({
      id: createHash('sha256')
        .update(JSON.stringify([organizationId, input.id, version, contentHash, start]))
        .digest('hex'),
      text,
      embedding: embedKnowledge(text),
      start,
      end,
    });
    if (end === content.length) break;
  }
  return {
    id: input.id,
    organizationId,
    version,
    title: redactSensitiveText(input.title),
    source: redactSensitiveText(input.source),
    resources: [...new Set(input.resources)],
    contentHash,
    embeddingVersion: 'lexical-hash-v1',
    chunks,
    updatedAt: new Date().toISOString(),
  };
}
export interface KnowledgeQueryExecutor {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: unknown[]
  ): Promise<{ readonly rows: readonly T[] }>;
}
export interface KnowledgeMatch {
  title: string;
  path: string;
  summary: string;
  documentId: string;
  version: number;
  chunkId: string;
  contentHash: string;
  score: number;
}
export class PostgresKnowledgeStore {
  private ready: Promise<void> | undefined;
  constructor(private readonly pool: KnowledgeQueryExecutor) {}
  private async initialize(): Promise<void> {
    this.ready ??= this.pool
      .query(
        `CREATE TABLE IF NOT EXISTS knowledge_documents (organization_id text NOT NULL, id text NOT NULL, version integer NOT NULL, record jsonb NOT NULL, PRIMARY KEY(organization_id,id))`
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.ready = undefined;
        throw error;
      });
    await this.ready;
  }
  async ingest(organizationId: string, raw: unknown): Promise<KnowledgeDocument> {
    const input = KnowledgeInputSchema.parse(raw),
      document = prepareKnowledge(organizationId, input);
    await this.initialize();
    const result =
      input.expectedVersion === 0
        ? await this.pool.query(
            'INSERT INTO knowledge_documents (organization_id,id,version,record) VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING RETURNING id',
            [organizationId, input.id, document.version, JSON.stringify(document)]
          )
        : await this.pool.query(
            'UPDATE knowledge_documents SET version=$3,record=$4::jsonb WHERE organization_id=$1 AND id=$2 AND version=$5 RETURNING id',
            [
              organizationId,
              input.id,
              document.version,
              JSON.stringify(document),
              input.expectedVersion,
            ]
          );
    if (result.rows.length !== 1) throw new Error('Knowledge version conflict');
    return document;
  }
  async get(organizationId: string, id: string): Promise<KnowledgeDocument | undefined> {
    await this.initialize();
    const result = await this.pool.query<{ record: KnowledgeDocument }>(
      'SELECT record FROM knowledge_documents WHERE organization_id=$1 AND id=$2',
      [organizationId, id]
    );
    return result.rows[0]?.record;
  }
  async delete(organizationId: string, id: string, expectedVersion: number): Promise<void> {
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1)
      throw new Error('Invalid knowledge version');
    await this.initialize();
    const result = await this.pool.query(
      'DELETE FROM knowledge_documents WHERE organization_id=$1 AND id=$2 AND version=$3 RETURNING id',
      [organizationId, id, expectedVersion]
    );
    if (result.rows.length !== 1) throw new Error('Knowledge version conflict');
  }
  async search(
    organizationId: string,
    query: string,
    loadResources: () => Promise<readonly string[]>,
    limit = 5
  ): Promise<KnowledgeMatch[]> {
    if (
      organizationId.trim().length === 0 ||
      query.length < 2 ||
      query.length > 4000 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 20
    )
      throw new Error('Invalid retrieval request');
    await this.initialize();
    const resources = [...(await loadResources())];
    if (resources.length === 0) return [];
    const rows = await this.pool.query<{ record: KnowledgeDocument }>(
      `SELECT record FROM knowledge_documents WHERE organization_id=$1 AND record->'resources' <@ to_jsonb($2::text[]) ORDER BY id LIMIT 100`,
      [organizationId, resources]
    );
    const queryVector = embedKnowledge(query);
    const candidates = rows.rows
      .flatMap(({ record }) =>
        record.chunks.map((chunk) => ({
          title: record.title,
          path: record.source,
          summary: chunk.text,
          documentId: record.id,
          version: record.version,
          chunkId: chunk.id,
          contentHash: record.contentHash,
          score: chunk.embedding.reduce(
            (sum, value, index) => sum + value * (queryVector[index] ?? 0),
            0
          ),
        }))
      )
      .filter((match) => match.score > 0)
      .sort((a, b) => b.score - a.score || a.chunkId.localeCompare(b.chunkId))
      .slice(0, limit);
    // Re-read current document ACL/version and current agent grants before assembling context.
    const currentResources = [...(await loadResources())];
    if (currentResources.length === 0 || candidates.length === 0) return [];
    const current = await this.pool.query<{ id: string; version: number }>(
      `SELECT id,version FROM knowledge_documents WHERE organization_id=$1 AND id=ANY($2::text[]) AND record->'resources' <@ to_jsonb($3::text[])`,
      [organizationId, candidates.map((match) => match.documentId), currentResources]
    );
    return candidates.filter((match) =>
      current.rows.some((row) => row.id === match.documentId && row.version === match.version)
    );
  }
}
