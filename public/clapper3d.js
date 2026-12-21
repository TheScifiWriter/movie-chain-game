// The game-over clapperboard as a real 3D model (three.js): it starts huge, right in the player's face,
// the arm cocks back and slams shut, then the board pulls back into place behind the CUT! text.
// Loaded on demand by index.html; if this fails to load, the page falls back to its CSS clapper.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

const W = 3.4, SLAB_H = 2.5, SLAB_D = 0.16, STICK_H = 0.46, STICK_D = 0.2;

function roundedBox(w, h, d, r, bevel) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 6 });
  g.translate(0, 0, -d / 2);
  return g;
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

const stripes = () => canvasTex(1024, 140, (x, w, h) => {
  x.fillStyle = '#14102a'; x.fillRect(0, 0, w, h);
  x.fillStyle = '#f6f3ff';
  for (let i = -2; i < 14; i++) { x.beginPath(); x.moveTo(i * 96, h); x.lineTo(i * 96 + 48, h); x.lineTo(i * 96 + 48 + 60, 0); x.lineTo(i * 96 + 60, 0); x.fill(); }
  const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,255,255,.35)'); g.addColorStop(.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.35)');
  x.fillStyle = g; x.fillRect(0, 0, w, h);
});

function slate(links, score) {
  return canvasTex(1024, 752, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#241a40'); g.addColorStop(1, '#120c24');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#f6f3ff'; x.lineWidth = 14; x.strokeRect(18, 18, w - 36, h - 36);
    x.lineWidth = 6; x.strokeStyle = 'rgba(246,243,255,.6)';
    x.beginPath(); x.moveTo(40, 200); x.lineTo(w - 40, 200); x.moveTo(40, 470); x.lineTo(w - 40, 470); x.moveTo(w / 2, 200); x.lineTo(w / 2, h - 40); x.stroke();
    const disp = "'Bungee', Impact, sans-serif";
    x.fillStyle = '#f6f3ff'; x.font = `64px ${disp}`; x.textBaseline = 'middle'; x.fillText('THE MOVIE CHAIN', 60, 112);
    x.fillStyle = '#9d97b8'; x.font = `34px ${disp}`;
    x.fillText('LINKS', 60, 250); x.fillText('SCORE', w / 2 + 34, 250); x.fillText('SCENE', 60, 520); x.fillText('TAKE', w / 2 + 34, 520);
    x.fillStyle = '#ffc83d'; x.font = `120px ${disp}`;
    x.fillText(String(links), 60, 370); x.fillText(String(score), w / 2 + 34, 370);
    x.font = `84px ${disp}`; x.fillText('FINAL', 60, 620); x.fillText('1', w / 2 + 34, 620);
    // chalk smudges
    x.globalAlpha = .06; x.fillStyle = '#fff';
    for (let i = 0; i < 14; i++) { x.beginPath(); x.ellipse(Math.random() * w, Math.random() * h, 60 + Math.random() * 120, 12 + Math.random() * 20, Math.random() * 3, 0, 7); x.fill(); }
  });
}

const ease = { out: t => 1 - Math.pow(1 - t, 3), in: t => t * t * t, backOut: t => { const c = 1.6; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); } };
const lerp = (a, b, t) => a + (b - a) * t;

