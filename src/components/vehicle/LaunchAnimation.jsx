import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, X } from 'lucide-react';
import { Button, IconButton } from '../ui/primitives.jsx';
import { bellPath, frustumPath, ogivePath } from './part-shapes.jsx';
import { flightAt, planLaunch } from '../../engine/launch.js';
import { num } from '../../lib/format.js';
import { cn } from '../../lib/cn.js';

/**
 * A night launch of the design, drawn on a canvas, with a webcast-style
 * telemetry bar over it.
 *
 * The flight comes from planLaunch(): real burn times and the rocket-equation
 * velocity of each stage, with an illustrative climb. The vehicle is painted
 * with the same lit-metal shading and the same outlines as the builder's
 * drawing, so it is the same rocket on the pad as on the screen before. A
 * vehicle that cannot lift off, breaks up at staging, or falls back short of
 * orbit is destroyed.
 */

const SPEEDS = [10, 25, 50];
const COUNTDOWN_S = 3;
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ease = (k) => k * k * (3 - 2 * k);

/* ------------------------------------------------------------------ */
/* Paint, matching part-shapes.jsx                                    */
/* ------------------------------------------------------------------ */

const STOPS = {
  cylinder: ['#34373b', '#858b91', '#a5aab0', '#51565c', '#2a2d31'],
  interstage: ['#242629', '#53565b', '#666a6f', '#35373b', '#1c1e21'],
  fairing: ['#322c2e', '#82797a', '#a19899', '#4e4748', '#262223'],
  payload: ['#2b3036', '#656f78', '#7c8690', '#353b41', '#202428'],
  metal: ['#2a2b2d', '#7d8083', '#989a9d', '#424446', '#212223'],
};
const OFFSETS = [0, 0.28, 0.48, 0.78, 1];
const FILL = {
  tank: 'cylinder',
  booster: 'cylinder',
  interstage: 'interstage',
  adapter: 'interstage',
  fairing: 'fairing',
  payload: 'payload',
  engine: 'metal',
};
const EDGE = {
  tank: '#a1a7ad',
  booster: '#a1a7ad',
  interstage: '#7e8186',
  adapter: '#7e8186',
  fairing: '#b2a6a8',
  payload: '#a3adb4',
  engine: '#a6a9ac',
};

function metal(ctx, kind, x, w) {
  const g = ctx.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
  (STOPS[FILL[kind]] ?? STOPS.cylinder).forEach((c, i) => g.addColorStop(OFFSETS[i], c));
  return g;
}

function hairline(ctx, x1, y1, x2, y2, colour, alpha = 1, dash = null) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 0.6;
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/** Where strap-ons sit either side of the core, as the builder draws them. */
function boosterOffsets(count, w, coreW) {
  const first = coreW / 2 + w / 2 + 2;
  const pitch = w + 3;
  return Array.from({ length: Math.min(Math.max(1, count), 6) }, (_, i) => {
    const side = i % 2 === 0 ? 1 : -1;
    return side * (first + Math.floor(i / 2) * pitch);
  });
}

/**
 * Draw parts upwards from `baseM` (metres) at the origin, `scale` pixels a metre.
 * The outlines are the builder's own paths, so the silhouette is identical.
 */
function drawParts(ctx, parts, baseM, scale, coreWidthM) {
  const inline = parts.filter((p) => p.kind !== 'booster').sort((a, b) => a.yBottom - b.yBottom);
  const y = (m) => -(m - baseM) * scale;
  const width = (p) => Math.max(1.5, (p.diameterM ?? 1) * scale);

  for (const b of parts.filter((p) => p.kind === 'booster')) {
    const w = width(b);
    const yTop = y(b.yTop);
    const yBottom = y(b.yBottom);
    const noseH = Math.min((yBottom - yTop) * 0.22, w * 1.6);
    for (const off of boosterOffsets(b.count ?? 1, w, (coreWidthM ?? 1) * scale)) {
      const path = new Path2D(ogivePath(off, yTop, yTop + noseH, w));
      path.rect(off - w / 2, yTop + noseH, w, yBottom - yTop - noseH);
      ctx.fillStyle = metal(ctx, 'booster', off, w);
      ctx.fill(path);
      ctx.strokeStyle = EDGE.booster;
      ctx.lineWidth = 0.6;
      ctx.stroke(path);
    }
  }

  inline.forEach((p, i) => {
    const w = width(p);
    const yTop = y(p.yTop);
    const yBottom = y(p.yBottom);
    const h = Math.max(1, yBottom - yTop);
    const below = inline[i - 1];
    const above = inline[i + 1];
    let path;
    let fill;
    if (p.kind === 'fairing') {
      path = new Path2D(ogivePath(0, yTop, yBottom, w));
    } else if (p.kind === 'adapter') {
      path = new Path2D(frustumPath(0, yTop, yBottom, w, Math.max(w, below ? width(below) : w)));
    } else if (p.kind === 'engine') {
      // Engines bolt to the thrust structure: more of them means narrower bells.
      const shown = Math.min(p.count ?? 1, 9);
      const limit = above ? width(above) * 0.96 : w * 3;
      const span = Math.min(w * shown * 1.05, limit);
      const pitch = shown > 1 ? span / shown : 0;
      const start = -((shown - 1) * pitch) / 2;
      const bellW = shown > 1 ? Math.min(w, pitch * 0.94) : Math.min(w, limit);
      path = new Path2D();
      for (let k = 0; k < shown; k += 1) path.addPath(new Path2D(bellPath(start + k * pitch, yTop, yBottom, bellW)));
      fill = metal(ctx, 'engine', 0, span || bellW);
    } else {
      path = new Path2D();
      path.rect(-w / 2, yTop, w, h);
    }
    ctx.fillStyle = fill ?? metal(ctx, p.kind, 0, w);
    ctx.fill(path);
    ctx.strokeStyle = EDGE[p.kind] ?? EDGE.tank;
    ctx.lineWidth = 0.6;
    ctx.stroke(path);

    if (p.kind === 'tank' && h > 24) {
      for (const f of [0.18, 0.4, 0.62, 0.84]) hairline(ctx, -w / 2, yTop + h * f, w / 2, yTop + h * f, '#191b1d', 0.55);
    }
    if (p.kind === 'interstage') hairline(ctx, -w / 2, yTop + 0.5, w / 2, yTop + 0.5, '#f0f0fa', 0.7, [3, 2]);
    if (p.kind === 'fairing') hairline(ctx, 0, yTop + h * 0.08, 0, yBottom, '#211d1e', 0.8);
  });
}

/* ------------------------------------------------------------------ */
/* Sprites                                                            */
/* ------------------------------------------------------------------ */

