# Phase 92: incident resource ABAC

Added a reusable exact-match resource authorization evaluator and wired it into the existing runtime tool authorization boundary. Requests must match the active tenant, registered action, recognized environment (when supplied), incident resource list and current resource scopes. Unknown actions, wildcard-like prefixes, conflicting tenant attributes and resources outside the incident fail closed. Resource:* does not bypass incident scope. Existing current grants, policies, approvals and irreversible-action restrictions remain enforced before the adapter runs.

Verification: workspace build passed; 30 policy, worker authorization and actual incident evaluation tests passed; scoped lint passed with zero warnings. New tests exercise cross-tenant attributes, unknown environment/action, prefix tricks, scope denial and wildcard grants targeting unrelated resources. No external services, deployment or push.

This phase strengthens the worker tool boundary; existing API resource-store tenant filters remain in place. Incident services are the authorized execution context supplied by the control plane.

VERDICT: PASS
