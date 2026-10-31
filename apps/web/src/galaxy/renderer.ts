import { brightnessLevel, genreColor, recencyOf, sizeBucket, StarGrid, withAlpha } from './logic';
import { fnv1a } from './layout';
import type { GalaxyData, GalaxyLayout } from './types';

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface RendererOptions {
  reducedMotion: boolean;
  phone: boolean;
  onSelect: (index: number) => void;
}

const BASE_PX = [3.4, 4.4, 5.8, 7.4, 9.2, 11.5];
const BG_STARS = Array.from({ length: 160 }, (_, i) => ({
  x: (fnv1a(`bx${i}`) % 10000) / 10000,
  y: (fnv1a(`by${i}`) % 10000) / 10000,
  a: 0.15 + ((fnv1a(`ba${i}`) % 100) / 100) * 0.35,
}));
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 12;
const NAMED_LABELS = 25;

/** Императивный рендер на одном canvas: спрайты, отсечение, сетка hit-test, рендер по требованию. */
export class GalaxyRenderer {
  cam: Camera = { x: 0, y: 0, zoom: 0.3 };
  selected = -1;
  highlight = -1;
  hover = -1;
  private userMoved = false;
  private constInfo: Map<string, { name: string; starCount: number; genre: string | null }>;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private raf = 0;
  private sprites = new Map<string, HTMLCanvasElement>();
  private grid: StarGrid;
  private order: number[];
  private colors: string[];
  private phase: Float32Array;
  private anim: { from: Camera; to: Camera; t0: number; dur: number } | null = null;
  private frameTimes: number[] = [];
  private lastFrame = 0;
  private windowStart = 0;
  private quality = { glow: true, twinkle: true, nebulae: true, dprCap: 2 };
  private now = Date.now();
  private edgeIdx: [number, number, number][] = [];
  private dirty = true;
  private disposed = false;
  private labelNames: Map<string, string>;

  constructor(
    private canvas: HTMLCanvasElement,
    private data: GalaxyData,
    private layout: GalaxyLayout,
    private opts: RendererOptions,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.grid = new StarGrid(layout.xs, layout.ys, 40);
    this.order = data.stars
      .map((_, i) => i)
      .sort((a, b) => data.stars[b]!.listens - data.stars[a]!.listens || a - b);
    this.colors = data.stars.map((s) => genreColor(s.primaryGenre));
    this.phase = Float32Array.from(data.stars, (s) => (fnv1a(`p:${s.trackId}`) % 628) / 100);
    this.labelNames = new Map(data.constellations.map((c) => [c.id, c.name]));
    this.constInfo = new Map(
      data.constellations.map((c) => [
        c.id,
        { name: c.name, starCount: c.starCount, genre: c.genre },
      ]),
    );
    const idx = new Map(data.stars.map((s, i) => [s.trackId, i]));
    for (const e of data.edges) {
      const a = idx.get(e.a);
      const b = idx.get(e.b);
      if (a !== undefined && b !== undefined) this.edgeIdx.push([a, b, e.weight]);
    }
    if (opts.phone) this.quality.nebulae = false;
    this.quality.dprCap = opts.phone ? 1.5 : 2;
    this.fit(false);
  }

  starCount() {
    return this.data.stars.length;
  }

  resize(w: number, h: number) {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.dpr = Math.min(window.devicePixelRatio || 1, this.quality.dprCap);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    if (!this.userMoved) this.fit(false);
    else this.invalidate();
  }

  /** Вписывает все звёзды в экран с отступом 10% по краям. */
  fit(animate = true) {
    const b = this.layout.bounds;
    const w = this.w || 800;
    const h = this.h || 600;
    const bw = Math.max(300, b.maxX - b.minX);
    const bh = Math.max(300, b.maxY - b.minY);
    const zoom = Math.min(3, Math.max(MIN_ZOOM, Math.min(w / (bw * 1.2), h / (bh * 1.2))));
    if (animate) this.userMoved = false;
    this.moveTo({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, zoom }, animate);
  }

