import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

import petImage from '@/assets/xiaoda-pet.png';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import styles from './pet-center.module.css';

type PetAction = 'idle' | 'ear-rub' | 'face-poke' | 'high-five' | 'tail-chase' | 'foot-tickle';

const ACTION_LABEL: Readonly<Record<PetAction, string>> = {
  idle: '拖动旋转 · 移动鼠标观察 · 点击不同部位互动',
  'ear-rub': '耳朵被轻轻揉了揉',
  'face-poke': '小搭被戳了戳脸',
  'high-five': '和小搭击掌',
  'tail-chase': '小搭回头追尾巴',
  'foot-tickle': '脚底有点痒',
};

const MAX_YAW = 0.6;
const PET_SIZE = 2.92;
const DEPTH_LAYERS = 14;

interface PointerState {
  readonly id: number;
  readonly startX: number;
  readonly startY: number;
  readonly startYaw: number;
  moved: boolean;
}

interface PetRig {
  readonly model: THREE.Group;
  readonly portrait: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly ring: THREE.Mesh;
  readonly particles: readonly THREE.Mesh[];
}

function interactionAt(x: number, y: number): PetAction {
  if (y < 0.31) {
    return 'ear-rub';
  }
  if (y > 0.74) {
    return 'foot-tickle';
  }
  if (x < 0.3) {
    return 'high-five';
  }
  if (x > 0.72) {
    return 'tail-chase';
  }
  return 'face-poke';
}

