"use client";
// The V3 constellation: soft stars that drift, twinkle and link with faint
// lines when they come close (from the Home "Your Line" screen). Purely
// decorative. Still when reduced motion is asked for, paused while the tab is
// hidden, and drawn at no more than 30 frames a second.
import { useEffect, useRef } from "react";

type Star = { x: number; y: number; vx: number; vy: number; r: number; p: number; z: number };

/** Repeatable "random" numbers, so the sky looks the same on every visit. */
function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647), s / 2147483647);
}

export function Constellation({ density = 1, className = "" }: { density?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let stars: Star[] = [];
    let w = 0;
    let h = 0;
    // The pointer nudges the sky a little (near stars move more than far ones).
    const look = { x: 0, y: 0, tx: 0, ty: 0 };

    const fit = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      if (!w || !h) return;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // About one star per 14,000 px², between 40 and 140.
      const count = Math.round(Math.max(40, Math.min(140, ((w * h) / 14000) * density)));
      const rnd = seeded(7);
      stars = Array.from({ length: count }, () => ({ x: rnd(), y: rnd(), vx: (rnd() - 0.5) * 0.012, vy: (rnd() - 0.5) * 0.012, r: 0.7 + rnd() * 1.4, p: rnd() * 6.28, z: 0.3 + rnd() * 0.7 }));
    };

    const draw = (step: number, t: number) => {
      if (!w || !h) return;
      ctx.clearRect(0, 0, w, h);
      const light = document.documentElement.classList.contains("theme-light");
      const dot = light ? "18,53,133" : "196,214,255";
      const line = light ? "18,53,133" : "120,160,255";
      const lineAlpha = light ? 0.22 : 0.4;
      const dotAlpha = light ? 0.5 : 0.9;
      look.x += (look.tx - look.x) * 0.06;
      look.y += (look.ty - look.y) * 0.06;
      const pts = stars.map((s) => {
        if (!still) {
          s.x += s.vx * step;
          s.y += s.vy * step;
          if (s.x < -0.02) s.x = 1.02;
          else if (s.x > 1.02) s.x = -0.02;
          if (s.y < -0.02) s.y = 1.02;
          else if (s.y > 1.02) s.y = -0.02;
        }
        return { px: s.x * w + look.x * 18 * s.z, py: s.y * h + look.y * 18 * s.z, s };
      });
      const reach = 110;
      ctx.lineWidth = 0.7;
      for (let a = 0; a < pts.length; a++) {
        for (let b = a + 1; b < pts.length; b++) {
          const dx = pts[a]!.px - pts[b]!.px;
          const dy = pts[a]!.py - pts[b]!.py;
          const d2 = dx * dx + dy * dy;
          if (d2 < reach * reach) {
            ctx.strokeStyle = `rgba(${line},${((1 - Math.sqrt(d2) / reach) * lineAlpha).toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(pts[a]!.px, pts[a]!.py);
            ctx.lineTo(pts[b]!.px, pts[b]!.py);
            ctx.stroke();
          }
        }
      }
      for (const { px, py, s } of pts) {
        const twinkle = still ? 0.8 : 0.62 + 0.38 * Math.sin((t / 1000) * (0.6 + s.z) + s.p);
        ctx.fillStyle = `rgba(${dot},${(dotAlpha * twinkle * (0.45 + 0.55 * s.z)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, s.r * (0.6 + 0.4 * s.z), 0, Math.PI * 2);
        ctx.fill();
      }
    };

    fit();
    draw(0, 0);
    const resize = new ResizeObserver(() => (fit(), draw(0, performance.now())));
    resize.observe(canvas);
    // Light and dark switch the colours, even when still.
    const theme = new MutationObserver(() => draw(0, performance.now()));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    if (still)
      return () => {
        resize.disconnect();
        theme.disconnect();
      };

    const onPointer = (e: PointerEvent) => {
      look.tx = (e.clientX / window.innerWidth - 0.5) * 2;
      look.ty = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener("pointermove", onPointer, { passive: true });
    let raf = 0;
    let last = 0;
    let acc = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (t - last) / 1000 || 0);
      last = t;
      if (document.hidden) return;
      acc += dt;
      if (acc < 0.033) return;
      draw(acc, t);
      acc = 0;
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onPointer);
      resize.disconnect();
      theme.disconnect();
    };
  }, [density]);

  return <canvas ref={ref} aria-hidden className={`pointer-events-none absolute inset-0 h-full w-full ${className}`} />;
}
