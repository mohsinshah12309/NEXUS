/**
 * @nexus/web - Accessible Responsive Site Header & Navigation Shell
 * Follows modern-web-guidance (single <nav> landmark, popover menu, aria-current="page",
 * :focus-visible outline, Liquid Glass header surface & prefers-reduced-motion compliance).
 */

import type { ReactNode } from 'react';

export type NexusNavRoute =
  | 'dashboard'
  | 'agents'
  | 'executions'
  | 'traces'
  | 'costs'
  | 'approvals'
  | 'evaluations'
  | 'security'
  | 'failure-lab'
  | 'releases'
  | 'dlq'
  | 'settings';

export interface NexusNavShellProps {
  readonly currentRoute: NexusNavRoute;
  readonly organizationName?: string | undefined;
  readonly children: ReactNode;
}

interface NavItem {
  readonly key: NexusNavRoute;
  readonly label: string;
  readonly href: string;
}

const NAV_ITEMS: readonly NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', href: '/dashboard' },
  { key: 'agents', label: 'Agents', href: '/agents' },
  { key: 'executions', label: 'Executions', href: '/executions' },
  { key: 'traces', label: 'Traces', href: '/traces/latest' },
  { key: 'approvals', label: 'Approvals', href: '/approvals' },
  { key: 'evaluations', label: 'Evaluations', href: '/evaluations' },
  { key: 'security', label: 'Security', href: '/security' },
  { key: 'failure-lab', label: 'Failure Lab', href: '/failure-lab' },
  { key: 'releases', label: 'Releases', href: '/releases' },
  { key: 'costs', label: 'Costs', href: '/costs' },
  { key: 'dlq', label: 'DLQ', href: '/dlq' },
  { key: 'settings', label: 'Settings', href: '/settings' },
];

const SHELL_STYLES = `
  .nexus-shell {
    min-block-size: 100dvh;
    background: #0b1020;
    color: #e5ecf6;
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  .nexus-skip-link:where(:not(:focus-within, :active)) {
    position: absolute;
    clip-path: inset(50%);
    overflow: hidden;
    inline-size: 1px;
    block-size: 1px;
    margin: -1px;
    white-space: nowrap;
  }
  .nexus-skip-link:focus {
    position: fixed;
    inset-block-start: 0.75rem;
    inset-inline-start: 0.75rem;
    z-index: 50;
    padding: 0.625rem 1rem;
    border-radius: 0.5rem;
    background: #38bdf8;
    color: #06101f;
    font-weight: 700;
  }
  .nexus-site-header {
    position: sticky;
    inset-block-start: 0;
    z-index: 30;
    border-block-end: 1px solid rgba(148, 163, 184, 0.24);
    background: rgba(15, 23, 42, 0.94);
    padding: 0.75rem 1.25rem;
  }
  @supports (backdrop-filter: blur(12px)) {
    .nexus-site-header {
      background: rgba(15, 23, 42, 0.72);
      backdrop-filter: blur(14px) saturate(140%);
    }
  }
  .nexus-header-inner {
    display: flex;
    flex-wrap: wrap;
    align-items: safe center;
    justify-content: space-between;
    gap: 1rem;
    max-inline-size: 82rem;
    margin-inline: auto;
  }
  .nexus-brand {
    display: inline-flex;
    align-items: center;
    gap: 0.625rem;
    min-block-size: 44px;
    font-weight: 700;
    color: #f8fafc;
    text-decoration: none;
  }
  .nexus-menu-btn {
    min-block-size: 44px;
    min-inline-size: 44px;
    padding: 0.5rem 0.875rem;
    border-radius: 0.5rem;
    border: 1px solid rgba(148, 163, 184, 0.35);
    background: rgba(30, 41, 59, 0.85);
    color: #f8fafc;
    font-weight: 600;
    cursor: pointer;
  }
  .nexus-nav-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .nexus-nav-link {
    display: inline-flex;
    align-items: center;
    min-block-size: 44px;
    padding: 0.5rem 0.75rem;
    border-radius: 0.5rem;
    color: #cbd5e1;
    text-decoration: none;
    font-size: 0.925rem;
    border: 1px solid transparent;
  }
  .nexus-nav-link[aria-current="page"] {
    color: #ffffff;
    background: rgba(56, 189, 248, 0.16);
    border-color: #38bdf8;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 4px;
  }
  .nexus-shell :where(a:any-link, button, summary, input, select):focus-visible {
    outline: 3px solid #38bdf8;
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: no-preference) {
    .nexus-nav-link {
      transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease;
    }
  }
  @media (forced-colors: active) {
    .nexus-site-header {
      background: Canvas;
      border-block-end: 1px solid CanvasText;
    }
    .nexus-nav-link[aria-current="page"] {
      outline: 2px solid Highlight;
    }
  }
  .nexus-main {
    max-inline-size: 82rem;
    margin-inline: auto;
    padding: 1.5rem 1.25rem 3rem;
  }
`;

export function NexusNavShell({
  currentRoute,
  organizationName = 'NEXUS Platform',
  children,
}: NexusNavShellProps): JSX.Element {
  return (
    <div className="nexus-shell">
      <style>{SHELL_STYLES}</style>
      <a href="#main-content" className="nexus-skip-link">
        Skip to main content
      </a>

      <header className="nexus-site-header">
        <div className="nexus-header-inner">
          <a className="nexus-brand" href="/">
            <span aria-hidden="true">◈</span>
            <span>NEXUS · {organizationName}</span>
          </a>

          <nav aria-label="Primary">
            <button
              className="nexus-menu-btn"
              type="button"
              aria-controls="nexus-primary-menu"
              {...({
                popovertarget: 'nexus-primary-menu',
                popovertargetaction: 'toggle',
              } as Readonly<Record<string, string>>)}
            >
              Menu
            </button>
            <ul
              id="nexus-primary-menu"
              className="nexus-nav-list"
              {...({ popover: 'auto' } as Readonly<Record<string, string>>)}
            >
              {NAV_ITEMS.map((item) => {
                const isCurrent = item.key === currentRoute;
                return (
                  <li key={item.key}>
                    <a
                      className="nexus-nav-link"
                      href={item.href}
                      aria-current={isCurrent ? 'page' : undefined}
                    >
                      {item.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="nexus-main">
        {children}
      </main>
    </div>
  );
}
