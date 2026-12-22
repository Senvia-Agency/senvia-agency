import * as THREE from 'three';

/* Partilhado pelas páginas com 3D (…-v2.js):
   1. qualidade por máquina: telemóveis e computadores fracos recebem menos píxeis, sombras mais leves
      e sem a camada desfocada da frente; se mesmo assim os frames demorarem, baixa mais um degrau;
   2. arranque sem bloqueio: os materiais compilam em segundo plano antes do primeiro frame;
   3. detalhes dos aparelhos (reflexo do vidro, câmara, botões, marca), iguais em todas as páginas. */

/* ================= qualidade ================= */
const nav = navigator;
const MOBILE = innerWidth < 760 || matchMedia('(pointer: coarse)').matches;
const CORES = nav.hardwareConcurrency || 4;
const MEM = nav.deviceMemory || 8; // o Safari não diz: assume-se que chega
// ?perf=low ou ?perf=high no endereço força o modo, para comparar no mesmo ecrã
const FORCE = new URLSearchParams(location.search).get('perf');
const LOW = FORCE === 'low' || (FORCE !== 'high' && (!!nav.connection?.saveData || CORES <= 4 || MEM <= 4));

export const Q = {
  mobile: MOBILE,
  low: LOW,
  // teto de píxeis por píxel de CSS
  dpr: Math.min(devicePixelRatio || 1, LOW ? (MOBILE ? 1.25 : 1) : (MOBILE ? 1.5 : 2)),
  antialias: !MOBILE && !LOW,
  shadowSize: LOW ? 1024 : (MOBILE ? 1024 : 2048),
  shadowType: LOW || MOBILE ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap,
  // de quantos em quantos frames a sombra é redesenhada
  shadowEvery: LOW ? 2 : 1,
  // camada da frente (segundo canvas WebGL, desfocado por CSS): só onde há folga
  fg: !MOBILE && !LOW,
};
// vidro fosco e desfoques de texto por cima do 3D custam caro em máquinas fracas
if (LOW) document.documentElement.classList.add('perf-lite');

// renderer da camada da frente, ou um substituto que não faz nada (poupa um contexto WebGL inteiro)
export function fgRenderer(canvas){
  if (Q.fg) return new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  canvas.style.display = 'none';
  return { off: true, setPixelRatio(){}, setSize(){}, setClearColor(){}, render(){} };
}

// materiais mais baratos em máquinas fracas (o verniz duplica o custo de cada píxel)
export function lighten(...scenes){
  if (!Q.low) return;
  scenes.forEach((s) => s.traverse((o) => {
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    ms.forEach((m) => { if (m.isMeshPhysicalMaterial){ m.clearcoat = 0; m.sheen = 0; m.iridescence = 0; } });
  }));
}

/* Regulador: chama-se uma vez por frame com o dt. Devolve true quando mudou a resolução
   (para a página voltar a dar o tamanho ao renderer). Degraus: resolução, sombras, efeitos de CSS. */
export function governor(renderer){
  let dpr = Q.dpr, slow = 0, fast = 0, n = 0, every = Q.shadowEvery, level = 0, warm = 40;
  renderer.shadowMap.autoUpdate = every === 1;
  return (dt) => {
    n++;
    if (every > 1 && n % every === 0) renderer.shadowMap.needsUpdate = true;
    if (warm > 0){ warm--; return false; } // os primeiros frames são sempre lentos
    if (dt > 0.024) slow++; else slow = Math.max(0, slow - 1);
    if (slow < 40 || level >= 4) return false;
    slow = 0; level++;
    if (level === 1 || level === 3){
      const next = Math.max(MOBILE ? 1 : 0.8, dpr - (dpr > 1.3 ? 0.5 : 0.25));
      if (next < dpr){ dpr = next; renderer.setPixelRatio(dpr); renderer.setSize(innerWidth, innerHeight, false); return true; }
      level++;
    }
    if (level === 2){ every = Math.max(every, 2); renderer.shadowMap.autoUpdate = false; return false; }
    if (level === 4){ every = 3; document.documentElement.classList.add('perf-lite'); }
    return false;
  };
}

/* Arranque: compila os materiais sem bloquear a página e só depois começa o ciclo.
   Enquanto espera, o scroll suave continua a funcionar. */
export function start({ renderer, scene, camera, lenis, begin, extra = [] }){
  let on = false;
  const pre = (now) => { if (on) return; lenis?.raf(now); requestAnimationFrame(pre); };
  requestAnimationFrame(pre);
  const go = () => { if (on) return; on = true; begin(); };
  const jobs = [[renderer, scene, camera], ...extra]
    .filter(([r]) => r && r.compileAsync)
    .map(([r, s, c]) => r.compileAsync(s, c));
  Promise.all(jobs).then(go, go);
  setTimeout(go, 4000); // nunca fica à espera para sempre
}

