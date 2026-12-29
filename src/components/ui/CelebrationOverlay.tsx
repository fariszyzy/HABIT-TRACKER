import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  getCelebrationToastMessage,
  subscribeCelebrations,
  type Celebration,
  type CelebrationTier,
} from '../../utils/celebration';

type ParticleShape = 'ribbon' | 'dot' | 'star4' | 'diamond';

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  spin: number;
  angle: number;
  tilt: number;
  tiltSpeed: number;
  gravity: number;
  drag: number;
  age: number;
  life: number;
  delay: number;
  color: string;
  shape: ParticleShape;
};

const MAX_PARTICLES = 260;
const GOLD_PRIMARY = '#E5B87B';
const GOLD_BRIGHT = '#F7D8A0';
const WARM_IVORY = '#FFF5E4';
const CORAL_WARM = '#EE7B60';
const EMERALD_SOFT = '#56B881';
const ROSE_SOFT = '#DF7696';

export function allowsCelebration(enabled: boolean, reducedMotion: boolean) {
  return enabled && !reducedMotion;
}

/**
 * Pure particle budget helper exported for unit testing all 4 celebration tiers.
 */
export function getTierParticleCount(tier: CelebrationTier, step = 1, target = 2): number {
  switch (tier) {
    case 'increment': {
      const ratio = Math.max(0, Math.min(1, step / Math.max(2, target)));
      return Math.round(10 + ratio * 6); // 10–16 warm sparkles & mini-dots
    }
    case 'penultimate':
      return 20; // 18–22 brighter golden-accent burst
    case 'habit-complete':
      return 38; // 32–45 confetti ribbons, circles & 4-point gold stars
    case 'all-done':
    case 'smle-goal':
      return 116; // 100–130 multi-wave dual cannons + central golden sparkle shower
  }
}

function resolveAnchorOrigin(event: Celebration, width: number, height: number): { x: number; y: number } {
  // For full habit completion, prefer anchoring directly to the habit's + / ✓ action tile.
  if (event.tier === 'habit-complete' && event.habitId && typeof document !== 'undefined') {
    const tile = document.querySelector(
      `[data-testid="habit-increment-${event.habitId}"], [data-testid="habit-toggle-${event.habitId}"]`,
    );
    if (tile) {
      const r = tile.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
    }
  }
  if (event.origin) return event.origin;
  if (event.habitId && typeof document !== 'undefined') {
    const el = document.querySelector(
      `[data-testid="habit-increment-${event.habitId}"], [data-testid="habit-toggle-${event.habitId}"]`,
    );
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
    }
  }
  return { x: width * 0.5, y: height * 0.45 };
}

function drawFourPointStar(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const radius = i % 2 === 0 ? r : r * 0.34;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function drawParticle(ctx: CanvasRenderingContext2D, p: Particle) {
  const activeAge = p.age - p.delay;
  const remaining = Math.max(0, 1 - activeAge / p.life);
  const fadeIn = Math.min(1, activeAge * 16);
  const alpha = Math.min(1, remaining * 2.4) * fadeIn;
  if (alpha <= 0.01) return;

  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.angle);
  ctx.fillStyle = p.color;
  ctx.globalAlpha = alpha;

  const r = p.size;
  if (p.shape === 'ribbon') {
    // Tumbling 3D flutter illusion via cosine scale on Y
    const flutter = Math.max(0.22, Math.abs(Math.cos(p.tilt)));
    ctx.scale(1, flutter);
    ctx.fillRect(-r * 0.55, -r * 1.15, r * 1.1, r * 2.3);
  } else if (p.shape === 'dot') {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
    ctx.fill();
  } else if (p.shape === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.95);
    ctx.lineTo(r * 0.6, 0);
    ctx.lineTo(0, r * 0.95);
    ctx.lineTo(-r * 0.6, 0);
    ctx.closePath();
    ctx.fill();
  } else {
    drawFourPointStar(ctx, r);
  }
  ctx.restore();
}

