'use client';

/**
 * @nexus/web - Accessible Responsive Site Header & Navigation Shell
 * Implements Modern Web Guidance (navbar, css-layout, accessibility):
 * - Single <nav aria-label="Primary"> landmark across narrow and wide layouts
 * - ResizeObserver overflow detection toggles .is-wide without hardcoded breakpoints
 * - Popover attributes managed via setAttribute/removeAttribute to avoid React unknown-prop warnings
 * - Identifiable current page via aria-current="page" (underline + border + contrast >= 3:1)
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
  readonly label: string;
  readonly href: string;
}

interface DomElementLike {
  readonly clientWidth: number;
  readonly scrollWidth: number;
  readonly classList: {
    add(...tokens: string[]): void;
    remove(...tokens: string[]): void;
    contains(token: string): boolean;
  };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  matches?(selector: string): boolean;
  showPopover?(): void;
}

interface ResizeObserverInstanceLike {
  observe(target: unknown): void;
  disconnect(): void;
}

interface BrowserGlobalShape {
  readonly HTMLElement?: { readonly prototype: object } | undefined;
  readonly ResizeObserver?: (new (cb: () => void) => ResizeObserverInstanceLike) | undefined;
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

export function NexusNavShell({
  currentRoute,
  organizationName = 'NEXUS Platform',
  children,
}: NexusNavShellProps): JSX.Element {
  const headerRef = useRef<HTMLElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);
  const lastWideWidthRef = useRef<number>(0);

  const [isWide, setIsWide] = useState<boolean | null>(null);
  const [fallbackOpen, setFallbackOpen] = useState(false);

  const syncLayout = useCallback((): void => {
    const headerEl = headerRef.current as unknown as DomElementLike | null;
    const innerEl = innerRef.current as unknown as DomElementLike | null;
    const menuEl = menuRef.current as unknown as DomElementLike | null;
    const btnEl = menuBtnRef.current as unknown as DomElementLike | null;
    if (headerEl === null || innerEl === null || menuEl === null || btnEl === null) return;

    const currentWidth = headerEl.clientWidth;
    const currentlyWide = headerEl.classList.contains('is-wide');
    if (!currentlyWide && lastWideWidthRef.current > 0 && currentWidth < lastWideWidthRef.current) {
      return;
    }

    const nativePopover = supportsNativePopover();
    const wasPopoverOpen =
      nativePopover && typeof menuEl.matches === 'function' && menuEl.matches(':popover-open');

    headerEl.classList.add('is-measuring', 'is-wide');
    menuEl.removeAttribute('popover');

    const fitsInline = innerEl.scrollWidth <= innerEl.clientWidth + 2;

    if (fitsInline) {
      lastWideWidthRef.current = 0;
      headerEl.classList.add('is-wide');
      btnEl.removeAttribute('popovertarget');
      btnEl.removeAttribute('popovertargetaction');
      setIsWide(true);
      setFallbackOpen(false);
    } else {
      lastWideWidthRef.current = currentWidth;
      headerEl.classList.remove('is-wide');
      if (nativePopover) {
        menuEl.setAttribute('popover', 'auto');
        btnEl.setAttribute('popovertarget', 'nexus-primary-menu');
        btnEl.setAttribute('popovertargetaction', 'toggle');
        if (wasPopoverOpen && typeof menuEl.showPopover === 'function') {
          menuEl.showPopover();
        }
      } else {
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
    const globals = getBrowserGlobals();
    if (typeof globals.ResizeObserver !== 'function') return;

    syncLayout();
    const headerEl = headerRef.current;
    if (headerEl === null) return;

    const observer = new globals.ResizeObserver((): void => {
      lastWideWidthRef.current = 0;
      syncLayout();
    });
    observer.observe(headerEl);
    return (): void => {
      observer.disconnect();
    };
  }, [syncLayout]);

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
        <div ref={innerRef} className="nexus-header-inner">
          <a className="nexus-brand" href="/dashboard">
            <span className="nexus-brand-mark" aria-hidden="true">
              ◈
            </span>
            <span className="nexus-brand-text">NEXUS</span>
            <span className="nexus-brand-org">{organizationName}</span>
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
