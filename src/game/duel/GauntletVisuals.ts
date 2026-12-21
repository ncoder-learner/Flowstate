import * as THREE from 'three';

/**
 * Gauntlet look: procedural world-space deck surfaces (no textures to load),
 * sky dome, dust, additive light beams and route signs. Every resource here is
 * created once and shared across course rebuilds.
 */

type Pattern = 0 | 1 | 2; // 0 route panels (cyan seams) · 1 high-risk hazard stripes · 2 recovery matte grid

function deckMaterial(color: number, pattern: Pattern, lineColor: number, lineGlow: number): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.6, envMapIntensity: 1.0 });
  const line = new THREE.Color(lineColor);
  material.onBeforeCompile = shader => {
    shader.uniforms.fsLine = { value: line };
    shader.uniforms.fsGlow = { value: lineGlow };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 fsWorld;\nvarying float fsUp;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 fsW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fsW = instanceMatrix * fsW;
        #endif
        fsWorld = (modelMatrix * fsW).xyz;
        fsUp = normal.y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 fsWorld;\nvarying float fsUp;\nuniform vec3 fsLine;\nuniform float fsGlow;\nfloat fsMark = 0.0;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (fsUp > 0.5) {
          vec2 p = fsWorld.xz;
          ${pattern === 1 ? `
          // High-risk: bold diagonal hazard stripes.
          float s = fract((p.x + p.y) * 0.9);
          float stripe = step(0.5, s);
          diffuseColor.rgb = mix(diffuseColor.rgb * 0.55, fsLine * 0.55, stripe);
          fsMark = stripe;` : pattern === 0 ? `
          // Route panels: 2.5 m plates with thin glowing seams.
          vec2 g = abs(fract(p / 2.5) - 0.5);
          float seam = 1.0 - smoothstep(0.0, 0.016, 0.5 - max(g.x, g.y));
          vec2 c = abs(fract(p / 0.625) - 0.5);
          float rivet = (1.0 - smoothstep(0.0, 0.05, 0.5 - c.x)) * (1.0 - smoothstep(0.0, 0.05, 0.5 - c.y));
          diffuseColor.rgb *= 0.9 + 0.1 * step(0.25, fract(floor(p.x / 2.5) * 0.37 + floor(p.y / 2.5) * 0.61));
          diffuseColor.rgb = mix(diffuseColor.rgb, fsLine * 0.45, seam * 0.55);
          fsMark = seam + rivet * 0.15;` : `
          // Recovery: dull grid, no glow.
          vec2 g = abs(fract(p / 1.5) - 0.5);
          float seam = 1.0 - smoothstep(0.0, 0.03, 0.5 - max(g.x, g.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, fsLine, seam * 0.5);`}
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fsLine * fsMark * fsGlow;');
  };
  material.customProgramCacheKey = () => 'fs-deck-' + pattern;
  return material;
}

export const DECK_MATERIAL = {
  route: deckMaterial(0x121a24, 0, 0x3fd0f2, 0.22),
  risk: deckMaterial(0x15120f, 1, 0xe17430, 0.3),
  recovery: deckMaterial(0x10151b, 2, 0x26303a, 0),
};

/** Additive light beam: instanceColor drives brightness (black = off). */
export const BEAM_MATERIAL = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
export const BEAM_GEOMETRY = (() => {
  const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 16, 1, true);
  g.translate(0, 0.5, 0); // origin at the base
  return g;
})();

