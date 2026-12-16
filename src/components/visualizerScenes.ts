import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

export type TrippyAct =
  | "auto"
  | "silk"
  | "universe"
  | "chrome"
  | "horizon"
  | "hyperspace"
  | "cosmic"
  | "fractal";

export type TrippyPaletteMode = "odyssey" | "album" | "rainbow" | "purple-cyan" | "custom";

export type AudioLevels = {
  subBass: number;
  bass: number;
  mids: number;
  melody: number;
  treble: number;
  beat: number;
  sensitivity: number;
  glow: number;
  warpSpeed: number;
  distortion: number;
  particleDensity: number;
  paletteMode: TrippyPaletteMode;
  phase: TrippyAct;
  primaryHex: string;
  secondaryHex: string;
  bins: Uint8Array;
};

export type ReadAudioLevels = (dt: number, elapsed: number) => AudioLevels;

function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x090518);

  const panelGeos: THREE.BufferGeometry[] = [];
  const panelMats: THREE.Material[] = [];

  const addPanel = (
    color: number,
    intensity: number,
    pos: [number, number, number],
    rot: [number, number, number],
    size: [number, number],
  ) => {
    const geo = new THREE.PlaneGeometry(size[0], size[1]);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    panelGeos.push(geo);
    panelMats.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    envScene.add(mesh);
  };

  addPanel(0xffffff, 4.4, [0, 9, 2], [Math.PI / 2, 0, 0], [18, 8]);
  addPanel(0xe0e7ff, 3.6, [-10, 4, 5], [0, Math.PI / 2.4, 0], [12, 14]);
  addPanel(0xc4b5fd, 3.2, [10, 3, 4], [0, -Math.PI / 2.4, 0], [12, 14]);
  addPanel(0x7c3aed, 2.9, [0, -8, 2], [-Math.PI / 2, 0, 0], [20, 14]);
  addPanel(0x38bdf8, 2.8, [6, 6, -8], [0, -Math.PI / 5, 0], [10, 8]);
  addPanel(0xf0abfc, 2.4, [-7, -2, -7], [0, Math.PI / 4, 0], [10, 10]);

  const rt = pmrem.fromScene(envScene, 0.035);
  panelGeos.forEach((g) => g.dispose());
  panelMats.forEach((m) => m.dispose());
  pmrem.dispose();
  return rt.texture;
}

/**
 * Unified 4-Act 3D WebGL Audiovisual Engine for Trippy (and standalone Music Universe / Chrome Orbit).
 * Act 0: Silk Wave (3D volumetric GPU dotted-mesh ribbon)
 * Act 1: Music Universe (GPU GLSL domain-warped cosmic nebula vortex + 3D parallax galaxy)
 * Act 2: Chrome Orbit (Studio-lit 3D liquid chrome torus knots & orbital rings)
 * Act 3: Neon Horizon (3D perspective cyber-glass stage, pedestal, 112 3D neon frequency towers & twin energy ribbons)
 */
