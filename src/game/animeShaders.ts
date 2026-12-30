import * as THREE from 'three';
import type { AtmosphereMood, GraphicsQuality } from './types';

export interface AnimeToonOptions {
  color?: THREE.ColorRepresentation;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  normalScale?: number;
  bumpMap?: THREE.Texture | null;
  bumpScale?: number;
  roughnessMap?: THREE.Texture | null;
  roughness?: number; // 0.1 (glänzend) bis 1.0 (matt)
  wetReflectivity?: number; // 0.0 = trocken, 0.5..0.85 = feuchtes reflektierendes Kopfsteinpflaster
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  rimColor?: THREE.ColorRepresentation;
  rimStrength?: number;
  rimPower?: number;
  rimThreshold?: number;
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
  alphaTest?: number;
  depthWrite?: boolean;
  polygonOffset?: boolean;
  polygonOffsetFactor?: number;
  polygonOffsetUnits?: number;
}

export interface SkyAndLightingRig {
  sunLight: THREE.DirectionalLight;
  ambientLight: THREE.AmbientLight;
  skyMesh: THREE.Mesh;
  fog: THREE.FogExp2;
  updateSky: (time: number, cameraPos?: THREE.Vector3) => void;
  setAtmosphereMood: (mood: AtmosphereMood, dt: number, lightningFlash?: number) => void;
  dispose?: () => void;
}

export interface PBRTextureBundle {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface WorldTextureSet {
  stonePlaza: PBRTextureBundle;
  cobbleRoad: PBRTextureBundle;
  castleWall: PBRTextureBundle;
  castleWallMossy: PBRTextureBundle;
  plasterCream: PBRTextureBundle;
  plasterOchre: PBRTextureBundle;
  roofTile: PBRTextureBundle;
  grass: PBRTextureBundle;
  earthPath: PBRTextureBundle;
  wood: PBRTextureBundle;
  darkTimber: PBRTextureBundle;
  cloth: PBRTextureBundle;
}

export interface AnimeFaceOptions {
  skinHex: string;
  eyeMainHex: string;
  eyeDarkHex: string;
  eyeHighlightHex?: string;
  browHex: string;
  blushStrength?: number;
  expression?: 'determined' | 'gentle' | 'stern' | 'cheerful';
  scar?: boolean;
}

export interface ClothingTextureOptions {
  baseHex: string;
  vestHex?: string;
  trimHex?: string;
  beltHex?: string;
  accentHex?: string;
  pattern?: 'adventurer_vest' | 'royal' | 'priestess' | 'guild_tunic' | 'guard' | 'villager' | 'raider';
  seed?: number;
}

let cachedGradientTexture: THREE.DataTexture | null = null;
let cachedWhiteTexture: THREE.DataTexture | null = null;
let cachedGlowTexture: THREE.CanvasTexture | null = null;
let cachedContactShadowTexture: THREE.CanvasTexture | null = null;

// Global mood-aware rim-light attenuation (damps glaring white outlines in storm/mist!)
const globalRimScaleUniform = { value: 0.85 };
const globalRimTintUniform = { value: new THREE.Color(0xffffff) };

export function createContactShadowMesh(
  radiusX = 0.55,
  radiusZ = 0.55,
  opacity = 0.42
): THREE.Mesh {
  if (!cachedContactShadowTexture) {
    const s = 128;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s / 2);
    g.addColorStop(0.0, 'rgba(6, 8, 14, 0.92)');
    g.addColorStop(0.45, 'rgba(6, 8, 14, 0.52)');
    g.addColorStop(0.78, 'rgba(6, 8, 14, 0.14)');
    g.addColorStop(1.0, 'rgba(6, 8, 14, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    cachedContactShadowTexture = new THREE.CanvasTexture(c);
    cachedContactShadowTexture.colorSpace = THREE.SRGBColorSpace;
  }
  const mat = new THREE.MeshBasicMaterial({
    map: cachedContactShadowTexture,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radiusX * 2, radiusZ * 2), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.018;
  mesh.renderOrder = 2;
  mesh.userData.noMerge = true;
  return mesh;
}

function buildProceduralSkyEnvTexture(
  pmrem: THREE.PMREMGenerator,
  topHex: string,
  horizonHex: string,
  groundHex: string,
  sunHex: string,
  sunStrength: number
): THREE.Texture {
  const w = 64;
  const h = 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, topHex);
  grad.addColorStop(0.48, horizonHex);
  grad.addColorStop(0.55, groundHex);
  grad.addColorStop(1.0, groundHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  if (sunStrength > 0.01) {
    const sx = w * 0.28;
    const sy = h * 0.34;
    const sg = ctx.createRadialGradient(sx, sy, 1, sx, sy, w * 0.22);
    sg.addColorStop(0.0, sunHex);
    sg.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.globalAlpha = Math.min(1, sunStrength);
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;
  }

  const eqTex = new THREE.CanvasTexture(c);
  eqTex.mapping = THREE.EquirectangularReflectionMapping;
  eqTex.colorSpace = THREE.SRGBColorSpace;
  eqTex.needsUpdate = true;
  const envRT = pmrem.fromEquirectangular(eqTex);
  eqTex.dispose();
  return envRT.texture;
}

type EnvBucketKey = 'daylight' | 'village' | 'storm' | 'river_mist';

function createMoodEnvironmentMaps(renderer: THREE.WebGLRenderer): {
  maps: Record<EnvBucketKey, THREE.Texture>;
  dispose: () => void;
} {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const maps: Record<EnvBucketKey, THREE.Texture> = {
    daylight: buildProceduralSkyEnvTexture(pmrem, '#4a7fb5', '#d9d8c9', '#384232', '#fff0c8', 0.85),
    village: buildProceduralSkyEnvTexture(pmrem, '#283254', '#d48d5d', '#2b242c', '#ffd29a', 0.72),
    storm: buildProceduralSkyEnvTexture(pmrem, '#0b101c', '#26324a', '#0c0f15', '#7d98c4', 0.35),
    river_mist: buildProceduralSkyEnvTexture(pmrem, '#142436', '#46617a', '#101820', '#9ec5e6', 0.45),
  };
  pmrem.dispose();
  return {
    maps,
    dispose: () => {
      for (const tex of Object.values(maps)) {
        tex.dispose();
      }
    },
  };
}

function getWhiteTexture(): THREE.DataTexture {
  if (cachedWhiteTexture) return cachedWhiteTexture;
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  cachedWhiteTexture = tex;
  return tex;
}

/**
 * 5-stufige Wuthering-Waves / Genshin Cel-Shading Gradient-Textur (NearestFilter):
 * Kühler Schattentiefe -> weicher Übergang -> Mittelton -> Hauptlicht -> warmes Highlight
 */
export function getAnimeToonGradientMap(): THREE.DataTexture {
  if (cachedGradientTexture) return cachedGradientTexture;

  const data = new Uint8Array([
    86, 98, 134, 255,
    130, 142, 172, 255,
    184, 188, 200, 255,
    236, 232, 224, 255,
    255, 253, 246, 255,
  ]);

  const texture = new THREE.DataTexture(data, 5, 1, THREE.RGBAFormat);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;

  cachedGradientTexture = texture;
  return texture;
}

/**
 * Leichtgewichtige radiale Glow-Textur für Lichtschächte, Laternen & Schatten-Magie.
 */
export function getSoftGlowTexture(): THREE.CanvasTexture {
  if (cachedGlowTexture) return cachedGlowTexture;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.28, 'rgba(255,244,210,0.65)');
  grad.addColorStop(0.62, 'rgba(255,210,140,0.18)');
  grad.addColorStop(1, 'rgba(255,180,100,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedGlowTexture = tex;
  return tex;
}

/**
 * Animierte Lagerfeuer-/Kamin-Flammentextur (geteilt zwischen Welt & Cutscenes).
 */
export function createCampfireFlameTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 256);

  const outer = ctx.createRadialGradient(64, 188, 12, 64, 148, 112);
  outer.addColorStop(0.0, 'rgba(255, 195, 70, 0.92)');
  outer.addColorStop(0.45, 'rgba(255, 92, 18, 0.65)');
  outer.addColorStop(0.78, 'rgba(180, 36, 8, 0.18)');
  outer.addColorStop(1.0, 'rgba(120, 16, 0, 0.0)');
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, 128, 256);

  const drawTongue = (xBase: number, wBase: number, tipX: number, tipY: number, col0: string, col1: string, alpha: number) => {
    const g = ctx.createLinearGradient(xBase, 244, tipX, tipY);
    g.addColorStop(0.0, col0);
    g.addColorStop(0.55, col1);
    g.addColorStop(1.0, 'rgba(255, 70, 0, 0.0)');
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(xBase - wBase, 244);
    ctx.bezierCurveTo(xBase - wBase * 1.15, 175, tipX - wBase * 0.45, (244 + tipY) * 0.42, tipX, tipY);
    ctx.bezierCurveTo(tipX + wBase * 0.48, (244 + tipY) * 0.45, xBase + wBase * 1.1, 178, xBase + wBase, 244);
    ctx.quadraticCurveTo(xBase, 256, xBase - wBase, 244);
    ctx.fill();
    ctx.restore();
  };

  drawTongue(64, 42, 60, 26, 'rgba(255, 120, 20, 0.95)', 'rgba(255, 58, 10, 0.82)', 0.95);
  drawTongue(44, 24, 28, 88, 'rgba(255, 150, 35, 0.85)', 'rgba(255, 75, 12, 0.55)', 0.85);
  drawTongue(84, 24, 98, 96, 'rgba(255, 145, 30, 0.85)', 'rgba(255, 70, 10, 0.55)', 0.85);
  drawTongue(64, 26, 66, 78, 'rgba(255, 250, 200, 1.0)', 'rgba(255, 198, 70, 0.88)', 0.96);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Wiederverwendbare AAA-Anime-Cel-Shading Material-Factory (Wuthering-Waves-Style):
 * - 5-stufiges Cel-Ramp + weiche Schattierung
 * - Tangent-Space Normal-Map & Roughness-Glanz-Modulation
 * - Deutliches Kanten-Rim-Light + gerichteter Gegenlicht-Lift an Silhouetten
 * - Optionaler feucht-reflektierender Boden-Shader (wetReflectivity) für Plätze, Straßen & Boss-Arena
 */
