'use client';
import { useEffect, useRef, useState } from 'react';
import type { BufferGeometry, Mesh } from 'three';
type StageElement = HTMLDivElement & {
  clientWidth: number;
  clientHeight: number;
  append(canvas: HTMLCanvasElement): void;
  removeChild(canvas: HTMLCanvasElement): void;
};
const browser = globalThis as unknown as {
  matchMedia(query: string): { matches: boolean };
  devicePixelRatio: number;
  ResizeObserver: new (callback: () => void) => {
    observe(el: StageElement): void;
    disconnect(): void;
  };
};
export function Studio(): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const [paused, pause] = useState(false);
  const [model, select] = useState('Orchestration');
  const [fallback, fail] = useState(false);
  const reset = useRef<() => void>(() => undefined);
  const stop = useRef(false);
  useEffect(() => {
    pause(browser.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, []);
  useEffect(() => {
    stop.current = paused;
  }, [paused]);
  useEffect(() => {
    let closed = false;
    let dispose = (): void => undefined;
    void Promise.all([import('three'), import('three/examples/jsm/controls/OrbitControls.js')])
      .then(([T, { OrbitControls }]) => {
        const el = host.current as StageElement | null;
        if (closed || !el) return;
        const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
        renderer.setPixelRatio(Math.min(2, browser.devicePixelRatio));
        el.append(renderer.domElement);
        const scene = new T.Scene(),
          camera = new T.PerspectiveCamera(39, 1, 0.1, 100);
        camera.position.set(0, 3.7, 8);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enablePan = false;
        controls.minDistance = 5;
        controls.maxDistance = 16;
        const system = new T.Group();
        scene.add(system, new T.HemisphereLight(0xffffff, 0x6967be, 2));
        for (const [x, y, z] of [
          [4, 6, 3],
          [-4, 2, -3],
          [0, -2, 4],
        ] as const) {
          const light = new T.DirectionalLight(x === 0 ? 0x8273ff : 0xffffff, 2.8);
          light.position.set(x, y, z);
          scene.add(light);
        }
        const grid = new T.GridHelper(30, 50, 0xb0b6cf, 0xd2d6e5);
        grid.position.y = -1.3;
        scene.add(grid);
        const materials = [0x5240e3, 0x263859, 0xe6edff, 0x21bfaa].map(
          (color) => new T.MeshStandardMaterial({ color, metalness: 0.38, roughness: 0.24 })
        );
        function part(geometry: BufferGeometry, index: number, parent = system): Mesh {
          const mesh = new T.Mesh(geometry, materials[index]);
          parent.add(mesh);
          return mesh;
        }
        function ring(radius: number, color: number, parent = system): void {
          part(new T.TorusGeometry(radius, 0.019, 10, 112), color, parent).rotation.x = Math.PI / 2;
        }
        const shield = model === 'Policy';
        const core = part(
          shield
            ? new T.OctahedronGeometry(1.16)
            : model === 'Recovery'
              ? new T.TorusKnotGeometry(0.62, 0.21, 140, 20)
              : new T.DodecahedronGeometry(0.94),
          shield ? 3 : 2
        );
        ring(1.26, 0, undefined);
        part(new T.TorusGeometry(1.15, 0.037, 12, 100), 0).rotation.y = 0.7;
        ring(2.37, 2);
        for (let i = 0; i < 3; i++) {
          const node = new T.Group(),
            a = (i * 2 * Math.PI) / 3;
          node.position.set(2.37 * Math.sin(a), 0, 2.37 * Math.cos(a));
          system.add(node);
          part(new T.IcosahedronGeometry(0.36, 2), i === 1 ? 0 : 1, node);
          ring(0.5, 2, node);
        }
        const bead = new T.SphereGeometry(0.044, 8, 8);
        for (let i = 0; i < 48; i++)
          part(bead, i % 4).position.set(
            2.37 * Math.sin(i),
            0.19 * Math.cos(i * 5),
            2.37 * Math.cos(i)
          );
        reset.current = (): void => {
          controls.reset();
          system.rotation.y = core.rotation.y = 0;
        };
        const resize = new browser.ResizeObserver(() => {
          camera.aspect = el.clientWidth / Math.max(el.clientHeight, 1);
          camera.zoom = Math.min(1, camera.aspect);
          camera.updateProjectionMatrix();
          renderer.setSize(el.clientWidth, el.clientHeight);
        });
        resize.observe(el);
        let last = 0;
        renderer.setAnimationLoop((time) => {
          if (time - last < 32) return;
          const delta = Math.min(time - last, 64) / 1000;
          last = time;
          if (!stop.current) {
            system.rotation.y += delta * 0.24;
            core.rotation.y -= delta * 0.68;
          }
          renderer.render(scene, camera);
        });
        dispose = (): void => {
          renderer.setAnimationLoop(null);
          resize.disconnect();
          controls.dispose();
          scene.traverse((obj) => {
            if (obj instanceof T.Mesh || obj instanceof T.GridHelper) obj.geometry.dispose();
          });
          grid.material.dispose();
          materials.forEach((m) => m.dispose());
          renderer.dispose();
          el.removeChild(renderer.domElement);
        };
      })
      .catch(() => {
        if (!closed) fail(true);
      });
    return (): void => {
      closed = true;
      dispose();
    };
  }, [model]);
  return (
    <div className="studio">
      <h1>3D Studio</h1>
      <p>Explore the investigation workflow. Drag to orbit and scroll to zoom.</p>
      <div className="switches">
        {['Orchestration', 'Policy', 'Recovery'].map((x) => (
          <button key={x} aria-pressed={x === model} onClick={() => select(x)}>
            {x}
          </button>
        ))}
      </div>
      <div className="stage" ref={host}>
        {fallback && <div>WebGL unavailable · Triage → Review → Verify</div>}
      </div>
      <div className="incident-actions">
        <button disabled={fallback} onClick={() => pause(!paused)}>
          {paused ? 'Play' : 'Pause'}
        </button>
        <button disabled={fallback} onClick={() => reset.current()}>
          Reset view
        </button>
        <span>
          {model === 'Policy'
            ? 'An operator approves changes before execution.'
            : model === 'Recovery'
              ? 'A health check verifies the fix.'
              : 'Three agents share one durable workflow.'}
        </span>
      </div>
    </div>
  );
}
