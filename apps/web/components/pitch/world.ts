// The Pitch, drawn with three.js: a floodlit pitch at night, stands with
// phone lights, your line in kit, the ball and the markers. Loaded only on the
// Pitch screen. It draws what the game state says; the rules are in engine.ts.
import * as THREE from "three";
import { YOU_Z, catchRadius, type Field, type GameState } from "./engine";

export interface WorldPlayer {
  id: string;
  name: string;
  kind: "you" | "coach" | "mate";
  /** Hits power passes: shown with a small cyan armband. */
  power?: boolean;
}

export interface View {
  /** Player the camera is close on (idle only), or null. */
  focus: string | null;
}

export interface World {
  field(): Field;
  render(dt: number, s: GameState, view: View): void;
  /** Screen position of your feet, for score pop-ups. */
  youOnScreen(): { x: number; y: number };
  dispose(): void;
}

const CATCH_Z = 1.55;
const SKIN = ["#8D5524", "#C68642", "#5C3A21", "#E0AC69", "#3B2219", "#F1C27D", "#7A4B2A"];
const HAIR = ["#1B1410", "#2A1B12", "#0E0B09", "#3D2A1E", "#141414"];

const hash = (s: string) => {
  let h = 7;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
};
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const turn = (from: number, to: number) => {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, aniso = 1) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

const radial = (inner: string) =>
  canvasTexture(64, 64, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    r.addColorStop(0, inner);
    r.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, w, h);
  });

// ---------- the pitch ----------
const PITCH = { w: 36, near: 9, far: -27 }; // z from near (behind you) to far (the goal line)

function pitchTexture(aniso: number) {
  const len = PITCH.near - PITCH.far;
  const px = 28; // pixels a metre
  return canvasTexture(
    PITCH.w * px,
    len * px,
    (g, w, h) => {
      const stripes = 14;
      for (let i = 0; i < stripes; i++) {
        g.fillStyle = i % 2 ? "#1E5A2E" : "#236634";
        g.fillRect(0, (i * h) / stripes, w, h / stripes + 1);
      }
      // Grain.
      for (let i = 0; i < 9000; i++) {
        g.fillStyle = `rgba(${Math.random() < 0.5 ? "0,0,0" : "255,255,255"},${Math.random() * 0.05})`;
        g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      }
      const Z = (z: number) => (PITCH.near - z) * px;
      const X = (x: number) => (x + PITCH.w / 2) * px;
      g.strokeStyle = "rgba(255,255,255,0.85)";
      g.lineWidth = 0.12 * px;
      const half = PITCH.w / 2 - 1.5;
      g.strokeRect(X(-half), Z(PITCH.near - 1.5), 2 * half * px, (PITCH.near - 1.5 - (PITCH.far + 1.5)) * px);
      // Halfway line and centre circle, around where your line stands.
      g.beginPath();
      g.moveTo(X(-half), Z(-7));
      g.lineTo(X(half), Z(-7));
      g.stroke();
      g.beginPath();
      g.arc(X(0), Z(-7), 4.6 * px, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = "rgba(255,255,255,0.9)";
      g.beginPath();
      g.arc(X(0), Z(-7), 0.22 * px, 0, Math.PI * 2);
      g.fill();
      // Penalty and goal areas at the far end.
      const gl = PITCH.far + 1.5;
      g.strokeRect(X(-9), Z(gl + 8), 18 * px, 8 * px);
      g.strokeRect(X(-4), Z(gl + 3), 8 * px, 3 * px);
      g.beginPath();
      g.arc(X(0), Z(gl + 8), 3.2 * px, Math.PI * 0.18, Math.PI * 0.82);
      g.stroke();
    },
    aniso,
  );
}

// ---------- a player ----------
interface Figure {
  p: WorldPlayer;
  group: THREE.Group;
  body: THREE.Group;
  legs: [THREE.Group, THREE.Group];
  arms: [THREE.Group, THREE.Group];
  shadow: THREE.Mesh;
  hit: THREE.Mesh;
  label: HTMLDivElement;
  yaw: number;
  phase: number;
  /** 0 standing .. 1 running. */
  k: number;
  home: THREE.Vector3;
  seed: number;
  shown: number;
}

function limb(radius: number, length: number, mat: THREE.Material, lower: THREE.Material | null, shadows: boolean) {
  const pivot = new THREE.Group();
  const upper = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length * 0.5, 4, 8), mat);
  upper.position.y = -length * 0.3;
  upper.castShadow = shadows;
  pivot.add(upper);
  if (lower) {
    const l = new THREE.Mesh(new THREE.CapsuleGeometry(radius * 0.9, length * 0.45, 4, 8), lower);
    l.position.y = -length * 0.78;
    l.castShadow = shadows;
    pivot.add(l);
  }
  return pivot;
}

