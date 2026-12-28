import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

export type Point2D = [number, number];
export type ShapeContours = Point2D[][];

export const ORIGIN_SHAPES: ShapeContours[] = [
  [[[123.8,-80.6],[105.4,-67.2],[103.6,-67.2],[71.9,-87.9],[13.0,-123.2],[-10.1,-138.2],[29.8,-138.4],[32.6,-137.6],[123.5,-81.6]]],
  [[[-91.9,-55.6],[-91.5,-56.8],[-59.0,-78.9],[-28.1,-101.6],[-26.1,-100.0],[-13.8,-80.0],[-67.5,-40.1],[-68.8,-40.1]]],
  [[[57.8,-4.9],[55.2,-5.6],[53.8,-7.8],[54.2,-10.2],[56.1,-11.9],[59.1,-11.8],[60.9,-10.0],[60.6,-6.8]]],
  [[[30.5,10.6],[30.5,-11.1],[36.1,-11.2],[36.9,0.2],[44.9,-11.2],[50.5,-11.4],[50.8,10.5],[44.8,10.5],[44.8,0.6],[43.9,-0.4],[36.1,10.6]]],
  [[[21.9,10.9],[21.2,-10.4],[22.1,-11.6],[26.5,-11.5],[27.5,-10.1],[27.4,10.1],[26.5,10.9]]],
  [[[-12.0,10.9],[-12.4,-10.9],[-7.1,-11.5],[-6.2,-10.6],[-6.2,10.4]]],
  [
    [[-31.6,10.8],[-32.0,-10.9],[-26.1,-11.1],[-25.9,-3.9],[-25.0,-3.4],[-19.9,-11.4],[-14.1,-11.5],[-13.9,-10.1],[-18.2,-3.1],[-14.0,1.6],[-13.8,4.5],[-14.8,7.5],[-17.2,9.9],[-19.9,10.8]],
    [[-25.6,5.4],[-21.1,5.5],[-20.0,4.1],[-20.2,2.5],[-22.0,1.5],[-25.4,1.6]],
  ],
  [[[4.1,10.8],[0.0,8.8],[-3.0,5.4],[-4.2,2.5],[-4.1,-3.4],[-2.2,-7.1],[2.5,-10.8],[5.5,-11.6],[11.8,-11.0],[14.6,-9.5],[18.0,-5.5],[19.0,-2.8],[18.9,1.2],[6.9,1.5],[6.5,-2.9],[11.8,-2.9],[12.4,-3.8],[9.8,-5.8],[6.0,-6.0],[2.2,-3.0],[2.1,2.1],[4.8,5.1],[7.1,5.8],[10.4,5.0],[12.8,3.2],[18.5,3.6],[18.2,5.0],[15.6,8.4],[11.6,10.6]]],
  [
    [[-47.0,11.2],[-50.9,10.5],[-56.0,6.9],[-58.1,3.1],[-58.4,-2.4],[-57.0,-6.1],[-54.0,-9.4],[-49.0,-11.5],[-44.6,-11.6],[-40.2,-10.1],[-36.1,-6.4],[-34.5,-2.5],[-34.5,2.1],[-36.2,6.0],[-39.0,8.8],[-42.4,10.6]],
    [[-46.9,5.8],[-43.4,4.9],[-40.6,1.2],[-41.4,-3.5],[-45.1,-6.0],[-49.8,-5.2],[-52.4,-1.0],[-51.1,3.5]],
  ],
  [[[95.9,42.6],[94.6,42.8],[70.8,24.5],[70.5,-40.4],[49.8,-54.6],[1.1,-84.5],[-37.9,-136.9],[-38.6,-133.5],[-38.8,-113.4],[-102.8,-67.2],[-105.1,-66.6],[-124.8,-79.1],[-125.2,-80.5],[-40.0,-138.8],[-38.2,-138.8],[95.6,-54.4]]],
  [[[133.4,74.8],[111.0,58.5],[111.1,-55.4],[112.2,-57.0],[134.0,-71.6],[134.4,73.6]]],
  [[[-134.1,74.8],[-134.5,-71.2],[-133.6,-71.6],[-111.8,-56.0],[-111.4,57.5],[-111.9,59.0]]],
  [[[14.9,79.1],[15.1,78.0],[70.1,40.5],[92.8,54.6],[91.0,56.8],[29.8,100.4],[28.6,100.0]]],
  [[[121.5,82.8],[62.8,125.8],[39.8,141.8],[38.4,141.8],[-95.6,53.5],[-95.8,-43.4],[-81.1,-34.6],[-71.8,-27.6],[-71.8,38.6],[-58.1,48.0],[0.1,84.2],[11.1,98.9],[37.8,138.8],[38.6,138.2],[38.9,113.8],[63.4,96.9],[100.9,68.8],[103.8,69.8],[121.5,81.6]]],
  [[[9.4,141.8],[-38.8,141.5],[-123.0,84.5],[-100.0,70.0],[-34.2,112.4]]],
];

