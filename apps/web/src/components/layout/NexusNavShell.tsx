'use client';

/**
 * @nexus/web - Accessible Responsive Command Rail & Topbar Shell
 * Implements Modern Web Guidance (navbar, css-layout, accessibility):
 * - Single <nav aria-label="Primary"> landmark across narrow popover and wide rail layouts
 * - Popover attributes managed via setAttribute/removeAttribute to avoid React unknown-prop warnings
 * - Identifiable current page via aria-current="page" (copper left rail + border + underline)
 */

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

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
  readonly code: string;
  readonly label: string;
  readonly href: string;
  readonly group: 'Telemetry' | 'Governance' | 'Delivery & Ops';
}

interface DomElementLike {
  readonly classList: {
    add(...tokens: string[]): void;
    remove(...tokens: string[]): void;
  };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  matches?(selector: string): boolean;
  showPopover?(): void;
}

interface MediaQueryListLike {
  readonly matches: boolean;
  addEventListener?(type: 'change', listener: () => void): void;
  removeEventListener?(type: 'change', listener: () => void): void;
}

interface BrowserGlobalShape {
  readonly HTMLElement?: { readonly prototype: object } | undefined;
  readonly matchMedia?: ((query: string) => MediaQueryListLike) | undefined;
  readonly requestAnimationFrame?: ((cb: () => void) => number) | undefined;
}

function getBrowserGlobals(): BrowserGlobalShape {
  return globalThis as unknown as BrowserGlobalShape;
}

function supportsNativePopover(): boolean {
  const { HTMLElement: HtmlEl } = getBrowserGlobals();
  return HtmlEl !== undefined && Object.hasOwn(HtmlEl.prototype, 'popover');
}

const NAV_ITEMS: readonly NavItem[] = [
  { key: 'dashboard', code: '01', label: 'Dashboard', href: '/dashboard', group: 'Telemetry' },
  { key: 'agents', code: '02', label: 'Agents', href: '/agents', group: 'Telemetry' },
  { key: 'executions', code: '03', label: 'Executions', href: '/executions', group: 'Telemetry' },
  { key: 'traces', code: '04', label: 'Traces', href: '/traces/latest', group: 'Telemetry' },
  { key: 'approvals', code: '05', label: 'Approvals', href: '/approvals', group: 'Governance' },
  {
    key: 'evaluations',
    code: '06',
    label: 'Evaluations',
    href: '/evaluations',
    group: 'Governance',
  },
  { key: 'security', code: '07', label: 'Security', href: '/security', group: 'Governance' },
  {
    key: 'failure-lab',
    code: '08',
    label: 'Failure Lab',
    href: '/failure-lab',
    group: 'Governance',
  },
  { key: 'releases', code: '09', label: 'Releases', href: '/releases', group: 'Delivery & Ops' },
  { key: 'costs', code: '10', label: 'Costs', href: '/costs', group: 'Delivery & Ops' },
  { key: 'dlq', code: '11', label: 'DLQ', href: '/dlq', group: 'Delivery & Ops' },
  { key: 'settings', code: '12', label: 'Settings', href: '/settings', group: 'Delivery & Ops' },
];

const NAV_GROUPS: readonly NavItem['group'][] = ['Telemetry', 'Governance', 'Delivery & Ops'];