/** A small seeded random source, so the cloud sprites are the same every run. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SPRITES = new Map();
/**
 * A soft particle, pre-rendered once per colour. Variant 0 is a smooth glow;
 * 1 to 3 are lumpy cloud puffs made of several overlapping blobs, which is
 * what makes smoke read as billowing rather than as round dots.
 */
function sprite(r, g, b, variant = 0) {
  const q = (v) => Math.round(clamp(v, 0, 255) / 12) * 12;
  const key = `${q(r)},${q(g)},${q(b)},${variant}`;
  let c = SPRITES.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const x = c.getContext('2d');
    const rnd = seeded(variant * 977 + 13);
    const blobs = variant === 0 ? 1 : 9;
    for (let i = 0; i < blobs; i += 1) {
      const bx = variant ? 32 + (rnd() - 0.5) * 26 : 32;
      const by = variant ? 32 + (rnd() - 0.5) * 26 : 32;
      const br = variant ? 9 + rnd() * 13 : 32;
      const gr = x.createRadialGradient(bx, by, 0, bx, by, br);
      gr.addColorStop(0, `rgba(${q(r)},${q(g)},${q(b)},${variant ? 0.5 : 1})`);
      gr.addColorStop(0.55, `rgba(${q(r)},${q(g)},${q(b)},${variant ? 0.22 : 0.35})`);
      gr.addColorStop(1, `rgba(${q(r)},${q(g)},${q(b)},0)`);
      x.fillStyle = gr;
      x.fillRect(0, 0, 64, 64);
    }
    SPRITES.set(key, c);
  }
  return c;
}

function blot(ctx, img, x, y, r, alpha, angle = 0) {
  if (alpha <= 0.003 || r <= 0.2) return;
  ctx.globalAlpha = Math.min(1, alpha);
  if (angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.drawImage(img, -r, -r, r * 2, r * 2);
    ctx.restore();
  } else {
    ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
  }
}

/** Colour of burning gas by temperature, 1 (white hot) to 0 (cooled). */
function flameColour(T) {
  if (T > 0.8) return [255, lerp(215, 248, (T - 0.8) / 0.2), lerp(150, 225, (T - 0.8) / 0.2)];
  if (T > 0.55) return [255, lerp(140, 215, (T - 0.55) / 0.25), lerp(50, 150, (T - 0.55) / 0.25)];
  if (T > 0.3) return [lerp(170, 255, (T - 0.3) / 0.25), lerp(55, 140, (T - 0.3) / 0.25), lerp(20, 50, (T - 0.3) / 0.25)];
  return [lerp(60, 170, T / 0.3), lerp(30, 55, T / 0.3), lerp(20, 20, T / 0.3)];
}

/* ------------------------------------------------------------------ */
/* The plume                                                          */
/* ------------------------------------------------------------------ */

/**
 * The exhaust, pointing down the axis from the nozzle exit at the origin,
 * drawn additively. In thin air the plume balloons out, as a real one does,
 * and the shock diamonds fade as the outside pressure drops.
 */