function figure(p: WorldPlayer, shadowTex: THREE.Texture, shadows: boolean, labelHost: HTMLElement): Figure {
  const seed = hash(p.id);
  const skin = new THREE.MeshStandardMaterial({ color: SKIN[seed % SKIN.length], roughness: 0.7 });
  const hair = new THREE.MeshStandardMaterial({ color: HAIR[(seed >> 3) % HAIR.length], roughness: 0.9 });
  const kitColour = p.kind === "you" ? "#F4F6FF" : p.kind === "coach" ? "#0E6B6B" : "#123585";
  const kit = new THREE.MeshStandardMaterial({ color: kitColour, roughness: 0.55 });
  const trim = new THREE.MeshStandardMaterial({ color: p.kind === "you" ? "#123585" : "#F4F6FF", roughness: 0.5 });
  const shorts = new THREE.MeshStandardMaterial({ color: p.kind === "coach" ? "#0B3F3F" : p.kind === "you" ? "#1A2A5E" : "#0B1638", roughness: 0.7 });
  const sock = new THREE.MeshStandardMaterial({ color: p.kind === "you" ? "#F4F6FF" : "#0B1638", roughness: 0.7 });

  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.42, 6, 12), kit);
  torso.position.y = 1.2;
  torso.scale.set(1, 1, 0.72);
  torso.castShadow = shadows;
  body.add(torso);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.025, 6, 16), trim);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 1.5;
  body.add(collar);
  const hips = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.08, 4, 10), shorts);
  hips.position.y = 0.86;
  hips.scale.set(1.05, 1, 0.75);
  body.add(hips);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 8), skin);
  neck.position.y = 1.55;
  body.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), skin);
  head.position.y = 1.7;
  head.scale.set(0.95, 1.08, 1);
  head.castShadow = shadows;
  body.add(head);
  // A simple face, so you can tell which way someone is looking.
  const eyeMat = new THREE.MeshBasicMaterial({ color: "#0B0B10" });
  for (const x of [-0.055, 0.055]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), eyeMat);
    eye.position.set(x, 1.725, 0.142);
    body.add(eye);
  }
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 0.01), new THREE.MeshBasicMaterial({ color: "#3A1712" }));
  mouth.position.set(0, 1.64, 0.152);
  body.add(mouth);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.168, 16, 10, 0, Math.PI * 2, 0, Math.PI * (0.38 + ((seed >> 5) % 3) * 0.05)), hair);
  cap.position.y = 1.72;
  cap.rotation.x = -0.25;
  body.add(cap);

  const legL = limb(0.085, 0.82, shorts, sock, shadows);
  const legR = limb(0.085, 0.82, shorts, sock, shadows);
  legL.position.set(-0.1, 0.86, 0);
  legR.position.set(0.1, 0.86, 0);
  const boot = new THREE.MeshStandardMaterial({ color: "#0A0A0A", roughness: 0.4 });
  [legL, legR].forEach((l) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.24), boot);
    b.position.set(0, -0.82, 0.05);
    l.add(b);
  });
  body.add(legL, legR);
  const armL = limb(0.06, 0.62, kit, skin, shadows);
  const armR = limb(0.06, 0.62, kit, skin, shadows);
  armL.position.set(-0.29, 1.42, 0);
  armR.position.set(0.29, 1.42, 0);
  armL.rotation.z = -0.12;
  armR.rotation.z = 0.12;
  if (p.power) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.07, 10), new THREE.MeshStandardMaterial({ color: "#01FDFF", emissive: "#01A9B0", emissiveIntensity: 0.8 }));
    band.position.y = -0.14;
    armL.add(band);
  }
  body.add(armL, armR);

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.55 }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.012;
  group.add(shadow);

  // A generous invisible target for taps.
  const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 2.1, 8), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  hit.position.y = 1.05;
  hit.userData.id = p.id;
  group.add(hit);

  const label = document.createElement("div");
  label.className = `pitch-label ${p.kind === "you" ? "is-you" : ""}`;
  label.textContent = p.kind === "you" ? "You" : p.name.split(/\s+/)[0] ?? p.name;
  labelHost.appendChild(label);

  return { p, group, body, legs: [legL, legR], arms: [armL, armR], shadow, hit, label, yaw: 0, phase: seed % 7, k: 0, home: new THREE.Vector3(), seed, shown: 1 };
}

