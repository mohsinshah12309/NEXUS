/**
 * @nexus/web - Sign In Page (/login)
 * Phase 49: Frontend Next.js Initialization
 */

import { LoginForm } from '../../components/auth/LoginForm';
import { NexusNavShell } from '../../components/layout/NexusNavShell';

export default function LoginPage(): JSX.Element {
  return (
    <NexusNavShell currentRoute="dashboard">
      <div style={{ maxInlineSize: '30rem', marginInline: 'auto', paddingBlock: '1.5rem' }}>
        <LoginForm />
      </div>
    </NexusNavShell>
  );
}
