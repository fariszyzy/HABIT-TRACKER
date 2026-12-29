import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { subscribeCelebrations, type Celebration } from '../../utils/celebration';

type Particle = {
  x: number; y: number; vx: number; vy: number; size: number; spin: number;
  angle: number; age: number; life: number; delay: number; color: string; shape: number;
};

const MAX_PARTICLES = 220;
const palette = ['#F8BF59', '#F47F61', '#FFDC92', '#DC5E79', '#FFF3D3'];

export function allowsCelebration(enabled: boolean, reducedMotion: boolean) {
  return enabled && !reducedMotion;
}

function drawParticle(ctx: CanvasRenderingContext2D, p: Particle) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.angle);
  ctx.fillStyle = p.color;
  ctx.globalAlpha = Math.min(1, (p.life - p.age + p.delay) * 3);
  const r = p.size;
  if (p.shape === 0) {
    const fold = Math.cos(p.angle * 2) * r;
    ctx.fillRect(-r / 2, -r, r, r * 2);
    ctx.fillRect(-r / 2 + fold / 2, 0, r, r);
  } else if (p.shape === 4) {
    // A small trophy silhouette, with handles and a base.
    ctx.fillRect(-r / 2, r / 2, r, r / 3);
    ctx.fillRect(-r / 7, 0, r / 3, r / 2);
    ctx.beginPath();
    ctx.moveTo(-r, -r);
    ctx.lineTo(r, -r);
    ctx.quadraticCurveTo(r * .8, r / 3, 0, r / 3);
    ctx.quadraticCurveTo(-r * .8, r / 3, -r, -r);
    ctx.fill();
  } else {
    ctx.beginPath();
    if (p.shape === 1) ctx.arc(0, 0, r / 2, 0, 2 * Math.PI);
    else {
      const points = p.shape === 2 ? 8 : 10;
      for (let i = 0; i < points; i++) {
        const angle = i * 2 * Math.PI / points - Math.PI / 2;
        const radius = i % 2 === 0 ? r : r * .32;
        ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
      }
      ctx.closePath();
    }
    ctx.fill();
  }
  ctx.restore();
}

export function CelebrationOverlay({ enabled }: { enabled: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!enabled || !container || !canvas || !ctx) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let particles: Particle[] = [];
    let frame = 0;
    let previous = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let activeDialog: Element | null = null;
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = previous = 0;
      particles = [];
      ctx.clearRect(0, 0, width, height);
      container.hidePopover?.();
      activeDialog = null;
      container.style.visibility = 'hidden';
      delete container.dataset.tier;
      canvas.width = canvas.height = 0;
      width = height = 0;
    };
    const resize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const scale = Math.min(window.devicePixelRatio || 1, 3);
      if (w === width && h === height && scale === dpr) return;
      width = w;
      height = h;
      dpr = scale;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const tick = (now: number) => {
      resize();
      const dt = previous ? Math.min((now - previous) / 1000, .032) : 0;
      previous = now;
      ctx.clearRect(0, 0, width, height);
      particles = particles.filter(p => {
        p.age += dt;
        if (p.age < p.delay) return true;
        if (p.age - p.delay >= p.life || p.y > height + 30) return false;
        p.vx *= Math.exp(-1.28 * dt);
        p.vy += 540 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;
        drawParticle(ctx, p);
        return true;
      });
      if (particles.length) frame = requestAnimationFrame(tick);
      else stop();
    };
    const launch = ({ tier, color }: Celebration) => {
      if (!allowsCelebration(enabled, motion.matches)) return;
      resize();
      const micro = tier === 'increment';
      const grand = tier === 'all-done' || tier === 'smle-goal';
      const count = micro ? 8 : grand ? 132 : 64;
      const speed = Math.min(width, 680);
      const colors = [color, color, ...palette];
      for (let i = 0; i < count; i++) {
        const left = i % 2 === 0;
        const delay = grand ? Math.floor(i / 44) * .20 : 0;
        particles.push({
          x: left ? 6 : width - 6, y: height * (.72 + Math.random() * .16),
          vx: (left ? 1 : -1) * (micro ? .3 : .65) * speed * (.48 + Math.random()),
          vy: -(micro ? 120 : 300) - Math.random() * (micro ? 110 : 350),
          size: micro ? 3 + Math.random() * 3 : 3 + Math.random() * 7,
          spin: (Math.random() - .5) * 14, angle: Math.random() * Math.PI,
          age: 0, delay, life: micro ? .32 + Math.random() * .16 : .85 + Math.random() * .65,
          color: colors[i % colors.length], shape: micro ? 2 : i % (grand ? 5 : 4),
        });
      }
      if (particles.length > MAX_PARTICLES) particles.splice(0, particles.length - MAX_PARTICLES);
      container.dataset.tier = tier;
      container.style.visibility = 'visible';
      const dialog = document.querySelector('dialog[open]');
      if (frame === 0 || dialog !== activeDialog) {
        if (frame !== 0) container.hidePopover?.();
        container.showPopover?.();
        activeDialog = dialog;
      }
      if (frame === 0) frame = requestAnimationFrame(tick);
    };
    const onMotionChange = () => { if (motion.matches) stop(); };
    const unsubscribe = subscribeCelebrations(launch);
    if (motion.addEventListener) motion.addEventListener('change', onMotionChange);
    else motion.addListener(onMotionChange);
    return () => {
      unsubscribe();
      if (motion.removeEventListener) motion.removeEventListener('change', onMotionChange);
      else motion.removeListener(onMotionChange);
      stop();
    };
  }, [enabled]);

  if (!enabled || typeof document === 'undefined') return null;
  return createPortal(
    <div ref={containerRef} popover="manual" aria-hidden="true" className="eq-celebration-overlay" data-testid="celebration-overlay">
      <canvas ref={canvasRef} width={0} height={0} />
    </div>, document.body,
  );
}