export function createAnimeToonMaterial(options: AnimeToonOptions = {}): THREE.MeshToonMaterial {
  const {
    color = 0xffffff,
    map = null,
    normalMap = null,
    normalScale = 0.88,
    bumpMap = null,
    bumpScale = 0.05,
    roughnessMap = null,
    roughness = 0.72,
    wetReflectivity = 0.0,
    emissive = 0x000000,
    emissiveIntensity = 1.0,
    rimColor = 0xffe2ad,
    rimStrength = 0.42,
    rimPower = 2.8,
    rimThreshold = 0.28,
    side = THREE.FrontSide,
    transparent = false,
    opacity = 1.0,
    alphaTest = 0,
    depthWrite = true,
    polygonOffset = false,
    polygonOffsetFactor = -1,
    polygonOffsetUnits = -1,
  } = options;

  const mat = new THREE.MeshToonMaterial({
    color,
    map: map ?? undefined,
    normalMap: normalMap ?? undefined,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    bumpMap: normalMap ? undefined : bumpMap ?? undefined,
    bumpScale,
    emissive,
    emissiveIntensity,
    gradientMap: getAnimeToonGradientMap(),
    side,
    transparent,
    opacity,
    alphaTest,
    depthWrite,
    polygonOffset,
    polygonOffsetFactor,
    polygonOffsetUnits,
  });

  const rimColorVec = new THREE.Color(rimColor);

  mat.userData.animeUniforms = {
    uRimColor: { value: rimColorVec },
    uRimStrength: { value: rimStrength },
    uRimPower: { value: rimPower },
    uRimThreshold: { value: rimThreshold },
    uRoughness: { value: roughness },
    uRoughnessMap: { value: roughnessMap ?? getWhiteTexture() },
    uWetReflect: { value: wetReflectivity },
    uSkyReflectColor: { value: new THREE.Color(0xe8a57a) },
    uSunDir: { value: new THREE.Vector3(-120, 74, -85).normalize() },
  };

  mat.customProgramCacheKey = () => 'anime-cel-rim-wet-v5';

  mat.onBeforeCompile = (shader) => {
    const u = mat.userData.animeUniforms;
    shader.uniforms.uRimColor = u.uRimColor;
    shader.uniforms.uRimStrength = u.uRimStrength;
    shader.uniforms.uRimPower = u.uRimPower;
    shader.uniforms.uRimThreshold = u.uRimThreshold;
    shader.uniforms.uGlobalRimScale = globalRimScaleUniform;
    shader.uniforms.uGlobalRimTint = globalRimTintUniform;
    shader.uniforms.uRoughness = u.uRoughness;
    shader.uniforms.uRoughnessMap = u.uRoughnessMap;
    shader.uniforms.uWetReflect = u.uWetReflect;
    shader.uniforms.uSkyReflectColor = u.uSkyReflectColor;
    shader.uniforms.uSunDir = u.uSunDir;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `
      #include <common>
      varying vec3 vAnimeWorldPos;
      varying vec3 vAnimeViewUp;
      `
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `
      vec4 animeWp = vec4( transformed, 1.0 );
      #ifdef USE_BATCHING
        animeWp = batchingMatrix * animeWp;
      #endif
      #ifdef USE_INSTANCING
        animeWp = instanceMatrix * animeWp;
      #endif
      vAnimeWorldPos = ( modelMatrix * animeWp ).xyz;
      vAnimeViewUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz + vec3( 0.0, 1e-5, 0.0 ) );
      #include <project_vertex>
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <gradientmap_pars_fragment>',
      `
      #ifdef USE_GRADIENTMAP
        uniform sampler2D gradientMap;
      #endif
      uniform vec3 uRimColor;
      uniform float uRimStrength;
      uniform float uRimPower;
      uniform float uRimThreshold;
      uniform float uGlobalRimScale;
      uniform vec3 uGlobalRimTint;
      uniform float uRoughness;
      uniform sampler2D uRoughnessMap;
      uniform float uWetReflect;
      uniform vec3 uSkyReflectColor;
      uniform vec3 uSunDir;
      varying vec3 vAnimeWorldPos;
      varying vec3 vAnimeViewUp;

      vec3 getGradientIrradiance( vec3 normal, vec3 lightDirection ) {
        float dotNL = dot( normal, lightDirection );
        vec2 coord = vec2( clamp( dotNL * 0.5 + 0.5, 0.01, 0.99 ), 0.5 );
        #ifdef USE_GRADIENTMAP
          return texture2D( gradientMap, coord ).rgb;
        #else
          vec2 fw = fwidth( coord ) * 0.5;
          return mix( vec3( 0.7 ), vec3( 1.0 ), smoothstep( 0.7 - fw.x, 0.7 + fw.x, coord.x ) );
        #endif
      }
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
      `
      vec3 rimViewDir = normalize( vViewPosition + vec3( 0.0, 0.0, 1e-5 ) );
      vec3 rimNormal = normalize( normal + vec3( 0.0, 0.0, 1e-5 ) );
      float rimNdotV = clamp( 1.0 - max( dot( rimNormal, rimViewDir ), 0.0 ), 0.0001, 1.0 );
      float roughSample = 1.0;
      #ifdef USE_MAP
        roughSample = texture2D( uRoughnessMap, vMapUv ).r;
      #endif
      float effRough = clamp( uRoughness * roughSample, 0.12, 1.0 );

      float wetMask = 0.0;
      if ( uWetReflect > 0.01 ) {
        float upSlope = smoothstep( 0.65, 0.92, dot( rimNormal, normalize( vAnimeViewUp ) ) );
        float puddleNoise = sin( vAnimeWorldPos.x * 0.24 ) * cos( vAnimeWorldPos.z * 0.22 ) * 0.5
                          + sin( ( vAnimeWorldPos.x + vAnimeWorldPos.z ) * 0.13 ) * 0.5;
        wetMask = smoothstep( -0.15, 0.65, puddleNoise ) * upSlope;
        effRough = mix( effRough, 0.14, wetMask * uWetReflect );
      }
      float smoothness = 1.0 - effRough;

      // Wuthering Waves Silhouette Rim-Light + oberer/gegenlichtiger Glanzakzent
      float rimPowVal = pow( rimNdotV, max( 0.5, uRimPower ) );
      float rimBand = smoothstep( uRimThreshold, uRimThreshold + 0.28, rimPowVal );
      float rimCore = smoothstep( uRimThreshold + 0.18, min( 0.99, uRimThreshold + 0.52 ), rimPowVal );
      vec3 rimLight = uRimColor * uGlobalRimTint * ( rimBand * 0.85 + rimCore * 0.45 ) * uRimStrength * uGlobalRimScale * ( 0.72 + 0.58 * smoothness );

      vec3 viewSunDir = normalize( ( viewMatrix * vec4( uSunDir, 0.0 ) ).xyz + vec3( 0.0, 0.0, 1e-5 ) );
      vec3 halfDir = normalize( viewSunDir + rimViewDir );
      float specDot = clamp( dot( rimNormal, halfDir ), 0.0001, 1.0 );
      float specBand = smoothstep( 0.82, 0.94, pow( specDot, mix( 8.0, 38.0, smoothness ) ) );
      vec3 specHighlight = vec3( 1.0, 0.95, 0.84 ) * specBand * smoothness * ( 0.26 + wetMask * uWetReflect * 0.72 );

      vec3 baseLit = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
      if ( uWetReflect > 0.01 ) {
        float wetFresnel = pow( rimNdotV, 2.4 );
        baseLit = mix( baseLit, uSkyReflectColor, wetFresnel * wetMask * uWetReflect * 0.42 );
      }

      vec3 outgoingLight = max( baseLit + rimLight + specHighlight, vec3( 0.0 ) );
      `
    );
  };

  return mat;
}

export function createOutlineMaterial(color: THREE.ColorRepresentation = 0x1e1922): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    side: THREE.BackSide,
  });
}

/**
 * Volumetrische Lichtschächte (God-Rays) mit weichem Fresnel- & Vertikal-Auslauf
 * für das Begehbare Schloss-Innere, Marktplatz & den Sonnenuntergangs-Horizont.
 */
export function createGodRayMaterial(): {
  material: THREE.ShaderMaterial;
  timeUniform: { value: number };
} {
  const timeUniform = { value: 0 };
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uColor: { value: new THREE.Color(0xffd68e) },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vRayNormal;
      varying vec3 vRayViewDir;
      void main() {
        vUv = uv;
        vec4 localPos = vec4(position, 1.0);
        vec3 localNrm = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          localNrm = mat3(instanceMatrix) * localNrm;
        #endif
        vec4 mvPos = modelViewMatrix * localPos;
        vRayNormal = normalize(normalMatrix * localNrm + vec3(0.0, 0.0, 1e-5));
        vRayViewDir = normalize(-mvPos.xyz + vec3(0.0, 0.0, 1e-5));
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vRayNormal;
      varying vec3 vRayViewDir;

      void main() {
        float facing = clamp(abs(dot(normalize(vRayNormal), normalize(vRayViewDir))), 0.0001, 1.0);
        float edgeFade = pow(facing, 1.75);
        float vertFade = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.62, 1.0, vUv.y));
        float shimmer = 0.82 + 0.18 * sin(vUv.x * 18.0 + uTime * 1.15 + vUv.y * 5.0);
        float alpha = edgeFade * vertFade * shimmer * 0.16;
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
  return { material, timeUniform };
}

/**
 * Konfiguriert den WebGLRenderer für hohe Laptop-FPS + scharfes Hardware-MSAA.
 */
export function getQualityPixelRatio(quality: GraphicsQuality): number {
  if (quality === 'low') return 0.75;
  if (quality === 'medium') return 0.85;
  return 1.0;
}

export function createConfiguredRenderer(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  quality: GraphicsQuality = 'medium'
): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(getQualityPixelRatio(quality));
  renderer.setSize(width, height, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  const useShadows = quality !== 'low';
  renderer.shadowMap.enabled = useShadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = useShadows;
  renderer.shadowMap.needsUpdate = useShadows;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  return renderer;
}