export function NexusNavShell({
  currentRoute,
  organizationName = 'NEXUS Platform',
  children,
}: NexusNavShellProps): JSX.Element {
  const headerRef = useRef<HTMLElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);

  const [isWide, setIsWide] = useState<boolean | null>(null);
  const [fallbackOpen, setFallbackOpen] = useState(false);

  const syncLayout = useCallback((wideViewport: boolean): void => {
    const headerEl = headerRef.current as unknown as DomElementLike | null;
    const menuEl = menuRef.current as unknown as DomElementLike | null;
    const btnEl = menuBtnRef.current as unknown as DomElementLike | null;
    if (headerEl === null || menuEl === null || btnEl === null) return;

    const nativePopover = supportsNativePopover();
    const wasPopoverOpen =
      nativePopover && typeof menuEl.matches === 'function' && menuEl.matches(':popover-open');

    headerEl.classList.add('is-measuring');

    if (wideViewport) {
      headerEl.classList.add('is-wide');
      headerEl.classList.remove('is-narrow');
      menuEl.removeAttribute('popover');
      btnEl.removeAttribute('popovertarget');
      btnEl.removeAttribute('popovertargetaction');
      setIsWide(true);
      setFallbackOpen(false);
    } else {
      headerEl.classList.remove('is-wide');
      headerEl.classList.add('is-narrow');
      if (nativePopover) {
        menuEl.setAttribute('popover', 'auto');
        btnEl.setAttribute('popovertarget', 'nexus-primary-menu');
        btnEl.setAttribute('popovertargetaction', 'toggle');
        if (wasPopoverOpen && typeof menuEl.showPopover === 'function') {
          menuEl.showPopover();
        }
      } else {
        menuEl.removeAttribute('popover');
        btnEl.removeAttribute('popovertarget');
        btnEl.removeAttribute('popovertargetaction');
      }
      setIsWide(false);
    }

    const raf = getBrowserGlobals().requestAnimationFrame;
    if (typeof raf === 'function') {
      raf((): void => {
        headerEl.classList.remove('is-measuring');
      });
    } else {
      headerEl.classList.remove('is-measuring');
    }
  }, []);

  useEffect(() => {
    const { matchMedia: mm } = getBrowserGlobals();
    if (typeof mm !== 'function') return;

    const mql = mm('(min-width: 68rem)');
    const handleChange = (): void => {
      syncLayout(mql.matches);
    };

    handleChange();
    mql.addEventListener?.('change', handleChange);
    return (): void => {
      mql.removeEventListener?.('change', handleChange);
    };
  }, [syncLayout]);

  const activeItem = NAV_ITEMS.find((item) => item.key === currentRoute) ?? NAV_ITEMS[0];

  const headerClass = [
    'nexus-site-header',
    isWide === true ? 'is-wide' : isWide === false ? 'is-narrow' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const menuClass = ['nexus-nav-list', isWide === false && fallbackOpen ? 'is-fallback-open' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <div className="nexus-shell">
      <a href="#main-content" className="nexus-skip-link">
        Skip to main content
      </a>

      <header ref={headerRef} className={headerClass}>
        <div className="nexus-header-inner">
          <a className="nexus-brand" href="/dashboard">
            <span className="nexus-brand-mark" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
                <path
                  d="M3 5.5L10 2L17 5.5V14.5L10 18L3 14.5V5.5Z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <circle cx="10" cy="10" r="2.6" fill="var(--nx-signal)" />
              </svg>
            </span>
            <span className="nexus-brand-meta">
              <span className="nexus-brand-text">NEXUS</span>
              <span className="nexus-brand-org">{organizationName}</span>
            </span>
          </a>

          <nav aria-label="Primary" className="nexus-primary-nav">
            <button
              ref={menuBtnRef}
              className="nexus-menu-btn"
              type="button"
              aria-controls="nexus-primary-menu"
              aria-expanded={isWide === false ? fallbackOpen : undefined}
              onClick={(): void => {
                if (!supportsNativePopover()) {
                  setFallbackOpen((prev) => !prev);
                }
              }}
            >
              Menu
            </button>
            <ul ref={menuRef} id="nexus-primary-menu" className={menuClass}>
              {NAV_GROUPS.map((group) => (
                <li key={group} role="presentation">
                  <div className="nexus-nav-section-label">{group}</div>
                  <ul className="nexus-nav-group-list">
                    {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                      const isCurrent = item.key === currentRoute;
                      return (
                        <li key={item.key}>
                          <a
                            className="nexus-nav-link"
                            href={item.href}
                            aria-current={isCurrent ? 'page' : undefined}
                          >
                            <span>
                              <span className="nexus-nav-code">{item.code}</span>
                              {item.label}
                            </span>
                            {isCurrent ? (
                              <span className="nexus-nav-dot" aria-hidden="true" />
                            ) : null}
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          </nav>

          <div className="nexus-rail-footer">
            <div className="nexus-rail-status-row">
              <span className="nexus-nav-dot" aria-hidden="true" />
              <span>CONTROL PLANE ACTIVE</span>
            </div>
            <span>Transport: httpOnly + SameSite=Lax</span>
          </div>
        </div>
      </header>

      <div className="nexus-workspace-column">
        <div className="nexus-utility-bar">
          <div className="nexus-utility-crumb">
            <span>NEXUS</span>
            <span aria-hidden="true">//</span>
            <span>{activeItem?.group ?? 'Operations'}</span>
            <span aria-hidden="true">/</span>
            <span>{activeItem?.label ?? currentRoute}</span>
          </div>
          <div className="nexus-utility-actions">
            <span className="nexus-utility-pill">LIVE PROXY · /api/v1</span>
            <a href="/settings">Workspace Config</a>
          </div>
        </div>

        <main id="main-content" tabIndex={-1} className="nexus-main">
          {children}
        </main>
      </div>
    </div>
  );
}