let sky: THREE.Mesh | null = null;
/** Navy gradient dome with a faint cyan horizon band; follows the camera (call followSky). */
export function getSky(): THREE.Mesh {
  if (sky) return sky;
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vDir; void main(){
      float h = vDir.y;
      vec3 top = vec3(0.012, 0.022, 0.045), mid = vec3(0.03, 0.06, 0.10), low = vec3(0.01, 0.015, 0.025);
      vec3 col = h > 0.0 ? mix(mid, top, smoothstep(0.0, 0.6, h)) : mix(mid, low, smoothstep(0.0, 0.35, -h));
      col += vec3(0.05, 0.16, 0.22) * exp(-abs(h) * 28.0) * 0.6;   // horizon glow
      col += vec3(0.20, 0.08, 0.02) * exp(-abs(h + 0.05) * 60.0) * 0.25; // reactor haze
      gl_FragColor = vec4(col, 1.0);
    }`,
  });
  sky = new THREE.Mesh(new THREE.SphereGeometry(200, 24, 12), material);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  return sky;
}

let dust: THREE.Points | null = null;
/** Static drifting-dust field along the course for depth and speed parallax. */
/** Drifting dust along the course. `heightAt(z)` is the course height there (the course descends). */
export function getDust(heightAt: (z: number) => number = () => 0, minZ = -420): THREE.Points {
  if (dust) return dust;
  const count = 900, positions = new Float32Array(count * 3);
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const z = 15 - rand() * (15 - minZ);
    positions[i * 3] = -30 + rand() * 50;
    positions[i * 3 + 1] = heightAt(z) - 10 + rand() * 32;
    positions[i * 3 + 2] = z;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  dust = new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0x5fb8d4, size: 0.07, map: getRoundDot(), transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
  dust.frustumCulled = false;
  return dust;
}

export type SignKind = 'safe-left' | 'safe-right' | 'safe-up' | 'risk-left' | 'risk-right' | 'risk-up' | 'risk-slide' | 'risk-send';
const SIGN_ROWS: SignKind[] = ['safe-left', 'safe-right', 'safe-up', 'risk-left', 'risk-right', 'risk-up', 'risk-slide', 'risk-send'];
const SIGN_TEXT: Partial<Record<SignKind, string>> = { 'risk-slide': 'SLIDE THE CHUTE', 'risk-send': 'JUMP · JUMP · DASH' };
let signMaterial: THREE.MeshBasicMaterial | null = null;
const signGeometries = new Map<SignKind, THREE.PlaneGeometry>();

/** Route sign board ("SAFE LINE ◀", "▲ RISK LINE" ...). Returns null outside a browser (layout checker). */
export function makeSign(kind: SignKind): THREE.Mesh | null {
  if (typeof document === 'undefined') return null;
  if (!signMaterial) {
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 64 * SIGN_ROWS.length;
    const ctx = canvas.getContext('2d')!;
    SIGN_ROWS.forEach((row, i) => {
      const risk = row.startsWith('risk'), y = i * 64, color = risk ? '#e17430' : '#3fd0f2';
      ctx.fillStyle = '#081019'; ctx.fillRect(0, y, 512, 64);
      ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.strokeRect(4, y + 4, 504, 56);
      ctx.fillStyle = color; ctx.font = 'bold 34px "Arial Black", Arial, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.fillText(SIGN_TEXT[row] ?? (risk ? 'FAST · HIGH RISK' : 'SAFE LINE'), 256, y + 34);
      const dir = row.split('-')[1];
      for (const x of [44, 468]) {
        ctx.beginPath();
        if (dir === 'left') { ctx.moveTo(x + 14, y + 16); ctx.lineTo(x - 14, y + 32); ctx.lineTo(x + 14, y + 48); }
        else if (dir === 'right') { ctx.moveTo(x - 14, y + 16); ctx.lineTo(x + 14, y + 32); ctx.lineTo(x - 14, y + 48); }
        else if (dir === 'slide') { ctx.moveTo(x - 16, y + 18); ctx.lineTo(x, y + 48); ctx.lineTo(x + 16, y + 18); }
        else { ctx.moveTo(x - 16, y + 46); ctx.lineTo(x, y + 16); ctx.lineTo(x + 16, y + 46); }
        ctx.closePath(); ctx.fill();
      }
    });
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    signMaterial = new THREE.MeshBasicMaterial({ map: texture, fog: false });
  }
  let geometry = signGeometries.get(kind);
  if (!geometry) {
    geometry = new THREE.PlaneGeometry(4, 0.5);
    const row = SIGN_ROWS.indexOf(kind), v0 = 1 - (row + 1) / SIGN_ROWS.length, v1 = 1 - row / SIGN_ROWS.length;
    const uv = geometry.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) > 0.5 ? v1 : v0);
    signGeometries.set(kind, geometry);
  }
  return new THREE.Mesh(geometry, signMaterial);
}

// ---------------------------------------------------------------------------
// Graphics pass 2. Every effect below is shader- or instancing-based: no post
// processing, no added lights, no shadows, no per-frame allocation (Quest 3S).
// ---------------------------------------------------------------------------

/** One shared clock for every animated Gauntlet shader; advanced by updateGauntletFx. */
export const FX_TIME = { value: 0 };

const WORLD_VERTEX = `#include <begin_vertex>
  vec4 fsW = vec4(transformed, 1.0);
  vec3 fsN = normal;
  #ifdef USE_INSTANCING
    fsW = instanceMatrix * fsW;
    fsN = mat3(instanceMatrix) * fsN;
  #endif
  fsWorld = (modelMatrix * fsW).xyz;
  fsNy = normalize(mat3(modelMatrix) * fsN).y;`;
const WORLD_DECL = 'varying vec3 fsWorld;\nvarying float fsNy;\nuniform float fsTime;\n';
// Reactor orange under the chasm and spillway, cyan elsewhere.
const ABYSS_FN = `vec3 fsAbyss(float z) {
  float o = smoothstep(-140.0, -156.0, z) * (1.0 - smoothstep(-258.0, -274.0, z));
  return mix(vec3(0.12, 0.55, 0.75), vec3(0.95, 0.38, 0.12), o);
}\n`;

function patchWorld(material: THREE.Material, key: string, fragment: (shader: { fragmentShader: string }) => void): void {
  material.onBeforeCompile = shader => {
    shader.uniforms.fsTime = FX_TIME;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + WORLD_DECL)
      .replace('#include <begin_vertex>', WORLD_VERTEX);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + WORLD_DECL + ABYSS_FN);
    fragment(shader);
  };
  material.customProgramCacheKey = () => key;
}

/** Edge strips and chevrons: energy pulses that travel toward the finish (-z). */
export function addFlowPulse(material: THREE.MeshBasicMaterial, key: string): void {
  patchWorld(material, key, shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float fsPh = fract(fsWorld.z * 0.035 + fsTime * 0.8);
      diffuseColor.rgb *= 0.72 + 1.2 * pow(fsPh, 9.0);`);
  });
}