// canvas: full-screen <canvas>. anchor: element whose box is where the board settles. Returns a stop() function.
export function play({ canvas, anchor, links, score, calm, onSlam }) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(dpr); renderer.setSize(innerWidth, innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, .1, 100); cam.position.set(0, 0, 10);
  scene.add(new THREE.HemisphereLight(0xd8d0ff, 0x1a0820, .9));
  const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.set(-4, 6, 8); scene.add(key);
  const rimP = new THREE.PointLight(0xff3d81, 40, 20); rimP.position.set(4, 1, -2); scene.add(rimP);
  const rimC = new THREE.PointLight(0x3de6ff, 30, 20); rimC.position.set(-4, -2, -1.5); scene.add(rimC);

  const body = new THREE.MeshStandardMaterial({ color: 0x1b1330, roughness: .55, metalness: .1 });
  const stickBody = new THREE.MeshStandardMaterial({ color: 0x2b2445, roughness: .45, metalness: .1 });
  const stripeTex = stripes();
  const face = (tex, w, h) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: .5, metalness: .05 }));

  const board = new THREE.Group();
  const slab = new THREE.Mesh(roundedBox(W, SLAB_H, SLAB_D, .12, .04), body); board.add(slab);
  const slateFace = face(slate(links, score), W - .1, SLAB_H - .1); slateFace.position.z = SLAB_D / 2 + .041; board.add(slateFace);

  const stickY = SLAB_H / 2 + STICK_H / 2 + .02;
  const stick = new THREE.Mesh(roundedBox(W, STICK_H, STICK_D, .06, .03), stickBody); stick.position.y = stickY; board.add(stick);
  const sf = face(stripeTex, W - .04, STICK_H - .04); sf.position.set(0, stickY, STICK_D / 2 + .031); board.add(sf);

  // The arm swings on a hinge at its left end.
  const hinge = new THREE.Group(); hinge.position.set(-W / 2 + .1, stickY + STICK_H / 2 + .01, .02); board.add(hinge);
  const arm = new THREE.Group(); arm.position.set(W / 2 - .1, STICK_H / 2, 0); hinge.add(arm);
  arm.add(new THREE.Mesh(roundedBox(W, STICK_H, STICK_D, .06, .03), stickBody));
  const af = face(stripeTex.clone(), W - .04, STICK_H - .04); af.material.map.offset.x = .05; af.position.z = STICK_D / 2 + .031; arm.add(af);
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(.14, .14, STICK_D + .16, 24), new THREE.MeshStandardMaterial({ color: 0xffc83d, roughness: .25, metalness: .9 }));
  pin.rotation.x = Math.PI / 2; pin.position.copy(hinge.position); pin.position.y -= .02; board.add(pin);

  board.position.y = -.35; // centre the whole board on the group origin
  const rig = new THREE.Group(); rig.add(board); scene.add(rig);

  // Where the board comes to rest: the anchor's box, at depth 0.
  const visH = 2 * cam.position.z * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)), visW = visH * cam.aspect;
  const a = anchor.getBoundingClientRect();
  const restS = Math.min(1.25 * a.width / innerWidth * visW / W, .55 * visH / 3.3);
  const rest = { x: ((a.left + a.width / 2) / innerWidth - .5) * visW, y: -((a.top + a.height / 2) / innerHeight - .5) * visH, z: 0, rx: .2, ry: -.5, rz: -.05 };
  // Start: huge and right in the player's face, tilted, partly off screen.
  // The close-up is framed on the hinge and arm, so the slam happens right in front of the player.
  const start = { x: .2, y: -1.5, z: 5.2, rx: -.45, ry: .6, rz: -.3 }, close = { x: .62, y: -.95, z: 6.55, rx: .1, ry: -.18, rz: .1 };

  const T_COCK = .42, T_SLAM = .5, T_BACK = 1.15;
  let t0 = performance.now(), slammed = false, raf = 0, dead = false;
  const hingeScreen = () => {
    const v = new THREE.Vector3(); hinge.getWorldPosition(v); const w = new THREE.Vector3(W, 0, 0).applyMatrix4(hinge.matrixWorld);
    v.project(cam); w.project(cam);
    const sx = (v.x + 1) / 2 * innerWidth, sy = (1 - v.y) / 2 * innerHeight, ex = (w.x + 1) / 2 * innerWidth;
    return [sx, sy, Math.max(40, ex - sx)];
  };
  const pose = (p, s) => { rig.position.set(p.x, p.y, p.z); rig.rotation.set(p.rx, p.ry, p.rz); rig.scale.setScalar(s); };
  const mix = (p, q, k) => Object.fromEntries(Object.keys(p).map(n => [n, lerp(p[n], q[n], k)]));

  function frame(now) {
    if (dead) return;
    const t = calm ? 9 : (now - t0) / 1000;
    let armA, shake = 0;
    if (t < T_COCK) { const k = ease.out(t / T_COCK); pose(mix(start, close, k), restS * 1.05); armA = lerp(.5, .78, k); }
    else if (t < T_SLAM) { pose(close, restS * 1.05); armA = lerp(.78, 0, ease.in((t - T_COCK) / (T_SLAM - T_COCK))); }
    else {
      if (!slammed) { slammed = true; rig.updateMatrixWorld(true); onSlam && onSlam(...hingeScreen()); }
      const k = Math.min(1, (t - T_SLAM) / (T_BACK - T_SLAM)), kk = ease.backOut(k);
      const p = mix(close, rest, kk); p.z += Math.sin(Math.min(1, (t - T_SLAM) / .12) * Math.PI) * .45; // impact bump toward camera
      pose(p, lerp(restS * 1.05, restS, kk)); armA = 0;
      shake = Math.max(0, 1 - (t - T_SLAM) / .4);
      if (k >= 1) { rig.rotation.y = rest.ry + Math.sin(now / 900) * .06; rig.rotation.x = rest.rx + Math.sin(now / 1300) * .03; }
    }
    if (calm && !slammed) { slammed = true; pose(rest, restS); }
    hinge.rotation.z = armA;
    cam.position.x = (Math.random() - .5) * .35 * shake; cam.position.y = (Math.random() - .5) * .35 * shake;
    renderer.render(scene, cam);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  return () => { dead = true; cancelAnimationFrame(raf); renderer.dispose(); renderer.forceContextLoss?.(); };
}