  /** Плавный (≤1.2 с) или мгновенный (reduced-motion) переход камеры. */
  moveTo(target: Camera, animate = true) {
    const to = { ...target, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, target.zoom)) };
    if (!animate || this.opts.reducedMotion) {
      this.cam = to;
      this.anim = null;
    } else {
      this.anim = { from: { ...this.cam }, to, t0: performance.now(), dur: 1200 };
    }
    this.invalidate();
  }

  focusStar(i: number, zoom = 2.5) {
    this.userMoved = true;
    this.moveTo({
      x: this.layout.xs[i]!,
      y: this.layout.ys[i]!,
      zoom: Math.max(this.cam.zoom, zoom),
    });
  }

  panBy(dxPx: number, dyPx: number) {
    this.userMoved = true;
    this.anim = null;
    this.cam.x -= dxPx / this.cam.zoom;
    this.cam.y -= dyPx / this.cam.zoom;
    this.invalidate();
  }

  zoomAt(factor: number, px: number, py: number) {
    this.userMoved = true;
    this.anim = null;
    const before = this.toWorld(px, py);
    this.cam.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.cam.zoom * factor));
    const after = this.toWorld(px, py);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
    this.invalidate();
  }

  toWorld(px: number, py: number) {
    return {
      x: (px - this.w / 2) / this.cam.zoom + this.cam.x,
      y: (py - this.h / 2) / this.cam.zoom + this.cam.y,
    };
  }

  /** Звезда под точкой экрана; радиус ≥ 12 px на таче. */
  hitTest(px: number, py: number, touch: boolean): number {
    const p = this.toWorld(px, py);
    return this.grid.hit(p.x, p.y, (touch ? 14 : 9) / this.cam.zoom);
  }

  setHover(i: number) {
    if (i === this.hover) return;
    this.hover = i;
    this.invalidate();
  }

  invalidate() {
    this.dirty = true;
    if (!this.raf && !this.disposed) this.raf = requestAnimationFrame(this.frame);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
  }

  private hasBurning(): boolean {
    if (this.opts.reducedMotion || !this.quality.twinkle) return false;
    for (const s of this.data.stars)
      if (recencyOf(s.lastListenedAt, this.now) !== 'dim') return true;
    return false;
  }

  private frame = (t: number) => {
    this.raf = 0;
    if (this.disposed) return;
    this.now = Date.now();
    if (this.anim) {
      const k = Math.min(1, (t - this.anim.t0) / this.anim.dur);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const { from, to } = this.anim;
      // зум интерполируем в логарифме, чтобы пролёт ощущался ровным
      this.cam = {
        x: from.x + (to.x - from.x) * e,
        y: from.y + (to.y - from.y) * e,
        zoom: Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * e),
      };
      if (k >= 1) this.anim = null;
    }
    const t0 = performance.now();
    this.draw(t);
    this.measure(performance.now() - t0, t);
    this.dirty = false;
    if (this.anim || this.hasBurning()) this.raf = requestAnimationFrame(this.frame);
  };

  /** Адаптивное качество (§3.4): среднее время кадра за 2 с. */
  private measure(ms: number, t: number) {
    if (!this.windowStart) this.windowStart = t;
    this.frameTimes.push(ms);
    if (t - this.windowStart < 2000) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes = [];
    this.windowStart = t;
    if (avg > 24) {
      this.quality.twinkle = false;
      this.quality.nebulae = false;
      this.quality.glow = false;
      if (this.quality.dprCap > 1) {
        this.quality.dprCap = 1;
        this.resize(this.w, this.h);
      }
    } else if (avg > 20) this.quality.glow = false;
  }

  private sprite(color: string, bucket: number, level: number, halo = false): HTMLCanvasElement {
    const key = `${color}|${bucket}|${level}|${halo ? 1 : 0}`;
    let c = this.sprites.get(key);
    if (c) return c;
    const r = BASE_PX[bucket]! * (halo ? 3.2 : 2);
    const size = Math.ceil(r * 2 * 2);
    c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    const mid = size / 2;
    const grad = g.createRadialGradient(mid, mid, 0, mid, mid, mid);
    if (halo) {
      grad.addColorStop(0, 'rgba(255,255,255,0.35)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.12)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, size, size);
    } else {
      const core = [0.55, 0.85, 1][level]!;
      g.globalAlpha = core;
      grad.addColorStop(0, '#fff');
      grad.addColorStop(0.18, color);
      grad.addColorStop(0.5, color);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, size, size);
    }
    this.sprites.set(key, c);
    return c;
  }

  private draw(t: number) {
    const { ctx, w, h, cam, dpr } = this;
    const { xs, ys } = this.layout;
    const { stars } = this.data;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#05060f');
    bg.addColorStop(1, '#0c0a1f');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const vx0 = cam.x - w / 2 / cam.zoom - 40;
    const vx1 = cam.x + w / 2 / cam.zoom + 40;
    const vy0 = cam.y - h / 2 / cam.zoom - 40;
    const vy1 = cam.y + h / 2 / cam.zoom + 40;
    const sx = (x: number) => (x - cam.x) * cam.zoom + w / 2;
    const sy = (y: number) => (y - cam.y) * cam.zoom + h / 2;

    // фоновая россыпь с лёгким параллаксом
    const par = this.opts.reducedMotion ? 0 : 0.06;
    ctx.fillStyle = '#cfd8ff';
    for (const b of BG_STARS) {
      const bx = (((b.x * w - cam.x * cam.zoom * par) % w) + w) % w;
      const by = (((b.y * h - cam.y * cam.zoom * par) % h) + h) % h;
      ctx.globalAlpha = b.a;
      ctx.fillRect(bx, by, 1.3, 1.3);
    }
    ctx.globalAlpha = 1;

    // цветные туманности созвездий
    if (this.quality.nebulae) {
      for (const c of this.layout.constellationCenters) {
        const info = this.constInfo.get(c.id);
        const r = (c.r + 80) * cam.zoom * 1.4;
        const cx = sx(c.x);
        const cy = sy(c.y);
        if (cx + r < 0 || cx - r > w || cy + r < 0 || cy - r > h) continue;
        const col = genreColor(info?.genre ?? 'other');
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, withAlpha(col, 0.2));
        g.addColorStop(0.55, withAlpha(col, 0.08));
        g.addColorStop(1, withAlpha(col, 0));
        ctx.fillStyle = g;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
    }

    // туманности плейлистов
    if (this.quality.nebulae) {
      for (const n of this.layout.nebulae) {
        const r = n.r * cam.zoom;
        const cx = sx(n.x);
        const cy = sy(n.y);
        if (cx + r < 0 || cx - r > w || cy + r < 0 || cy - r > h || r < 6) continue;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        const hue = fnv1a(`n:${n.playlistId}`) % 360;
        g.addColorStop(0, `hsla(${hue},70%,55%,0.16)`);
        g.addColorStop(1, `hsla(${hue},70%,55%,0)`);
        ctx.fillStyle = g;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
    }

    // рёбра: при зуме и у выбранной звезды
    const showAll = cam.zoom >= 1.5;
    if (showAll || this.selected >= 0) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(160,170,255,0.22)';
      ctx.beginPath();
      for (const [a, b] of this.edgeIdx) {
        const mine = a === this.selected || b === this.selected;
        if (!showAll && !mine) continue;
        const ax = xs[a]!;
        const ay = ys[a]!;
        const bx = xs[b]!;
        const by = ys[b]!;
        if (
          (ax < vx0 && bx < vx0) ||
          (ax > vx1 && bx > vx1) ||
          (ay < vy0 && by < vy0) ||
          (ay > vy1 && by > vy1)
        )
          continue;
        ctx.moveTo(sx(ax), sy(ay));
        ctx.lineTo(sx(bx), sy(by));
      }
      ctx.stroke();
    }

    // звёзды
    const scale = Math.min(2.2, Math.max(0.75, Math.pow(cam.zoom, 0.4)));
    const reduced = this.opts.reducedMotion || !this.quality.twinkle;
    const time = t / 1000;
    for (let i = 0; i < stars.length; i++) {
      const x = xs[i]!;
      const y = ys[i]!;
      if (x < vx0 || x > vx1 || y < vy0 || y > vy1) continue;
      const s = stars[i]!;
      const bucket = sizeBucket(s.listens);
      const level = brightnessLevel(s, this.now);
      const rec = recencyOf(s.lastListenedAt, this.now);
      let alpha = 1;
      if (!reduced) {
        if (rec === 'burning')
          alpha = 0.75 + 0.25 * Math.sin(time * 2 * Math.PI * 1.5 + this.phase[i]!);
        else if (rec === 'weak') alpha = 0.9 + 0.1 * Math.sin(time * 1.2 + this.phase[i]!);
      }
      const px = sx(x);
      const py = sy(y);
      const size = BASE_PX[bucket]! * scale;
      ctx.globalAlpha = alpha;
      if (size < 1.8) {
        ctx.fillStyle = this.colors[i]!;
        ctx.fillRect(px - 0.75, py - 0.75, 1.5, 1.5);
      } else {
        if (s.liked && this.quality.glow) {
          const hs = size * 3.2 * 2;
          ctx.drawImage(this.sprite('#fff', bucket, 1, true), px - hs / 2, py - hs / 2, hs, hs);
        }
        const d = size * 4;
        ctx.drawImage(this.sprite(this.colors[i]!, bucket, level), px - d / 2, py - d / 2, d, d);
        if (reduced && rec === 'burning' && this.quality.glow) {
          // статичный ореол вместо пульсации
          const hs = size * 6;
          ctx.globalAlpha = 0.5;
          ctx.drawImage(this.sprite('#fff', bucket, 1, true), px - hs / 2, py - hs / 2, hs, hs);
        }
      }
    }
    ctx.globalAlpha = 1;

    // подписи созвездий: по важности, без наложений
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    if (cam.zoom < 2.5) {
      ctx.font = '700 14px system-ui, sans-serif';
      ctx.shadowColor = 'rgba(0,0,0,0.95)';
      ctx.shadowBlur = 5;
      ctx.fillStyle = '#f2f4ff';
      const placed: [number, number, number, number][] = [];
      const cs = [...this.layout.constellationCenters].sort(
        (a, b) =>
          (this.constInfo.get(b.id)?.starCount ?? 0) - (this.constInfo.get(a.id)?.starCount ?? 0),
      );
      for (const c of cs) {
        const px = sx(c.x);
        const py = sy(c.y) - Math.max(18, c.r * cam.zoom * 0.7);
        if (px < -80 || px > w + 80 || py < -20 || py > h + 20) continue;
        const text = this.labelNames.get(c.id) ?? c.id;
        const tw = ctx.measureText(text).width / 2 + 6;
        const box: [number, number, number, number] = [px - tw, py - 16, px + tw, py + 4];
        if (placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1]))
          continue;
        placed.push(box);
        ctx.fillText(text, px, py);
      }
      ctx.shadowBlur = 0;
    }
    if (cam.zoom >= 3) {
      ctx.font = '12px system-ui, sans-serif';
      ctx.shadowColor = 'rgba(0,0,0,0.95)';
      ctx.shadowBlur = 4;
      ctx.fillStyle = 'rgba(235,238,255,0.95)';
      let drawn = 0;
      for (const i of this.order) {
        if (drawn >= NAMED_LABELS) break;
        const x = xs[i]!;
        const y = ys[i]!;
        if (x < vx0 || x > vx1 || y < vy0 || y > vy1) continue;
        ctx.fillText(stars[i]!.title, sx(x), sy(y) - 16);
        drawn++;
      }
      ctx.shadowBlur = 0;
    }

    // наведение: кольцо и тултип «Трек — Артист»
    if (this.hover >= 0) {
      const i = this.hover;
      const px = sx(xs[i]!);
      const py = sy(ys[i]!);
      const r = BASE_PX[sizeBucket(stars[i]!.listens)]! * scale + 5;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.stroke();
      const text = `${stars[i]!.title} — ${stars[i]!.artistName}`;
      ctx.font = '13px system-ui, sans-serif';
      const tw = Math.min(ctx.measureText(text).width + 16, w - 8);
      const tx = Math.min(Math.max(px - tw / 2, 4), w - tw - 4);
      const ty = py - r - 34 < 4 ? py + r + 8 : py - r - 34;
      ctx.fillStyle = 'rgba(12,12,24,0.92)';
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, 26, 6);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'left';
      ctx.save();
      ctx.beginPath();
      ctx.rect(tx + 8, ty, tw - 16, 26);
      ctx.clip();
      ctx.fillText(text, tx + 8, ty + 17);
      ctx.restore();
      ctx.textAlign = 'center';
    }

    // выбор и подсветка найденной звезды
    for (const i of [this.highlight, this.selected]) {
      if (i < 0) continue;
      ctx.strokeStyle = i === this.selected ? '#ffffff' : '#ffe066';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx(xs[i]!), sy(ys[i]!), 18, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}
