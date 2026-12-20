'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
/**
 * @nexus/web - Sign In Page (/login)
 * Phase 49: Frontend Next.js Initialization
 */

import { LoginForm } from '../../components/auth/LoginForm';
import { NexusNavShell } from '../../components/layout/NexusNavShell';

export default function LoginPage(): JSX.Element {
  const router = useRouter();
  useEffect(() => {
    router.prefetch('/dashboard');
  }, [router]);
  return (
    <NexusNavShell currentRoute="login">
      <div className="sign-panel">
        <div className="welcome-art">
          <span>NEXUS</span>
          <h2>From alert to recovery.</h2>
          <p>Investigate a simulated outage, review the proposed fix and verify recovery.</p>
        </div>
        <LoginForm onSignedIn={() => router.replace('/dashboard')} />
      </div>
    </NexusNavShell>
  );
}
