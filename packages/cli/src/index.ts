/**
 * @nexus/cli - NEXUS Operations CLI Program (commander + inquirer)
 * Phase 57: agents, workflows, executions, evaluations, chaos, config & interactive approvals
 */

import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

import { Command } from 'commander';

import type { CreateWorkflowRequestDTO } from '@nexus/contracts';
import { NexusClient } from '@nexus/sdk';
import type { ChaosScenario } from '@nexus/shared';

import {
  type NexusCliConfig,
  formatCliOutput,
  getDefaultConfigPath,
  loadCliConfig,
  saveCliConfig,
} from './config';

export * from './config';

export interface ApprovalPromptAnswers {
  readonly approvalId: string;
  readonly decision: 'approved' | 'rejected';
  readonly comment: string;
}

export type ApprovalPrompter = (
  pendingItems: readonly Record<string, unknown>[]
) => Promise<ApprovalPromptAnswers>;

export interface NexusCliDependencies {
  readonly configPath?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly writeOut?: ((text: string) => void) | undefined;
  readonly prompter?: ApprovalPrompter | undefined;
}

interface InquirerModuleShape {
  prompt<T extends Record<string, unknown>>(
    questions: readonly Record<string, unknown>[]
  ): Promise<T>;
}

async function defaultInquirerPrompter(
  pendingItems: readonly Record<string, unknown>[]
): Promise<ApprovalPromptAnswers> {
  const localRequire = createRequire(__filename);
  const mod = localRequire('inquirer') as {
    readonly default?: InquirerModuleShape | undefined;
    readonly prompt?: InquirerModuleShape['prompt'] | undefined;
  };
  const promptFn = mod.default?.prompt ?? mod.prompt;
  if (typeof promptFn !== 'function') {
    throw new Error('Interactive prompter unavailable');
  }

  const choices = pendingItems.map((item) => ({
    name: `${String(item['id'])} — ${String(item['action'] ?? 'action')} (${String(item['reason'] ?? '')})`,
    value: String(item['id']),
  }));

  return promptFn<ApprovalPromptAnswers & Record<string, unknown>>([
    { type: 'list', name: 'approvalId', message: 'Select approval request:', choices },
    {
      type: 'list',
      name: 'decision',
      message: 'Decision:',
      choices: ['approved', 'rejected'],
    },
    {
      type: 'input',
      name: 'comment',
      message: 'Audit comment:',
      default: 'Reviewed via nexus CLI',
    },
  ]);
}