function buildPet(scene: THREE.Scene, texture: THREE.Texture): PetRig {
  const model = new THREE.Group();
  model.position.y = -0.03;
  scene.add(model);

  const geometry = new THREE.PlaneGeometry(PET_SIZE, PET_SIZE);
  const depthMaterial = new THREE.ShaderMaterial({
    uniforms: { petTexture: { value: texture } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D petTexture;
      varying vec2 vUv;
      void main() {
        vec4 source = texture2D(petTexture, vUv);
        if (source.a < 0.08) discard;
        vec3 edgeBlue = mix(vec3(0.015, 0.075, 0.28), source.rgb, 0.18);
        gl_FragColor = vec4(edgeBlue, source.a * 0.96);
      }
    `,
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
  });

  for (let index = 0; index < DEPTH_LAYERS; index += 1) {
    const layer = new THREE.Mesh(geometry, depthMaterial);
    layer.position.z = -0.15 + (index / (DEPTH_LAYERS - 1)) * 0.22;
    model.add(layer);
  }

  const portraitMaterial = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    alphaTest: 0.02,
    depthWrite: true,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const portrait = new THREE.Mesh(geometry, portraitMaterial);
  portrait.position.z = 0.085;
  model.add(portrait);

  const ringMaterial = new THREE.MeshBasicMaterial({
    color: 0x42dcff,
    transparent: true,
    opacity: 0.52,
  });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.018, 8, 80), ringMaterial);
  ring.position.set(0, -1.16, -0.04);
  ring.rotation.x = Math.PI / 2;
  model.add(ring);

  const particleMaterial = new THREE.MeshBasicMaterial({ color: 0x38edf0 });
  const particleGeometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const particles: [THREE.Mesh, THREE.Mesh, THREE.Mesh] = [
    new THREE.Mesh(particleGeometry, particleMaterial),
    new THREE.Mesh(particleGeometry, particleMaterial),
    new THREE.Mesh(particleGeometry, particleMaterial),
  ];
  particles[0].position.set(-1.05, 0.76, 0.18);
  particles[1].position.set(-1.25, 0.57, 0.12);
  particles[2].position.set(-1.08, 0.38, 0.06);
  particles.forEach((particle) => model.add(particle));

  return { model, portrait, ring, particles };
}

export function Pet3DPreview(props: { readonly visible: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const actionRef = useRef<{ readonly action: PetAction; readonly startedAt: number }>({
    action: 'idle',
    startedAt: 0,
  });
  const visibleRef = useRef(props.visible);
  const [supported, setSupported] = useState(true);
  const [action, setAction] = useState<PetAction>('idle');

  useEffect(() => {
    visibleRef.current = props.visible;
  }, [props.visible]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof WebGLRenderingContext === 'undefined') {
      setSupported(false);
      return undefined;
    }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    camera.position.set(0, 0.05, 5.35);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      setSupported(false);
      return undefined;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;

    const texture = new THREE.TextureLoader().load(petImage);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    const rig = buildPet(scene, texture);
    const particleBaseY = rig.particles.map((particle) => particle.position.y);

    let frame = 0;
    let pointer: PointerState | null = null;
    let targetYaw = 0;
    let targetPitch = 0;
    let currentYaw = 0;
    let currentPitch = 0;
    let lastTime = performance.now();
    const draggingClass = styles.dragging ?? 'pet-3d-dragging';
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    resize();

    const beginAction = (nextAction: PetAction) => {
      actionRef.current = { action: nextAction, startedAt: performance.now() };
      setAction(nextAction);
    };

    const onPointerDown = (event: PointerEvent) => {
      canvas.setPointerCapture(event.pointerId);
      pointer = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startYaw: targetYaw,
        moved: false,
      };
      canvas.classList.add(draggingClass);
    };
    const onPointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
      if (pointer?.id === event.pointerId) {
        const deltaX = event.clientX - pointer.startX;
        const deltaY = event.clientY - pointer.startY;
        pointer.moved ||= Math.hypot(deltaX, deltaY) > 5;
        targetYaw = THREE.MathUtils.clamp(pointer.startYaw + deltaX * 0.006, -MAX_YAW, MAX_YAW);
        targetPitch = THREE.MathUtils.clamp(deltaY * 0.003, -0.16, 0.16);
      } else {
        targetYaw = THREE.MathUtils.clamp(x * 0.2, -0.24, 0.24);
        targetPitch = THREE.MathUtils.clamp(-y * 0.08, -0.1, 0.1);
      }
      canvas.dataset.petYaw = targetYaw.toFixed(3);
    };
    const finishPointer = (event: PointerEvent) => {
      if (pointer?.id !== event.pointerId) {
        return;
      }
      const rect = canvas.getBoundingClientRect();
      if (!pointer.moved) {
        beginAction(
          interactionAt(
            THREE.MathUtils.clamp((event.clientX - rect.left) / rect.width, 0, 1),
            THREE.MathUtils.clamp((event.clientY - rect.top) / rect.height, 0, 1),
          ),
        );
      }
      canvas.releasePointerCapture(event.pointerId);
      pointer = null;
      targetPitch = 0;
      canvas.classList.remove(draggingClass);
    };
    const onPointerLeave = () => {
      if (pointer) {
        return;
      }
      targetYaw = 0;
      targetPitch = 0;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        beginAction('high-five');
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', finishPointer);
    canvas.addEventListener('pointercancel', finishPointer);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('keydown', onKeyDown);

    const render = (time: number) => {
      const delta = Math.min((time - lastTime) / 1000, 0.05);
      lastTime = time;
      const damping = 1 - Math.pow(0.002, delta);
      currentYaw = THREE.MathUtils.lerp(currentYaw, targetYaw, damping);
      currentPitch = THREE.MathUtils.lerp(currentPitch, targetPitch, damping);
      rig.model.rotation.y = currentYaw;
      rig.model.rotation.x = currentPitch;

      const seconds = time / 1000;
      const breath = reduceMotion ? 0 : Math.sin(seconds * 2.05) * 0.012;
      rig.model.position.y = -0.03 + breath;
      rig.model.scale.setScalar(1 + breath * 0.2);
      rig.model.rotation.z = 0;
      rig.portrait.scale.set(1, 1, 1);
      rig.ring.rotation.z = seconds * 0.24;
      rig.particles.forEach((particle, index) => {
        particle.rotation.x = seconds * (0.62 + index * 0.12);
        particle.rotation.y = seconds * (0.76 + index * 0.16);
        particle.position.y = (particleBaseY[index] ?? 0) + Math.sin(seconds * 1.7 + index) * 0.035;
      });

      const currentAction = actionRef.current;
      if (currentAction.action !== 'idle') {
        const progress = Math.min((time - currentAction.startedAt) / 1050, 1);
        const pulse = Math.sin(progress * Math.PI);
        const shake = Math.sin(progress * Math.PI * 4) * pulse;
        if (currentAction.action === 'ear-rub') {
          rig.model.rotation.z = shake * 0.045;
          rig.model.position.y -= pulse * 0.045;
        } else if (currentAction.action === 'face-poke') {
          rig.portrait.scale.set(1 - pulse * 0.045, 1 + pulse * 0.035, 1);
          rig.model.rotation.z = shake * 0.025;
        } else if (currentAction.action === 'high-five') {
          rig.model.rotation.z = -pulse * 0.12;
          rig.model.position.y += pulse * 0.12;
        } else if (currentAction.action === 'tail-chase') {
          rig.model.rotation.y += pulse * 0.24;
          rig.model.rotation.z = shake * 0.035;
        } else if (currentAction.action === 'foot-tickle') {
          rig.model.position.y += pulse * 0.14;
          rig.model.rotation.z = shake * 0.04;
        }
        if (progress === 1) {
          actionRef.current = { action: 'idle', startedAt: time };
          setAction('idle');
        }
      }

      const targetOpacity = visibleRef.current ? 1 : 0.34;
      rig.portrait.material.opacity = THREE.MathUtils.lerp(
        rig.portrait.material.opacity,
        targetOpacity,
        0.08,
      );
      renderer.render(scene, camera);
      frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', finishPointer);
      canvas.removeEventListener('pointercancel', finishPointer);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('keydown', onKeyDown);
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) {
          return;
        }
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => material.dispose());
      });
      texture.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div className={styles.stage3d} data-pet-3d="true" data-pet-action={action}>
      <canvas
        ref={canvasRef}
        className={styles.canvas3d}
        role="button"
        tabIndex={0}
        aria-label={`${BRAND_NAME} 3D 桌宠。拖动旋转，移动鼠标观察，点击不同部位互动。`}
      />
      {!supported && (
        <img
          className={styles.fallbackPet}
          src={petImage}
          alt={`${BRAND_NAME}桌宠`}
          draggable={false}
        />
      )}
      <span className={styles.interactionHint} aria-live="polite">
        {ACTION_LABEL[action]}
      </span>
    </div>
  );
}