function spawnParticlesForEvent(event: Celebration, width: number, height: number): Particle[] {
  const out: Particle[] = [];
  const { tier } = event;
  const rawColor = event.color?.trim() || GOLD_PRIMARY;
  const lower = rawColor.toLowerCase();
  const color = lower === '#1c1917' || lower === '#141413' ? GOLD_PRIMARY : rawColor;
  const count = getTierParticleCount(tier, event.step, event.target);

  if (tier === 'increment') {
    const origin = resolveAnchorOrigin(event, width, height);
    const ratio = Math.max(0.15, Math.min(1, (event.step ?? 1) / Math.max(2, event.target ?? 2)));
    const velScale = 0.86 + ratio * 0.36;
    const colors = [color, color, GOLD_PRIMARY, WARM_IVORY];
    for (let i = 0; i < count; i++) {
      const spreadAngle = -Math.PI / 2 + ((i / Math.max(1, count - 1)) - 0.5) * Math.PI * 1.55 + (Math.random() - 0.5) * 0.25;
      const speed = (95 + Math.random() * 145) * velScale;
      out.push({
        x: origin.x + (Math.random() - 0.5) * 10,
        y: origin.y + (Math.random() - 0.5) * 6,
        vx: Math.cos(spreadAngle) * speed,
        vy: Math.sin(spreadAngle) * speed - 35,
        size: 3.2 + Math.random() * 3.2,
        spin: (Math.random() - 0.5) * 10,
        angle: Math.random() * Math.PI * 2,
        tilt: Math.random() * Math.PI,
        tiltSpeed: 6 + Math.random() * 6,
        gravity: 340,
        drag: 2.1,
        age: 0,
        delay: Math.random() * 0.03,
        life: 0.44 + Math.random() * 0.24,
        color: colors[i % colors.length],
        shape: i % 3 === 0 ? 'star4' : i % 3 === 1 ? 'dot' : 'diamond',
      });
    }
    return out;
  }

  if (tier === 'penultimate') {
    const origin = resolveAnchorOrigin(event, width, height);
    const colors = [GOLD_PRIMARY, GOLD_BRIGHT, color, WARM_IVORY, GOLD_PRIMARY];
    for (let i = 0; i < count; i++) {
      const spreadAngle = -Math.PI / 2 + ((i / Math.max(1, count - 1)) - 0.5) * Math.PI * 1.65 + (Math.random() - 0.5) * 0.22;
      const speed = 135 + Math.random() * 185;
      out.push({
        x: origin.x + (Math.random() - 0.5) * 14,
        y: origin.y + (Math.random() - 0.5) * 8,
        vx: Math.cos(spreadAngle) * speed,
        vy: Math.sin(spreadAngle) * speed - 55,
        size: 4 + Math.random() * 4.2,
        spin: (Math.random() - 0.5) * 12,
        angle: Math.random() * Math.PI * 2,
        tilt: Math.random() * Math.PI,
        tiltSpeed: 8 + Math.random() * 6,
        gravity: 370,
        drag: 1.85,
        age: 0,
        delay: Math.random() * 0.05,
        life: 0.62 + Math.random() * 0.28,
        color: colors[i % colors.length],
        shape: i % 2 === 0 ? 'star4' : i % 4 === 1 ? 'dot' : 'diamond',
      });
    }
    return out;
  }

  if (tier === 'habit-complete') {
    const origin = resolveAnchorOrigin(event, width, height);
    const colors = [color, color, GOLD_PRIMARY, GOLD_BRIGHT, WARM_IVORY];
    const shapes: ParticleShape[] = ['ribbon', 'ribbon', 'star4', 'dot', 'star4'];
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.32;
      const speed = 165 + Math.random() * 270;
      out.push({
        x: origin.x + (Math.random() - 0.5) * 14,
        y: origin.y + (Math.random() - 0.5) * 12,
        vx: Math.cos(angle) * speed * 1.05,
        vy: Math.sin(angle) * speed * 0.92 - 145,
        size: 4.2 + Math.random() * 4.8,
        spin: (Math.random() - 0.5) * 14,
        angle: Math.random() * Math.PI * 2,
        tilt: Math.random() * Math.PI,
        tiltSpeed: 7 + Math.random() * 9,
        gravity: 510,
        drag: 1.42,
        age: 0,
        delay: Math.random() * 0.07,
        life: 0.9 + Math.random() * 0.52,
        color: colors[i % colors.length],
        shape: shapes[i % shapes.length],
      });
    }
    return out;
  }

  // Tier 4 — Grand 100% Day Completion / SMLE Goal:
  // Dual angled confetti cannons (2 waves = 84 particles) + central golden sparkle shower (32 particles)
  const cannonColors = [GOLD_PRIMARY, GOLD_BRIGHT, color, CORAL_WARM, EMERALD_SOFT, ROSE_SOFT, WARM_IVORY];
  const cannonShapes: ParticleShape[] = ['ribbon', 'ribbon', 'dot', 'star4'];
  const speedScale = Math.min(width, 960) / 760;

  // 2 waves of dual angled cannons from left & right edges
  for (let wave = 0; wave < 2; wave++) {
    const waveDelay = wave * 0.34;
    for (let i = 0; i < 42; i++) {
      const fromLeft = i % 2 === 0;
      const launchAngle = fromLeft
        ? (-Math.PI * (0.20 + Math.random() * 0.24))
        : (-Math.PI * (0.56 + Math.random() * 0.24));
      const speed = (430 + Math.random() * 340) * Math.max(0.72, speedScale);
      out.push({
        x: fromLeft ? 10 : width - 10,
        y: height * (0.64 + Math.random() * 0.18),
        vx: Math.cos(launchAngle) * speed,
        vy: Math.sin(launchAngle) * speed,
        size: 4.5 + Math.random() * 5.2,
        spin: (Math.random() - 0.5) * 15,
        angle: Math.random() * Math.PI * 2,
        tilt: Math.random() * Math.PI,
        tiltSpeed: 8 + Math.random() * 9,
        gravity: 520,
        drag: 1.15,
        age: 0,
        delay: waveDelay + Math.random() * 0.12,
        life: 1.15 + Math.random() * 0.65,
        color: cannonColors[(i + wave * 2) % cannonColors.length],
        shape: cannonShapes[i % cannonShapes.length],
      });
    }
  }

  // Central golden sparkle shower (32 particles over ~0.6s)
  const goldShowerColors = [GOLD_PRIMARY, GOLD_BRIGHT, WARM_IVORY, GOLD_PRIMARY];
  for (let i = 0; i < 32; i++) {
    out.push({
      x: width * (0.24 + Math.random() * 0.52),
      y: height * (0.04 + Math.random() * 0.16),
      vx: (Math.random() - 0.5) * 90,
      vy: 45 + Math.random() * 115,
      size: 4.2 + Math.random() * 5.0,
      spin: (Math.random() - 0.5) * 9,
      angle: Math.random() * Math.PI,
      tilt: Math.random() * Math.PI,
      tiltSpeed: 5 + Math.random() * 6,
      gravity: 195,
      drag: 0.75,
      age: 0,
      delay: 0.14 + (i / 32) * 0.58,
      life: 1.05 + Math.random() * 0.55,
      color: goldShowerColors[i % goldShowerColors.length],
      shape: i % 3 === 0 ? 'diamond' : 'star4',
    });
  }

  return out;
}

