'use client';
import { createContext, useContext, type ReactNode, useEffect, useRef, useState } from 'react';
import type { BufferGeometry, Mesh } from 'three';

import { scenes, buildScene, type SceneKey } from './scenes';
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
export const SceneContext = createContext<(() => void) | null>(null);
export function SceneIntro({
  route,
  children,
}: {
  route: SceneKey;
  children: ReactNode;
}): JSX.Element {
  const open = useContext(SceneContext);
  return (
    <div className="scene-intro">
      <header>
        <small>{scenes[route][0]}</small>
        {children}
        <p>{scenes[route][1]}</p>
      </header>
      {open && <Studio initial={route} open={open} />}
    </div>
  );
}
export function Studio({
  initial = 'agents',
  open,
}: {
  initial?: SceneKey;
  open?: () => void;
}): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const [paused, pause] = useState(false);
  const [model, select] = useState<SceneKey>(initial);
  const embedded = open !== undefined;
  const [show, toggle] = useState(true);
  const [value, change] = useState(initial === 'releases' ? 30 : 0);
  const amount = useRef(0),
    pulse = useRef(0);
  useEffect(() => {
    amount.current = value / 100;
  }, [value]);
  useEffect(() => {
    change(model === 'releases' ? 30 : 0);
    pulse.current = 0;
    fail(false);
  }, [model]);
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
        grid.position.y = -1.52;
        grid.material.transparent = true;
        grid.material.opacity = 0.28;
        scene.add(grid);
        const materials = [0x7554ef, 0x394962, 0xe3e8f6, 0x19aca1, 0xf39a39, 0x7e62ff].map(
          (color) =>
            new T.MeshStandardMaterial({
              color,
              metalness: 0.38,
              roughness: 0.21,
              wireframe: color === 0x7e62ff,
            })
        );
        function part(geometry: BufferGeometry, index: number, parent = system): Mesh {
          const mesh = new T.Mesh(geometry, materials[index]);
          parent.add(mesh);
          return mesh;
        }
        const animate = buildScene(T, model, system, part);
        let elapsed = 0;
        reset.current = (): void => {
          controls.reset();
          elapsed = 0;
          pulse.current = 0;
        };
        const resize = new browser.ResizeObserver(() => {
          camera.aspect = el.clientWidth / Math.max(el.clientHeight, 1);
          camera.zoom = Math.min(embedded ? 1.06 : 1.18, camera.aspect * 0.86);
          camera.updateProjectionMatrix();
          renderer.setSize(el.clientWidth, el.clientHeight);
        });
        resize.observe(el);
        let last = 0;
        renderer.setAnimationLoop((time) => {
          if (time - last < 32) return;
          const delta = Math.min(time - last, 64) / 1000;
          last = time;
          if (!el.clientWidth) return;
          if (!stop.current) {
            elapsed += delta;
            pulse.current = Math.max(0, pulse.current - delta * 0.7);
          }
          animate(
            elapsed,
            model === 'failure-lab' ? Math.sin(Math.PI * pulse.current) : amount.current
          );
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
  }, [model, embedded]);
  return (
    <div className={embedded ? 'studio embedded' : 'studio expanded'}>
      {!embedded && (
        <>
          <h1>3D Spatial Studio</h1>
          <label>
            Workflow scene{' '}
            <select
              value={model}
              onChange={(e) => select((e.currentTarget as unknown as { value: SceneKey }).value)}
            >
              {(Object.keys(scenes) as SceneKey[]).map((x) => (
                <option key={x} value={x}>
                  {scenes[x][2]}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <div className="viewport">
        <div className="stage" ref={host}>
          {fallback && <p role="status">WebGL unavailable. {scenes[model][3]}</p>}
        </div>
        <div className="scene-caption">
          <strong>{scenes[model][2]}</strong>
          <span>{scenes[model][3]}</span>
        </div>
        {!fallback && (
          <div className="scene-controls">
            <button aria-expanded={show} onClick={() => toggle(!show)}>
              {show ? '⌄ Hide controls' : '⌃ Show controls'}
            </button>
            {show && (
              <div className="scene-dock">
                <button onClick={() => pause(!paused)}>{paused ? '▷ Play' : 'Ⅱ Pause'}</button>
                <button
                  onClick={() => {
                    reset.current();
                    change(model === 'releases' ? 30 : 0);
                  }}
                >
                  ↺ Reset view
                </button>
                {model === 'approvals' && (
                  <button aria-pressed={value === 100} onClick={() => change(value ? 0 : 100)}>
                    {value ? 'Lock preview' : 'Unlock preview'}
                  </button>
                )}
                {model === 'failure-lab' && (
                  <button
                    onClick={() => {
                      pulse.current = 1;
                      pause(false);
                    }}
                  >
                    Inject pulse
                  </button>
                )}
                {model === 'releases' && (
                  <label>
                    Canary {value}%{' '}
                    <input
                      type="range"
                      value={value}
                      step={10}
                      onChange={(e) =>
                        change(Number((e.currentTarget as unknown as { value: string }).value))
                      }
                    />
                  </label>
                )}
                {embedded && (
                  <button className="expand" onClick={open}>
                    ↗ 3D Studio
                  </button>
                )}
                <span>Drag to orbit · Scroll to zoom</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