/* ================= detalhes dos aparelhos ================= */
export function rrShape(w, h, r){
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
// face com cantos redondos no plano XY, virada para +z, com UV de 0 a 1
export function rrFace(w, h, r){
  const g = new THREE.ShapeGeometry(rrShape(w, h, r), 10);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h + 0.5);
  return g;
}

let GLARE = null, MARK = null;
// reflexo diagonal do vidro; a transparência vem na textura, por isso a opacidade 1 já é a certa
function glareTex(){
  if (GLARE) return GLARE;
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), gr = g.createLinearGradient(0, 256, 256, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)');
  gr.addColorStop(0.56, 'rgba(255,255,255,.13)'); gr.addColorStop(0.72, 'rgba(255,255,255,.05)');
  gr.addColorStop(0.78, 'rgba(255,255,255,.1)'); gr.addColorStop(1, 'rgba(255,255,255,.02)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  GLARE = new THREE.CanvasTexture(c); GLARE.colorSpace = THREE.SRGBColorSpace;
  return GLARE;
}
// a marca SENVIA (três losangos), para gravar no metal
function markTex(){
  if (MARK) return MARK;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); g.fillStyle = '#fff';
  [[40, 64, 22], [74, 34, 15], [74, 94, 15]].forEach(([x, y, s]) => { g.save(); g.translate(x, y); g.rotate(Math.PI / 4); g.fillRect(-s, -s, s * 2, s * 2); g.restore(); });
  MARK = new THREE.CanvasTexture(c);
  return MARK;
}
const quiet = (m) => { m.userData.noShadow = true; return m; };

// reflexo por cima de um ecrã (plano XY, virado para +z)
export function glare(w, h, r = 0){
  const mat = new THREE.MeshBasicMaterial({ map: glareTex(), transparent: true, depthWrite: false, toneMapped: false });
  return quiet(new THREE.Mesh(r > 0 ? rrFace(w, h, r) : new THREE.PlaneGeometry(w, h), mat));
}
// lente de câmara: aro escuro com um ponto de vidro azulado
export function lens(r){
  const g = new THREE.Group();
  const ring = new THREE.MeshBasicMaterial({ color: 0x05070A, transparent: true });
  const glass = new THREE.MeshBasicMaterial({ color: 0x1B2F45, transparent: true });
  g.add(quiet(new THREE.Mesh(new THREE.CircleGeometry(r, 20), ring)));
  const d = quiet(new THREE.Mesh(new THREE.CircleGeometry(r * 0.5, 16), glass)); d.position.z = 0.0006; g.add(d);
  g.userData.mats = [ring, glass];
  return g;
}
// a marca polida no metal (plano XY, virado para +z)
export function mark(size, color = 0xE4E9EC){
  const mat = new THREE.MeshStandardMaterial({ color, metalness: 0.9, roughness: 0.16, alphaMap: markTex(), transparent: true });
  return quiet(new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat));
}

/* Frente e laterais de um telemóvel de pé no plano XY (ecrã virado para +z, centrado na origem):
   ilha com a câmara, reflexo do vidro e os botões de lado. W, H, T = corpo; sw, sh, sr = ecrã;
   z = altura da face do ecrã. Devolve o grupo e os materiais (para as páginas que o fazem aparecer aos poucos). */
export function phoneKit({ W, H, T, sw, sh, sr, z, edge = W / 2, metal = 0x2B3237 }){
  const g = new THREE.Group(), mats = [];
  const black = new THREE.MeshBasicMaterial({ color: 0x030405, transparent: true }); mats.push(black);
  const iw = W * 0.27, ih = W * 0.078;
  const island = quiet(new THREE.Mesh(rrFace(iw, ih, ih / 2 - 0.0005), black)); island.position.set(0, sh / 2 - W * 0.085, z + 0.0012); g.add(island);
  const cam = lens(ih * 0.3); cam.position.set(iw * 0.3, island.position.y, z + 0.0018); g.add(cam); mats.push(...cam.userData.mats);
  const gl = glare(sw, sh, sr); gl.position.z = z + 0.0008; g.add(gl); mats.push(gl.material);
  const btn = new THREE.MeshStandardMaterial({ color: metal, metalness: 0.75, roughness: 0.3, transparent: true }); mats.push(btn);
  const zm = z - T / 2, bw = 0.012 * W / 0.78, bx = edge + bw * 0.3;
  [[bx, H * 0.14, H * 0.11], [-bx, H * 0.27, H * 0.04], [-bx, H * 0.17, H * 0.075], [-bx, H * 0.07, H * 0.075]].forEach(([x, y, len]) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(bw, len, T * 0.36), btn); b.position.set(x, y, zm); g.add(b);
  });
  return { g, mats };
}
