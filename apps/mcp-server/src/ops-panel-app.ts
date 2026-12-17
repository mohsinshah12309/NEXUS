/**
 * @nexus/mcp-server - Self-Contained MCP App HTML Resource
 * Phase 66: Interactive Operations Panel rendered via SEP-1865 (`ui://nexus/ops-panel.html`)
 */

export const NEXUS_MCP_APP_RESOURCE_URI = 'ui://nexus/ops-panel.html';
export const NEXUS_MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

/**
 * Build a self-contained HTML5 document for the NEXUS Operations Panel MCP App.
 * Uses only inline CSS/JS (no external CDN dependencies) to satisfy default MCP App CSP (`default-src 'none'`),
 * binds Antigravity/SEP-1865 host theme tokens, and communicates over JSON-RPC `postMessage`.
 */
export function buildNexusOpsPanelHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>NEXUS Operations Panel</title>
  <style>
    :root {
      color-scheme: light dark;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 16px;
      background: var(--color-background-primary, #ffffff);
      color: var(--color-text-primary, #111827);
      font-family: var(--font-sans, system-ui, -apple-system, Segoe UI, Roboto, sans-serif);
      font-size: 13px;
      line-height: 1.45;
    }
    .shell {
      display: flex;
      flex-direction: column;
      gap: 12px;
      max-width: 960px;
      margin: 0 auto;
    }
    .header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    }
    .title-group {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .title {
      font-size: 15px;
      font-weight: 600;
      margin: 0;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      border: 1px solid var(--color-border-primary, #d1d5db);
      background: var(--color-background-secondary, #f9fafb);
      color: var(--color-text-secondary, #4b5563);
    }
    .badge.ok {
      color: var(--color-text-success, #065f46);
      background: var(--color-background-success, #ecfdf5);
      border-color: var(--color-border-success, #a7f3d0);
    }
    .badge.warn {
      color: var(--color-text-warning, #92400e);
      background: var(--color-background-warning, #fffbeb);
      border-color: var(--color-border-warning, #fde68a);
    }
    .badge.danger {
      color: var(--color-text-danger, #991b1b);
      background: var(--color-background-danger, #fef2f2);
      border-color: var(--color-border-danger, #fecaca);
    }
    .actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    button {
      cursor: pointer;
      border-radius: 6px;
      border: 1px solid var(--color-border-primary, #d1d5db);
      background: var(--color-background-secondary, #ffffff);
      color: var(--color-text-primary, #111827);
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 500;
    }
    button:hover:not(:disabled) {
      border-color: var(--color-ring-primary, #2563eb);
    }
    button:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    button.primary {
      background: var(--color-background-inverse, #111827);
      color: var(--color-text-inverse, #ffffff);
      border-color: transparent;
    }
    .metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 10px;
    }
    .card {
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--color-border-primary, #e5e7eb);
      background: var(--color-background-secondary, #f9fafb);
    }
    .card-label {
      font-size: 11px;
      color: var(--color-text-secondary, #6b7280);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .card-value {
      font-size: 20px;
      font-weight: 700;
      margin-top: 2px;
    }
    .tabs {
      display: flex;
      gap: 6px;
      border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
      padding-bottom: 6px;
    }
    .tab.active {
      background: var(--color-background-inverse, #111827);
      color: var(--color-text-inverse, #ffffff);
      border-color: transparent;
    }
    .banner {
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid var(--color-border-primary, #e5e7eb);
      background: var(--color-background-secondary, #f9fafb);
      font-size: 12px;
    }
    .banner.error {
      border-color: var(--color-border-danger, #fecaca);
      background: var(--color-background-danger, #fef2f2);
      color: var(--color-text-danger, #991b1b);
    }
    .list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--color-border-primary, #e5e7eb);
      background: var(--color-background-primary, #ffffff);
    }
    .row-main {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .row-title {
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .row-meta {
      font-size: 11px;
      color: var(--color-text-secondary, #6b7280);
    }
    .empty {
      padding: 20px;
      text-align: center;
      color: var(--color-text-secondary, #6b7280);
      border: 1px dashed var(--color-border-primary, #d1d5db);
      border-radius: 8px;
    }
  </style>
</head>
<body>
  <main class="shell">
    <header class="header">
      <div class="title-group">
        <h1 class="title">NEXUS Operations Panel</h1>
        <span id="mode-badge" class="badge">Connecting...</span>
      </div>
      <div class="actions">
        <button id="refresh-btn" type="button">Refresh</button>
        <button id="attach-btn" type="button" hidden>Attach Snapshot to Chat</button>
      </div>
    </header>

    <div id="status-banner" class="banner" hidden></div>

    <section class="metrics">
      <div class="card">
        <div class="card-label">Executions</div>
        <div id="metric-executions" class="card-value">0</div>
      </div>
      <div class="card">
        <div class="card-label">Pending Approvals</div>
        <div id="metric-approvals" class="card-value">0</div>
      </div>
      <div class="card">
        <div class="card-label">Agents</div>
        <div id="metric-agents" class="card-value">0</div>
      </div>
    </section>

    <nav class="tabs" aria-label="Operations views">
      <button class="tab active" data-tab="overview" type="button">Overview</button>
      <button class="tab" data-tab="executions" type="button">Executions</button>
      <button class="tab" data-tab="approvals" type="button">Approvals</button>
      <button class="tab" data-tab="agents" type="button">Agents</button>
    </nav>

    <section id="panel-content" class="list">
      <div class="empty">Waiting for NEXUS MCP tool snapshot...</div>
    </section>
  </main>

  <script>
    (function () {
      const state = {
        nextId: 1,
        pending: new Map(),
        activeTab: 'overview',
        snapshot: null,
        capabilities: {},
      };

      const modeBadge = document.getElementById('mode-badge');
      const statusBanner = document.getElementById('status-banner');
      const refreshBtn = document.getElementById('refresh-btn');
      const attachBtn = document.getElementById('attach-btn');
      const panelContent = document.getElementById('panel-content');
      const metricExecutions = document.getElementById('metric-executions');
      const metricApprovals = document.getElementById('metric-approvals');
      const metricAgents = document.getElementById('metric-agents');

      function applyHostContext(ctx) {
        if (!ctx || typeof ctx !== 'object') return;
        if (ctx.theme) {
          document.documentElement.dataset.theme = ctx.theme;
          document.documentElement.style.colorScheme = ctx.theme;
        }
        if (ctx.styles && ctx.styles.variables) {
          for (const [key, value] of Object.entries(ctx.styles.variables)) {
            if (typeof value === 'string') {
              document.documentElement.style.setProperty(key, value);
            }
          }
        }
      }

      function setBanner(text, isError) {
        if (!text) {
          statusBanner.hidden = true;
          statusBanner.textContent = '';
          statusBanner.className = 'banner';
          return;
        }
        statusBanner.hidden = false;
        statusBanner.textContent = text;
        statusBanner.className = isError ? 'banner error' : 'banner';
      }

      function sendRpcRequest(method, params) {
        const id = state.nextId++;
        return new Promise((resolve, reject) => {
          state.pending.set(id, { resolve, reject });
          window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
        });
      }

      function sendRpcNotification(method, params) {
        window.parent.postMessage({ jsonrpc: '2.0', method, params }, '*');
      }

      function extractItems(bucket) {
        if (!bucket) return [];
        if (Array.isArray(bucket)) return bucket;
        if (Array.isArray(bucket.items)) return bucket.items;
        return [];
      }

      function clearElement(el) {
        while (el.firstChild) el.removeChild(el.firstChild);
      }

      function createRow(titleText, metaText, badgeText, badgeKind, actionNodes) {
        const row = document.createElement('div');
        row.className = 'row';

        const main = document.createElement('div');
        main.className = 'row-main';

        const title = document.createElement('div');
        title.className = 'row-title';
        title.textContent = titleText;

        const meta = document.createElement('div');
        meta.className = 'row-meta';
        meta.textContent = metaText;

        main.appendChild(title);
        main.appendChild(meta);
        row.appendChild(main);

        const right = document.createElement('div');
        right.className = 'actions';
        if (badgeText) {
          const badge = document.createElement('span');
          badge.className = 'badge ' + (badgeKind || '');
          badge.textContent = badgeText;
          right.appendChild(badge);
        }
        for (const node of actionNodes || []) {
          right.appendChild(node);
        }
        row.appendChild(right);
        return row;
      }

      function makeActionButton(label, kind, onClick) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = kind || '';
        btn.textContent = label;
        btn.addEventListener('click', onClick);
        return btn;
      }

      async function decideApproval(approvalId, decision) {
        setBanner('Submitting ' + decision + ' for ' + approvalId + '...', false);
        try {
          const res = await sendRpcRequest('tools/call', {
            name: 'nexus_approval_decide',
            arguments: { approvalId, decision }
          });
          if (res && res.isError) {
            const msg = (res.content && res.content[0] && res.content[0].text) || 'Decision failed';
            setBanner(msg, true);
            return;
          }
          setBanner('Approval ' + approvalId + ' ' + decision + 'd.', false);
          await refreshSnapshot();
        } catch (err) {
          setBanner(err && err.message ? err.message : String(err), true);
        }
      }

      function render() {
        const snap = state.snapshot;
        if (!snap) return;

        const executions = extractItems(snap.executions);
        const approvals = extractItems(snap.pendingApprovals);
        const agents = extractItems(snap.agents);

        metricExecutions.textContent = String(executions.length);
        metricApprovals.textContent = String(approvals.length);
        metricAgents.textContent = String(agents.length);

        modeBadge.textContent = snap.readOnly ? 'Read-Only Guard Active' : 'Action Mode Enabled';
        modeBadge.className = snap.readOnly ? 'badge warn' : 'badge ok';

        clearElement(panelContent);
        const tab = state.activeTab;

        if (tab === 'overview' || tab === 'approvals') {
          if (approvals.length === 0 && tab === 'approvals') {
            const empty = document.createElement('div');
            empty.className = 'empty';
            empty.textContent = 'No pending approvals.';
            panelContent.appendChild(empty);
          } else {
            for (const apr of approvals.slice(0, tab === 'overview' ? 4 : 25)) {
              const id = String(apr.id || 'unknown');
              const approveBtn = makeActionButton('Approve', 'primary', () => decideApproval(id, 'approve'));
              const rejectBtn = makeActionButton('Reject', '', () => decideApproval(id, 'reject'));
              if (snap.readOnly) {
                approveBtn.title = 'MCP server is in read-only mode';
                rejectBtn.title = 'MCP server is in read-only mode';
              }
              panelContent.appendChild(
                createRow(
                  String(apr.action || id),
                  'Approval ' + id + ' • risk=' + String(apr.riskLevel || 'unknown'),
                  String(apr.status || 'pending'),
                  'warn',
                  [approveBtn, rejectBtn]
                )
              );
            }
          }
        }

        if (tab === 'overview' || tab === 'executions') {
          if (executions.length === 0 && tab === 'executions') {
            const empty = document.createElement('div');
            empty.className = 'empty';
            empty.textContent = 'No executions found.';
            panelContent.appendChild(empty);
          } else {
            for (const ex of executions.slice(0, tab === 'overview' ? 5 : 25)) {
              const status = String(ex.status || 'unknown');
              const badgeKind = status === 'completed' ? 'ok' : status === 'failed' ? 'danger' : 'warn';
              panelContent.appendChild(
                createRow(
                  'Execution ' + String(ex.id || 'unknown'),
                  'Agent: ' + String(ex.agentId || 'unassigned') + (ex.startedAt ? ' • ' + String(ex.startedAt) : ''),
                  status,
                  badgeKind,
                  []
                )
              );
            }
          }
        }

        if (tab === 'agents') {
          if (agents.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'empty';
            empty.textContent = 'No agents registered.';
            panelContent.appendChild(empty);
          } else {
            for (const ag of agents.slice(0, 25)) {
              const status = String(ag.status || 'draft');
              panelContent.appendChild(
                createRow(
                  String(ag.name || ag.id || 'agent'),
                  'ID: ' + String(ag.id || 'unknown') + ' • v' + String(ag.version || 1),
                  status,
                  status === 'production' ? 'ok' : '',
                  []
                )
              );
            }
          }
        }

        if (panelContent.childElementCount === 0) {
          const empty = document.createElement('div');
          empty.className = 'empty';
          empty.textContent = 'No operational records returned.';
          panelContent.appendChild(empty);
        }
      }

      async function refreshSnapshot() {
        refreshBtn.disabled = true;
        try {
          const res = await sendRpcRequest('tools/call', {
            name: 'nexus_ops_panel',
            arguments: { view: state.activeTab }
          });
          if (res && res.structuredContent) {
            state.snapshot = res.structuredContent;
            render();
            setBanner('', false);
          } else if (res && res.isError) {
            const msg = (res.content && res.content[0] && res.content[0].text) || 'Refresh failed';
            setBanner(msg, true);
          }
        } catch (err) {
          setBanner(err && err.message ? err.message : String(err), true);
        } finally {
          refreshBtn.disabled = false;
        }
      }

      window.addEventListener('message', (event) => {
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;

        if (Object.prototype.hasOwnProperty.call(msg, 'id') && state.pending.has(msg.id)) {
          const entry = state.pending.get(msg.id);
          state.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(msg.error.message || 'MCP App JSON-RPC error'));
          } else {
            entry.resolve(msg.result);
          }
          return;
        }

        if (msg.method === 'ui/notifications/tool-input') {
          const view = msg.params && msg.params.arguments && msg.params.arguments.view;
          if (typeof view === 'string') {
            state.activeTab = view;
          }
        } else if (msg.method === 'ui/notifications/tool-result') {
          const result = msg.params;
          if (result && result.structuredContent) {
            state.snapshot = result.structuredContent;
            if (typeof result.structuredContent.view === 'string') {
              state.activeTab = result.structuredContent.view;
            }
            render();
          }
        } else if (msg.method === 'ui/notifications/host-context-changed') {
          applyHostContext(msg.params);
        }
      });

      document.querySelectorAll('.tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.tab').forEach((other) => other.classList.remove('active'));
          btn.classList.add('active');
          state.activeTab = btn.getAttribute('data-tab') || 'overview';
          render();
        });
      });

      refreshBtn.addEventListener('click', () => {
        void refreshSnapshot();
      });

      attachBtn.addEventListener('click', () => {
        if (!state.snapshot) return;
        const summary =
          'NEXUS Ops Snapshot (' +
          (state.snapshot.generatedAt || '') +
          '): executions=' +
          extractItems(state.snapshot.executions).length +
          ', pendingApprovals=' +
          extractItems(state.snapshot.pendingApprovals).length +
          ', agents=' +
          extractItems(state.snapshot.agents).length;
        void sendRpcRequest('ui/update-model-context', {
          content: [{ type: 'text', text: summary }]
        }).then(() => setBanner('Snapshot attached to next message context.', false));
      });

      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => {
          sendRpcNotification('ui/notifications/size-changed', {
            height: document.documentElement.scrollHeight,
            width: document.documentElement.scrollWidth
          });
        });
        observer.observe(document.body);
      }

      sendRpcRequest('ui/initialize', {
        appInfo: { name: 'nexus-ops-panel', version: '1.0.0' },
        appCapabilities: {},
        protocolVersion: '2026-01-26'
      })
        .then((initResult) => {
          state.capabilities = (initResult && initResult.hostCapabilities) || {};
          applyHostContext(initResult && initResult.hostContext);
          if (state.capabilities.updateModelContext) {
            attachBtn.hidden = false;
          }
          sendRpcNotification('ui/notifications/initialized', {});
          if (modeBadge.textContent === 'Connecting...') {
            modeBadge.textContent = 'Connected';
          }
        })
        .catch((err) => {
          modeBadge.textContent = 'Init Failed';
          modeBadge.className = 'badge danger';
          setBanner(err && err.message ? err.message : String(err), true);
        });
    })();
  </script>
</body>
</html>`;
}
