'use client';

/**
 * @nexus/web - Accessible Composable UI Primitives & React Flow-Compatible Workflow DAG Canvas
 * Phase 49: shadcn/ui-inspired cards, badges, buttons, native <dialog> modals & workflow canvas
 */

import type { ReactNode } from 'react';

export interface NexusCardProps {
  readonly title?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
}

export function NexusCard({
  title,
  subtitle,
  children,
  className = '',
}: NexusCardProps): JSX.Element {
  return (
    <section
      className={`rounded-xl border border-slate-700/60 bg-slate-900/90 p-5 text-slate-100 shadow-sm ${className}`}
      style={{
        border: '1px solid rgba(148, 163, 184, 0.24)',
        borderRadius: '0.75rem',
        background: '#11182c',
        padding: '1.125rem',
      }}
    >
      {title !== undefined ? (
        <header style={{ marginBlockEnd: '0.75rem' }}>
          <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#f8fafc' }}>
            {title}
          </h2>
          {subtitle !== undefined ? (
            <p style={{ marginBlockStart: '0.25rem', fontSize: '0.85rem', color: '#94a3b8' }}>
              {subtitle}
            </p>
          ) : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export type NexusBadgeVariant = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const BADGE_STYLES: Readonly<
  Record<NexusBadgeVariant, { readonly bg: string; readonly border: string; readonly fg: string }>
> = {
  neutral: { bg: 'rgba(148, 163, 184, 0.14)', border: 'rgba(148, 163, 184, 0.35)', fg: '#e2e8f0' },
  success: { bg: 'rgba(52, 211, 153, 0.14)', border: 'rgba(52, 211, 153, 0.45)', fg: '#6ee7b7' },
  warning: { bg: 'rgba(251, 191, 36, 0.14)', border: 'rgba(251, 191, 36, 0.45)', fg: '#fde68a' },
  danger: { bg: 'rgba(251, 113, 133, 0.14)', border: 'rgba(251, 113, 133, 0.45)', fg: '#fda4af' },
  info: { bg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(56, 189, 248, 0.45)', fg: '#7dd3fc' },
};

export function NexusBadge({
  variant = 'neutral',
  children,
}: {
  readonly variant?: NexusBadgeVariant | undefined;
  readonly children: ReactNode;
}): JSX.Element {
  const palette = BADGE_STYLES[variant];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '0.18rem 0.55rem',
        borderRadius: '9999px',
        fontSize: '0.75rem',
        fontWeight: 600,
        backgroundColor: palette.bg,
        border: `1px solid ${palette.border}`,
        color: palette.fg,
      }}
    >
      {children}
    </span>
  );
}

export function NexusButton({
  type = 'button',
  variant = 'secondary',
  disabled = false,
  onClick,
  children,
}: {
  readonly type?: 'button' | 'submit' | 'reset' | undefined;
  readonly variant?: 'primary' | 'secondary' | 'danger' | undefined;
  readonly disabled?: boolean | undefined;
  readonly onClick?: (() => void) | undefined;
  readonly children: ReactNode;
}): JSX.Element {
  const styleByVariant =
    variant === 'primary'
      ? { background: '#0284c7', borderColor: '#38bdf8', color: '#ffffff' }
      : variant === 'danger'
        ? { background: 'rgba(225, 29, 72, 0.25)', borderColor: '#fb7185', color: '#ffe4e6' }
        : {
            background: 'rgba(30, 41, 59, 0.9)',
            borderColor: 'rgba(148, 163, 184, 0.35)',
            color: '#f8fafc',
          };

  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      style={{
        minBlockSize: '44px',
        padding: '0.5rem 0.95rem',
        borderRadius: '0.5rem',
        border: `1px solid ${styleByVariant.borderColor}`,
        background: styleByVariant.background,
        color: styleByVariant.color,
        fontWeight: 600,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {children}
    </button>
  );
}

export function NexusModalDialog({
  id,
  title,
  open,
  onClose,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly open: boolean;
  readonly onClose?: (() => void) | undefined;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <dialog
      id={id}
      open={open ? true : undefined}
      aria-labelledby={`${id}-title`}
      style={{
        border: '1px solid rgba(148, 163, 184, 0.3)',
        borderRadius: '0.75rem',
        background: '#11182c',
        color: '#f8fafc',
        padding: '1.25rem',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
        }}
      >
        <h1 id={`${id}-title`} style={{ margin: 0, fontSize: '1.125rem' }}>
          {title}
        </h1>
        {onClose !== undefined ? (
          <NexusButton type="button" onClick={onClose}>
            Close
          </NexusButton>
        ) : null}
      </div>
      <div style={{ marginBlockStart: '0.875rem' }}>{children}</div>
    </dialog>
  );
}

export interface WorkflowDagNode {
  readonly id: string;
  readonly label: string;
  readonly role: 'trigger' | 'agent' | 'approval' | 'tool' | 'compensation';
  readonly x: number;
  readonly y: number;
}

export interface WorkflowDagEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly label?: string | undefined;
}

export function WorkflowDagCanvas({
  title,
  nodes,
  edges,
}: {
  readonly title: string;
  readonly nodes: readonly WorkflowDagNode[];
  readonly edges: readonly WorkflowDagEdge[];
}): JSX.Element {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const width = Math.max(640, ...nodes.map((n) => n.x + 190));
  const height = Math.max(220, ...nodes.map((n) => n.y + 90));

  return (
    <NexusCard title={title} subtitle="React Flow-compatible durable Temporal workflow graph">
      <div
        role="region"
        aria-label={`Workflow graph: ${title}`}
        style={{ overflowX: 'auto', paddingBlock: '0.5rem' }}
      >
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${title} workflow topology with ${nodes.length} nodes and ${edges.length} edges`}
        >
          {edges.map((edge) => {
            const src = nodeMap.get(edge.source);
            const tgt = nodeMap.get(edge.target);
            if (src === undefined || tgt === undefined) return null;
            const x1 = src.x + 150;
            const y1 = src.y + 26;
            const x2 = tgt.x;
            const y2 = tgt.y + 26;
            return (
              <g key={edge.id}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#38bdf8" strokeWidth={2} />
                {edge.label !== undefined ? (
                  <text
                    x={(x1 + x2) / 2}
                    y={(y1 + y2) / 2 - 6}
                    fill="#94a3b8"
                    fontSize={11}
                    textAnchor="middle"
                  >
                    {edge.label}
                  </text>
                ) : null}
              </g>
            );
          })}
          {nodes.map((node) => (
            <g key={node.id} transform={`translate(${node.x}, ${node.y})`}>
              <rect
                width={150}
                height={52}
                rx={10}
                fill="#18223d"
                stroke={node.role === 'approval' ? '#fbbf24' : '#38bdf8'}
                strokeWidth={1.5}
              />
              <text x={12} y={22} fill="#f8fafc" fontSize={12} fontWeight={700}>
                {node.label}
              </text>
              <text x={12} y={39} fill="#94a3b8" fontSize={10}>
                {node.role.toUpperCase()}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </NexusCard>
  );
}