/** Pylons, columns and frames: sink into the void and catch abyss light on downward faces. */
export function addDepthShade(material: THREE.MeshStandardMaterial, key: string): void {
  patchWorld(material, key, shader => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        float fsDepth = smoothstep(-1.0, -26.0, fsWorld.y);
        diffuseColor.rgb *= 1.0 - 0.7 * fsDepth;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += fsAbyss(fsWorld.z) * (max(0.0, -fsNy) * 0.22 + fsDepth * 0.05);`);
  });
}

/** Distant megastructures: world-space lit window grid, warmer near the reactor, plus roof beacons. */
export function makeTowerMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0x0c131c, roughness: 0.85, metalness: 0.4, envMapIntensity: 0.25 });
  patchWorld(material, 'fs-tower', shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (abs(fsNy) < 0.5) {
        vec2 q = vec2(fsWorld.x + fsWorld.z, fsWorld.y) / vec2(1.1, 1.7);
        vec2 cell = floor(q), f = fract(q);
        float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
        float win = step(0.22, f.x) * step(f.x, 0.78) * step(0.3, f.y) * step(f.y, 0.72);
        float lit = step(0.8, h) * (0.75 + 0.25 * sin(fsTime * 0.6 + h * 40.0));
        vec3 wc = h > 0.96 ? vec3(1.0, 0.5, 0.2) : mix(vec3(0.2, 0.7, 0.95), vec3(0.55, 0.85, 1.0), fract(h * 7.0));
        totalEmissiveRadiance += wc * win * lit * 0.75 * smoothstep(-34.0, 0.0, fsWorld.y);
        // Thin horizontal service bands every ~9 m.
        float band = smoothstep(0.465, 0.49, abs(fract(fsWorld.y / 9.0) - 0.5));
        totalEmissiveRadiance += fsAbyss(fsWorld.z) * band * 0.35;
      } else if (fsNy > 0.5) {
        totalEmissiveRadiance += vec3(0.9, 0.25, 0.1) * step(0.985, fract(sin(dot(floor(fsWorld.xz / 3.0), vec2(4.1, 7.3))) * 9631.7)) * (0.5 + 0.5 * step(0.5, fract(fsTime * 0.5)));
      }`);
  });
  return material;
}

