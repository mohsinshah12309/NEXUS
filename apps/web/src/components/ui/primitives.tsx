'use client';

/**
 * @nexus/web - Accessible Composable UI Primitives & Workflow Topology Schematic
 * Phase 49: Token-driven Obsidian Basalt & Burnished Copper cards, badges, buttons, dialogs & DAG
 */

import type { ReactNode } from 'react';

export interface NexusCardProps {
  readonly title?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly maskReveal?: boolean | undefined;
  readonly focused?: boolean | undefined;
}

export function NexusCard({
  title,
  subtitle,
  children,
  className = '',
  maskReveal = false,
  focused,
}: NexusCardProps): JSX.Element {
  return (
    <section
      className={`nx-card ${className}`.trim()}
      data-reveal={maskReveal ? 'mask' : undefined}
      data-focused-panel={focused === undefined ? undefined : focused ? 'true' : 'false'}
    >
      {title !== undefined ? (
        <header className="nx-card-header">
          <h2 className="nx-card-title">{title}</h2>
          {subtitle !== undefined ? <p className="nx-card-subtitle">{subtitle}</p> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export type NexusBadgeVariant = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const BADGE_CLASS: Readonly<Record<NexusBadgeVariant, string>> = {
  neutral: 'nx-badge',
  success: 'nx-badge nx-badge-success',
  warning: 'nx-badge nx-badge-warning',
  danger: 'nx-badge nx-badge-danger',
  info: 'nx-badge nx-badge-info',
};

export function NexusBadge({
  variant = 'neutral',
  children,
}: {
  readonly variant?: NexusBadgeVariant | undefined;
  readonly children: ReactNode;
}): JSX.Element {
  return <span className={BADGE_CLASS[variant]}>{children}</span>;
}

export function NexusButton({
  type = 'button',
  variant = 'secondary',
  disabled = false,
  onClick,
  confirmState,
  confirmLabel = 'Saved',
  frequency = 'low',
  children,
}: {
  readonly type?: 'button' | 'submit' | 'reset' | undefined;
  readonly variant?: 'primary' | 'secondary' | 'danger' | undefined;
  readonly disabled?: boolean | undefined;
  readonly onClick?: (() => void) | undefined;
  readonly confirmState?: 'idle' | 'working' | 'confirmed' | undefined;
  readonly confirmLabel?: string | undefined;
  readonly frequency?: 'high' | 'low' | undefined;
  readonly children: ReactNode;
}): JSX.Element {
  const variantClass =
    variant === 'primary'
      ? 'nx-btn nx-btn-primary'
      : variant === 'danger'
        ? 'nx-btn nx-btn-danger'
        : 'nx-btn';

  const activeState = confirmState ?? 'idle';

  return (
    <button
      type={type}
      disabled={disabled || activeState === 'working'}
      onClick={onClick}
      className={variantClass}
      data-confirm-state={confirmState}
      data-frequency={frequency}
    >
      {confirmState !== undefined ? (
        <span className="nx-btn-body">
          <span className="nx-icon-morph" aria-hidden="true">
            <span className="nx-icon-slot" data-active={activeState === 'idle' ? 'true' : 'false'}>
              →
            </span>
            <span
              className="nx-icon-slot"
              data-active={activeState === 'working' ? 'true' : 'false'}
            >
              ◌
            </span>
            <span
              className="nx-icon-slot"
              data-active={activeState === 'confirmed' ? 'true' : 'false'}
            >
              ✓
            </span>
          </span>
          <span>
            {activeState === 'confirmed'
              ? confirmLabel
              : activeState === 'working'
                ? 'Saving...'
                : children}
          </span>
        </span>
      ) : (
        children
      )}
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
      className="nx-dialog"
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

function getNodePalette(role: WorkflowDagNode['role']): {
  readonly stroke: string;
  readonly dot: string;
  readonly tag: string;
} {
  switch (role) {
    case 'approval':
      return { stroke: 'var(--nx-warning)', dot: 'var(--nx-warning)', tag: 'var(--nx-warning)' };
    case 'tool':
    case 'compensation':
      return { stroke: 'var(--nx-signal)', dot: 'var(--nx-signal)', tag: 'var(--nx-signal)' };
    case 'trigger':
      return { stroke: 'var(--nx-info)', dot: 'var(--nx-info)', tag: 'var(--nx-info)' };
    case 'agent':
    default:
      return {
        stroke: 'var(--nx-accent)',
        dot: 'var(--nx-accent)',
        tag: 'var(--nx-accent-bright)',
      };
  }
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
  const width = Math.max(760, ...nodes.map((n) => n.x + 190));
  const height = Math.max(220, ...nodes.map((n) => n.y + 90));

  return (
    <NexusCard title={title} subtitle="React Flow-compatible durable Temporal workflow schematic">
      <div
        role="region"
        aria-label={`Workflow graph: ${title}`}
        style={{
          overflowX: 'auto',
          paddingBlock: '0.5rem',
          background: 'var(--nx-input-bg)',
          border: '1px solid var(--nx-border)',
          borderRadius: 'var(--nx-radius-md)',
        }}
      >
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${title} workflow topology with ${nodes.length} nodes and ${edges.length} edges`}
          style={{ display: 'block', maxInlineSize: '100%', height: 'auto' }}
        >
          <defs>
            <pattern id="nx-dag-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path
                d="M 24 0 L 0 0 0 24"
                fill="none"
                stroke="rgba(214, 205, 191, 0.06)"
                strokeWidth="1"
              />
            </pattern>
            <marker
              id="nx-dag-arrow"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--nx-accent)" />
            </marker>
          </defs>

          <rect width={width} height={height} fill="url(#nx-dag-grid)" />

          {edges.map((edge) => {
            const src = nodeMap.get(edge.source);
            const tgt = nodeMap.get(edge.target);
            if (src === undefined || tgt === undefined) return null;
            const x1 = src.x + 154;
            const y1 = src.y + 27;
            const x2 = tgt.x - 4;
            const y2 = tgt.y + 27;
            return (
              <g key={edge.id}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="var(--nx-accent)"
                  strokeWidth={1.75}
                  markerEnd="url(#nx-dag-arrow)"
                />
                {edge.label !== undefined ? (
                  <g>
                    <rect
                      x={(x1 + x2) / 2 - Math.max(44, edge.label.length * 6.5 + 12) / 2}
                      y={(y1 + y2) / 2 - 9}
                      width={Math.max(44, edge.label.length * 6.5 + 12)}
                      height={18}
                      rx={3}
                      fill="var(--nx-surface-alt)"
                      stroke="var(--nx-border-strong)"
                    />
                    <text
                      x={(x1 + x2) / 2}
                      y={(y1 + y2) / 2 + 3}
                      fill="var(--nx-ink)"
                      fontSize={10}
                      fontFamily="var(--nx-font-mono)"
                      textAnchor="middle"
                    >
                      {edge.label}
                    </text>
                  </g>
                ) : null}
              </g>
            );
          })}

          {nodes.map((node) => {
            const palette = getNodePalette(node.role);
            return (
              <g key={node.id} transform={`translate(${node.x}, ${node.y})`}>
                <rect
                  width={154}
                  height={54}
                  rx={6}
                  fill="var(--nx-surface)"
                  stroke={palette.stroke}
                  strokeWidth={1.5}
                />
                <rect width={4} height={54} rx={2} fill={palette.stroke} />
                <circle cx={142} cy={14} r={3} fill={palette.dot} />
                <text x={14} y={23} fill="var(--nx-ink)" fontSize={12} fontWeight={700}>
                  {node.label}
                </text>
                <text
                  x={14}
                  y={40}
                  fill={palette.tag}
                  fontSize={10}
                  fontFamily="var(--nx-font-mono)"
                >
                  {node.role.toUpperCase()}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </NexusCard>
  );
}