function drawPlume(ctx, nozzleW, thrust, alt, time, ramp) {
  const vacuum = clamp(alt / 70, 0, 1);
  const flicker = 0.92 + 0.05 * Math.sin(time * 37) + 0.04 * Math.sin(time * 91 + 1.3);
  const length = nozzleW * (4.5 + thrust * 3.5) * (1 + vacuum * 1.6) * flicker * (0.25 + 0.75 * ramp);
  const spread = nozzleW * (0.58 + vacuum * 2.8);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.25 + 0.75 * ramp;

  const bloom = ctx.createRadialGradient(0, nozzleW * 0.4, 0, 0, nozzleW * 0.4, nozzleW * 3.4);
  bloom.addColorStop(0, 'rgba(255,196,128,0.5)');
  bloom.addColorStop(0.4, 'rgba(255,140,70,0.14)');
  bloom.addColorStop(1, 'rgba(255,120,60,0)');
  ctx.fillStyle = bloom;
  ctx.fillRect(-nozzleW * 3.4, -nozzleW * 3, nozzleW * 6.8, nozzleW * 6.8);

  const layer = (w, len, stops) => {
    const g = ctx.createLinearGradient(0, 0, 0, len);
    stops.forEach(([o, c]) => g.addColorStop(o, c));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-nozzleW * 0.48 * w, 0);
    ctx.bezierCurveTo(-spread * w, len * 0.35, -spread * w * 0.55, len * 0.8, 0, len);
    ctx.bezierCurveTo(spread * w * 0.55, len * 0.8, spread * w, len * 0.35, nozzleW * 0.48 * w, 0);
    ctx.closePath();
    ctx.fill();
  };
  layer(1, length, [
    [0, 'rgba(255,150,70,0.45)'],
    [0.5, `rgba(255,110,50,${0.2 * (1 - vacuum * 0.5)})`],
    [1, 'rgba(255,90,40,0)'],
  ]);
  layer(0.62, length * 0.72, [
    [0, 'rgba(255,215,150,0.85)'],
    [0.6, 'rgba(255,170,90,0.28)'],
    [1, 'rgba(255,150,80,0)'],
  ]);
  layer(0.3, length * 0.38, [
    [0, 'rgba(240,246,255,1)'],
    [0.7, 'rgba(200,220,255,0.4)'],
    [1, 'rgba(200,220,255,0)'],
  ]);

  if (vacuum < 0.5) {
    const a = 0.45 * (1 - vacuum * 2);
    for (let i = 1; i <= 4; i += 1) {
      ctx.fillStyle = `rgba(255,235,200,${a / i})`;
      ctx.beginPath();
      ctx.ellipse(0, length * (0.1 + i * 0.1), nozzleW * 0.15, nozzleW * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Telemetry overlay                                                  */
/* ------------------------------------------------------------------ */

function Gauge({ label, value, unit, fraction }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const arc = 0.75; // a 270-degree dial, open at the bottom
  return (
    <div className="flex flex-col items-center">
      <div className="relative h-[76px] w-[76px]">
        <svg viewBox="0 0 76 76" className="h-full w-full rotate-[135deg]">
          <circle cx="38" cy="38" r={r} fill="none" stroke="#3a3a3f" strokeWidth="1.5" strokeDasharray={`${c * arc} ${c}`} />
          <circle
            cx="38"
            cy="38"
            r={r}
            fill="none"
            stroke="#ffffff"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${c * arc * clamp(fraction, 0, 1)} ${c}`}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span
            className={cn('font-mono font-bold leading-none text-ink', value.length > 5 ? 'text-[0.85rem]' : 'text-[1.05rem]')}
          >
            {value}
          </span>
          <span className="mt-1 text-[0.6rem] uppercase tracking-micro text-ink-faint">{unit}</span>
        </div>
      </div>
      <span className="-mt-1 text-[0.6rem] font-semibold uppercase tracking-micro text-ink-dim">{label}</span>
    </div>
  );
}

function Timeline({ plan, t }) {
  const end = plan.durationS;
  const events = plan.events.filter((e) => e.t > 0 && e.t <= end);
  const placed = [];
  let lastUp = -1;
  let lastDown = -1;
  events.forEach((e, i) => {
    const x = e.t / end;
    const up = i % 2 === 0;
    const room = x - (up ? lastUp : lastDown) > 0.11;
    if (room) {
      if (up) lastUp = x;
      else lastDown = x;
    }
    placed.push({ ...e, x, up, label: room ? e.code ?? '' : '' });
  });
  const progress = clamp(t / end, 0, 1);
  return (
    <div className="relative mx-auto h-12 w-full max-w-2xl">
      <div className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
      <div className="absolute left-0 top-1/2 h-px bg-ink" style={{ width: `${progress * 100}%` }} />
      {placed.map((e) => {
        const passed = t >= e.t;
        const bad = e.code === 'ANOMALY' || e.code === 'IMPACT';
        return (
          <div key={`${e.t}-${e.code}`} className="absolute top-1/2" style={{ left: `${e.x * 100}%` }}>
            <span
              className={cn(
                'absolute -left-[4px] -top-[4px] h-2 w-2 rounded-full border',
                passed ? (bad ? 'border-bad bg-bad' : 'border-ink bg-ink') : 'border-line-strong bg-black',
              )}
            />
            {e.label && (
              <span
                className={cn(
                  'absolute -translate-x-1/2 whitespace-nowrap text-[0.6rem] font-semibold uppercase tracking-micro',
                  e.up ? 'bottom-2' : 'top-2',
                  passed ? (bad ? 'text-bad' : 'text-ink') : 'text-ink-faint',
                )}
              >
                {e.label}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="px-5 py-3">
      <p className="text-[0.6rem] font-semibold uppercase tracking-micro text-ink-faint">{label}</p>
      <p className="mt-1 font-mono text-[1.05rem] text-ink">{value}</p>
    </div>
  );
}

const pad2 = (n) => String(Math.floor(n)).padStart(2, '0');
const clockOf = (t) =>
  t < 0 ? `T- 00:00:${pad2(Math.ceil(-t))}` : `T+ ${pad2(t / 3600)}:${pad2((t % 3600) / 60)}:${pad2(t % 60)}`;

const fresh = (stars = []) => ({
  t: -COUNTDOWN_S,
  real: 0,
  debris: [],
  smoke: [],
  fire: [],
  sparks: [],
  pending: [],
  flashes: [],
  stars,
  stageIndex: 0,
  fairing: true,
  boomAt: null,
  peakKm: 0,
});

/** Throw a puff of cold gas sideways, as separation thrusters and pushers do. */
function gasPuff(s, x, y, angle, count) {
  for (let i = 0; i < count; i += 1) {
    const side = i % 2 ? 1 : -1;
    const v = 50 + Math.random() * 110;
    s.smoke.push({
      kind: 'vapor',
      x,
      y,
      vx: Math.cos(angle) * side * v,
      vy: Math.sin(angle) * side * v + (Math.random() - 0.5) * 30,
      life: 0.7 + Math.random() * 0.3,
      decay: 0.9,
      r: 3 + Math.random() * 4,
      grow: 30,
      v: 1 + (i % 3),
    });
  }
}

/**
 * Set off an explosion. A real one is not a single ball: a blinding flash, a
 * fireball that punches out fast and stalls in the air, the tanks letting go
 * one after another, and then a pall of soot that rises and spreads.
 */
function detonate(s, x, y, size, ground, groundY) {
  s.flashes.push({ at: s.real, x, y, size });
  for (let i = 0; i < 200 * size; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const v = (30 + Math.random() ** 0.6 * 330) * size;
    s.fire.push({
      x: x + (Math.random() - 0.5) * 10 * size,
      y: y + (Math.random() - 0.5) * 10 * size,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v * (ground ? 0.6 : 0.9) - 40 * size,
      T: 0.85 + Math.random() * 0.15,
      cool: 0.28 + Math.random() * 0.3,
      r: (6 + Math.random() * 14) * size,
      v: 1 + (i % 3),
      rot: Math.random() * 6.28,
    });
  }
  // The soot that is left: slower, darker, long-lived, rising.
  for (let i = 0; i < 90 * size; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const v = (20 + Math.random() * 170) * size;
    s.smoke.push({
      kind: ground ? 'soot' : 'vapor-dark',
      x,
      y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v * 0.6 - 30,
      life: 1,
      decay: 0.12 + Math.random() * 0.1,
      r: (10 + Math.random() * 16) * size,
      grow: 22 * size,
      delay: 0.25 + Math.random() * 0.5,
      lift: ground ? 26 : 8,
      v: 1 + (i % 3),
    });
  }
  if (ground) {
    // Dust thrown along the ground by the blast.
    for (let i = 0; i < 70 * size; i += 1) {
      const side = Math.random() < 0.5 ? -1 : 1;
      s.smoke.push({
        kind: 'dust',
        x: x + side * Math.random() * 20,
        y: groundY - 4,
        vx: side * (120 + Math.random() * 420) * size,
        vy: -Math.random() * 40,
        life: 1,
        decay: 0.25 + Math.random() * 0.15,
        r: (8 + Math.random() * 10) * size,
        grow: 26,
        v: 1 + (i % 3),
      });
    }
  }
  for (let i = 0; i < 28 * size; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const v = (180 + Math.random() * 460) * size;
    s.sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 140, life: 0.6 + Math.random() * 0.6 });
  }
}

/* ------------------------------------------------------------------ */
/* Component                                                          */
/* ------------------------------------------------------------------ */

export default function LaunchAnimation({ analysis, layout, name, onClose }) {
  const plan = useMemo(() => planLaunch(analysis), [analysis]);
  const canvasRef = useRef(null);
  const state = useRef(fresh());
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(SPEEDS[1]);
  const [hud, setHud] = useState({ t: -COUNTDOWN_S, flight: flightAt(plan, 0), peakKm: 0 });

  const restart = useCallback(() => {
    state.current = fresh(state.current.stars);
    setRunning(true);
  }, []);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !plan) return undefined;
    const ctx = canvas.getContext('2d');
    // Two off-screen layers: the hull, so the engine light lands on metal only,
    // and a half-resolution glow layer that is blurred back in as bloom.
    const hull = document.createElement('canvas');
    const hctx = hull.getContext('2d');
    const glow = document.createElement('canvas');
    const gctx = glow.getContext('2d');
    const canBloom = 'filter' in ctx;

    if (!state.current.stars.length) {
      for (let i = 0; i < 260; i += 1) {
        state.current.stars.push({ x: Math.random(), y: Math.random(), r: Math.random() * 1.1 + 0.25, p: Math.random() * 6.28 });
      }
    }
    const coreWidthM = layout.maxDiameterM || Math.max(1, ...layout.items.map((i) => i.diameterM ?? 0));
    let frame;
    let last = performance.now();
    let hudTick = 0;

    const draw = (now) => {
      const s = state.current;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const time = now / 1000;
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        hull.width = canvas.width;
        hull.height = canvas.height;
        glow.width = Math.max(1, Math.round(W / 2));
        glow.height = Math.max(1, Math.round(H / 2));
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      gctx.setTransform(1, 0, 0, 1, 0, 0);
      gctx.clearRect(0, 0, glow.width, glow.height);
      gctx.setTransform(0.5, 0, 0, 0.5, 0, 0);

      const step = running ? dt : 0;
      // The countdown and a stuck vehicle run in real time; a flight runs `speed` times faster.
      s.t = Math.min(plan.durationS, s.t + step * (s.t < 0 || plan.outcome === 'pad' ? 1 : speed));
      s.real += step;
      const t = s.t;
      const flight = flightAt(plan, Math.max(0, t));
      const alt = flight.altitudeKm;
      s.peakKm = Math.max(s.peakKm, alt);
      const space = ease(clamp(alt / 90, 0, 1));

      /* ---- sky ------------------------------------------------------ */
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, `rgb(${lerp(4, 0, space)},${lerp(6, 0, space)},${lerp(12, 1, space)})`);
      sky.addColorStop(0.7, `rgb(${lerp(9, 0, space)},${lerp(13, 1, space)},${lerp(24, 3, space)})`);
      sky.addColorStop(1, `rgb(${lerp(22, 1, space)},${lerp(28, 2, space)},${lerp(44, 6, space)})`);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);

      const starAlpha = lerp(0.35, 1, space);
      for (const star of s.stars) {
        const y = (((star.y * H + alt * 6) % H) + H) % H;
        const tw = 0.7 + 0.3 * Math.sin(time * 1.7 + star.p);
        ctx.fillStyle = `rgba(240,240,250,${starAlpha * tw * (star.r > 1 ? 0.95 : 0.6)})`;
        ctx.beginPath();
        ctx.arc(star.x * W, y, star.r * 0.75, 0, Math.PI * 2);
        ctx.fill();
      }

      /* ---- the Earth's limb ----------------------------------------- */
      if (alt > 25) {
        const k = ease(clamp((alt - 25) / 120, 0, 1));
        const R = W * lerp(9, 1.6, k);
        const top = H * lerp(1.02, 0.78, k);
        const cy = top + R;
        ctx.save();
        ctx.globalAlpha = clamp((alt - 25) / 25, 0, 1);
        const halo = ctx.createRadialGradient(W / 2, cy, R * 0.985, W / 2, cy, R * 1.03);
        halo.addColorStop(0, 'rgba(120,170,255,0.55)');
        halo.addColorStop(0.35, 'rgba(70,120,230,0.18)');
        halo.addColorStop(1, 'rgba(40,80,200,0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(W / 2, cy, R * 1.03, 0, Math.PI * 2);
        ctx.fill();
        const earth = ctx.createLinearGradient(0, top, 0, H);
        earth.addColorStop(0, '#0c1830');
        earth.addColorStop(0.08, '#050a14');
        earth.addColorStop(1, '#020306');
        ctx.fillStyle = earth;
        ctx.beginPath();
        ctx.arc(W / 2, cy, R, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(170,205,255,0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(W / 2, cy, R, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
        ctx.restore();
      }

      /* ---- where the vehicle is ------------------------------------ */
      const cx = W / 2;
      const padY = H * 0.66;
      const groundY = padY + alt * 900;
      const live = flight.stageIndex + 1;
      const attached = layout.all.filter(
        (i) => (i.stage === null || i.stage >= live) && !(i.kind === 'fairing' && !flight.fairing),
      );
      const baseM = attached.length ? Math.min(...attached.map((i) => i.yBottom)) : 0;
      const scale = (H * 0.4) / Math.max(10, layout.totalLengthM);
      const tilt = ((90 - flight.pitchDeg) * Math.PI) / 180;
      const baseY = padY - baseM * scale;
      const axisPoint = (m) => {
        const up = (m - baseM) * scale;
        return [cx + Math.sin(tilt) * up, baseY - Math.cos(tilt) * up];
      };
      const burning = !flight.destroyed && t >= 0 && (flight.burning || plan.outcome === 'pad');
      const phase = plan.phases.find((p) => t >= p.start && t < p.end);
      // Engines come up to full thrust over a second or two, not instantly.
      const ramp = plan.outcome === 'pad' ? clamp(t / 1.2, 0, 1) : phase ? clamp((t - phase.start) / 1.6, 0, 1) : 1;
      const liveWidthM = Math.max(1, ...attached.filter((i) => i.stage === live).map((i) => i.diameterM ?? 0));
      const nozzleW = Math.max(12, liveWidthM * scale * 1.05);
      const thrust = plan.outcome === 'pad' ? 0.5 : clamp(analysis.liftoffTwr - 1, 0.25, 1);
      const stackPx = layout.totalLengthM * scale;

      /* ---- horizon, ground and the pad ----------------------------- */
      if (groundY < H + 200) {
        const band = ctx.createLinearGradient(0, groundY - 160, 0, groundY);
        band.addColorStop(0, 'rgba(60,80,120,0)');
        band.addColorStop(1, 'rgba(60,80,120,0.28)');
        ctx.fillStyle = band;
        ctx.fillRect(0, groundY - 160, W, 160);
        for (let i = 0; i < 80; i += 1) {
          const x = (((i * 0.6180339) % 1) * W + i * 3) % W;
          if (Math.abs(x - cx) < 140) continue;
          const a = 0.2 + 0.2 * Math.sin(i * 12.9 + time * 0.5);
          ctx.fillStyle = i % 11 === 0 ? `rgba(255,120,110,${a})` : `rgba(255,214,160,${a})`;
          ctx.fillRect(x, groundY - 1.5 - (i % 3), 1.2, 1.2);
        }
        ctx.fillStyle = '#020203';
        ctx.fillRect(0, groundY, W, H - groundY + 400);
        hairline(ctx, 0, groundY + 0.5, W, groundY + 0.5, '#3a3a3f', 0.8);

        const deckW = Math.max(170, coreWidthM * scale * 9);
        ctx.fillStyle = '#0d0d10';
        ctx.fillRect(cx - deckW / 2, groundY - 5, deckW, 5);
        hairline(ctx, cx - deckW / 2, groundY - 5, cx + deckW / 2, groundY - 5, '#3a3a3f');

        const towerH = stackPx * 1.08;
        const tx = cx + coreWidthM * scale * 0.5 + 22;
        const tw = 12;
        const top = groundY - 5 - towerH;
        ctx.save();
        ctx.strokeStyle = '#3a3a3f';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(tx, top, tw, towerH);
        ctx.beginPath();
        for (let y = groundY - 5; y > top + tw; y -= tw) {
          ctx.moveTo(tx, y);
          ctx.lineTo(tx + tw, y - tw);
          ctx.moveTo(tx + tw, y);
          ctx.lineTo(tx, y - tw);
        }
        const armY = groundY - 5 - towerH * 0.82;
        ctx.moveTo(tx, armY);
        ctx.lineTo(tx - (t < 0 ? 18 : 5), armY);
        ctx.stroke();
        ctx.restore();
        if (Math.sin(time * 3) > 0.2) blot(ctx, sprite(255, 90, 80), tx + tw / 2, top, 9, 0.95);

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const side of [-1, 1]) {
          // Pad floodlights: a hot lamp and the haze it lights around it.
          const lx = cx + (side * deckW) / 2;
          blot(ctx, sprite(220, 226, 255), lx, groundY - 6, towerH * 0.55, 0.07);
          blot(ctx, sprite(235, 238, 255), lx, groundY - 6, 5, 0.9);
        }
        if (burning) {
          const g = ctx.createRadialGradient(cx, groundY, 0, cx, groundY, 300);
          g.addColorStop(0, `rgba(255,160,80,${0.42 * ramp * clamp(1 - alt * 2, 0, 1)})`);
          g.addColorStop(1, 'rgba(255,140,60,0)');
          ctx.fillStyle = g;
          ctx.fillRect(cx - 300, groundY - 300, 600, 400);
        }
        ctx.restore();
      }

      /* ---- separations ---------------------------------------------- */
      if (flight.stageIndex > s.stageIndex) {
        const spent = layout.all.filter((i) => i.stage === s.stageIndex + 1);
        if (spent.length) {
          const topM = Math.max(...spent.map((i) => i.yTop));
          const [px, py] = axisPoint(topM);
          s.debris.push({ type: 'stage', items: spent, refM: topM, x: px, y: py, angle: tilt, born: s.real, spin: 0.12 });
          gasPuff(s, px, py, tilt, 18);
        }
        s.stageIndex = flight.stageIndex;
      }
      if (s.fairing && !flight.fairing) {
        const fairing = layout.all.filter((i) => i.kind === 'fairing');
        if (fairing.length) {
          const f = fairing[0];
          const [px, py] = axisPoint(f.yBottom);
          for (const side of [-1, 1]) {
            s.debris.push({
              type: 'fairing',
              items: fairing,
              refM: f.yBottom,
              x: px,
              y: py,
              angle: tilt,
              born: s.real,
              side,
              hinge: (side * (f.diameterM ?? 1) * scale) / 2,
            });
          }
          gasPuff(s, px, py, tilt, 10);
        }
        s.fairing = false;
      }

      /* ---- the vehicle is lost ------------------------------------- */
      if (flight.destroyed && s.boomAt === null) {
        s.boomAt = s.real;
        const ground = alt < 0.3;
        // Where it lets go: low on a stuck vehicle, at the joint in a break-up.
        const [bx, by] = ground
          ? [cx, Math.min(baseY, groundY) - stackPx * (plan.outcome === 'pad' ? 0.3 : 0.08)]
          : axisPoint(baseM + layout.totalLengthM * 0.15);
        for (const item of attached) {
          const mid = (item.yBottom + item.yTop) / 2;
          const [px, py] = axisPoint(mid);
          const away = Math.atan2(py - by, px - bx) + (Math.random() - 0.5) * 0.8;
          const v = (90 + Math.random() * 260) * (ground ? 1 : 0.45);
          s.debris.push({
            type: 'wreck',
            items: [item],
            refM: mid,
            x: px,
            y: py,
            vx: Math.cos(away) * v,
            vy: Math.sin(away) * v - (ground ? 160 + Math.random() * 120 : 30),
            trail: [],
            angle: tilt,
            spin: (Math.random() - 0.5) * 5,
            born: s.real,
            floor: groundY - 2,
          });
        }
        // Small fragments, each trailing smoke.
        for (let i = 0; i < 12; i += 1) {
          const a = Math.random() * Math.PI * 2;
          const v = (150 + Math.random() * 380) * (ground ? 1 : 0.55);
          s.debris.push({
            type: 'frag',
            x: bx,
            y: by,
            vx: Math.cos(a) * v,
            vy: Math.sin(a) * v - 200,
            angle: Math.random() * 6,
            spin: (Math.random() - 0.5) * 14,
            born: s.real,
            size: 1.5 + Math.random() * 3,
            trail: [],
            floor: groundY - 1,
          });
        }
        detonate(s, bx, by, ground ? 1.15 : 1, ground, groundY);
        // The other tanks rupture a moment later.
        for (let i = 0; i < 3; i += 1) {
          s.pending.push({
            at: s.real + 0.18 + Math.random() * 0.6,
            x: bx + (Math.random() - 0.5) * stackPx * 0.5,
            y: by - Math.random() * stackPx * 0.4,
            size: 0.35 + Math.random() * 0.25,
            ground,
          });
        }
      }
      for (const p of s.pending) {
        if (!p.done && s.real >= p.at) {
          p.done = true;
          detonate(s, p.x, p.y, p.size, p.ground, groundY);
        }
      }

      /* ---- debris ---------------------------------------------------- */
      s.debris = s.debris.filter((d) => s.real - d.born < 9);
      for (const d of s.debris) {
        const age = s.real - d.born + 0.0001;
        ctx.save();
        if (d.type === 'stage') {
          // Falls back along the flight path, slowly at first, turning gently.
          const rel = age * 14 + age * age * 42;
          ctx.translate(d.x - Math.sin(d.angle) * rel - age * 5, d.y + Math.cos(d.angle) * rel);
          ctx.rotate(d.angle + d.spin * age);
          ctx.globalAlpha = clamp(8 - age, 0, 1);
          drawParts(ctx, d.items, d.refM, scale, coreWidthM);
        } else if (d.type === 'fairing') {
          // A clamshell: each half swings open on its base, then drifts away.
          const open = Math.min(age * 0.85, 1.25);
          const out = d.side * (age * 10 + age * age * 22);
          const rel = age * 8 + age * age * 30;
          ctx.translate(
            d.x + Math.cos(d.angle) * out - Math.sin(d.angle) * rel,
            d.y + Math.sin(d.angle) * out + Math.cos(d.angle) * rel,
          );
          ctx.rotate(d.angle);
          ctx.translate(d.hinge, 0);
          ctx.rotate(d.side * open);
          ctx.translate(-d.hinge, 0);
          ctx.globalAlpha = clamp(8 - age, 0, 1);
          ctx.beginPath();
          ctx.rect(d.side < 0 ? -2000 : 0, -4000, 2000, 8000);
          ctx.clip();
          drawParts(ctx, d.items, d.refM, scale, coreWidthM);
        } else {
          // Wreckage: ballistic, with drag, bouncing once and settling.
          d.vy += 260 * step;
          d.vx *= 1 - step * 0.6;
          d.x += d.vx * step;
          d.y += d.vy * step;
          d.angle += d.spin * step;
          if (d.y >= d.floor) {
            d.y = d.floor;
            d.vy = -Math.abs(d.vy) * 0.18;
            d.vx *= 0.4;
            d.spin *= 0.3;
          }
          // Each piece trails a continuous ribbon of smoke, and burns at its head for a while.
          if (step) {
            d.trail.push([d.x, d.y]);
            if (d.trail.length > 46) d.trail.shift();
          }
          const fade = clamp(1 - age / 6, 0, 1);
          const thick = d.type === 'frag' ? 2.2 : 6;
          for (let k = 1; k < d.trail.length; k += 1) {
            const f = k / d.trail.length;
            ctx.strokeStyle = `rgba(${Math.round(lerp(70, 150, f * 0.4))},${Math.round(lerp(64, 120, f * 0.4))},${Math.round(lerp(60, 100, f * 0.4))},${0.42 * f * fade})`;
            ctx.lineWidth = thick * (1 + (1 - f) * 3);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(d.trail[k - 1][0], d.trail[k - 1][1]);
            ctx.lineTo(d.trail[k][0], d.trail[k][1]);
            ctx.stroke();
          }
          if (age < 2.4) {
            const heat = 1 - age / 2.4;
            for (const target of [ctx, gctx]) {
              target.save();
              target.globalCompositeOperation = 'lighter';
              blot(target, sprite(255, 170, 90), d.x, d.y, (d.type === 'frag' ? 7 : 16) * (0.6 + heat * 0.4), 0.55 * heat);
              target.restore();
            }
          }
          ctx.translate(d.x, d.y);
          ctx.rotate(d.angle);
          if (d.type === 'frag') {
            ctx.fillStyle = '#2a2b2e';
            ctx.fillRect(-d.size, -d.size / 2, d.size * 2, d.size);
          } else {
            drawParts(ctx, d.items, d.refM, scale, coreWidthM);
            ctx.globalCompositeOperation = 'source-atop';
            ctx.fillStyle = 'rgba(14,10,8,0.6)';
            ctx.fillRect(-800, -800, 1600, 1600);
          }
        }
        ctx.restore();
      }

      /* ---- exhaust -------------------------------------------------- */
      if (burning && step) {
        const low = alt < 0.5;
        const [nx, ny] = axisPoint(baseM);
        for (let i = 0; i < (alt < 3 ? 4 : 2); i += 1) {
          const spread = (Math.random() - 0.5) * (low ? 2.8 : 0.45);
          const v = (110 + Math.random() * 90) * ramp;
          s.smoke.push({
            kind: 'exhaust',
            x: nx - Math.sin(tilt) * nozzleW * 2.2,
            y: ny + Math.cos(tilt) * nozzleW * 2.2,
            vx: -Math.sin(tilt + spread) * v + (low ? (Math.random() - 0.5) * 260 : 0),
            vy: Math.cos(tilt + spread) * v * (low ? 0.25 : 1),
            life: 1,
            decay: 0.26,
            r: 7 + Math.random() * 8,
            grow: 20,
            drift: alt > 0.5 ? 55 : 0,
            v: 1 + (i % 3),
          });
        }
      }

      /* ---- clouds of every kind ------------------------------------- */
      s.smoke = s.smoke.slice(-900);
      const thin = clamp(1 - alt / 45, 0.05, 1);
      ctx.save();
      for (const p of s.smoke) {
        if (p.delay && s.real - (p.born ?? (p.born = s.real)) < p.delay) continue;
        p.x += p.vx * step;
        p.y += p.vy * step + ((p.drift ?? 0) - (p.lift ?? 0)) * step;
        const drag = p.kind === 'dust' ? 2.2 : 1.1;
        p.vx *= 1 - step * drag;
        p.vy *= 1 - step * drag;
        p.life -= step * p.decay;
        p.r += step * p.grow;
        const life = clamp(p.life, 0, 1);
        let colour;
        let a;
        if (p.kind === 'exhaust') {
          // Fresh exhaust is lit from below by the flame; older cloud is grey.
          const warm = clamp((life - 0.72) * 3.6, 0, 1) * (burning ? 1 : 0.25);
          colour = [lerp(118, 255, warm), lerp(120, 168, warm), lerp(128, 108, warm)];
          a = life * 0.32 * thin;
        } else if (p.kind === 'soot') {
          // Soot glows from the fire under it at first, then goes brown-grey.
          const lit = clamp((life - 0.6) * 2.5, 0, 1);
          colour = [lerp(66, 150, lit), lerp(58, 82, lit), lerp(54, 46, lit)];
          a = life * 0.5;
        } else if (p.kind === 'vapor-dark') {
          // A break-up high up leaves a pale cloud of vapour, lit by the fire.
          const lit = clamp((life - 0.6) * 2.5, 0, 1);
          colour = [lerp(150, 190, lit), lerp(142, 120, lit), lerp(136, 80, lit)];
          a = life * 0.42;
        } else if (p.kind === 'dust') {
          colour = [96, 84, 74];
          a = life * 0.4;
        } else {
          colour = [205, 208, 215];
          a = life * 0.3;
        }
        blot(ctx, sprite(...colour, p.v), p.x, p.y, p.r, a, p.r * 0.01);
      }
      ctx.restore();
      s.smoke = s.smoke.filter((p) => p.life > 0);

      /* ---- the vehicle, with its plume -------------------------------- */
      const sinceBoom = s.boomAt === null ? Infinity : s.real - s.boomAt;
      const straining = plan.outcome === 'pad' && burning;
      const shake =
        (burning && alt < 1 ? (Math.random() - 0.5) * (straining ? 2.6 : 1.1) * ramp : 0) +
        (sinceBoom < 1.2 ? (Math.random() - 0.5) * 18 * (1 - sinceBoom / 1.2) ** 2 : 0);
      if (!flight.destroyed) {
        if (burning) {
          ctx.save();
          ctx.translate(cx + shake, baseY);
          ctx.rotate(tilt);
          drawPlume(ctx, nozzleW, thrust, alt, time, ramp);
          ctx.restore();
          gctx.save();
          gctx.translate(cx + shake, baseY);
          gctx.rotate(tilt);
          drawPlume(gctx, nozzleW, thrust, alt, time, ramp);
          gctx.restore();
        }
        // The hull on its own layer, so light can be laid on the metal alone.
        hctx.setTransform(1, 0, 0, 1, 0, 0);
        hctx.clearRect(0, 0, hull.width, hull.height);
        hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        hctx.save();
        hctx.translate(cx + shake, baseY);
        hctx.rotate(tilt);
        drawParts(hctx, attached.filter((i) => !i.enclosed || !flight.fairing), baseM, scale, coreWidthM);
        hctx.globalCompositeOperation = 'source-atop';
        const reach = stackPx * 0.45;
        if (burning) {
          // Engine light washing up the lower body.
          const g = hctx.createLinearGradient(0, 0, 0, -reach);
          g.addColorStop(0, `rgba(255,165,95,${0.55 * ramp})`);
          g.addColorStop(0.35, `rgba(255,150,80,${0.18 * ramp})`);
          g.addColorStop(1, 'rgba(255,150,80,0)');
          hctx.fillStyle = g;
          hctx.fillRect(-400, -reach, 800, reach + 4);
        }
        // Moonlight from the upper left, and the shadowed far side.
        const side = hctx.createLinearGradient(-coreWidthM * scale, 0, coreWidthM * scale, 0);
        side.addColorStop(0, 'rgba(170,190,255,0.10)');
        side.addColorStop(0.5, 'rgba(0,0,0,0)');
        side.addColorStop(1, 'rgba(0,0,0,0.35)');
        hctx.fillStyle = side;
        hctx.fillRect(-800, -stackPx * 1.2, 1600, stackPx * 1.3);
        // Floodlights on the pad, fading as it climbs out of them.
        if (alt < 0.4) {
          const fl = hctx.createLinearGradient(0, 0, 0, -stackPx);
          fl.addColorStop(0, `rgba(220,225,255,${0.1 * (1 - alt / 0.4)})`);
          fl.addColorStop(1, 'rgba(220,225,255,0)');
          hctx.fillStyle = fl;
          hctx.fillRect(-800, -stackPx * 1.1, 1600, stackPx * 1.2);
        }
        hctx.restore();
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(hull, 0, 0);
        ctx.restore();
      }

      /* ---- fire ------------------------------------------------------ */
      for (const target of [ctx, gctx]) {
        target.save();
        target.globalCompositeOperation = 'lighter';
        for (const p of s.fire) {
          const T = clamp(p.T, 0, 1);
          if (T < 0.12) continue;
          const [r, g, b] = flameColour(T);
          blot(target, sprite(r, g, b, p.v), p.x, p.y, p.r, T * T * 0.2, p.rot);
        }
        target.restore();
      }
      for (const p of s.fire) {
        p.x += p.vx * step;
        p.y += p.vy * step;
        // Heavy drag: the ball punches out, then stalls and rolls upward.
        p.vx *= 1 - step * 3;
        p.vy = p.vy * (1 - step * 3) - 30 * step;
        p.T -= step * p.cool;
        p.r += step * 24;
        p.rot += step * 0.4;
      }
      s.fire = s.fire.filter((p) => p.T > 0.1);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (const p of s.sparks) {
        p.x += p.vx * step;
        p.y += p.vy * step;
        p.vy += 300 * step;
        p.vx *= 1 - step * 0.9;
        p.life -= step;
        const a = clamp(p.life, 0, 1);
        ctx.strokeStyle = `rgba(255,${Math.round(lerp(120, 225, a))},${Math.round(lerp(60, 170, a))},${a * 0.6})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
        ctx.stroke();
      }
      ctx.restore();
      s.sparks = s.sparks.filter((p) => p.life > 0);

      // Flashes: brief, bright, lighting the whole scene for a moment.
      s.flashes = s.flashes.filter((f) => s.real - f.at < 0.6);
      for (const f of s.flashes) {
        const k = (s.real - f.at) / 0.6;
        const rad = 90 + 260 * f.size;
        for (const target of [ctx, gctx]) {
          target.save();
          target.globalCompositeOperation = 'lighter';
          blot(target, sprite(255, 228, 190), f.x, f.y, rad * (0.5 + k * 0.5), (1 - k) ** 3 * 0.55 * Math.min(1, f.size));
          target.restore();
        }
      }

      /* ---- bloom: the glow layer, blurred back over the frame ------- */
      if (canBloom) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.filter = 'blur(10px)';
        ctx.globalAlpha = 0.7;
        ctx.drawImage(glow, 0, 0, W, H);
        ctx.filter = 'blur(36px)';
        ctx.globalAlpha = 0.55;
        ctx.drawImage(glow, 0, 0, W, H);
        ctx.restore();
      }

      // Camera shake from the blast moves the whole picture.
      if (sinceBoom < 1.2 && shake) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'copy';
        ctx.drawImage(canvas, shake * dpr * 0.5, shake * dpr * 0.3);
        ctx.restore();
      }

      /* ---- vignette ------------------------------------------------- */
      const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      v.addColorStop(0, 'rgba(0,0,0,0)');
      v.addColorStop(1, 'rgba(0,0,0,0.7)');
      ctx.fillStyle = v;
      ctx.fillRect(0, 0, W, H);

      hudTick += dt;
      if (hudTick > 0.08) {
        hudTick = 0;
        setHud({ t, flight, peakKm: s.peakKm });
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [plan, layout, analysis.liftoffTwr, running, speed]);

  if (!plan) return null;

  const { t, flight } = hud;
  const done = t >= plan.durationS;
  const lost = plan.explodeAt !== undefined;
  const event = plan.events.filter((e) => e.t <= t).at(-1);
  const stageNumber = plan.stages[flight.stageIndex]?.number ?? 1;
  const kmh = Math.round(flight.deltaVMs * 3.6);
  const status = flight.destroyed
    ? 'Vehicle lost'
    : t < 0
      ? 'Terminal count'
      : flight.burning
        ? `Stage ${stageNumber} powered flight`
        : `Stage ${stageNumber} coast`;

  return (
    <div className="fixed inset-0 z-50 select-none bg-black font-sans text-ink" role="dialog" aria-label={`Launch of ${name}`}>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      {/* ---- top: identity and controls ------------------------------ */}
      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-4 bg-gradient-to-b from-black/80 to-transparent px-5 pb-10 pt-4 sm:px-8">
        <div className="min-w-0">
          <p className="text-2xs font-semibold uppercase tracking-micro text-ink-faint">SpaceNova · launch simulation</p>
          <p className="mt-1 truncate font-display text-[1.1rem] font-bold uppercase tracking-cap text-ink sm:text-[1.35rem]">
            {name}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden items-center rounded-full border border-line-strong p-0.5 sm:flex">
            {SPEEDS.map((x) => (
              <button
                key={x}
                type="button"
                onClick={() => setSpeed(x)}
                className={cn(
                  'h-7 rounded-full px-3 font-mono text-2xs font-semibold uppercase tracking-micro transition-colors',
                  x === speed ? 'bg-cool text-black' : 'text-ink-dim hover:text-ink',
                )}
              >
                {x}×
              </button>
            ))}
          </div>
          <IconButton
            icon={running ? Pause : Play}
            label={running ? 'Pause' : 'Resume'}
            variant="secondary"
            onClick={() => setRunning((r) => !r)}
            disabled={done}
          />
          <IconButton icon={RotateCcw} label="Launch again" variant="secondary" onClick={restart} />
          <IconButton icon={X} label="Close" variant="secondary" onClick={onClose} />
        </div>
      </div>

      {/* ---- the current event --------------------------------------- */}
      <div className="pointer-events-none absolute inset-x-0 top-24 flex justify-center px-4">
        {t < 0 ? (
          <div className="text-center">
            <p className="text-2xs font-semibold uppercase tracking-micro text-ink-faint">Terminal count</p>
            <p className="mt-2 font-display text-display-xl font-bold leading-none text-ink">{Math.ceil(-t)}</p>
          </div>
        ) : (
          event &&
          !done && (
            <p
              key={event.label}
              className={cn(
                'animate-fade-in border-y px-6 py-2 text-center text-cap uppercase',
                event.code === 'ANOMALY' || event.code === 'IMPACT' ? 'border-bad/50 text-bad' : 'border-line-strong text-ink',
              )}
            >
              {event.label}
            </p>
          )
        )}
      </div>

      {/* ---- the result ---------------------------------------------- */}
      {done && (
        <div className="absolute inset-0 grid place-items-center bg-black/30 px-4">
          <div className="w-full max-w-md animate-scale-in border border-line-strong bg-black/80 backdrop-blur-md">
            <div className="px-6 pb-5 pt-6">
              <p
                className={cn(
                  'flex items-center gap-2 text-2xs font-semibold uppercase tracking-micro',
                  lost ? 'text-bad' : 'text-good',
                )}
              >
                <span className={cn('h-1.5 w-1.5 rounded-full', lost ? 'bg-bad' : 'bg-good')} />
                {lost ? 'Vehicle lost' : 'Mission success'}
              </p>
              <p className="mt-3 font-display text-[1.6rem] font-bold uppercase leading-tight tracking-cap text-ink">
                {plan.label}
              </p>
              {plan.reason && <p className="mt-2 text-[0.95rem] text-ink-dim">{plan.reason}.</p>}
            </div>
            <div className="grid grid-cols-2 border-t border-line [&>*:nth-child(odd)]:border-r [&>*:nth-child(-n+2)]:border-b [&>*]:border-line">
              <Stat label="Velocity change" value={`${num(plan.totalDeltaVMs / 1000, 2)} km/s`} />
              <Stat label="Peak altitude" value={`${num(hud.peakKm, 1)} km`} />
              <Stat label="Flight time" value={clockOf(plan.explodeAt ?? plan.durationS).replace('T+ ', '')} />
              <Stat label="Stages flown" value={`${plan.outcome === 'pad' ? 0 : plan.stages.length} of ${analysis.stages.length}`} />
            </div>
            <div className="flex gap-2 border-t border-line p-4">
              <Button size="sm" variant="primary" icon={RotateCcw} onClick={restart} className="flex-1">
                Launch again
              </Button>
              <Button size="sm" variant="secondary" icon={X} onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ---- bottom: webcast telemetry -------------------------------- */}
      {!done && (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/80 to-transparent px-5 pb-5 pt-16 sm:px-8">
          <div className="flex items-end justify-between gap-4">
            <div className="flex items-end gap-3">
              <div className="hidden pb-2 pr-1 sm:block">
                <p className="text-[0.6rem] font-semibold uppercase tracking-micro text-ink-faint">Stage</p>
                <p className="font-display text-display-lg font-bold leading-none text-ink">{stageNumber}</p>
              </div>
              <Gauge label="Speed" value={num(kmh, 0)} unit="km/h" fraction={kmh / 28000} />
              <Gauge
                label="Altitude"
                value={num(flight.altitudeKm, flight.altitudeKm < 100 ? 1 : 0)}
                unit="km"
                fraction={flight.altitudeKm / 220}
              />
            </div>

            <div className="min-w-0 flex-1 text-center">
              <p className="font-mono text-[1.5rem] font-bold leading-none tracking-cap text-ink sm:text-[2rem]">
                {clockOf(t)}
              </p>
              <p
                className={cn(
                  'mt-1.5 text-2xs font-semibold uppercase tracking-micro',
                  flight.destroyed ? 'text-bad' : 'text-ink-faint',
                )}
              >
                {status}
              </p>
              <div className="mt-2 hidden md:block">
                <Timeline plan={plan} t={t} />
              </div>
            </div>

            <div className="hidden w-48 space-y-2 pb-1 lg:block">
              {[
                ['Pitch', `${num(Math.max(0, flight.pitchDeg), 0)}°`],
                ['Velocity change', `${num(flight.deltaVMs / 1000, 2)} km/s`],
                ['Lift-off T/W', num(analysis.liftoffTwr, 2)],
              ].map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line pb-1">
                  <span className="text-[0.6rem] font-semibold uppercase tracking-micro text-ink-faint">{k}</span>
                  <span className="font-mono text-sm text-ink">{v}</span>
                </div>
              ))}
              <p className="pt-1 text-[0.6rem] leading-snug text-ink-faint">
                Velocity from the rocket equation. Climb and turn are illustrative.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
