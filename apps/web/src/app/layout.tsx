import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import './globals.css';
import '@fontsource-variable/plus-jakarta-sans/index.css';
import './workspace.css';
import './studio.css';

export const metadata: Metadata = {
  title: 'NEXUS — AI Agent Reliability & Operations Platform',
  description:
    'Durable agent workflows, policy-as-code governance, distributed tracing, cost budgets, evaluations, and canary release management.',
};

export const viewport: Viewport = {
  colorScheme: 'light',
  themeColor: '#ffffff',
};

export interface RootLayoutProps {
  readonly children: ReactNode;
}

export default function RootLayout({ children }: RootLayoutProps): JSX.Element {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