interface Origin3DLogoProps {
  className?: string;
}

export const Origin3DLogo: React.FC<Origin3DLogoProps> = ({ className = '' }) => {
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.style.display = 'block';
    box.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 1, 5000);

    // Subtle monochrome metallic materials so 3D depth reads clearly in the background
    // without competing with pure #ffffff foreground hero typography
    const materials = [
      new THREE.MeshStandardMaterial({ color: 0xb8b8b8, roughness: 0.42, metalness: 0.35 }),
      new THREE.MeshStandardMaterial({ color: 0x4f4f4f, roughness: 0.3, metalness: 0.72 }),
    ];

    const logo = new THREE.Group();
    const geometries: THREE.BufferGeometry[] = [];

    const toVectors = (pts: Point2D[]) => pts.map(([x, y]) => new THREE.Vector2(x, y));

    for (const [outer, ...holes] of ORIGIN_SHAPES) {
      const shape = new THREE.Shape(toVectors(outer));
      shape.holes = holes.map((h) => new THREE.Path(toVectors(h)));
      const isText = outer.every(([x, y]) => Math.abs(x) < 75 && Math.abs(y) < 20);
      const depth = isText ? 18 : 38;
      const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
      geo.translate(0, 0, -depth / 2);
      geometries.push(geo);
      logo.add(new THREE.Mesh(geo, materials));
    }

    const ambient = new THREE.AmbientLight(0xffffff, 0.85);
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(1.5, 1.5, 2.2);
    const rimLight = new THREE.DirectionalLight(0xd4d4d4, 1.6);
    rimLight.position.set(-2, -1, -1.2);
    scene.add(logo, ambient, keyLight, rimLight);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(box.clientWidth, 1);
      const h = Math.max(box.clientHeight, 1);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.position.z = 660 / Math.min(1, camera.aspect);
      // Offset toward the right on wide desktop screens so left foreground text stays ultra-crisp
      logo.position.x = w >= 1024 ? 115 : 0;
      logo.position.y = w >= 1024 ? 0 : -15;
      camera.updateProjectionMatrix();
    });
    resizeObserver.observe(box);

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let drag: [number, number] | null = null;
    let rx = 0.08;
    let ry = -0.22;

    const onPointerDown = (e: PointerEvent) => {
      drag = [e.clientX, e.clientY];
      box.setPointerCapture(e.pointerId);
      box.style.cursor = 'grabbing';
    };
    const onPointerUpOrCancel = () => {
      drag = null;
      box.style.cursor = 'grab';
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!drag) return;
      ry += (e.clientX - drag[0]) * 0.01;
      rx = Math.max(-1, Math.min(1, rx + (e.clientY - drag[1]) * 0.01));
      drag = [e.clientX, e.clientY];
    };

    box.addEventListener('pointerdown', onPointerDown);
    box.addEventListener('pointerup', onPointerUpOrCancel);
    box.addEventListener('pointercancel', onPointerUpOrCancel);
    box.addEventListener('pointermove', onPointerMove);

    renderer.setAnimationLoop((t) => {
      if (!drag) {
        rx += (0.08 - rx) * 0.04;
        ry = Math.atan2(Math.sin(ry), Math.cos(ry)) * 0.96;
      }
      const swayY = still ? -0.28 : Math.sin(t / 1400) * 0.45 - 0.18;
      const swayX = still ? 0.08 : Math.cos(t / 1900) * 0.12 + 0.06;
      logo.rotation.set(rx + swayX, ry + swayY, 0);
      renderer.render(scene, camera);
    });

    return () => {
      renderer.setAnimationLoop(null);
      resizeObserver.disconnect();
      box.removeEventListener('pointerdown', onPointerDown);
      box.removeEventListener('pointerup', onPointerUpOrCancel);
      box.removeEventListener('pointercancel', onPointerUpOrCancel);
      box.removeEventListener('pointermove', onPointerMove);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === box) {
        box.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      id="origin-3d"
      ref={boxRef}
      role="img"
      aria-label="ORIGIN. logo"
      style={{
        width: '100%',
        height: '100%',
        background: 'transparent',
        cursor: 'grab',
        touchAction: 'pan-y',
      }}
      className={className}
    />
  );
};
