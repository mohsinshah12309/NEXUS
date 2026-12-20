import type * as Three from 'three';
export const scenes = {
  agents: [
    'Orchestration · Multi-agent roster',
    'Inspect registered agent roles, human operators, and the incident resolution workflow.',
    'Multi-Agent Orchestration',
    'Three agents orbit a durable workflow hub',
  ],
  executions: [
    'Execution explorer',
    'Search workflow runs by input, output, error or tool and inspect their traces.',
    'Durable Execution Stream',
    'Parallel workflow lanes passing through policy gates',
  ],
  approvals: [
    'Human-in-the-loop governance',
    'Review proposed changes and their evidence before they run.',
    'Two-Step Approval Vault',
    'A preview of the human review gate',
  ],
  settings: [
    'Workspace administration',
    'Manage account access, model providers, service availability and budget limits.',
    'Control Plane Architecture',
    'Access, providers, policy and budget layers',
  ],
  traces: [
    'Distributed tracing',
    'Compare span timings and follow the critical path across services.',
    'Volumetric Trace Waterfall',
    'Span latency and depth across services',
  ],
  evaluations: [
    'Evaluation quality center',
    'Track regression tests, score drift and tool output failures.',
    'Evaluation Quality & Drift Surface',
    'Score variation against an amber threshold',
  ],
  security: [
    'Policy-as-code governance',
    'Review policy violations, tool permissions and agent safeguards.',
    'Policy-as-Code Shield',
    'A protective boundary around agent tools',
  ],
  'failure-lab': [
    'Chaos engineering · Practice sandbox',
    'Test how agents recover from timeouts, rate limits and failed health checks.',
    'Chaos Containment Chamber',
    'A lattice absorbing a simulated fault',
  ],
  releases: [
    'Release audit & canary rollouts',
    'Review readiness, compare agent versions and plan a gradual rollout.',
    'Canary Traffic Prism',
    'A simulated split between baseline and candidate',
  ],
  costs: [
    'Spend governance & token attribution',
    'Compare model pricing, daily usage and budget limits.',
    'Token Spend Skyline',
    'Illustrative daily costs below a budget ceiling',
  ],
  dlq: [
    'Dead-letter queue',
    'Inspect jobs that exhausted retries and review recovery options.',
    'Dead-Letter Quarantine Vault',
    'Isolated jobs awaiting diagnosis and replay',
  ],
} as const;
export type SceneKey = keyof typeof scenes;
type Group = Three.Group;
type Mesh = Three.Mesh;
type BufferGeometry = Three.BufferGeometry;
type Engine = typeof Three;
type Part = (geometry: BufferGeometry, index: number, parent?: Group) => Mesh;
export function buildScene(
  T: Engine,
  model: SceneKey,
  system: Group,
  part: Part
): (t: number, value: number) => void {
  const pi = Math.PI;
  const cube = new T.BoxGeometry();
  const sphere = new T.SphereGeometry(0.075, 12, 10);
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number
  ): Mesh {
    const m = part(cube, color);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    return m;
  }
  function hoop(radius: number, color: number, parent = system): Mesh {
    const m = part(new T.TorusGeometry(radius, 0.023, 10, 100), color, parent);
    m.rotation.x = pi / 2;
    return m;
  }
  const moves: Array<(t: number, value: number) => void> = [];
  system.rotation.y = -0.35;
  if (model === 'agents' || model === 'security') {
    const core = part(new T.DodecahedronGeometry(0.85), 2);
    hoop(1.2, 2).rotation.z = 0.2;
    const loop = hoop(1.06, 0);
    loop.rotation.set(0, 0.65, 0);
    if (model === 'security') {
      const cage = part(new T.IcosahedronGeometry(1.72, 1), 5);
      hoop(1.78, 3);
      moves.push((t) => {
        cage.rotation.y = -t * 0.16;
      });
    } else {
      hoop(2.35, 2);
      for (let i = 0; i < 3; i++) {
        const node = new T.Group(),
          a = (i * 2 * pi) / 3;
        node.position.set(2.35 * Math.sin(a), 0, 2.35 * Math.cos(a));
        system.add(node);
        part(new T.IcosahedronGeometry(0.37, 2), 1, node);
        hoop(0.5, 2, node);
        const belt = part(new T.TorusGeometry(0.41, 0.066, 6, 48, pi * 1.56), 2, node);
        belt.rotation.x = pi / 2;
      }
      for (let i = 0; i < 35; i++)
        part(sphere, 0).position.set(
          2.35 * Math.sin(i),
          0.18 * Math.cos(i * 5),
          2.35 * Math.cos(i)
        );
      moves.push((t) => {
        system.rotation.y = -0.35 + t * 0.22;
      });
    }
    moves.push((t) => {
      core.rotation.y = -t * 0.45;
    });
  } else if (model === 'approvals' || model === 'dlq') {
    box(0, -0.3, 0, 2.8, 1.86, 1.32, 1);
    box(0, -0.3, 0.69, 2.58, 1.67, 0.13, 2);
    const door = box(0, -0.3, 0.8, 2.36, 1.43, 0.15, 0);
    const lock = part(new T.TorusGeometry(0.74, 0.14, 16, 60, pi), 2);
    lock.position.y = 0.63;
    for (const x of [-0.74, 0.74]) box(x, 0.63, 0, 0.28, 0.38, 0.28, 2);
    if (model === 'dlq') {
      for (let i = -1; i <= 1; i++) box(i * 0.65, -0.3, 0.93, 0.44, 0.84, 0.1, 4);
    } else {
      const dial = hoop(0.46, 2);
      dial.rotation.x = 0;
      dial.position.set(0, -0.3, 0.96);
      box(0, -0.3, 1, 0.23, 0.57, 0.12, 1);
    }
    moves.push((t, v) => {
      lock.position.y = 0.63 + v * 0.45;
      door.position.z = 0.8 + 0.025 * Math.sin(t);
      system.rotation.y = -0.34 + Math.sin(t * 0.5) * 0.16;
    });
  } else if (model === 'settings') {
    for (let i = 0; i < 4; i++) {
      const layer = box(0, i * 0.54 - 0.8, 0, 2.9, 0.18, 2.2, [1, 0, 3, 2][i] ?? 1);
      moves.push((t) => {
        layer.position.y = i * 0.54 - 0.8 + 0.08 * Math.sin(t + i);
        layer.rotation.y = 0.12 * Math.cos(t * 0.65 + i);
      });
    }
  } else if (model === 'costs' || model === 'evaluations') {
    const cost = model === 'costs';
    const size = cost ? 14 : 24;
    for (let i = 0; i < size; i++)
      for (let j = 0; j < (cost ? 1 : 13); j++) {
        const h = cost
          ? 0.38 + 1.6 * (1 + Math.sin(i * 7.9)) * 0.5
          : 0.9 + 0.4 * Math.sin(i * 0.37 + j * 0.42) + 0.28 * Math.cos(j * 0.8);
        const step = 5 / size;
        const bar = box(
          (i - size / 2 + 0.5) * step,
          h / 2 - 0.9,
          cost ? 0 : (j - 6) * step,
          step * 0.84,
          h,
          cost ? 0.65 : step * 0.84,
          h > 1.24 ? 3 : 0
        );
        moves.push((t) => {
          bar.scale.y = h + 0.08 * Math.sin(t + i);
          bar.position.y = bar.scale.y / 2 - 0.9;
        });
      }
    box(0, cost ? 1.22 : 0.4, 0, 5.4, 0.032, 0.045, 4);
  } else if (model === 'failure-lab') {
    for (let i = -2; i <= 2; i++)
      for (let j = -2; j <= 2; j++)
        for (let k = -2; k <= 2; k++) {
          const p = new T.Vector3(i, j, k).multiplyScalar(0.54);
          const m = part(cube, i === 0 && j === 0 ? 4 : (i + j + k) % 2 === 0 ? 0 : 2);
          m.scale.setScalar(0.34);
          moves.push((t, v) => {
            m.position.copy(p).multiplyScalar(1 + 0.04 * Math.cos(t + p.length()) + 0.42 * v);
          });
        }
    moves.push((t) => {
      system.rotation.y = t * 0.22;
    });
  } else if (model === 'traces') {
    for (let i = 0; i < 7; i++) {
      const width = i === 0 ? 5 : 1.1 + Math.abs(Math.sin(i)) * 1.5;
      const bar = box(
        i === 0 ? 0 : (i - 3) * 0.48,
        1.15 - i * 0.32,
        (i - 3) * 0.18,
        width,
        0.22,
        0.36,
        i % 4
      );
      moves.push((t) => {
        bar.position.z = (i - 3) * 0.18 + 0.08 * Math.sin(t + i);
      });
    }
  } else {
    const split = model === 'releases';
    if (split) part(new T.CylinderGeometry(0.83, 0.83, 1.42, 3), 0).rotation.y = pi / 2;
    else
      for (const x of [-1.4, 0, 1.4]) {
        const gate = hoop(1.23, 0);
        gate.rotation.set(0, pi / 2, 0);
        gate.position.x = x;
      }
    for (let i = 0; i < 60; i++) {
      const dot = part(sphere, i % 3);
      moves.push((t, v) => {
        const x = ((t * 1.5 + i * 0.397) % 6) - 3;
        dot.position.set(
          x,
          split ? Math.max(0, x) * (i % 10 < v * 10 ? 0.45 : -0.45) : ((i % 3) - 1) * 0.74,
          Math.sin(i) * 0.12
        );
      });
    }
  }
  return (t, v) => moves.forEach((move) => move(t, v));
}
