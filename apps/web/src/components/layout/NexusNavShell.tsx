'use client';

/**
 * @nexus/web - Accessible Responsive Command Rail & Topbar Shell
 * Implements Modern Web Guidance (navbar, css-layout, accessibility):
 * - Single <nav aria-label="Primary"> landmark across narrow popover and wide rail layouts
 * - Popover attributes managed via setAttribute/removeAttribute to avoid React unknown-prop warnings
 * - Identifiable current page via aria-current="page" (copper left rail + border + underline)
 */

import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import { OidcLogout } from '../auth/OidcLogout';

import { scenes, type SceneKey } from './scenes';
import { SceneContext, Studio } from './Studio';

export type NexusNavRoute =
  | 'login'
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

const icons: Record<NexusNavRoute, string> = {
  login: 'M3 12h12m-4-4 4 4-4 4M14 3h7v18h-7',
  dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  agents:
    'M12 3v4 M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2 M9 12v3 M15 12v3',
  executions: 'M3 12h4l3-8 4 16 3-8h4',
  approvals: 'M9 5H5v16h14V5h-4 M9 3h6v4H9z M8 14l3 3 5-6',
  settings: 'M4 7h4m4 0h8M4 17h9m4 0h3M8 4h4v6H8zM13 14h4v6h-4z',
  traces: 'M4 4h6v5H4z M14 15h6v5h-6z M7 9v8h7 M14 6h6',
  evaluations: 'M4 20V10m6 10V4m6 16v-6m5 6H2',
  security: 'M12 2l8 4v6q0 6-8 10-8-4-8-10V6z M9 12l2 2 4-5',
  'failure-lab': 'M9 3h6m-5 0v7L4 20h16l-6-10V3M8 15h8',
  releases: 'M3 4h9l9 9-8 8-10-10z M8 8h.5',
  costs: 'M12 2v20m5-15q-1-2-5-2-5 0-5 4 0 3 5 3 5 0 5 4 0 3-5 3-4 0-5-2',
  dlq: 'M3 14l4-10h10l4 10v6H3z M3 14h6l1 3h4l1-3h6',
};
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
  readonly tier: 'core' | 'tools' | 'auth';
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
  { key: 'dashboard', code: '01', label: 'Dashboard', href: '/dashboard', tier: 'core' },
  { key: 'agents', code: '02', label: 'Agents & Team', href: '/agents', tier: 'core' },
  { key: 'executions', code: '03', label: 'Executions', href: '/executions', tier: 'core' },
  { key: 'approvals', code: '04', label: 'Approvals', href: '/approvals', tier: 'core' },
  { key: 'settings', code: '05', label: 'Settings', href: '/settings', tier: 'core' },
  { key: 'traces', code: '06', label: 'Traces', href: '/traces/latest', tier: 'tools' },
  { key: 'evaluations', code: '07', label: 'Evaluations', href: '/evaluations', tier: 'tools' },
  { key: 'security', code: '08', label: 'Security', href: '/security', tier: 'tools' },
  { key: 'failure-lab', code: '09', label: 'Failure Lab', href: '/failure-lab', tier: 'tools' },
  { key: 'releases', code: '10', label: 'Releases', href: '/releases', tier: 'tools' },
  { key: 'costs', code: '11', label: 'Costs', href: '/costs', tier: 'tools' },
  { key: 'dlq', code: '12', label: 'Failed jobs', href: '/dlq', tier: 'tools' },
  { key: 'login', label: 'Sign in', href: '/login', code: '00', tier: 'auth' },
];