export function applyGraphicsQualityPreset(
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  skyRig: SkyAndLightingRig,
  width: number,
  height: number,
  quality: GraphicsQuality
): void {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);

  renderer.setPixelRatio(getQualityPixelRatio(quality));
  renderer.setSize(safeW, safeH, false);

  camera.near = 0.5;
  camera.far = 1400;
  camera.aspect = safeW / safeH;
  camera.updateProjectionMatrix();

  skyRig.fog.density = quality === 'low' ? 0.00108 : quality === 'high' ? 0.00072 : 0.00085;

  const sun = skyRig.sunLight;
  const useShadows = quality !== 'low';
  renderer.shadowMap.enabled = useShadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = useShadows;
  renderer.shadowMap.needsUpdate = useShadows;
  sun.castShadow = useShadows;
  if (useShadows) {
    const mapSize = quality === 'high' ? 2048 : 1024;
    if (sun.shadow.mapSize.x !== mapSize || sun.shadow.mapSize.y !== mapSize) {
      sun.shadow.mapSize.set(mapSize, mapSize);
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
    }
    const frustum = 26;
    sun.shadow.camera.left = -frustum;
    sun.shadow.camera.right = frustum;
    sun.shadow.camera.top = frustum;
    sun.shadow.camera.bottom = -frustum;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 180;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 2.8;
    sun.shadow.camera.updateProjectionMatrix();
  } else if (sun.shadow.map) {
    sun.shadow.map.dispose();
    sun.shadow.map = null;
  }
}

export function handleViewportResize(
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  quality: GraphicsQuality
): void {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  camera.aspect = safeW / safeH;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(getQualityPixelRatio(quality));
  renderer.setSize(safeW, safeH, false);
}

/**
 * Wuthering Waves / Feuerkönigreich Abendhimmel + atmosphärischer Tiefennebel (`FogExp2`).
 * Sky-Dome Radius 1150 (< camera.far 1400) folgt der Kamera ohne Clipping!
 */