export function createNexusCliProgram(deps: NexusCliDependencies = {}): Command {
  const configPath = deps.configPath ?? getDefaultConfigPath();
  const writeOut =
    deps.writeOut ??
    ((text: string): void => {
      process.stdout.write(`${text}\n`);
    });

  async function buildClient(overrideUrl?: string): Promise<{
    readonly client: NexusClient;
    readonly config: NexusCliConfig;
  }> {
    const config = await loadCliConfig(configPath);
    const client = new NexusClient({
      baseUrl: overrideUrl ?? config.baseUrl,
      apiKey: process.env['NEXUS_API_KEY'] ?? config.apiKey,
      accessToken:
        process.env['NEXUS_ACCESS_TOKEN'] ??
        (process.env['NEXUS_API_KEY'] ? undefined : config.accessToken),
      organizationId: config.organizationId,
      fetchImpl: deps.fetchImpl,
    });
    return { client, config };
  }

  const program = new Command();
  program
    .name('nexus')
    .description('NEXUS AI Agent Reliability & Operations CLI')
    .version('1.0.0', '-V, --cli-version', 'Output CLI version')
    .option('-o, --output <format>', 'Output format: json | table', 'table')
    .option('--base-url <url>', 'Override NEXUS API base URL');

  const rootOpts = (): {
    readonly output: 'json' | 'table';
    readonly baseUrl?: string | undefined;
  } => {
    const opts = program.opts<{ output?: string; baseUrl?: string }>();
    return {
      output: opts.output === 'json' ? 'json' : 'table',
      baseUrl: opts.baseUrl,
    };
  };

  // config command
  const configCmd = program.command('config').description('Manage ~/.nexus/config.json');
  configCmd
    .command('set')
    .description('Persist non-secret settings in ~/.nexus/config.json')
    .option('--base-url <url>', 'NEXUS API URL')

    .option('--org-id <id>', 'Default organization ID')
    .option('--default-output <format>', 'Default format: table | json')
    .action(
      async (opts: {
        baseUrl?: string;

        orgId?: string;
        defaultOutput?: string;
      }) => {
        const current = await loadCliConfig(configPath);
        const saved = await saveCliConfig(
          {
            baseUrl: opts.baseUrl ?? current.baseUrl,
            apiKey: current.apiKey,
            accessToken: current.accessToken,

            organizationId: opts.orgId ?? current.organizationId,
            defaultOutput: opts.defaultOutput === 'json' ? 'json' : current.defaultOutput,
          },
          configPath
        );
        writeOut(
          formatCliOutput(
            {
              baseUrl: saved.baseUrl,
              organizationId: saved.organizationId,
              defaultOutput: saved.defaultOutput,
            },
            rootOpts().output
          )
        );
      }
    );

  // agents commands
  const agentsCmd = program.command('agents').description('Manage and promote NEXUS agents');
  agentsCmd
    .command('list')
    .description('List registered agents')
    .option('--status <status>', 'Filter: draft | staging | production')
    .action(async (opts: { status?: 'draft' | 'staging' | 'production' }) => {
      const { client } = await buildClient(rootOpts().baseUrl);
      const res = await client.agents.list({ status: opts.status });
      writeOut(formatCliOutput(res.items, rootOpts().output));
    });

  agentsCmd
    .command('promote')
    .description('Promote an agent version to target environment')
    .requiredOption('--version <id>', 'Agent ID or version identifier')
    .requiredOption('--environment <env>', 'Target environment: staging | production')
    .action(async (opts: { version: string; environment: 'staging' | 'production' }) => {
      const { client } = await buildClient(rootOpts().baseUrl);
      const res = await client.agents.promote(opts.version, {
        targetStatus: opts.environment,
        comment: 'Promoted via nexus CLI',
      });
      writeOut(formatCliOutput(res, rootOpts().output));
    });

  // workflows commands
  const workflowsCmd = program.command('workflows').description('Validate workflow definitions');
  workflowsCmd
    .command('validate')
    .description('Validate a JSON workflow definition file against NEXUS Zod contracts')
    .argument('<file>', 'Path to workflow JSON file')
    .action(async (filePath: string) => {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsedJson = JSON.parse(raw) as CreateWorkflowRequestDTO;
      const { client } = await buildClient(rootOpts().baseUrl);
      const result = await client.workflows.validate(parsedJson);
      writeOut(formatCliOutput(result, rootOpts().output));
      if (!result.valid) {
        process.exitCode = 1;
      }
    });

  // executions commands

  program
    .command('incident')
    .command('start <file>')
    .description('Start incident from JSON using NEXUS_ACCESS_TOKEN or NEXUS_API_KEY')
    .action(async (file: string) => {
      const body: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!body || typeof body !== 'object' || Array.isArray(body))
        throw Error('Expected incident JSON object');
      const { client } = await buildClient(rootOpts().baseUrl);
      const result = await client.request('/executions/workflows/incident', {
        method: 'POST',
        body,
      });
      writeOut(formatCliOutput(result, rootOpts().output));
    });
  const execCmd = program.command('executions').description('Inspect workflow executions');
  execCmd
    .command('inspect')
    .description('Inspect execution trace & status by ID')
    .argument('<id>', 'Execution ID')
    .action(async (id: string) => {
      const { client } = await buildClient(rootOpts().baseUrl);
      const result = await client.executions.inspect(id);
      writeOut(formatCliOutput(result, rootOpts().output));
    });

  // evaluations commands
  const evalCmd = program.command('evaluations').description('Run offline agent evaluations');
  evalCmd
    .command('run')
    .description('Run offline evaluation benchmark for an agent version')
    .requiredOption('--agent <id>', 'Agent version identifier')
    .option('--mode <mode>', 'Evaluator mode: exact_match | fuzzy_match | llm_judge', 'fuzzy_match')
    .action(async (opts: { agent: string; mode: 'exact_match' | 'fuzzy_match' | 'llm_judge' }) => {
      const { client } = await buildClient(rootOpts().baseUrl);
      const result = await client.evaluations.run({
        agentVersionId: opts.agent,
        evaluatorMode: opts.mode,
        includeBaselineSuite: true,
      });
      writeOut(formatCliOutput(result, rootOpts().output));
    });

  // chaos commands
  const chaosCmd = program.command('chaos').description('Run Failure Lab chaos scenarios');
  chaosCmd
    .command('run')
    .description('Inject a Failure Lab chaos scenario in staging/sandbox')
    .requiredOption('--scenario <name>', 'Chaos scenario name')
    .option('--agent <id>', 'Target agent identifier', 'triage-agent')
    .option('--environment <env>', 'Target environment: sandbox | staging', 'staging')
    .action(
      async (opts: {
        scenario: ChaosScenario;
        agent: string;
        environment: 'sandbox' | 'staging';
      }) => {
        const { client } = await buildClient(rootOpts().baseUrl);
        const result = await client.chaos.run({
          targetAgentId: opts.agent,
          scenario: opts.scenario,
          environment: opts.environment,
          probability: 0.25,
          durationSeconds: 30,
          allowProductionOverride: false,
        });
        writeOut(formatCliOutput(result, rootOpts().output));
      }
    );

  // interactive approvals command
  const approvalsCmd = program.command('approvals').description('Interactive approval decisions');
  approvalsCmd
    .command('decide')
    .description('Interactively select and decide a pending approval request')
    .action(async () => {
      const { client } = await buildClient(rootOpts().baseUrl);
      const pending = await client.approvals.listPending();
      if (pending.items.length === 0) {
        writeOut('No pending approval requests.');
        return;
      }
      const prompter = deps.prompter ?? defaultInquirerPrompter;
      const answer = await prompter(pending.items);
      const decided = await client.approvals.decide(
        answer.approvalId,
        answer.decision,
        answer.comment
      );
      writeOut(formatCliOutput(decided, rootOpts().output));
    });

  return program;
}

export async function runNexusCli(
  argv: readonly string[],
  deps: NexusCliDependencies = {}
): Promise<void> {
  const program = createNexusCliProgram(deps);
  await program.parseAsync([...argv]);
}