const CORE_NAV_ITEMS = NAV_ITEMS.filter((item) => item.tier === 'core');
const TOOL_NAV_ITEMS = NAV_ITEMS.filter((item) => item.tier === 'tools');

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
      raf.call(globalThis, (): void => {
        headerEl.classList.remove('is-measuring');
      });
    } else {
      headerEl.classList.remove('is-measuring');
    }
  }, []);

  useEffect(() => {
    const { matchMedia: mm } = getBrowserGlobals();
    if (typeof mm !== 'function') return;

    const mql = mm.call(globalThis, '(min-width: 68rem)');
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
  const [toolsExpanded, setToolsExpanded] = useState<boolean>(true);
  const [view, setView] = useState('Screen');
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(localStorage.getItem('nx-theme') === 'dark');
  }, []);
  function theme(): void {
    localStorage.setItem('nx-theme', dark ? 'light' : 'dark');
    setDark(!dark);
  }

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
    <div className="nexus-shell" data-dark={dark} data-route={currentRoute}>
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
                <circle cx="10" cy="10" r="2.6" fill="currentColor" />
              </svg>
            </span>
            <span className="nexus-brand-meta">
              <span className="nexus-brand-text">NEXUS</span>
              <span className="nexus-brand-org">
                {organizationName.startsWith('NEXUS ') ? 'Operations' : organizationName}
              </span>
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
              <li role="presentation">
                <div className="nexus-nav-section-label">Workspace</div>
                <ul className="nexus-nav-group-list">
                  {CORE_NAV_ITEMS.map((item) => {
                    const isCurrent = item.key === currentRoute;
                    return (
                      <li key={item.key}>
                        <Link
                          className="nexus-nav-link"
                          href={item.href}
                          data-frequency="high"
                          aria-current={isCurrent ? 'page' : undefined}
                        >
                          <span>
                            <svg
                              aria-hidden="true"
                              width="19"
                              height="19"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d={icons[item.key]} />
                            </svg>
                            {item.label}
                          </span>
                          {isCurrent ? <span className="nexus-nav-dot" aria-hidden="true" /> : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </li>

              <li role="presentation">
                <button
                  type="button"
                  className="nexus-nav-disclosure"
                  aria-expanded={toolsExpanded}
                  aria-controls="nexus-ops-tools-list"
                  data-frequency="high"
                  onClick={(): void => {
                    setToolsExpanded((prev) => !prev);
                  }}
                >
                  <span>Operations tools</span>
                  <span aria-hidden="true">{toolsExpanded ? '−' : '+'}</span>
                </button>
                <ul
                  id="nexus-ops-tools-list"
                  className="nexus-nav-group-list"
                  hidden={!toolsExpanded}
                >
                  {TOOL_NAV_ITEMS.map((item) => {
                    const isCurrent = item.key === currentRoute;
                    return (
                      <li key={item.key}>
                        <Link
                          className="nexus-nav-link"
                          href={item.href}
                          data-frequency="high"
                          aria-current={isCurrent ? 'page' : undefined}
                        >
                          <span>
                            <svg
                              aria-hidden="true"
                              width="19"
                              height="19"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d={icons[item.key]} />
                            </svg>
                            {item.label}
                          </span>
                          {isCurrent ? <span className="nexus-nav-dot" aria-hidden="true" /> : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </li>
              <li>
                <div className="nexus-nav-section-label">Authentication</div>
                <Link
                  className="nexus-nav-link"
                  aria-current={currentRoute === 'login' ? 'page' : undefined}
                  href="/login"
                >
                  <span>↪ Sign in</span>
                </Link>
              </li>
            </ul>
          </nav>
          <div className="studio-links">
            <button onClick={() => setView('3D Studio')}>◇ Open 3D Studio</button>
            <button onClick={() => setView('All 13')}>⊞ Browse all 13 screens</button>
            <Link className="workspace-id" href="/settings">
              <b>NX</b>
              <span>
                {organizationName}
                <small>Workspace settings</small>
              </span>
            </Link>
          </div>
        </div>
      </header>

      <div className="nexus-workspace-column">
        <div className="nexus-utility-bar">
          <div className="nexus-utility-crumb">
            <span>
              NEXUS{'  '}/{'  '}
              {view === 'Screen'
                ? activeItem?.code + ' · ' + (activeItem?.label ?? currentRoute)
                : view}
            </span>
          </div>
          <div className="nexus-utility-actions">
            <div className="switches">
              {['Screen', '3D Studio', 'All 13', 'Spec'].map((v) => (
                <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
                  {v}
                </button>
              ))}
            </div>
            <button
              className="theme"
              aria-label={dark ? 'Use light mode' : 'Use dark mode'}
              onClick={theme}
            >
              {dark ? '☀' : '☾'}
            </button>
            <OidcLogout />

            <Link aria-label="Settings" href="/settings" data-frequency="high">
              ⚙
            </Link>
          </div>
        </div>

        <main id="main-content" tabIndex={-1} className="nexus-main">
          <div hidden={view !== 'Screen'} className="page-view">
            <SceneContext.Provider
              value={view === 'Screen' ? (): void => setView('3D Studio') : null}
            >
              {children}
            </SceneContext.Provider>
          </div>
          {view === '3D Studio' && (
            <Studio
              initial={Object.hasOwn(scenes, currentRoute) ? (currentRoute as SceneKey) : 'agents'}
            />
          )}
          {view === 'All 13' && (
            <>
              <h1>All screens</h1>
              <div className="atlas">
                {NAV_ITEMS.map((item) => (
                  <Link key={item.key} href={item.href} onClick={() => setView('Screen')}>
                    <svg
                      width="32"
                      height="32"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      fill="none"
                    >
                      <path d={icons[item.key]} />
                    </svg>
                    {item.code} · {item.label}
                  </Link>
                ))}
              </div>
            </>
          )}
          {view === 'Spec' && (
            <div className="incident-box">
              <h1>{activeItem?.label}</h1>
              <p>
                {[
                  'Access your workspace.',
                  'Investigate incidents and verify recovery.',
                  'Inspect agents and their handoffs.',
                  'Search runs and open replay details.',
                  'Review proposed actions and confirm decisions.',
                  'Manage account and service access.',
                  'Inspect latency across spans.',
                  'Compare quality scores and failed cases.',
                  'Inspect policies and audit events.',
                  'Test recovery scenarios.',
                  'Compare versions and rollout progress.',
                  'Review model spend and usage.',
                  'Inspect jobs that exhausted retries.',
                ][Number(activeItem?.code)] ?? 'Access your workspace.'}
              </p>
              <button onClick={() => setView('Screen')}>Return to screen</button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