export function mountTrippyUnifiedScene(
  canvas: HTMLCanvasElement,
  readAudio: ReadAudioLevels,
  onWebglError: () => void,
  forcedAct?: Exclude<TrippyAct, "auto">,
): () => void {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: true,
      powerPreference: "high-performance",
    });
  } catch {
    onWebglError();
    return () => undefined;
  }

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.autoClear = false;

  const envTexture = createStudioEnvironment(renderer);
  const scene = new THREE.Scene();
  scene.environment = envTexture;

  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 160);
  camera.position.set(0, 0, 14);

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };

  // Shared 64-bin live FFT DataTexture for GPU shaders
  const specWidth = 64;
  const specData = new Uint8Array(specWidth * 4);
  const specTexture = new THREE.DataTexture(specData, specWidth, 1, THREE.RGBAFormat);
  specTexture.minFilter = THREE.LinearFilter;
  specTexture.magFilter = THREE.LinearFilter;
  specTexture.needsUpdate = true;

  // =========================================================================
  // SHARED FULL-SCREEN BACKDROP SHADER (blends all 4 world atmospheres cleanly)
  // =========================================================================
  const bgScene = new THREE.Scene();
  const bgCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const bgUniforms = {
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uBass: { value: 0 },
    uMids: { value: 0 },
    uTreble: { value: 0 },
    uBeat: { value: 0 },
    uGlow: { value: 0.7 },
    uPrimary: { value: new THREE.Color("#a855f7") },
    uSecondary: { value: new THREE.Color("#38bdf8") },
    uWeights: { value: new THREE.Vector4(1, 0, 0, 0) }, // x=silk, y=universe, z=chrome, w=horizon
  };

  const bgMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: bgUniforms,
      depthWrite: false,
      depthTest: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform float uTime;
        uniform vec2 uResolution;
        uniform float uBass;
        uniform float uMids;
        uniform float uTreble;
        uniform float uBeat;
        uniform float uGlow;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec4 uWeights;

        float hash(vec2 p) {
          p = fract(p * vec2(234.34, 435.345));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash(i);
          float b = hash(i + vec2(1.0, 0.0));
          float c = hash(i + vec2(0.0, 1.0));
          float d = hash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        mat2 rot(float a) {
          float c = cos(a), s = sin(a);
          return mat2(c, -s, s, c);
        }

        float fbm(vec2 p) {
          float val = 0.0;
          float amp = 0.52;
          for (int i = 0; i < 5; i++) {
            val += amp * noise(p);
            p = rot(0.58) * p * 2.04 + vec2(1.7, 9.2);
            amp *= 0.5;
          }
          return val;
        }

        vec3 renderSilkBg(vec2 p) {
          float r = length(p);
          vec3 col = vec3(0.006, 0.004, 0.018);
          col += vec3(0.24, 0.14, 0.55) * exp(-r * 2.3) * (0.28 + uBass * 0.22);
          col += vec3(0.32, 0.72, 0.98) * exp(-r * 5.0) * (0.22 + uBeat * 0.18);
          return col;
        }

        vec3 renderUniverseBg(vec2 p) {
          float r = length(p);
          float angle = atan(p.y, p.x);
          float swirl = 3.45 / (r + 0.2) - uTime * (0.45 + uBass * 0.38);
          vec2 sp = rot(swirl) * p;

          vec2 q = vec2(
            fbm(sp * 1.45 + vec2(0.0, uTime * 0.14)),
            fbm(sp * 1.45 + vec2(5.2, -uTime * 0.12))
          );
          vec2 warp = sp * (1.85 + uBass * 0.24) + (q - 0.5) * (2.75 + uMids * 0.75);
          float n1 = fbm(warp + vec2(uTime * 0.08, -uTime * 0.06));
          float n2 = fbm(warp * 1.65 - q * 1.85 + vec2(-uTime * 0.1, uTime * 0.09));

          float armWave = sin(angle * 3.0 + r * 5.4 - uTime * 0.8 + n1 * 4.6);
          float arms = smoothstep(-0.35, 0.85, armWave) * exp(-r * 0.58);
          float wisps = smoothstep(0.26, 0.86, n1 * 0.65 + n2 * 0.55);

          vec3 spaceBg = vec3(0.01, 0.007, 0.038);
          vec3 deepCobalt = vec3(0.08, 0.24, 0.76);
          vec3 vividViolet = mix(vec3(0.56, 0.18, 0.96), uPrimary, 0.35);
          vec3 hotMagenta = vec3(0.96, 0.2, 0.68);
          vec3 electricCyan = mix(vec3(0.14, 0.88, 0.98), uSecondary, 0.32);

          vec3 col = spaceBg;
          col = mix(col, deepCobalt, smoothstep(0.14, 0.78, n2) * exp(-r * 0.42) * 0.88);
          col += vividViolet * wisps * arms * (0.9 + uMids * 0.55);
          col += hotMagenta * pow(max(0.0, n2 * wisps), 1.75) * smoothstep(0.12, 1.05, r) * (0.95 + uMids * 0.72);
          col += electricCyan * pow(max(0.0, n1), 2.05) * exp(-r * 0.92) * (1.1 + uTreble * 0.55);

          float coreRing = exp(-pow((r - (0.14 + uBass * 0.04)) * 11.5, 2.0));
          float coreEye = exp(-r * (4.3 - uBass * 1.05));
          col += electricCyan * (coreEye * 1.4 + coreRing * (0.9 + uBeat * 0.65));
          col += vec3(0.96, 0.99, 1.0) * exp(-r * (9.0 - uBeat * 2.1)) * (1.15 + uBass * 0.65);

          float vig = 1.0 - smoothstep(0.95, 2.15, r);
          col *= (0.76 + 0.48 * uGlow) * (0.48 + 0.52 * vig);
          col = col / (col + vec3(0.64));
          return pow(max(col, vec3(0.0)), vec3(0.92));
        }

        vec3 renderChromeBg(vec2 uv) {
          vec3 base = mix(vec3(0.05, 0.032, 0.13), vec3(0.15, 0.075, 0.36), uv.y * 0.7 + (1.0 - uv.x) * 0.3);
          vec2 p1 = vec2(0.28 + sin(uTime * 0.25) * 0.08, 0.62 + cos(uTime * 0.21) * 0.07);
          vec2 p2 = vec2(0.76 + cos(uTime * 0.19) * 0.08, 0.28 + sin(uTime * 0.28) * 0.08);
          float g1 = exp(-dot(uv - p1, uv - p1) * 4.8);
          float g2 = exp(-dot(uv - p2, uv - p2) * 4.6);
          vec3 col = base;
          col += mix(vec3(0.45, 0.22, 0.95), uPrimary, 0.42) * g1 * (0.76 + uBass * 0.36);
          col += mix(vec3(0.24, 0.46, 0.98), uSecondary, 0.35) * g2 * (0.5 + uMids * 0.32);
          return col;
        }

        vec3 renderHorizonBg(vec2 uv) {
          vec3 sky = mix(vec3(0.02, 0.012, 0.07), vec3(0.055, 0.024, 0.16), smoothstep(0.2, 0.9, uv.y));
          float band = exp(-pow((uv.y - 0.34) * 5.2, 2.0));
          sky += vec3(0.55, 0.22, 0.88) * band * (0.42 + uBass * 0.38);
          sky += vec3(0.22, 0.74, 0.98) * exp(-pow((uv.y - 0.42) * 7.0, 2.0)) * (0.24 + uTreble * 0.25);
          return sky;
        }

        void main() {
          vec2 aspect = vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
          vec2 p = (vUv - 0.5) * 2.0 * aspect;
          vec3 col = vec3(0.0);
          if (uWeights.x > 0.001) col += renderSilkBg(p) * uWeights.x;
          if (uWeights.y > 0.001) col += renderUniverseBg(p) * uWeights.y;
          if (uWeights.z > 0.001) col += renderChromeBg(vUv) * uWeights.z;
          if (uWeights.w > 0.001) col += renderHorizonBg(vUv) * uWeights.w;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    }),
  );
  bgScene.add(new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2, 2)), bgMat));

  // =========================================================================
  // ACT 0: 3D SILK WAVE (16,000+ GPU-displaced glowing mesh dots + spine)
  // =========================================================================
  const silkGroup = new THREE.Group();
  scene.add(silkGroup);

  const silkCols = 160;
  const silkRows = 34;
  const silkLayers = 3;
  const silkTotal = silkCols * silkRows * silkLayers;
  const silkPos = new Float32Array(silkTotal * 3);
  const silkUv = new Float32Array(silkTotal * 3); // x=u, y=v, z=layerIndex

  let sIdx = 0;
  for (let l = 0; l < silkLayers; l += 1) {
    for (let r = 0; r < silkRows; r += 1) {
      const v = r / (silkRows - 1);
      for (let c = 0; c < silkCols; c += 1) {
        const u = c / (silkCols - 1);
        silkPos[sIdx * 3] = (u - 0.5) * 22.0;
        silkPos[sIdx * 3 + 1] = 0;
        silkPos[sIdx * 3 + 2] = (v - 0.5) * 5.2 + (l - 1) * 1.1;
        silkUv[sIdx * 3] = u;
        silkUv[sIdx * 3 + 1] = v;
        silkUv[sIdx * 3 + 2] = l;
        sIdx += 1;
      }
    }
  }
  const silkGeo = trackGeo(new THREE.BufferGeometry());
  silkGeo.setAttribute("position", new THREE.BufferAttribute(silkPos, 3));
  silkGeo.setAttribute("aMeta", new THREE.BufferAttribute(silkUv, 3));

  const silkUniforms = {
    uTime: { value: 0 },
    uBass: { value: 0 },
    uMids: { value: 0 },
    uTreble: { value: 0 },
    uBeat: { value: 0 },
    uOpacity: { value: 1 },
    uSpectrum: { value: specTexture },
    uPrimary: { value: new THREE.Color("#a855f7") },
    uSecondary: { value: new THREE.Color("#38bdf8") },
  };

  const silkMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: silkUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec3 aMeta;
        uniform float uTime;
        uniform float uBass;
        uniform float uMids;
        uniform float uTreble;
        uniform float uBeat;
        uniform sampler2D uSpectrum;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          float u = aMeta.x;
          float v = aMeta.y;
          float layer = aMeta.z;

          float taper = pow(sin(u * 3.14159265), 1.35);
          float centerFocus = 0.4 + 0.6 * exp(-pow((u - 0.5) * 3.0, 2.0));
          float freqU = abs(u - 0.5) * 1.9;
          float spec = texture2D(uSpectrum, vec2(clamp(freqU, 0.0, 1.0), 0.5)).r;

          float phase = uTime * (1.55 + layer * 0.28) + layer * 1.15;
          float wave1 = sin(u * 14.5 + phase + (v - 0.5) * 3.2) * (0.65 + spec * 1.55);
          float wave2 = cos(u * 26.0 - phase * 1.2 + layer * 2.1) * (0.3 + uMids * 0.65);
          float ribbonFan = (v - 0.5) * 2.0;

          float yDisp = (wave1 * 0.72 + wave2 * 0.28) * (2.6 + uBass * 2.2 + uBeat * 0.9) * taper * centerFocus;
          float spread = ribbonFan * (0.45 + abs(wave1) * 1.45 + spec * 1.2) * taper * centerFocus * (1.25 - layer * 0.16);
          float zDisp = sin(u * 10.0 - phase * 0.8 + ribbonFan * 2.4) * 1.8 * taper;

          vec3 pos = vec3(position.x, yDisp * (layer == 1.0 ? -0.82 : 1.0) + spread, position.z + zDisp);
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);

          float coreProximity = exp(-abs(ribbonFan) * 3.4) * exp(-pow((u - 0.5) * 2.2, 2.0));
          vec3 violet = mix(vec3(0.68, 0.42, 0.98), uPrimary, 0.45);
          vec3 cyan = mix(vec3(0.42, 0.84, 1.0), uSecondary, 0.4);
          vec3 col = mix(violet, cyan, clamp(coreProximity * 1.3 + spec * 0.35, 0.0, 1.0));
          col = mix(col, vec3(0.96, 0.99, 1.0), clamp(coreProximity * 1.45, 0.0, 0.92));

          vColor = col;
          vAlpha = taper * (0.28 + coreProximity * 0.65 + spec * 0.28) * (layer == 0.0 ? 1.0 : 0.72);
          gl_PointSize = clamp((2.1 + coreProximity * 3.2 + spec * 1.6) * (18.0 / max(4.0, -mv.z)), 1.1, 7.5);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float dist = length(d);
          if (dist > 0.5) discard;
          float soft = pow(1.0 - dist * 2.0, 1.75);
          gl_FragColor = vec4(vColor, vAlpha * soft * uOpacity);
        }
      `,
    }),
  );
  silkGroup.add(new THREE.Points(silkGeo, silkMat));

  // =========================================================================
  // ACT 1: 3D MUSIC UNIVERSE (3,600 spiraling 3D stars + cosmic plasma dust)
  // =========================================================================
  const universeGroup = new THREE.Group();
  scene.add(universeGroup);

  const uStarCount = 3600;
  const uPos = new Float32Array(uStarCount * 3);
  const uCol = new Float32Array(uStarCount * 3);
  const uSiz = new Float32Array(uStarCount);
  const uPalette = [
    new THREE.Color("#67e8f9"),
    new THREE.Color("#f0abfc"),
    new THREE.Color("#a855f7"),
    new THREE.Color("#ffffff"),
    new THREE.Color("#38bdf8"),
    new THREE.Color("#ec4899"),
  ];
  for (let i = 0; i < uStarCount; i += 1) {
    const arm = i % 3;
    const radius = 1.2 + Math.pow(Math.random(), 0.72) * 28.0;
    const angle = arm * ((Math.PI * 2) / 3) + radius * 0.36 + (Math.random() - 0.5) * 1.25;
    uPos[i * 3] = Math.cos(angle) * radius;
    uPos[i * 3 + 1] = Math.sin(angle) * radius * 0.88;
    uPos[i * 3 + 2] = (Math.random() - 0.5) * 34.0 - 4.0;
    const c = uPalette[i % uPalette.length];
    uCol[i * 3] = c.r;
    uCol[i * 3 + 1] = c.g;
    uCol[i * 3 + 2] = c.b;
    uSiz[i] = 1.1 + Math.random() * 3.8;
  }
  const uGeo = trackGeo(new THREE.BufferGeometry());
  uGeo.setAttribute("position", new THREE.BufferAttribute(uPos, 3));
  uGeo.setAttribute("aColor", new THREE.BufferAttribute(uCol, 3));
  uGeo.setAttribute("aSize", new THREE.BufferAttribute(uSiz, 1));

  const uUniforms = {
    uTime: { value: 0 },
    uTreble: { value: 0 },
    uOpacity: { value: 0 },
  };
  const uMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: uUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        uniform float uTime;
        uniform float uTreble;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * (1.0 + uTreble * 0.8) * (32.0 / max(4.0, -mv.z)), 1.2, 9.0);
          vColor = aColor;
          vAlpha = 0.55 + 0.42 * sin(uTime * 2.6 + position.x * 0.65 + position.y * 0.85);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float dist = length(d);
          if (dist > 0.5) discard;
          gl_FragColor = vec4(vColor, vAlpha * pow(1.0 - dist * 2.0, 2.0) * uOpacity);
        }
      `,
    }),
  );
  const uStarField = new THREE.Points(uGeo, uMat);
  universeGroup.add(uStarField);

  // =========================================================================
  // ACT 2: 3D CHROME ORBIT (Studio Liquid Chrome Torus Knots & Orbital Rings)
  // =========================================================================
  const chromeGroup = new THREE.Group();
  scene.add(chromeGroup);

  const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
  keyLight.position.set(6, 8, 9);
  const purpleRim = new THREE.PointLight(0xa855f7, 28, 40);
  purpleRim.position.set(-7, 2, 5);
  const cyanRim = new THREE.PointLight(0x38bdf8, 22, 40);
  cyanRim.position.set(7, -5, 4);
  chromeGroup.add(keyLight, purpleRim, cyanRim);

  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeef2ff,
      metalness: 1.0,
      roughness: 0.055,
      envMapIntensity: 2.0,
      transparent: true,
      opacity: 0,
    }),
  );
  const tintedChromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc4b5fd,
      metalness: 0.98,
      roughness: 0.085,
      envMapIntensity: 1.85,
      transparent: true,
      opacity: 0,
    }),
  );

  const chromeHero = new THREE.Group();
  chromeHero.position.set(3.2, 1.5, 0.5);
  const cKnot = new THREE.Mesh(trackGeo(new THREE.TorusKnotGeometry(1.75, 0.22, 200, 30, 2, 3)), chromeMat);
  const cRing1 = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(2.45, 0.14, 26, 120)), chromeMat);
  cRing1.rotation.set(0.6, 0.4, 0.2);
  const cRing2 = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(2.1, 0.11, 22, 120)), tintedChromeMat);
  cRing2.rotation.set(-0.8, 0.7, 0.9);
  chromeHero.add(cKnot, cRing1, cRing2);
  chromeGroup.add(chromeHero);

  // Orbiting liquid-chrome satellite spheres around the sculpture
  const satelliteGeo = trackGeo(new THREE.SphereGeometry(0.24, 28, 28));
  const satellites: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i += 1) {
    const sat = new THREE.Mesh(satelliteGeo, i % 2 === 0 ? chromeMat : tintedChromeMat);
    chromeGroup.add(sat);
    satellites.push(sat);
  }

  const chromeLeft = new THREE.Group();
  chromeLeft.position.set(-4.2, -2.4, 2.2);
  const cLeftA = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(2.15, 0.24, 26, 120)), chromeMat);
  cLeftA.rotation.set(0.95, 0.35, -0.4);
  const cLeftB = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(1.55, 0.16, 22, 120)), tintedChromeMat);
  cLeftB.rotation.set(-0.45, 0.85, 0.5);
  chromeLeft.add(cLeftA, cLeftB);
  chromeGroup.add(chromeLeft);

  const chromeCenterRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(1.15, 0.045, 18, 110)), chromeMat);
  chromeCenterRing.position.set(-0.2, 0.1, -1.6);
  chromeGroup.add(chromeCenterRing);

  // =========================================================================
  // ACT 3: REAL 3D NEON HORIZON STAGE (Reflective grid, 3D pedestal, 112 3D bars & twin 3D wave ribbons)
  // =========================================================================
  const horizonGroup = new THREE.Group();
  scene.add(horizonGroup);

  const floorY = -2.55;
  const horizonFloorUniforms = {
    uTime: { value: 0 },
    uBass: { value: 0 },
    uOpacity: { value: 0 },
  };
  const floorMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: horizonFloorUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        varying vec2 vWorldXZ;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldXZ = wp.xz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        precision highp float;
        varying vec2 vWorldXZ;
        varying vec2 vUv;
        uniform float uTime;
        uniform float uBass;
        uniform float uOpacity;
        void main() {
          vec2 scrollXZ = vec2(vWorldXZ.x, vWorldXZ.y + uTime * 2.15);
          vec2 g = abs(fract(scrollXZ * 0.55 - 0.5) - 0.5) / max(fwidth(scrollXZ * 0.55), vec2(0.001));
          float line = 1.0 - min(min(g.x, g.y), 1.0);
          float dist = length(vWorldXZ * vec2(0.08, 0.1));
          float fade = exp(-dist * 1.15);
          vec3 gridCol = mix(vec3(0.66, 0.34, 0.98), vec3(0.22, 0.82, 1.0), smoothstep(-6.0, 6.0, vWorldXZ.y));
          vec3 floorBase = vec3(0.03, 0.015, 0.09);
          vec3 col = floorBase + gridCol * line * (0.58 + uBass * 0.48);
          gl_FragColor = vec4(col, fade * (0.88 * uOpacity));
        }
      `,
    }),
  );
  const floorMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(46, 36)), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(0, floorY, -3);
  horizonGroup.add(floorMesh);

  // 3D Concentric circular glowing stage pedestal
  const pedDiscMat = trackMat(
    new THREE.MeshBasicMaterial({ color: 0x070418, transparent: true, opacity: 0 }),
  );
  const pedDisc = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(4.1, 4.45, 0.16, 72)), pedDiscMat);
  pedDisc.position.set(0, floorY + 0.08, -1.5);
  horizonGroup.add(pedDisc);

  const pedRings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  [
    { r: 4.5, tube: 0.045, y: 0.05, color: 0xa855f7 },
    { r: 3.9, tube: 0.055, y: 0.17, color: 0x67e8f9 },
    { r: 3.1, tube: 0.03, y: 0.18, color: 0xf0abfc },
  ].forEach((cfg) => {
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        color: cfg.color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const ring = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(cfg.r, cfg.tube, 14, 110)), mat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, floorY + cfg.y, -1.5);
    horizonGroup.add(ring);
    pedRings.push({ mesh: ring, mat });
  });

  // 112 Real 3D Neon Frequency Bar Columns (+ mirrored floor reflections)
  const barCount = 112;
  const barUnitGeo = trackGeo(new THREE.BoxGeometry(0.11, 1.0, 0.11));
  barUnitGeo.translate(0, 0.5, 0); // anchor at base y=0

  const barUniforms = {
    uOpacity: { value: 0 },
  };
  const barShaderMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: barUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying float vY;
        void main() {
          vY = position.y;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        varying float vY;
        uniform float uOpacity;
        void main() {
          vec3 baseWhiteMag = vec3(1.0, 0.86, 1.0);
          vec3 midViolet = vec3(0.68, 0.34, 0.98);
          vec3 tipCyan = vec3(0.32, 0.92, 1.0);
          vec3 col = mix(baseWhiteMag, midViolet, smoothstep(0.0, 0.45, vY));
          col = mix(col, tipCyan, smoothstep(0.45, 0.95, vY));
          float alpha = (0.94 - vY * 0.12) * uOpacity;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    }),
  );
  const reflBarMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: barUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying float vY;
        void main() {
          vY = position.y;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        varying float vY;
        uniform float uOpacity;
        void main() {
          vec3 col = mix(vec3(0.95, 0.58, 0.98), vec3(0.28, 0.82, 1.0), vY);
          float alpha = pow(1.0 - vY, 2.2) * 0.32 * uOpacity;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    }),
  );

  const barsInstanced = new THREE.InstancedMesh(barUnitGeo, barShaderMat, barCount);
  const reflInstanced = new THREE.InstancedMesh(barUnitGeo, reflBarMat, barCount);
  horizonGroup.add(barsInstanced, reflInstanced);

  // Twin 3D glowing energy wave ribbons sweeping in front of the 3D bar amphitheater
  const ribbonSteps = 100;
  const makeWaveRibbon = (colorHex: number) => {
    const positions = new Float32Array(ribbonSteps * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < ribbonSteps - 1; i += 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setIndex(indices);
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const mesh = new THREE.Mesh(geo, mat);
    horizonGroup.add(mesh);
    return { geo, positions, mat };
  };
  const ribbonA = makeWaveRibbon(0xf5d0fe);
  const ribbonB = makeWaveRibbon(0xa5f3fc);

  // =========================================================================
  // ACT 4: HYPERSPACE TUNNEL (Twisting cosmic wormhole + rushing stars + rings)
  // =========================================================================
  const hyperspaceGroup = new THREE.Group();
  hyperspaceGroup.visible = false;
  scene.add(hyperspaceGroup);

  const tunnelUniforms = {
    uTime: { value: 0 },
    uBass: { value: 0 },
    uBeat: { value: 0 },
    uOpacity: { value: 0 },
    uColorA: { value: new THREE.Color(0x38bdf8) },
    uColorB: { value: new THREE.Color(0xa855f7) },
  };
  const tunnelGeo = new THREE.CylinderGeometry(5.2, 5.2, 72, 56, 40, true);
  tunnelGeo.rotateX(Math.PI / 2);
  const tunnelMat = new THREE.ShaderMaterial({
    uniforms: tunnelUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uBass;
      varying vec2 vUv;
      varying float vDepth;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float zNorm = (pos.z + 36.0) / 72.0;
        float twist = sin(pos.z * 0.12 - uTime * 0.65) * 0.95;
        float twistY = cos(pos.z * 0.1 - uTime * 0.52) * 0.65;
        pos.x += twist * (1.0 - zNorm * 0.5);
        pos.y += twistY * (1.0 - zNorm * 0.5);
        float pulse = 1.0 + sin(pos.z * 0.32 - uTime * 2.4) * 0.05 + uBass * 0.16;
        pos.xy *= pulse;
        vDepth = zNorm;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBass;
      uniform float uBeat;
      uniform float uOpacity;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vUv;
      varying float vDepth;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float angle = vUv.x * 6.2831853;
        float scroll = vUv.y * 8.0 - uTime * (1.4 + uBass * 1.1);
        float n1 = noise(vec2(cos(angle) * 2.4 + sin(scroll * 0.5), scroll * 1.5));
        float n2 = noise(vec2(sin(angle) * 3.6 - scroll * 0.4, scroll * 2.8));
        float streaks = pow(smoothstep(0.32, 0.92, n1 * 0.6 + n2 * 0.4), 1.6);
        float rings = pow(0.5 + 0.5 * sin(vUv.y * 44.0 - uTime * 5.2), 6.0);
        vec3 col = mix(uColorA, uColorB, 0.5 + 0.5 * sin(vUv.y * 6.0 - uTime * 0.8 + n1 * 2.0));
        col += vec3(0.45, 0.85, 1.0) * rings * (0.4 + uBass * 0.9);
        float fade = smoothstep(0.0, 0.25, vDepth) * (1.0 - smoothstep(0.82, 1.0, vDepth));
        float alpha = (streaks * (0.52 + uBass * 0.45) + rings * 0.35 + uBeat * 0.08) * fade * uOpacity;
        gl_FragColor = vec4(col * (1.15 + uBass * 0.6), clamp(alpha, 0.0, 0.95));
      }
    `,
  });
  disposableGeos.push(tunnelGeo);
  disposableMats.push(tunnelMat);
  hyperspaceGroup.add(new THREE.Mesh(tunnelGeo, tunnelMat));

  const ringCount = 18;
  const ringGeo = new THREE.TorusGeometry(4.35, 0.045, 12, 64);
  disposableGeos.push(ringGeo);
  const tunnelRings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; z: number }> = [];
  for (let i = 0; i < ringCount; i += 1) {
    const rMat = new THREE.MeshBasicMaterial({
      color: i % 2 === 0 ? 0x67e8f9 : 0xd8b4fe,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposableMats.push(rMat);
    const rMesh = new THREE.Mesh(ringGeo, rMat);
    const z = -48 + (i / ringCount) * 58;
    rMesh.position.z = z;
    hyperspaceGroup.add(rMesh);
    tunnelRings.push({ mesh: rMesh, mat: rMat, z });
  }

  const hyperStarCount = 2200;
  const hyperStarPos = new Float32Array(hyperStarCount * 3);
  const hyperStarCol = new Float32Array(hyperStarCount * 3);
  for (let i = 0; i < hyperStarCount; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const rad = 1.2 + Math.random() * 7.5;
    hyperStarPos[i * 3] = Math.cos(a) * rad;
    hyperStarPos[i * 3 + 1] = Math.sin(a) * rad;
    hyperStarPos[i * 3 + 2] = -52 + Math.random() * 62;
    const c = new THREE.Color().setHSL(0.54 + Math.random() * 0.28, 0.85, 0.72 + Math.random() * 0.25);
    hyperStarCol[i * 3] = c.r;
    hyperStarCol[i * 3 + 1] = c.g;
    hyperStarCol[i * 3 + 2] = c.b;
  }
  const hyperStarGeo = new THREE.BufferGeometry();
  hyperStarGeo.setAttribute("position", new THREE.BufferAttribute(hyperStarPos, 3));
  hyperStarGeo.setAttribute("color", new THREE.BufferAttribute(hyperStarCol, 3));
  const hyperStarMat = new THREE.PointsMaterial({
    size: 0.14,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  disposableGeos.push(hyperStarGeo);
  disposableMats.push(hyperStarMat);
  const hyperStars = new THREE.Points(hyperStarGeo, hyperStarMat);
  hyperspaceGroup.add(hyperStars);

  // =========================================================================
  // ACT 5: COSMIC DREAM (Swirling nebula clouds + spiral galaxy + crystal dust)
  // =========================================================================
  const cosmicGroup = new THREE.Group();
  cosmicGroup.visible = false;
  scene.add(cosmicGroup);

  const nebulaUniforms = {
    uTime: { value: 0 },
    uBass: { value: 0 },
    uMids: { value: 0 },
    uOpacity: { value: 0 },
  };
  const nebulaDomeGeo = new THREE.SphereGeometry(26, 40, 28);
  const nebulaDomeMat = new THREE.ShaderMaterial({
    uniforms: nebulaUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBass;
      uniform float uMids;
      uniform float uOpacity;
      varying vec3 vDir;

      float hash(vec3 p) {
        return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
      }
      float noise(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        vec3 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i), hash(i + vec3(1,0,0)), u.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), u.x), u.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), u.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), u.x), u.y),
          u.z
        );
      }
      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.02 + vec3(0.3, -0.2, 0.15);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vDir);
        float swirlAngle = atan(dir.y, dir.x) + length(dir.xy) * 2.2 - uTime * 0.16;
        vec3 sampleP = vec3(cos(swirlAngle) * 2.0, sin(swirlAngle) * 2.0, dir.z * 2.2 + uTime * 0.08);
        float cloud = fbm(sampleP);
        float cloud2 = fbm(sampleP * 1.7 + vec3(uTime * 0.05));
        vec3 pink = vec3(0.95, 0.36, 0.72);
        vec3 cyan = vec3(0.14, 0.82, 0.96);
        vec3 violet = vec3(0.48, 0.24, 0.92);
        vec3 col = mix(violet, pink, smoothstep(0.28, 0.75, cloud));
        col = mix(col, cyan, smoothstep(0.42, 0.84, cloud2));
        float core = exp(-length(dir.xy) * 2.8) * (0.45 + uBass * 0.55);
        col += vec3(0.75, 0.95, 1.0) * core;
        float alpha = (smoothstep(0.22, 0.85, cloud * 0.65 + cloud2 * 0.35) * 0.62 + core * 0.45 + uMids * 0.08) * uOpacity;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
      }
    `,
  });
  disposableGeos.push(nebulaDomeGeo);
  disposableMats.push(nebulaDomeMat);
  cosmicGroup.add(new THREE.Mesh(nebulaDomeGeo, nebulaDomeMat));

  const galaxyCount = 2600;
  const galaxyPos = new Float32Array(galaxyCount * 3);
  const galaxyCol = new Float32Array(galaxyCount * 3);
  for (let i = 0; i < galaxyCount; i += 1) {
    const arm = i % 3;
    const r = Math.pow(Math.random(), 0.75) * 14.0;
    const angle = (arm * Math.PI * 2) / 3 + r * 0.42 + (Math.random() - 0.5) * 0.9;
    galaxyPos[i * 3] = Math.cos(angle) * r;
    galaxyPos[i * 3 + 1] = (Math.random() - 0.5) * (1.8 + r * 0.16);
    galaxyPos[i * 3 + 2] = Math.sin(angle) * r - 4.0;
    const c = new THREE.Color().setHSL(0.78 - (r / 14) * 0.26 + Math.random() * 0.08, 0.85, 0.66 + Math.random() * 0.24);
    galaxyCol[i * 3] = c.r;
    galaxyCol[i * 3 + 1] = c.g;
    galaxyCol[i * 3 + 2] = c.b;
  }
  const galaxyGeo = new THREE.BufferGeometry();
  galaxyGeo.setAttribute("position", new THREE.BufferAttribute(galaxyPos, 3));
  galaxyGeo.setAttribute("color", new THREE.BufferAttribute(galaxyCol, 3));
  const galaxyMat = new THREE.PointsMaterial({
    size: 0.14,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  disposableGeos.push(galaxyGeo);
  disposableMats.push(galaxyMat);
  const galaxyPoints = new THREE.Points(galaxyGeo, galaxyMat);
  cosmicGroup.add(galaxyPoints);

  const shardGeo = new THREE.OctahedronGeometry(0.45, 0);
  disposableGeos.push(shardGeo);
  const cosmicShards: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; base: THREE.Vector3; speed: number }> = [];
  for (let i = 0; i < 16; i += 1) {
    const sMat = new THREE.MeshBasicMaterial({
      color: i % 2 === 0 ? 0xf472b6 : 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposableMats.push(sMat);
    const sMesh = new THREE.Mesh(shardGeo, sMat);
    const base = new THREE.Vector3(
      (Math.random() - 0.5) * 16,
      (Math.random() - 0.5) * 9,
      -2 - Math.random() * 14,
    );
    sMesh.position.copy(base);
    cosmicGroup.add(sMesh);
    cosmicShards.push({ mesh: sMesh, mat: sMat, base, speed: 0.3 + Math.random() * 0.5 });
  }

  // =========================================================================
  // ACT 6: FRACTAL DIMENSION (Kaleidoscopic geometric tunnel + morphing shapes)
  // =========================================================================
  const fractalGroup = new THREE.Group();
  fractalGroup.visible = false;
  scene.add(fractalGroup);

  const fractalUniforms = {
    uTime: { value: 0 },
    uBass: { value: 0 },
    uBeat: { value: 0 },
    uTreble: { value: 0 },
    uOpacity: { value: 0 },
  };
  const fractalDomeGeo = new THREE.SphereGeometry(25, 40, 28);
  const fractalDomeMat = new THREE.ShaderMaterial({
    uniforms: fractalUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBass;
      uniform float uBeat;
      uniform float uTreble;
      uniform float uOpacity;
      varying vec3 vDir;

      mat2 rot(float a) {
        float c = cos(a), s = sin(a);
        return mat2(c, -s, s, c);
      }

      void main() {
        vec2 uv = vDir.xy / (abs(vDir.z) + 0.35);
        float angle = atan(uv.y, uv.x);
        float radius = length(uv);
        // 8-fold kaleidoscopic symmetry
        float seg = 6.2831853 / 8.0;
        angle = mod(angle, seg);
        angle = abs(angle - seg * 0.5);
        vec2 p = vec2(cos(angle), sin(angle)) * radius;
        p *= 1.35 + uBass * 0.35;

        vec3 accum = vec3(0.0);
        for (int i = 0; i < 4; i++) {
          p = abs(p) / clamp(dot(p, p), 0.25, 1.6) - vec2(0.72 + sin(uTime * 0.35 + float(i)) * 0.16);
          p *= rot(uTime * 0.22 + float(i) * 0.7 + uBass * 0.45);
          float d = abs(length(p) - 0.48);
          float glow = 0.028 / (d + 0.025);
          vec3 tint = mix(
            vec3(0.22, 0.78, 1.0),
            vec3(0.78, 0.24, 1.0),
            0.5 + 0.5 * sin(float(i) * 1.6 + uTime * 0.9 + radius * 2.0)
          );
          accum += tint * glow * (0.45 + uTreble * 0.55 + uBeat * 0.25);
        }
        float alpha = clamp(length(accum) * 0.26, 0.0, 0.92) * uOpacity;
        gl_FragColor = vec4(accum * 0.42, alpha);
      }
    `,
  });
  disposableGeos.push(fractalDomeGeo);
  disposableMats.push(fractalDomeMat);
  fractalGroup.add(new THREE.Mesh(fractalDomeGeo, fractalDomeMat));

  const fractalRingCount = 16;
  const fractalShapeGeo = new THREE.TorusGeometry(3.6, 0.055, 6, 6);
  disposableGeos.push(fractalShapeGeo);
  const fractalFrames: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; z: number }> = [];
  for (let i = 0; i < fractalRingCount; i += 1) {
    const fMat = new THREE.MeshBasicMaterial({
      color: i % 3 === 0 ? 0x38bdf8 : i % 3 === 1 ? 0xc084fc : 0xf472b6,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposableMats.push(fMat);
    const fMesh = new THREE.Mesh(fractalShapeGeo, fMat);
    const z = -44 + (i / fractalRingCount) * 52;
    fMesh.position.z = z;
    fractalGroup.add(fMesh);
    fractalFrames.push({ mesh: fMesh, mat: fMat, z });
  }

  const fractalCoreGeo = new THREE.IcosahedronGeometry(1.45, 0);
  const fractalCoreMat = new THREE.MeshBasicMaterial({
    color: 0xe879f9,
    wireframe: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  disposableGeos.push(fractalCoreGeo);
  disposableMats.push(fractalCoreMat);
  const fractalCore = new THREE.Mesh(fractalCoreGeo, fractalCoreMat);
  fractalCore.position.z = -3;
  fractalGroup.add(fractalCore);

  // =========================================================================
  // PORTAL ACCENTS (Blazing core + liquid glass orbs + upper-right planet/galaxy)
  // =========================================================================
  const portalGroup = new THREE.Group();
  portalGroup.visible = false;
  scene.add(portalGroup);

  const portalCoreUniforms = {
    uTime: { value: 0 },
    uBass: { value: 0 },
    uOpacity: { value: 0 },
  };
  const portalCoreGeo = new THREE.PlaneGeometry(26, 26);
  const portalCoreMat = new THREE.ShaderMaterial({
    uniforms: portalCoreUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBass;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float a = atan(p.y, p.x);
        float core = exp(-r * (4.4 - uBass * 1.1));
        float halo = exp(-pow((r - 0.34) * 5.2, 2.0)) * (0.55 + 0.45 * sin(a * 3.0 + uTime * 1.2));
        vec3 col = vec3(1.0, 0.92, 1.0) * core * 1.15
                 + vec3(0.86, 0.32, 1.0) * core * 0.85
                 + vec3(0.22, 0.82, 1.0) * halo * 0.72;
        float alpha = clamp((core * 0.9 + halo * 0.55) * (1.0 - smoothstep(0.7, 1.0, r)), 0.0, 0.95) * uOpacity;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  disposableGeos.push(portalCoreGeo);
  disposableMats.push(portalCoreMat);
  const portalCoreMesh = new THREE.Mesh(portalCoreGeo, portalCoreMat);
  portalCoreMesh.position.set(0, 0.25, -24);
  portalGroup.add(portalCoreMesh);

  const glassOrbMat = new THREE.MeshPhysicalMaterial({
    color: 0xd8b4fe,
    metalness: 0.86,
    roughness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 2.3,
    transparent: true,
    opacity: 0.92,
  });
  disposableMats.push(glassOrbMat);
  const orbSpecs: Array<{ r: number; pos: [number, number, number]; speed: number }> = [
    { r: 1.05, pos: [6.4, -1.6, 5.2], speed: 0.42 },
    { r: 0.62, pos: [3.9, 1.1, 4.4], speed: 0.55 },
    { r: 0.46, pos: [-5.4, 0.8, 4.8], speed: 0.48 },
  ];
  const portalOrbs = orbSpecs.map((spec) => {
    const geo = new THREE.SphereGeometry(spec.r, 32, 24);
    disposableGeos.push(geo);
    const mesh = new THREE.Mesh(geo, glassOrbMat);
    mesh.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
    portalGroup.add(mesh);
    return { mesh, base: new THREE.Vector3(...spec.pos), speed: spec.speed };
  });

  const portalRingGeo = new THREE.TorusGeometry(1.18, 0.09, 18, 48);
  disposableGeos.push(portalRingGeo);
  const portalTiltRing = new THREE.Mesh(portalRingGeo, glassOrbMat);
  portalTiltRing.position.set(-4.6, 1.65, 4.2);
  portalTiltRing.rotation.set(0.72, 0.42, -0.35);
  portalGroup.add(portalTiltRing);

  const planetGeo = new THREE.SphereGeometry(1.05, 32, 24);
  const planetMat = new THREE.MeshStandardMaterial({
    color: 0x1e1b4b,
    emissive: 0x312e81,
    emissiveIntensity: 0.35,
    metalness: 0.35,
    roughness: 0.55,
  });
  disposableGeos.push(planetGeo);
  disposableMats.push(planetMat);
  const portalPlanet = new THREE.Mesh(planetGeo, planetMat);
  portalPlanet.position.set(4.6, 3.8, -16);
  portalGroup.add(portalPlanet);

  const miniGalaxyGeo = new THREE.PlaneGeometry(6.8, 6.8);
  const miniGalaxyUniforms = { uTime: { value: 0 }, uOpacity: { value: 0 } };
  const miniGalaxyMat = new THREE.ShaderMaterial({
    uniforms: miniGalaxyUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float a = atan(p.y, p.x);
        float spiral = pow(0.5 + 0.5 * sin(a * 2.0 + r * 9.0 - uTime * 0.9), 2.2);
        float core = exp(-r * 6.5);
        float disk = exp(-r * 2.7) * (0.35 + spiral * 0.85);
        vec3 col = mix(vec3(0.45, 0.28, 0.98), vec3(0.96, 0.45, 0.88), spiral) * disk
                 + vec3(1.0, 0.92, 1.0) * core * 1.1;
        float alpha = clamp((disk + core) * (1.0 - smoothstep(0.65, 1.0, r)), 0.0, 0.92) * uOpacity;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  disposableGeos.push(miniGalaxyGeo);
  disposableMats.push(miniGalaxyMat);
  const miniGalaxyMesh = new THREE.Mesh(miniGalaxyGeo, miniGalaxyMat);
  miniGalaxyMesh.position.set(8.2, 4.3, -18);
  miniGalaxyMesh.rotation.set(0.42, -0.35, 0.25);
  portalGroup.add(miniGalaxyMesh);

  // =========================================================================
  // TRUE-FLIGHT 3D SPLINE WORMHOLE (Camera actually flies through twisting tunnel)
  // =========================================================================
  const splineGroup = new THREE.Group();
  splineGroup.visible = false;
  scene.add(splineGroup);

  const splinePts: THREE.Vector3[] = [];
  const splineCount = 12;
  for (let i = 0; i < splineCount; i += 1) {
    const a = (i / splineCount) * Math.PI * 2;
    splinePts.push(
      new THREE.Vector3(
        Math.cos(a) * 28 + Math.sin(a * 2) * 7.5,
        Math.sin(a * 2) * 8.5,
        Math.sin(a) * 28 + Math.cos(a * 3) * 5.0,
      ),
    );
  }
  const cosmicCurve = new THREE.CatmullRomCurve3(splinePts, true, "catmullrom", 0.5);
  const splineTubeGeo = trackGeo(new THREE.TubeGeometry(cosmicCurve, 260, 4.9, 36, true));
  const outerTubeGeo = trackGeo(new THREE.TubeGeometry(cosmicCurve, 220, 8.2, 32, true));
  const splineUniforms = {
    uTime: { value: 0 },
    uSubBass: { value: 0 },
    uMids: { value: 0 },
    uTreble: { value: 0 },
    uMelody: { value: 0 },
    uDistortion: { value: 0.45 },
    uOpacity: { value: 0 },
    uColA: { value: new THREE.Color("#7c3aed") },
    uColB: { value: new THREE.Color("#22d3ee") },
    uColC: { value: new THREE.Color("#f43f5e") },
  };
  const splineTubeMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: splineUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uSubBass;
        uniform float uMids;
        uniform float uDistortion;
        varying vec2 vUv;
        varying float vRipple;
        void main() {
          vUv = uv;
          float expand = uSubBass * 1.45;
          float ripple = sin(uv.x * 48.0 - uTime * 2.4 + uv.y * 12.566) * (0.22 + uMids * 0.72) * (0.4 + uDistortion);
          vRipple = ripple;
          vec3 pos = position + normal * (expand + ripple);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uSubBass;
        uniform float uMids;
        uniform float uTreble;
        uniform float uMelody;
        uniform float uDistortion;
        uniform float uOpacity;
        uniform vec3 uColA;
        uniform vec3 uColB;
        uniform vec3 uColC;
        varying vec2 vUv;
        varying float vRipple;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p = rot * p * 2.02 + vec2(1.7, 9.2);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          float twist = vUv.y * 6.2831853 + vUv.x * (14.0 * uDistortion) - uTime * 0.42;
          vec2 uvFlow = vec2(vUv.x * 26.0 - uTime * 0.72, cos(twist) * 1.45 + sin(twist) * 1.45);
          vec2 q = vec2(fbm(uvFlow), fbm(uvFlow + vec2(5.2, 1.3)));
          float plasma = fbm(uvFlow + 2.4 * q + vec2(uTime * 0.14, -uTime * 0.1));
          float wisps = pow(smoothstep(0.42, 0.92, plasma), 1.85);
          float filaments = pow(smoothstep(0.55, 0.96, fbm(uvFlow * 1.8 - q * 1.6)), 2.2);
          float rift = smoothstep(0.65, 0.95, sin(vUv.x * 25.1327 + 0.6) * cos(vUv.y * 6.28318 + 1.1));
          vec3 col = mix(uColA, uColB, smoothstep(0.25, 0.75, q.x + uMelody * 0.2));
          col = mix(col, uColC, smoothstep(0.45, 0.9, q.y) * 0.78);
          col += vec3(0.95, 0.98, 1.0) * filaments * (0.35 + uTreble * 0.65);
          float alpha = (wisps * (0.48 + uMids * 0.36) + filaments * 0.32 + abs(vRipple) * 0.08) * (1.0 - rift * 0.75) * uOpacity;
          gl_FragColor = vec4(col * (0.78 + uSubBass * 0.32), clamp(alpha, 0.0, 0.62));
        }
      `,
    }),
  );
  splineGroup.add(new THREE.Mesh(splineTubeGeo, splineTubeMat));

  // Outer volumetric cavern shell for deeper 3D parallax walls
  const outerTubeMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: splineUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uSubBass;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 pos = position + normal * (uSubBass * 0.9);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uMelody;
        uniform float uOpacity;
        uniform vec3 uColA;
        uniform vec3 uColB;
        uniform vec3 uColC;
        varying vec2 vUv;
        void main() {
          float wave = 0.5 + 0.5 * sin(vUv.x * 32.0 - uTime * 0.6 + sin(vUv.y * 12.566) * 1.8);
          float depthBand = pow(0.5 + 0.5 * cos(vUv.y * 18.8495 - uTime * 0.4), 2.5);
          vec3 col = mix(uColA, uColC, wave);
          col = mix(col, uColB, depthBand * 0.45 + uMelody * 0.2);
          float alpha = (0.08 + wave * 0.1) * depthBand * uOpacity;
          gl_FragColor = vec4(col * 0.7, clamp(alpha, 0.0, 0.18));
        }
      `,
    }),
  );
  splineGroup.add(new THREE.Mesh(outerTubeGeo, outerTubeMat));

  // Occasional dimensional branch tunnels & portal openings
  const branchUs = [0.15, 0.4, 0.65, 0.88];
  const tmpBranchTangent = new THREE.Vector3();
  const tmpBranchNormal = new THREE.Vector3(0, 1, 0);
  const tmpBranchSide = new THREE.Vector3();
  for (let b = 0; b < branchUs.length; b += 1) {
    const bu = branchUs[b];
    const startPt = cosmicCurve.getPointAt(bu);
    cosmicCurve.getTangentAt(bu, tmpBranchTangent).normalize();
    tmpBranchSide.crossVectors(tmpBranchTangent, tmpBranchNormal).normalize();
    if (b % 2 === 1) tmpBranchSide.negate();
    const upTilt = (b % 2 === 0 ? 1 : -1) * 3.5;
    const branchCurve = new THREE.CatmullRomCurve3([
      startPt.clone().addScaledVector(tmpBranchSide, 3.6),
      startPt.clone().addScaledVector(tmpBranchSide, 9.5).addScaledVector(tmpBranchTangent, 4.0).add(new THREE.Vector3(0, upTilt, 0)),
      startPt.clone().addScaledVector(tmpBranchSide, 17.5).addScaledVector(tmpBranchTangent, 9.5).add(new THREE.Vector3(0, upTilt * 1.9, 0)),
    ]);
    const branchGeo = trackGeo(new THREE.TubeGeometry(branchCurve, 44, 2.1, 20, false));
    splineGroup.add(new THREE.Mesh(branchGeo, splineTubeMat));
  }

  // Deep-space fog (open center vanishing point, no center obstructions)
  const splineBgColor = new THREE.Color(0x010105);
  const splineFog = new THREE.FogExp2(0x010105, 0.038);

  // 1) Cosmic Dust: Fine particles drifting organically through the environment
  const deepStarCount = 2000;
  const deepStarPos = new Float32Array(deepStarCount * 3);
  const deepStarCol = new Float32Array(deepStarCount * 3);
  for (let i = 0; i < deepStarCount; i += 1) {
    const u = Math.random();
    const pt = cosmicCurve.getPointAt(u);
    const a = Math.random() * Math.PI * 2;
    const rad = i < 950 ? 1.2 + Math.random() * 4.4 : 5.2 + Math.random() * 22.0;
    deepStarPos[i * 3] = pt.x + Math.cos(a) * rad;
    deepStarPos[i * 3 + 1] = pt.y + Math.sin(a) * rad;
    deepStarPos[i * 3 + 2] = pt.z + (Math.random() - 0.5) * 14.0;
    const c = new THREE.Color().setHSL(Math.random(), 0.78, 0.74 + Math.random() * 0.24);
    deepStarCol[i * 3] = c.r;
    deepStarCol[i * 3 + 1] = c.g;
    deepStarCol[i * 3 + 2] = c.b;
  }
  const deepStarGeo = trackGeo(new THREE.BufferGeometry());
  deepStarGeo.setAttribute("position", new THREE.BufferAttribute(deepStarPos, 3));
  deepStarGeo.setAttribute("color", new THREE.BufferAttribute(deepStarCol, 3));
  const deepStarMat = trackMat(
    new THREE.PointsMaterial({
      size: 0.11,
      vertexColors: true,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const deepStars = new THREE.Points(deepStarGeo, deepStarMat);
  splineGroup.add(deepStars);

  // Multi-speed radial warp star streaks (LineSegments stretching along flight path)
  const warpStarCount = 800;
  const warpStarPos = new Float32Array(warpStarCount * 6);
  const warpStarCol = new Float32Array(warpStarCount * 6);
  const warpStarU = new Float32Array(warpStarCount);
  const warpStarAngle = new Float32Array(warpStarCount);
  const warpStarRad = new Float32Array(warpStarCount);
  const warpStarSpeed = new Float32Array(warpStarCount);
  const tmpStarPt = new THREE.Vector3();
  const tmpStarTan = new THREE.Vector3();
  const tmpStarNorm = new THREE.Vector3();
  const tmpStarBinorm = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < warpStarCount; i += 1) {
    warpStarU[i] = Math.random();
    warpStarAngle[i] = Math.random() * Math.PI * 2;
    const tier = i % 3;
    warpStarRad[i] = tier === 0 ? 1.1 + Math.random() * 2.8 : tier === 1 ? 3.0 + Math.random() * 4.5 : 5.2 + Math.random() * 8.5;
    warpStarSpeed[i] = tier === 0 ? 0.19 : tier === 1 ? 0.1 : 0.04;
    const c = new THREE.Color().setHSL(0.55 + Math.random() * 0.35, 0.85, 0.84);
    warpStarCol[i * 6] = c.r;
    warpStarCol[i * 6 + 1] = c.g;
    warpStarCol[i * 6 + 2] = c.b;
    warpStarCol[i * 6 + 3] = c.r * 0.25;
    warpStarCol[i * 6 + 4] = c.g * 0.25;
    warpStarCol[i * 6 + 5] = c.b * 0.25;
  }
  const warpStarGeo = trackGeo(new THREE.BufferGeometry());
  warpStarGeo.setAttribute("position", new THREE.BufferAttribute(warpStarPos, 3));
  warpStarGeo.setAttribute("color", new THREE.BufferAttribute(warpStarCol, 3));
  const warpStarMat = trackMat(
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const warpStars = new THREE.LineSegments(warpStarGeo, warpStarMat);
  splineGroup.add(warpStars);

  // 2) Energy Streams: Fast-moving glowing trails following the tunnel
  const streamCount = 6;
  const streamMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: splineUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uMids;
        uniform float uMelody;
        uniform float uOpacity;
        uniform vec3 uColB;
        uniform vec3 uColC;
        varying vec2 vUv;
        void main() {
          float pulse = pow(0.5 + 0.5 * sin(vUv.x * 52.0 - uTime * (6.0 + uMids * 4.5)), 5.0);
          vec3 col = mix(uColB, uColC, 0.5 + 0.5 * sin(vUv.x * 16.0 + uMelody * 3.0));
          gl_FragColor = vec4(col * 1.4, (0.14 + pulse * 0.82) * uOpacity);
        }
      `,
    }),
  );
  for (let s = 0; s < streamCount; s += 1) {
    const sPts: THREE.Vector3[] = [];
    const segs = 72;
    const baseAngle = (s / streamCount) * Math.PI * 2;
    for (let k = 0; k < segs; k += 1) {
      const u = k / segs;
      cosmicCurve.getPointAt(u, tmpStarPt);
      cosmicCurve.getTangentAt(u, tmpStarTan).normalize();
      tmpStarNorm.crossVectors(tmpStarTan, worldUp).normalize();
      tmpStarBinorm.crossVectors(tmpStarTan, tmpStarNorm).normalize();
      const ang = baseAngle + u * Math.PI * 10;
      const rad = 3.2 + Math.sin(u * Math.PI * 6 + s) * 0.7;
      sPts.push(
        tmpStarPt
          .clone()
          .addScaledVector(tmpStarNorm, Math.cos(ang) * rad)
          .addScaledVector(tmpStarBinorm, Math.sin(ang) * rad),
      );
    }
    const sCurve = new THREE.CatmullRomCurve3(sPts, true);
    const sGeo = trackGeo(new THREE.TubeGeometry(sCurve, 180, 0.06, 6, true));
    splineGroup.add(new THREE.Mesh(sGeo, streamMat));
  }

  // 3) Nebula Clouds: Large atmospheric formations surrounding the tunnel
  const nebulaCloudCount = 26;
  const nebulaCloudGeo = trackGeo(new THREE.PlaneGeometry(18, 18));
  const nebulaClouds: Array<{ mesh: THREE.Mesh; speed: number }> = [];
  const nebulaCloudMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: splineUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uMelody;
        uniform float uOpacity;
        uniform vec3 uColA;
        uniform vec3 uColB;
        uniform vec3 uColC;
        varying vec2 vUv;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
        }
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float d = length(p);
          float falloff = smoothstep(1.0, 0.1, d);
          float n = noise(vUv * 4.5 + uTime * 0.08 + uMelody * 0.5) * 0.65 + noise(vUv * 9.0 - uTime * 0.12) * 0.35;
          vec3 col = mix(uColA, uColC, n);
          col = mix(col, uColB, smoothstep(0.55, 0.9, n) * 0.45);
          float alpha = falloff * n * 0.28 * uOpacity;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    }),
  );
  for (let n = 0; n < nebulaCloudCount; n += 1) {
    const u = n / nebulaCloudCount;
    const pt = cosmicCurve.getPointAt(u);
    const ang = n * 2.39996;
    const rad = 10.5 + (n % 4) * 3.5;
    const cloud = new THREE.Mesh(nebulaCloudGeo, nebulaCloudMat);
    cloud.position.set(pt.x + Math.cos(ang) * rad, pt.y + Math.sin(ang) * rad * 0.7, pt.z + Math.sin(ang * 1.3) * rad);
    cloud.scale.setScalar(0.8 + (n % 3) * 0.45);
    splineGroup.add(cloud);
    nebulaClouds.push({ mesh: cloud, speed: (n % 2 === 0 ? 1 : -1) * (0.08 + (n % 3) * 0.04) });
  }

  // Drum-triggered particle burst ring ahead of camera
  const burstCount = 320;
  const burstPos = new Float32Array(burstCount * 3);
  const burstDirs = new Float32Array(burstCount * 3);
  for (let i = 0; i < burstCount; i += 1) {
    const theta = Math.random() * Math.PI * 2;
    const phi = (Math.random() - 0.5) * Math.PI * 0.7;
    burstDirs[i * 3] = Math.cos(theta) * Math.cos(phi);
    burstDirs[i * 3 + 1] = Math.sin(phi);
    burstDirs[i * 3 + 2] = Math.sin(theta) * Math.cos(phi);
  }
  const burstGeo = trackGeo(new THREE.BufferGeometry());
  burstGeo.setAttribute("position", new THREE.BufferAttribute(burstPos, 3));
  const burstMat = trackMat(
    new THREE.PointsMaterial({
      size: 0.22,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const burstPoints = new THREE.Points(burstGeo, burstMat);
  splineGroup.add(burstPoints);

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    onWebglError();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost);

  const composer = new EffectComposer(renderer);
  const bgPass = new RenderPass(bgScene, bgCamera);
  bgPass.clear = true;
  const mainPass = new RenderPass(scene, camera);
  mainPass.clear = false;
  mainPass.clearDepth = true;
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.35, 0.38, 0.58);
  const outputPass = new OutputPass();
  composer.addPass(bgPass);
  composer.addPass(mainPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setSize(rect.width, rect.height, false);
    composer.setPixelRatio(dpr);
    composer.setSize(rect.width, rect.height);
    bloomPass.setSize(rect.width * dpr, rect.height * dpr);
    camera.aspect = rect.width / rect.height;
    camera.updateProjectionMatrix();
    bgUniforms.uResolution.value.set(rect.width * dpr, rect.height * dpr);
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  const clock = new THREE.Clock();
  const dummy = new THREE.Object3D();
  const camTarget = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const weights = new THREE.Vector4(1, 0, 0, 0);
  const targetWeights = new THREE.Vector4(1, 0, 0, 0);
  let hyperWeight = 0;
  let targetHyperWeight = 0;
  let cosmicWeight = 0;
  let targetCosmicWeight = 0;
  let fractalWeight = 0;
  let targetFractalWeight = 0;
  let portalWeight = 0;
  let targetPortalWeight = 0;
  let splineProgress = 0;
  let burstAge = 1;
  const splineCamPos = new THREE.Vector3();
  const splineLookPos = new THREE.Vector3();
  const eraColA = new THREE.Color();
  const eraColB = new THREE.Color();
  const eraColC = new THREE.Color();
  const odysseyEras: Array<[string, string, string]> = [
    ["#7c3aed", "#22d3ee", "#f43f5e"], // Violet / Cyan / Rose
    ["#059669", "#2dd4bf", "#a3e635"], // Emerald / Teal Nebula
    ["#d97706", "#ef4444", "#fde047"], // Solar Gold / Magma
    ["#a855f7", "#38bdf8", "#f472b6"], // Deep Purple / Sky / Pink
  ];

  let raf = 0;
  let journeyTime = 0;

  const draw = () => {
    raf = requestAnimationFrame(draw);
    const dt = Math.min(0.05, clock.getDelta());
    const elapsed = clock.elapsedTime;
    const audio = readAudio(dt, elapsed);

    journeyTime += dt * Math.max(0.4, audio.warpSpeed || 1);

    // Upload live 64-bin spectrum into GPU DataTexture
    const bins = audio.bins;
    for (let i = 0; i < specWidth; i += 1) {
      const srcIdx = Math.min(bins.length - 1, Math.floor((i / specWidth) * (bins.length * 0.72)));
      const val = Math.min(255, Math.round((bins[srcIdx] || 0) * audio.sensitivity));
      specData[i * 4] = val;
      specData[i * 4 + 1] = val;
      specData[i * 4 + 2] = val;
      specData[i * 4 + 3] = 255;
    }
    specTexture.needsUpdate = true;

    // Determine target weights: "auto" = unified Deep Space Tunnel (Hyperspace + Cosmic Dream + Aurora Wave)
    const activePhase = forcedAct ?? audio.phase;
    targetHyperWeight = 0;
    targetCosmicWeight = 0;
    targetFractalWeight = 0;
    targetPortalWeight = 0;
    if (activePhase === "silk") targetWeights.set(1, 0, 0, 0);
    else if (activePhase === "universe") targetWeights.set(0, 1, 0, 0);
    else if (activePhase === "chrome") targetWeights.set(0, 0, 1, 0);
    else if (activePhase === "horizon") targetWeights.set(0, 0, 0, 1);
    else if (activePhase === "hyperspace") {
      targetWeights.set(0, 0, 0, 0);
      targetHyperWeight = 1;
    } else if (activePhase === "cosmic") {
      targetWeights.set(0, 0, 0, 0);
      targetCosmicWeight = 1;
    } else if (activePhase === "fractal") {
      targetWeights.set(0, 0, 0, 0);
      targetFractalWeight = 1;
    } else {
      // True-Flight Galactic Warp Tunnel (exclusive in Space Tunnel Auto mode)
      targetWeights.set(0, 0, 0, 0);
    }

    const weightLerp = 1 - Math.exp(-dt * 1.65);
    weights.lerp(targetWeights, weightLerp);
    hyperWeight += (targetHyperWeight - hyperWeight) * weightLerp;
    cosmicWeight += (targetCosmicWeight - cosmicWeight) * weightLerp;
    fractalWeight += (targetFractalWeight - fractalWeight) * weightLerp;
    portalWeight += (targetPortalWeight - portalWeight) * weightLerp;
    const wSum = weights.x + weights.y + weights.z + weights.w + hyperWeight + cosmicWeight + fractalWeight;
    if (wSum > 0.001) {
      weights.divideScalar(wSum);
      hyperWeight /= wSum;
      cosmicWeight /= wSum;
      fractalWeight /= wSum;
    }

    // Palette evolution across modes
    const pCol = new THREE.Color(audio.primaryHex);
    const sCol = new THREE.Color(audio.secondaryHex);
    if (audio.paletteMode === "odyssey") {
      const eraLen = 16.0;
      const eraCycle = (journeyTime % (eraLen * odysseyEras.length)) / eraLen;
      const e0 = Math.floor(eraCycle);
      const e1 = (e0 + 1) % odysseyEras.length;
      const ef = eraCycle - e0;
      const blend = ef > 0.65 ? (ef - 0.65) / 0.35 : 0;
      eraColA.set(odysseyEras[e0][0]).lerp(new THREE.Color(odysseyEras[e1][0]), blend);
      eraColB.set(odysseyEras[e0][1]).lerp(new THREE.Color(odysseyEras[e1][1]), blend);
      eraColC.set(odysseyEras[e0][2]).lerp(new THREE.Color(odysseyEras[e1][2]), blend);
    } else if (audio.paletteMode === "rainbow") {
      const h = (journeyTime * 0.08) % 1;
      eraColA.setHSL(h, 0.9, 0.56);
      eraColB.setHSL((h + 0.33) % 1, 0.92, 0.6);
      eraColC.setHSL((h + 0.66) % 1, 0.9, 0.6);
    } else if (audio.paletteMode === "purple-cyan") {
      eraColA.set("#7c3aed");
      eraColB.set("#22d3ee");
      eraColC.set("#f472b6");
    } else {
      eraColA.copy(pCol);
      eraColB.copy(sCol);
      eraColC.copy(pCol).offsetHSL(0.18, 0.08, 0.05);
    }

    // Update shared backdrop shader
    bgUniforms.uTime.value = journeyTime;
    bgUniforms.uBass.value = audio.bass;
    bgUniforms.uMids.value = audio.mids;
    bgUniforms.uTreble.value = audio.treble;
    bgUniforms.uBeat.value = audio.beat;
    bgUniforms.uGlow.value = audio.glow / 100;
    bgUniforms.uPrimary.value.copy(eraColA);
    bgUniforms.uSecondary.value.copy(eraColB);
    bgUniforms.uWeights.value.copy(weights);

    // --- ACT 0: Silk Wave ---
    silkGroup.visible = weights.x > 0.008;
    if (silkGroup.visible) {
      silkUniforms.uTime.value = journeyTime;
      silkUniforms.uBass.value = audio.bass;
      silkUniforms.uMids.value = audio.mids;
      silkUniforms.uTreble.value = audio.treble;
      silkUniforms.uBeat.value = audio.beat;
      silkUniforms.uOpacity.value = Math.pow(weights.x, 0.85);
      silkUniforms.uPrimary.value.copy(pCol);
      silkUniforms.uSecondary.value.copy(sCol);
      silkGroup.rotation.y = Math.sin(journeyTime * 0.16) * 0.22;
      silkGroup.rotation.x = Math.cos(journeyTime * 0.14) * 0.12 - portalWeight * 0.32;
      silkGroup.position.y = -portalWeight * 2.15;
      silkGroup.position.z = -(1 - weights.x) * 3.5;
      silkGroup.scale.setScalar(0.84 + weights.x * 0.16 + portalWeight * 0.35);
    }

    // --- PORTAL ACCENTS (Active in Space Tunnel Auto mode) ---
    portalGroup.visible = portalWeight > 0.01;
    if (portalGroup.visible) {
      portalCoreUniforms.uTime.value = journeyTime;
      portalCoreUniforms.uBass.value = audio.bass;
      portalCoreUniforms.uOpacity.value = portalWeight;
      glassOrbMat.opacity = 0.9 * portalWeight;
      portalOrbs.forEach((orb, idx) => {
        orb.mesh.position.y = orb.base.y + Math.sin(journeyTime * orb.speed + idx * 1.4) * 0.36;
        orb.mesh.scale.setScalar(1 + audio.bass * 0.08);
      });
      portalTiltRing.rotation.z = -0.35 + journeyTime * 0.18;
      portalTiltRing.position.y = 1.65 + Math.cos(journeyTime * 0.4) * 0.28;
      miniGalaxyUniforms.uTime.value = journeyTime;
      miniGalaxyUniforms.uOpacity.value = 0.88 * portalWeight;
    }

    // --- ACT 1: Music Universe (always subtly bridges transitions as ambient starfield) ---
    const starOpacity = Math.max(0.22, weights.y);
    universeGroup.visible = starOpacity > 0.01;
    if (universeGroup.visible) {
      uUniforms.uTime.value = journeyTime;
      uUniforms.uTreble.value = audio.treble;
      uUniforms.uOpacity.value = starOpacity;
      uStarField.rotation.z = -journeyTime * (0.14 + audio.bass * 0.09);
      uStarField.rotation.x = Math.sin(journeyTime * 0.24) * 0.22;
      uStarField.scale.setScalar(0.88 + weights.y * 0.16 + audio.bass * 0.05);
    }

    // --- ACT 2: Chrome Orbit ---
    chromeGroup.visible = weights.z > 0.008;
    if (chromeGroup.visible) {
      const solidChrome = weights.z > 0.72;
      chromeMat.depthWrite = solidChrome;
      tintedChromeMat.depthWrite = solidChrome;
      chromeMat.opacity = Math.pow(weights.z, 0.9);
      tintedChromeMat.opacity = Math.pow(weights.z, 0.9);

      const pulse = 1 + audio.bass * 0.15 + audio.beat * 0.08;
      chromeGroup.position.z = -(1 - weights.z) * 4.5;
      chromeHero.rotation.x = journeyTime * 0.24 + Math.sin(journeyTime * 0.5) * 0.25;
      chromeHero.rotation.y = journeyTime * 0.34;
      chromeHero.scale.setScalar(pulse * (0.76 + weights.z * 0.24));
      cRing1.rotation.z = journeyTime * 0.48;
      cRing2.rotation.x = -journeyTime * 0.55;

      chromeLeft.rotation.x = -journeyTime * 0.2;
      chromeLeft.rotation.y = journeyTime * 0.28;
      chromeLeft.scale.setScalar((0.76 + weights.z * 0.24) * (1 + audio.mids * 0.14 + audio.beat * 0.06));

      chromeCenterRing.rotation.x = Math.PI * 0.38 + Math.sin(journeyTime * 0.65) * 0.35;
      chromeCenterRing.rotation.y = journeyTime * 0.4;
      chromeCenterRing.scale.setScalar((0.95 + audio.treble * 0.3 + audio.beat * 0.16) * weights.z);

      satellites.forEach((sat, idx) => {
        const orbitA = journeyTime * (0.45 + idx * 0.12) + idx * 1.3;
        const rad = 2.8 + (idx % 3) * 1.15;
        sat.position.set(
          Math.cos(orbitA) * rad,
          Math.sin(orbitA * 1.2) * (1.2 + idx * 0.35),
          Math.sin(orbitA) * rad * 0.7 - 0.5,
        );
        sat.scale.setScalar((0.75 + audio.treble * 0.45) * weights.z);
      });

      purpleRim.intensity = (24 + audio.bass * 26) * weights.z;
      cyanRim.intensity = (18 + audio.treble * 24) * weights.z;
    }

    // --- ACT 3: Real 3D Neon Horizon Stage ---
    horizonGroup.visible = weights.w > 0.008;
    if (horizonGroup.visible) {
      horizonGroup.position.z = -(1 - weights.w) * 6.5;
      horizonGroup.position.y = -(1 - weights.w) * 1.4;
      horizonFloorUniforms.uTime.value = journeyTime;
      horizonFloorUniforms.uBass.value = audio.bass;
      horizonFloorUniforms.uOpacity.value = weights.w;
      barUniforms.uOpacity.value = weights.w;
      pedDiscMat.opacity = 0.85 * weights.w;
      pedRings.forEach((pr, idx) => {
        pr.mat.opacity = (idx === 1 ? 0.88 : 0.55) * weights.w;
        pr.mesh.scale.setScalar(1 + audio.bass * 0.04 + audio.beat * 0.03);
      });

      for (let i = 0; i < barCount; i += 1) {
        const u = i / (barCount - 1);
        const distCenter = Math.abs(u - 0.5) * 2.0; // 0 center, 1 edge
        const angle = (u - 0.5) * Math.PI * 0.72; // curved amphitheater arc
        const arcRadius = 11.5;
        const bx = Math.sin(angle) * arcRadius;
        const bz = -Math.cos(angle) * arcRadius + 4.8;

        const spire = Math.exp(-Math.pow(distCenter * 4.2, 2)) * (0.85 + audio.bass * 0.65 + audio.beat * 0.32);
        const wings = Math.pow(distCenter, 1.5) * (0.72 + audio.mids * 0.55);
        const binIdx = Math.min(specWidth - 1, Math.floor(distCenter * (specWidth * 0.75)));
        const liveSpec = specData[binIdx * 4] / 255;
        const barH = Math.max(0.45, (0.22 + spire + wings) * (0.65 + liveSpec * 1.15) * 4.4);

        dummy.position.set(bx, floorY, bz);
        dummy.rotation.set(0, -angle, 0);
        dummy.scale.set(1, barH, 1);
        dummy.updateMatrix();
        barsInstanced.setMatrixAt(i, dummy.matrix);

        dummy.scale.set(1, -Math.min(2.2, barH * 0.42), 1);
        dummy.updateMatrix();
        reflInstanced.setMatrixAt(i, dummy.matrix);
      }
      barsInstanced.instanceMatrix.needsUpdate = true;
      reflInstanced.instanceMatrix.needsUpdate = true;

      // Update twin 3D glowing ribbons sweeping across the amphitheater
      const updateRibbon = (rib: typeof ribbonA, phaseSign: number, zOffset: number) => {
        rib.mat.opacity = 0.82 * weights.w;
        const halfThick = 0.075 + audio.beat * 0.04;
        for (let i = 0; i < ribbonSteps; i += 1) {
          const u = i / (ribbonSteps - 1);
          const angle = (u - 0.5) * Math.PI * 0.72;
          const r = 10.6 + zOffset;
          const rx = Math.sin(angle) * r;
          const rz = -Math.cos(angle) * r + 4.8;
          const binIdx = Math.min(specWidth - 1, Math.floor(Math.abs(u - 0.5) * 2 * (specWidth * 0.65)));
          const live = specData[binIdx * 4] / 255;
          const ry =
            floorY +
            1.45 +
            Math.sin(u * Math.PI * 2.1 * phaseSign + journeyTime * 1.2 * phaseSign) * (1.25 + audio.mids * 0.85) +
            live * 0.75;
          const base = i * 6;
          rib.positions[base] = rx;
          rib.positions[base + 1] = ry - halfThick;
          rib.positions[base + 2] = rz;
          rib.positions[base + 3] = rx;
          rib.positions[base + 4] = ry + halfThick;
          rib.positions[base + 5] = rz;
        }
        rib.geo.attributes.position.needsUpdate = true;
      };
      updateRibbon(ribbonA, 1, 0.2);
      updateRibbon(ribbonB, -1, 0.45);
    }

    // --- ACT 4: Hyperspace Tunnel ---
    hyperspaceGroup.visible = hyperWeight > 0.008;
    if (hyperspaceGroup.visible) {
      const musicHue = (journeyTime * 0.06 + audio.bass * 0.22) % 1;
      tunnelUniforms.uTime.value = journeyTime;
      tunnelUniforms.uBass.value = audio.bass;
      tunnelUniforms.uBeat.value = audio.beat;
      tunnelUniforms.uOpacity.value = hyperWeight;
      tunnelUniforms.uColorA.value.setHSL((0.55 + musicHue) % 1, 0.92, 0.6);
      tunnelUniforms.uColorB.value.setHSL((0.78 + musicHue) % 1, 0.9, 0.58);

      const rush = dt * (8.5 + audio.bass * 9.5 + audio.beat * 4.5) * Math.max(0.5, audio.warpSpeed || 1);
      tunnelRings.forEach((ring, idx) => {
        ring.z += rush;
        if (ring.z > 10) ring.z -= 58;
        ring.mesh.position.z = ring.z;
        ring.mesh.position.x = Math.sin(ring.z * 0.12 - journeyTime * 0.45) * 0.65;
        ring.mesh.position.y = Math.cos(ring.z * 0.1 - journeyTime * 0.38) * 0.45;
        ring.mesh.scale.setScalar(1 + audio.bass * 0.14 + audio.beat * 0.06);
        ring.mat.color.setHSL((0.55 + musicHue + idx * 0.03) % 1, 0.9, 0.68);
        ring.mat.opacity = 0.55 * hyperWeight * Math.min(1, Math.max(0, (10 - ring.z) / 14));
      });

      const posArr = hyperStarGeo.attributes.position.array as Float32Array;
      for (let i = 0; i < hyperStarCount; i += 1) {
        posArr[i * 3 + 2] += rush * 1.35;
        if (posArr[i * 3 + 2] > 10) {
          posArr[i * 3 + 2] = -52;
        }
      }
      hyperStarGeo.attributes.position.needsUpdate = true;
      hyperStarMat.opacity = 0.92 * hyperWeight;
      hyperStars.rotation.z = journeyTime * (0.12 + audio.bass * 0.08);
    }

    // --- ACT 5: Cosmic Dream ---
    cosmicGroup.visible = cosmicWeight > 0.008;
    if (cosmicGroup.visible) {
      nebulaUniforms.uTime.value = journeyTime;
      nebulaUniforms.uBass.value = audio.bass;
      nebulaUniforms.uMids.value = audio.mids;
      nebulaUniforms.uOpacity.value = cosmicWeight;

      galaxyPoints.rotation.y = journeyTime * 0.08;
      galaxyPoints.rotation.x = 0.38 + Math.sin(journeyTime * 0.15) * 0.12;
      galaxyPoints.scale.setScalar(1 + audio.bass * 0.08);
      galaxyMat.opacity = 0.88 * cosmicWeight;

      cosmicShards.forEach((shard, idx) => {
        shard.mesh.position.y = shard.base.y + Math.sin(journeyTime * shard.speed + idx) * 0.8;
        shard.mesh.rotation.x = journeyTime * shard.speed;
        shard.mesh.rotation.y = journeyTime * shard.speed * 0.8;
        shard.mesh.scale.setScalar(0.8 + audio.treble * 0.65);
        shard.mat.opacity = 0.42 * cosmicWeight;
      });
    }

    // --- ACT 6: Fractal Dimension ---
    fractalGroup.visible = fractalWeight > 0.008;
    if (fractalGroup.visible) {
      fractalUniforms.uTime.value = journeyTime;
      fractalUniforms.uBass.value = audio.bass;
      fractalUniforms.uBeat.value = audio.beat;
      fractalUniforms.uTreble.value = audio.treble;
      fractalUniforms.uOpacity.value = fractalWeight;

      const rush = dt * (9.0 + audio.bass * 15.0 + audio.beat * 9.0) * Math.max(0.5, audio.warpSpeed || 1);
      fractalFrames.forEach((frame, idx) => {
        frame.z += rush;
        if (frame.z > 8) frame.z -= 52;
        frame.mesh.position.z = frame.z;
        frame.mesh.rotation.z = journeyTime * (idx % 2 === 0 ? 0.45 : -0.45) + idx * 0.25 + audio.bass * 0.5;
        frame.mesh.scale.setScalar(0.95 + Math.sin(journeyTime * 1.8 + idx) * 0.14 + audio.beat * 0.18);
        frame.mat.opacity = 0.65 * fractalWeight * Math.min(1, Math.max(0, (8 - frame.z) / 14));
      });

      fractalCore.rotation.x = journeyTime * 0.85;
      fractalCore.rotation.y = journeyTime * 1.15;
      fractalCore.scale.setScalar(1 + audio.bass * 0.42 + audio.beat * 0.25);
      fractalCoreMat.opacity = 0.72 * fractalWeight;
    }

    // 3D Camera choreography blended across all 7 acts
    const silkCam = new THREE.Vector3(
      Math.sin(journeyTime * 0.16) * 0.85,
      Math.cos(journeyTime * 0.14) * 0.45,
      13.5 - audio.bass * 0.55,
    );
    const uniCam = new THREE.Vector3(
      Math.sin(journeyTime * 0.15) * 0.85,
      Math.cos(journeyTime * 0.14) * 0.55,
      17.0 - audio.bass * 0.9,
    );
    const chromeCam = new THREE.Vector3(
      Math.sin(journeyTime * 0.15) * 0.65,
      Math.cos(journeyTime * 0.13) * 0.4,
      12.4 - audio.bass * 0.45,
    );
    const horizonCam = new THREE.Vector3(
      Math.sin(journeyTime * 0.14) * 0.85,
      0.55 + Math.cos(journeyTime * 0.18) * 0.22,
      9.4 - audio.bass * 0.45,
    );
    const hyperCam = new THREE.Vector3(
      Math.sin(journeyTime * 0.22) * 0.35,
      Math.cos(journeyTime * 0.18) * 0.25,
      9.5 - audio.bass * 0.45,
    );
    const cosmicCam = new THREE.Vector3(
      Math.sin(journeyTime * 0.12) * 1.1,
      1.2 + Math.cos(journeyTime * 0.14) * 0.45,
      13.0 - audio.bass * 0.5,
    );
    const fractalCam = new THREE.Vector3(
      Math.sin(journeyTime * 0.2) * 0.35,
      Math.cos(journeyTime * 0.17) * 0.28,
      8.5 - audio.bass * 0.55,
    );

    // --- TRUE-FLIGHT SPLINE TUNNEL (Active in Space Tunnel Auto mode) ---
    splineGroup.visible = activePhase === "auto";
    bgPass.enabled = !splineGroup.visible;
    bloomPass.strength = 0.18 + (audio.glow / 100) * 0.34 + audio.bass * 0.14;
    if (splineGroup.visible) {
      silkGroup.visible = false;
      chromeGroup.visible = false;
      horizonGroup.visible = false;
      hyperspaceGroup.visible = false;
      cosmicGroup.visible = false;
      fractalGroup.visible = false;
      portalGroup.visible = false;
      scene.background = splineBgColor;
      scene.fog = splineFog;
      // Pronounced forward camera movement + bass surge
      const baseSpeed = 0.019 * Math.max(0.3, audio.warpSpeed || 1);
      const bassBoost = audio.bass * 0.03;
      splineProgress = (splineProgress + dt * (baseSpeed + bassBoost)) % 1;

      // Dynamic FOV pull for immersive warp sensation
      const targetFov = 58 + audio.bass * 12 + Math.max(0, (audio.warpSpeed || 1) - 1) * 7;
      if (Math.abs(camera.fov - targetFov) > 0.15) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-dt * 6));
        camera.updateProjectionMatrix();
      }

      splineUniforms.uTime.value = journeyTime;
      splineUniforms.uSubBass.value = audio.subBass;
      splineUniforms.uMids.value = audio.mids;
      splineUniforms.uTreble.value = audio.treble;
      splineUniforms.uMelody.value = audio.melody;
      splineUniforms.uDistortion.value = audio.distortion;
      splineUniforms.uOpacity.value = 0.54;
      splineUniforms.uColA.value.copy(eraColA);
      splineUniforms.uColB.value.copy(eraColB);
      splineUniforms.uColC.value.copy(eraColC);

      const density = Math.max(0.2, audio.particleDensity);
      deepStarGeo.setDrawRange(0, Math.max(250, Math.floor(deepStarCount * density)));
      deepStarMat.size = 0.09 + audio.treble * 0.12;

      // Multi-speed radial warp star streaks rushing past the camera
      const warpDrawCount = Math.max(150, Math.floor(warpStarCount * density));
      warpStarGeo.setDrawRange(0, warpDrawCount * 2);
      const wArr = warpStarGeo.attributes.position.array as Float32Array;
      const speedScale = Math.max(0.4, audio.warpSpeed || 1) * (1 + audio.bass * 0.95);
      for (let i = 0; i < warpDrawCount; i += 1) {
        let u = warpStarU[i] - dt * warpStarSpeed[i] * speedScale;
        if (u < 0) u += 1;
        warpStarU[i] = u;
        cosmicCurve.getPointAt(u, tmpStarPt);
        cosmicCurve.getTangentAt(u, tmpStarTan).normalize();
        tmpStarNorm.crossVectors(tmpStarTan, worldUp).normalize();
        tmpStarBinorm.crossVectors(tmpStarTan, tmpStarNorm).normalize();
        const ang = warpStarAngle[i] + journeyTime * 0.06;
        const rad = warpStarRad[i];
        const hx = tmpStarPt.x + tmpStarNorm.x * Math.cos(ang) * rad + tmpStarBinorm.x * Math.sin(ang) * rad;
        const hy = tmpStarPt.y + tmpStarNorm.y * Math.cos(ang) * rad + tmpStarBinorm.y * Math.sin(ang) * rad;
        const hz = tmpStarPt.z + tmpStarNorm.z * Math.cos(ang) * rad + tmpStarBinorm.z * Math.sin(ang) * rad;
        const streakLen = (0.85 + warpStarSpeed[i] * 14.0) * (1 + audio.bass * 1.4);
        wArr[i * 6] = hx;
        wArr[i * 6 + 1] = hy;
        wArr[i * 6 + 2] = hz;
        wArr[i * 6 + 3] = hx + tmpStarTan.x * streakLen;
        wArr[i * 6 + 4] = hy + tmpStarTan.y * streakLen;
        wArr[i * 6 + 5] = hz + tmpStarTan.z * streakLen;
      }
      warpStarGeo.attributes.position.needsUpdate = true;

      // Billboard & gently spin nebula clouds
      for (let i = 0; i < nebulaClouds.length; i += 1) {
        const c = nebulaClouds[i];
        c.mesh.quaternion.copy(camera.quaternion);
        c.mesh.rotateZ(journeyTime * c.speed);
      }

      // Drums trigger radial particle bursts ahead of camera
      if (audio.beat > 0.35 && burstAge > 0.32) {
        burstAge = 0;
      }
      burstAge += dt * 1.45;
      const aheadPt = cosmicCurve.getPointAt((splineProgress + 0.055) % 1);
      const bArr = burstGeo.attributes.position.array as Float32Array;
      const burstRad = 0.4 + burstAge * 7.5;
      for (let i = 0; i < burstCount; i += 1) {
        bArr[i * 3] = aheadPt.x + burstDirs[i * 3] * burstRad;
        bArr[i * 3 + 1] = aheadPt.y + burstDirs[i * 3 + 1] * burstRad;
        bArr[i * 3 + 2] = aheadPt.z + burstDirs[i * 3 + 2] * burstRad;
      }
      burstGeo.attributes.position.needsUpdate = true;
      burstMat.opacity = Math.max(0, 1 - burstAge) * 0.85;
      burstMat.color.copy(eraColB);

      // Gentle helical camera sway looking down the open galactic warp tunnel
      cosmicCurve.getPointAt(splineProgress, splineCamPos);
      cosmicCurve.getTangentAt(splineProgress, tmpStarTan).normalize();
      tmpStarNorm.crossVectors(tmpStarTan, worldUp).normalize();
      tmpStarBinorm.crossVectors(tmpStarTan, tmpStarNorm).normalize();
      const weaveX = Math.cos(journeyTime * 0.42) * 0.55;
      const weaveY = Math.sin(journeyTime * 0.35) * 0.42;
      splineCamPos.addScaledVector(tmpStarNorm, weaveX).addScaledVector(tmpStarBinorm, weaveY);

      cosmicCurve.getPointAt((splineProgress + 0.048) % 1, splineLookPos);
      splineLookPos.addScaledVector(tmpStarNorm, weaveX * 0.25).addScaledVector(tmpStarBinorm, weaveY * 0.25);
      camera.position.lerp(splineCamPos, 1 - Math.exp(-dt * 8));
      camera.lookAt(splineLookPos);
      camera.rotation.z += Math.sin(journeyTime * 0.26) * 0.14 * (0.4 + audio.distortion);
    } else {
      scene.background = null;
      scene.fog = null;
      if (Math.abs(camera.fov - 48) > 0.15) {
        camera.fov += (48 - camera.fov) * (1 - Math.exp(-dt * 6));
        camera.updateProjectionMatrix();
      }
      camTarget
        .set(0, 0, 0)
        .addScaledVector(silkCam, weights.x)
        .addScaledVector(uniCam, weights.y)
        .addScaledVector(chromeCam, weights.z)
        .addScaledVector(horizonCam, weights.w)
        .addScaledVector(hyperCam, hyperWeight)
        .addScaledVector(cosmicCam, cosmicWeight)
        .addScaledVector(fractalCam, fractalWeight);
      camera.position.lerp(camTarget, 1 - Math.exp(-dt * 2.2));

      lookTarget.set(0, -0.35 * weights.w, -2.5 * weights.w);
      camera.lookAt(lookTarget);
    }

    composer.render();
  };
  draw();

  return () => {
    cancelAnimationFrame(raf);
    observer.disconnect();
    canvas.removeEventListener("webglcontextlost", handleContextLost);
    specTexture.dispose();
    envTexture.dispose();
    composer.dispose();
    disposableGeos.forEach((g) => g.dispose());
    disposableMats.forEach((m) => m.dispose());
    renderer.dispose();
  };
}