// ---------- the world ----------
export function createWorld(opts: { canvasHost: HTMLElement; labelHost: HTMLElement; players: WorldPlayer[]; onTap: (id: string | null) => void }): World | null {
  const { canvasHost, labelHost } = opts;
  const lowPower = (navigator.hardwareConcurrency || 4) <= 4 || ((navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4) <= 2;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: !lowPower, powerPreference: "high-performance" });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  const shadows = !lowPower;
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const canvas = renderer.domElement;
  canvas.style.cssText = "width:100%;height:100%;display:block;touch-action:none;";
  canvasHost.appendChild(canvas);
  const aniso = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

  const scene = new THREE.Scene();
  scene.background = canvasTexture(8, 512, (g, w, h) => {
    const r = g.createLinearGradient(0, 0, 0, h);
    r.addColorStop(0, "#03050C");
    r.addColorStop(0.55, "#0A1430");
    r.addColorStop(1, "#14234D");
    g.fillStyle = r;
    g.fillRect(0, 0, w, h);
  });
  scene.fog = new THREE.Fog("#0A1128", 34, 80);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  const camPos = new THREE.Vector3(0.4, 2.7, 7.8);
  const camLook = new THREE.Vector3(0, 0.15, -8);
  camera.position.copy(camPos);

  // Light: a cool sky, floodlights from the corners.
  scene.add(new THREE.HemisphereLight("#9FB4FF", "#0B1020", 0.55));
  const sun = new THREE.DirectionalLight("#FFF6E8", 1.6);
  sun.position.set(-12, 22, 10);
  sun.target.position.set(0, 0, -5);
  sun.castShadow = shadows;
  if (shadows) {
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 60 });
    sun.shadow.bias = -0.0008;
  }
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight("#9CC2FF", 0.45);
  fill.position.set(14, 16, -20);
  scene.add(fill);

  // Ground and pitch.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({ color: "#0C1A12", roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.01;
  scene.add(ground);
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(PITCH.w, PITCH.near - PITCH.far), new THREE.MeshStandardMaterial({ map: pitchTexture(aniso), roughness: 0.92 }));
  pitch.rotation.x = -Math.PI / 2;
  pitch.position.z = (PITCH.near + PITCH.far) / 2;
  pitch.receiveShadow = shadows;
  scene.add(pitch);

  // The goal at the far end.
  const post = new THREE.MeshStandardMaterial({ color: "#F4F6FF", roughness: 0.3 });
  const gz = PITCH.far + 1.5;
  const goal = new THREE.Group();
  for (const x of [-3.66, 3.66]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.44, 10), post);
    pole.position.set(x, 1.22, 0);
    goal.add(pole);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 7.44, 10), post);
  bar.rotation.z = Math.PI / 2;
  bar.position.y = 2.44;
  goal.add(bar);
  const netTex = canvasTexture(256, 128, (g, w, h) => {
    g.strokeStyle = "rgba(255,255,255,0.55)";
    g.lineWidth = 1.5;
    for (let x = 0; x <= w; x += 8) (g.beginPath(), g.moveTo(x, 0), g.lineTo(x, h), g.stroke());
    for (let y = 0; y <= h; y += 8) (g.beginPath(), g.moveTo(0, y), g.lineTo(w, y), g.stroke());
  });
  const net = new THREE.Mesh(new THREE.PlaneGeometry(7.3, 2.4), new THREE.MeshBasicMaterial({ map: netTex, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  net.position.set(0, 1.2, -1.2);
  net.rotation.x = -0.25;
  goal.add(net);
  goal.position.z = gz;
  scene.add(goal);

  // Stands with phone lights in the crowd.
  const standMat = new THREE.MeshStandardMaterial({ color: "#0D1530", roughness: 0.95 });
  const crowd: number[] = [];
  const crowdCol: number[] = [];
  const palette = [new THREE.Color("#FFFFFF"), new THREE.Color("#9FD8FF"), new THREE.Color("#01FDFF"), new THREE.Color("#FFD24D")];
  const stand = (cx: number, cz: number, w: number, d: number, rotY: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 6, d), standMat);
    m.position.set(cx, 3, cz);
    m.rotation.y = rotY;
    scene.add(m);
    for (let i = 0; i < (lowPower ? 220 : 520); i++) {
      const u = Math.random() - 0.5;
      const v = Math.random();
      const local = new THREE.Vector3(u * w * 0.96, 1 + v * 4.6, d / 2 + 0.02);
      local.applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
      crowd.push(cx + local.x, local.y, cz + local.z);
      const c = palette[Math.random() < 0.82 ? 0 : 1 + Math.floor(Math.random() * 3)]!;
      crowdCol.push(c.r, c.g, c.b);
    }
  };
  stand(-PITCH.w / 2 - 6, -9, 44, 6, Math.PI / 2);
  stand(PITCH.w / 2 + 6, -9, 44, 6, -Math.PI / 2);
  stand(0, PITCH.far - 7, 46, 6, 0);
  const crowdGeo = new THREE.BufferGeometry();
  crowdGeo.setAttribute("position", new THREE.Float32BufferAttribute(crowd, 3));
  crowdGeo.setAttribute("color", new THREE.Float32BufferAttribute(crowdCol, 3));
  const crowdMat = new THREE.PointsMaterial({ size: 0.12, vertexColors: true, transparent: true, opacity: 0.9, fog: true });
  scene.add(new THREE.Points(crowdGeo, crowdMat));

  // Floodlight towers.
  const glowTex = radial("rgba(255,250,235,1)");
  const towerMat = new THREE.MeshStandardMaterial({ color: "#1A2238", roughness: 0.6 });
  const lampMat = new THREE.MeshBasicMaterial({ color: "#FFFBEF" });
  for (const [x, z] of [
    [-PITCH.w / 2 - 3, PITCH.near - 2],
    [PITCH.w / 2 + 3, PITCH.near - 2],
    [-PITCH.w / 2 - 3, PITCH.far - 2],
    [PITCH.w / 2 + 3, PITCH.far - 2],
  ] as [number, number][]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.32, 22, 8), towerMat);
    pole.position.set(x, 11, z);
    scene.add(pole);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(3, 1.6, 0.3), lampMat);
    lamp.position.set(x, 22.5, z);
    lamp.lookAt(0, 0, -6);
    scene.add(lamp);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.85, fog: false }));
    glow.scale.set(16, 16, 1);
    glow.position.set(x, 22.5, z);
    scene.add(glow);
  }

  // Stars.
  {
    const pts: number[] = [];
    for (let i = 0; i < 700; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.random() * Math.PI * 0.42;
      const r = 120;
      pts.push(r * Math.sin(ph) * Math.cos(th), 18 + r * Math.cos(ph) * 0.6, r * Math.sin(ph) * Math.sin(th) - 20);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: "#C4D6FF", size: 0.5, sizeAttenuation: true, fog: false, transparent: true, opacity: 0.85 })));
  }

  // The ball and its shadow.
  const ballTex = canvasTexture(256, 128, (g, w, h) => {
    g.fillStyle = "#F4F6FF";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#10142A";
    for (let i = 0; i < 16; i++) {
      const x = ((i * 53) % w) + 10;
      const y = ((i * 37) % h) + 8;
      g.beginPath();
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        g.lineTo(x + Math.cos(a) * 11, y + Math.sin(a) * 11);
      }
      g.fill();
    }
  });
  const ballMat = new THREE.MeshStandardMaterial({ map: ballTex, roughness: 0.45 });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.11, 18, 14), ballMat);
  ball.castShadow = shadows;
  scene.add(ball);
  const shadowTex = radial("rgba(0,0,0,0.8)");
  const ballShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.5 }));
  ballShadow.rotation.x = -Math.PI / 2;
  ballShadow.position.y = 0.014;
  scene.add(ballShadow);
  const trail = new THREE.Sprite(new THREE.SpriteMaterial({ map: radial("rgba(1,253,255,0.9)"), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  trail.scale.set(0.9, 0.9, 1);
  scene.add(trail);

  // Markers: the star over who the ball should go back to, the arrow over who
  // it will go to, and the ring where the ball will land.
  const starTex = canvasTexture(64, 64, (g) => {
    g.translate(32, 32);
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 11 : 26;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.fillStyle = "#01FDFF";
    g.shadowColor = "rgba(1,253,255,.9)";
    g.shadowBlur = 10;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = "#07090F";
    g.stroke();
  });
  const chevTex = canvasTexture(64, 64, (g) => {
    g.beginPath();
    g.moveTo(10, 18);
    g.lineTo(32, 46);
    g.lineTo(54, 18);
    g.lineCap = "round";
    g.lineJoin = "round";
    g.lineWidth = 9;
    g.strokeStyle = "rgba(7,9,15,.7)";
    g.stroke();
    g.lineWidth = 5;
    g.strokeStyle = "#fff";
    g.stroke();
  });
  const marker = (tex: THREE.Texture, size: number) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
    s.scale.set(size, size, 1);
    s.renderOrder = 20;
    s.visible = false;
    scene.add(s);
    return s;
  };
  const star = marker(starTex, 0.5);
  const chev = marker(chevTex, 0.34);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color: "#01FDFF", transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  scene.add(ring);

  // Players.
  const figs = opts.players.map((p) => figure(p, shadowTex, shadows, labelHost));
  const byId = new Map(figs.map((f) => [f.p.id, f]));
  const you = figs.find((f) => f.p.kind === "you")!;
  const coach = figs.find((f) => f.p.kind === "coach") ?? null;
  const mates = figs.filter((f) => f.p.kind === "mate");
  figs.forEach((f) => scene.add(f.group));

  // Idle homes: you at the front, your coach to the side, your line around the centre circle.
  you.home.set(1.6, 0, 0.9);
  coach?.home.set(-3, 0, -3.6);
  mates.forEach((f, i) => {
    const n = mates.length;
    const a = (i / Math.max(1, n)) * Math.PI * 2 + 0.4;
    const r = n <= 3 ? 3 : n <= 6 ? 4 : 5.2;
    f.home.set(Math.cos(a) * r * 1.15, 0, -7 + Math.sin(a) * r * 0.8);
  });
  figs.forEach((f) => f.group.position.copy(f.home));

  // ---------- field size from the camera ----------
  const playFov = () => (camera.aspect < 0.7 ? 62 : 50);
  const tanHalf = () => Math.tan(THREE.MathUtils.degToRad(playFov() / 2));
  const field = (): Field => ({
    halfWidth: clamp(7 * camera.aspect * tanHalf() * 0.8, 1.2, 3.3),
    widthAt: (z: number) => clamp((9 - z) * camera.aspect * tanHalf() * 0.86, 1.4, 7),
  });

  const resize = () => {
    const w = canvasHost.clientWidth;
    const h = canvasHost.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvasHost);
  resize();

  // ---------- idle: look around, tap a player ----------
  const look = { yaw: 0, pitch: 0, zoom: 1, tyaw: 0, tpitch: 0 };
  const pointers = new Map<number, { x: number; y: number }>();
  let moved = 0;
  let mode: GameState["phase"] = "idle";
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const onDown = (e: PointerEvent) => {
    if (mode !== "idle") return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = 0;
  };
  const onMove = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p || mode !== "idle") return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    look.tyaw = clamp(look.tyaw + dx * 0.0035, -0.6, 0.6);
    look.tpitch = clamp(look.tpitch + dy * 0.0025, -0.14, 0.22);
  };
  const onUp = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (mode !== "idle" || moved > 6) return;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(
      figs.filter((f) => f.group.visible).map((f) => f.hit),
      false,
    );
    opts.onTap(hits.length ? (hits[0]!.object.userData.id as string) : null);
  };
  const onWheel = (e: WheelEvent) => {
    if (mode !== "idle") return;
    e.preventDefault();
    look.zoom = clamp(look.zoom * (1 + e.deltaY * 0.001), 0.6, 1.15);
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", (e) => pointers.delete(e.pointerId));
  canvas.addEventListener("wheel", onWheel, { passive: false });

  // Idle passing among the players, for something to watch.
  const idle = { from: you as Figure, to: (mates[0] ?? coach ?? you) as Figure, u: 0, dur: 1.4 };
  const foot = (f: Figure, out: THREE.Vector3) => out.set(f.group.position.x + Math.sin(f.yaw) * 0.35, 0.11, f.group.position.z + Math.cos(f.yaw) * 0.35);
  const nextIdle = (not: Figure) => {
    const pool = figs.filter((f) => f !== not && f.group.visible);
    return pool.length ? pool[Math.floor(Math.random() * pool.length)]! : not;
  };

  let time = 0;
  let celebrate = 0;
  let lastScore = 0;
  let kickPulse = 0;
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const proj = new THREE.Vector3();
  const wantPos = new THREE.Vector3();
  const wantLook = new THREE.Vector3();

  function animate(f: Figure, dt: number, speed: number, cheering: boolean) {
    f.k += (clamp(speed / 3, 0, 1) - f.k) * (1 - Math.exp(-6 * dt));
    f.phase += dt * (6 + 5 * f.k) * (0.4 + f.k);
    const swing = Math.sin(f.phase) * 0.75 * f.k;
    f.legs[0].rotation.x = swing;
    f.legs[1].rotation.x = -swing;
    if (cheering) {
      const wave = Math.sin(time * 9 + f.seed) * 0.25;
      f.arms[0].rotation.set(0, 0, -2.6 + wave);
      f.arms[1].rotation.set(0, 0, 2.6 - wave);
      f.body.position.y = Math.abs(Math.sin(time * 6 + f.seed)) * 0.18;
    } else {
      f.arms[0].rotation.set(-swing * 0.9, 0, -0.12);
      f.arms[1].rotation.set(swing * 0.9, 0, 0.12);
      f.body.position.y = Math.abs(Math.sin(f.phase)) * 0.05 * f.k + Math.sin(time * 1.6 + f.seed) * 0.008;
    }
  }

  function moveTo(f: Figure, x: number, z: number, dt: number, rate: number) {
    const p = f.group.position;
    const dx = x - p.x;
    const dz = z - p.z;
    const d = Math.hypot(dx, dz);
    const step = Math.min(d, Math.max(rate * dt * d, 0));
    if (d > 0.001) {
      p.x += (dx / d) * step;
      p.z += (dz / d) * step;
    }
    return dt > 0 ? step / dt : 0;
  }

  function render(dt: number, s: GameState, view: View) {
    time += dt;
    mode = s.phase;
    const ease = (k: number) => 1 - Math.exp(-k * dt);
    const play = s.phase === "play";
    const over = s.phase === "over";
    if (s.score !== lastScore && play) kickPulse = 1;
    lastScore = s.score;
    kickPulse += (0 - kickPulse) * ease(6);
    celebrate = over ? celebrate + dt : 0;

    // ----- players -----
    for (const f of figs) {
      let speed = 0;
      let face: number | null = null;
      let cheering = false;
      if (f === you) {
        const tx = play ? s.x : over ? 0.6 : f.home.x;
        const prev = f.group.position.x;
        f.group.position.x += (tx - prev) * ease(play ? 40 : 3);
        const tz = play || over ? YOU_Z - 0.38 * kickPulse : f.home.z;
        f.group.position.z += (tz - f.group.position.z) * ease(play ? 40 : 3);
        f.group.position.y = play ? s.jumpY : 0;
        speed = play ? Math.abs(s.vx) * 4 : (Math.abs(tx - f.group.position.x) + Math.abs(tz - f.group.position.z)) * 3;
        face = over ? 0 : Math.PI + (play ? s.vx * 0.5 : 0);
        f.body.rotation.z = play ? -s.vx * 0.12 : 0;
        cheering = over && celebrate > 0.6 && s.passes >= 6;
      } else if (f === coach) {
        const z = play ? -3.6 : over ? YOU_Z : f.home.z;
        const x = play ? -field().widthAt(-3.6) * 0.98 : over ? -0.6 : f.home.x;
        speed = moveTo(f, x, z, dt, 1.4);
        face = speed > 0.3 ? Math.atan2(x - f.group.position.x, z - f.group.position.z) : over ? 0 : Math.atan2(you.group.position.x - f.group.position.x, you.group.position.z - f.group.position.z);
        cheering = (over && celebrate > 1 && s.passes >= 6) || (play && kickPulse > 0.6 && s.combo > 0 && s.combo % 5 === 0);
      } else {
        const slot = play || over ? s.slots[f.p.id] : null;
        const on = play || over ? s.active.includes(f.p.id) : true;
        if (on && slot) {
          speed = moveTo(f, slot.x, slot.z, dt, 4);
          if (!f.group.visible) {
            // Run on from the touchline.
            f.group.position.set((slot.x < 0 ? -1 : 1) * (field().widthAt(slot.z) + 1.6), 0, slot.z);
            f.group.visible = true;
          }
          face = Math.atan2(you.group.position.x - f.group.position.x, YOU_Z - f.group.position.z);
          cheering = over && celebrate > 0.9 && s.passes >= 15;
        } else if (!play && !over) {
          f.group.visible = true;
          // Jog loosely around a home spot.
          const t = time * 0.55 + f.seed;
          const x = f.home.x + Math.cos(t) * 1.3;
          const z = f.home.z + Math.sin(t) * 0.9;
          speed = view.focus === f.p.id ? 0 : moveTo(f, x, z, dt, reduce ? 1 : 3);
          face = view.focus === f.p.id ? Math.atan2(camera.position.x - f.group.position.x, camera.position.z - f.group.position.z) : Math.atan2(-Math.sin(t), Math.cos(t) * 0.7);
          if (view.focus === f.p.id) speed = 0;
        } else {
          // Off the pitch in this level: run to the side, then hide.
          const sideX = (f.group.position.x < 0 ? -1 : 1) * (field().widthAt(f.group.position.z) + 2);
          speed = moveTo(f, sideX, f.group.position.z, dt, 3);
          if (Math.abs(f.group.position.x - sideX) < 0.4) f.group.visible = false;
        }
      }
      if (view.focus === f.p.id && !play) face = Math.atan2(camera.position.x - f.group.position.x, camera.position.z - f.group.position.z);
      if (face !== null) f.yaw += turn(f.yaw, face) * ease(f === you && play ? 9 : 6);
      f.group.rotation.y = f.yaw;
      animate(f, dt, speed, cheering);
      f.shadow.scale.setScalar(1 - Math.min(f.group.position.y, 1) * 0.4);
      f.shadow.position.y = 0.012 - f.group.position.y;
    }
    // Players do not stand inside one another.
    const vis = mates.filter((f) => f.group.visible);
    for (let i = 0; i < vis.length; i++)
      for (let j = i + 1; j < vis.length; j++) {
        const a = vis[i]!.group.position;
        const b = vis[j]!.group.position;
        const dx = b.x - a.x;
        const dz = (b.z - a.z) * 1.5;
        const d = Math.hypot(dx, dz);
        if (d < 1.0 && d > 0.001) {
          const push = (1.0 - d) * 0.5 * Math.min(1, dt * 7);
          a.x -= (dx / d) * push;
          b.x += (dx / d) * push;
        }
      }

    // ----- ball -----
    let golden = false;
    if (play || over) {
      ball.position.set(s.ball.x, s.ball.y, s.ball.z);
      golden = play && s.golden && s.flight === "in";
    } else {
      idle.u += (dt / idle.dur) * (reduce ? 0.4 : 1);
      if (idle.u >= 1 || !idle.to.group.visible) {
        idle.u = 0;
        idle.from = idle.to.group.visible ? idle.to : you;
        idle.to = nextIdle(idle.from);
        idle.dur = 1.1 + Math.random() * 0.6;
      }
      foot(idle.from, tmpA);
      foot(idle.to, tmpB);
      ball.position.lerpVectors(tmpA, tmpB, idle.u);
      ball.position.y = 0.11 + Math.sin(Math.PI * idle.u) * 0.7;
    }
    ball.rotation.x -= dt * 10;
    ballMat.color.set(golden ? "#FFD24D" : "#FFFFFF");
    ballMat.emissive.set(golden ? "#6B4B00" : "#000000");
    trail.visible = play && s.power && s.flight === "in";
    trail.position.copy(ball.position);
    ballShadow.position.set(ball.position.x, 0.014, ball.position.z);
    ballShadow.scale.setScalar(1.5 - Math.min(ball.position.y, 1.2) * 0.35);

    // ----- markers -----
    const bob = Math.sin(time * 4.5) * 0.06;
    const incoming = play && (s.flight === "in" || s.flight === "wait");
    const tgt = byId.get(s.target);
    star.visible = incoming && !!tgt?.group.visible;
    if (star.visible && tgt) {
      star.position.set(tgt.group.position.x, 2.45 + bob, tgt.group.position.z);
      star.scale.setScalar(s.aim === s.target ? 0.62 : 0.5);
    }
    const aim = byId.get(s.aim);
    chev.visible = play && s.flight === "in" && !!aim && s.aim !== s.target;
    if (chev.visible && aim) chev.position.set(aim.group.position.x, 2.3 + bob, aim.group.position.z);
    const rm = ring.material as THREE.MeshBasicMaterial;
    if (play && s.flight === "in") {
      ring.position.set(s.tx, 0.03, CATCH_Z);
      ring.scale.setScalar(catchRadius(s));
      rm.color.set(s.high ? "#FFD24D" : "#01FDFF");
      rm.opacity = 0.25 + 0.5 * Math.min(1, s.u * 1.4);
    } else rm.opacity += (0 - rm.opacity) * ease(8);
    ring.visible = rm.opacity > 0.01;

    // ----- camera -----
    look.yaw += (look.tyaw - look.yaw) * ease(3.5);
    look.pitch += (look.tpitch - look.pitch) * ease(3.5);
    let fov: number;
    const focus = view.focus ? byId.get(view.focus) : null;
    if (focus && !play) {
      const fp = focus.group.position;
      const dir = tmpA.set(camPos.x - fp.x, 0, camPos.z - fp.z).normalize();
      const a = 0.42;
      const dx = dir.x * Math.cos(a) - dir.z * Math.sin(a);
      const dz = dir.x * Math.sin(a) + dir.z * Math.cos(a);
      wantPos.set(fp.x + dx * 5.6, 1.5, fp.z + dz * 5.6);
      wantLook.set(fp.x, camera.aspect < 1 ? 0.75 : 0.95, fp.z);
      fov = camera.aspect < 1 ? 44 : 36;
    } else if (over) {
      wantPos.set(0, 2.2, YOU_Z + 7.4);
      wantLook.set(0, camera.aspect < 1 ? 0.2 : 0.8, YOU_Z);
      fov = camera.aspect < 1 ? 46 : 36;
    } else if (play) {
      wantPos.set(s.x * 0.2, 3, 9);
      wantLook.set(s.x * 0.1, 0.5, -2.4);
      fov = playFov() - 4 * kickPulse;
    } else {
      wantPos.copy(camPos);
      wantPos.y += Math.sin(time * 0.6) * 0.015;
      // Portrait screens look further down, so the pitch fills them rather than the sky.
      const fwd = tmpB.set(camLook.x, camera.aspect < 0.8 ? -1.6 : camLook.y, camLook.z).sub(camPos).normalize();
      const c = Math.cos(look.yaw);
      const sn = Math.sin(look.yaw);
      const dir = new THREE.Vector3(fwd.x * c + fwd.z * sn, fwd.y + look.pitch, -fwd.x * sn + fwd.z * c).normalize();
      wantLook.copy(wantPos).addScaledVector(dir, 12);
      fov = (camera.aspect < 0.7 ? 62 : 50) * look.zoom;
    }
    camera.position.lerp(wantPos, ease(focus ? 4.5 : play ? 6 : 3));
    tmpA.copy(camera.position);
    if (!camera.userData.look) camera.userData.look = wantLook.clone();
    (camera.userData.look as THREE.Vector3).lerp(wantLook, ease(focus ? 5 : 8));
    camera.fov += (fov - camera.fov) * ease(5);
    camera.updateProjectionMatrix();
    camera.lookAt(camera.userData.look as THREE.Vector3);

    // ----- labels -----
    const w = canvasHost.clientWidth;
    const h = canvasHost.clientHeight;
    for (const f of figs) {
      if (!f.group.visible) {
        f.label.style.opacity = "0";
        continue;
      }
      proj.set(f.group.position.x, f.group.position.y + 2.02 + f.body.position.y, f.group.position.z).project(camera);
      const hidden = proj.z > 1 || (focus && focus !== f);
      f.label.style.transform = `translate(${((proj.x + 1) / 2) * w}px, ${((1 - proj.y) / 2) * h}px) translate(-50%, -100%)`;
      f.label.style.opacity = hidden ? "0" : "1";
      f.label.classList.toggle("is-target", play && f.p.id === s.target);
    }

    renderer.render(scene, camera);
  }

  return {
    field,
    render,
    youOnScreen() {
      proj.set(you.group.position.x, 0.35, YOU_Z).project(camera);
      return { x: ((proj.x + 1) / 2) * canvasHost.clientWidth, y: ((1 - proj.y) / 2) * canvasHost.clientHeight };
    },
    dispose() {
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("wheel", onWheel);
      figs.forEach((f) => f.label.remove());
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        mats.forEach((mm) => {
          (mm as THREE.MeshStandardMaterial).map?.dispose();
          mm.dispose();
        });
      });
      renderer.dispose();
      canvas.remove();
    },
  };
}