export function CelebrationOverlay({ enabled }: { enabled: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [toast, setToast] = useState<{ id: number; text: string; tier: CelebrationTier } | null>(null);

  useEffect(() => {
    let toastTimer = 0;
    const unsubscribeToast = subscribeCelebrations(event => {
      if (!enabled) return;
      const text = getCelebrationToastMessage(event);
      if (!text) return;
      window.clearTimeout(toastTimer);
      const id = Date.now();
      setToast({ id, text, tier: event.tier });
      const duration = event.tier === 'all-done' || event.tier === 'smle-goal' ? 3400 : 2400;
      toastTimer = window.setTimeout(() => {
        setToast(prev => (prev?.id === id ? null : prev));
      }, duration);
    });
    return () => {
      window.clearTimeout(toastTimer);
      unsubscribeToast();
    };
  }, [enabled]);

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
      const dt = previous ? Math.min((now - previous) / 1000, 0.032) : 0;
      previous = now;
      ctx.clearRect(0, 0, width, height);
      particles = particles.filter(p => {
        p.age += dt;
        if (p.age < p.delay) return true;
        if (p.age - p.delay >= p.life || p.y > height + 36) return false;
        p.vx *= Math.exp(-p.drag * dt);
        p.vy += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;
        p.tilt += p.tiltSpeed * dt;
        drawParticle(ctx, p);
        return true;
      });
      if (particles.length) frame = requestAnimationFrame(tick);
      else stop();
    };

    const launch = (event: Celebration) => {
      if (!allowsCelebration(enabled, motion.matches)) return;
      resize();
      const spawned = spawnParticlesForEvent(event, width, height);
      particles.push(...spawned);
      if (particles.length > MAX_PARTICLES) {
        particles.splice(0, particles.length - MAX_PARTICLES);
      }
      container.dataset.tier = event.tier;
      container.style.visibility = 'visible';
      const dialog = document.querySelector('dialog[open]');
      if (frame === 0 || dialog !== activeDialog) {
        if (frame !== 0) container.hidePopover?.();
        try {
          container.showPopover?.();
        } catch {
          // Ignore if popover API is unsupported or already shown
        }
        activeDialog = dialog;
      }
      if (frame === 0) frame = requestAnimationFrame(tick);
    };

    const onMotionChange = () => {
      if (motion.matches) stop();
    };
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
    <>
      <div
        ref={containerRef}
        popover="manual"
        aria-hidden="true"
        className="eq-celebration-overlay"
        data-testid="celebration-overlay"
      >
        <canvas ref={canvasRef} width={0} height={0} />
      </div>
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          data-testid="celebration-toast"
          data-tier={toast.tier}
          className="eq-celebration-toast"
          dir="rtl"
        >
          <span>{toast.text}</span>
        </div>
      )}
    </>,
    document.body,
  );
}
