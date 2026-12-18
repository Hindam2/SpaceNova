import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, X } from 'lucide-react';
import { Button } from '../ui/primitives.jsx';
import { flightAt, planLaunch } from '../../engine/launch.js';
import { num } from '../../lib/format.js';

/**
 * A launch of the design on the pad, drawn on a canvas.
 *
 * The flight comes from planLaunch(): real burn times and the rocket-equation
 * velocity of each stage, with an illustrative climb. Fire comes out of the
 * bottom of whichever stage is burning; spent stages and the fairing fall away.
 * A vehicle that cannot lift off, or falls back short of orbit, blows up.
 */

const FILL = {
  engine: '#6b7280',
  tank: '#e5e7eb',
  booster: '#d1d5db',
  interstage: '#1f2937',
  fairing: '#f8fafc',
  adapter: '#9ca3af',
  payload: '#f59e0b',
};
const SPEEDS = [10, 25, 50];
const COUNTDOWN_S = 3;
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Draw parts upwards from `baseM` (metres) at the origin, `scale` pixels a metre. */
function drawParts(ctx, items, baseM, scale) {
  for (const item of items) {
    // An engine block of several engines spreads across the stage, up to three abreast.
    const across = item.kind === 'engine' ? Math.min(3, item.count ?? 1) : 1;
    const w = Math.max(2, (item.diameterM ?? 1) * across * scale);
    const h = Math.max(2, item.lengthM * scale);
    const y = -(item.yBottom - baseM) * scale - h;
    ctx.fillStyle = FILL[item.kind] ?? '#cbd5e1';
    ctx.strokeStyle = 'rgba(15,23,42,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (item.kind === 'engine') {
      // A bell: narrow at the throat, wide at the exit.
      ctx.moveTo(-w * 0.25, y);
      ctx.lineTo(w * 0.25, y);
      ctx.lineTo(w * 0.5, y + h);
      ctx.lineTo(-w * 0.5, y + h);
    } else if (item.kind === 'fairing') {
      // A straight barrel with an ogive nose.
      const nose = h * 0.4;
      ctx.moveTo(-w / 2, y + h);
      ctx.lineTo(-w / 2, y + nose);
      ctx.quadraticCurveTo(-w / 2, y, 0, y);
      ctx.quadraticCurveTo(w / 2, y, w / 2, y + nose);
      ctx.lineTo(w / 2, y + h);
    } else {
      ctx.rect(-w / 2, y, w, h);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

/** Fire out of the nozzle at the origin, pointing down the rocket's axis. */
function drawFlame(ctx, widthPx, thrustScale, time) {
  const flicker = 0.85 + 0.15 * Math.sin(time * 40) + 0.08 * Math.sin(time * 97);
  const length = widthPx * (5 + thrustScale * 4) * flicker;
  // A soft glow around the nozzle.
  const glow = ctx.createRadialGradient(0, widthPx * 0.3, 0, 0, widthPx * 0.3, widthPx * 1.6);
  glow.addColorStop(0, 'rgba(255,200,90,0.55)');
  glow.addColorStop(1, 'rgba(255,140,40,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, widthPx * 0.3, widthPx * 1.6, 0, Math.PI * 2);
  ctx.fill();
  const layers = [
    ['rgba(255,120,30,0.55)', 1, 1],
    ['rgba(255,190,60,0.85)', 0.7, 0.75],
    ['rgba(255,255,220,0.95)', 0.35, 0.45],
  ];
  for (const [colour, wk, lk] of layers) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(-(widthPx / 2) * wk, 0);
    ctx.quadraticCurveTo(-(widthPx * 0.7) * wk, length * lk * 0.45, 0, length * lk);
    ctx.quadraticCurveTo((widthPx * 0.7) * wk, length * lk * 0.45, (widthPx / 2) * wk, 0);
    ctx.closePath();
    ctx.fill();
  }
}

export default function LaunchAnimation({ analysis, layout, name, onClose }) {
  const plan = useMemo(() => planLaunch(analysis), [analysis]);
  const canvasRef = useRef(null);
  const fresh = (stars = []) => ({
    t: -COUNTDOWN_S,
    real: 0,
    debris: [],
    smoke: [],
    fire: [],
    stars,
    stageIndex: 0,
    fairing: true,
    boomAt: null,
  });
  const state = useRef(fresh());
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(SPEEDS[1]);
  const [hud, setHud] = useState({ t: -COUNTDOWN_S, flight: flightAt(plan, 0) });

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
    const s = state.current;
    if (!s.stars.length) {
      for (let i = 0; i < 160; i += 1) s.stars.push({ x: Math.random(), y: Math.random(), r: Math.random() * 1.3 + 0.3 });
    }
    let frame;
    let last = performance.now();
    let hudTick = 0;

    const draw = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (running) {
        // The countdown and a stuck vehicle run in real time; a flight runs `speed` times faster.
        s.t = Math.min(plan.durationS, s.t + dt * (s.t < 0 || plan.outcome === 'pad' ? 1 : speed));
        s.real += dt;
      }
      const t = s.t;
      const flight = flightAt(plan, Math.max(0, t));
      const alt = flight.altitudeKm;

      /* Sky: blue at the ground, black above about 80 km. */
      const k = clamp(alt / 80, 0, 1);
      const top = `rgb(${lerp(70, 2, k)},${lerp(130, 4, k)},${lerp(200, 12, k)})`;
      const bottom = `rgb(${lerp(150, 4, k)},${lerp(195, 8, k)},${lerp(235, 20, k)})`;
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, top);
      sky.addColorStop(1, bottom);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = `rgba(255,255,255,${clamp((alt - 25) / 40, 0, 1)})`;
      for (const star of s.stars) ctx.fillRect(star.x * W, star.y * H, star.r, star.r);

      /* The Earth's limb rises into view from orbit. */
      if (alt > 50) {
        ctx.fillStyle = 'rgba(40,110,210,0.9)';
        ctx.beginPath();
        ctx.ellipse(W / 2, H + W * 1.6 - clamp((alt - 50) * 0.9, 0, 120), W * 1.8, W * 1.65, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      /* The rocket stays in frame; the ground and clouds fall away beneath it. */
      const cx = W / 2;
      const padY = H * 0.72;
      const groundY = padY + alt * 900;
      for (let i = 0; i < 5; i += 1) {
        const y = groundY - 260 - i * 420;
        if (y > -80 && y < H + 80) {
          ctx.fillStyle = 'rgba(255,255,255,0.75)';
          ctx.beginPath();
          ctx.ellipse(((i * 0.29 + 0.15) % 1) * W, y, 90, 22, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (groundY < H + 40) {
        ctx.fillStyle = '#3f6212';
        ctx.fillRect(0, groundY, W, H);
        ctx.fillStyle = '#4b5563';
        ctx.fillRect(cx - 70, groundY - 6, 140, 8);
        ctx.fillRect(cx + 40, groundY - 140, 10, 134);
      }

      /* What is still attached, measured from the bottom of the lowest live stage. */
      const live = flight.stageIndex + 1;
      const attached = layout.all.filter(
        (i) => (i.stage === null || i.stage >= live) && !(i.kind === 'fairing' && !flight.fairing),
      );
      const baseM = attached.length ? Math.min(...attached.map((i) => i.yBottom)) : 0;
      const scale = (H * 0.42) / Math.max(10, layout.totalLengthM);
      const tilt = ((90 - flight.pitchDeg) * Math.PI) / 180;
      // The base of what is left, so the upper stage does not jump when one drops off.
      const baseY = padY - baseM * scale;

      /* Spent stages and fairing halves fall away from where they came off. */
      if (flight.stageIndex > s.stageIndex) {
        const spent = layout.all.filter((i) => i.stage === s.stageIndex + 1);
        if (spent.length) {
          // Anchored at the separation plane, the spent stage hangs below it and drops.
          const topM = Math.max(...spent.map((i) => i.yTop));
          s.debris.push({ items: spent, refM: topM, x: cx, y: baseY, angle: tilt, spin: 0.5, born: s.real, side: -0.4 });
        }
        s.stageIndex = flight.stageIndex;
      }
      if (s.fairing && !flight.fairing) {
        const fairing = layout.all.filter((i) => i.kind === 'fairing');
        for (const side of fairing.length ? [-1, 1] : []) {
          s.debris.push({ items: fairing, refM: baseM, x: cx, y: baseY, angle: tilt, spin: side * 0.9, born: s.real, side, clip: true });
        }
        s.fairing = false;
      }
      /* Destroyed: a flash, a fireball, and every part still attached thrown clear. */
      if (flight.destroyed && s.boomAt === null) {
        s.boomAt = s.real;
        for (const item of attached) {
          const mid = (item.yBottom + item.yTop) / 2;
          const up = (mid - baseM) * scale;
          s.debris.push({
            items: [item],
            refM: mid,
            x: cx + Math.sin(tilt) * up,
            y: baseY - Math.cos(tilt) * up,
            angle: tilt,
            spin: (Math.random() - 0.5) * 8,
            born: s.real,
            side: (Math.random() - 0.5) * 5,
            vy: -160 - Math.random() * 220,
            floor: groundY + 4,
          });
        }
        const boomY = Math.min(baseY, groundY) - 10;
        for (let i = 0; i < 140; i += 1) {
          const a = Math.random() * Math.PI * 2;
          const v = 40 + Math.random() * 260;
          s.fire.push({ x: cx, y: boomY, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.7 - 60, life: 1, r: 6 + Math.random() * 14 });
        }
      }
      s.debris = s.debris.filter((d) => s.real - d.born < 6);
      for (const d of s.debris) {
        const age = s.real - d.born + 0.0001;
        // Wreckage comes to rest on the ground; staged parts fall out of the picture.
        const y = Math.min(d.floor ?? Infinity, d.y + age * age * 140 + age * (d.vy ?? 30));
        const landed = d.floor !== undefined && y >= d.floor;
        ctx.save();
        ctx.translate(d.x + d.side * Math.min(age, landed ? age * 0.6 : age) * 70, y);
        ctx.rotate(d.angle + d.spin * Math.min(age, 2.5));
        if (d.clip) {
          ctx.beginPath();
          ctx.rect(d.side < 0 ? -2000 : 0, -4000, 2000, 8000);
          ctx.clip();
        }
        drawParts(ctx, d.items, d.refM, scale);
        ctx.restore();
      }

      /* Smoke and exhaust, left behind along the path. */
      const burning = flight.burning || (plan.outcome === 'pad' && t >= 0 && t < plan.durationS);
      // The fire is as wide as the burning stage, so nine engines make a big flame.
      const liveWidthM = Math.max(1, ...attached.filter((i) => i.stage === live).map((i) => i.diameterM ?? 0));
      const nozzleW = Math.max(16, liveWidthM * scale * 1.15);
      if (burning && t >= 0) {
        for (let i = 0; i < 4; i += 1) {
          const spread = (Math.random() - 0.5) * 0.6;
          s.smoke.push({
            x: cx - Math.sin(tilt) * 4,
            y: baseY + Math.cos(tilt) * 4,
            vx: -Math.sin(tilt + spread) * 140 + (Math.random() - 0.5) * 30,
            vy: Math.cos(tilt + spread) * 140 + 60,
            life: 1,
            r: 4 + Math.random() * 6,
          });
        }
      }
      s.smoke = s.smoke.slice(-400);
      for (const p of s.smoke) {
        p.x += p.vx * dt;
        p.y += p.vy * dt + (alt < 2 ? 0 : 30 * dt);
        p.life -= dt * 0.6;
        p.r += dt * 14;
        ctx.fillStyle = `rgba(210,210,215,${clamp(p.life, 0, 1) * clamp(1 - alt / 60, 0.05, 0.5)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      s.smoke = s.smoke.filter((p) => p.life > 0);

      /* The rocket itself, with fire out of its bottom while a stage burns. */
      const sinceBoom = s.boomAt === null ? Infinity : s.real - s.boomAt;
      const straining = plan.outcome === 'pad' && burning;
      const shake =
        (burning && alt < 1 ? (Math.random() - 0.5) * (straining ? 4 : 1.5) : 0) +
        (sinceBoom < 0.8 ? (Math.random() - 0.5) * 14 * (1 - sinceBoom / 0.8) : 0);
      if (!flight.destroyed) {
        ctx.save();
        ctx.translate(cx + shake, baseY);
        ctx.rotate(tilt);
        if (burning && t >= 0) {
          const thrustScale = straining ? 0.6 : clamp(analysis.liftoffTwr - 1, 0.2, 1);
          drawFlame(ctx, nozzleW, thrustScale, now / 1000);
        }
        drawParts(ctx, attached.filter((i) => !i.enclosed || !flight.fairing), baseM, scale);
        ctx.restore();
      }

      /* The fireball: white hot, then orange, then black smoke drifting up. */
      for (const p of s.fire) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 1 - dt * 1.8;
        p.vy = p.vy * (1 - dt * 1.8) - 25 * dt;
        p.life -= dt * 0.35;
        p.r += dt * 22;
        const life = clamp(p.life, 0, 1);
        const colour =
          life > 0.75
            ? `rgba(255,${Math.round(lerp(150, 245, (life - 0.75) * 4))},80,${life})`
            : life > 0.45
              ? `rgba(240,${Math.round(lerp(70, 150, (life - 0.45) / 0.3))},20,${life})`
              : `rgba(40,36,34,${life * 1.4})`;
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      s.fire = s.fire.filter((p) => p.life > 0);
      if (sinceBoom < 0.5) {
        ctx.fillStyle = `rgba(255,240,200,${0.8 * (1 - sinceBoom / 0.5)})`;
        ctx.fillRect(0, 0, W, H);
      }

      hudTick += dt;
      if (hudTick > 0.1) {
        hudTick = 0;
        setHud({ t, flight });
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [plan, layout, analysis.liftoffTwr, running, speed]);

  const t = hud.t;
  const done = plan && t >= plan.durationS;
  const event = plan?.events.filter((e) => e.t <= t).at(-1);
  const stageNumber = plan?.stages[hud.flight.stageIndex]?.number ?? 1;
  const clock = t < 0 ? `T-${Math.ceil(-t)}` : `T+${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black" role="dialog" aria-label={`Launch of ${name}`}>
      <canvas ref={canvasRef} className="h-full w-full" />

      <div className="pointer-events-none absolute left-4 top-4 space-y-1 rounded-md bg-black/55 px-4 py-3 font-mono text-sm text-white">
        <p className="text-xs uppercase tracking-widest text-white/60">{name}</p>
        <p className="text-2xl">{clock}</p>
        <p>
          {hud.flight.destroyed
            ? 'Vehicle destroyed'
            : `Stage ${stageNumber} ${hud.flight.burning ? 'burning' : 'coasting'}`}
        </p>
        <p>Altitude {num(hud.flight.altitudeKm, 1)} km</p>
        <p>Velocity gained {num(hud.flight.deltaVMs / 1000, 2)} km/s</p>
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-6 flex justify-center">
        {(event || t < 0) && (
          <p className="rounded-md bg-black/55 px-4 py-2 text-base text-white">
            {t < 0 ? 'Countdown' : event.label}
          </p>
        )}
      </div>

      {done && (
        <div className="pointer-events-none absolute inset-x-0 bottom-28 flex justify-center">
          <div className="rounded-lg bg-black/75 px-8 py-6 text-center text-white">
            <p className={`text-2xl ${plan.explodeAt !== undefined ? 'text-red-400' : ''}`}>{plan.label}</p>
            {plan.reason && <p className="mt-1 text-base text-white/85">{plan.reason}</p>}
            <p className="mt-1 text-sm text-white/70">
              {num(plan.totalDeltaVMs / 1000, 2)} km/s of velocity change from the rocket equation
            </p>
          </div>
        </div>
      )}

      <div className="absolute inset-x-0 bottom-4 flex flex-wrap items-center justify-center gap-2 px-4">
        <Button size="sm" variant="primary" icon={RotateCcw} onClick={restart}>
          Launch again
        </Button>
        <Button size="sm" variant="ghost" icon={running ? Pause : Play} onClick={() => setRunning((r) => !r)} disabled={done}>
          {running ? 'Pause' : 'Resume'}
        </Button>
        {SPEEDS.map((x) => (
          <Button key={x} size="sm" variant={x === speed ? 'primary' : 'ghost'} onClick={() => setSpeed(x)}>
            {x}×
          </Button>
        ))}
        <Button size="sm" variant="ghost" icon={X} onClick={onClose}>
          Close
        </Button>
      </div>
      <p className="pointer-events-none absolute bottom-16 inset-x-0 text-center text-2xs text-white/50">
        Velocity from the rocket equation; the climb and turn are illustrative.
      </p>
    </div>
  );
}