let abyss: THREE.Mesh | null = null;
/** One plane far below the course: grid + reactor/cyan haze, fades with distance. Replaces the grid helper. */
export function getAbyss(): THREE.Mesh {
  if (abyss) return abyss;
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    uniforms: { fsTime: FX_TIME },
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying vec3 vW; uniform float fsTime;
      ${ABYSS_FN}
      void main(){
        vec2 g = abs(fract(vW.xz / 8.0) - 0.5);
        float line = 1.0 - smoothstep(0.0, 0.025, 0.5 - max(g.x, g.y));
        float course = exp(-abs(vW.x + 2.0) / 26.0);
        float pulse = 0.85 + 0.15 * sin(vW.z * 0.05 + fsTime * 1.4);
        float fade = exp(-distance(cameraPosition, vW) * 0.006);
        vec3 col = fsAbyss(vW.z) * (course * 0.22 * pulse + line * (0.08 + course * 0.18));
        gl_FragColor = vec4(col * fade, 1.0);
      }`,
  });
  abyss = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), material);
  abyss.rotation.x = -Math.PI / 2;
  abyss.position.set(0, -31, -380);
  abyss.renderOrder = -5;
  return abyss;
}

let roundDot: THREE.DataTexture | null = null;
/** Soft round sprite (so close particles are discs, not squares). */
export function getRoundDot(): THREE.DataTexture {
  if (roundDot) return roundDot;
  const n = 32, data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = Math.hypot(x - n / 2 + 0.5, y - n / 2 + 0.5) / (n / 2), a = Math.max(0, 1 - d) ** 1.6;
    const i = (y * n + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = 255; data[i + 3] = Math.round(a * 255);
  }
  roundDot = new THREE.DataTexture(data, n, n);
  roundDot.needsUpdate = true;
  return roundDot;
}

const envCache = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
/**
 * Gauntlet reflection environment: a navy hall lined with cyan strips and a low orange
 * reactor band, prefiltered once. Replaces the white studio env while the Gauntlet runs.
 */
export function getGauntletEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const cached = envCache.get(renderer);
  if (cached) return cached;
  const env = new THREE.Scene();
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mats: THREE.Material[] = [];
  const add = (r: number, g: number, b: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, back = false) => {
    const m = new THREE.MeshBasicMaterial({ side: back ? THREE.BackSide : THREE.FrontSide });
    m.color.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
    mats.push(m);
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz);
    env.add(mesh);
  };
  add(0.012, 0.022, 0.04, 0, 0, 0, 60, 30, 60, true);               // hall
  add(0.05, 0.08, 0.12, 0, 14, 0, 40, 0.5, 40);                     // soft sky panel
  for (const x of [-12, 0, 12]) add(0.6, 2.4, 3.2, x, 12, 0, 1.2, 0.3, 50); // cyan ceiling strips
  add(3.2, 1.1, 0.3, -26, -6, 0, 0.5, 1.5, 50);                     // orange reactor band (left)
  add(0.3, 1.4, 2.0, 26, -2, 0, 0.5, 0.8, 50);                      // cyan band (right)
  add(0.02, 0.03, 0.05, 0, -14, 0, 60, 0.5, 60);                    // dark floor
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(env, 0.03).texture;
  pmrem.dispose(); geo.dispose(); mats.forEach(m => m.dispose());
  envCache.set(renderer, texture);
  return texture;
}

const streakGeometry = new THREE.BoxGeometry(0.025, 0.025, 1);
const streakMaterial = new THREE.MeshBasicMaterial({ color: 0x7fe6ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
const ringGeometry = new THREE.TorusGeometry(1, 0.05, 6, 40);
const ringMaterial = new THREE.MeshBasicMaterial({ color: 0x8ff0ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
const landRingMaterial = new THREE.MeshBasicMaterial({ color: 0xd8fbff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
const STREAKS = 40;
const fxDir = new THREE.Vector3(), fxRight = new THREE.Vector3(), fxUp = new THREE.Vector3(), fxTmp = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const fxDummy = new THREE.Object3D();

/** World-space speed streaks you rush past (desktop only) and the dash shock ring. */
export class GauntletFx {
  readonly streaks = new THREE.InstancedMesh(streakGeometry, streakMaterial, STREAKS);
  readonly ring = new THREE.Mesh(ringGeometry, ringMaterial);
  readonly landRing = new THREE.Mesh(ringGeometry, landRingMaterial);
  private landTime = 1;
  private readonly points = new Float32Array(STREAKS * 3);
  private ringTime = 1;
  private dashGlow = 0;
  private seed = 3;
  constructor(scene: THREE.Scene) {
    this.streaks.frustumCulled = false; this.streaks.visible = false;
    this.ring.visible = false; this.ring.frustumCulled = false;
    this.landRing.visible = false; this.landRing.frustumCulled = false; this.landRing.rotation.x = Math.PI / 2;
    scene.add(this.streaks, this.ring, this.landRing);
  }
  private rand(): number { return (this.seed = (this.seed * 16807) % 2147483647) / 2147483647; }
  dash(eye: THREE.Vector3, velocity: THREE.Vector3): void {
    fxDir.set(velocity.x, 0, velocity.z);
    if (fxDir.lengthSq() < 0.01) return;
    fxDir.normalize();
    this.ring.position.copy(eye).addScaledVector(fxDir, 1.2);
    this.ring.lookAt(fxTmp.copy(this.ring.position).add(fxDir));
    this.ringTime = 0; this.ring.visible = true;
    this.dashGlow = 1;
  }
  /** Perfect landing: a bright ring expanding along the ground from the feet. */
  land(eye: THREE.Vector3): void {
    this.landRing.position.set(eye.x, eye.y - 1.62, eye.z);
    this.landTime = 0; this.landRing.visible = true;
    this.dashGlow = Math.max(this.dashGlow, 0.6);
  }
  update(dt: number, eye: THREE.Vector3, velocity: THREE.Vector3, allowStreaks: boolean): void {
    if (this.landRing.visible) {
      this.landTime += dt;
      const k = this.landTime / 0.28;
      if (k >= 1) this.landRing.visible = false;
      else { this.landRing.position.x = eye.x; this.landRing.position.z = eye.z; this.landRing.scale.setScalar(0.4 + k * 3.2); landRingMaterial.opacity = (1 - k) * (1 - k); }
    }
    if (this.ring.visible) {
      this.ringTime += dt;
      const k = this.ringTime / 0.32;
      if (k >= 1) this.ring.visible = false;
      else { this.ring.scale.setScalar(0.6 + k * 5); ringMaterial.opacity = 0.9 * (1 - k) * (1 - k); }
    }
    this.dashGlow = Math.max(0, this.dashGlow - dt * 1.6);
    const speed = velocity.length();
    const intensity = allowStreaks ? Math.min(1, Math.max(this.dashGlow, (speed - 13) / 8)) : 0;
    if (intensity <= 0.01) { this.streaks.visible = false; return; }
    this.streaks.visible = true;
    streakMaterial.opacity = 0.42 * intensity;
    fxDir.copy(velocity).normalize();
    fxRight.crossVectors(fxDir, UP);
    if (fxRight.lengthSq() < 1e-4) fxRight.set(1, 0, 0);
    fxRight.normalize();
    fxUp.crossVectors(fxRight, fxDir).normalize();
    const p = this.points, length = 1.2 + speed * 0.11;
    for (let i = 0; i < STREAKS; i++) {
      fxTmp.set(p[i * 3] - eye.x, p[i * 3 + 1] - eye.y, p[i * 3 + 2] - eye.z);
      const along = fxTmp.dot(fxDir);
      if (along < -2 || fxTmp.lengthSq() > 1600) {
        const a = this.rand() * Math.PI * 2, r = 1.4 + this.rand() * 3.6, ahead = 6 + this.rand() * 26;
        fxTmp.copy(eye).addScaledVector(fxDir, ahead).addScaledVector(fxRight, Math.cos(a) * r).addScaledVector(fxUp, Math.sin(a) * r * 0.8);
        p[i * 3] = fxTmp.x; p[i * 3 + 1] = fxTmp.y; p[i * 3 + 2] = fxTmp.z;
      }
      fxDummy.position.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      fxDummy.lookAt(fxTmp.copy(fxDummy.position).add(fxDir));
      fxDummy.scale.set(1, 1, length);
      fxDummy.updateMatrix();
      this.streaks.setMatrixAt(i, fxDummy.matrix);
    }
    this.streaks.instanceMatrix.needsUpdate = true;
  }
  dispose(scene: THREE.Scene): void {
    scene.remove(this.streaks, this.ring, this.landRing);
    this.streaks.dispose();
  }
}

/** Small always-facing text label (ghost tag). Browser only. */
export function makeLabel(text: string, color: string): THREE.Sprite | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(8,10,24,0.75)'; ctx.fillRect(0, 8, 256, 48);
  ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.strokeRect(2, 10, 252, 44);
  ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  // Shrink long text to fit the board.
  let size = 28;
  do { ctx.font = `bold ${size}px "Arial Black", Arial, sans-serif`; size -= 2; } while (size > 12 && ctx.measureText(text).width > 236);
  ctx.fillText(text, 128, 33);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthWrite: false, fog: false }));
  sprite.scale.set(1.5, 0.375, 1);
  return sprite;
}

/** Advance the shared shader clock (call once per frame while the Gauntlet is loaded). */
export function tickFxClock(dt: number): void { FX_TIME.value = (FX_TIME.value + dt) % 1000; }