export function setupLightingAndSky(scene: THREE.Scene, renderer?: THREE.WebGLRenderer): SkyAndLightingRig {
  const fog = new THREE.FogExp2(0x1b1224, 0.00085);
  scene.fog = fog;
  scene.background = new THREE.Color(0x1b1224);

  const envRig = renderer ? createMoodEnvironmentMaps(renderer) : null;
  let activeEnvKey: EnvBucketKey | null = null;

  // Warmes goldenes Nachmittags-/Abendlicht aus West-Nordwest mit PCFSoftShadowMap-Frustum
  const sunOffset = new THREE.Vector3(-42, 48, -32);
  const sunDirection = sunOffset.clone().normalize();
  const sunLight = new THREE.DirectionalLight(0xffcf90, 2.55);
  sunLight.position.copy(sunOffset);
  sunLight.castShadow = false;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.035;
  sunLight.shadow.radius = 2.8;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Leichtgewichtiges AmbientLight als einzige Umgebungslichtquelle (max. 2 Lichtquellen in der Szene!)
  const ambientLight = new THREE.AmbientLight(0xd8b4a0, 1.05);
  scene.add(ambientLight);

  const skyUniforms = {
    uTopColor: { value: new THREE.Color(0x1a203e) },
    uMidColor: { value: new THREE.Color(0x733f5a) },
    uHorizonColor: { value: new THREE.Color(0xf69a4a) },
    uHorizonGlow: { value: new THREE.Color(0xffd684) },
    uNadirColor: { value: new THREE.Color(0x1b1224) },
    uSunColor: { value: new THREE.Color(0xffe2a2) },
    uSunDir: { value: sunDirection.clone().normalize() },
    uTime: { value: 0 },
  };

  // Radius 1150 (< camera.far 1400) wandert stets mit camera.position mit!
  const skyGeo = new THREE.SphereGeometry(1150, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vLocalDir;
      void main() {
        vLocalDir = normalize(position);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uHorizonGlow;
      uniform vec3 uNadirColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform float uTime;

      varying vec3 vLocalDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float value = 0.0;
        float amp = 0.52;
        for (int i = 0; i < 3; i++) {
          value += amp * noise(p);
          p = p * 2.04 + vec2(13.7, 7.3);
          amp *= 0.5;
        }
        return value;
      }

      void main() {
        vec3 dir = normalize(vLocalDir + vec3(0.0, 0.0, 1e-5));
        float y = dir.y;
        float h = clamp(y, 0.0, 1.0);

        vec3 sky = mix(uHorizonGlow, uHorizonColor, smoothstep(0.0, 0.14, h));
        sky = mix(sky, uMidColor, smoothstep(0.09, 0.36, h));
        sky = mix(sky, uTopColor, smoothstep(0.30, 0.85, h));

        if (y < 0.0) {
          sky = mix(uHorizonColor * 0.65, uNadirColor, smoothstep(0.0, -0.22, y));
        }

        vec3 sDir = normalize(uSunDir);
        float sunDot = clamp(dot(dir, sDir), 0.0001, 1.0);
        sky += uHorizonGlow * pow(sunDot, 4.0) * 0.38 * (1.0 - smoothstep(0.25, 0.72, h));
        sky += uSunColor * pow(sunDot, 16.0) * 0.45;
        sky += vec3(1.0, 0.96, 0.85) * smoothstep(0.996, 0.9994, sunDot) * 0.98;

        if (y > 0.06) {
          vec2 cloudUV = dir.xz / (y + 0.28) * 1.15;
          cloudUV += vec2(uTime * 0.0045, uTime * 0.0018);
          float n1 = fbm(cloudUV);
          float n2 = fbm(cloudUV * 2.15 - vec2(uTime * 0.0024, 0.0));
          float cloudShape = n1 * 0.7 + n2 * 0.3;
          float cloudMask = smoothstep(0.51, 0.74, cloudShape);
          float heightFade = smoothstep(0.06, 0.24, y) * (1.0 - smoothstep(0.72, 0.98, y) * 0.38);
          float alpha = cloudMask * heightFade * 0.78;

          vec3 cloudGold = vec3(1.0, 0.78, 0.48);
          vec3 cloudRose = vec3(0.68, 0.39, 0.46);
          vec3 cloudDusk = vec3(0.29, 0.25, 0.38);
          float lit = smoothstep(0.45, 0.82, n1 * 0.72 + sunDot * 0.42);
          vec3 cloudCol = mix(cloudDusk, mix(cloudRose, cloudGold, lit), smoothstep(0.25, 0.85, lit + sunDot * 0.3));
          sky = mix(sky, cloudCol, alpha);
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = true;
  skyMesh.renderOrder = -100;
  scene.add(skyMesh);

  const MOOD_PRESETS: Record<
    AtmosphereMood,
    {
      top: number;
      mid: number;
      horizon: number;
      glow: number;
      nadir: number;
      sunCol: number;
      sunLightCol: number;
      sunInt: number;
      hemiSky: number;
      hemiGround: number;
      hemiInt: number;
      fogCol: number;
      fogDens: number;
    }
  > = {
    city: {
      top: 0x1a203e,
      mid: 0x733f5a,
      horizon: 0xf69a4a,
      glow: 0xffd684,
      nadir: 0x1b1224,
      sunCol: 0xffe2a2,
      sunLightCol: 0xffcf90,
      sunInt: 2.65,
      hemiSky: 0xebb096,
      hemiGround: 0x3b2c44,
      hemiInt: 1.2,
      fogCol: 0x1b1224,
      fogDens: 0.00085,
    },
    title: {
      top: 0x12152b,
      mid: 0x452c4b,
      horizon: 0xc96c45,
      glow: 0xffb366,
      nadir: 0x120d1a,
      sunCol: 0xffc67d,
      sunLightCol: 0xffb878,
      sunInt: 1.85,
      hemiSky: 0x9c7b96,
      hemiGround: 0x251a2e,
      hemiInt: 0.95,
      fogCol: 0x191224,
      fogDens: 0.0019,
    },
    daylight: {
      top: 0x3576d1,
      mid: 0x7cb8f4,
      horizon: 0xd9ecff,
      glow: 0xfff5d4,
      nadir: 0x455f45,
      sunCol: 0xfff4d6,
      sunLightCol: 0xfff3d8,
      sunInt: 2.8,
      hemiSky: 0xc6e4ff,
      hemiGround: 0x5b6b46,
      hemiInt: 1.35,
      fogCol: 0xb9d8ef,
      fogDens: 0.00045,
    },
    storm: {
      top: 0x060810,
      mid: 0x101524,
      horizon: 0x1f273b,
      glow: 0x35435e,
      nadir: 0x04050a,
      sunCol: 0x6f84ad,
      sunLightCol: 0x768cb8,
      sunInt: 0.42,
      hemiSky: 0x2c3650,
      hemiGround: 0x0e1018,
      hemiInt: 0.48,
      fogCol: 0x0b0f1a,
      fogDens: 0.0052,
    },
    village: {
      top: 0x1c2542,
      mid: 0x5d445d,
      horizon: 0xd98752,
      glow: 0xf2ba7e,
      nadir: 0x1a1522,
      sunCol: 0xffcfa0,
      sunLightCol: 0xffcb94,
      sunInt: 2.15,
      hemiSky: 0xd6a99a,
      hemiGround: 0x36343d,
      hemiInt: 1.05,
      fogCol: 0x221b2c,
      fogDens: 0.0015,
    },
    forest: {
      top: 0x0a0f1c,
      mid: 0x192534,
      horizon: 0x384652,
      glow: 0x52646d,
      nadir: 0x070a10,
      sunCol: 0x8fa4b8,
      sunLightCol: 0x8aa2ba,
      sunInt: 0.95,
      hemiSky: 0x4b6273,
      hemiGround: 0x141c1f,
      hemiInt: 0.72,
      fogCol: 0x172229,
      fogDens: 0.0076,
    },
    nightmare_calm: {
      top: 0x45698c,
      mid: 0x89a9c2,
      horizon: 0xd8d5c8,
      glow: 0xf4deb8,
      nadir: 0x2c362e,
      sunCol: 0xffe8bf,
      sunLightCol: 0xffe2b5,
      sunInt: 2.05,
      hemiSky: 0xc2d4de,
      hemiGround: 0x3b4434,
      hemiInt: 1.05,
      fogCol: 0xb7c4c9,
      fogDens: 0.021,
    },
    river_mist: {
      top: 0x091321,
      mid: 0x152538,
      horizon: 0x2e455c,
      glow: 0x4f6d85,
      nadir: 0x070d14,
      sunCol: 0x9ec4e6,
      sunLightCol: 0x8fb8de,
      sunInt: 0.72,
      hemiSky: 0x4e6c8a,
      hemiGround: 0x121b24,
      hemiInt: 0.68,
      fogCol: 0x1a2c3d,
      fogDens: 0.032,
    },
  };

  const baseState = {
    top: new THREE.Color(MOOD_PRESETS.city.top),
    mid: new THREE.Color(MOOD_PRESETS.city.mid),
    horizon: new THREE.Color(MOOD_PRESETS.city.horizon),
    glow: new THREE.Color(MOOD_PRESETS.city.glow),
    nadir: new THREE.Color(MOOD_PRESETS.city.nadir),
    sunCol: new THREE.Color(MOOD_PRESETS.city.sunCol),
    sunLightCol: new THREE.Color(MOOD_PRESETS.city.sunLightCol),
    sunInt: MOOD_PRESETS.city.sunInt,
    hemiSky: new THREE.Color(MOOD_PRESETS.city.hemiSky),
    hemiGround: new THREE.Color(MOOD_PRESETS.city.hemiGround),
    hemiInt: MOOD_PRESETS.city.hemiInt,
    fogCol: new THREE.Color(MOOD_PRESETS.city.fogCol),
    fogDens: MOOD_PRESETS.city.fogDens,
  };
  const tmpColor = new THREE.Color();
  const lightningTint = new THREE.Color(0xdbe8ff);
  const rimTintTarget = new THREE.Color(0xffffff);
  let curExposure = 1.12;
  let curEnvInt = 0.42;

  const getMoodLookDev = (mood: AtmosphereMood): { envKey: EnvBucketKey; envInt: number; exposure: number; rimScale: number; rimTint: number } => {
    switch (mood) {
      case 'storm':
        return { envKey: 'storm', envInt: 0.26, exposure: 0.96, rimScale: 0.14, rimTint: 0x5b6f8a };
      case 'river_mist':
        return { envKey: 'river_mist', envInt: 0.34, exposure: 1.0, rimScale: 0.3, rimTint: 0x7fa2bf };
      case 'forest':
        return { envKey: 'river_mist', envInt: 0.34, exposure: 1.04, rimScale: 0.42, rimTint: 0xa0b4c4 };
      case 'nightmare_calm':
        return { envKey: 'daylight', envInt: 0.42, exposure: 1.08, rimScale: 0.72, rimTint: 0xf4ead8 };
      case 'daylight':
        return { envKey: 'daylight', envInt: 0.46, exposure: 1.12, rimScale: 0.85, rimTint: 0xffffff };
      default:
        return { envKey: 'village', envInt: 0.42, exposure: 1.12, rimScale: 0.82, rimTint: 0xffffff };
    }
  };

  if (envRig) {
    scene.environment = envRig.maps.village;
    scene.environmentIntensity = curEnvInt;
    activeEnvKey = 'village';
  }

  return {
    sunLight,
    ambientLight,
    skyMesh,
    fog,
    updateSky: (time: number, cameraPos?: THREE.Vector3) => {
      skyUniforms.uTime.value = time;
      if (cameraPos) {
        skyMesh.position.copy(cameraPos);
        // Snap shadow frustum center to 0.5m grid to avoid shadow-edge shimmering during camera motion
        const sx = Math.round(cameraPos.x * 2) * 0.5;
        const sz = Math.round(cameraPos.z * 2) * 0.5;
        sunLight.target.position.set(sx, 0, sz);
        sunLight.position.set(sx + sunOffset.x, sunOffset.y, sz + sunOffset.z);
        sunLight.target.updateMatrixWorld();
      }
    },
    setAtmosphereMood: (mood: AtmosphereMood, dt: number, lightningFlash = 0) => {
      const target = MOOD_PRESETS[mood] ?? MOOD_PRESETS.city;
      const lookDev = getMoodLookDev(mood);
      const alpha = dt <= 0 || dt > 1 ? 1 : Math.min(1, dt * 2.2);

      baseState.top.lerp(tmpColor.setHex(target.top), alpha);
      baseState.mid.lerp(tmpColor.setHex(target.mid), alpha);
      baseState.horizon.lerp(tmpColor.setHex(target.horizon), alpha);
      baseState.glow.lerp(tmpColor.setHex(target.glow), alpha);
      baseState.nadir.lerp(tmpColor.setHex(target.nadir), alpha);
      baseState.sunCol.lerp(tmpColor.setHex(target.sunCol), alpha);
      baseState.sunLightCol.lerp(tmpColor.setHex(target.sunLightCol), alpha);
      baseState.hemiSky.lerp(tmpColor.setHex(target.hemiSky), alpha);
      baseState.hemiGround.lerp(tmpColor.setHex(target.hemiGround), alpha);
      baseState.fogCol.lerp(tmpColor.setHex(target.fogCol), alpha);
      baseState.sunInt += (target.sunInt - baseState.sunInt) * alpha;
      baseState.hemiInt += (target.hemiInt - baseState.hemiInt) * alpha;
      baseState.fogDens += (target.fogDens - baseState.fogDens) * alpha;

      curExposure += (lookDev.exposure - curExposure) * alpha;
      curEnvInt += (lookDev.envInt - curEnvInt) * alpha;
      globalRimScaleUniform.value += (lookDev.rimScale - globalRimScaleUniform.value) * alpha;
      globalRimTintUniform.value.lerp(rimTintTarget.setHex(lookDev.rimTint), alpha);

      const flash = Math.max(0, Math.min(0.8, lightningFlash));
      if (envRig && activeEnvKey !== lookDev.envKey) {
        scene.environment = envRig.maps[lookDev.envKey];
        activeEnvKey = lookDev.envKey;
      }
      if (envRig) {
        scene.environmentIntensity = curEnvInt + flash * 0.16;
      }
      if (renderer) {
        renderer.toneMappingExposure = curExposure + flash * 0.1;
      }

      skyUniforms.uTopColor.value.copy(baseState.top).lerp(lightningTint, flash * 0.14);
      skyUniforms.uMidColor.value.copy(baseState.mid).lerp(lightningTint, flash * 0.18);
      skyUniforms.uHorizonColor.value.copy(baseState.horizon).lerp(lightningTint, flash * 0.22);
      skyUniforms.uHorizonGlow.value.copy(baseState.glow).lerp(lightningTint, flash * 0.22);
      skyUniforms.uNadirColor.value.copy(baseState.nadir);
      skyUniforms.uSunColor.value.copy(baseState.sunCol);

      sunLight.color.copy(baseState.sunLightCol).lerp(lightningTint, flash * 0.45);
      sunLight.intensity = baseState.sunInt + flash * 1.0;
      ambientLight.color.copy(baseState.hemiSky).lerp(lightningTint, flash * 0.25);
      ambientLight.intensity = baseState.hemiInt * 0.9 + flash * 0.35;
      fog.color.copy(baseState.fogCol).lerp(lightningTint, flash * 0.18);
      fog.density = baseState.fogDens;
    },
    dispose: () => {
      envRig?.dispose();
    },
  };
}

/**
 * Animiertes, spiegelndes Wasser-Material für den Burggraben, Kanäle, Waldsee & Fluss
 * mit goldenen Abendhimmel-Spiegelungen, Sonnen-Glitzern und Ufer-Schaumrand.
 */
export function createCanalWaterMaterial(
  innerRadius: number,
  outerRadius: number
): { material: THREE.ShaderMaterial; timeUniform: { value: number } } {
  const timeUniform = { value: 0 };
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uInnerR: { value: innerRadius },
      uOuterR: { value: outerRadius },
      uDeepColor: { value: new THREE.Color(0x133349) },
      uShallowColor: { value: new THREE.Color(0x2c6c84) },
      uSkyReflectColor: { value: new THREE.Color(0xed9d6d) },
      uSunColor: { value: new THREE.Color(0xffd284) },
      uSunDir: { value: new THREE.Vector3(-120, 74, -85).normalize() },
    },
    transparent: true,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vWave;
      void main() {
        vec3 pos = position;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        float w = sin(wp.x * 0.28 + uTime * 1.85) * cos(wp.z * 0.26 - uTime * 1.45) * 0.08
                + sin((wp.x + wp.z) * 0.21 + uTime * 2.35) * 0.04;
        pos.y += w;
        vWave = w;
        vWorldPos = (modelMatrix * vec4(pos, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uInnerR;
      uniform float uOuterR;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyReflectColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;
      varying float vWave;
      void main() {
        float r = length(vWorldPos.xz);
        float edgeInner = 1.0 - smoothstep(uInnerR, uInnerR + 3.0, r);
        float edgeOuter = smoothstep(uOuterR - 3.0, uOuterR, r);
        float shore = clamp(edgeInner + edgeOuter, 0.0, 1.0);

        float nx = cos(vWorldPos.x * 0.72 + uTime * 2.1) * 0.08
                 + cos((vWorldPos.x - vWorldPos.z) * 1.15 - uTime * 2.6) * 0.05;
        float nz = -sin(vWorldPos.z * 0.70 - uTime * 1.7) * 0.08
                 - cos((vWorldPos.x - vWorldPos.z) * 1.15 - uTime * 2.6) * 0.05;
        vec3 nrm = normalize(vec3(nx, 1.0, nz));

        vec3 viewDir = normalize(cameraPosition - vWorldPos + vec3(0.0, 0.0, 1e-5));
        float fresnel = pow(clamp(1.0 - max(dot(nrm, viewDir), 0.0), 0.0001, 1.0), 2.75);

        vec3 halfVec = normalize(uSunDir + viewDir);
        float specDot = clamp(dot(nrm, halfVec), 0.0001, 1.0);
        float sunSpec = smoothstep(0.90, 0.992, specDot) * 0.92 + pow(specDot, 40.0) * 0.65;

        float ripple1 = sin(vWorldPos.x * 0.85 + uTime * 2.1) * cos(vWorldPos.z * 0.80 - uTime * 1.65);
        float ripple2 = sin((vWorldPos.x - vWorldPos.z) * 1.35 - uTime * 2.75);
        float glint = smoothstep(0.60, 0.95, ripple1 * 0.55 + ripple2 * 0.45 + vWave * 2.5);

        vec3 waterCol = mix(uDeepColor, uShallowColor, shore * 0.55 + clamp(vWave * 3.0 + 0.30, 0.0, 0.40));
        waterCol = mix(waterCol, uSkyReflectColor, fresnel * 0.56);
        waterCol += uSunColor * (sunSpec + glint * 0.42);

        float foamLine = smoothstep(0.45, 0.88, shore + sin(r * 2.4 - uTime * 2.3) * 0.12);
        waterCol = mix(waterCol, vec3(0.96, 0.89, 0.82), foamLine * 0.45);

        gl_FragColor = vec4(waterCol, 0.92);
      }
    `,
  });
  return { material, timeUniform };
}

/**
 * Tiefes, leicht transparentes Flusswasser für den Fluss-Flashback:
 * - Zwei gegeneinander laufende Wellen-/Normal-Layer
 * - Fresnel-Himmelsreflexion (IBL-abgestimmt, kein schwerer Planar-Reflector nötig!)
 * - Welt-X-basierter weicher Ufer-Alpha-Übergang (behebt den alten r=length(xz)-Bug & Z-Fighting!)
 */
export function createRiverWaterMaterial(
  riverCenterX: number,
  shoreRightX: number,
  shoreLeftX: number
): { material: THREE.ShaderMaterial; timeUniform: { value: number } } {
  const timeUniform = { value: 0 };
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uCenterX: { value: riverCenterX },
      uShoreRightX: { value: shoreRightX },
      uShoreLeftX: { value: shoreLeftX },
      uDeepColor: { value: new THREE.Color(0x06131c) },
      uShallowColor: { value: new THREE.Color(0x133040) },
      uSkyReflectColor: { value: new THREE.Color(0x4b6d8a) },
      uMoonColor: { value: new THREE.Color(0xa9cef0) },
      uMoonDir: { value: new THREE.Vector3(-0.35, 0.52, -0.78).normalize() },
    },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.DoubleSide,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vWave;
      void main() {
        vec3 pos = position;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        float w1 = sin(wp.z * 0.55 - uTime * 1.9 + wp.x * 0.25) * 0.032;
        float w2 = cos(wp.z * 0.88 - uTime * 2.4 - wp.x * 0.62) * 0.018;
        pos.y += w1 + w2;
        vWave = w1 + w2;
        vWorldPos = (modelMatrix * vec4(pos, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uCenterX;
      uniform float uShoreRightX;
      uniform float uShoreLeftX;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyReflectColor;
      uniform vec3 uMoonColor;
      uniform vec3 uMoonDir;
      varying vec3 vWorldPos;
      varying float vWave;
      void main() {
        // Two counter-flowing procedural normal layers (zero tiling stripes!)
        float wx = vWorldPos.x - uCenterX;
        float wz = vWorldPos.z;
        float d1x = cos(wx * 1.45 + wz * 0.65 - uTime * 1.55) * 0.065;
        float d1z = sin(wz * 1.25 - wx * 0.45 - uTime * 2.15) * 0.075;
        float d2x = -sin(wx * 2.6 - wz * 1.15 + uTime * 1.18) * 0.038;
        float d2z = cos(wz * 2.3 + wx * 1.4 - uTime * 1.72) * 0.044;
        vec3 nrm = normalize(vec3(d1x + d2x, 1.0, d1z + d2z));

        vec3 viewDir = normalize(cameraPosition - vWorldPos + vec3(0.0, 0.0, 1e-5));
        float fresnel = pow(clamp(1.0 - max(dot(nrm, viewDir), 0.0), 0.0001, 1.0), 3.1);

        // Soft moonlight sparkle along ripples
        vec3 halfVec = normalize(uMoonDir + viewDir);
        float specDot = clamp(dot(nrm, halfVec), 0.0001, 1.0);
        float moonSpec = pow(specDot, 48.0) * 0.85 + smoothstep(0.955, 0.996, specDot) * 0.55;

        // Distance from both banks -> smooth shallow depth & feathered shoreline alpha (ZERO Z-fighting!)
        float distRight = uShoreRightX - vWorldPos.x;
        float distLeft = vWorldPos.x - uShoreLeftX;
        float bankDist = min(distRight, distLeft);
        float shallowMask = 1.0 - smoothstep(0.2, 3.2, bankDist);
        float edgeAlpha = smoothstep(0.0, 1.25, bankDist);

        // Subtle organic foam ribbon strictly right at shoreline edge
        float foamNoise = sin(wz * 1.9 + uTime * 1.6) * 0.5 + cos(wz * 3.4 - uTime * 1.1) * 0.5;
        float foam = (1.0 - smoothstep(0.08, 0.72 + foamNoise * 0.22, bankDist)) * smoothstep(-0.05, 0.22, bankDist);

        vec3 col = mix(uDeepColor, uShallowColor, shallowMask * 0.65 + clamp(vWave * 4.5 + 0.18, 0.0, 0.28));
        col = mix(col, uSkyReflectColor, fresnel * 0.68);
        col += uMoonColor * moonSpec * (0.45 + 0.55 * fresnel);
        col = mix(col, vec3(0.72, 0.82, 0.90), foam * 0.36);

        float alpha = edgeAlpha * mix(0.68, 0.92, clamp(1.0 - shallowMask * 0.5 + fresnel * 0.45, 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  return { material, timeUniform };
}

/**
 * Leuchtende gotische Buntglas-Rosette (512x512) für die zentrale Kathedrale!
 */
export function createRoseWindowTexture(): THREE.CanvasTexture {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const cx = s / 2;
  const cy = s / 2;

  ctx.fillStyle = '#1b1724';
  ctx.fillRect(0, 0, s, s);

  const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, 236);
  grad.addColorStop(0, '#fff7cf');
  grad.addColorStop(0.24, '#f5b83d');
  grad.addColorStop(0.55, '#c9384a');
  grad.addColorStop(0.82, '#2d5fb8');
  grad.addColorStop(1, '#1b1724');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 238, 0, Math.PI * 2);
  ctx.fill();

  // 12 gotische Maßwerk-Blütenblätter
  const petals = 12;
  for (let i = 0; i < petals; i++) {
    const ang = (i / petals) * Math.PI * 2;
    const x1 = cx + Math.cos(ang) * 162;
    const y1 = cy + Math.sin(ang) * 162;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 224, 122, 0.85)' : 'rgba(116, 198, 255, 0.78)';
    ctx.beginPath();
    ctx.arc(x1, y1, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1f1a24';
    ctx.lineWidth = 7;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang) * 234, cy + Math.sin(ang) * 234);
    ctx.stroke();
  }

  for (const r of [64, 128, 206, 234]) {
    ctx.strokeStyle = r === 234 ? '#d9b153' : '#1f1a24';
    ctx.lineWidth = r === 234 ? 14 : 8;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = '#fff5cc';
  ctx.beginPath();
  ctx.arc(cx, cy, 44, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Prozedurale 512x512 Welt-Texturen inkl. Tangent-Space Normal- & Roughness-Maps
// ---------------------------------------------------------------------------

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
  clampEdge = false
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  if (!clampEdge) tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Konvertiert eine Graustufen-Heightmap per Sobel-Filter in eine echte Tangent-Space Normal-Map.
 */
function heightCanvasToNormalCanvas(heightCanvas: HTMLCanvasElement, strength = 2.6): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const srcData = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return srcData[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;

      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
      const idx = (y * w + x) * 4;
      dst[idx] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round(((-dy * invLen) * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round(((dz * invLen) * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

function buildBundle(
  colorCanvas: HTMLCanvasElement,
  heightCanvas: HTMLCanvasElement,
  roughCanvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  normalStrength = 2.4,
  clampEdge = false
): PBRTextureBundle {
  const normalCanvas = heightCanvasToNormalCanvas(heightCanvas, normalStrength);
  return {
    map: finalizeTexture(colorCanvas, repeatX, repeatY, true, clampEdge),
    normalMap: finalizeTexture(normalCanvas, repeatX, repeatY, false, clampEdge),
    roughnessMap: finalizeTexture(roughCanvas, repeatX, repeatY, false, clampEdge),
  };
}

function createStoneBundle(
  seed: number,
  baseHex: string,
  mortarHex: string,
  rows: number,
  cols: number,
  repeatX: number,
  repeatY: number,
  mossyBottom = false
): PBRTextureBundle {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const h = document.createElement('canvas');
  h.width = size;
  h.height = size;
  const hCtx = h.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rCtx = r.getContext('2d')!;

  const rand = seededRandom(seed);

  ctx.fillStyle = mortarHex;
  ctx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#1e1e1e';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#e8e8e8';
  rCtx.fillRect(0, 0, size, size);

  const baseColor = new THREE.Color(baseHex);
  const tileH = size / rows;
  const tileW = size / cols;
  const gap = Math.max(4, Math.floor(size * 0.011));

  for (let row = 0; row < rows; row++) {
    const offset = (row % 2) * (tileW * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * tileW + offset;
      const y = row * tileH;
      const shade = (rand() - 0.5) * 0.14;
      const warm = (rand() - 0.5) * 0.035;
      const colVar = baseColor.clone().offsetHSL(warm, (rand() - 0.5) * 0.05, shade);

      ctx.fillStyle = `#${colVar.getHexString()}`;
      ctx.beginPath();
      ctx.roundRect(x + gap, y + gap, tileW - gap * 2, tileH - gap * 2, 6);
      ctx.fill();

      // Abgeschrägte obere Lichtkante + untere Schattenkante pro Stein
      ctx.strokeStyle = 'rgba(255, 248, 232, 0.22)';
      ctx.lineWidth = 2;
      ctx.stroke();

      const hv = Math.floor(170 + rand() * 62);
      hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
      hCtx.beginPath();
      hCtx.roundRect(x + gap, y + gap, tileW - gap * 2, tileH - gap * 2, 6);
      hCtx.fill();

      const rv = Math.floor(150 + rand() * 70);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.beginPath();
      rCtx.roundRect(x + gap, y + gap, tileW - gap * 2, tileH - gap * 2, 6);
      rCtx.fill();

      // Feine Risse & Steinkörnung
      for (let i = 0; i < 26; i++) {
        const sx = x + gap + rand() * (tileW - gap * 2);
        const sy = y + gap + rand() * (tileH - gap * 2);
        const sr = 1.2 + rand() * 4.2;
        ctx.fillStyle = rand() > 0.48 ? 'rgba(255,252,240,0.07)' : 'rgba(30,34,44,0.10)';
        ctx.fillRect(sx, sy, sr, sr);
        hCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.22)';
        hCtx.fillRect(sx, sy, sr, sr);
      }
    }
  }

  // Moos- & Erdschmutz-Verlauf am unteren Sockel (für Burgmauern & Hausfundamente)
  if (mossyBottom) {
    const dirtGrad = ctx.createLinearGradient(0, size * 0.62, 0, size);
    dirtGrad.addColorStop(0, 'rgba(60, 74, 44, 0.0)');
    dirtGrad.addColorStop(0.58, 'rgba(72, 92, 48, 0.42)');
    dirtGrad.addColorStop(1, 'rgba(54, 64, 38, 0.78)');
    ctx.fillStyle = dirtGrad;
    ctx.fillRect(0, size * 0.62, size, size * 0.38);

    // Organische Moos-Tupfer am unteren Rand
    for (let i = 0; i < 160; i++) {
      const mx = rand() * size;
      const my = size * (0.72 + rand() * 0.28);
      const mr = 4 + rand() * 14;
      ctx.fillStyle = rand() > 0.4 ? 'rgba(84, 118, 54, 0.32)' : 'rgba(58, 72, 42, 0.35)';
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
      rCtx.fillStyle = 'rgba(235, 235, 235, 0.45)';
      rCtx.beginPath();
      rCtx.arc(mx, my, mr, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  return buildBundle(c, h, r, repeatX, repeatY, 2.6, mossyBottom);
}

function createPlasterBundle(plasterHex: string, seed: number): PBRTextureBundle {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const h = document.createElement('canvas');
  h.width = size;
  h.height = size;
  const hCtx = h.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rCtx = r.getContext('2d')!;

  const rand = seededRandom(seed);
  ctx.fillStyle = plasterHex;
  ctx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#909090';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#dcdcdc';
  rCtx.fillRect(0, 0, size, size);

  // Handverputzte Kellen-Struktur & feine Altersflecken
  for (let i = 0; i < 1200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 6 + rand() * 24;
    const hh = 4 + rand() * 14;
    ctx.fillStyle = rand() > 0.48 ? 'rgba(255,250,238,0.11)' : 'rgba(128,108,84,0.08)';
    ctx.fillRect(x, y, w, hh);
    hCtx.fillStyle = rand() > 0.5 ? 'rgba(185,185,185,0.15)' : 'rgba(95,95,95,0.15)';
    hCtx.fillRect(x, y, w, hh);
  }

  // Leichter Regen- & Schmutzschatten oben unter dem Dachüberstand und unten
  const topShadow = ctx.createLinearGradient(0, 0, 0, size * 0.2);
  topShadow.addColorStop(0, 'rgba(66, 52, 38, 0.24)');
  topShadow.addColorStop(1, 'rgba(66, 52, 38, 0)');
  ctx.fillStyle = topShadow;
  ctx.fillRect(0, 0, size, size * 0.2);

  return buildBundle(c, h, r, 1, 1, 1.8);
}

function createRoofTileBundle(seed: number): PBRTextureBundle {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const h = document.createElement('canvas');
  h.width = size;
  h.height = size;
  const hCtx = h.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rCtx = r.getContext('2d')!;

  const rand = seededRandom(seed);
  ctx.fillStyle = '#6c241b';
  ctx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#242424';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#cfcfcf';
  rCtx.fillRect(0, 0, size, size);

  const rows = 10;
  const cols = 10;
  const tileH = size / rows;
  const tileW = size / cols;
  const base = new THREE.Color('#b6422f');

  for (let row = 0; row < rows; row++) {
    const offset = (row % 2) * (tileW * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * tileW + offset;
      const y = row * tileH;
      const cVar = base.clone().offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.13);

      ctx.fillStyle = `#${cVar.getHexString()}`;
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 2, tileW - 4, tileH - 3, [4, 4, 15, 15]);
      ctx.fill();

      // Ziegel-Rille & Schattenkante
      ctx.fillStyle = 'rgba(255, 224, 192, 0.14)';
      ctx.fillRect(x + 6, y + 4, tileW * 0.3, tileH - 12);
      ctx.fillStyle = 'rgba(38, 12, 10, 0.36)';
      ctx.fillRect(x + 3, y + tileH - 7, tileW - 6, 6);

      // Gelegentliche leichte Flechten-/Moos-Sprenkel
      if (rand() < 0.16) {
        ctx.fillStyle = 'rgba(92, 122, 62, 0.38)';
        ctx.beginPath();
        ctx.arc(x + tileW * 0.5, y + tileH * 0.65, 5 + rand() * 6, 0, Math.PI * 2);
        ctx.fill();
      }

      const hv = Math.floor(175 + rand() * 58);
      hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
      hCtx.beginPath();
      hCtx.roundRect(x + 2, y + 2, tileW - 4, tileH - 4, [4, 4, 15, 15]);
      hCtx.fill();

      const rv = Math.floor(145 + rand() * 65);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(x + 2, y + 2, tileW - 4, tileH - 4);
    }
  }

  return buildBundle(c, h, r, 2.5, 2.5, 2.9);
}

function createWoodBundle(baseHex: string, seed: number, repeatX = 1, repeatY = 1): PBRTextureBundle {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const h = document.createElement('canvas');
  h.width = size;
  h.height = size;
  const hCtx = h.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rCtx = r.getContext('2d')!;

  const rand = seededRandom(seed);
  const base = new THREE.Color(baseHex);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#8a8a8a';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#c8c8c8';
  rCtx.fillRect(0, 0, size, size);

  const planks = 6;
  const pw = size / planks;
  for (let i = 0; i < planks; i++) {
    const col = base.clone().offsetHSL((rand() - 0.5) * 0.015, 0, (rand() - 0.5) * 0.12);
    ctx.fillStyle = `#${col.getHexString()}`;
    ctx.fillRect(i * pw + 3, 0, pw - 6, size);

    // Dunkle Plankenfuge
    ctx.fillStyle = 'rgba(22, 12, 6, 0.72)';
    ctx.fillRect(i * pw, 0, 4, size);
    hCtx.fillStyle = '#202020';
    hCtx.fillRect(i * pw, 0, 4, size);

    // Holzmaserung
    for (let g = 0; g < 46; g++) {
      const gx = i * pw + 5 + rand() * (pw - 10);
      ctx.strokeStyle = rand() > 0.5 ? 'rgba(255,225,185,0.09)' : 'rgba(28,16,8,0.16)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.bezierCurveTo(gx + (rand() - 0.5) * 8, size * 0.33, gx + (rand() - 0.5) * 8, size * 0.66, gx, size);
      ctx.stroke();

      hCtx.strokeStyle = rand() > 0.5 ? 'rgba(215,215,215,0.18)' : 'rgba(65,65,65,0.22)';
      hCtx.lineWidth = 1.4;
      hCtx.beginPath();
      hCtx.moveTo(gx, 0);
      hCtx.lineTo(gx, size);
      hCtx.stroke();
    }
  }

  return buildBundle(c, h, r, repeatX, repeatY, 2.2);
}

function createGrassBundle(seed: number): PBRTextureBundle {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const h = document.createElement('canvas');
  h.width = size;
  h.height = size;
  const hCtx = h.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rCtx = r.getContext('2d')!;

  const rand = seededRandom(seed);
  ctx.fillStyle = '#477237';
  ctx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#f5f5f5';
  rCtx.fillRect(0, 0, size, size);

  // Sanfte, nahtlose Moos- & Bodenflecken ohne harte Streifen oder Glanzkanten
  for (let i = 0; i < 220; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 22 + rand() * 54;
    const grad = ctx.createRadialGradient(x, y, 2, x, y, rad);
    const col =
      rand() > 0.52
        ? 'rgba(104, 152, 68, 0.22)'
        : rand() > 0.28
          ? 'rgba(48, 86, 40, 0.22)'
          : 'rgba(92, 80, 52, 0.16)';
    grad.addColorStop(0, col);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();

    const hGrad = hCtx.createRadialGradient(x, y, 2, x, y, rad);
    hGrad.addColorStop(0, rand() > 0.5 ? 'rgba(150,150,150,0.08)' : 'rgba(108,108,108,0.08)');
    hGrad.addColorStop(1, 'rgba(128,128,128,0)');
    hCtx.fillStyle = hGrad;
    hCtx.beginPath();
    hCtx.arc(x, y, rad, 0, Math.PI * 2);
    hCtx.fill();
  }

  // Feine, nahtlos gekachelte Gras-Halmstriche (damit auch außerhalb des 3D-Grasradius keine glatte Fläche entsteht)
  const drawWrappedBlade = (x: number, y: number, len: number, ang: number, bend: number, col: string, lw: number) => {
    const dx = Math.cos(ang) * len;
    const dy = Math.sin(ang) * len;
    const cx = x + dx * 0.5 + bend;
    const cy = y + dy * 0.5 - Math.abs(bend) * 0.35;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const bx = x + ox;
        const by = y + oy;
        if (bx < -20 || bx > size + 20 || by < -20 || by > size + 20) continue;
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo(cx + ox, cy + oy, bx + dx, by + dy);
        ctx.stroke();
      }
    }
  };
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 4.0 + rand() * 7.5;
    const ang = -Math.PI * 0.5 + (rand() - 0.5) * 1.35;
    const bend = (rand() - 0.5) * 3.8;
    const lw = 1.0 + rand() * 0.9;
    const pick = rand();
    const col =
      pick < 0.38
        ? 'rgba(36, 66, 30, 0.28)'
        : pick < 0.78
          ? 'rgba(88, 134, 58, 0.26)'
          : 'rgba(138, 170, 74, 0.20)';
    drawWrappedBlade(x, y, len, ang, bend, col, lw);
  }

  for (let i = 0; i < 380; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 1.0 + rand() * 2.4;
    const p = rand();
    ctx.fillStyle =
      p < 0.55
        ? 'rgba(42, 78, 36, 0.22)'
        : p < 0.85
          ? 'rgba(116, 162, 74, 0.20)'
          : 'rgba(132, 118, 72, 0.16)';
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  return buildBundle(c, h, r, 18, 18, 0.25);
}

function createEarthBundle(seed: number): PBRTextureBundle {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const h = document.createElement('canvas');
  h.width = size;
  h.height = size;
  const hCtx = h.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rCtx = r.getContext('2d')!;

  const rand = seededRandom(seed);
  // Satter, klar sichtbarer erdbrauner Schmutzweg (ohne Glanzstreifen)
  ctx.fillStyle = '#6b4b2e';
  ctx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#f4f4f4';
  rCtx.fillRect(0, 0, size, size);

  // Dunklere feuchte Randstreifen links & rechts + eingefahrene Wagenspuren in der Mitte
  const edgeGradL = ctx.createLinearGradient(0, 0, 56, 0);
  edgeGradL.addColorStop(0, 'rgba(54, 37, 22, 0.72)');
  edgeGradL.addColorStop(1, 'rgba(54, 37, 22, 0)');
  ctx.fillStyle = edgeGradL;
  ctx.fillRect(0, 0, 56, size);

  const edgeGradR = ctx.createLinearGradient(size - 56, 0, size, 0);
  edgeGradR.addColorStop(0, 'rgba(54, 37, 22, 0)');
  edgeGradR.addColorStop(1, 'rgba(54, 37, 22, 0.72)');
  ctx.fillStyle = edgeGradR;
  ctx.fillRect(size - 56, 0, 56, size);

  for (const trackX of [size * 0.3, size * 0.7]) {
    const rutGrad = ctx.createLinearGradient(trackX - 42, 0, trackX + 42, 0);
    rutGrad.addColorStop(0, 'rgba(130, 96, 62, 0)');
    rutGrad.addColorStop(0.5, 'rgba(138, 102, 66, 0.38)');
    rutGrad.addColorStop(1, 'rgba(130, 96, 62, 0)');
    ctx.fillStyle = rutGrad;
    ctx.fillRect(trackX - 42, 0, 84, size);
  }

  for (let i = 0; i < 1200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 3 + rand() * 12;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(132, 98, 64, 0.2)' : 'rgba(66, 44, 26, 0.22)';
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();

    hCtx.fillStyle = rand() > 0.5 ? 'rgba(154,154,154,0.14)' : 'rgba(102,102,102,0.14)';
    hCtx.beginPath();
    hCtx.arc(x, y, rad * 0.7, 0, Math.PI * 2);
    hCtx.fill();
  }

  // Feine Kieselsteine im Erdweg
  for (let i = 0; i < 120; i++) {
    const x = 44 + rand() * (size - 88);
    const y = rand() * size;
    const rad = 1.6 + rand() * 3.4;
    ctx.fillStyle = rand() > 0.5 ? '#8e7d69' : '#5e5042';
    ctx.beginPath();
    ctx.ellipse(x, y, rad * 1.25, rad, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
    hCtx.fillStyle = '#a8a8a8';
    hCtx.beginPath();
    hCtx.arc(x, y, rad, 0, Math.PI * 2);
    hCtx.fill();
  }

  return buildBundle(c, h, r, 1, 10, 0.45);
}

function createClothBundle(seed: number): PBRTextureBundle {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const h = document.createElement('canvas');
  h.width = size;
  h.height = size;
  const hCtx = h.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rCtx = r.getContext('2d')!;

  const rand = seededRandom(seed);
  ctx.fillStyle = '#ebe4d6';
  ctx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#888888';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#e5e5e5';
  rCtx.fillRect(0, 0, size, size);

  // Feine Webstruktur + Faltenwürfe
  for (let y = 0; y < size; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? 'rgba(0,0,0,0.045)' : 'rgba(255,255,255,0.045)';
    ctx.fillRect(0, y, size, 2);
    hCtx.fillStyle = y % 8 === 0 ? 'rgba(110,110,110,0.4)' : 'rgba(165,165,165,0.4)';
    hCtx.fillRect(0, y, size, 2);
  }
  for (let x = 0; x < size; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.035)';
    ctx.fillRect(x, 0, 2, size);
  }
  for (let i = 0; i < 18; i++) {
    const fx = rand() * size;
    const grad = ctx.createLinearGradient(fx - 18, 0, fx + 18, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.5, 'rgba(30,24,18,0.09)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(fx - 18, 0, 36, size);
  }

  return buildBundle(c, h, r, 2, 2, 1.5);
}

export function createWorldTextures(): WorldTextureSet {
  return {
    stonePlaza: createStoneBundle(101, '#cfc8bb', '#7a756e', 6, 6, 7, 7, false),
    cobbleRoad: createStoneBundle(202, '#bab2a5', '#68635d', 8, 8, 3, 12, false),
    castleWall: createStoneBundle(303, '#c4bfb7', '#6d6964', 8, 4, 2, 2, false),
    castleWallMossy: createStoneBundle(309, '#beb8ae', '#68645e', 6, 4, 1, 1, true),
    plasterCream: createPlasterBundle('#eee3ce', 404),
    plasterOchre: createPlasterBundle('#e5cf9f', 405),
    roofTile: createRoofTileBundle(505),
    grass: createGrassBundle(606),
    earthPath: createEarthBundle(650),
    wood: createWoodBundle('#845a3a', 707, 1, 1),
    darkTimber: createWoodBundle('#4a3222', 717, 1, 2),
    cloth: createClothBundle(808),
  };
}

// ---------------------------------------------------------------------------
// 512x512 Charakter-Texturen: Expressive Anime-Gesichter & Stoff/Leder-Kleidung
// ---------------------------------------------------------------------------

/**
 * Erzeugt eine detaillierte 512x512 Anime-Gesichtstextur (große Augen, Wimpern,
 * Iris-Verlauf, Glanzpunkte, Brauen, Mund & zarte Wangenschatten).
 * UV-Mapping: u = 0.5 ist die Gesichtsmitte (+Z vorne am Kopf).
 */
export function createAnimeFaceTexture(options: AnimeFaceOptions): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const {
    skinHex,
    eyeMainHex,
    eyeDarkHex,
    eyeHighlightHex = '#ffffff',
    browHex,
    blushStrength = 0.22,
    expression = 'determined',
    scar = false,
  } = options;

  // 1. Haut-Basis mit sanftem vertikalem Verlauf (Stirnschatten & Kinn-Wärme)
  const skinBase = new THREE.Color(skinHex);
  const skinShadow = skinBase.clone().offsetHSL(-0.015, 0.06, -0.09);
  const bgGrad = ctx.createLinearGradient(0, 0, 0, size);
  bgGrad.addColorStop(0, `#${skinShadow.getHexString()}`);
  bgGrad.addColorStop(0.28, skinHex);
  bgGrad.addColorStop(0.82, skinHex);
  bgGrad.addColorStop(1, `#${skinShadow.getHexString()}`);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, size, size);

  // Zarte seitliche Wangenschatten für 3D-Anime-Tiefe
  const cx = size * 0.5;
  const eyeY = size * 0.50;
  const eyeOffsetX = 48;

  // Wangenröte
  for (const side of [-1, 1]) {
    const bx = cx + side * (eyeOffsetX + 10);
    const by = eyeY + 38;
    const blush = ctx.createRadialGradient(bx, by, 4, bx, by, 34);
    blush.addColorStop(0, `rgba(232, 118, 124, ${blushStrength})`);
    blush.addColorStop(1, 'rgba(232, 118, 124, 0)');
    ctx.fillStyle = blush;
    ctx.beginPath();
    ctx.arc(bx, by, 34, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Große, ausdrucksstarke Anime-Augen
  const drawEye = (side: -1 | 1) => {
    const ex = cx + side * eyeOffsetX;
    const ey = eyeY;
    const rx = 25;
    const ry = 26;

    // Weißer Augapfel mit leichtem oberen Schatten
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(ex, ey, rx, ry * 0.88, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#f8f9fc';
    ctx.fill();
    ctx.clip();

    // Oberer Lidschatten im Weiß
    const lidShade = ctx.createLinearGradient(ex, ey - ry, ex, ey);
    lidShade.addColorStop(0, 'rgba(130, 140, 170, 0.45)');
    lidShade.addColorStop(1, 'rgba(130, 140, 170, 0)');
    ctx.fillStyle = lidShade;
    ctx.fillRect(ex - rx, ey - ry, rx * 2, ry);

    // Iris mit vertikalem Anime-Farbverlauf (oben tief, unten leuchtend)
    const irisR = 17.5;
    const irisGrad = ctx.createLinearGradient(ex, ey - irisR, ex, ey + irisR);
    irisGrad.addColorStop(0, eyeDarkHex);
    irisGrad.addColorStop(0.45, eyeMainHex);
    irisGrad.addColorStop(0.88, new THREE.Color(eyeMainHex).offsetHSL(0.02, 0.08, 0.22).getStyle());
    irisGrad.addColorStop(1, eyeDarkHex);

    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.ellipse(ex - side * 2, ey + 1, irisR * 0.9, irisR * 1.05, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dunkle Iris-Umrandung
    ctx.strokeStyle = eyeDarkHex;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Pupille
    ctx.fillStyle = '#14111c';
    ctx.beginPath();
    ctx.ellipse(ex - side * 2, ey + 1, 7.2, 8.6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Warmer unterer Halbmond-Reflex in der Iris
    ctx.strokeStyle = 'rgba(255, 245, 220, 0.65)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(ex - side * 2, ey + 4, 11, 0.25 * Math.PI, 0.75 * Math.PI);
    ctx.stroke();

    // Zwei scharfe Anime-Lichtreflexe (Catchlights)
    ctx.fillStyle = eyeHighlightHex;
    ctx.beginPath();
    ctx.ellipse(ex - side * 2 - 6, ey - 7, 5.2, 4.4, -0.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(ex - side * 2 + 6, ey + 6, 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Kräftiger geschwungener oberer Wimpernstrich
    ctx.strokeStyle = '#1b151e';
    ctx.lineWidth = 6.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - side * (rx + 2), ey - 4);
    ctx.quadraticCurveTo(ex, ey - ry - 4, ex + side * (rx + 5), ey - 6);
    ctx.stroke();

    // Feine Lidfalte über dem Auge
    ctx.strokeStyle = 'rgba(130, 86, 70, 0.55)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(ex - side * (rx - 4), ey - ry - 6);
    ctx.quadraticCurveTo(ex, ey - ry - 12, ex + side * (rx - 2), ey - ry - 7);
    ctx.stroke();

    // Zarter unterer Lidstrich
    ctx.strokeStyle = 'rgba(55, 40, 48, 0.45)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(ex - side * 14, ey + ry * 0.85);
    ctx.quadraticCurveTo(ex, ey + ry * 0.95, ex + side * 15, ey + ry * 0.82);
    ctx.stroke();

    // Augenbrauen passend zum Ausdruck
    ctx.strokeStyle = browHex;
    ctx.lineWidth = 4.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (expression === 'determined' || expression === 'stern') {
      ctx.moveTo(ex - side * 22, ey - ry - 13);
      ctx.quadraticCurveTo(ex, ey - ry - 20, ex + side * 22, ey - ry - 17);
    } else {
      ctx.moveTo(ex - side * 21, ey - ry - 17);
      ctx.quadraticCurveTo(ex, ey - ry - 23, ex + side * 22, ey - ry - 14);
    }
    ctx.stroke();
  };

  drawEye(-1);
  drawEye(1);

  // 3. Feiner Anime-Nasenschatten
  ctx.fillStyle = 'rgba(165, 112, 92, 0.55)';
  ctx.beginPath();
  ctx.moveTo(cx - 2, eyeY + 26);
  ctx.lineTo(cx + 4, eyeY + 37);
  ctx.lineTo(cx - 3, eyeY + 39);
  ctx.closePath();
  ctx.fill();

  // 4. Mund je nach Charakter-Ausdruck
  ctx.strokeStyle = '#7e4842';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const mouthY = eyeY + 62;
  if (expression === 'cheerful') {
    ctx.moveTo(cx - 17, mouthY - 2);
    ctx.quadraticCurveTo(cx, mouthY + 11, cx + 17, mouthY - 2);
  } else if (expression === 'gentle') {
    ctx.moveTo(cx - 13, mouthY);
    ctx.quadraticCurveTo(cx, mouthY + 6, cx + 13, mouthY);
  } else if (expression === 'stern') {
    ctx.moveTo(cx - 15, mouthY + 2);
    ctx.quadraticCurveTo(cx, mouthY - 2, cx + 15, mouthY + 2);
  } else {
    // determined (bodenständiger junger Abenteurer)
    ctx.moveTo(cx - 14, mouthY + 1);
    ctx.quadraticCurveTo(cx + 2, mouthY + 4, cx + 15, mouthY - 2);
  }
  ctx.stroke();

  // Dezenter Unterlippen-Schatten
  ctx.strokeStyle = 'rgba(170, 108, 96, 0.35)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx - 7, mouthY + 8);
  ctx.lineTo(cx + 7, mouthY + 8);
  ctx.stroke();

  if (scar) {
    ctx.strokeStyle = 'rgba(175, 92, 86, 0.65)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx + 58, eyeY + 24);
    ctx.lineTo(cx + 76, eyeY + 48);
    ctx.stroke();
  }

  return finalizeTexture(c, 1, 1, true, true);
}

/**
 * Erzeugt detaillierte 512x512 Kleidungs-Texturen (Stofffalten, Nähte, Lederweste,
 * Gürtel, Kragen & Normal-Map) für Spieler, NPCs und Gegner.
 */
export function createClothingTexture(options: ClothingTextureOptions): PBRTextureBundle {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const h = document.createElement('canvas');
  h.width = size;
  h.height = size;
  const hCtx = h.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rCtx = r.getContext('2d')!;

  const {
    baseHex,
    vestHex = '#5d3e28',
    trimHex = '#c8a664',
    beltHex = '#3d281a',
    accentHex = '#8d6b43',
    pattern = 'adventurer_vest',
    seed = 909,
  } = options;

  const rand = seededRandom(seed);

  // Grundstoff mit feiner Gewebetextur
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#dcdcdc';
  rCtx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(0,0,0,0.055)' : 'rgba(255,255,255,0.04)';
    ctx.fillRect(0, y, size, 1.5);
  }
  for (let x = 0; x < size; x += 3) {
    ctx.fillStyle = x % 6 === 0 ? 'rgba(0,0,0,0.045)' : 'rgba(255,255,255,0.03)';
    ctx.fillRect(x, 0, 1.5, size);
  }

  // Natürliche Stofffalten (vertikal & schräg zur Taille)
  for (let i = 0; i < 16; i++) {
    const fx = (i / 16) * size + (rand() - 0.5) * 20;
    const grad = ctx.createLinearGradient(fx - 14, 0, fx + 14, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.5, i % 2 === 0 ? 'rgba(15,12,20,0.18)' : 'rgba(255,248,235,0.08)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(fx - 14, 0, 28, size);

    const hGrad = hCtx.createLinearGradient(fx - 14, 0, fx + 14, 0);
    hGrad.addColorStop(0, 'rgba(128,128,128,0)');
    hGrad.addColorStop(0.5, i % 2 === 0 ? 'rgba(70,70,70,0.5)' : 'rgba(195,195,195,0.45)');
    hGrad.addColorStop(1, 'rgba(128,128,128,0)');
    hCtx.fillStyle = hGrad;
    hCtx.fillRect(fx - 14, 0, 28, size);
  }

  const drawStitches = (x1: number, y1: number, x2: number, y2: number, color = '#d6c3a5') => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  };

  if (pattern === 'adventurer_vest') {
    // Abgetragene braune Lederweste über dunkler Stoff-Tunika
    const vestGrad = ctx.createLinearGradient(0, 60, 0, 390);
    vestGrad.addColorStop(0, new THREE.Color(vestHex).offsetHSL(0, 0, 0.06).getStyle());
    vestGrad.addColorStop(0.6, vestHex);
    vestGrad.addColorStop(1, new THREE.Color(vestHex).offsetHSL(0, 0, -0.08).getStyle());
    ctx.fillStyle = vestGrad;
    ctx.fillRect(0, 74, size, 310);

    // Leder-Körnung & leichte Abnutzungsspuren
    for (let i = 0; i < 480; i++) {
      const lx = rand() * size;
      const ly = 78 + rand() * 302;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,220,175,0.06)' : 'rgba(28,16,8,0.12)';
      ctx.fillRect(lx, ly, 4 + rand() * 10, 2 + rand() * 4);
    }

    // Offener V-Ausschnitt vorne (u ≈ 0.5), zeigt dunkle Leinen-Tunika & Schnürung
    ctx.fillStyle = baseHex;
    ctx.beginPath();
    ctx.moveTo(size * 0.42, 72);
    ctx.lineTo(size * 0.58, 72);
    ctx.lineTo(size * 0.525, 225);
    ctx.lineTo(size * 0.475, 225);
    ctx.closePath();
    ctx.fill();

    // Hemd-Schnürung am Kragen
    ctx.strokeStyle = '#b99f7c';
    ctx.lineWidth = 3;
    for (let ly = 104; ly <= 176; ly += 24) {
      ctx.beginPath();
      ctx.moveTo(size * 0.46, ly);
      ctx.lineTo(size * 0.54, ly + 12);
      ctx.moveTo(size * 0.54, ly);
      ctx.lineTo(size * 0.46, ly + 12);
      ctx.stroke();
    }

    // Mittlere Lederknopfleiste / Nähte der Weste
    drawStitches(size * 0.43, 82, size * 0.48, 228);
    drawStitches(size * 0.57, 82, size * 0.52, 228);
    drawStitches(size * 0.49, 232, size * 0.49, 376);
    drawStitches(size * 0.51, 232, size * 0.51, 376);

    // Schräger Leder-Schulterriemen (Schwertgurt)
    ctx.strokeStyle = beltHex;
    ctx.lineWidth = 26;
    ctx.beginPath();
    ctx.moveTo(size * 0.24, 60);
    ctx.lineTo(size * 0.68, 372);
    ctx.stroke();
    hCtx.strokeStyle = '#d8d8d8';
    hCtx.lineWidth = 26;
    hCtx.beginPath();
    hCtx.moveTo(size * 0.24, 60);
    hCtx.lineTo(size * 0.68, 372);
    hCtx.stroke();

    // Robuster Taillengürtel mit schlichter Eisenschnalle
    ctx.fillStyle = beltHex;
    ctx.fillRect(0, 342, size, 44);
    hCtx.fillStyle = '#e5e5e5';
    hCtx.fillRect(0, 342, size, 44);
    rCtx.fillStyle = '#929292';
    rCtx.fillRect(0, 342, size, 44);

    // Schnalle vorne
    ctx.strokeStyle = '#9aa0ab';
    ctx.lineWidth = 7;
    ctx.strokeRect(size * 0.465, 348, size * 0.07, 32);

    // Zarter Reisestaub am unteren Tunika-Saum
    const dust = ctx.createLinearGradient(0, 420, 0, size);
    dust.addColorStop(0, 'rgba(110, 92, 68, 0)');
    dust.addColorStop(1, 'rgba(98, 82, 58, 0.45)');
    ctx.fillStyle = dust;
    ctx.fillRect(0, 420, size, size - 420);
  } else {
    // NPC / Gegner Muster: Kragenborte, Zierstreifen & Gürtel
    ctx.fillStyle = trimHex;
    ctx.fillRect(0, 62, size, 16);
    ctx.fillRect(0, 466, size, 18);

    // Mittlerer Zierstreifen vorne
    ctx.fillStyle = trimHex;
    ctx.fillRect(size * 0.475, 76, size * 0.05, 386);
    ctx.fillStyle = accentHex;
    ctx.fillRect(size * 0.488, 76, size * 0.024, 386);

    // Gürtel / Schärpe
    ctx.fillStyle = beltHex;
    ctx.fillRect(0, 332, size, 42);
    hCtx.fillStyle = '#e0e0e0';
    hCtx.fillRect(0, 332, size, 42);

    ctx.strokeStyle = trimHex;
    ctx.lineWidth = 5;
    ctx.strokeRect(size * 0.468, 338, size * 0.064, 30);
    drawStitches(0, 338, size, 338, trimHex);
    drawStitches(0, 368, size, 368, trimHex);
  }

  return buildBundle(c, h, r, 1, 1, 2.0, true);
}
