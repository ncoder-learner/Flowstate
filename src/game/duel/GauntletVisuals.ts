import * as THREE from 'three';

/**
 * Gauntlet look: procedural world-space deck surfaces (no textures to load),
 * sky dome, dust, additive light beams and route signs. Every resource here is
 * created once and shared across course rebuilds.
 */

type Pattern = 0 | 1 | 2; // 0 route panels (cyan seams) · 1 high-risk hazard stripes · 2 recovery matte grid

function deckMaterial(color: number, pattern: Pattern, lineColor: number, lineGlow: number): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.5, envMapIntensity: 0.3 });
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
export function getDust(): THREE.Points {
  if (dust) return dust;
  const count = 900, positions = new Float32Array(count * 3);
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    positions[i * 3] = -30 + rand() * 50;
    positions[i * 3 + 1] = -10 + rand() * 32;
    positions[i * 3 + 2] = 15 - rand() * 400;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  dust = new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0x5fb8d4, size: 0.09, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  dust.frustumCulled = false;
  return dust;
}

export type SignKind = 'safe-left' | 'safe-right' | 'safe-up' | 'risk-left' | 'risk-right' | 'risk-up';
const SIGN_ROWS: SignKind[] = ['safe-left', 'safe-right', 'safe-up', 'risk-left', 'risk-right', 'risk-up'];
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
      ctx.fillText(risk ? 'FAST · HIGH RISK' : 'SAFE LINE', 256, y + 34);
      const dir = row.split('-')[1];
      for (const x of [44, 468]) {
        ctx.beginPath();
        if (dir === 'left') { ctx.moveTo(x + 14, y + 16); ctx.lineTo(x - 14, y + 32); ctx.lineTo(x + 14, y + 48); }
        else if (dir === 'right') { ctx.moveTo(x - 14, y + 16); ctx.lineTo(x + 14, y + 32); ctx.lineTo(x - 14, y + 48); }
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
