/**
 * @nexus/shared - MongoDB Collection Registry & Indexes
 * Phase 3: MongoDB Atlas M0 Cluster Setup
 *
 * Defines the core `nexus` collections and compound indexes for
 * multi-tenant isolation and query performance.
 */

import { type Connection, type IndexDefinition, type IndexOptions, Schema } from 'mongoose';

export const NEXUS_COLLECTIONS = [
  'organizations',
  'users',
  'agents',
  'workflows',
  'executions',
  'execution_steps',
  'audit_logs',
  'evaluation_runs',
  'idempotency_keys',
] as const;

export type NexusCollectionName = (typeof NEXUS_COLLECTIONS)[number];

export interface CollectionIndexSpec {
  readonly keys: IndexDefinition;
  readonly options?: IndexOptions | undefined;
}

export const NEXUS_COLLECTION_INDEXES: Readonly<
  Record<NexusCollectionName, readonly CollectionIndexSpec[]>
> = {
  organizations: [{ keys: { slug: 1 }, options: { unique: true, name: 'idx_org_slug_unique' } }],
  users: [
    {
      keys: { organizationId: 1, email: 1 },
      options: { unique: true, name: 'idx_user_org_email_unique' },
    },
  ],
  agents: [
    { keys: { organizationId: 1, status: 1 }, options: { name: 'idx_agent_org_status' } },
    {
      keys: { organizationId: 1, name: 1 },
      options: { unique: true, name: 'idx_agent_org_name_unique' },
    },
  ],
  workflows: [{ keys: { organizationId: 1, name: 1 }, options: { name: 'idx_workflow_org_name' } }],
  executions: [
    {
      keys: { organizationId: 1, status: 1, createdAt: -1 },
      options: { name: 'idx_exec_org_status_created' },
    },
  ],
  execution_steps: [
    { keys: { executionId: 1, stepName: 1 }, options: { name: 'idx_step_exec_name' } },
    {
      keys: { organizationId: 1, executionId: 1, stepName: 1 },
      options: { name: 'idx_step_org_exec_name' },
    },
  ],
  audit_logs: [
    { keys: { organizationId: 1, createdAt: -1 }, options: { name: 'idx_audit_org_created' } },
  ],
  evaluation_runs: [
    {
      keys: { organizationId: 1, agentVersionId: 1, createdAt: -1 },
      options: { name: 'idx_eval_org_agent_created' },
    },
  ],
  idempotency_keys: [
    {
      keys: { partitionKey: 1 },
      options: { unique: true, name: 'idx_idem_partition_unique' },
    },
    {
      keys: { organizationId: 1, expiresAt: 1 },
      options: { name: 'idx_idem_org_expires' },
    },
    {
      keys: { expiresAt: 1 },
      options: { expireAfterSeconds: 0, name: 'idx_idem_ttl' },
    },
  ],
};

function createBaseSchema(
  collectionName: NexusCollectionName,
  indexes: readonly CollectionIndexSpec[]
): Schema {
  const schema = new Schema(
    {
      organizationId: { type: String, required: collectionName !== 'organizations' },
    },
    {
      collection: collectionName,
      strict: false,
      timestamps: true,
    }
  );

  for (const indexSpec of indexes) {
    schema.index(indexSpec.keys, indexSpec.options);
  }

  return schema;
}

/**
 * Ensure all 8 Phase 3 collections and their compound indexes exist in the target database.
 */
export async function ensureNexusCollections(
  connection: Connection
): Promise<readonly NexusCollectionName[]> {
  if (connection.readyState !== 1 || connection.db === undefined) {
    throw new Error('Cannot ensure MongoDB collections without an active database connection.');
  }

  const existing = await connection.db.listCollections({}, { nameOnly: true }).toArray();
  const existingNames = new Set(existing.map((col) => col.name));

  for (const collectionName of NEXUS_COLLECTIONS) {
    if (!existingNames.has(collectionName)) {
      await connection.db.createCollection(collectionName);
    }

    const existingModel = connection.models[collectionName];
    const model =
      existingModel ??
      connection.model(
        collectionName,
        createBaseSchema(collectionName, NEXUS_COLLECTION_INDEXES[collectionName])
      );

    await model.createIndexes();
  }

  return NEXUS_COLLECTIONS;
}

/**
 * Scope a MongoDB filter object automatically to a single organizationId tenant.
 */
export function withTenantFilter<TFilter extends Record<string, unknown>>(
  organizationId: string,
  filter?: TFilter
): Omit<TFilter, 'organizationId'> & { readonly organizationId: string } {
  const trimmedOrgId = organizationId.trim();
  if (trimmedOrgId.length === 0) {
    throw new Error('Tenant-scoped MongoDB query requires a non-empty organizationId.');
  }

  return {
    ...(filter ?? ({} as TFilter)),
    organizationId: trimmedOrgId,
  };
}
