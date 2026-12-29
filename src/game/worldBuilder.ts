import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  createAnimeToonMaterial,
  createCanalWaterMaterial,
  createGodRayMaterial,
  createRoseWindowTexture,
  createWorldTextures,
} from './animeShaders';
import {
  createSculptedProfileGeometry,
  createTableHelmetProp,
  loadAnimatedNPCFromGLB,
  loadVRMCharacterFromUrl,
  resolveAssetUrl,
  type MedievalOutfitStyle,
} from './characterSystem';
import { t } from './i18n';
import type {
  BanditArchetype,
  BannerRef,
  BoxCollider,
  BridgeZone,
  CylinderCollider,
  DestructibleBarricade,
  EnemySpawnPoint,
  FastTravelPoint,
  GraphicsQuality,
  HeightZone,
  InteractiveDoor,
  InteriorCeilingZone,
  InventoryItemId,
  KaelHutData,
  NPCData,
  NPCDialogueLine,
  NPCPoseStyle,
  OrientedBoxCollider,
  RecruitmentPosterData,
  SurfaceType,
  WorldData,
  WorldPickupItem,
} from './types';

function createBoxCollider(
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  walkableTop = false
): BoxCollider {
  return {
    minX: cx - w / 2,
    maxX: cx + w / 2,
    minY: cy - h / 2,
    maxY: cy + h / 2,
    minZ: cz - d / 2,
    maxZ: cz + d / 2,
    walkableTop,
  };
}

interface InstanceTransform {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  ry: number;
  rx?: number;
  rz?: number;
  color?: number;
}

interface BrazierAnchor {
  x: number;
  y: number;
  z: number;
  scale: number;
  phase: number;
}

interface BoatData {
  x: number;
  z: number;
  ry: number;
  hasSail: boolean;
  phase: number;
  waterY?: number;
}

interface WayshrineVisual {
  crystal: THREE.Mesh;
  ring: THREE.Mesh;
  baseY: number;
  phase: number;
}

interface LODChunk {
  cx: number;
  cz: number;
  detailGroup: THREE.Group; // sichtbar < 180m (Fachwerkbalken, Gauben, Balkone, Schornsteine, Fenster)
  propGroup: THREE.Group;   // sichtbar < 90m  (Fensterläden, Blumenkästen, Markisen, Schilder, Fässer, Kisten)
}

function buildInstancedMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  items: InstanceTransform[],
  castShadow = true,
  receiveShadow = true
): THREE.InstancedMesh {
  const count = Math.max(1, items.length);
  const inst = new THREE.InstancedMesh(geo, mat, count);
  inst.castShadow = castShadow;
  inst.receiveShadow = receiveShadow;
  const dummy = new THREE.Object3D();
  const hasColors = items.some((it) => it.color !== undefined);
  const tmpCol = new THREE.Color();

  items.forEach((it, idx) => {
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(it.rx ?? 0, it.ry, it.rz ?? 0);
    dummy.scale.set(it.sx, it.sy, it.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
    if (hasColors) {
      tmpCol.setHex(it.color ?? 0xffffff);
      inst.setColorAt(idx, tmpCol);
    }
  });

  if (items.length === 0) {
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(0, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.frustumCulled = true;
  inst.computeBoundingSphere();
  return inst;
}

function extractFirstMesh(root: THREE.Object3D): THREE.Mesh | null {
  const stack: THREE.Object3D[] = [root];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    if ((cur as THREE.Mesh).isMesh) {
      return cur as THREE.Mesh;
    }
    for (let i = cur.children.length - 1; i >= 0; i--) {
      stack.push(cur.children[i]);
    }
  }
  return null;
}

function loadPropGlb(
  relativePath: string,
  fallbackMat: THREE.Material,
  onReady: (geo: THREE.BufferGeometry, mat: THREE.Material) => void
): void {
  const url = resolveAssetUrl(relativePath);
  const loader = new GLTFLoader();
  loader.load(
    url,
    (gltf: GLTF) => {
      const srcMesh = extractFirstMesh(gltf.scene);
      if (!srcMesh || !srcMesh.geometry) return;
      const geo = srcMesh.geometry.clone();
      const rawMat = Array.isArray(srcMesh.material) ? srcMesh.material[0] : srcMesh.material;
      const mat = rawMat ? rawMat.clone() : fallbackMat;
      if (mat instanceof THREE.MeshStandardMaterial) {
        mat.envMapIntensity = 1.0;
      }
      onReady(geo, mat);
    },
    undefined,
    (err: unknown) => {
      console.warn(`[worldBuilder] ${relativePath} failed to load; keeping placeholder.`, err);
    }
  );
}

interface LoadedGlbPart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  isFoliage: boolean;
  customDepthMaterial?: THREE.MeshDepthMaterial;
}

function loadMultiPartGlb(
  relativePath: string,
  onReady: (parts: LoadedGlbPart[]) => void
): void {
  const url = resolveAssetUrl(relativePath);
  const loader = new GLTFLoader();
  loader.load(
    url,
    (gltf: GLTF) => {
      gltf.scene.updateMatrixWorld(true);
      const parts: LoadedGlbPart[] = [];
      gltf.scene.traverse((obj) => {
        const srcMesh = obj as THREE.Mesh;
        if (!srcMesh.isMesh || !srcMesh.geometry) return;
        const geo = srcMesh.geometry.clone();
        geo.applyMatrix4(srcMesh.matrixWorld);
        const rawMat = Array.isArray(srcMesh.material) ? srcMesh.material[0] : srcMesh.material;
        const mat = rawMat ? rawMat.clone() : new THREE.MeshStandardMaterial({ color: 0x6b7c59 });
        const matName = (mat.name || '').toLowerCase();
        const isFoliage =
          matName.includes('foliage') ||
          matName.includes('leaf') ||
          matName.includes('pine') ||
          matName.includes('bush') ||
          (mat instanceof THREE.MeshStandardMaterial && mat.alphaTest > 0);
        let customDepthMaterial: THREE.MeshDepthMaterial | undefined;
        if (mat instanceof THREE.MeshStandardMaterial) {
          mat.metalness = 0.0;
          mat.roughness = Math.max(mat.roughness, isFoliage ? 0.85 : 0.88);
          mat.envMapIntensity = 0.42;
          if (isFoliage) {
            mat.alphaTest = 0.5;
            mat.transparent = false;
            mat.depthWrite = true;
            mat.side = THREE.DoubleSide;
            customDepthMaterial = new THREE.MeshDepthMaterial({
              depthPacking: THREE.RGBADepthPacking,
              map: mat.map ?? undefined,
              alphaTest: 0.5,
            });
          } else {
            mat.side = THREE.FrontSide;
          }
        }
        parts.push({ geo, mat, isFoliage, customDepthMaterial });
      });
      if (parts.length > 0) onReady(parts);
    },
    undefined,
    (err: unknown) => {
      console.warn(`[worldBuilder] ${relativePath} failed to load; keeping placeholder.`, err);
    }
  );
}

/**
 * 3-Halm stilisiertes Grasbüschel (exakt 18 Tris, Vertex-Color-Farbverlauf von dunkler Wurzel zu warmer Spitze).
 */
function createGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const cBase = [0.16, 0.28, 0.13];
  const cMid1 = [0.26, 0.43, 0.17];
  const cMid2 = [0.39, 0.56, 0.22];
  const cTip = [0.51, 0.63, 0.26];

  const bladeSpecs = [
    { angle: 0.15, offset: 0.05, height: 0.68, lean: 0.22, width: 0.13 },
    { angle: 2.25, offset: 0.06, height: 0.56, lean: 0.28, width: 0.12 },
    { angle: 4.35, offset: 0.05, height: 0.62, lean: 0.25, width: 0.125 },
  ];

  let vOffset = 0;
  for (const b of bladeSpecs) {
    const dx = Math.cos(b.angle);
    const dz = Math.sin(b.angle);
    const rx = -dz;
    const rz = dx;
    const segs = [
      { t: 0.0, w: b.width, col: cBase },
      { t: 0.36, w: b.width * 0.78, col: cMid1 },
      { t: 0.72, w: b.width * 0.44, col: cMid2 },
      { t: 1.0, w: 0.012, col: cTip },
    ];
    for (const s of segs) {
      const y = s.t * b.height;
      const out = b.offset + b.lean * s.t * s.t;
      const cx = dx * out;
      const cz = dz * out;
      const hw = s.w * 0.5;
      positions.push(cx - rx * hw, y, cz - rz * hw);
      positions.push(cx + rx * hw, y, cz + rz * hw);
      colors.push(s.col[0], s.col[1], s.col[2]);
      colors.push(s.col[0], s.col[1], s.col[2]);
    }
    // 3 Quads * 2 Tris = 6 Tris pro Halm => 18 Tris gesamt!
    for (let k = 0; k < 3; k++) {
      const i0 = vOffset + k * 2;
      indices.push(i0, i0 + 1, i0 + 3, i0, i0 + 3, i0 + 2);
    }
    vOffset += 8;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createRoadEdgeAlphaTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(256, 128);
  const data = img.data;
  for (let y = 0; y < 128; y++) {
    const v = (y / 128) * Math.PI * 2;
    const edgeWobble = Math.sin(v * 2.0) * 0.045 + Math.cos(v * 5.0 + 1.1) * 0.025;
    for (let x = 0; x < 256; x++) {
      const u = x / 255;
      const d = Math.abs(u - 0.5) * 2.0; // 0 Mitte, 1 Rand
      const inner = 0.56 + edgeWobble;
      const outer = 0.96 + edgeWobble * 0.5;
      const t = THREE.MathUtils.clamp((outer - d) / (outer - inner), 0, 1);
      const val = Math.round(t * t * (3 - 2 * t) * 255);
      const idx = (y * 256 + x) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createCampfireFlameTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 256);

  // Äußerer warmer Glühschein
  const outer = ctx.createRadialGradient(64, 188, 12, 64, 148, 112);
  outer.addColorStop(0.0, 'rgba(255, 195, 70, 0.92)');
  outer.addColorStop(0.45, 'rgba(255, 92, 18, 0.65)');
  outer.addColorStop(0.78, 'rgba(180, 36, 8, 0.18)');
  outer.addColorStop(1.0, 'rgba(120, 16, 0, 0.0)');
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, 128, 256);

  // Haupt-Flammenzunge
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

function createEmberTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  g.addColorStop(0.0, 'rgba(255, 245, 180, 1.0)');
  g.addColorStop(0.35, 'rgba(255, 165, 55, 0.85)');
  g.addColorStop(1.0, 'rgba(255, 60, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Echte mittelalterliche Satteldach-Geometrie (Dreiecksprisma mit leichtem Dachüberstand,
 * Basis y = 0..1, Breite x = -0.5..+0.5, Tiefe z = -0.5..+0.5, First entlang X-Achse).
 * Ersetzt klotzige Pyramiden durch echte Giebeldächer im Genshin-/Mittelalter-Stil!
 */
function createGableRoofGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const hx = 0.56; // Dachüberstand an den Giebeln
  const hz = 0.58; // Dachüberstand an der Traufe
  const h = 1.0;

  const pushTri = (
    ax: number, ay: number, az: number, au: number, av: number,
    bx: number, by: number, bz: number, bu: number, bv: number,
    cx: number, cy: number, cz: number, cu: number, cv: number
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uvs.push(au, av, bu, bv, cu, cv);
  };

  // Süd-Dachfläche (+Z)
  pushTri(-hx, 0, hz, 0, 0, hx, 0, hz, 2, 0, hx, h, 0, 2, 1.4);
  pushTri(-hx, 0, hz, 0, 0, hx, h, 0, 2, 1.4, -hx, h, 0, 0, 1.4);

  // Nord-Dachfläche (-Z)
  pushTri(hx, 0, -hz, 0, 0, -hx, 0, -hz, 2, 0, -hx, h, 0, 2, 1.4);
  pushTri(hx, 0, -hz, 0, 0, -hx, h, 0, 2, 1.4, hx, h, 0, 0, 1.4);

  // West-Giebel (-X)
  pushTri(-hx, 0, -hz, 0, 0, -hx, 0, hz, 1, 0, -hx, h, 0, 0.5, 1);
  // Ost-Giebel (+X)
  pushTri(hx, 0, hz, 0, 0, hx, 0, -hz, 1, 0, hx, h, 0, 0.5, 1);

  // Unterseite (damit man von unten im Schwebemodus nicht ins Leere schaut)
  pushTri(-hx, 0, hz, 0, 0, -hx, 0, -hz, 0, 1, hx, 0, -hz, 1, 1);
  pushTri(-hx, 0, hz, 0, 0, hx, 0, -hz, 1, 1, hx, 0, hz, 1, 0);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function createRoyalBannerTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 256, 512);
  grad.addColorStop(0, '#9e1920');
  grad.addColorStop(0.5, '#7c1118');
  grad.addColorStop(1, '#4f090e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);

  for (let x = 0; x < 256; x += 28) {
    ctx.fillStyle = x % 56 === 0 ? 'rgba(255,220,170,0.06)' : 'rgba(0,0,0,0.14)';
    ctx.fillRect(x, 0, 14, 512);
  }

  ctx.strokeStyle = '#2d080c';
  ctx.lineWidth = 18;
  ctx.strokeRect(9, 9, 238, 494);
  ctx.strokeStyle = '#f5c452';
  ctx.lineWidth = 7;
  ctx.strokeRect(24, 24, 208, 464);

  // Goldenes Sonnen- & Flammen-Wappen der Königlichen Feuer-Dynastie
  ctx.save();
  ctx.translate(128, 198);
  ctx.fillStyle = '#fbbf24';
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.rotate((i / 8) * Math.PI * 2);
    ctx.beginPath();
    ctx.moveTo(0, -76);
    ctx.lineTo(13, -32);
    ctx.lineTo(-13, -32);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#991b1b';
  ctx.beginPath();
  ctx.arc(0, 0, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fef08a';
  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.lineTo(11, 10);
  ctx.lineTo(0, 4);
  ctx.lineTo(-11, 10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRoyalCarpetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#7f1219';
  ctx.fillRect(0, 0, 256, 512);

  // Goldene Bordüre links & rechts
  ctx.fillStyle = '#d97706';
  ctx.fillRect(10, 0, 14, 512);
  ctx.fillRect(232, 0, 14, 512);
  ctx.fillStyle = '#fde68a';
  ctx.fillRect(30, 0, 5, 512);
  ctx.fillRect(221, 0, 5, 512);

  // Ornament-Rauten in der Mitte
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
  ctx.lineWidth = 4;
  for (let y = 32; y < 512; y += 64) {
    ctx.beginPath();
    ctx.moveTo(128, y - 22);
    ctx.lineTo(156, y);
    ctx.lineTo(128, y + 22);
    ctx.lineTo(100, y);
    ctx.closePath();
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 10);
  return tex;
}

function createAwningStripeTexture(hexA: string, hexB = '#f7efe0'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const stripes = 8;
  const w = 256 / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? hexA : hexB;
    ctx.fillRect(i * w, 0, w, 256);
  }
  ctx.fillStyle = 'rgba(20,12,8,0.16)';
  ctx.fillRect(0, 224, 256, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStainedGlassTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#f59e0b');
  grad.addColorStop(0.35, '#dc2626');
  grad.addColorStop(0.7, '#7e22ce');
  grad.addColorStop(1, '#1d4ed8');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);

  // Bleiverglasungs-Gitter & gotischer Spitzbogen
  ctx.strokeStyle = '#18141c';
  ctx.lineWidth = 8;
  for (let x = 0; x <= 256; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  for (let y = 0; y <= 512; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  // Leuchtende Sonne im oberen Fensterteil
  ctx.fillStyle = '#fef08a';
  ctx.beginPath();
  ctx.arc(128, 130, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Baut die gigantische 5-Ring-Metropole "Sonnenfeste", das 3× größere begehbare
 * Königliche Feuerschloss (mit offenem Portal & Großer Thronhalle), das 1.35km entfernte
 * Start-Dorf "Aschenbach" mit Waldsee & Landstraße, 4 Schnellreise-Wegschreine sowie
 * 118 lebendige NPCs (18 VRM-Schlüsselcharaktere + 100 Instanced-Bürger) bei < 120 Draw-Calls!
 */
export function buildWorld(): WorldData {
  const worldGroup = new THREE.Group();
  const colliders: BoxCollider[] = [];
  const trunkColliders: CylinderCollider[] = [];
  const orientedColliders: OrientedBoxCollider[] = [];
  const doors: InteractiveDoor[] = [];
  const ceilingZones: InteriorCeilingZone[] = [];
  const villageHouseFootprints: { cx: number; cz: number; rotY: number; halfW: number; halfD: number }[] = [];

  const syncDoorCollider = (d: InteractiveDoor): void => {
    const worldYaw = d.baseYaw + d.currentAngle;
    const halfLeaf = d.leafWidth * 0.5;
    const isNearlyClosed = Math.abs(d.currentAngle - d.closedAngle) < 0.16;
    d.collider.cx = d.hingeX + Math.cos(worldYaw) * halfLeaf;
    d.collider.cz = d.hingeZ - Math.sin(worldYaw) * halfLeaf;
    d.collider.rotY = worldYaw;
    // Geschlossen: bündig überlappend an den Pfosten; offen: schlank am Holzblatt (Durchgang sauber frei!)
    d.collider.halfW = isNearlyClosed ? halfLeaf + 0.08 : halfLeaf;
    d.collider.halfD = isNearlyClosed ? 0.18 : 0.07;
    d.collider.disabled = false;
  };
  const grassExclusions: THREE.Vector4[] = [];
  const heightZones: HeightZone[] = [];
  const walkableMeshes: THREE.Object3D[] = [];
  const cameraObstacleMeshes: THREE.Object3D[] = [];
  const npcs: NPCData[] = [];
  const enemySpawns: EnemySpawnPoint[] = [];
  const bridges: BridgeZone[] = [];
  const banners: BannerRef[] = [];
  const braziers: BrazierAnchor[] = [];
  const boats: BoatData[] = [];
  const windmillBlades: THREE.Object3D[] = [];
  const wayshrineVisuals: WayshrineVisual[] = [];
  const lodChunks: LODChunk[] = [];
  const grassInstMeshes: { mesh: THREE.InstancedMesh; isForest: boolean }[] = [];
  const forestSmallPropMeshes: THREE.InstancedMesh[] = [];
  const citySmallPropMeshes: THREE.InstancedMesh[] = [];
  const grassWindUniform = { value: 0 };
  const grassPlayerUniform = { value: new THREE.Vector2(-19.6, 1378.2) };
  const campfireFlamePlanes: THREE.Mesh[] = [];
  let campfirePointLight: THREE.PointLight | null = null;
  let campfirePos = new THREE.Vector3(-3.8, 0.95, 1361.5);
  let campfireEmbers: THREE.Points | null = null;
  let campfireEmberSeeds: Float32Array | null = null;
  const addCompactSmallPropMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    insts: InstanceTransform[],
    isGrass = false
  ): { forestMesh?: THREE.InstancedMesh; cityMesh?: THREE.InstancedMesh } => {
    const forestArr: InstanceTransform[] = [];
    const cityArr: InstanceTransform[] = [];
    for (let i = 0; i < insts.length; i++) {
      if (insts[i].z > 500) forestArr.push(insts[i]);
      else cityArr.push(insts[i]);
    }
    let forestMesh: THREE.InstancedMesh | undefined;
    let cityMesh: THREE.InstancedMesh | undefined;
    if (forestArr.length > 0) {
      forestMesh = buildInstancedMesh(geo, mat, forestArr, false, false);
      worldGroup.add(forestMesh);
      if (isGrass) grassInstMeshes.push({ mesh: forestMesh, isForest: true });
      else forestSmallPropMeshes.push(forestMesh);
    }
    if (cityArr.length > 0) {
      cityMesh = buildInstancedMesh(geo, mat, cityArr, false, false);
      worldGroup.add(cityMesh);
      if (isGrass) grassInstMeshes.push({ mesh: cityMesh, isForest: false });
      else citySmallPropMeshes.push(cityMesh);
    }
    return { forestMesh, cityMesh };
  };
  const worldPickups: WorldPickupItem[] = [];
  const fogWisps: { mesh: THREE.Mesh; baseX: number; baseZ: number; phase: number; speed: number }[] = [];
  let kaelHut!: KaelHutData;
  let recruitmentPoster!: RecruitmentPosterData;
  let posterBeacon: THREE.Mesh | null = null;
  let posterRing: THREE.Mesh | null = null;
  let pickupSeq = 0;
  let destructibleBarricade!: DestructibleBarricade;
  let spawnWorldPickup!: (itemId: InventoryItemId | 'gold', amount: number, position: THREE.Vector3) => WorldPickupItem;

  // =========================================================================
  // ZENTRALE WELT-KOORDINATEN & RADIEN
  // =========================================================================
  const WORLD_HALF = 500;
  const ISLAND_Y = 0.2;
  const WATER_Y = -0.35;

  // 3× Größeres Königliches Feuerschloss im Zentrum (r = 0..112m, Turmspitze y = 148m!)
  const CASTLE_TIER1_Y = 10.5;   // Äußerer Burghof (r = 0..108m)
  const CASTLE_TIER2_Y = 20.0;   // Königliches Palast-Plateau & begehbare Große Thronhalle (r = 0..76m)
  const CASTLE_ROCK_R = 112.0;

  // Konzentrische 5-Ring-Riesenstadt (+3 neue äußere Ringe!)
  const MOAT_INNER_R = 112.0;
  const MOAT_OUTER_R = 138.0;

  // Ring 1: Adelsviertel (138..180m)
  const CANAL1_INNER_R = 180.0;
  const CANAL1_OUTER_R = 194.0;

  // Ring 2: Großer Marktplatz, Gildenhaus & Schmiede (194..242m)
  // Ring 3: Handwerker- & Bürgerviertel (242..292m) — NEU
  const CANAL2_INNER_R = 292.0;
  const CANAL2_OUTER_R = 306.0;

  // Ring 4: Unterstadt & Handelshöfe (306..346m) — NEU
  // Ring 5: Ärmeres Außenviertel an der Ringmauer (346..374m) — NEU
  const OUTER_WALL_R = 380.0;
  const OUTER_MOAT_INNER_R = 388.0;
  const OUTER_MOAT_OUTER_R = 400.0;

  // Start-Dorf "Aschenbach" weit draußen im Süden (~1.35 km vom Schloss!)
  const VILLAGE_Z = 1350.0;
  const KAEL_HUT_X = -20.0;
  const KAEL_HUT_Z = VILLAGE_Z + 28.0; // 1378 (abseits am SW-Rand, Tür nach Norden)
  const villageHouseClearances: [number, number, number][] = [];
  const LAKE_CX = -48.0;
  const LAKE_CZ = 1362.0;
  const LAKE_R = 28.0;
  const RIVER_Z = 840.0;
  const RIVER_HALF_W = 12.0;

  const smooth01 = (e0: number, e1: number, x: number): number => {
    const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  const getRoadCenterX = (z: number): number => {
    if (z <= 480 || z >= 1270) return 0;
    const env = smooth01(480, 550, z) * (1 - smooth01(1195, 1270, z));
    return env * (Math.sin((z - 480) / 132) * 64 + Math.sin((z - 480) / 64) * 20);
  };

  const getRoadElevation = (z: number): number => {
    if (z <= 500 || z >= 1265) return 0;
    const s1 = z > 500 && z < 785 ? Math.sin(((z - 500) / 285) * Math.PI) : 0;
    const s2 = z > 895 && z < 1265 ? Math.sin(((z - 895) / 370) * Math.PI) : 0;
    return s1 * s1 * 6.5 + s2 * s2 * 8.5;
  };

  const getCountrysideHeight = (x: number, z: number): number => {
    if (z <= 495) return 0;
    const roadX = getRoadCenterX(z);
    const roadY = getRoadElevation(z);
    const dRoad = Math.abs(x - roadX);
    const roadBlend = smooth01(7.2, 26.0, dRoad);

    const hillWave = Math.max(
      0,
      Math.sin(x * 0.022 + z * 0.011) * 0.55 + Math.cos(x * 0.013 - z * 0.018) * 0.45 + 0.52
    );
    const offRoadRise = roadBlend * (hillWave * 16.5 + Math.max(0, dRoad - 48) * 0.14);

    const cityMask = smooth01(495, 535, z);
    const riverMask = smooth01(15, 42, Math.abs(z - RIVER_Z));
    const villageMask = smooth01(46, 76, Math.hypot(x, z - VILLAGE_Z));
    const lakeMask = smooth01(LAKE_R + 6, LAKE_R + 28, Math.hypot(x - LAKE_CX, z - LAKE_CZ));

    return Math.max(0, roadY + offRoadRise * cityMask * riverMask * villageMask * lakeMask);
  };

  const riverBridgeX = getRoadCenterX(RIVER_Z);
  const riverBridgeYaw = Math.atan2(getRoadCenterX(RIVER_Z + 4) - getRoadCenterX(RIVER_Z - 4), 8);

  const playerSpawn = new THREE.Vector3(KAEL_HUT_X + 0.4, 0.08, KAEL_HUT_Z + 0.2);
  const citadelCourtyardCenter = new THREE.Vector3(0, CASTLE_TIER2_Y, 58.0);

  // 4 Schnellreise-Wegschreine (Explorer-TP-Spots!)
  const wayshrines: FastTravelPoint[] = [
    {
      id: 'village',
      name: t('ws_village_name'),
      subtitle: t('ws_village_sub'),
      position: new THREE.Vector3(8.5, 0.0, VILLAGE_Z + 2.0),
      spawnYaw: Math.PI,
    },
    {
      id: 'south_gate',
      name: t('ws_south_gate_name'),
      subtitle: t('ws_south_gate_sub'),
      position: new THREE.Vector3(14.0, 0.0, 405.5),
      spawnYaw: Math.PI,
    },
    {
      id: 'grand_market',
      name: t('ws_grand_market_name'),
      subtitle: t('ws_grand_market_sub'),
      position: new THREE.Vector3(13.5, ISLAND_Y, 224.0),
      spawnYaw: Math.PI,
    },
    {
      id: 'royal_castle',
      name: t('ws_royal_castle_name'),
      subtitle: t('ws_royal_castle_sub'),
      position: new THREE.Vector3(14.5, CASTLE_TIER1_Y, 95.5),
      spawnYaw: Math.PI,
    },
  ];

  // =========================================================================
  // TEXTUREN & GEMEINSAME MATERIALIEN (MINIMALE DRAW-CALLS!)
  // =========================================================================
  const tex = createWorldTextures();
  const bannerTex = createRoyalBannerTexture();
  const carpetTex = createRoyalCarpetTexture();
  const stainedGlassTex = createStainedGlassTexture();
  const roseWindowTex = createRoseWindowTexture();

  const repeatPBR = (bundle: typeof tex.grass, rx: number, ry: number) => {
    bundle.map.repeat.set(rx, ry);
    bundle.normalMap.repeat.set(rx, ry);
    bundle.roughnessMap.repeat.set(rx, ry);
  };
  repeatPBR(tex.grass, 110, 160);
  repeatPBR(tex.earthPath, 1, 1);
  repeatPBR(tex.stonePlaza, 36, 36);
  repeatPBR(tex.cobbleRoad, 3, 28);
  repeatPBR(tex.castleWall, 4, 2.6);
  repeatPBR(tex.castleWallMossy, 2, 1.4);
  repeatPBR(tex.roofTile, 2, 2);

  const grassMat = new THREE.MeshLambertMaterial({
    map: tex.grass.map,
  });
  // Welt-Raum Splat- & Makro-Noise-Blending: Gras <-> Erdweg <-> Dorfplatz-Kopfsteinpflaster (0 extra Draw-Calls!)
  grassMat.customProgramCacheKey = () => 'terrain-splat-blend-v1';
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uDirtMap = { value: tex.earthPath.map };
    shader.uniforms.uStoneMap = { value: tex.stonePlaza.map };
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `
      #include <common>
      varying vec3 vTerrainWorldPos;
      `
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `
      vTerrainWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
      #include <project_vertex>
      `
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `
      #include <common>
      uniform sampler2D uDirtMap;
      uniform sampler2D uStoneMap;
      varying vec3 vTerrainWorldPos;
      float tHash( vec2 p ) {
        return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453123 );
      }
      float tNoise( vec2 p ) {
        vec2 i = floor( p );
        vec2 f = fract( p );
        vec2 u = f * f * ( 3.0 - 2.0 * f );
        return mix(
          mix( tHash( i + vec2( 0.0, 0.0 ) ), tHash( i + vec2( 1.0, 0.0 ) ), u.x ),
          mix( tHash( i + vec2( 0.0, 1.0 ) ), tHash( i + vec2( 1.0, 1.0 ) ), u.x ),
          u.y
        );
      }
      float tRoadCenterX( float z ) {
        if ( z <= 480.0 || z >= 1270.0 ) return 0.0;
        float e0 = smoothstep( 480.0, 550.0, z );
        float e1 = 1.0 - smoothstep( 1195.0, 1270.0, z );
        return e0 * e1 * ( sin( ( z - 480.0 ) / 132.0 ) * 64.0 + sin( ( z - 480.0 ) / 64.0 ) * 20.0 );
      }
      `
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      #include <map_fragment>
      vec2 wpXZ = vTerrainWorldPos.xz;
      float nMacro = tNoise( wpXZ * 0.032 ) * 0.65 + tNoise( wpXZ * 0.11 ) * 0.35;
      float nEdge = ( tNoise( wpXZ * 0.28 ) - 0.5 ) * 2.8;

      // Sanfte Wiesen-Makro-Variation gegen Kachel-Wiederholung (wärmere Lichtungen <-> moosigere Schatten)
      vec3 meadowWarm = vec3( 1.02, 0.98, 0.84 );
      vec3 meadowCool = vec3( 0.72, 0.80, 0.68 );
      diffuseColor.rgb *= mix( meadowCool, meadowWarm, smoothstep( 0.22, 0.78, nMacro ) );

      // Weiche Erd-Schultern entlang der Königsstraße (verschmilzt nahtlos mit der Straßen-Alpha-Kante)
      float dirtRoadMask = 0.0;
      if ( wpXZ.y > 392.0 && wpXZ.y < 1392.0 ) {
        float rcX = tRoadCenterX( wpXZ.y );
        float dRoad = abs( wpXZ.x - rcX ) + nEdge * 0.55;
        dirtRoadMask = 1.0 - smoothstep( 2.2, 6.2, dRoad );
      }

      // Dorf Aschenbach: organisches Dorfplatz-Pflaster + ausgetretener Erdring um das Lagerfeuer
      float dVillage = length( wpXZ - vec2( 0.0, 1352.0 ) ) + nEdge * 1.45;
      float dCampfire = length( wpXZ - vec2( -3.8, 1361.5 ) ) + nEdge * 0.9;
      float villagePlazaMask = ( 1.0 - smoothstep( 7.5, 19.5, dVillage ) ) * 0.68;
      float campfireDirtMask = ( 1.0 - smoothstep( 2.0, 6.2, dCampfire ) ) * 0.88;

      // Schmaler Trampelpfad von Kaels Randhütte (-20, 1373.5) zur Dorfkreuzung (-4, 1356)
      vec2 fpA = vec2( -20.0, 1373.5 );
      vec2 fpB = vec2( -4.0, 1356.0 );
      vec2 fpAB = fpB - fpA;
      float fpT = clamp( dot( wpXZ - fpA, fpAB ) / dot( fpAB, fpAB ), 0.0, 1.0 );
      float dFootpath = length( wpXZ - ( fpA + fpAB * fpT ) ) + nEdge * 0.42;
      float footpathMask = ( 1.0 - smoothstep( 1.0, 2.5, dFootpath ) ) * 0.78;

      // Kurzer Querweg über die Dorfkreuzung (Ost-West-Achse bei z = 1352)
      vec2 crA = vec2( -22.0, 1352.0 );
      vec2 crB = vec2( 24.0, 1352.0 );
      vec2 crAB = crB - crA;
      float crT = clamp( dot( wpXZ - crA, crAB ) / dot( crAB, crAB ), 0.0, 1.0 );
      float dCrossLane = length( wpXZ - ( crA + crAB * crT ) ) + nEdge * 0.50;
      float crossLaneMask = ( 1.0 - smoothstep( 1.8, 3.8, dCrossLane ) ) * 0.65;

      // Ufer-Sand/Erde rund um den Waldsee
      float dLake = length( wpXZ - vec2( -48.0, 1362.0 ) ) + nEdge * 0.9;
      float lakeBankMask = ( 1.0 - smoothstep( 26.5, 34.5, dLake ) ) * 0.72;

      vec3 dirtTex = texture2D( uDirtMap, wpXZ * 0.14 ).rgb * vec3( 0.90, 0.85, 0.78 );
      vec3 stoneTex = texture2D( uStoneMap, wpXZ * 0.16 ).rgb * vec3( 0.92, 0.89, 0.84 );

      float dirtBlend = clamp( max( max( max( dirtRoadMask * 0.82, campfireDirtMask ), max( footpathMask, crossLaneMask ) ), lakeBankMask ), 0.0, 1.0 );
      diffuseColor.rgb = mix( diffuseColor.rgb, dirtTex, dirtBlend );
      diffuseColor.rgb = mix( diffuseColor.rgb, stoneTex, villagePlazaMask * ( 1.0 - campfireDirtMask * 0.65 ) );
      `
    );
  };

  const roadEdgeAlphaTex = createRoadEdgeAlphaTexture();
  const mudRoadMat = new THREE.MeshLambertMaterial({
    map: tex.earthPath.map,
    alphaMap: roadEdgeAlphaTex,
    transparent: true,
    depthWrite: false,
    color: 0xffffff,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  const plazaStoneMat = createAnimeToonMaterial({
    map: tex.stonePlaza.map,
    normalMap: tex.stonePlaza.normalMap,
    normalScale: 0.9,
    roughnessMap: tex.stonePlaza.roughnessMap,
    roughness: 0.72,
    rimColor: 0xffd9a0,
    rimStrength: 0.24,
    wetReflectivity: 0.56,
  });

  const royalFloorMat = createAnimeToonMaterial({
    map: tex.stonePlaza.map,
    normalMap: tex.stonePlaza.normalMap,
    normalScale: 0.95,
    roughnessMap: tex.stonePlaza.roughnessMap,
    roughness: 0.52,
    rimColor: 0xffe4b0,
    rimStrength: 0.28,
    wetReflectivity: 0.74,
  });

  const castleWallMat = createAnimeToonMaterial({
    map: tex.castleWall.map,
    normalMap: tex.castleWall.normalMap,
    normalScale: 1.05,
    roughnessMap: tex.castleWall.roughnessMap,
    roughness: 0.88,
    rimColor: 0xffc68a,
    rimStrength: 0.24,
  });

  const castleMossyMat = createAnimeToonMaterial({
    map: tex.castleWallMossy.map,
    normalMap: tex.castleWallMossy.normalMap,
    normalScale: 0.95,
    roughnessMap: tex.castleWallMossy.roughnessMap,
    roughness: 0.92,
    rimColor: 0xffd6a0,
    rimStrength: 0.2,
  });

  const castleTrimMat = createAnimeToonMaterial({
    color: 0xd8cdb8,
    map: tex.stonePlaza.map,
    roughness: 0.84,
    rimColor: 0xffe4b8,
    rimStrength: 0.28,
  });

  const castleRockMat = createAnimeToonMaterial({
    color: 0x4b4244,
    normalMap: tex.castleWallMossy.normalMap,
    normalScale: 1.25,
    roughness: 0.95,
    rimColor: 0xffb370,
    rimStrength: 0.18,
  });

  const crimsonBrickMat = createAnimeToonMaterial({
    color: 0x8d2b24,
    map: tex.castleWall.map,
    normalMap: tex.castleWall.normalMap,
    normalScale: 1.0,
    roughness: 0.86,
    rimColor: 0xffae66,
    rimStrength: 0.28,
  });

  const fireRoofMat = createAnimeToonMaterial({
    color: 0xa6261f,
    map: tex.roofTile.map,
    normalMap: tex.roofTile.normalMap,
    normalScale: 0.95,
    roughness: 0.78,
    rimColor: 0xffbf75,
    rimStrength: 0.34,
  });

  const slateRoofMat = createAnimeToonMaterial({
    color: 0x454d5f,
    map: tex.roofTile.map,
    normalMap: tex.roofTile.normalMap,
    normalScale: 0.85,
    roughness: 0.82,
    rimColor: 0xffcb96,
    rimStrength: 0.26,
  });

  const thatchRoofMat = createAnimeToonMaterial({
    color: 0x8a7248,
    map: tex.wood.map,
    roughness: 0.95,
    rimColor: 0xffd292,
    rimStrength: 0.18,
  });

  const plasterCreamMat = createAnimeToonMaterial({
    map: tex.plasterCream.map,
    normalMap: tex.plasterCream.normalMap,
    normalScale: 0.6,
    roughness: 0.92,
    rimColor: 0xffdca8,
    rimStrength: 0.2,
  });

  const plasterOchreMat = createAnimeToonMaterial({
    map: tex.plasterOchre.map,
    normalMap: tex.plasterOchre.normalMap,
    normalScale: 0.6,
    roughness: 0.92,
    rimColor: 0xffd092,
    rimStrength: 0.2,
  });

  const woodMat = createAnimeToonMaterial({
    map: tex.wood.map,
    normalMap: tex.wood.normalMap,
    normalScale: 0.85,
    roughness: 0.88,
    rimColor: 0xffcc8f,
    rimStrength: 0.2,
  });

  const darkTimberMat = createAnimeToonMaterial({
    map: tex.darkTimber.map,
    normalMap: tex.darkTimber.normalMap,
    normalScale: 0.82,
    roughness: 0.9,
    rimColor: 0xd9a77c,
    rimStrength: 0.16,
  });

  const goldMat = createAnimeToonMaterial({
    color: 0xebba4c,
    emissive: 0x613900,
    emissiveIntensity: 0.32,
    roughness: 0.3,
    rimColor: 0xfff3b8,
    rimStrength: 0.55,
  });

  const ironMat = createAnimeToonMaterial({
    color: 0x2c303a,
    roughness: 0.45,
    rimColor: 0x9aa9c4,
    rimStrength: 0.32,
  });

  const windowGlowMat = new THREE.MeshBasicMaterial({ color: 0xffd07a });
  const awningStripeMat = createAnimeToonMaterial({
    map: createAwningStripeTexture('#ffffff'),
    roughness: 0.85,
    side: THREE.DoubleSide,
  });
  const stainedGlassMat = new THREE.MeshBasicMaterial({
    map: stainedGlassTex,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const carpetMat = createAnimeToonMaterial({
    map: carpetTex,
    roughness: 0.9,
    rimStrength: 0.14,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const bannerMat = createAnimeToonMaterial({
    map: bannerTex,
    roughness: 0.85,
    rimColor: 0xffcf88,
    rimStrength: 0.26,
    side: THREE.DoubleSide,
  });

  const flameOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff5e1a,
    transparent: true,
    opacity: 0.9,
  });
  const flameInnerMat = new THREE.MeshBasicMaterial({ color: 0xfff099 });

  const treeTrunkMat = createAnimeToonMaterial({ color: 0x5c3e26, map: tex.darkTimber.map, roughness: 0.95 });

  // Hilfsfunktion für solide Gebäude-Banner (immer +0.38m Abstand von der Mauer, niemals Clipping!)
  const addCastleBanner = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    normalZ: 1 | -1,
    rotY = 0
  ) => {
    const holder = new THREE.Group();
    holder.position.set(x, y, z);
    holder.rotation.y = rotY;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, w + 0.65, 6), darkTimberMat);
    rod.rotation.z = Math.PI / 2;
    rod.position.set(0, 0, normalZ * 0.4);
    holder.add(rod);

    const clothPivot = new THREE.Group();
    clothPivot.userData.noMerge = true;
    clothPivot.position.set(0, -0.05, normalZ * 0.42);
    const cloth = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.08), bannerMat);
    cloth.position.y = -h / 2;
    clothPivot.add(cloth);
    holder.add(clothPivot);
    worldGroup.add(holder);
    banners.push({ mesh: clothPivot, normalZ, phase: x * 0.13 + z * 0.17 });
  };

  // =========================================================================
  // 1. KONTINUIERLICHES TERRAIN (EINE EINZIGE GLATTE HEIGHTMAP + EXAKTE BARYZENTRISCHE INTERPOLATION)
  // =========================================================================
  const TERRAIN_MIN_X = -820;
  const TERRAIN_MAX_X = 820;
  const TERRAIN_MIN_Z = -760;
  const TERRAIN_MAX_Z = 1640;
  const TERRAIN_W = TERRAIN_MAX_X - TERRAIN_MIN_X;
  const TERRAIN_D = TERRAIN_MAX_Z - TERRAIN_MIN_Z;
  const TERRAIN_CENTER_Z = (TERRAIN_MIN_Z + TERRAIN_MAX_Z) * 0.5; // 440
  const SEGS_X = 164;
  const SEGS_Z = 240;
  const CELL_W = TERRAIN_W / SEGS_X; // 10m
  const CELL_D = TERRAIN_D / SEGS_Z; // 10m
  const terrainHeights = new Float32Array((SEGS_X + 1) * (SEGS_Z + 1));

  const getRawTerrainHeight = (wx: number, wz: number): number => {
    const r = Math.hypot(wx, wz);
    // Tiefe Wasserbecken unter Kanälen, Burggraben, Fluss & Waldsee (kein Durchstechen von Gras!)
    if (
      (r > MOAT_INNER_R - 1.5 && r < MOAT_OUTER_R + 1.5) ||
      (r > CANAL1_INNER_R - 1.0 && r < CANAL1_OUTER_R + 1.0) ||
      (r > CANAL2_INNER_R - 1.0 && r < CANAL2_OUTER_R + 1.0) ||
      (r > OUTER_MOAT_INNER_R - 1.0 && r < OUTER_MOAT_OUTER_R + 1.0)
    ) {
      return -0.62;
    }
    if (Math.abs(wz - RIVER_Z) < RIVER_HALF_W - 0.5) return -0.62;
    if (Math.hypot(wx - LAKE_CX, wz - LAKE_CZ) < LAKE_R - 0.8) return -0.65;

    let h = wz > 495 ? getCountrysideHeight(wx, wz) : 0;

    // Sanft verschmolzenes Panorama-Gebirge im fernen Norden & an den Flanken (KEINE kantigen Low-Poly-Kegel!)
    if (r > 465) {
      const mBlend = smooth01(465, 700, r);
      const ridgeWave =
        0.58 +
        0.42 * Math.sin(wx * 0.013 + wz * 0.011) * Math.cos(wx * 0.009 - wz * 0.015) +
        0.24 * Math.sin(wx * 0.025 - wz * 0.019);
      const northBoost = wz < -180 ? 1.55 : wz > 410 && Math.abs(wx - getRoadCenterX(wz)) < 95 ? 0.0 : 0.88;
      const roadValleyMask = wz > 405 ? smooth01(60, 175, Math.abs(wx - getRoadCenterX(wz))) : 1.0;
      const villageHorizonMask = smooth01(105, 220, Math.hypot(wx, wz - VILLAGE_Z));
      h = Math.max(h, mBlend * ridgeWave * 96.0 * northBoost * roadValleyMask * villageHorizonMask);
    }
    return h;
  };

  const terrainGeo = new THREE.PlaneGeometry(TERRAIN_W, TERRAIN_D, SEGS_X, SEGS_Z);
  terrainGeo.rotateX(-Math.PI / 2);
  const tPosAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
  for (let iz = 0; iz <= SEGS_Z; iz++) {
    for (let ix = 0; ix <= SEGS_X; ix++) {
      const idx = iz * (SEGS_X + 1) + ix;
      const wx = tPosAttr.getX(idx);
      const wz = tPosAttr.getZ(idx) + TERRAIN_CENTER_Z;
      const wy = getRawTerrainHeight(wx, wz);
      tPosAttr.setY(idx, wy);
      terrainHeights[idx] = wy;
    }
  }
  terrainGeo.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(terrainGeo, grassMat);
  terrainMesh.name = 'TerrainGround';
  terrainMesh.position.set(0, 0, TERRAIN_CENTER_Z);
  terrainMesh.receiveShadow = true;
  worldGroup.add(terrainMesh);
  walkableMeshes.push(terrainMesh);

  // Exakte baryzentrische Dreiecks-Interpolation passend zum Three.js PlaneGeometry-Split (u + v <= 1)!
  const sampleTerrainMeshHeight = (x: number, z: number): number => {
    const gx = THREE.MathUtils.clamp((x - TERRAIN_MIN_X) / CELL_W, 0, SEGS_X - 0.0001);
    const gz = THREE.MathUtils.clamp((z - TERRAIN_MIN_Z) / CELL_D, 0, SEGS_Z - 0.0001);
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const u = gx - ix;
    const v = gz - iz;
    const cols = SEGS_X + 1;
    const i00 = iz * cols + ix;
    const h00 = terrainHeights[i00];
    const h10 = terrainHeights[i00 + 1];
    const h01 = terrainHeights[i00 + cols];
    const h11 = terrainHeights[i00 + cols + 1];
    if (u + v <= 1) {
      return h00 * (1 - u - v) + h10 * u + h01 * v;
    }
    return h11 * (u + v - 1) + h01 * (1 - u) + h10 * (1 - v);
  };

  // Stadt-Pflaster-Fundamente für alle 5 konzentrischen Ringe!
  const addCityRingDisc = (innerR: number, outerR: number, segs = 72) => {
    const ringGeo = new THREE.RingGeometry(innerR, outerR, segs);
    const mesh = new THREE.Mesh(ringGeo, plazaStoneMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = ISLAND_Y;
    mesh.receiveShadow = true;
    worldGroup.add(mesh);
    walkableMeshes.push(mesh);
  };
  addCityRingDisc(MOAT_OUTER_R, CANAL1_INNER_R, 64);
  addCityRingDisc(CANAL1_OUTER_R, CANAL2_INNER_R, 72);
  addCityRingDisc(CANAL2_OUTER_R, OUTER_WALL_R + 2.5, 84);

  // 3 Konzentrische Wasserkanäle (Burggraben, Innerer Kanal, Äußerer Kanal + Äußerer Graben)
  const canalWaterMat = createCanalWaterMaterial(0, 9999);
  const addWaterRing = (innerR: number, outerR: number, segs = 72) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(innerR - 0.5, outerR + 0.5, segs), canalWaterMat.material);
    m.rotation.x = -Math.PI / 2;
    m.position.y = WATER_Y;
    worldGroup.add(m);
  };
  addWaterRing(MOAT_INNER_R - 2, MOAT_OUTER_R + 2, 64);
  addWaterRing(CANAL1_INNER_R, CANAL1_OUTER_R, 72);
  addWaterRing(CANAL2_INNER_R, CANAL2_OUTER_R, 80);
  addWaterRing(OUTER_MOAT_INNER_R, OUTER_MOAT_OUTER_R, 84);

  // Ruhiger Waldsee am Rand von Dorf Aschenbach!
  const lakeMesh = new THREE.Mesh(new THREE.CircleGeometry(LAKE_R, 36), canalWaterMat.material);
  lakeMesh.rotation.x = -Math.PI / 2;
  lakeMesh.position.set(LAKE_CX, -0.14, LAKE_CZ);
  worldGroup.add(lakeMesh);

  // Aschenfluss auf halbem Weg zwischen Dorf & Metropole (z = 840)
  const riverMesh = new THREE.Mesh(new THREE.PlaneGeometry(1160, RIVER_HALF_W * 2), canalWaterMat.material);
  riverMesh.rotation.x = -Math.PI / 2;
  riverMesh.position.set(0, -0.18, RIVER_Z);
  worldGroup.add(riverMesh);

  // Gut sichtbarer, weich ausblendender erdbrauner Schmutzweg durch die gesamte Tannenwald-Allee (Dorf -> Brücke -> Südtor)!
  {
    const rPos: number[] = [];
    const rUvs: number[] = [];
    const rIdx: number[] = [];
    const kerbInsts: InstanceTransform[] = [];
    const rSteps = 360;
    const roadStartZ = 400;
    const roadEndZ = 1385;
    const halfW = 3.85;

    for (let i = 0; i <= rSteps; i++) {
      const z = THREE.MathUtils.lerp(roadStartZ, roadEndZ, i / rSteps);
      const cx = getRoadCenterX(z);
      const slopeX = (getRoadCenterX(z + 2) - getRoadCenterX(z - 2)) / 4;
      const invLen = 1 / Math.hypot(slopeX, 1);
      const nx = invLen * halfW;
      const nz = -slopeX * invLen * halfW;
      const sideX = invLen * 0.22;
      const sideZ = -slopeX * invLen * 0.22;

      const lx = cx - nx;
      const lz = z - nz;
      const rx = cx + nx;
      const rz = z + nz;
      const ly = Math.max(-0.08, sampleTerrainMeshHeight(lx, lz)) + 0.08;
      const cy = Math.max(-0.08, sampleTerrainMeshHeight(cx, z)) + 0.11;
      const ry = Math.max(-0.08, sampleTerrainMeshHeight(rx, rz)) + 0.08;

      rPos.push(lx, ly, lz);
      rPos.push(cx, cy, z);
      rPos.push(rx, ry, rz);
      const vCoord = (z - roadStartZ) / 7.5;
      rUvs.push(0, vCoord, 0.5, vCoord, 1, vCoord);

      if (i % 8 === 0 && Math.abs(z - RIVER_Z) > RIVER_HALF_W + 3.0) {
        const yawR = Math.atan2(slopeX, 1);
        kerbInsts.push({ x: lx - sideX, y: ly + 0.1, z: lz - sideZ, sx: 0.48, sy: 0.3, sz: 0.82, ry: yawR });
        kerbInsts.push({ x: rx + sideX, y: ry + 0.1, z: rz + sideZ, sx: 0.48, sy: 0.3, sz: 0.82, ry: yawR });
      }

      if (i < rSteps) {
        const zNext = THREE.MathUtils.lerp(roadStartZ, roadEndZ, (i + 1) / rSteps);
        const zMid = 0.5 * (z + zNext);
        if (Math.abs(zMid - RIVER_Z) > RIVER_HALF_W + 2.0) {
          const a = i * 3;
          // Linke Straßenspur + Rechte Straßenspur (3 Vertices breit!)
          rIdx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
          rIdx.push(a + 1, a + 2, a + 4, a + 2, a + 5, a + 4);
        }
      }
    }
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(rUvs, 2));
    roadGeo.setIndex(rIdx);
    roadGeo.computeVertexNormals();
    const countryRoadMesh = new THREE.Mesh(roadGeo, mudRoadMat);
    countryRoadMesh.receiveShadow = false;
    countryRoadMesh.renderOrder = 2;
    countryRoadMesh.userData.noMerge = true;
    worldGroup.add(countryRoadMesh);
    worldGroup.add(buildInstancedMesh(new THREE.DodecahedronGeometry(0.55, 0), castleMossyMat, kerbInsts, false, false));
  }

  // =========================================================================
  // 2. 3× GRÖSSERES KÖNIGLICHES FEUERSCHLOSS MIT OFFENEM, BEGEHBAREM THRONSAAL!
  // =========================================================================
  {
    const castleStoneInsts: InstanceTransform[] = [];
    const castleTrimInsts: InstanceTransform[] = [];
    const castleRedInsts: InstanceTransform[] = [];
    const castleRoofInsts: InstanceTransform[] = [];
    const castleGoldInsts: InstanceTransform[] = [];
    const castleWinInsts: InstanceTransform[] = [];
    const castleGateLeafInsts: InstanceTransform[] = [];

    // 2A. Massiver stufiger Festungsfelsen (openEnded = true -> Null Z-Fighting mit baileyDeck!)
    const rockBase = new THREE.Mesh(new THREE.CylinderGeometry(107, CASTLE_ROCK_R + 4, CASTLE_TIER1_Y + 2.5, 36, 1, true), castleRockMat);
    rockBase.position.y = CASTLE_TIER1_Y / 2 - 1.25;
    rockBase.receiveShadow = true;
    worldGroup.add(rockBase);

    // Äußeres Burghof-Ringdeck (RingGeometry 74.6..106.8m -> keine versteckte Scheibe unter Tier 2!)
    const baileyDeck = new THREE.Mesh(new THREE.RingGeometry(74.6, 106.8, 36), royalFloorMat);
    baileyDeck.rotation.x = -Math.PI / 2;
    baileyDeck.position.y = CASTLE_TIER1_Y;
    baileyDeck.receiveShadow = true;
    worldGroup.add(baileyDeck);
    walkableMeshes.push(baileyDeck);

    // Tier 2: Königliches Palast-Plateau (openEnded = true -> Null Z-Fighting mit palacePlateau!)
    const tier2Base = new THREE.Mesh(new THREE.CylinderGeometry(75, 79, CASTLE_TIER2_Y - CASTLE_TIER1_Y, 32, 1, true), castleWallMat);
    tier2Base.position.y = (CASTLE_TIER1_Y + CASTLE_TIER2_Y) / 2;
    tier2Base.receiveShadow = true;
    tier2Base.castShadow = true;
    worldGroup.add(tier2Base);

    const palacePlateau = new THREE.Mesh(new THREE.CircleGeometry(75.2, 32), royalFloorMat);
    palacePlateau.rotation.x = -Math.PI / 2;
    palacePlateau.position.y = CASTLE_TIER2_Y;
    palacePlateau.receiveShadow = true;
    worldGroup.add(palacePlateau);
    walkableMeshes.push(palacePlateau);

    // HeightZones für Schloss-Plateaus, Große Treppe (z = 99.0 -> 73.5 überlappend) & Thron-Podest
    heightZones.push({
      minX: -112,
      maxX: 112,
      minZ: -112,
      maxZ: 112,
      getHeight: (x, z) => {
        const r = Math.hypot(x, z);
        if (Math.abs(x) <= 12.2 && z >= -40.5 && z <= -26.5) {
          const t = THREE.MathUtils.clamp((-27.0 - z) / 6.0, 0, 1);
          return CASTLE_TIER2_Y + t * 2.4;
        }
        // Treppe ZUERST prüfen mit sauberem Überlauf oben (73.5) und unten (99.0) gegen Durchfallen!
        if (Math.abs(x) <= 11.8 && z >= 73.5 && z <= 99.0) {
          const t = THREE.MathUtils.clamp((98.5 - z) / 24.0, 0, 1);
          return CASTLE_TIER1_Y + t * (CASTLE_TIER2_Y - CASTLE_TIER1_Y);
        }
        if (r <= 75.5) return CASTLE_TIER2_Y;
        if (r <= 107.2) return CASTLE_TIER1_Y;
        return -999;
      },
    });

    // 2B. Äußere Schloss-Ringmauer (r = 103.5m) mit 4 offenen Riesen-Portalen & 12 Bastionstürmen
    const castleWallSegs = 36;
    for (let i = 0; i < castleWallSegs; i++) {
      const a0 = (i / castleWallSegs) * Math.PI * 2;
      const a1 = ((i + 1) / castleWallSegs) * Math.PI * 2;
      const midA = (a0 + a1) / 2;
      const mx = Math.cos(midA) * 103.5;
      const mz = Math.sin(midA) * 103.5;

      // 4 monumentale Portal-Öffnungen bei N/S/E/W komplett frei lassen!
      if (Math.abs(mx) < 16.0 || Math.abs(mz) < 16.0) continue;

      const segLen = 2 * 103.5 * Math.sin(Math.PI / castleWallSegs) + 1.6;
      const rotY = Math.atan2(mx, mz);
      castleStoneInsts.push({ x: mx, y: CASTLE_TIER1_Y + 5.2, z: mz, sx: segLen, sy: 10.4, sz: 4.0, ry: rotY });
      castleTrimInsts.push({ x: mx, y: CASTLE_TIER1_Y + 10.7, z: mz, sx: segLen + 0.3, sy: 1.0, sz: 4.5, ry: rotY });
      colliders.push(createBoxCollider(mx, CASTLE_TIER1_Y + 5.2, mz, 9.5, 10.4, 9.5));

      if (i % 3 === 0) {
        castleStoneInsts.push({ x: mx, y: CASTLE_TIER1_Y + 12.0, z: mz, sx: 8.8, sy: 24.0, sz: 8.8, ry: rotY });
        castleRoofInsts.push({ x: mx, y: CASTLE_TIER1_Y + 29.0, z: mz, sx: 11.2, sy: 11.0, sz: 11.2, ry: rotY + Math.PI / 4 });
        braziers.push({ x: mx, y: CASTLE_TIER1_Y + 24.5, z: mz, scale: 1.85, phase: i * 0.7 });
      }
    }

    // 4 Monumentale Zwillings-Portal-Türme am äußeren Burghof (Offene Durchfahrt 15.5m breit + geöffnete Torflügel!)
    for (const [gx, gz, rotY] of [
      [0, 103.5, 0],
      [0, -103.5, Math.PI],
      [103.5, 0, Math.PI / 2],
      [-103.5, 0, -Math.PI / 2],
    ] as [number, number, number][]) {
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const inX = -sinR;
      const inZ = -cosR;
      for (const side of [-1, 1]) {
        const tx = gx + cosR * side * 12.0;
        const tz = gz - sinR * side * 12.0;
        castleStoneInsts.push({ x: tx, y: CASTLE_TIER1_Y + 15.0, z: tz, sx: 9.2, sy: 30.0, sz: 9.2, ry: rotY });
        castleRoofInsts.push({ x: tx, y: CASTLE_TIER1_Y + 36.0, z: tz, sx: 11.6, sy: 13.0, sz: 11.6, ry: rotY + Math.PI / 4 });
        castleGoldInsts.push({ x: tx, y: CASTLE_TIER1_Y + 43.2, z: tz, sx: 0.55, sy: 5.0, sz: 0.55, ry: rotY });
        braziers.push({ x: tx, y: CASTLE_TIER1_Y + 30.8, z: tz, scale: 2.1, phase: tx * 0.1 });
        colliders.push(createBoxCollider(tx, CASTLE_TIER1_Y + 15.0, tz, 9.6, 30.0, 9.6));

        const lx = gx + cosR * side * 7.2 + inX * 2.2;
        const lz = gz - sinR * side * 7.2 + inZ * 2.2;
        castleGateLeafInsts.push({ x: lx, y: CASTLE_TIER1_Y + 5.4, z: lz, sx: 5.2, sy: 10.6, sz: 0.7, ry: rotY + side * 1.15 });
      }
      castleTrimInsts.push({ x: gx, y: CASTLE_TIER1_Y + 18.0, z: gz, sx: 24.0, sy: 4.5, sz: 6.2, ry: rotY });
      if (gz > 50) {
        addCastleBanner(gx - 12.0, CASTLE_TIER1_Y + 19.5, gz + 4.7, 3.2, 10.5, 1, 0);
        addCastleBanner(gx + 12.0, CASTLE_TIER1_Y + 19.5, gz + 4.7, 3.2, 10.5, 1, 0);
      }
    }
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), darkTimberMat, castleGateLeafInsts, true, true));

    // 2C. Große Zeremonien-Treppe zum Palast-Plateau (z = 98.0 -> 74.5, y = 10.5 -> 20.0m, 24 begehbare Stufen!)
    const stairSteps = 24;
    for (let s = 0; s < stairSteps; s++) {
      const t = (s + 0.5) / stairSteps;
      const sy = CASTLE_TIER1_Y + t * (CASTLE_TIER2_Y - CASTLE_TIER1_Y);
      const sz = 98.0 - t * 23.5;
      castleTrimInsts.push({ x: 0, y: sy - 0.32, z: sz, sx: 22.0, sy: 0.68, sz: 1.2, ry: 0 });
    }
    const stairWalkRamp = new THREE.Mesh(new THREE.BoxGeometry(22.0, 1.0, 24.5), castleTrimMat);
    stairWalkRamp.position.set(0, (CASTLE_TIER1_Y + CASTLE_TIER2_Y) * 0.5 - 0.5, 86.25);
    stairWalkRamp.rotation.x = Math.atan2(CASTLE_TIER2_Y - CASTLE_TIER1_Y, 23.5);
    stairWalkRamp.visible = false;
    worldGroup.add(stairWalkRamp);
    walkableMeshes.push(stairWalkRamp);

    for (const side of [-11.8, 11.8]) {
      castleStoneInsts.push({ x: side, y: (CASTLE_TIER1_Y + CASTLE_TIER2_Y) / 2 + 1.2, z: 86.25, sx: 2.0, sy: 12.0, sz: 24.5, ry: 0 });
      colliders.push(createBoxCollider(side, CASTLE_TIER1_Y + 6.0, 86.25, 2.2, 14.0, 24.5));
      braziers.push({ x: side, y: CASTLE_TIER1_Y + 3.2, z: 97.6, scale: 1.4, phase: side });
      braziers.push({ x: side, y: CASTLE_TIER2_Y + 1.5, z: 74.8, scale: 1.5, phase: side + 2 });
    }

    // 2D. BEGEHBARER PALAST-KOMPLEX: GROSSE HALLE & THRONSAAL (52m × 90m, INNEN 100% BEGEHBAR!)
    const hallFloorY = CASTLE_TIER2_Y;
    const hallH = 24.0;
    const hallMidY = hallFloorY + hallH / 2;

    castleStoneInsts.push({ x: -26.0, y: hallMidY, z: 1.0, sx: 3.2, sy: hallH, sz: 90.0, ry: 0 });
    castleStoneInsts.push({ x: 26.0, y: hallMidY, z: 1.0, sx: 3.2, sy: hallH, sz: 90.0, ry: 0 });
    colliders.push(createBoxCollider(-26.0, hallMidY, 1.0, 3.4, hallH, 90.0));
    colliders.push(createBoxCollider(26.0, hallMidY, 1.0, 3.4, hallH, 90.0));

    castleStoneInsts.push({ x: 0, y: hallMidY, z: -44.0, sx: 55.0, sy: hallH, sz: 3.4, ry: 0 });
    colliders.push(createBoxCollider(0, hallMidY, -44.0, 55.0, hallH, 3.4));

    castleStoneInsts.push({ x: -18.0, y: hallMidY, z: 46.0, sx: 18.0, sy: hallH, sz: 3.4, ry: 0 });
    castleStoneInsts.push({ x: 18.0, y: hallMidY, z: 46.0, sx: 18.0, sy: hallH, sz: 3.4, ry: 0 });
    colliders.push(createBoxCollider(-18.0, hallMidY, 46.0, 18.0, hallH, 3.4));
    colliders.push(createBoxCollider(18.0, hallMidY, 46.0, 18.0, hallH, 3.4));
    // Hoher Portal-Sturz über der 15m hohen offenen Tür (y = 35..44m)
    castleTrimInsts.push({ x: 0, y: hallFloorY + 19.5, z: 46.0, sx: 20.0, sy: 9.0, sz: 4.2, ry: 0 });
    castleGoldInsts.push({ x: 0, y: hallFloorY + 15.2, z: 48.0, sx: 18.5, sy: 0.9, sz: 0.8, ry: 0 });

    // Gewölbedecke & monumentales Palast-Dach (y = 44m+)
    castleTrimInsts.push({ x: 0, y: hallFloorY + hallH + 1.0, z: 1.0, sx: 56.0, sy: 2.2, sz: 92.0, ry: 0 });
    // Großes rotes Satteldach über der Großen Halle!
    const palaceRoof = new THREE.Mesh(createGableRoofGeometry(), fireRoofMat);
    palaceRoof.position.set(0, hallFloorY + hallH + 2.0, 1.0);
    palaceRoof.rotation.y = Math.PI / 2;
    palaceRoof.scale.set(88.0, 18.5, 52.0);
    palaceRoof.castShadow = true;
    worldGroup.add(palaceRoof);

    // Äußere Strebepfeiler (Flying Buttresses) entlang West- & Ost-Fassade
    for (let bz = -36; bz <= 36; bz += 12) {
      for (const side of [-1, 1]) {
        castleStoneInsts.push({ x: side * 31.5, y: hallFloorY + 10.5, z: bz, sx: 4.2, sy: 21.0, sz: 3.0, ry: 0 });
        castleTrimInsts.push({ x: side * 29.0, y: hallFloorY + 17.5, z: bz, sx: 6.5, sy: 2.2, sz: 2.2, ry: 0, rz: -side * 0.45 });
        castleRoofInsts.push({ x: side * 31.5, y: hallFloorY + 24.5, z: bz, sx: 4.8, sy: 7.0, sz: 4.8, ry: Math.PI / 4 });
      }
    }

    // --- INNENRAUM DES THRONSAALS: SÄULEN, TEPPICH, BUNTGLAS, KRONLEUCHTER & THRON! ---
    // 1. 76m langer königlicher Prachtteppich (+0.10m über Marmor, kein Z-Fighting!)
    const royalCarpet = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 76.0), carpetMat);
    royalCarpet.rotation.x = -Math.PI / 2;
    royalCarpet.position.set(0, hallFloorY + 0.1, 9.5);
    royalCarpet.receiveShadow = true;
    worldGroup.add(royalCarpet);

    // 2. 16 Hohe Innensäulen mit goldenen Kapitellen + seitliche Galerien (y = 31m) + Innen-Feuerschalen!
    for (let cz = -32; cz <= 38; cz += 10) {
      for (const side of [-1, 1]) {
        castleTrimInsts.push({ x: side * 15.5, y: hallMidY, z: cz, sx: 2.1, sy: hallH, sz: 2.1, ry: 0 });
        castleGoldInsts.push({ x: side * 15.5, y: hallFloorY + hallH - 1.2, z: cz, sx: 2.8, sy: 1.2, sz: 2.8, ry: 0 });
        castleGoldInsts.push({ x: side * 15.5, y: hallFloorY + 0.6, z: cz, sx: 2.7, sy: 1.2, sz: 2.7, ry: 0 });
        colliders.push(createBoxCollider(side * 15.5, hallMidY, cz, 2.3, hallH, 2.3));

        if (Math.abs(cz) % 20 === 12 || cz === 38) {
          braziers.push({ x: side * 11.8, y: hallFloorY + 1.6, z: cz, scale: 0.95, phase: cz * 0.3 + side });
          castleTrimInsts.push({ x: side * 11.8, y: hallFloorY + 0.8, z: cz, sx: 1.3, sy: 1.6, sz: 1.3, ry: 0 });
        }
      }
    }
    castleTrimInsts.push({ x: -20.5, y: hallFloorY + 11.5, z: 1.0, sx: 8.5, sy: 1.0, sz: 82.0, ry: 0 });
    castleTrimInsts.push({ x: 20.5, y: hallFloorY + 11.5, z: 1.0, sx: 8.5, sy: 1.0, sz: 82.0, ry: 0 });
    castleGoldInsts.push({ x: -16.4, y: hallFloorY + 12.8, z: 1.0, sx: 0.45, sy: 1.4, sz: 82.0, ry: 0 });
    castleGoldInsts.push({ x: 16.4, y: hallFloorY + 12.8, z: 1.0, sx: 0.45, sy: 1.4, sz: 82.0, ry: 0 });

    // 3. Hohe gotische Buntglasfenster an Ost- & Westwand (+0.18m Abstand zur Wand gegen Flackern!)
    const sgGeo = new THREE.PlaneGeometry(4.4, 14.0);
    const sgInsts: InstanceTransform[] = [];
    for (let wz = -30; wz <= 30; wz += 12) {
      sgInsts.push({ x: -24.18, y: hallFloorY + 14.5, z: wz, sx: 1, sy: 1, sz: 1, ry: Math.PI / 2 });
      sgInsts.push({ x: 24.18, y: hallFloorY + 14.5, z: wz, sx: 1, sy: 1, sz: 1, ry: -Math.PI / 2 });
      sgInsts.push({ x: -27.82, y: hallFloorY + 14.5, z: wz, sx: 1, sy: 1, sz: 1, ry: -Math.PI / 2 });
      sgInsts.push({ x: 27.82, y: hallFloorY + 14.5, z: wz, sx: 1, sy: 1, sz: 1, ry: Math.PI / 2 });
    }
    worldGroup.add(buildInstancedMesh(sgGeo, stainedGlassMat, sgInsts, false, false));

    // Monumentale goldene Buntglas-Rosette über dem Königsthron (klar abgesetzt auf z = -41.9)
    const roseMat = new THREE.MeshBasicMaterial({
      map: roseWindowTex,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const throneRose = new THREE.Mesh(new THREE.CircleGeometry(7.2, 32), roseMat);
    throneRose.position.set(0, hallFloorY + 15.2, -41.9);
    worldGroup.add(throneRose);

    // 4. Hängende eiserne Kronleuchter mit Flammen-Ringen über dem roten Teppich!
    for (let lz = -18; lz <= 30; lz += 16) {
      castleGoldInsts.push({ x: 0, y: hallFloorY + 20.5, z: lz, sx: 0.25, sy: 7.0, sz: 0.25, ry: 0 });
      castleGoldInsts.push({ x: 0, y: hallFloorY + 16.8, z: lz, sx: 5.4, sy: 0.45, sz: 5.4, ry: Math.PI / 4 });
      braziers.push({ x: 0, y: hallFloorY + 17.2, z: lz, scale: 1.05, phase: lz * 0.2 });
    }

    // 5. Stufen-Podest & Königlicher Feuer-Thron am Ende der Halle (ohne Z-Fighting!)
    for (let st = 0; st < 4; st++) {
      const sy = hallFloorY + (st + 1) * 0.6;
      const depth = 13.0 - st * 1.4;
      const cz = -40.4 + depth / 2 + st * 0.04;
      castleTrimInsts.push({ x: 0, y: sy - 0.3, z: cz, sx: 24.0 - st * 1.6, sy: 0.6, sz: depth, ry: 0 });
    }
    const throneY = hallFloorY + 2.4;
    castleGoldInsts.push({ x: 0, y: throneY + 1.0, z: -37.2, sx: 3.4, sy: 2.0, sz: 2.6, ry: 0 });
    castleRedInsts.push({ x: 0, y: throneY + 1.5, z: -36.8, sx: 2.6, sy: 0.7, sz: 2.0, ry: 0 });
    castleGoldInsts.push({ x: 0, y: throneY + 4.4, z: -38.3, sx: 3.6, sy: 6.4, sz: 0.7, ry: 0 });
    castleRedInsts.push({ x: 0, y: throneY + 4.2, z: -37.9, sx: 2.4, sy: 5.0, sz: 0.3, ry: 0 });
    castleGoldInsts.push({ x: -1.8, y: throneY + 2.1, z: -36.8, sx: 0.55, sy: 1.8, sz: 2.4, ry: 0 });
    castleGoldInsts.push({ x: 1.8, y: throneY + 2.1, z: -36.8, sx: 0.55, sy: 1.8, sz: 2.4, ry: 0 });
    colliders.push(createBoxCollider(0, throneY + 2.5, -37.2, 4.0, 6.0, 3.2));

    // Königliche Prachtbanner im Thronsaal & am Außenportal
    addCastleBanner(-7.2, hallFloorY + 18.0, -41.9, 2.8, 11.0, 1, 0);
    addCastleBanner(7.2, hallFloorY + 18.0, -41.9, 2.8, 11.0, 1, 0);
    addCastleBanner(-12.5, hallFloorY + 18.0, 47.9, 3.0, 11.5, 1, 0);
    addCastleBanner(12.5, hallFloorY + 18.0, 47.9, 3.0, 11.5, 1, 0);

    // 2E. 7 GIGANTISCHE KÖNIGLICHE SCHLOSSTÜRME & GOLDENE KUPPELN (BIS y = 148m!)
    const addRoyalSpire = (x: number, z: number, width: number, shaftH: number, roofH: number, hasFlame: boolean) => {
      castleStoneInsts.push({ x, y: hallFloorY + shaftH / 2, z, sx: width, sy: shaftH, sz: width, ry: 0 });
      castleTrimInsts.push({ x, y: hallFloorY + shaftH + 1.0, z, sx: width + 2.2, sy: 2.2, sz: width + 2.2, ry: 0 });
      castleRoofInsts.push({ x, y: hallFloorY + shaftH + 2.0 + roofH / 2, z, sx: width * 1.48, sy: roofH, sz: width * 1.48, ry: Math.PI / 4 });
      castleGoldInsts.push({ x, y: hallFloorY + shaftH + 2.0 + roofH + 3.8, z, sx: 0.7, sy: 8.5, sz: 0.7, ry: 0 });
      for (let side = 0; side < 4; side++) {
        const a = (side * Math.PI) / 2;
        castleWinInsts.push({
          x: x + Math.sin(a) * (width / 2 + 0.12),
          y: hallFloorY + shaftH * 0.76,
          z: z + Math.cos(a) * (width / 2 + 0.12),
          sx: width * 0.22,
          sy: shaftH * 0.24,
          sz: 0.16,
          ry: a,
        });
      }
      if (hasFlame) {
        braziers.push({ x, y: hallFloorY + shaftH + 2.6 + roofH * 0.42, z, scale: 3.1, phase: x * 0.1 + z * 0.1 });
      }
    };

    addRoyalSpire(0, -50.0, 21.0, 82.0, 38.0, true);
    addRoyalSpire(-29.0, 44.0, 13.5, 58.0, 26.0, false);
    addRoyalSpire(29.0, 44.0, 13.5, 58.0, 26.0, true);
    addRoyalSpire(-29.0, -44.0, 14.5, 68.0, 29.0, true);
    addRoyalSpire(29.0, -44.0, 14.5, 68.0, 29.0, true);
    addRoyalSpire(-14.5, 48.0, 8.5, 42.0, 18.0, false);
    addRoyalSpire(14.5, 48.0, 8.5, 42.0, 18.0, false);

    // 2 Goldene Palast-Kuppeln über dem Dach der Großen Halle!
    const domeGeo = new THREE.SphereGeometry(1, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
    const domeInsts: InstanceTransform[] = [
      { x: 0, y: hallFloorY + hallH + 14.0, z: 18.0, sx: 11.5, sy: 12.5, sz: 11.5, ry: 0 },
      { x: 0, y: hallFloorY + hallH + 16.0, z: -18.0, sx: 13.5, sy: 14.5, sz: 13.5, ry: 0 },
    ];
    worldGroup.add(buildInstancedMesh(domeGeo, goldMat, domeInsts, true, false));

    // 2F. KOLOSALLER ROTER SIGNAL-AQUÄDUKT & RIESEN-FEUERTURM IM OSTEN (3× SKALIERT!)
    for (let i = 0; i < 4; i++) {
      const px = 36.0 + i * 11.5;
      castleRedInsts.push({ x: px, y: CASTLE_TIER1_Y + 32.0, z: 6.0, sx: 4.4, sy: 64.0, sz: 5.5, ry: 0 });
      castleRedInsts.push({ x: px + 5.75, y: CASTLE_TIER1_Y + 61.0, z: 6.0, sx: 12.0, sy: 5.2, sz: 5.8, ry: 0 });
    }
    castleRedInsts.push({ x: 84.0, y: CASTLE_TIER1_Y + 40.0, z: 6.0, sx: 15.0, sy: 80.0, sz: 15.0, ry: 0 });
    castleTrimInsts.push({ x: 84.0, y: CASTLE_TIER1_Y + 81.2, z: 6.0, sx: 17.5, sy: 3.0, sz: 17.5, ry: 0 });
    braziers.push({ x: 84.0, y: CASTLE_TIER1_Y + 82.8, z: 6.0, scale: 5.2, phase: 1.1 });
    colliders.push(createBoxCollider(84.0, CASTLE_TIER1_Y + 40.0, 6.0, 15.5, 80.0, 15.5));

    const castleStoneMesh = buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleWallMat, castleStoneInsts, true, true);
    worldGroup.add(castleStoneMesh);
    cameraObstacleMeshes.push(castleStoneMesh);
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleTrimMat, castleTrimInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), crimsonBrickMat, castleRedInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.ConeGeometry(0.72, 1, 4), fireRoofMat, castleRoofInsts, true, false));
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), goldMat, castleGoldInsts, false, false));
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), windowGlowMat, castleWinInsts, false, false));
  }

  // =========================================================================
  // 3. ALLE 25 BRÜCKEN (4 KÖNIGSBRÜCKEN + 16 KANALBRÜCKEN + 4 TORBRÜCKEN + FLUSSBRÜCKE)
  //    GEBATCHT IN NUR 3 INSTANCEDMESHES!
  // =========================================================================
  const bridgeDeckInsts: InstanceTransform[] = [];
  const bridgeRailInsts: InstanceTransform[] = [];
  const bridgePierInsts: InstanceTransform[] = [];
  const canal1Angles = [0, Math.PI / 2, Math.PI, -Math.PI / 2, Math.PI / 4, (3 * Math.PI) / 4, -(3 * Math.PI) / 4, -Math.PI / 4];
  const canal2Angles = canal1Angles;

  {
    const addRadialBridge = (
      id: string,
      label: string,
      angle: number,
      startR: number,
      endR: number,
      startY: number,
      endY: number,
      archRise: number,
      width: number,
      registerAsStoryBridge: boolean
    ) => {
      const dirX = Math.cos(angle);
      const dirZ = Math.sin(angle);
      const span = endR - startR;
      const rotY = Math.atan2(dirX, dirZ);
      const segs = 12;
      const segLen = Math.abs(span) / segs;

      for (let i = 0; i < segs; i++) {
        const t = (i + 0.5) / segs;
        const r = startR + t * span;
        const deckY = THREE.MathUtils.lerp(startY, endY, t) + Math.sin(t * Math.PI) * archRise;
        const bx = dirX * r;
        const bz = dirZ * r;
        const slopePitch = Math.atan2(endY - startY + Math.cos(t * Math.PI) * Math.PI * archRise, span);

        bridgeDeckInsts.push({ x: bx, y: deckY - 0.35, z: bz, sx: width, sy: 0.7, sz: segLen + 0.45, ry: rotY, rx: -slopePitch });
        for (const side of [-1, 1]) {
          const rx = bx - dirZ * side * (width / 2 - 0.35);
          const rz = bz + dirX * side * (width / 2 - 0.35);
          bridgeRailInsts.push({ x: rx, y: deckY + 0.52, z: rz, sx: 0.65, sy: 1.05, sz: segLen + 0.25, ry: rotY, rx: -slopePitch });
        }
      }
      for (const pt of [0.25, 0.5, 0.75]) {
        const pr = startR + pt * span;
        const py = THREE.MathUtils.lerp(startY, endY, pt) + Math.sin(pt * Math.PI) * archRise;
        const pierH = Math.max(2.5, py - WATER_Y + 0.8);
        bridgePierInsts.push({ x: dirX * pr, y: WATER_Y + pierH / 2 - 0.4, z: dirZ * pr, sx: width + 0.4, sy: pierH, sz: 1.8, ry: rotY });
      }

      const midR = (startR + endR) * 0.5;
      const midY = (startY + endY) * 0.5 + archRise;
      if (registerAsStoryBridge) {
        bridges.push({ id, label, center: new THREE.Vector3(dirX * midR, midY, dirZ * midR), radius: 9.5 });
      }

      // Geländer-OBB-Collider links & rechts (Ein-/Ausgänge offen lassen, maxY für Schwebemodus begrenzt!)
      const railHalfLen = Math.max(1.0, Math.abs(span) * 0.5 - 0.6);
      const railMinY = Math.min(startY, endY) - 0.6;
      const railMaxY = Math.max(startY, endY) + archRise + 1.35;
      for (const side of [-1, 1]) {
        const rcx = dirX * midR - dirZ * side * (width * 0.5 - 0.3);
        const rcz = dirZ * midR + dirX * side * (width * 0.5 - 0.3);
        orientedColliders.push({
          cx: rcx,
          cz: rcz,
          halfW: 0.42,
          halfD: railHalfLen,
          rotY,
          minY: railMinY,
          maxY: railMaxY,
        });
      }

      const minR = Math.min(startR, endR);
      const maxR = Math.max(startR, endR);
      heightZones.push({
        minX: Math.min(dirX * startR, dirX * endR) - width * 0.75,
        maxX: Math.max(dirX * startR, dirX * endR) + width * 0.75,
        minZ: Math.min(dirZ * startR, dirZ * endR) - width * 0.75,
        maxZ: Math.max(dirZ * startR, dirZ * endR) + width * 0.75,
        getHeight: (x, z) => {
          const along = x * dirX + z * dirZ;
          const perp = Math.abs(-x * dirZ + z * dirX);
          if (perp <= width * 0.56 && along >= minR - 1.5 && along <= maxR + 1.5) {
            const t = THREE.MathUtils.clamp((along - startR) / span, 0, 1);
            return THREE.MathUtils.lerp(startY, endY, t) + Math.sin(t * Math.PI) * archRise;
          }
          return -999;
        },
      });
    };

    // 4 Gigantische Königsbrücken über den Burggraben (r = 139 -> 106, steigen von 0.2m auf 10.5m!)
    addRadialBridge('royal_bridge_s', t('bridge_royal_s'), Math.PI / 2, 139.0, 106.0, ISLAND_Y, CASTLE_TIER1_Y, 0.9, 14.0, true);
    addRadialBridge('royal_bridge_n', t('bridge_royal_n'), -Math.PI / 2, 139.0, 106.0, ISLAND_Y, CASTLE_TIER1_Y, 0.9, 14.0, true);
    addRadialBridge('royal_bridge_e', t('bridge_royal_e'), 0, 139.0, 106.0, ISLAND_Y, CASTLE_TIER1_Y, 0.9, 14.0, true);
    addRadialBridge('royal_bridge_w', t('bridge_royal_w'), Math.PI, 139.0, 106.0, ISLAND_Y, CASTLE_TIER1_Y, 0.9, 14.0, true);

    // 8 Brücken über Stadtkanal 1 (r = 179..195m)
    canal1Angles.forEach((ang, idx) => {
      const isMain = idx < 4;
      addRadialBridge(`canal1_b_${idx}`, isMain ? t('bridge_canal1_main') : t('bridge_canal1_diag'), ang, CANAL1_INNER_R - 1.2, CANAL1_OUTER_R + 1.2, ISLAND_Y, ISLAND_Y, 1.35, isMain ? 12.0 : 8.4, isMain);
    });

    // 8 Brücken über Stadtkanal 2 (r = 291..307m)
    canal2Angles.forEach((ang, idx) => {
      const isMain = idx < 4;
      addRadialBridge(`canal2_b_${idx}`, isMain ? t('bridge_canal2_main') : t('bridge_canal2_diag'), ang, CANAL2_INNER_R - 1.2, CANAL2_OUTER_R + 1.2, ISLAND_Y, ISLAND_Y, 1.35, isMain ? 12.0 : 8.4, false);
    });

    // 4 Brücken über den Äußeren Festungsgraben (r = 386..402m)
    for (const [idx, ang] of [Math.PI / 2, -Math.PI / 2, 0, Math.PI].entries()) {
      addRadialBridge(`outer_gate_b_${idx}`, t('bridge_outer_gate'), ang, OUTER_MOAT_INNER_R - 2.0, OUTER_MOAT_OUTER_R + 2.0, ISLAND_Y, 0, 0.8, 13.5, false);
    }

    // Alte Steinbrücke & felsige Flussfurt über den Aschenfluss (Hindernis 3: Sprint-Sprung oder Shift-Teleport!)
    const rSegs = 8;
    const rSpan = 28.0;
    const cosB = Math.cos(riverBridgeYaw);
    const sinB = Math.sin(riverBridgeYaw);
    for (let i = 0; i < rSegs; i++) {
      // Nur Nord-Brückenkopf (0,1) und Süd-Brückenkopf (6,7) intakt; Mitte weggespült!
      if (i >= 2 && i <= 5) continue;
      const t = (i + 0.5) / rSegs;
      const localZ = -14.0 + t * rSpan;
      const by = Math.sin(t * Math.PI) * 1.65;
      const bx = riverBridgeX + sinB * localZ;
      const bz = RIVER_Z + cosB * localZ;
      bridgeDeckInsts.push({ x: bx, y: by - 0.3, z: bz, sx: 11.5, sy: 0.65, sz: rSpan / rSegs + 0.25, ry: riverBridgeYaw });
      bridgeRailInsts.push({ x: bx - cosB * 5.4, y: by + 0.5, z: bz + sinB * 5.4, sx: 0.55, sy: 0.95, sz: rSpan / rSegs + 0.15, ry: riverBridgeYaw });
      bridgeRailInsts.push({ x: bx + cosB * 5.4, y: by + 0.5, z: bz - sinB * 5.4, sx: 0.55, sy: 0.95, sz: rSpan / rSegs + 0.15, ry: riverBridgeYaw });
    }
    bridgePierInsts.push({ x: riverBridgeX - sinB * 9.0, y: 0.4, z: RIVER_Z - cosB * 9.0, sx: 12.0, sy: 3.0, sz: 1.8, ry: riverBridgeYaw });
    bridgePierInsts.push({ x: riverBridgeX + sinB * 9.0, y: 0.4, z: RIVER_Z + cosB * 9.0, sx: 12.0, sy: 3.0, sz: 1.8, ry: riverBridgeYaw });

    // Herausstehende geborstene Holzbohlen am Rand beider Brückenköpfe
    for (const endSign of [-1, 1]) {
      for (const offX of [-1.8, 0.2, 1.9]) {
        const pz = endSign * 6.05;
        const px = riverBridgeX + sinB * pz + cosB * offX;
        const pzz = RIVER_Z + cosB * pz - sinB * offX;
        const plank = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.16, 2.2), darkTimberMat);
        plank.position.set(px, 1.14, pzz);
        plank.rotation.set(endSign * 0.16, riverBridgeYaw + offX * 0.08, offX * 0.04);
        worldGroup.add(plank);
      }
    }

    // Begehbarer flacher Moos-Felsbrocken in der Flussmitte (für Sprung oder Shift!)
    {
      const boulderX = riverBridgeX + sinB * 0.1;
      const boulderZ = RIVER_Z + cosB * 0.1;
      const boulderTop = new THREE.Mesh(new THREE.BoxGeometry(5.0, 1.45, 3.4), castleMossyMat);
      boulderTop.position.set(boulderX, 0.2, boulderZ);
      boulderTop.rotation.y = riverBridgeYaw;
      worldGroup.add(boulderTop);
      walkableMeshes.push(boulderTop);

      const boulderBase = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 0), castleRockMat);
      boulderBase.position.set(boulderX, -0.1, boulderZ);
      boulderBase.scale.set(1.25, 0.55, 0.95);
      boulderBase.rotation.y = riverBridgeYaw + 0.4;
      worldGroup.add(boulderBase);
    }

    // Spitze Fluss- & Klippenfelsen an den Flanken und im Flussbett
    for (const [rOffsetZ, rOffsetX, rScaleY] of [
      [-3.2, -5.2, 1.85],
      [2.8, -5.8, 2.15],
      [-2.6, 5.4, 1.95],
      [3.4, 5.1, 2.25],
      [-4.1, -2.5, 1.2],
      [4.0, 2.4, 1.3],
    ] as [number, number, number][]) {
      const rx = riverBridgeX + sinB * rOffsetZ + cosB * rOffsetX;
      const rz = RIVER_Z + cosB * rOffsetZ - sinB * rOffsetX;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(1.15, 2.6 * rScaleY, 6), castleRockMat);
      spire.position.set(rx, -0.25 + rScaleY * 0.72, rz);
      spire.rotation.set(rOffsetX * 0.05, rOffsetZ, rOffsetX * -0.06);
      worldGroup.add(spire);
    }

    heightZones.push({
      minX: riverBridgeX - 20.0,
      maxX: riverBridgeX + 20.0,
      minZ: RIVER_Z - 20.0,
      maxZ: RIVER_Z + 20.0,
      getHeight: (x, z) => {
        const dx = x - riverBridgeX;
        const dz = z - RIVER_Z;
        const localX = dx * cosB - dz * sinB;
        const localZ = dx * sinB + dz * cosB;
        if (Math.abs(localX) <= 2.5 && localZ >= -1.6 && localZ <= 1.8) {
          return 0.92;
        }
        if (Math.abs(localX) <= 6.2 && Math.abs(localZ) >= 5.8 && Math.abs(localZ) <= 14.5) {
          const t = THREE.MathUtils.clamp((localZ + 14.5) / 29.0, 0, 1);
          return Math.sin(t * Math.PI) * 1.65;
        }
        return -999;
      },
    });

    const deckMesh = buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), plazaStoneMat, bridgeDeckInsts, true, true);
    worldGroup.add(deckMesh);
    walkableMeshes.push(deckMesh);
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleTrimMat, bridgeRailInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleMossyMat, bridgePierInsts, false, true));
  }

  // =========================================================================
  // 4. HAFENSTEG (KAPITEL-2-SPUR) & WAHRZEICHEN AM GROSSEN MARKTPLATZ
  // =========================================================================
  const harborClueAngle = 0.62;
  let harborClue!: WorldData['harborClue'];
  {
    const dirX = Math.cos(harborClueAngle);
    const dirZ = Math.sin(harborClueAngle);
    const pierOuterR = CANAL1_OUTER_R + 1.0;
    const pierInnerR = CANAL1_OUTER_R - 8.5;
    const midR = (pierOuterR + pierInnerR) * 0.5;
    const pierDeck = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.36, 10.2), woodMat);
    pierDeck.position.set(dirX * midR, ISLAND_Y - 0.18, dirZ * midR);
    pierDeck.rotation.y = Math.atan2(dirX, dirZ);
    pierDeck.receiveShadow = true;
    worldGroup.add(pierDeck);
    walkableMeshes.push(pierDeck);

    heightZones.push({
      minX: Math.min(dirX * pierOuterR, dirX * pierInnerR) - 4.5,
      maxX: Math.max(dirX * pierOuterR, dirX * pierInnerR) + 4.5,
      minZ: Math.min(dirZ * pierOuterR, dirZ * pierInnerR) - 4.5,
      maxZ: Math.max(dirZ * pierOuterR, dirZ * pierInnerR) + 4.5,
      getHeight: (x, z) => {
        const along = x * dirX + z * dirZ;
        const perp = Math.abs(-x * dirZ + z * dirX);
        if (perp <= 3.1 && along >= pierInnerR && along <= pierOuterR) return ISLAND_Y;
        return -999;
      },
    });

    const cluePos = new THREE.Vector3(dirX * (pierInnerR + 1.8), ISLAND_Y + 0.05, dirZ * (pierInnerR + 1.8));
    const clueGroup = new THREE.Group();
    clueGroup.userData.noMerge = true;
    clueGroup.position.copy(cluePos);
    const crystalMat = createAnimeToonMaterial({ color: 0x9333ea, emissive: 0xa855f7, emissiveIntensity: 1.0, rimColor: 0xf5d0fe, rimStrength: 0.9 });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), crystalMat);
      shard.scale.set(0.65, 1.9, 0.65);
      shard.position.set(Math.cos(a) * 0.6, 0.48, Math.sin(a) * 0.6);
      clueGroup.add(shard);
    }
    worldGroup.add(clueGroup);
    harborClue = { id: 'harbor_shadow_clue', label: t('harbor_clue_label'), position: cluePos, group: clueGroup };
  }

  // Wahrzeichen am Großen Marktplatz (z = 214..224): Königsbrunnen, Gildenhaus, Schmiede & West-Abtei!
  {
    // Königsbrunnen (0, 0.2, 214)
    const fz = 214.0;
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.9, 1.15, 16), castleTrimMat);
    basin.position.set(0, ISLAND_Y + 0.57, fz);
    basin.castShadow = true;
    basin.receiveShadow = true;
    worldGroup.add(basin);
    const fWater = new THREE.Mesh(new THREE.CircleGeometry(3.85, 18), canalWaterMat.material);
    fWater.rotation.x = -Math.PI / 2;
    fWater.position.set(0, ISLAND_Y + 1.02, fz);
    worldGroup.add(fWater);
    const fSpire = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.15, 4.2, 10), goldMat);
    fSpire.position.set(0, ISLAND_Y + 2.2, fz);
    worldGroup.add(fSpire);
    colliders.push(createBoxCollider(0, ISLAND_Y + 1.5, fz, 9.2, 3.6, 9.2));

    // Abenteurer-Gildenhaus (-25, 0.2, 222) mit Giebeldach & Banner
    const gx = -25.0;
    const gz = 222.0;
    const gBase = new THREE.Mesh(new THREE.BoxGeometry(13.0, 4.8, 11.0), castleWallMat);
    gBase.position.set(gx, ISLAND_Y + 2.4, gz);
    gBase.castShadow = true;
    gBase.receiveShadow = true;
    worldGroup.add(gBase);
    const gUpper = new THREE.Mesh(new THREE.BoxGeometry(13.8, 4.6, 11.8), plasterCreamMat);
    gUpper.position.set(gx, ISLAND_Y + 7.1, gz);
    gUpper.castShadow = true;
    worldGroup.add(gUpper);
    const gRoof = new THREE.Mesh(createGableRoofGeometry(), fireRoofMat);
    gRoof.position.set(gx, ISLAND_Y + 9.4, gz);
    gRoof.scale.set(14.0, 5.4, 12.2);
    gRoof.castShadow = true;
    worldGroup.add(gRoof);
    addCastleBanner(gx + 7.0, ISLAND_Y + 7.5, gz, 1.7, 4.4, 1, Math.PI / 2);
    colliders.push(createBoxCollider(gx, ISLAND_Y + 5, gz, 13.6, 11.0, 11.6));
    cameraObstacleMeshes.push(gBase, gUpper);

    // Meisterschmied Torbens Schmiede (+25, 0.2, 222) mit Esse & Amboss
    const sx = 25.0;
    const sz = 222.0;
    const fHouse = new THREE.Mesh(new THREE.BoxGeometry(11.5, 5.0, 10.0), castleMossyMat);
    fHouse.position.set(sx + 2.2, ISLAND_Y + 2.5, sz);
    fHouse.castShadow = true;
    worldGroup.add(fHouse);
    const fRoof = new THREE.Mesh(createGableRoofGeometry(), slateRoofMat);
    fRoof.position.set(sx + 2.2, ISLAND_Y + 5.0, sz);
    fRoof.scale.set(11.8, 4.5, 10.4);
    worldGroup.add(fRoof);
    braziers.push({ x: sx - 4.8, y: ISLAND_Y + 1.5, z: sz - 1.4, scale: 0.72, phase: 2.3 });
    const anvil = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.85, 0.55), ironMat);
    anvil.position.set(sx - 5.2, ISLAND_Y + 0.42, sz + 1.4);
    worldGroup.add(anvil);
    colliders.push(createBoxCollider(sx + 2.2, ISLAND_Y + 4, sz, 11.8, 9.5, 10.4));
    cameraObstacleMeshes.push(fHouse);
  }

  // =========================================================================
  // 5. GIGANTISCHE 5-RING-METROPOLEN-ARCHITEKTUR ("SPIKING DETAIL" STATT WÜRFEL!)
  //    550+ DETAILREICHE MITTELALTERLICHE FACHWERKHÄUSER MIT DISTANCE-LOD (<90m / <180m)
  // =========================================================================
  {
    const gableRoofGeo = createGableRoofGeometry();
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);

    // Basis-Gebäudeteile (sichtbar bis 2500m -> nur 6 globale Draw-Calls für ALLE 550+ Gebäude!)
    const globalBaseStone: InstanceTransform[] = [];
    const globalUpperCream: InstanceTransform[] = [];
    const globalUpperOchre: InstanceTransform[] = [];
    const globalRoofRed: InstanceTransform[] = [];
    const globalRoofSlate: InstanceTransform[] = [];
    const globalRoofThatch: InstanceTransform[] = [];

    // 6 räumliche LOD-Sektoren für <180m Architektur-Trim & <90m Kleindetails!
    interface ChunkBucket {
      cx: number;
      cz: number;
      timbers: InstanceTransform[];   // Fachwerkbalken + Balkone
      dormers: InstanceTransform[];   // Dachgauben (Spiking Detail!)
      chimneys: InstanceTransform[];  // Schornsteine
      windows: InstanceTransform[];   // Warm glühende Fenster
      shutters: InstanceTransform[];  // Fensterläden + Wirtshausschilder (<90m)
      awnings: InstanceTransform[];   // Stoffmarkisen + Blumenkästen (<90m)
      props: InstanceTransform[];     // Zäune (<90m)
      barrels: InstanceTransform[];   // 3D-Holzfässer (wooden_barrel.glb, <90m)
      crates: InstanceTransform[];    // 3D-Holzkisten (wooden_crate.glb, <90m)
      marketStalls: InstanceTransform[]; // 3D-Marktstände (market_stall.glb, <90m)
    }

    const sectorCenters: [number, number][] = [
      [0, 175],     // 0: Inner South
      [0, -175],    // 1: Inner North
      [230, 0],     // 2: Mid/Outer East
      [-230, 0],    // 3: Mid/Outer West
      [0, 315],     // 4: Outer South + Grand Market
      [0, -315],    // 5: Outer North
      [0, VILLAGE_Z], // 6: Startdorf Aschenbach
    ];
    const buckets: ChunkBucket[] = sectorCenters.map(([cx, cz]) => ({
      cx,
      cz,
      timbers: [],
      dormers: [],
      chimneys: [],
      windows: [],
      shutters: [],
      awnings: [],
      props: [],
      barrels: [],
      crates: [],
      marketStalls: [],
    }));

    const pickBucket = (x: number, z: number): ChunkBucket => {
      if (z > 900) return buckets[6];
      let best = buckets[0];
      let bestD = Infinity;
      for (let i = 0; i < 6; i++) {
        const d = (x - buckets[i].cx) ** 2 + (z - buckets[i].cz) ** 2;
        if (d < bestD) {
          bestD = d;
          best = buckets[i];
        }
      }
      return best;
    };

    const awningPalette = [0xb91c1c, 0xd97706, 0x1d4ed8, 0x15803d, 0x7c2d12, 0x6d28d9];

    const addDetailedMedievalHouse = (
      x: number,
      z: number,
      ry: number,
      w: number,
      h: number,
      d: number,
      tier: 'noble' | 'burgher' | 'poor' | 'village',
      seed: number,
      groundY: number
    ) => {
      const b = pickBucket(x, z);
      const isVillage = tier === 'village';
      const isPoor = tier === 'poor' || isVillage;
      const baseH = isVillage ? 0.58 : h * 0.42;
      const upperH = isVillage ? h - baseH : h * 0.58;
      const roofH = isVillage ? 2.2 + (seed % 2) * 0.55 : 2.9 + (seed % 3) * 0.75;

      // 1. Steinernes Erdgeschoss / bemooster Steinsockel
      if (isVillage) {
        globalBaseStone.push({ x, y: groundY + baseH / 2, z, sx: w + 0.14, sy: baseH, sz: d + 0.14, ry });
      } else {
        globalBaseStone.push({ x, y: groundY + baseH / 2, z, sx: w, sy: baseH, sz: d, ry });
      }

      // 2. Vorkragendes Fachwerk-Obergeschoss (im Dorf: verputzte Hüttenwand über Steinsockel!)
      const overhang = isVillage ? 0.08 : isPoor ? 0.25 : 0.68;
      const upperBucket = seed % 2 === 0 ? globalUpperCream : globalUpperOchre;
      upperBucket.push({ x, y: groundY + baseH + upperH / 2, z, sx: w + overhang, sy: upperH, sz: d + overhang, ry });

      // 3. Echtes Satteldach mit Giebel (Schiefer / Rot / Stroh je nach Stadtviertel!)
      const roofBucket = isVillage
        ? globalRoofThatch
        : tier === 'noble'
          ? seed % 2 === 0 ? globalRoofSlate : globalRoofRed
          : tier === 'poor'
            ? seed % 3 === 0 ? globalRoofThatch : globalRoofRed
            : seed % 4 === 0 ? globalRoofSlate : globalRoofRed;
      roofBucket.push({
        x,
        y: groundY + h - 0.08,
        z,
        sx: w + overhang + 0.28,
        sy: roofH,
        sz: d + overhang + 0.28,
        ry,
      });

      const cosR = Math.cos(ry);
      const sinR = Math.sin(ry);
      const frontOff = (d + overhang) * 0.5 + 0.08;
      const fx = x + sinR * frontOff;
      const fz = z + cosR * frontOff;

      // 4. TIER-2 ARCHITECTURAL TRIM (< 180m): Fachwerkbalken, Türen, Dachgauben, Balkone, Schornsteine, Fenster
      if (!isVillage) {
        // Horizontale Gürtel- & Traufbalken
        b.timbers.push({ x, y: groundY + baseH, z, sx: w + overhang + 0.22, sy: 0.34, sz: d + overhang + 0.22, ry });
        b.timbers.push({ x, y: groundY + h - 0.15, z, sx: w + overhang + 0.24, sy: 0.3, sz: d + overhang + 0.24, ry });
        // Vertikale Fachwerk-Eckpfosten an der Front
        for (const px of [-0.46, 0, 0.46]) {
          b.timbers.push({
            x: fx + cosR * (w * px),
            y: groundY + baseH + upperH * 0.5,
            z: fz - sinR * (w * px),
            sx: 0.24,
            sy: upperH,
            sz: 0.24,
            ry,
          });
        }
        // Dachgaube (Spiking Detail auf dem Satteldach!)
        if (!isPoor || seed % 2 === 0) {
          const dormerY = groundY + h + roofH * 0.42;
          const dmOff = d * 0.24;
          b.dormers.push({
            x: x + sinR * dmOff,
            y: dormerY,
            z: z + cosR * dmOff,
            sx: 1.85,
            sy: 1.75,
            sz: 2.1,
            ry,
          });
        }
        // Holzbalkon bei Adels- & Bürgerhäusern!
        if (tier === 'noble' || (tier === 'burgher' && seed % 2 === 0)) {
          b.timbers.push({
            x: x + sinR * (frontOff + 0.55),
            y: groundY + baseH + 0.22,
            z: z + cosR * (frontOff + 0.55),
            sx: w * 0.52,
            sy: 0.28,
            sz: 1.15,
            ry,
          });
          b.timbers.push({
            x: x + sinR * (frontOff + 1.02),
            y: groundY + baseH + 0.85,
            z: z + cosR * (frontOff + 1.02),
            sx: w * 0.52,
            sy: 0.72,
            sz: 0.14,
            ry,
          });
        }
      } else {
        // Dorf-Hütte Fachwerkbalken, Holztür, Fensterläden & Brennholzstapel!
        b.timbers.push({ x, y: groundY + h - 0.1, z, sx: w + overhang + 0.18, sy: 0.22, sz: d + overhang + 0.18, ry });
        for (const px of [-0.46, 0.46]) {
          b.timbers.push({
            x: fx + cosR * (w * px),
            y: groundY + baseH + upperH * 0.5,
            z: fz - sinR * (w * px),
            sx: 0.2,
            sy: upperH,
            sz: 0.2,
            ry,
          });
        }
        // Solide Holztür in der Front + kleiner Balken-Türsturz
        b.shutters.push({
          x: fx - cosR * (w * 0.18) + sinR * 0.04,
          y: groundY + baseH + 0.92,
          z: fz + sinR * (w * 0.18) + cosR * 0.04,
          sx: 1.05,
          sy: 1.85,
          sz: 0.14,
          ry,
        });
        // Warmes Hüttenfenster rechts der Tür mit Holz-Fensterläden
        const vWinX = fx + cosR * (w * 0.22);
        const vWinZ = fz - sinR * (w * 0.22);
        b.windows.push({
          x: vWinX,
          y: groundY + baseH + upperH * 0.52,
          z: vWinZ,
          sx: 0.95,
          sy: 0.88,
          sz: 0.12,
          ry,
        });
        for (const sSide of [-1, 1]) {
          b.shutters.push({
            x: vWinX + cosR * (sSide * 0.62),
            y: groundY + baseH + upperH * 0.52,
            z: vWinZ - sinR * (sSide * 0.62),
            sx: 0.26,
            sy: 0.9,
            sz: 0.14,
            ry,
          });
        }
        // Brennholzstapel / Holzfass vor der Hütte
        if (seed % 2 === 0) {
          b.barrels.push({
            x: fx + cosR * (w * 0.32) + sinR * 0.55,
            y: groundY,
            z: fz - sinR * (w * 0.32) + cosR * 0.55,
            sx: 0.86,
            sy: 0.92,
            sz: 0.86,
            ry: ry + 0.4,
          });
        } else {
          b.crates.push({
            x: fx + cosR * (w * 0.32) + sinR * 0.55,
            y: groundY,
            z: fz - sinR * (w * 0.32) + cosR * 0.55,
            sx: 0.96,
            sy: 0.88,
            sz: 0.92,
            ry,
          });
        }
      }

      // Warm glühendes Fenster + Schornstein (Stadt: Obergeschoss)
      if (!isVillage) {
        b.windows.push({
          x: fx,
          y: groundY + baseH + upperH * 0.52,
          z: fz,
          sx: w * 0.28,
          sy: 1.32,
          sz: 0.12,
          ry,
        });
      }
      if (seed % 2 === 0) {
        b.chimneys.push({
          x: x + cosR * (w * 0.26),
          y: groundY + h + roofH * 0.75,
          z: z - sinR * (w * 0.26),
          sx: 0.85,
          sy: 2.8,
          sz: 0.85,
          ry,
        });
      }

      // 5. TIER-1 SMALL PROPS (< 90m): Fensterläden, Blumenkästen, Stoffmarkisen, Wirtshausschilder, Fässer/Kisten
      if (!isVillage) {
        // Fensterläden links & rechts
        const winW = w * 0.28;
        for (const sSide of [-1, 1]) {
          b.shutters.push({
            x: fx + cosR * (sSide * (winW * 0.5 + 0.24)),
            y: groundY + baseH + upperH * 0.52,
            z: fz - sinR * (sSide * (winW * 0.5 + 0.24)),
            sx: 0.36,
            sy: 1.32,
            sz: 0.14,
            ry,
          });
        }
        // Blumenkasten unterm Fenster
        b.awnings.push({
          x: fx + sinR * 0.2,
          y: groundY + baseH + upperH * 0.52 - 0.78,
          z: fz + cosR * 0.2,
          sx: winW + 0.25,
          sy: 0.32,
          sz: 0.34,
          ry,
          color: seed % 2 === 0 ? 0xdc2626 : 0xf59e0b,
        });
        // Bunte Stoffmarkise im Erdgeschoss (Handwerker/Läden!)
        if (seed % 3 !== 0) {
          b.awnings.push({
            x: x + sinR * (d * 0.5 + 0.95),
            y: groundY + 2.85,
            z: z + cosR * (d * 0.5 + 0.95),
            sx: w * 0.72,
            sy: 0.14,
            sz: 1.95,
            ry,
            rx: 0.28,
            color: awningPalette[seed % awningPalette.length],
          });
        }
        // Wirtshaus-/Handwerkerschild
        if (seed % 4 === 0) {
          b.shutters.push({
            x: fx + cosR * (w * 0.34) + sinR * 0.65,
            y: groundY + baseH - 0.35,
            z: fz - sinR * (w * 0.34) + cosR * 0.65,
            sx: 0.12,
            sy: 0.95,
            sz: 1.25,
            ry,
          });
        }
        // Fass / Kiste vor dem Haus (sauberer Abstand!)
        if (seed % 4 === 1) {
          b.barrels.push({
            x: x + sinR * (d * 0.5 + 1.05) + cosR * (w * 0.32),
            y: groundY,
            z: z + cosR * (d * 0.5 + 1.05) - sinR * (w * 0.32),
            sx: 0.86,
            sy: 0.95,
            sz: 0.86,
            ry: ry + 0.3,
          });
        } else if (seed % 4 === 3) {
          b.crates.push({
            x: x + sinR * (d * 0.5 + 1.05) + cosR * (w * 0.32),
            y: groundY,
            z: z + cosR * (d * 0.5 + 1.05) - sinR * (w * 0.32),
            sx: 0.96,
            sy: 0.98,
            sz: 0.92,
            ry: ry + 0.3,
          });
        }
      }

      if (isVillage) {
        // OBB-Collider exakt entlang der gedrehten Hütten-Fassade (keine überstehenden AABB-Ecken!)
        orientedColliders.push({
          cx: x,
          cz: z,
          halfW: (w + 0.16) * 0.5,
          halfD: (d + 0.16) * 0.5,
          rotY: ry,
          minY: groundY - 0.2,
          maxY: groundY + h + 0.5,
        });
      } else {
        colliders.push(createBoxCollider(x, groundY + h / 2, z, w + 0.35, h, d + 0.35));
      }
    };

    // Prüft alle Hauptstraßen, Diagonal-Zufahrten, Marktplatz & Hafensteg
    const isCitySlotClear = (x: number, z: number): boolean => {
      if (Math.abs(x) < 13.0 || Math.abs(z) < 13.0) return false;
      if (Math.hypot(x, z - 218.0) < 35.0) return false; // Großer Marktplatz + Gildenhaus + Schmiede!
      const ang = Math.atan2(z, x);
      const r = Math.hypot(x, z);
      // Hafensteg-Zufahrt im Südosten frei halten!
      if (Math.abs(ang - harborClueAngle) < 0.12 && r > 180 && r < 222) return false;
      // 4 Diagonal-Brücken-Alleen frei halten!
      for (const dAng of [Math.PI / 4, (3 * Math.PI) / 4, -(3 * Math.PI) / 4, -Math.PI / 4]) {
        const diff = Math.abs(Math.atan2(Math.sin(ang - dAng), Math.cos(ang - dAng)));
        if (diff < 0.068) return false;
      }
      return true;
    };

    // 5 KONZENTRISCHE STADTRINGE (10 dichte konzentrische Häuserreihen = ~560 detaillierte Häuser!)
    const cityHouseRings: [number, number, 'noble' | 'burgher' | 'poor'][] = [
      // Ring 1: Adelsviertel (138..180m)
      [150.0, 46, 'noble'],
      [168.0, 52, 'noble'],
      // Ring 2: Großer Markt & Gilde (194..242m)
      [207.0, 56, 'burgher'],
      [226.0, 62, 'burgher'],
      // Ring 3: Handwerker & Bürger (242..292m) — NEU!
      [254.0, 68, 'burgher'],
      [276.0, 74, 'burgher'],
      // Ring 4: Unterstadt & Handelshöfe (306..346m) — NEU!
      [318.0, 78, 'burgher'],
      [335.0, 82, 'poor'],
      // Ring 5: Ärmeres Außenviertel (346..374m) — NEU!
      [353.0, 84, 'poor'],
      [366.0, 86, 'poor'],
    ];

    let houseSeed = 1;
    for (const [ringR, slots, tier] of cityHouseRings) {
      for (let i = 0; i < slots; i++) {
        const ang = (i / slots) * Math.PI * 2 + (ringR % 13) * 0.012;
        const hx = Math.cos(ang) * ringR;
        const hz = Math.sin(ang) * ringR;
        if (!isCitySlotClear(hx, hz)) continue;

        const scaleF = tier === 'noble' ? 1.18 : tier === 'poor' ? 0.84 : 1.0;
        const w = (6.6 + (houseSeed % 3) * 1.15) * scaleF;
        const d = (6.0 + ((houseSeed + 1) % 3) * 1.05) * scaleF;
        const h = (tier === 'noble' ? 8.6 : tier === 'poor' ? 5.2 : 6.9) + (houseSeed % 4) * 1.15;
        const faceCenter = Math.atan2(-hx, -hz);
        addDetailedMedievalHouse(hx, hz, faceCenter, w, h, d, tier, houseSeed++, ISLAND_Y);
      }
    }

    // Marktstände rund um den Großen Marktplatz (in Bucket 4 -> <90m Detail-Culling!)
    const marketStallSpecs: [number, number, number, number][] = [
      [-13.5, 206.0, 0.55, 0],
      [13.5, 206.0, -0.55, 1],
      [-15.5, 218.0, Math.PI / 2, 2],
      [15.5, 218.0, -Math.PI / 2, 3],
      [-12.5, 231.0, Math.PI - 0.5, 0],
      [12.5, 231.0, Math.PI + 0.5, 1],
      [-6.8, 236.5, Math.PI, 4],
      [6.8, 236.5, Math.PI, 5],
    ];
    for (const [mx, mz, mry] of marketStallSpecs) {
      buckets[4].marketStalls.push({
        x: mx,
        y: ISLAND_Y,
        z: mz,
        sx: 5.43,
        sy: 3.8,
        sz: 3.81,
        ry: mry,
      });
      colliders.push(createBoxCollider(mx, ISLAND_Y + 1.2, mz, 4.3, 2.8, 2.2));
    }
    const marketBarrelSpecs: [number, number, number, number][] = [
      [-15.8, 206.8, 0.3, 0.92],
      [15.8, 206.8, 1.1, 0.9],
      [19.2, 224.2, 0.7, 0.95],
      [-14.6, 231.8, 2.1, 0.88],
    ];
    for (const [bx, bz, bry, bs] of marketBarrelSpecs) {
      buckets[4].barrels.push({ x: bx, y: ISLAND_Y, z: bz, sx: bs * 0.9, sy: bs, sz: bs * 0.9, ry: bry });
    }
    const marketCrateSpecs: [number, number, number, number][] = [
      [-14.5, 214.2, 0.4, 0.92],
      [14.5, 214.2, -0.5, 0.94],
      [-10.2, 234.8, 0.2, 0.88],
    ];
    for (const [cx, cz, cry, cs] of marketCrateSpecs) {
      buckets[4].crates.push({ x: cx, y: ISLAND_Y, z: cz, sx: cs, sy: cs, sz: cs * 0.96, ry: cry });
    }

    // =========================================================================
    // 6. START-DORF "ASCHENBACH" (1.35 KM SÜDLICH) + KAELS HÜTTE + POSTER + PROLOG-HINDERNISSE
    // =========================================================================
    const villageHuts: [number, number, number, number, number][] = [
      // Innerer Dorfkern (größere Fachwerkhäuser rund um die lebendige Dorfkreuzung)
      [-13.5, VILLAGE_Z + 8.5, 1.15, 5.8, 5.0],
      [-14.5, VILLAGE_Z - 8.5, 1.85, 6.0, 5.1],
      [13.8, VILLAGE_Z + 9.0, -1.15, 6.0, 5.1],
      [14.8, VILLAGE_Z - 7.5, -1.95, 6.4, 5.3],
      [-11.5, VILLAGE_Z - 21.5, 0.78, 5.4, 4.7],
      [12.5, VILLAGE_Z - 20.5, -0.82, 5.4, 4.7],
      // Äußerer Rand (kleinere Hütten; Südwest-Rand bleibt offen für Kaels heruntergekommene Hütte!)
      [-26.5, VILLAGE_Z - 14.5, 0.65, 5.0, 4.4],
      [27.5, VILLAGE_Z + 6.5, -1.35, 5.0, 4.5],
      [26.5, VILLAGE_Z - 12.5, -2.05, 4.8, 4.4],
      [14.5, VILLAGE_Z + 25.0, -2.55, 5.0, 4.5],
      [26.0, VILLAGE_Z + 20.5, -2.25, 4.7, 4.2],
    ];

    // 5 schmale Wand-OBBs + öffenbare Tür + leere Innenraum-HeightZone + Baum-/Gras-Aussparung für alle 11 Dorfhäuser!
    const plasterTints = [0xfffaf0, 0xf2e6d0, 0xe8e0d4, 0xf7eee0, 0xe4ddd0, 0xf0e2cc];
    const roofTints = [0xffffff, 0xb87762, 0x9fa8b4, 0xa8826a, 0x8e99a6, 0xc28a6b];
    const villageDoorWoodMat = createAnimeToonMaterial({ color: 0x4b3522, roughness: 0.90 });
    const villageHouseSlotsA: { x: number; z: number; ry: number; sx: number; sy: number; sz: number; idx: number }[] = [];
    const villageHouseSlotsB: { x: number; z: number; ry: number; sx: number; sy: number; sz: number; idx: number }[] = [];

    villageHuts.forEach(([vx, vz, vry, vw, vd], idx) => {
      villageHouseClearances.push([vx, vz, Math.hypot(vw, vd) * 0.5 + 1.8]);
      const isA = idx % 2 === 0;
      const baseW = isA ? 5.5 : 5.1;
      const baseD = isA ? 4.8 : 4.5;
      const sx = vw / baseW;
      const sz = vd / baseD;
      const sy = (sx + sz) * 0.5;
      const gy = sampleTerrainMeshHeight(vx, vz);
      const houseBaseY = gy - 0.12;
      const halfW = vw * 0.5;
      const halfD = vd * 0.5;
      const wallT = 0.28;
      const wallMinY = houseBaseY - 0.25;
      const wallMaxY = houseBaseY + (isA ? 4.75 : 4.25) * sy;

      const doorLocalX = (isA ? -0.18 : 0.0) * sx;
      const doorW = (isA ? 1.34 : 1.42) * sx;
      const floorY = (isA ? 0.36 : 0.30) * sy;
      const doorH = (isA ? 2.26 : 2.22) * sy;
      const doorLeftX = doorLocalX - doorW * 0.5;
      const doorRightX = doorLocalX + doorW * 0.5;

      const sinR = Math.sin(vry);
      const cosR = Math.cos(vry);
      const toW = (lx: number, lz: number): [number, number] => [
        vx + lx * cosR + lz * sinR,
        vz - lx * sinR + lz * cosR,
      ];
      const pushLocalWallOBB = (
        lx: number,
        lz: number,
        hw: number,
        hd: number,
        minY = wallMinY,
        maxY = wallMaxY
      ): OrientedBoxCollider => {
        const [cx, cz] = toW(lx, lz);
        const col: OrientedBoxCollider = { cx, cz, halfW: hw, halfD: hd, rotY: vry, minY, maxY };
        orientedColliders.push(col);
        return col;
      };

      // 1-3: Rückwand, linke Seitenwand, rechte Seitenwand
      pushLocalWallOBB(0, -halfD + wallT * 0.5, halfW + 0.08, wallT * 0.5);
      pushLocalWallOBB(-halfW + wallT * 0.5, 0, wallT * 0.5, halfD + 0.08);
      pushLocalWallOBB(halfW - wallT * 0.5, 0, wallT * 0.5, halfD + 0.08);

      // 4-5: Vorderwand links & rechts neben der Türöffnung
      const frontLeftW = doorLeftX - (-halfW - 0.08);
      if (frontLeftW > 0.08) {
        pushLocalWallOBB(-halfW - 0.08 + frontLeftW * 0.5, halfD - wallT * 0.5, frontLeftW * 0.5, wallT * 0.5);
      }
      const frontRightW = (halfW + 0.08) - doorRightX;
      if (frontRightW > 0.08) {
        pushLocalWallOBB(doorRightX + frontRightW * 0.5, halfD - wallT * 0.5, frontRightW * 0.5, wallT * 0.5);
      }

      // Dynamischer Tür-Collider (standardmäßig geschlossen -> blockiert den Durchgang!)
      const [doorCx, doorCz] = toW(doorLocalX, halfD - wallT * 0.5);
      const doorCollider: OrientedBoxCollider = {
        cx: doorCx,
        cz: doorCz,
        halfW: doorW * 0.5 + 0.06,
        halfD: 0.20,
        rotY: vry,
        minY: houseBaseY + floorY - 0.25,
        maxY: houseBaseY + floorY + doorH,
        disabled: false,
      };
      orientedColliders.push(doorCollider);

      // Scharnier-Holztür (am linken Türpfosten, schwingt nach innen entlang lokal -Z auf)
      const [hingeX, hingeZ] = toW(doorLeftX, halfD - 0.12 * sz);
      const doorWrapper = new THREE.Group();
      doorWrapper.userData.noMerge = true;
      doorWrapper.position.set(hingeX, houseBaseY + floorY, hingeZ);
      doorWrapper.rotation.y = vry;

      const houseDoorPivot = new THREE.Group();
      houseDoorPivot.userData.noMerge = true;
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(doorW, doorH, 0.09), villageDoorWoodMat);
      leaf.position.set(doorW * 0.5, doorH * 0.5, 0);
      houseDoorPivot.add(leaf);
      for (const strapFrac of [0.22, 0.78]) {
        const strap = new THREE.Mesh(new THREE.BoxGeometry(doorW - 0.08, 0.09, 0.12), ironMat);
        strap.position.set(doorW * 0.5, doorH * strapFrac, 0);
        houseDoorPivot.add(strap);
      }
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.11, 0.20), ironMat);
      handle.position.set(doorW - 0.16, doorH * 0.47, 0);
      houseDoorPivot.add(handle);
      doorWrapper.add(houseDoorPivot);
      worldGroup.add(doorWrapper);

      const [interactX, interactZ] = toW(doorLocalX, halfD + 0.15);
      const doorObj: InteractiveDoor = {
        id: `village_house_door_${idx}`,
        label: t('interact_door_name'),
        pivot: houseDoorPivot,
        interactPos: new THREE.Vector3(interactX, houseBaseY + floorY, interactZ),
        hingeX,
        hingeZ,
        baseYaw: vry,
        leafWidth: doorW,
        isOpen: false,
        closedAngle: 0,
        openAngle: 1.48,
        currentAngle: 0,
        targetAngle: 0,
        collider: doorCollider,
        setOpen: (open: boolean, immediate = false) => {
          doorObj.isOpen = open;
          doorObj.targetAngle = open ? doorObj.openAngle : doorObj.closedAngle;
          if (immediate) {
            doorObj.currentAngle = doorObj.targetAngle;
            doorObj.pivot.rotation.y = doorObj.currentAngle;
            syncDoorCollider(doorObj);
          }
        },
      };
      syncDoorCollider(doorObj);
      doors.push(doorObj);

      ceilingZones.push({
        cx: vx,
        cz: vz,
        halfW: halfW + 0.1,
        halfD: halfD + 0.1,
        rotY: vry,
        floorY: houseBaseY + floorY,
        ceilingY: houseBaseY + (isA ? 2.84 : 2.74) * sy,
      });

      // Begehbare Innenraum-Bodenhöhe + sanfte Rampe über die Eingangsstufen
      const floorAbsY = houseBaseY + floorY;
      const hzMargin = Math.hypot(halfW, halfD + 1.2 * sz) + 0.5;
      heightZones.push({
        minX: vx - hzMargin,
        maxX: vx + hzMargin,
        minZ: vz - hzMargin,
        maxZ: vz + hzMargin,
        getHeight: (x, z) => {
          const ddx = x - vx;
          const ddz = z - vz;
          const lx = ddx * cosR - ddz * sinR;
          const lz = ddx * sinR + ddz * cosR;
          if (Math.abs(lx) <= halfW + 0.08 && Math.abs(lz) <= halfD + 0.08) {
            return floorAbsY;
          }
          const rampLen = 0.95 * sz;
          if (
            Math.abs(lx - doorLocalX) <= doorW * 0.72 &&
            lz > halfD + 0.08 &&
            lz <= halfD + 0.08 + rampLen
          ) {
            const u = THREE.MathUtils.clamp((lz - (halfD + 0.08)) / rampLen, 0, 1);
            return THREE.MathUtils.lerp(floorAbsY, gy, u);
          }
          return -999;
        },
      });
      villageHouseFootprints.push({ cx: vx, cz: vz, rotY: vry, halfW, halfD });

      // Bei Haus B: nur die 2 schmalen Vordach-Pfosten als Collider (Durchgang in die Tür frei!)
      if (isA) {
        villageHouseSlotsA.push({ x: vx, z: vz, ry: vry, sx, sy, sz, idx });
      } else {
        for (const pSide of [-1, 1]) {
          pushLocalWallOBB(pSide * 0.98 * sx, halfD + 1.08 * sz, 0.18 * sx, 0.18 * sz, houseBaseY - 0.2, houseBaseY + 2.7 * sy);
        }
        villageHouseSlotsB.push({ x: vx, z: vz, ry: vry, sx, sy, sz, idx });
      }

      // Gras-Aussparung inkl. Stufen & Vordach sauber freihalten
      const hutExclR = Math.hypot(vw + 0.5, vd + (isA ? 1.2 : 2.0)) * 0.5 + 0.65;
      grassExclusions.push(new THREE.Vector4(vx, vz, hutExclR * hutExclR, 0));
    });

    const houseLoader = new GLTFLoader();
    const mountVillageHouseBatch = (
      relPath: string,
      slots: { x: number; z: number; ry: number; sx: number; sy: number; sz: number; idx: number }[]
    ) => {
      houseLoader.load(
        resolveAssetUrl(relPath),
        (gltf: GLTF) => {
          for (const slot of slots) {
            const clone = gltf.scene.clone(true);
            clone.userData.noMerge = true;
            const plasterHex = plasterTints[slot.idx % plasterTints.length];
            const roofHex = roofTints[(slot.idx * 5 + 1) % roofTints.length];

            clone.traverse((child) => {
              const mesh = child as THREE.Mesh;
              if (!mesh.isMesh) return;
              mesh.castShadow = false;
              mesh.receiveShadow = true;

              const tuneMat = (orig: THREE.Material): THREE.Material => {
                const mat = orig.clone() as THREE.MeshStandardMaterial;
                const mname = (mat.name || '').toLowerCase();
                mat.metalness = 0.0;
                mat.roughness = Math.max(0.85, mat.roughness ?? 0.9);
                mat.side = THREE.FrontSide;
                if (mname.includes('interior')) {
                  // Innenraum-Materialien ungetönt matt belassen
                } else if (mname.includes('plaster')) {
                  mat.color.setHex(plasterHex);
                } else if (mname.includes('roof')) {
                  mat.color.setHex(roofHex);
                } else if (mname.includes('window')) {
                  mat.emissive.setHex(0xffb454);
                  mat.emissiveIntensity = 0.34;
                  if (mat.map) mat.emissiveMap = mat.map;
                }
                mat.needsUpdate = true;
                return mat;
              };

              mesh.material = Array.isArray(mesh.material)
                ? mesh.material.map(tuneMat)
                : tuneMat(mesh.material);
            });

            // Steinsockel leicht (-0.12 m) versenken, damit am leichten Hang keine Ecke schwebt
            const gy = sampleTerrainMeshHeight(slot.x, slot.z);
            clone.position.set(slot.x, gy - 0.12, slot.z);
            clone.rotation.y = slot.ry;
            clone.scale.set(slot.sx, slot.sy, slot.sz);
            worldGroup.add(clone);
          }
        },
        undefined,
        (err) => {
          console.warn(`[VillageHouse] Konnte "${relPath}" nicht laden:`, err);
        }
      );
    };
    mountVillageHouseBatch('assets/models/medieval_house_a.glb', villageHouseSlotsA);
    mountVillageHouseBatch('assets/models/medieval_house_b.glb', villageHouseSlotsB);
    // Kaels Randhütte, kleiner Acker/Eingang & Lagerfeuer ebenfalls für das GPU-Grasfeld aussparen
    grassExclusions.push(new THREE.Vector4(KAEL_HUT_X, KAEL_HUT_Z, 6.2 * 6.2, 0));
    grassExclusions.push(new THREE.Vector4(KAEL_HUT_X + 6.8, KAEL_HUT_Z + 1.0, 3.2 * 3.2, 0));
    grassExclusions.push(new THREE.Vector4(-3.8, VILLAGE_Z + 11.5, 3.1 * 3.1, 0));

    let kaelHutBarrelPlaceholder: THREE.Mesh | null = null;
    let kaelHutChestPlaceholder: THREE.Mesh | null = null;
    let kaelHutInteriorRef: THREE.Group | null = null;
    let kaelHutBarrelPos: THREE.Vector3 | null = null;
    let kaelHutChestPos: THREE.Vector3 | null = null;
    let parentsInteriorRef: THREE.Group | null = null;
    let parentsTablePlaceholderGroup: THREE.Group | null = null;
    let parentsTablePos: THREE.Vector3 | null = null;
    let kaelTablePlaceholderGroup: THREE.Group | null = null;
    let kaelTablePos: THREE.Vector3 | null = null;
    let kaelLanternPlaceholderGroup: THREE.Group | null = null;
    let kaelLanternPos: THREE.Vector3 | null = null;

    // 6B. BEGEHBARE HERUNTERGEKOMMENE RANDHÜTTE AM SÜDWESTRAND VON ASCHENBACH (Eltern-Ära & Kaels Ära)
    {
      const hutX = KAEL_HUT_X;
      const hutZ = KAEL_HUT_Z;
      const hutGroup = new THREE.Group();
      worldGroup.add(hutGroup);

      // Verwitterte, matte Materialien für Kaels flickschustermäßige Randhütte
      const weatheredPlasterMat = createAnimeToonMaterial({ color: 0xbab09e, roughness: 0.96 });
      const dampPlinthMat = createAnimeToonMaterial({ color: 0x55594c, roughness: 0.96 });
      const patchBoardMat = createAnimeToonMaterial({ color: 0x5c4632, roughness: 0.94 });
      const oldShingleMat = createAnimeToonMaterial({ color: 0x5f4d3b, roughness: 0.95 });
      const shutterMat = createAnimeToonMaterial({ color: 0x4b3b2c, roughness: 0.94 });
      const darkWindowMat = createAnimeToonMaterial({ color: 0x1b1d24, roughness: 0.90 });
      const soilPatchMat = createAnimeToonMaterial({ color: 0x4c3a28, roughness: 0.98 });
      const stalkMat = createAnimeToonMaterial({ color: 0x766c3e, roughness: 0.94 });

      // Holzdielen-Boden (Top y = 0.08) + leicht schiefe Eingangsschwelle
      const hutFloor = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.16, 7.2), woodMat);
      hutFloor.position.set(hutX, 0.0, hutZ);
      hutGroup.add(hutFloor);
      walkableMeshes.push(hutFloor);

      const stoop = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.08, 1.55), patchBoardMat);
      stoop.position.set(hutX, 0.04, hutZ - 4.2);
      stoop.rotation.y = 0.025;
      hutGroup.add(stoop);

      heightZones.push({
        minX: hutX - 4.3,
        maxX: hutX + 4.3,
        minZ: hutZ - 4.8,
        maxZ: hutZ + 3.7,
        getHeight: (_x, z) => (z < hutZ - 3.6 ? 0.04 : 0.08),
      });

      // Solide verwitterte Wände + Türpfosten + saubere Türöffnung im Norden (z = hutZ - 3.55)
      const addHutWall = (wx: number, wy: number, wz: number, ww: number, wh: number, wd: number, addCol = true) => {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, wh, wd), weatheredPlasterMat);
        wall.position.set(wx, wy, wz);
        hutGroup.add(wall);
        cameraObstacleMeshes.push(wall);
        if (addCol) colliders.push(createBoxCollider(wx, wy, wz, ww, wh, wd));
      };
      addHutWall(hutX - 4.1, 1.85, hutZ, 0.28, 3.6, 7.2); // Westwand
      addHutWall(hutX + 4.1, 1.85, hutZ, 0.28, 3.6, 7.2); // Ostwand
      addHutWall(hutX, 1.85, hutZ + 3.55, 8.4, 3.6, 0.28); // Südwand
      addHutWall(hutX - 2.75, 1.85, hutZ - 3.55, 2.95, 3.6, 0.28); // Nordwand West
      addHutWall(hutX + 2.75, 1.85, hutZ - 3.55, 2.95, 3.6, 0.28); // Nordwand Ost
      addHutWall(hutX, 3.18, hutZ - 3.55, 2.6, 0.96, 0.28, false); // Türsturz (Unterkante y=2.70)

      // Feuchter, moosiger Steinsockel rund um alle 4 Außenwände (Nord-Türöffnung frei!)
      const addPlinth = (px: number, pz: number, pw: number, pd: number) => {
        const pl = new THREE.Mesh(new THREE.BoxGeometry(pw, 0.48, pd), dampPlinthMat);
        pl.position.set(px, 0.24, pz);
        hutGroup.add(pl);
      };
      addPlinth(hutX - 4.12, hutZ, 0.36, 7.36);
      addPlinth(hutX + 4.12, hutZ, 0.36, 7.36);
      addPlinth(hutX, hutZ + 3.57, 8.56, 0.36);
      addPlinth(hutX - 2.76, hutZ - 3.57, 3.04, 0.36);
      addPlinth(hutX + 2.76, hutZ - 3.57, 3.04, 0.36);

      // Türpfosten & verwitterte Eckbalken
      for (const jSide of [-1, 1]) {
        const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.13, 2.64, 0.34), darkTimberMat);
        jamb.position.set(hutX + jSide * 1.21, 1.4, hutZ - 3.55);
        hutGroup.add(jamb);
      }
      for (const sx of [-4.08, 4.08]) {
        for (const sz of [-3.52, 3.52]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.65, 0.32), darkTimberMat);
          post.position.set(hutX + sx, 1.85, hutZ + sz);
          hutGroup.add(post);
        }
      }

      // Ungleiche Flick-Bretter an den Außenwänden (heruntergekommener Look!)
      const addPatchBoard = (x: number, y: number, z: number, w: number, h: number, ry: number, rz: number) => {
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.06), patchBoardMat);
        b.position.set(x, y, z);
        b.rotation.set(0, ry, rz);
        hutGroup.add(b);
      };
      addPatchBoard(hutX + 2.45, 1.15, hutZ - 3.71, 1.35, 0.34, 0, -0.06);
      addPatchBoard(hutX + 2.65, 0.84, hutZ - 3.72, 1.15, 0.24, 0, 0.04);
      addPatchBoard(hutX - 3.15, 0.92, hutZ - 3.71, 0.95, 0.28, 0, 0.07);
      addPatchBoard(hutX - 4.26, 2.25, hutZ - 1.45, 1.55, 0.30, Math.PI / 2, 0.05);
      addPatchBoard(hutX - 4.26, 1.15, hutZ + 1.85, 1.80, 0.34, Math.PI / 2, -0.04);
      addPatchBoard(hutX + 4.26, 1.05, hutZ - 1.85, 1.35, 0.28, Math.PI / 2, 0.08);
      addPatchBoard(hutX - 1.65, 1.35, hutZ + 3.71, 1.70, 0.32, 0, 0.05);
      addPatchBoard(hutX + 1.85, 2.35, hutZ + 3.71, 1.45, 0.26, 0, -0.07);

      // Zwei kleine dunkle Fenster mit Rahmen & je einem schief hängenden Holz-Fensterladen
      const addCrookedWindow = (wx: number, wy: number, wz: number, ry: number, sagSide: -1 | 1) => {
        const wg = new THREE.Group();
        wg.position.set(wx, wy, wz);
        wg.rotation.y = ry;
        const pane = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.84, 0.06), darkWindowMat);
        wg.add(pane);
        const frameTop = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.1, 0.12), darkTimberMat);
        frameTop.position.set(0, 0.45, 0.02);
        const frameBot = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.12, 0.16), darkTimberMat);
        frameBot.position.set(0, -0.46, 0.03);
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.86, 0.1), darkTimberMat);
        wg.add(frameTop, frameBot, mullion);
        // Intakter Laden + gegenüberliegender schief hängender Laden
        const goodShutter = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.84, 0.06), shutterMat);
        goodShutter.position.set(-sagSide * 0.56, 0, 0.05);
        const sagShutter = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.84, 0.06), shutterMat);
        sagShutter.position.set(sagSide * 0.58, -0.05, 0.06);
        sagShutter.rotation.z = sagSide * -0.18;
        wg.add(goodShutter, sagShutter);
        hutGroup.add(wg);
      };
      addCrookedWindow(hutX - 2.65, 1.88, hutZ - 3.70, Math.PI, 1);
      addCrookedWindow(hutX + 4.25, 1.88, hutZ + 0.65, Math.PI / 2, -1);

      // Echte Scharnier-Haustür: Drehpunkt exakt am Innen-Westpfosten, schwingt nach innen (+Z) ohne Wand-Clipping!
      const doorPivot = new THREE.Group();
      doorPivot.userData.noMerge = true;
      doorPivot.position.set(hutX - 1.14, 0.08, hutZ - 3.4);
      const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(2.26, 2.55, 0.1), woodMat);
      doorLeaf.position.set(1.13, 1.275, -0.05);
      doorPivot.add(doorLeaf);
      for (const barY of [0.55, 1.95]) {
        const strap = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.12, 0.13), ironMat);
        strap.position.set(1.13, barY, -0.05);
        doorPivot.add(strap);
      }
      const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.2), goldMat);
      doorHandle.position.set(2.04, 1.15, -0.05);
      doorPivot.add(doorHandle);
      doorPivot.rotation.y = -1.48;
      hutGroup.add(doorPivot);

      // 100 % dichtes Satteldach (/\) — Vorzeichen korrigiert!
      // Rechte-Hand-Regel um +X: y' = -z * sin(rx)
      // Nord-Fläche (-z) mit rx = -roofPitch -> Innenkante (+z) steigt zum First auf y = 5.63!
      // Süd-Fläche (+z) mit rx = +roofPitch -> Innenkante (-z) steigt zum First auf y = 5.63!
      const roofPitch = 0.48;
      const hutRoofN = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.22, 4.78), oldShingleMat);
      hutRoofN.position.set(hutX, 4.54, hutZ - 2.10);
      hutRoofN.rotation.x = -roofPitch;
      hutGroup.add(hutRoofN);

      const hutRoofS = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.22, 4.78), oldShingleMat);
      hutRoofS.position.set(hutX, 4.54, hutZ + 2.10);
      hutRoofS.rotation.x = roofPitch;
      hutGroup.add(hutRoofS);

      // Durchgehender Firstbalken schließt die Dachspitze vollständig
      const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(9.65, 0.28, 0.30), darkTimberMat);
      ridgeBeam.position.set(hutX, 5.62, hutZ);
      hutGroup.add(ridgeBeam);

      // Subtile Quer-Latten & verwitterte Flicken auf beiden Dachflächen (ohne Z-Fighting)
      const roofPatchDarkMat = createAnimeToonMaterial({ color: 0x4c3d2f, roughness: 0.96 });
      const roofPatchLightMat = createAnimeToonMaterial({ color: 0x6d5a45, roughness: 0.96 });
      const addRoofSlopeDetail = (
        side: -1 | 1,
        xOff: number,
        slopeDist: number,
        w: number,
        len: number,
        thick: number,
        mat: THREE.Material,
        yawJitter = 0
      ) => {
        const rx = side * roofPitch;
        const sOff = (slopeDist - 2.39) * side;
        const normOff = 0.11 + thick * 0.5 + 0.005;
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, thick, len), mat);
        m.position.set(
          hutX + xOff,
          4.54 - Math.sin(rx) * sOff + Math.cos(rx) * normOff,
          hutZ + side * 2.10 + Math.cos(rx) * sOff + Math.sin(rx) * normOff
        );
        m.rotation.set(rx, yawJitter, 0);
        hutGroup.add(m);
      };
      for (const side of [-1, 1] as const) {
        for (const sd of [0.9, 2.1, 3.3]) {
          addRoofSlopeDetail(side, 0, sd, 9.3, 0.14, 0.05, darkTimberMat);
        }
      }
      addRoofSlopeDetail(-1, -2.1, 1.55, 1.85, 1.05, 0.06, roofPatchDarkMat, 0.02);
      addRoofSlopeDetail(-1, 1.7, 2.85, 2.25, 0.95, 0.06, roofPatchLightMat, -0.02);
      addRoofSlopeDetail(1, -1.4, 2.65, 2.05, 1.0, 0.06, roofPatchLightMat, 0.025);
      addRoofSlopeDetail(1, 2.25, 1.45, 1.55, 0.9, 0.06, roofPatchDarkMat, -0.02);

      // Überstehende Sparren unter beiden Dachflächen
      for (const rxOff of [-3.8, -1.9, 0.0, 1.9, 3.8]) {
        const rafterN = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 4.86), darkTimberMat);
        rafterN.position.set(hutX + rxOff, 4.41, hutZ - 2.10);
        rafterN.rotation.x = -roofPitch;
        const rafterS = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 4.86), darkTimberMat);
        rafterS.position.set(hutX + rxOff, 4.41, hutZ + 2.10);
        rafterS.rotation.x = roofPitch;
        hutGroup.add(rafterN, rafterS);
      }

      // Geschlossene Giebeldreiecke (West & Ost) + Windbrett-Balken
      const gableShape = new THREE.Shape();
      gableShape.moveTo(-3.65, 0);
      gableShape.lineTo(3.65, 0);
      gableShape.lineTo(0, 2.02);
      gableShape.closePath();
      const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 0.28, bevelEnabled: false });
      gableGeo.translate(0, 0, -0.14);
      gableGeo.rotateY(Math.PI / 2);

      for (const gSide of [-1, 1]) {
        const gable = new THREE.Mesh(gableGeo, weatheredPlasterMat);
        gable.position.set(hutX + gSide * 4.10, 3.60, hutZ);
        hutGroup.add(gable);
        // Windbrett-Balken an beiden Giebelschrägen
        const vergeN = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.20, 4.88), darkTimberMat);
        vergeN.position.set(hutX + gSide * 4.62, 4.50, hutZ - 2.10);
        vergeN.rotation.x = -roofPitch;
        const vergeS = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.20, 4.88), darkTimberMat);
        vergeS.position.set(hutX + gSide * 4.62, 4.50, hutZ + 2.10);
        vergeS.rotation.x = roofPitch;
        hutGroup.add(vergeN, vergeS);
      }

      // Kleiner Flick-Schornstein an der Ostseite
      const chimneyBody = new THREE.Mesh(new THREE.BoxGeometry(0.76, 2.45, 0.78), castleMossyMat);
      chimneyBody.position.set(hutX + 3.45, 5.15, hutZ - 0.35);
      const chimneyCap = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.16, 0.96), dampPlinthMat);
      chimneyCap.position.set(hutX + 3.45, 6.40, hutZ - 0.35);
      hutGroup.add(chimneyBody, chimneyCap);

      // Krummer Rand-Zaun (West, Süd, Ost — nach Norden zum Trampelpfad komplett offen!)
      const addCrookedFenceRun = (x1: number, z1: number, x2: number, z2: number, posts: number) => {
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        const yaw = Math.atan2(dx, dz);
        for (let i = 0; i <= posts; i++) {
          const u = i / posts;
          const px = x1 + dx * u + Math.sin(i * 2.1 + x1) * 0.08;
          const pz = z1 + dz * u + Math.cos(i * 1.7 + z1) * 0.08;
          const py = sampleTerrainMeshHeight(px, pz);
          const pH = 0.88 + (i % 3) * 0.10;
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, pH, 0.16), patchBoardMat);
          post.position.set(px, py + pH * 0.5 - 0.04, pz);
          post.rotation.set(Math.sin(i * 1.3) * 0.08, yaw + 0.1, Math.cos(i * 1.9) * 0.09);
          hutGroup.add(post);
        }
        const mx = (x1 + x2) * 0.5;
        const mz = (z1 + z2) * 0.5;
        const my = sampleTerrainMeshHeight(mx, mz);
        for (const rY of [0.34, 0.68]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, len), patchBoardMat);
          rail.position.set(mx, my + rY, mz);
          rail.rotation.set(Math.sin(rY * 8 + x1) * 0.025, yaw, 0);
          hutGroup.add(rail);
        }
        orientedColliders.push({
          cx: mx,
          cz: mz,
          halfW: 0.22,
          halfD: len * 0.5 + 0.1,
          rotY: yaw,
          minY: -0.2,
          maxY: 1.15,
        });
      };
      addCrookedFenceRun(hutX - 6.6, hutZ - 4.8, hutX - 6.6, hutZ + 5.8, 4); // West
      addCrookedFenceRun(hutX - 6.6, hutZ + 5.8, hutX + 9.2, hutZ + 5.8, 6); // Süd
      addCrookedFenceRun(hutX + 9.2, hutZ + 5.8, hutX + 9.2, hutZ - 3.6, 4); // Ost

      // Kleines ärmliches Ackerfeld direkt östlich neben Kaels Hütte
      const cropBaseX = hutX + 6.9;
      const cropBaseZ = hutZ + 1.2;
      for (let r = 0; r < 4; r++) {
        const rx = cropBaseX - 1.35 + r * 0.90;
        const ry = sampleTerrainMeshHeight(rx, cropBaseZ);
        const furrow = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.08, 4.4), soilPatchMat);
        furrow.position.set(rx, ry + 0.03, cropBaseZ);
        hutGroup.add(furrow);
        for (let s = 0; s < 5; s++) {
          const sz = cropBaseZ - 1.7 + s * 0.85 + Math.sin(r * 3 + s) * 0.12;
          const stalk = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.34 + (s % 2) * 0.12, 4), stalkMat);
          stalk.position.set(rx + Math.cos(s * 2 + r) * 0.08, ry + 0.22, sz);
          stalk.rotation.z = Math.sin(r + s * 1.7) * 0.18;
          hutGroup.add(stalk);
        }
      }

      // -----------------------------------------------------------------------
      // ÄRA A: ELTERN-HÜTTE (für Intro Akte 1-3: Schrank an Südwand, Kamin an Ostwand!)
      // -----------------------------------------------------------------------
      const parentsInteriorGroup = new THREE.Group();
      parentsInteriorGroup.userData.noMerge = true;
      hutGroup.add(parentsInteriorGroup);

      // Großer Doppeltür-Holzkasten mittig an der Südwand -> direkte, freie Sichtlinie auf Raummitte & Haustür!
      const wardrobePos = new THREE.Vector3(hutX - 0.2, 0.08, hutZ + 2.74);
      const cabW = 1.48;
      const cabH = 2.1;
      const cabD = 0.9;
      const cabBack = new THREE.Mesh(new THREE.BoxGeometry(cabW, cabH, 0.1), darkTimberMat);
      cabBack.position.set(wardrobePos.x, wardrobePos.y + cabH / 2, wardrobePos.z + cabD / 2 - 0.04);
      parentsInteriorGroup.add(cabBack);
      const cabTop = new THREE.Mesh(new THREE.BoxGeometry(cabW + 0.08, 0.12, cabD + 0.06), darkTimberMat);
      cabTop.position.set(wardrobePos.x, wardrobePos.y + cabH, wardrobePos.z);
      parentsInteriorGroup.add(cabTop);
      const cabBase = new THREE.Mesh(new THREE.BoxGeometry(cabW, 0.08, cabD), darkTimberMat);
      cabBase.position.set(wardrobePos.x, wardrobePos.y + 0.04, wardrobePos.z);
      parentsInteriorGroup.add(cabBase);
      for (const s of [-1, 1]) {
        const cabSide = new THREE.Mesh(new THREE.BoxGeometry(0.1, cabH, cabD), darkTimberMat);
        cabSide.position.set(wardrobePos.x + s * (cabW / 2 - 0.05), wardrobePos.y + cabH / 2, wardrobePos.z);
        parentsInteriorGroup.add(cabSide);
      }

      const cabinetDoorPivot = new THREE.Group();
      cabinetDoorPivot.userData.noMerge = true;
      cabinetDoorPivot.position.set(wardrobePos.x - 0.66, wardrobePos.y, wardrobePos.z - cabD / 2 + 0.04);
      const cabDoorL = new THREE.Mesh(new THREE.BoxGeometry(0.65, cabH - 0.14, 0.08), woodMat);
      cabDoorL.position.set(0.325, cabH / 2, 0);
      cabinetDoorPivot.add(cabDoorL);
      const cabHandleL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.11), ironMat);
      cabHandleL.position.set(0.58, 1.05, -0.02);
      cabinetDoorPivot.add(cabHandleL);
      parentsInteriorGroup.add(cabinetDoorPivot);

      const cabinetRightDoorPivot = new THREE.Group();
      cabinetRightDoorPivot.userData.noMerge = true;
      cabinetRightDoorPivot.position.set(wardrobePos.x + 0.66, wardrobePos.y, wardrobePos.z - cabD / 2 + 0.04);
      const cabDoorR = new THREE.Mesh(new THREE.BoxGeometry(0.65, cabH - 0.14, 0.08), woodMat);
      cabDoorR.position.set(-0.325, cabH / 2, 0);
      cabinetRightDoorPivot.add(cabDoorR);
      const cabHandleR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.11), ironMat);
      cabHandleR.position.set(-0.58, 1.05, -0.02);
      cabinetRightDoorPivot.add(cabHandleR);
      parentsInteriorGroup.add(cabinetRightDoorPivot);

      // Gemauerter Steinkamin an der Ostwand für klares warmes Licht in Raummitte
      const hearthPos = new THREE.Vector3(hutX + 2.95, 1.15, hutZ - 0.35);
      const hearthBase = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.24, 1.95), castleRockMat);
      hearthBase.position.set(hutX + 3.48, 0.2, hutZ - 0.35);
      const hearthHood = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.5, 1.65), castleMossyMat);
      hearthHood.position.set(hutX + 3.58, 2.45, hutZ - 0.35);
      for (const zSide of [-0.68, 0.68]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.15, 0.36), castleRockMat);
        pillar.position.set(hutX + 3.55, 0.82, hutZ - 0.35 + zSide);
        parentsInteriorGroup.add(pillar);
      }
      const fireOuter = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.65, 6), flameOuterMat);
      fireOuter.position.set(hutX + 3.38, 0.62, hutZ - 0.35);
      const fireInner = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.42, 6), flameInnerMat);
      fireInner.position.set(hutX + 3.36, 0.56, hutZ - 0.35);
      parentsInteriorGroup.add(hearthBase, hearthHood, fireOuter, fireInner);

      // Gewebter Teppich in der Raummitte
      const rugMat = createAnimeToonMaterial({ color: 0x6b2c2a, roughness: 0.94 });
      const centerRug = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.025, 2.6), rugMat);
      centerRug.position.set(hutX, 0.095, hutZ - 0.25);
      parentsInteriorGroup.add(centerRug);

      // Elterntisch + Kerze an der Westwand (komplett aus der Tür- & Kastensichtlinie)
      const pTableGroup = new THREE.Group();
      const pTable = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.1, 1.75), woodMat);
      pTable.position.set(hutX - 2.95, 0.86, hutZ - 0.45);
      pTableGroup.add(pTable);
      for (const lx of [-0.4, 0.4]) {
        for (const lz of [-0.72, 0.72]) {
          const pLeg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.76, 0.09), darkTimberMat);
          pLeg.position.set(hutX - 2.95 + lx, 0.46, hutZ - 0.45 + lz);
          pTableGroup.add(pLeg);
        }
      }
      parentsInteriorGroup.add(pTableGroup);
      parentsInteriorRef = parentsInteriorGroup;
      parentsTablePlaceholderGroup = pTableGroup;
      parentsTablePos = new THREE.Vector3(hutX - 2.95, 0.08, hutZ - 0.45);
      const pCandle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.18, 7), plasterCreamMat);
      pCandle.position.set(hutX - 2.85, 1.0, hutZ - 0.4);
      const pFlame = new THREE.Mesh(new THREE.OctahedronGeometry(0.05, 0), flameInnerMat);
      pFlame.position.set(hutX - 2.85, 1.13, hutZ - 0.4);
      parentsInteriorGroup.add(pCandle, pFlame);

      // Elternbett in der Südost-Ecke
      const pBed = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.36, 2.1), darkTimberMat);
      pBed.position.set(hutX + 2.65, 0.26, hutZ + 2.2);
      const pQuilt = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.14, 1.9), rugMat);
      pQuilt.position.set(hutX + 2.65, 0.48, hutZ + 2.2);
      parentsInteriorGroup.add(pBed, pQuilt);

      // -----------------------------------------------------------------------
      // ÄRA B: KAELS EIGENE KARGE WANDERER-HÜTTE (10.000 Jahre später, eigener Grundriss!)
      // -----------------------------------------------------------------------
      const kaelInteriorGroup = new THREE.Group();
      kaelInteriorGroup.userData.noMerge = true;
      hutGroup.add(kaelInteriorGroup);

      // Rüstungs- & Helm-Tisch im Nordosten (relativ zu hutX/hutZ, Tischplatte Top y = 0.92)
      const helmetTablePos = new THREE.Vector3(hutX + 1.72, 0.08, hutZ - 1.55);
      const kTableGroup = new THREE.Group();
      const tableTop = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.12, 0.96), woodMat);
      tableTop.position.set(helmetTablePos.x, helmetTablePos.y + 0.78, helmetTablePos.z);
      kTableGroup.add(tableTop);
      for (const lx of [-0.68, 0.68]) {
        for (const lz of [-0.38, 0.38]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.76, 0.1), darkTimberMat);
          leg.position.set(helmetTablePos.x + lx, helmetTablePos.y + 0.38, helmetTablePos.z + lz);
          kTableGroup.add(leg);
        }
      }
      kaelInteriorGroup.add(kTableGroup);
      kaelTablePlaceholderGroup = kTableGroup;
      kaelTablePos = helmetTablePos.clone();
      colliders.push(createBoxCollider(helmetTablePos.x, helmetTablePos.y + 0.42, helmetTablePos.z, 1.58, 0.84, 0.90));

      // Helm exakt bündig auf dem Tisch (Skala 1.12 * 0.109 = 0.122m über Hals-Kettenabschluss)
      const tableHelmHomePos = new THREE.Vector3(hutX + 1.56, 0.92 + 0.122, hutZ - 1.32);
      const tableHelmHomeRotY = 0.28;
      const tableHelmetProp = createTableHelmetProp();
      tableHelmetProp.userData.noMerge = true;
      tableHelmetProp.position.copy(tableHelmHomePos);
      tableHelmetProp.rotation.y = tableHelmHomeRotY;
      tableHelmetProp.visible = false;
      kaelInteriorGroup.add(tableHelmetProp);

      // Warme Eisen-Laterne neben dem Helm auf dem Tisch
      const lanternPos = new THREE.Vector3(hutX + 2.24, 1.32, hutZ - 1.7);
      const kLanternGroup = new THREE.Group();
      const lanternBase = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.22, 6), ironMat);
      lanternBase.position.set(hutX + 2.24, 1.03, hutZ - 1.72);
      const lanternGlow = new THREE.Mesh(new THREE.OctahedronGeometry(0.07, 0), flameInnerMat);
      lanternGlow.position.set(hutX + 2.24, 1.07, hutZ - 1.72);
      const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.1, 6), ironMat);
      lanternCap.position.set(hutX + 2.24, 1.24, hutZ - 1.72);
      kLanternGroup.add(lanternBase, lanternCap);
      kaelInteriorGroup.add(kLanternGroup, lanternGlow);
      kaelLanternPlaceholderGroup = kLanternGroup;
      kaelLanternPos = new THREE.Vector3(hutX + 2.24, 0.92, hutZ - 1.72);

      // Schlichte Pritsche an der Südost-Wand
      const kCot = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.32, 2.15), darkTimberMat);
      kCot.position.set(hutX + 2.85, 0.24, hutZ + 1.55);
      const kBlanket = new THREE.Mesh(
        new THREE.BoxGeometry(1.2, 0.12, 1.95),
        createAnimeToonMaterial({ color: 0x2c323d, roughness: 0.92 })
      );
      kBlanket.position.set(hutX + 2.85, 0.44, hutZ + 1.55);
      kaelInteriorGroup.add(kCot, kBlanket);
      colliders.push(createBoxCollider(hutX + 2.85, 0.35, hutZ + 1.55, 1.28, 0.55, 2.10));

      // Waffenständer, Fass & Reise-Truhe entlang der Westwand (exakte Einzel-Collider statt großer Sammel-Box!)
      const rackStand = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.65, 1.25), darkTimberMat);
      rackStand.position.set(hutX - 3.15, 0.9, hutZ + 0.85);
      const kChest = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.56, 1.3), woodMat);
      kChest.position.set(hutX - 2.95, 0.36, hutZ + 2.45);
      const kBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.88, 9), darkTimberMat);
      kBarrel.position.set(hutX - 2.95, 0.52, hutZ - 0.65);
      kaelInteriorGroup.add(rackStand, kChest, kBarrel);
      kaelHutBarrelPlaceholder = kBarrel;
      kaelHutChestPlaceholder = kChest;
      kaelHutInteriorRef = kaelInteriorGroup;
      kaelHutBarrelPos = new THREE.Vector3(hutX - 2.95, 0.08, hutZ - 0.65);
      kaelHutChestPos = new THREE.Vector3(hutX - 2.95, 0.08, hutZ + 2.45);
      trunkColliders.push({ x: hutX - 2.95, z: hutZ - 0.65, radius: 0.36, minY: 0.08, maxY: 0.96 });
      colliders.push(createBoxCollider(hutX - 3.15, 0.9, hutZ + 0.85, 0.42, 1.65, 1.20));
      colliders.push(createBoxCollider(hutX - 2.95, 0.41, hutZ + 2.45, 0.80, 0.66, 1.20));

      const kMat = new THREE.Mesh(
        new THREE.CylinderGeometry(1.35, 1.35, 0.024, 14),
        createAnimeToonMaterial({ color: 0x3b3530, roughness: 0.95 })
      );
      kMat.position.set(hutX + 0.2, 0.092, hutZ + 0.45);
      kaelInteriorGroup.add(kMat);

      const setEra = (era: 'parents' | 'kael') => {
        parentsInteriorGroup.visible = era === 'parents';
        kaelInteriorGroup.visible = era === 'kael';
      };
      setEra('kael');

      const kaelDoorCollider: OrientedBoxCollider = {
        cx: hutX,
        cz: hutZ - 3.55,
        halfW: 1.24,
        halfD: 0.22,
        rotY: 0,
        minY: 0.08,
        maxY: 2.75,
        disabled: false,
      };
      orientedColliders.push(kaelDoorCollider);

      const kaelDoor: InteractiveDoor = {
        id: 'kael_hut_door',
        label: t('interact_door_name'),
        pivot: doorPivot,
        interactPos: new THREE.Vector3(hutX, 0.08, hutZ - 3.55),
        hingeX: hutX - 1.14,
        hingeZ: hutZ - 3.4,
        baseYaw: 0,
        leafWidth: 2.26,
        isOpen: true,
        closedAngle: 0,
        openAngle: -1.48,
        currentAngle: -1.48,
        targetAngle: -1.48,
        collider: kaelDoorCollider,
        setOpen: (open: boolean, immediate = false) => {
          kaelDoor.isOpen = open;
          kaelDoor.targetAngle = open ? kaelDoor.openAngle : kaelDoor.closedAngle;
          kaelHut.doorOpen = open;
          if (immediate) {
            kaelHut.setDoorAngle(kaelDoor.targetAngle);
          }
        },
      };
      syncDoorCollider(kaelDoor);
      doors.push(kaelDoor);

      ceilingZones.push({
        cx: hutX,
        cz: hutZ,
        halfW: 4.2,
        halfD: 3.6,
        rotY: 0,
        floorY: 0.08,
        ceilingY: 3.55,
      });

      kaelHut = {
        center: new THREE.Vector3(hutX, 0.08, hutZ),
        interiorSpawn: new THREE.Vector3(hutX + 0.35, 0.08, hutZ + 0.45),
        doorPivot,
        cabinetDoorPivot,
        cabinetRightDoorPivot,
        cabinetPos: wardrobePos,
        tableHelmProp: tableHelmetProp,
        tableHelmHomePos,
        tableHelmHomeRotY,
        hearthPos,
        lanternPos,
        doorOpen: true,
        setDoorAngle: (radians: number) => {
          doorPivot.rotation.y = radians;
          kaelHut.doorOpen = Math.abs(radians) > 0.35;
          kaelDoor.currentAngle = radians;
          kaelDoor.targetAngle = radians;
          kaelDoor.isOpen = kaelHut.doorOpen;
          syncDoorCollider(kaelDoor);
        },
        setDoorOpen: (open: boolean) => {
          kaelHut.setDoorAngle(open ? -1.48 : 0);
        },
        setCabinetOpen: (leftRad: number, rightRad: number) => {
          cabinetDoorPivot.rotation.y = leftRad;
          cabinetRightDoorPivot.rotation.y = rightRad;
        },
        setEra,
      };
    }

    // 6C. LEUCHTENDES REKRUTIERUNGS-POSTER AM DORFPLATZ ("LEIBWACHE DES KÖNIGS")
    {
      const pCanvas = document.createElement('canvas');
      pCanvas.width = 256;
      pCanvas.height = 320;
      const pCtx = pCanvas.getContext('2d')!;
      pCtx.fillStyle = '#e7d3ad';
      pCtx.fillRect(0, 0, 256, 320);
      pCtx.strokeStyle = '#7c2d12';
      pCtx.lineWidth = 8;
      pCtx.strokeRect(10, 10, 236, 300);
      pCtx.fillStyle = '#b91c1c';
      pCtx.beginPath();
      pCtx.moveTo(128, 28);
      pCtx.lineTo(156, 62);
      pCtx.lineTo(128, 96);
      pCtx.lineTo(100, 62);
      pCtx.closePath();
      pCtx.fill();
      pCtx.fillStyle = '#29170b';
      pCtx.font = 'bold 20px serif';
      pCtx.textAlign = 'center';
      pCtx.fillText(t('poster_canvas_heading'), 128, 128);
      pCtx.font = 'bold 16px serif';
      pCtx.fillStyle = '#7f1d1d';
      pCtx.fillText(t('poster_canvas_dynasty'), 128, 156);
      pCtx.fillStyle = '#1f1610';
      pCtx.font = '14px serif';
      pCtx.fillText(t('poster_canvas_line1'), 128, 196);
      pCtx.fillText(t('poster_canvas_line2'), 128, 218);
      pCtx.fillText(t('poster_canvas_line3'), 128, 246);
      pCtx.fillStyle = '#991b1b';
      pCtx.beginPath();
      pCtx.arc(198, 272, 20, 0, Math.PI * 2);
      pCtx.fill();

      const posterTex = new THREE.CanvasTexture(pCanvas);
      posterTex.colorSpace = THREE.SRGBColorSpace;
      const posterGroup = new THREE.Group();
      const posterPos = new THREE.Vector3(-3.2, 0.0, VILLAGE_Z + 2.5);
      posterGroup.position.copy(posterPos);
      posterGroup.rotation.y = Math.PI * 0.18;

      for (const sx of [-0.68, 0.68]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.35, 6), darkTimberMat);
        post.position.set(sx, 1.15, 0);
        post.castShadow = true;
        posterGroup.add(post);
      }
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.65, 1.38, 0.12), woodMat);
      board.position.set(0, 1.65, 0);
      board.castShadow = true;
      posterGroup.add(board);
      const boardRoof = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.14, 0.56), thatchRoofMat);
      boardRoof.position.set(0, 2.42, 0);
      posterGroup.add(boardRoof);

      const posterSheet = new THREE.Mesh(
        new THREE.PlaneGeometry(0.95, 1.15),
        new THREE.MeshBasicMaterial({ map: posterTex })
      );
      posterSheet.position.set(0, 1.64, 0.07);
      posterGroup.add(posterSheet);
      const posterSheetBack = posterSheet.clone();
      posterSheetBack.position.set(0, 1.64, -0.07);
      posterSheetBack.rotation.y = Math.PI;
      posterGroup.add(posterSheetBack);

      const pRing = new THREE.Mesh(
        new THREE.RingGeometry(1.15, 1.48, 24),
        new THREE.MeshBasicMaterial({
          color: 0xfbbf24,
          transparent: true,
          opacity: 0.78,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      pRing.userData.noMerge = true;
      pRing.rotation.x = -Math.PI / 2;
      pRing.position.set(0, 0.08, 0);
      posterGroup.add(pRing);

      const pBeacon = new THREE.Mesh(
        new THREE.CylinderGeometry(0.1, 0.34, 4.8, 8, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xfde047,
          transparent: true,
          opacity: 0.22,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      pBeacon.userData.noMerge = true;
      pBeacon.position.set(0, 3.1, 0);
      posterGroup.add(pBeacon);

      posterBeacon = pBeacon;
      posterRing = pRing;

      worldGroup.add(posterGroup);
      colliders.push(createBoxCollider(posterPos.x, 1.2, posterPos.z, 1.6, 2.5, 0.7));
      recruitmentPoster = {
        id: 'village_recruitment_poster',
        position: posterPos.clone(),
        group: posterGroup,
        collected: false,
      };
    }

    // 6D. SAMMELBARE 3D-WELT-ITEMS (HEILTRÄNKE, SCHATTEN-ELIXIERE, WETZSTEIN, MÜNZEN)
    const pickupBeamMat = new THREE.MeshBasicMaterial({
      color: 0xfde68a,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pickupColors: Record<InventoryItemId | 'gold', number> = {
      health_potion: 0xef4444,
      shadow_elixir: 0xa855f7,
      rusty_whetstone: 0x94a3b8,
      recruitment_poster: 0xf59e0b,
      gold: 0xfacc15,
    };

    const getPickupDisplayName = (itemId: InventoryItemId | 'gold', amount: number): string => {
      switch (itemId) {
        case 'health_potion':
          return t('pickup_health_potion');
        case 'shadow_elixir':
          return t('pickup_shadow_elixir');
        case 'rusty_whetstone':
          return t('pickup_rusty_whetstone');
        case 'recruitment_poster':
          return t('pickup_recruitment_poster');
        case 'gold':
          return t('pickup_gold', { amount });
      }
    };

    spawnWorldPickup = (
      itemId: InventoryItemId | 'gold',
      amount: number,
      position: THREE.Vector3
    ): WorldPickupItem => {
      pickupSeq += 1;
      const id = `pickup_${pickupSeq}`;
      const name = getPickupDisplayName(itemId, amount);
      const g = new THREE.Group();
      g.userData.noMerge = true;
      g.position.copy(position);
      const colHex = pickupColors[itemId];

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.45, 0.65, 18),
        new THREE.MeshBasicMaterial({
          color: colHex,
          transparent: true,
          opacity: 0.78,
          side: THREE.DoubleSide,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.05;
      g.add(ring);

      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.28, 2.8, 8, 1, true), pickupBeamMat);
      beam.position.y = 1.45;
      g.add(beam);

      const iconMesh = new THREE.Group();
      iconMesh.position.y = 0.72;
      const itemMat = createAnimeToonMaterial({
        color: colHex,
        emissive: colHex,
        emissiveIntensity: 0.45,
        rimColor: 0xffffff,
        rimStrength: 0.7,
      });

      if (itemId === 'health_potion' || itemId === 'shadow_elixir') {
        const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), itemMat);
        body.scale.set(1.0, 1.25, 1.0);
        iconMesh.add(body);
        const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.18, 6), woodMat);
        neck.position.y = 0.28;
        iconMesh.add(neck);
      } else if (itemId === 'rusty_whetstone') {
        const stone = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.22), itemMat);
        stone.rotation.set(0.3, 0.4, 0.25);
        iconMesh.add(stone);
      } else {
        const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.06, 12), goldMat);
        coin.rotation.x = Math.PI / 2;
        iconMesh.add(coin);
      }
      g.add(iconMesh);
      g.userData.iconMesh = iconMesh;
      worldGroup.add(g);

      const pickup: WorldPickupItem = {
        id,
        itemId,
        amount,
        name,
        position: position.clone(),
        group: g,
        collected: false,
        phase: pickupSeq * 0.9,
      };
      worldPickups.push(pickup);
      return pickup;
    };

    // Start-Items in Kaels Randhütte, Dorf & Gruselwald verteilen
    spawnWorldPickup('health_potion', 1, new THREE.Vector3(KAEL_HUT_X + 2.2, 0.08, KAEL_HUT_Z - 1.2));
    spawnWorldPickup('shadow_elixir', 1, new THREE.Vector3(LAKE_CX + LAKE_R - 1.5, 0.28, LAKE_CZ));
    spawnWorldPickup('gold', 15, new THREE.Vector3(-8.5, sampleTerrainMeshHeight(-8.5, VILLAGE_Z + 6.5), VILLAGE_Z + 6.5));
    spawnWorldPickup('gold', 20, new THREE.Vector3(9.5, sampleTerrainMeshHeight(9.5, VILLAGE_Z - 13.5), VILLAGE_Z - 13.5));
    for (const [iId, amt, pz, offX] of [
      ['health_potion', 1, 1225, 2.2],
      ['shadow_elixir', 1, 1135, -2.5],
      ['health_potion', 1, 1035, 3.0],
      ['rusty_whetstone', 1, 962, -5.8],
      ['gold', 25, 868, 2.4],
      ['shadow_elixir', 1, 790, -2.2],
      ['health_potion', 1, 690, 2.5],
    ] as [InventoryItemId | 'gold', number, number, number][]) {
      const px = getRoadCenterX(pz) + offX;
      spawnWorldPickup(iId, amt, new THREE.Vector3(px, sampleTerrainMeshHeight(px, pz), pz));
    }

    // 6E. HINDERNIS 1: ZWEI ÜBEREINANDER LIEGENDE UMGESTÜRZTE TANNENSTÄMME (z ≈ 1166, Sprint + Sprung!)
    {
      const logZ = 1166.0;
      const logX = getRoadCenterX(logZ);
      const rYaw = Math.atan2(getRoadCenterX(logZ + 4) - getRoadCenterX(logZ - 4), 8);
      const cosL = Math.cos(rYaw);
      const sinL = Math.sin(rYaw);
      const edgeY = sampleTerrainMeshHeight(logX, logZ);

      // Unterer schwerer Tannen-Baumstamm quer über den Pfad
      const fallenLogLower = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.56, 17.5, 9), treeTrunkMat);
      fallenLogLower.rotation.order = 'YXZ';
      fallenLogLower.rotation.y = rYaw;
      fallenLogLower.rotation.z = Math.PI / 2;
      fallenLogLower.position.set(logX + sinL * 0.14, edgeY + 0.42, logZ + cosL * 0.14);
      worldGroup.add(fallenLogLower);

      // Zweiter umgestürzter Tannenstamm exakt darüber gestapelt (klare Sprunghöhe ~1.22m!)
      const fallenLogUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.44, 16.5, 9), darkTimberMat);
      fallenLogUpper.rotation.order = 'YXZ';
      fallenLogUpper.rotation.y = rYaw + 0.03;
      fallenLogUpper.rotation.z = Math.PI / 2;
      fallenLogUpper.position.set(logX - sinL * 0.12, edgeY + 0.94, logZ - cosL * 0.12);
      worldGroup.add(fallenLogUpper);
      walkableMeshes.push(fallenLogUpper);

      // Abgebrochene Äste & verwurzelter Moos-Stumpf am Rand (kein Umgehen, rein natürlich)
      const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.85, 1.35, 8), treeTrunkMat);
      stump.position.set(logX - cosL * 8.9, edgeY + 0.62, logZ + sinL * 8.9);
      worldGroup.add(stump);
      for (const bSide of [-6.4, -3.2, 2.8, 6.2]) {
        const branch = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.45, 5), darkTimberMat);
        branch.position.set(logX + cosL * bSide, edgeY + 1.05, logZ - sinL * bSide);
        branch.rotation.set(bSide > 0 ? 0.65 : -0.65, rYaw, bSide * 0.2);
        worldGroup.add(branch);
      }

      colliders.push(createBoxCollider(logX, edgeY + 0.61, logZ, 16.2, 1.22, 1.65, true));
      heightZones.push({
        minX: logX - 9.5,
        maxX: logX + 9.5,
        minZ: logZ - 2.4,
        maxZ: logZ + 2.4,
        getHeight: (x, z) => {
          const dx = x - logX;
          const dz = z - logZ;
          const lx = dx * cosL - dz * sinL;
          const lz = dx * sinL + dz * cosL;
          if (Math.abs(lx) <= 8.2 && Math.abs(lz) <= 0.88) {
            return sampleTerrainMeshHeight(x, z) + 1.22;
          }
          return -999;
        },
      });

      // Flankierende moosige Wald-Felsblöcke rechts & links
      for (const side of [-1, 1]) {
        const fx = logX + cosL * side * 10.6;
        const fz = logZ - sinL * side * 10.6;
        const fy = sampleTerrainMeshHeight(fx, fz);
        const fRock = new THREE.Mesh(new THREE.DodecahedronGeometry(3.3, 0), castleMossyMat);
        fRock.position.set(fx, fy + 1.5, fz);
        fRock.scale.set(1.25, 1.45, 1.6);
        worldGroup.add(fRock);
        colliders.push(createBoxCollider(fx, fy + 1.8, fz, 6.0, 5.5, 6.5));
      }
    }

    // 6F. HINDERNIS 2: DICHTES HOLZ-, GESTRÜPP- & FELSBROCKEN-VERHAU (z = 1005, zerstörbar per Schwert / Q!)
    {
      const bz = 1005.0;
      const bx = getRoadCenterX(bz);
      const by = sampleTerrainMeshHeight(bx, bz);
      const bYaw = Math.atan2(getRoadCenterX(bz + 4) - getRoadCenterX(bz - 4), 8);

      const barGroup = new THREE.Group();
      barGroup.userData.noMerge = true;
      barGroup.position.set(bx, by, bz);
      barGroup.rotation.y = bYaw;

      const visualGroup = new THREE.Group();
      const brushMat = createAnimeToonMaterial({
        color: 0x2a3b2c,
        roughness: 0.92,
        rimColor: 0x5c7264,
        rimStrength: 0.2,
      });

      // Schweres natürliches Holzverhau, spitze trockene Äste & verschränkte Stämme
      for (let s = -5.8; s <= 5.8; s += 1.45) {
        const stakeL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.2, 3.0, 6), darkTimberMat);
        stakeL.position.set(s, 1.25, -0.35);
        stakeL.rotation.set(0.48, 0, (s % 2) * 0.16);
        visualGroup.add(stakeL);

        const stakeR = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.18, 2.8, 6), woodMat);
        stakeR.position.set(s + 0.45, 1.15, 0.42);
        stakeR.rotation.set(-0.44, 0, -0.18);
        visualGroup.add(stakeR);

        const bough = new THREE.Mesh(new THREE.DodecahedronGeometry(0.82, 0), brushMat);
        bough.position.set(s * 0.9, 0.85 + (Math.abs(s) % 1.1) * 0.35, (s % 2) * 0.25);
        bough.scale.set(1.25, 0.82, 1.1);
        bough.rotation.set(s * 0.35, s * 0.5, 0.2);
        visualGroup.add(bough);
      }
      const crossLog = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 13.4, 8), darkTimberMat);
      crossLog.rotation.z = Math.PI / 2;
      crossLog.position.set(0, 1.18, 0);
      visualGroup.add(crossLog);

      // Zerklüfteter Felsblock in der Wegmitte zwischen den Stämmen
      const centerBoulder = new THREE.Mesh(new THREE.DodecahedronGeometry(1.55, 0), castleRockMat);
      centerBoulder.position.set(-0.4, 1.1, 0.1);
      centerBoulder.scale.set(1.45, 1.05, 1.25);
      centerBoulder.rotation.set(0.25, 0.7, 0.15);
      visualGroup.add(centerBoulder);

      const mossSlab = new THREE.Mesh(new THREE.DodecahedronGeometry(1.1, 0), castleMossyMat);
      mossSlab.position.set(2.2, 0.85, -0.2);
      mossSlab.scale.set(1.3, 0.88, 1.1);
      visualGroup.add(mossSlab);

      barGroup.add(visualGroup);

      // Natürliche zerschmetterte Holzsplitter & Felsbrocken (nach Zerstörung sichtbar)
      const rubbleGroup = new THREE.Group();
      rubbleGroup.visible = false;
      for (let s = -5.5; s <= 5.5; s += 1.8) {
        const shard = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.2, 0.38), darkTimberMat);
        shard.position.set(s, 0.1, (s % 2) * 0.55);
        shard.rotation.y = s * 0.7;
        rubbleGroup.add(shard);
      }
      for (const [rx, rz] of [
        [-1.8, 0.65],
        [1.1, -0.75],
        [2.9, 0.5],
      ] as [number, number][]) {
        const rockChunk = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45, 0), castleRockMat);
        rockChunk.position.set(rx, 0.22, rz);
        rockChunk.scale.set(1.2, 0.65, 1.0);
        rubbleGroup.add(rockChunk);
      }
      barGroup.add(rubbleGroup);
      worldGroup.add(barGroup);

      // Unpassierbare Fels-Flanken neben dem Verhau
      for (const side of [-1, 1]) {
        const rxSide = bx + Math.cos(bYaw) * side * 9.8;
        const rzSide = bz - Math.sin(bYaw) * side * 9.8;
        const flank = new THREE.Mesh(new THREE.DodecahedronGeometry(3.2, 0), castleRockMat);
        flank.position.set(rxSide, sampleTerrainMeshHeight(rxSide, rzSide) + 1.6, rzSide);
        flank.scale.set(1.3, 1.6, 1.4);
        worldGroup.add(flank);
        colliders.push(createBoxCollider(rxSide, by + 2.0, rzSide, 6.2, 6.0, 6.2));
      }

      const barCollider = createBoxCollider(bx, by + 1.5, bz, 13.5, 3.6, 3.2);
      colliders.push(barCollider);

      destructibleBarricade = {
        group: barGroup,
        collider: barCollider,
        position: new THREE.Vector3(bx, by + 1.1, bz),
        radius: 6.8,
        hp: 90,
        maxHp: 90,
        destroyed: false,
        hitFlash: 0,
        takeDamage: (dmg: number) => {
          if (destructibleBarricade.destroyed) return false;
          destructibleBarricade.hp = Math.max(0, destructibleBarricade.hp - dmg);
          destructibleBarricade.hitFlash = 0.25;
          visualGroup.scale.setScalar(0.96 + Math.random() * 0.06);
          if (destructibleBarricade.hp <= 0) {
            destructibleBarricade.destroyed = true;
            barCollider.disabled = true;
            visualGroup.visible = false;
            rubbleGroup.visible = true;
            return true;
          }
          return false;
        },
        reset: () => {
          destructibleBarricade.hp = destructibleBarricade.maxHp;
          destructibleBarricade.destroyed = false;
          destructibleBarricade.hitFlash = 0;
          barCollider.disabled = false;
          visualGroup.visible = true;
          visualGroup.scale.setScalar(1);
          visualGroup.position.set(0, 0, 0);
          rubbleGroup.visible = false;
        },
      };
    }

    // Gemütliches Dorf-Lagerfeuer an der offenen Dorfkreuzung mit Steinring, Scheiten, animierten Flammen, Funken & Holzbänken
    {
      const fireX = -3.8;
      const fireZ = VILLAGE_Z + 11.5;
      const fireY = sampleTerrainMeshHeight(fireX, fireZ);
      campfirePos.set(fireX, fireY + 0.98, fireZ);

      for (let s = 0; s < 8; s++) {
        const a = (s / 8) * Math.PI * 2;
        const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), castleRockMat);
        stone.position.set(fireX + Math.cos(a) * 0.92, fireY + 0.14, fireZ + Math.sin(a) * 0.92);
        stone.scale.set(1.2, 0.65, 1.0);
        worldGroup.add(stone);
      }
      for (const lRot of [0.35, -0.55]) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.25, 6), darkTimberMat);
        log.position.set(fireX, fireY + 0.16, fireZ);
        log.rotation.set(Math.PI / 2 - 0.15, lRot, 0);
        worldGroup.add(log);
      }

      // 3 gekreuzte animierte Flammen-Planes (ersetzt statische orange Kegel)
      const flameTex = createCampfireFlameTexture();
      const flameGeo = new THREE.PlaneGeometry(1.18, 1.48);
      flameGeo.translate(0, 0.64, 0);
      const flamesGroup = new THREE.Group();
      flamesGroup.userData.noMerge = true;
      flamesGroup.position.set(fireX, fireY + 0.10, fireZ);
      for (let k = 0; k < 3; k++) {
        const fMat = new THREE.MeshBasicMaterial({
          map: flameTex,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const plane = new THREE.Mesh(flameGeo, fMat);
        plane.rotation.y = (k / 3) * Math.PI;
        plane.userData.noMerge = true;
        plane.renderOrder = 5;
        flamesGroup.add(plane);
        campfireFlamePlanes.push(plane);
      }
      worldGroup.add(flamesGroup);

      // 24 aufsteigende Funken-Partikel (1 Draw-Call)
      const emberCount = 24;
      const emberPositions = new Float32Array(emberCount * 3);
      campfireEmberSeeds = new Float32Array(emberCount * 3);
      for (let i = 0; i < emberCount; i++) {
        campfireEmberSeeds[i * 3] = (i / emberCount) + Math.random() * 0.2;
        campfireEmberSeeds[i * 3 + 1] = 0.42 + (i % 5) * 0.10;
        campfireEmberSeeds[i * 3 + 2] = i * 1.73;
        emberPositions[i * 3] = fireX;
        emberPositions[i * 3 + 1] = fireY + 0.45;
        emberPositions[i * 3 + 2] = fireZ;
      }
      const emberGeo = new THREE.BufferGeometry();
      emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
      const emberMat = new THREE.PointsMaterial({
        map: createEmberTexture(),
        size: 0.20,
        color: 0xffb24c,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      });
      campfireEmbers = new THREE.Points(emberGeo, emberMat);
      campfireEmbers.userData.noMerge = true;
      campfireEmbers.frustumCulled = false;
      worldGroup.add(campfireEmbers);

      // Warmes flackerndes PointLight (ohne Schatten, Distanz-Toggle < 45m)
      campfirePointLight = new THREE.PointLight(0xff8c2b, 3.2, 18, 1.7);
      campfirePointLight.castShadow = false;
      campfirePointLight.position.copy(campfirePos);
      campfirePointLight.userData.noMerge = true;
      worldGroup.add(campfirePointLight);

      // Zwei rustikale mittelalterliche Holzbänke (wooden_bench.glb, Größe 1.90 × 0.49 × 0.55 m)
      const benchTransforms: InstanceTransform[] = [];
      const benchPlaceholders: THREE.Mesh[] = [];
      const benchPhGeo = new THREE.BoxGeometry(1.85, 0.44, 0.48);
      benchPhGeo.translate(0, 0.22, 0);
      for (const benchAng of [0.3, 2.2]) {
        const bx = fireX + Math.cos(benchAng) * 2.15;
        const bz = fireZ + Math.sin(benchAng) * 2.15;
        const by = sampleTerrainMeshHeight(bx, bz);
        const ry = -benchAng + Math.PI / 2;
        benchTransforms.push({ x: bx, y: by - 0.02, z: bz, sx: 1.90, sy: 1.78, sz: 1.55, ry });
        const ph = new THREE.Mesh(benchPhGeo, darkTimberMat);
        ph.position.set(bx, by, bz);
        ph.rotation.y = ry;
        ph.userData.noMerge = true;
        worldGroup.add(ph);
        benchPlaceholders.push(ph);
        colliders.push(createBoxCollider(bx, by + 0.24, bz, 1.8, 0.55, 0.72));
      }
      loadMultiPartGlb('assets/models/wooden_bench.glb', (parts) => {
        for (const ph of benchPlaceholders) worldGroup.remove(ph);
        benchPhGeo.dispose();
        for (const part of parts) {
          const inst = buildInstancedMesh(part.geo, part.mat, benchTransforms, false, false);
          inst.userData.noMerge = true;
          worldGroup.add(inst);
        }
      });
      colliders.push(createBoxCollider(fireX, fireY + 0.4, fireZ, 1.7, 1.2, 1.7));
    }

    // Alter Holzsteg am ruhigen Waldsee mit Stützpfählen & vertäutem Fischerboot!
    const lakePier = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.28, 3.2), woodMat);
    lakePier.position.set(LAKE_CX + LAKE_R - 2.5, 0.14, LAKE_CZ);
    lakePier.receiveShadow = true;
    worldGroup.add(lakePier);
    walkableMeshes.push(lakePier);
    for (const pxOff of [-4.4, -0.4, 3.4]) {
      for (const pzOff of [-1.45, 1.45]) {
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.65, 6), darkTimberMat);
        piling.position.set(LAKE_CX + LAKE_R - 2.5 + pxOff, -0.15, LAKE_CZ + pzOff);
        piling.castShadow = true;
        worldGroup.add(piling);
      }
    }
    boats.push({ x: LAKE_CX + LAKE_R - 4.2, z: LAKE_CZ - 3.6, ry: 0.38, hasSail: false, phase: 0.65, waterY: -0.14 });
    heightZones.push({
      minX: LAKE_CX + LAKE_R - 8.2,
      maxX: LAKE_CX + LAKE_R + 3.2,
      minZ: LAKE_CZ - 2.0,
      maxZ: LAKE_CZ + 2.0,
      getHeight: () => 0.28,
    });

    // Globale Haus-Basis-InstancedMeshes (6 Draw-Calls für alle 560+ Häuser!)
    const stoneBaseInst = buildInstancedMesh(boxGeo, castleMossyMat, globalBaseStone, true, true);
    worldGroup.add(stoneBaseInst);
    cameraObstacleMeshes.push(stoneBaseInst);
    worldGroup.add(buildInstancedMesh(boxGeo, plasterCreamMat, globalUpperCream, true, true));
    worldGroup.add(buildInstancedMesh(boxGeo, plasterOchreMat, globalUpperOchre, true, true));
    worldGroup.add(buildInstancedMesh(gableRoofGeo, fireRoofMat, globalRoofRed, true, true));
    worldGroup.add(buildInstancedMesh(gableRoofGeo, slateRoofMat, globalRoofSlate, true, true));
    worldGroup.add(buildInstancedMesh(gableRoofGeo, thatchRoofMat, globalRoofThatch, true, true));

    // Pro Sektor: detailGroup (<180m) & propGroup (<90m) erstellen!
    const barrelPlaceholderGeo = new THREE.CylinderGeometry(0.42, 0.44, 1.0, 8);
    barrelPlaceholderGeo.translate(0, 0.5, 0);
    const cratePlaceholderGeo = new THREE.BoxGeometry(1, 1, 1);
    cratePlaceholderGeo.translate(0, 0.5, 0);
    const stallPlaceholderGeo = new THREE.BoxGeometry(0.85, 0.4, 0.85);
    stallPlaceholderGeo.translate(0, 0.2, 0);
    const barrelSectorBindings: Array<{
      propGroup: THREE.Group;
      placeholder: THREE.InstancedMesh;
      transforms: InstanceTransform[];
    }> = [];
    const crateSectorBindings: Array<{
      propGroup: THREE.Group;
      placeholder: THREE.InstancedMesh;
      transforms: InstanceTransform[];
    }> = [];
    const stallSectorBindings: Array<{
      propGroup: THREE.Group;
      placeholder: THREE.InstancedMesh;
      transforms: InstanceTransform[];
    }> = [];

    for (const b of buckets) {
      const detailGroup = new THREE.Group();
      const propGroup = new THREE.Group();

      if (b.timbers.length > 0) detailGroup.add(buildInstancedMesh(boxGeo, darkTimberMat, b.timbers, false, true));
      if (b.dormers.length > 0) detailGroup.add(buildInstancedMesh(gableRoofGeo, slateRoofMat, b.dormers, false, false));
      if (b.chimneys.length > 0) detailGroup.add(buildInstancedMesh(boxGeo, castleWallMat, b.chimneys, false, false));
      if (b.windows.length > 0) detailGroup.add(buildInstancedMesh(boxGeo, windowGlowMat, b.windows, false, false));

      if (b.shutters.length > 0) propGroup.add(buildInstancedMesh(boxGeo, darkTimberMat, b.shutters, false, false));
      if (b.awnings.length > 0) propGroup.add(buildInstancedMesh(boxGeo, awningStripeMat, b.awnings, false, false));
      if (b.props.length > 0) propGroup.add(buildInstancedMesh(boxGeo, woodMat, b.props, false, true));
      if (b.barrels.length > 0) {
        const placeholder = buildInstancedMesh(barrelPlaceholderGeo, darkTimberMat, b.barrels, false, true);
        propGroup.add(placeholder);
        barrelSectorBindings.push({ propGroup, placeholder, transforms: b.barrels });
      }
      if (b.crates.length > 0) {
        const placeholder = buildInstancedMesh(cratePlaceholderGeo, woodMat, b.crates, false, true);
        propGroup.add(placeholder);
        crateSectorBindings.push({ propGroup, placeholder, transforms: b.crates });
      }
      if (b.marketStalls.length > 0) {
        const placeholder = buildInstancedMesh(stallPlaceholderGeo, woodMat, b.marketStalls, false, true);
        propGroup.add(placeholder);
        stallSectorBindings.push({ propGroup, placeholder, transforms: b.marketStalls });
      }

      worldGroup.add(detailGroup);
      worldGroup.add(propGroup);
      lodChunks.push({ cx: b.cx, cz: b.cz, detailGroup, propGroup });
    }

    if (barrelSectorBindings.length > 0 || kaelHutBarrelPlaceholder !== null) {
      loadPropGlb('assets/models/wooden_barrel.glb', darkTimberMat, (barrelGeo, barrelMat) => {
        if (kaelHutInteriorRef && kaelHutBarrelPlaceholder && kaelHutBarrelPos) {
          const hiBarrel = new THREE.Mesh(barrelGeo, barrelMat);
          hiBarrel.position.copy(kaelHutBarrelPos);
          hiBarrel.scale.set(0.82, 0.88, 0.82);
          hiBarrel.rotation.y = 0.4;
          hiBarrel.castShadow = false;
          hiBarrel.receiveShadow = true;
          hiBarrel.userData.noMerge = true;
          kaelHutInteriorRef.remove(kaelHutBarrelPlaceholder);
          kaelHutBarrelPlaceholder.geometry.dispose();
          kaelHutInteriorRef.add(hiBarrel);
        }

        for (const binding of barrelSectorBindings) {
          const inst = buildInstancedMesh(barrelGeo, barrelMat, binding.transforms, false, true);
          inst.userData.noMerge = true;
          binding.propGroup.remove(binding.placeholder);
          binding.propGroup.add(inst);
        }

        barrelPlaceholderGeo.dispose();
      });
    }

    if (crateSectorBindings.length > 0) {
      loadPropGlb('assets/models/wooden_crate.glb', woodMat, (crateGeo, crateMat) => {
        for (const binding of crateSectorBindings) {
          const inst = buildInstancedMesh(crateGeo, crateMat, binding.transforms, false, true);
          inst.userData.noMerge = true;
          binding.propGroup.remove(binding.placeholder);
          binding.propGroup.add(inst);
        }
        cratePlaceholderGeo.dispose();
      });
    }

    if (kaelHutChestPlaceholder !== null) {
      loadPropGlb('assets/models/wooden_chest.glb', woodMat, (chestGeo, chestMat) => {
        if (kaelHutInteriorRef && kaelHutChestPlaceholder && kaelHutChestPos) {
          const hiChest = new THREE.Mesh(chestGeo, chestMat);
          hiChest.position.copy(kaelHutChestPos);
          hiChest.scale.set(1.18, 0.92, 1.25);
          hiChest.rotation.y = Math.PI;
          hiChest.castShadow = false;
          hiChest.receiveShadow = true;
          hiChest.userData.noMerge = true;
          kaelHutInteriorRef.remove(kaelHutChestPlaceholder);
          kaelHutChestPlaceholder.geometry.dispose();
          kaelHutInteriorRef.add(hiChest);
        }
      });
    }

    const disposeGroupGeometries = (grp: THREE.Group): void => {
      grp.traverse((child) => {
        const m = child as THREE.Mesh;
        if (m.isMesh && m.geometry) {
          m.geometry.dispose();
        }
      });
    };

    if (parentsTablePlaceholderGroup !== null || kaelTablePlaceholderGroup !== null) {
      loadPropGlb('assets/models/medieval_table.glb', woodMat, (tableGeo, tableMat) => {
        if (kaelHutInteriorRef && kaelTablePlaceholderGroup && kaelTablePos) {
          const hiKaelTable = new THREE.Mesh(tableGeo, tableMat);
          hiKaelTable.position.copy(kaelTablePos);
          hiKaelTable.scale.set(1.65, 2.856, 2.51);
          hiKaelTable.castShadow = false;
          hiKaelTable.receiveShadow = true;
          hiKaelTable.userData.noMerge = true;
          kaelHutInteriorRef.remove(kaelTablePlaceholderGroup);
          disposeGroupGeometries(kaelTablePlaceholderGroup);
          kaelHutInteriorRef.add(hiKaelTable);
        }

        if (parentsInteriorRef && parentsTablePlaceholderGroup && parentsTablePos) {
          const hiParentsTable = new THREE.Mesh(tableGeo, tableMat);
          hiParentsTable.position.copy(parentsTablePos);
          hiParentsTable.scale.set(1.75, 2.822, 2.745);
          hiParentsTable.rotation.y = Math.PI / 2;
          hiParentsTable.castShadow = false;
          hiParentsTable.receiveShadow = true;
          hiParentsTable.userData.noMerge = true;
          parentsInteriorRef.remove(parentsTablePlaceholderGroup);
          disposeGroupGeometries(parentsTablePlaceholderGroup);
          parentsInteriorRef.add(hiParentsTable);
        }
      });
    }

    if (kaelLanternPlaceholderGroup !== null) {
      loadPropGlb('assets/models/iron_lantern.glb', ironMat, (lanternGeo, lanternMat) => {
        if (kaelHutInteriorRef && kaelLanternPlaceholderGroup && kaelLanternPos) {
          const hiLantern = new THREE.Mesh(lanternGeo, lanternMat);
          hiLantern.position.copy(kaelLanternPos);
          hiLantern.scale.setScalar(0.36);
          hiLantern.rotation.y = 0.35;
          hiLantern.castShadow = false;
          hiLantern.receiveShadow = true;
          hiLantern.userData.noMerge = true;
          kaelHutInteriorRef.remove(kaelLanternPlaceholderGroup);
          disposeGroupGeometries(kaelLanternPlaceholderGroup);
          kaelHutInteriorRef.add(hiLantern);
        }
      });
    }

    if (stallSectorBindings.length > 0) {
      loadPropGlb('assets/models/market_stall.glb', woodMat, (stallGeo, stallMat) => {
        for (const binding of stallSectorBindings) {
          const inst = buildInstancedMesh(stallGeo, stallMat, binding.transforms, false, true);
          inst.userData.noMerge = true;
          binding.propGroup.remove(binding.placeholder);
          binding.propGroup.add(inst);
        }
        stallPlaceholderGeo.dispose();
      });
    }
  }

  // =========================================================================
  // 7. KOLOSSALE ÄUSSERE FESTUNGSMAUER (r = 380m) MIT 4 OFFENEN STADTTOREN
  // =========================================================================
  {
    const wallInsts: InstanceTransform[] = [];
    const towerInsts: InstanceTransform[] = [];
    const roofInsts: InstanceTransform[] = [];
    const gateLeafInsts: InstanceTransform[] = [];
    const segs = 72;

    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const midA = (a0 + a1) / 2;
      const mx = Math.cos(midA) * OUTER_WALL_R;
      const mz = Math.sin(midA) * OUTER_WALL_R;

      // 4 riesige offene Stadttore (N/S/E/W): breiten Korridor ±30m komplett frei halten!
      if (Math.abs(mx) < 30.0 || Math.abs(mz) < 30.0) continue;

      const segLen = 2 * OUTER_WALL_R * Math.sin(Math.PI / segs) + 1.8;
      const rotY = Math.atan2(mx, mz);
      wallInsts.push({ x: mx, y: 7.5, z: mz, sx: segLen, sy: 15.0, sz: 5.0, ry: rotY });
      colliders.push(createBoxCollider(mx, 7.5, mz, 14.0, 15.0, 14.0));

      if (i % 2 === 0) {
        towerInsts.push({ x: mx, y: 12.5, z: mz, sx: 9.5, sy: 25.0, sz: 9.5, ry: rotY });
        roofInsts.push({ x: mx, y: 29.0, z: mz, sx: 11.8, sy: 9.5, sz: 11.8, ry: rotY + Math.PI / 4 });
        if (i % 4 === 0) {
          braziers.push({ x: mx, y: 25.4, z: mz, scale: 2.0, phase: i * 0.5 });
        }
      }
    }

    // 4 Monumentale Stadttore (Zwillings-Tortürme + Anschlussmauern + aufgestoßene Torflügel!)
    for (const [gx, gz, rotY] of [
      [0, OUTER_WALL_R, 0],
      [0, -OUTER_WALL_R, Math.PI],
      [OUTER_WALL_R, 0, Math.PI / 2],
      [-OUTER_WALL_R, 0, -Math.PI / 2],
    ] as [number, number, number][]) {
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const inX = -sinR;
      const inZ = -cosR;
      for (const side of [-1, 1]) {
        const tx = gx + cosR * side * 13.0;
        const tz = gz - sinR * side * 13.0;
        towerInsts.push({ x: tx, y: 16.0, z: tz, sx: 10.5, sy: 32.0, sz: 10.5, ry: rotY });
        roofInsts.push({ x: tx, y: 37.5, z: tz, sx: 13.0, sy: 12.5, sz: 13.0, ry: rotY + Math.PI / 4 });
        braziers.push({ x: tx, y: 32.5, z: tz, scale: 2.3, phase: tx * 0.05 });
        colliders.push(createBoxCollider(tx, 16.0, tz, 11.0, 32.0, 11.0));

        // Saubere Anschlussmauer vom Torturm bis zum ersten Ringsegment (±17..±36m -> 0 Lücken!)
        const awx = gx + cosR * side * 26.5;
        const awz = gz - sinR * side * 26.5;
        wallInsts.push({ x: awx, y: 7.5, z: awz, sx: 21.0, sy: 15.0, sz: 5.0, ry: rotY });
        colliders.push(createBoxCollider(awx, 7.5, awz, Math.abs(cosR) > 0.5 ? 21.0 : 5.4, 15.0, Math.abs(cosR) > 0.5 ? 5.4 : 21.0));

        // Weit geöffnete massive Eichen- & Eisen-Torflügel an den inneren Torlaibungen!
        const lx = gx + cosR * side * 7.2 + inX * 2.5;
        const lz = gz - sinR * side * 7.2 + inZ * 2.5;
        gateLeafInsts.push({ x: lx, y: 5.5, z: lz, sx: 5.6, sy: 10.8, sz: 0.72, ry: rotY + side * 1.18 });
      }
      wallInsts.push({ x: gx, y: 19.0, z: gz, sx: 26.0, sy: 5.5, sz: 6.5, ry: rotY });
      if (gz > 200) {
        addCastleBanner(gx - 13.0, 22.0, gz + 5.5, 3.0, 10.0, 1, 0);
        addCastleBanner(gx + 13.0, 22.0, gz + 5.5, 3.0, 10.0, 1, 0);
      }
    }

    const outerWallMesh = buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleWallMat, wallInsts, true, true);
    worldGroup.add(outerWallMesh);
    cameraObstacleMeshes.push(outerWallMesh);
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleTrimMat, towerInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.ConeGeometry(0.72, 1, 4), fireRoofMat, roofInsts, true, false));
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), darkTimberMat, gateLeafInsts, true, true));
  }

  // =========================================================================
  // 8. 4 LEUCHTENDE SCHNELLREISE-WEGSCHREINE (TP-SPOTS) + BOOTE + FEUERSCHALEN
  // =========================================================================
  {
    const shrineRuneMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 });
    const shrineRingMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const shrineBeamMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const pedInsts: InstanceTransform[] = [];
    const obInsts: InstanceTransform[] = [];
    const beamInsts: InstanceTransform[] = [];

    wayshrines.forEach((ws, idx) => {
      pedInsts.push({ x: ws.position.x, y: ws.position.y + 0.36, z: ws.position.z, sx: 1, sy: 1, sz: 1, ry: 0 });
      obInsts.push({ x: ws.position.x, y: ws.position.y + 2.2, z: ws.position.z, sx: 1, sy: 1, sz: 1, ry: 0 });
      beamInsts.push({ x: ws.position.x, y: ws.position.y + 11.0, z: ws.position.z, sx: 1, sy: 1, sz: 1, ry: 0 });

      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 0), shrineRuneMat);
      crystal.userData.noMerge = true;
      crystal.scale.set(0.78, 1.45, 0.78);
      crystal.position.set(ws.position.x, ws.position.y + 4.65, ws.position.z);
      worldGroup.add(crystal);

      const ring = new THREE.Mesh(new THREE.RingGeometry(1.55, 1.95, 24), shrineRingMat);
      ring.userData.noMerge = true;
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(ws.position.x, ws.position.y + 0.08, ws.position.z);
      worldGroup.add(ring);

      colliders.push(createBoxCollider(ws.position.x, ws.position.y + 2.0, ws.position.z, 2.2, 4.5, 2.2));
      wayshrineVisuals.push({ crystal, ring, baseY: ws.position.y + 4.65, phase: idx * 1.4 });
    });

    worldGroup.add(buildInstancedMesh(new THREE.CylinderGeometry(1.15, 1.48, 0.72, 8), castleTrimMat, pedInsts, false, true));
    worldGroup.add(buildInstancedMesh(new THREE.CylinderGeometry(0.32, 0.56, 3.2, 6), castleWallMat, obInsts, false, true));
    worldGroup.add(buildInstancedMesh(new THREE.CylinderGeometry(0.16, 0.45, 22.0, 10, 1, true), shrineBeamMat, beamInsts, false, false));
  }

  // Alle Feuerschalen (Schale + Außenflamme + Innenflamme) in nur 3 InstancedMeshes!
  const brazierPlaceholderGeo = new THREE.CylinderGeometry(1.0, 0.55, 1.0, 8);
  brazierPlaceholderGeo.translate(0, 0.5, 0);
  const brazierPlaceholderTransforms: InstanceTransform[] = braziers.map((b) => ({
    x: b.x,
    y: b.y,
    z: b.z,
    sx: 0.9 * b.scale,
    sy: 0.7 * b.scale,
    sz: 0.9 * b.scale,
    ry: 0,
  }));
  const brazierPlaceholderInst = buildInstancedMesh(brazierPlaceholderGeo, ironMat, brazierPlaceholderTransforms, false, false);
  worldGroup.add(brazierPlaceholderInst);

  if (braziers.length > 0) {
    const brazierGlbTransforms: InstanceTransform[] = braziers.map((b) => ({
      x: b.x,
      y: b.y,
      z: b.z,
      sx: 1.95 * b.scale,
      sy: 1.18 * b.scale,
      sz: 1.95 * b.scale,
      ry: b.phase,
    }));
    loadPropGlb('assets/models/iron_brazier.glb', ironMat, (brazierGeo, brazierMat) => {
      const brazierInst = buildInstancedMesh(brazierGeo, brazierMat, brazierGlbTransforms, false, false);
      brazierInst.userData.noMerge = true;
      worldGroup.remove(brazierPlaceholderInst);
      worldGroup.add(brazierInst);
      brazierPlaceholderGeo.dispose();
    });
  }

  const flameOuterInst = buildInstancedMesh(
    new THREE.ConeGeometry(0.72, 2.1, 6),
    flameOuterMat,
    braziers.map((b) => ({ x: b.x, y: b.y + 1.55 * b.scale, z: b.z, sx: b.scale, sy: b.scale, sz: b.scale, ry: 0 })),
    false,
    false
  );
  const flameInnerInst = buildInstancedMesh(
    new THREE.ConeGeometry(0.42, 1.45, 6),
    flameInnerMat,
    braziers.map((b) => ({ x: b.x, y: b.y + 1.35 * b.scale, z: b.z, sx: b.scale, sy: b.scale, sz: b.scale, ry: 0 })),
    false,
    false
  );
  worldGroup.add(flameOuterInst, flameInnerInst);

  // Funken-Partikel für Feuerschalen (mit großer BoundingSphere für sauberes Frustum Culling!)
  const maxSparks = 140;
  const sparkMesh = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(0.14, 0),
    new THREE.MeshBasicMaterial({ color: 0xffd27d }),
    maxSparks
  );
  {
    const sDummy = new THREE.Object3D();
    for (let i = 0; i < maxSparks; i++) {
      const br = braziers[i % Math.max(1, braziers.length)];
      if (br) sDummy.position.set(br.x, br.y + 1.5, br.z);
      sDummy.updateMatrix();
      sparkMesh.setMatrixAt(i, sDummy.matrix);
    }
    sparkMesh.instanceMatrix.needsUpdate = true;
    sparkMesh.computeBoundingSphere();
    if (sparkMesh.boundingSphere) sparkMesh.boundingSphere.radius = Math.max(sparkMesh.boundingSphere.radius, 1200);
  }
  sparkMesh.frustumCulled = true;
  worldGroup.add(sparkMesh);

  // 36 Vertäute Segel- & Ruderboote im Burggraben & Stadtkanälen (nur 3 InstancedMeshes!)
  for (let i = 0; i < 36; i++) {
    const r = i < 12 ? 125.0 : i < 24 ? 187.0 : 299.0;
    const ang = ((i % 12) / 12) * Math.PI * 2 + 0.14;
    if (Math.abs(Math.cos(ang)) > 0.95 || Math.abs(Math.sin(ang)) > 0.95) continue;
    boats.push({
      x: Math.cos(ang) * r,
      z: Math.sin(ang) * r,
      ry: ang + Math.PI / 2,
      hasSail: i % 2 === 0,
      phase: i * 1.13,
    });
  }
  const boatPlaceholderGeo = new THREE.BoxGeometry(1.8, 0.7, 4.4);
  const boatTransforms: InstanceTransform[] = boats.map((b) => ({
    x: b.x,
    y: (b.waterY ?? WATER_Y) + 0.15,
    z: b.z,
    sx: 1,
    sy: 1,
    sz: 1,
    ry: b.ry,
  }));
  let boatHullInst = buildInstancedMesh(boatPlaceholderGeo, woodMat, boatTransforms, false, false);
  const sailBoats = boats.filter((b) => b.hasSail);
  const boatMastInst = buildInstancedMesh(
    new THREE.CylinderGeometry(0.08, 0.1, 4.4, 5),
    darkTimberMat,
    sailBoats.map((b) => ({ x: b.x, y: WATER_Y + 2.35, z: b.z, sx: 1, sy: 1, sz: 1, ry: b.ry })),
    false,
    false
  );
  const boatSailInst = buildInstancedMesh(
    new THREE.PlaneGeometry(2.2, 2.9),
    createAnimeToonMaterial({ color: 0xf6ebd4, roughness: 0.88, side: THREE.DoubleSide }),
    sailBoats.map((b) => ({ x: b.x, y: WATER_Y + 2.65, z: b.z, sx: 1, sy: 1, sz: 1, ry: b.ry })),
    false,
    false
  );
  worldGroup.add(boatHullInst, boatMastInst, boatSailInst);

  if (boats.length > 0) {
    loadPropGlb('assets/models/wooden_boat.glb', woodMat, (boatGeo, boatMat) => {
      // PCA-Ausrichtung: Bug-zu-Heck auf lokale Z-Achse drehen (wie beim Platzhalter & Wellen-Roll)
      boatGeo.rotateY(0.7169);
      boatGeo.computeBoundingBox();
      if (boatGeo.boundingBox) {
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        boatGeo.boundingBox.getSize(size);
        boatGeo.boundingBox.getCenter(center);
        boatGeo.translate(-center.x, -boatGeo.boundingBox.min.y, -center.z);
        boatGeo.scale(1.85 / Math.max(0.01, size.x), 0.9 / Math.max(0.01, size.y), 4.45 / Math.max(0.01, size.z));
      } else {
        boatGeo.scale(3.378, 2.101, 3.413);
      }
      boatGeo.translate(0, -0.35, 0);

      const hiBoatInst = buildInstancedMesh(boatGeo, boatMat, boatTransforms, false, false);
      hiBoatInst.userData.noMerge = true;
      worldGroup.remove(boatHullInst);
      boatPlaceholderGeo.dispose();
      worldGroup.add(hiBoatInst);
      boatHullInst = hiBoatInst;
    });
  }

  // Volumetrische Sonnenlicht-Strahlen (God-Rays: Thronsaal, Skyline, Waldsee & Tannen-Allee, 1 Draw-Call!)
  const godRayMat = createGodRayMaterial();
  const godRayInsts: InstanceTransform[] = [
    { x: -11.5, y: CASTLE_TIER2_Y + 13.0, z: -22, sx: 6.4, sy: 25.0, sz: 6.4, ry: 0.15, rz: -0.34, rx: 0.1 },
    { x: 11.5, y: CASTLE_TIER2_Y + 13.0, z: -22, sx: 6.4, sy: 25.0, sz: 6.4, ry: -0.15, rz: 0.34, rx: 0.1 },
    { x: -11.5, y: CASTLE_TIER2_Y + 13.0, z: 2, sx: 6.4, sy: 25.0, sz: 6.4, ry: 0.15, rz: -0.34, rx: 0.1 },
    { x: 11.5, y: CASTLE_TIER2_Y + 13.0, z: 2, sx: 6.4, sy: 25.0, sz: 6.4, ry: -0.15, rz: 0.34, rx: 0.1 },
    { x: -11.5, y: CASTLE_TIER2_Y + 13.0, z: 26, sx: 6.4, sy: 25.0, sz: 6.4, ry: 0.15, rz: -0.34, rx: 0.1 },
    { x: 11.5, y: CASTLE_TIER2_Y + 13.0, z: 26, sx: 6.4, sy: 25.0, sz: 6.4, ry: -0.15, rz: 0.34, rx: 0.1 },
    { x: 0, y: 56.0, z: 84, sx: 14.0, sy: 54.0, sz: 14.0, ry: 0.2, rz: -0.22, rx: 0.18 },
    { x: -18, y: 42.0, z: 218, sx: 12.0, sy: 48.0, sz: 12.0, ry: 0.1, rz: -0.2, rx: 0.18 },
    { x: 18, y: 42.0, z: 218, sx: 12.0, sy: 48.0, sz: 12.0, ry: -0.1, rz: -0.2, rx: 0.18 },
    { x: 0, y: 64.0, z: -28, sx: 16.0, sy: 60.0, sz: 16.0, ry: 0, rz: -0.18, rx: 0.16 },
    { x: LAKE_CX + 6, y: 16.0, z: LAKE_CZ - 4, sx: 8.5, sy: 28.0, sz: 8.5, ry: 0.15, rz: -0.24, rx: 0.16 },
    { x: -14, y: 15.5, z: VILLAGE_Z + 4, sx: 7.5, sy: 26.0, sz: 7.5, ry: -0.1, rz: -0.22, rx: 0.16 },
    { x: 12, y: 15.5, z: VILLAGE_Z - 6, sx: 7.5, sy: 26.0, sz: 7.5, ry: 0.1, rz: -0.22, rx: 0.16 },
  ];
  // Durch Tannenwipfel brechende Nebel-Lichtschächte entlang des gesamten Waldpfads
  for (let gz = 535; gz <= 1255; gz += 60) {
    const gx = getRoadCenterX(gz) + ((gz % 120 === 55 ? -1 : 1) * 2.4);
    const gy = sampleTerrainMeshHeight(gx, gz);
    godRayInsts.push({
      x: gx,
      y: gy + 12.8,
      z: gz,
      sx: 7.2,
      sy: 26.0,
      sz: 7.2,
      ry: (gz * 0.03) % Math.PI,
      rz: gz % 120 === 55 ? -0.26 : 0.24,
      rx: 0.16,
    });
  }
  const maxGodRays = godRayInsts.length;
  const godRayMesh = buildInstancedMesh(
    new THREE.ConeGeometry(0.82, 1.0, 12, 1, true),
    godRayMat.material,
    godRayInsts,
    false,
    false
  );
  godRayMesh.renderOrder = 6;
  worldGroup.add(godRayMesh);

  // =========================================================================
  // 9. UMLAND: DICHTE NEBLIGE TANNENWALD-ALLEE, RUINEN & BODENNEBEL (INSTANCED!)
  // =========================================================================
  {
    const trunkInsts: InstanceTransform[] = [];
    const pineTier1Insts: InstanceTransform[] = [];
    const pineTier2Insts: InstanceTransform[] = [];
    const pineTier3Insts: InstanceTransform[] = [];
    const pineGlbInsts: InstanceTransform[] = [];
    const pineFoliageInsts: InstanceTransform[] = [];
    const rockInsts: InstanceTransform[] = [];
    const oakInsts: InstanceTransform[] = [];
    const oakFoliageInsts: InstanceTransform[] = [];
    const bushInsts: InstanceTransform[] = [];

    const pineDarkMat = createAnimeToonMaterial({
      color: 0x20352b,
      roughness: 0.91,
      rimColor: 0x62807a,
      rimStrength: 0.22,
    });
    const pineMidMat = createAnimeToonMaterial({
      color: 0x294235,
      roughness: 0.89,
      rimColor: 0x71928e,
      rimStrength: 0.24,
    });
    const pineTipMat = createAnimeToonMaterial({
      color: 0x314e3f,
      roughness: 0.87,
      rimColor: 0x89aab0,
      rimStrength: 0.28,
    });

    const isNearVillageStructure = (
      x: number,
      z: number,
      margin: number,
      includeFenceYard = true
    ): boolean => {
      // Kaels Randhütte + nördlicher Tür-Vorplatz + östliches Ackerfeld
      if (
        x >= KAEL_HUT_X - 5.2 - margin &&
        x <= KAEL_HUT_X + 9.4 + margin &&
        z >= KAEL_HUT_Z - 8.5 - margin &&
        z <= KAEL_HUT_Z + 5.2 + margin
      ) {
        return true;
      }
      // Voller Sicherheitsradius (~9 m) + krummer Zaunbereich (für alle zufälligen Bäume, Felsen & Büsche)
      if (includeFenceYard) {
        if (Math.hypot(x - KAEL_HUT_X, z - KAEL_HUT_Z) < 9.0 + margin) {
          return true;
        }
        if (
          x >= KAEL_HUT_X - 7.5 - margin &&
          x <= KAEL_HUT_X + 10.2 + margin &&
          z >= KAEL_HUT_Z - 8.5 - margin &&
          z <= KAEL_HUT_Z + 7.0 + margin
        ) {
          return true;
        }
      }
      // Alle 11 Dorf-Häuser (inkl. Dachüberstand)
      for (const [hx, hz, hr] of villageHouseClearances) {
        if (Math.hypot(x - hx, z - hz) < hr + margin) return true;
      }
      // Trampelpfad von Kaels Tür (-20, 1373.5) zur Dorfkreuzung (-4, 1356)
      {
        const ax = -20.0;
        const az = 1373.5;
        const bx = -4.0;
        const bz = 1356.0;
        const abx = bx - ax;
        const abz = bz - az;
        const tSeg = THREE.MathUtils.clamp(((x - ax) * abx + (z - az) * abz) / (abx * abx + abz * abz), 0, 1);
        if (Math.hypot(x - (ax + abx * tSeg), z - (az + abz * tSeg)) < 2.6 + margin * 0.5) {
          return true;
        }
      }
      // Querweg über die Dorfkreuzung (z = 1352)
      {
        const cxA = -22.0;
        const cxB = 24.0;
        const cSeg = THREE.MathUtils.clamp(x, cxA, cxB);
        if (Math.hypot(x - cSeg, z - 1352.0) < 2.6 + margin * 0.5) {
          return true;
        }
      }
      return false;
    };

    const addPine = (x: number, z: number, scale: number, seed: number) => {
      if (isNearVillageStructure(x, z, 3.5)) return;
      const ty = sampleTerrainMeshHeight(x, z);
      const isAlley = z >= 460 && z <= 1330;
      const effScale = isAlley ? scale : scale * 0.92;
      const ry = (seed * 1.37) % (Math.PI * 2);
      const leanX = Math.sin(seed * 2.17) * 0.045;
      const leanZ = Math.cos(seed * 1.73) * 0.045;
      const tintA = seed % 3 === 0 ? 0xffffff : seed % 3 === 1 ? 0xdde7e0 : 0xc7d6cd;
      const tintB = seed % 2 === 0 ? 0xffffff : 0xd5e2db;
      const pineTint = seed % 4 === 0 ? 0xf2f0e6 : seed % 4 === 1 ? 0xe0e6da : seed % 4 === 2 ? 0xd6dfd2 : 0xebe6d6;

      pineGlbInsts.push({
        x,
        y: ty - 0.14 * effScale,
        z,
        sx: 1.18 * effScale,
        sy: 1.28 * effScale,
        sz: 1.18 * effScale,
        ry,
        rx: leanX,
        rz: leanZ,
        color: seed % 2 === 0 ? 0xf4eee8 : 0xe4dcd4,
      });
      pineFoliageInsts.push({
        x,
        y: ty - 0.14 * effScale,
        z,
        sx: 1.18 * effScale,
        sy: 1.28 * effScale,
        sz: 1.18 * effScale,
        ry,
        rx: leanX,
        rz: leanZ,
        color: pineTint,
      });
      // Proportionale Stamm-Kollision passend zur Tannen-Instanzskalierung
      trunkColliders.push({
        x,
        z,
        radius: THREE.MathUtils.clamp(0.32 * (1.18 * effScale), 0.28, 0.62),
        minY: ty - 0.5,
        maxY: ty + 7.5 * (1.28 * effScale),
      });

      trunkInsts.push({
        x,
        y: ty + 2.5 * effScale,
        z,
        sx: 0.68 * effScale,
        sy: 5.2 * effScale,
        sz: 0.68 * effScale,
        ry,
        rx: leanX,
        rz: leanZ,
      });
      pineTier1Insts.push({
        x,
        y: ty + 4.35 * effScale,
        z,
        sx: 2.55 * effScale,
        sy: 3.9 * effScale,
        sz: 2.55 * effScale,
        ry,
        rx: leanX,
        rz: leanZ,
        color: tintA,
      });
      pineTier2Insts.push({
        x: x + leanZ * 0.6,
        y: ty + 6.45 * effScale,
        z: z - leanX * 0.6,
        sx: 2.4 * effScale,
        sy: 3.55 * effScale,
        sz: 2.4 * effScale,
        ry: ry + 0.55,
        rx: leanX,
        rz: leanZ,
        color: tintB,
      });
      pineTier3Insts.push({
        x: x + leanZ * 1.1,
        y: ty + 8.45 * effScale,
        z: z - leanX * 1.1,
        sx: 2.05 * effScale,
        sy: 3.25 * effScale,
        sz: 2.05 * effScale,
        ry: ry + 1.15,
        rx: leanX,
        rz: leanZ,
        color: tintA,
      });
    };

    // 1. Enge, beklemmende Tannen-Allee dicht entlang beider Wegesränder (z = 488 .. 1318)
    let alleySeed = 11;
    for (let z = 488; z <= 1318; z += 4.5) {
      const roadX = getRoadCenterX(z);
      for (const side of [-1, 1]) {
        alleySeed++;
        const offset = 7.8 + ((alleySeed * 23) % 28) * 0.11;
        const x = roadX + side * offset;
        const zJit = z + (((alleySeed * 13) % 10) - 5) * 0.28;
        if (Math.hypot(x, zJit - VILLAGE_Z) < 40) continue;
        if (Math.hypot(x - LAKE_CX, zJit - LAKE_CZ) < LAKE_R + 4.2) continue;
        if (Math.abs(zJit - RIVER_Z) < RIVER_HALF_W + 3.5) continue;
        if (zJit < 495 && Math.abs(x) < 44) continue;
        addPine(x, zJit, 1.05 + ((alleySeed * 7) % 11) * 0.085, alleySeed);
      }
    }

    // 2. Tiefer, dichter Tannenwald links & rechts hinter der Allee (z = 460 .. 1420)
    let tSeed = 101;
    for (let i = 0; i < 620; i++) {
      const z = 460 + (i / 620) * 965;
      const roadX = getRoadCenterX(z);
      const side = i % 2 === 0 ? -1 : 1;
      const x = roadX + side * (11.4 + ((tSeed * 37) % 128));
      tSeed++;
      if (Math.hypot(x, z - VILLAGE_Z) < 41) continue;
      if (Math.hypot(x - LAKE_CX, z - LAKE_CZ) < LAKE_R + 4.5) continue;
      if (Math.abs(z - RIVER_Z) < RIVER_HALF_W + 4.5) continue;
      if (Math.abs(x - roadX) < 10.6) continue;
      if (z < 495 && Math.abs(x) < 45) continue;
      addPine(x, z, 0.92 + (tSeed % 9) * 0.13, tSeed);
    }

    // Wegmarkierungs-Felsen (Cairns), alte Ruinen-Säulen, schiefe Wegweiser & verlassene Karren im Tannenwald!
    const ruinInsts: InstanceTransform[] = [];
    const signInsts: InstanceTransform[] = [];
    const cartInsts: InstanceTransform[] = [];

    for (let rz = 530; rz <= 1250; rz += 68) {
      const rx = getRoadCenterX(rz);
      const side = (rz / 68) % 2 === 0 ? -1 : 1;
      const cxRock = rx + side * 7.8;
      const ryBase = sampleTerrainMeshHeight(cxRock, rz);
      rockInsts.push({
        x: cxRock,
        y: ryBase + 0.65,
        z: rz,
        sx: 1.45,
        sy: 1.45,
        sz: 1.35,
        ry: rz * 0.11,
      });

      // Verwitterte Ruinen-Säulen entlang des Tannenwalds
      const ruinX = rx - side * 9.5;
      const ruinY = sampleTerrainMeshHeight(ruinX, rz + 14);
      ruinInsts.push({
        x: ruinX,
        y: ruinY + 2.2,
        z: rz + 14,
        sx: 1.15,
        sy: 4.4 + (rz % 3) * 0.7,
        sz: 1.15,
        ry: rz * 0.25,
        rx: side * 0.08,
      });
    }

    // Schiefe hölzerne Wegweiser an den Biegungen der Königsstraße
    for (const [sz, sSide] of [
      [1272, 1],
      [1190, -1],
      [1055, 1],
      [940, -1],
      [785, 1],
      [625, -1],
    ] as [number, number][]) {
      const sx = getRoadCenterX(sz) + sSide * 6.8;
      const sy = sampleTerrainMeshHeight(sx, sz);
      signInsts.push({ x: sx, y: sy + 1.35, z: sz, sx: 0.18, sy: 2.7, sz: 0.18, ry: sz * 0.1, rz: sSide * 0.14 });
      signInsts.push({ x: sx - sSide * 0.28, y: sy + 2.15, z: sz, sx: 1.15, sy: 0.28, sz: 0.08, ry: -0.25 * sSide, rz: -0.1 * sSide });
    }

    // Verlassene umgestürzte Karren an Banditen-Spuren
    for (const [cz, cSide] of [
      [1112, -1],
      [958, 1],
      [720, -1],
      [602, 1],
    ] as [number, number][]) {
      const cxCart = getRoadCenterX(cz) + cSide * 7.4;
      const cyCart = sampleTerrainMeshHeight(cxCart, cz);
      cartInsts.push({
        x: cxCart,
        y: cyCart + 0.55,
        z: cz,
        sx: 2.4,
        sy: 1.1,
        sz: 1.6,
        ry: cSide * 0.85,
        rz: cSide * 0.42,
      });
    }

    // Tannen & Felsen rund um den Waldsee & außerhalb der Ringstadt
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      if (a < 0.35 || a > Math.PI * 2 - 0.35) continue; // Fischersteg frei lassen
      const tx = LAKE_CX + Math.cos(a) * (LAKE_R + 4.8 + (i % 3) * 2.5);
      const tz = LAKE_CZ + Math.sin(a) * (LAKE_R + 4.8 + (i % 3) * 2.5);
      addPine(tx, tz, 0.98 + (i % 4) * 0.18, 500 + i);
      const rx = LAKE_CX + Math.cos(a + 0.12) * (LAKE_R + 1.2);
      const rz = LAKE_CZ + Math.sin(a + 0.12) * (LAKE_R + 1.2);
      if (!isNearVillageStructure(rx, rz, 2.8)) {
        rockInsts.push({
          x: rx,
          y: sampleTerrainMeshHeight(rx, rz) + 0.42,
          z: rz,
          sx: 1.8 + (i % 3) * 0.6,
          sy: 1.1 + (i % 2) * 0.5,
          sz: 1.6,
          ry: a,
        });
      }
    }
    for (let i = 0; i < 110; i++) {
      const a = (i / 110) * Math.PI * 2;
      const r = 420 + (i % 5) * 24;
      const tx = Math.cos(a) * r;
      const tz = Math.sin(a) * r;
      if (Math.abs(tx) < 22 || Math.abs(tz) < 22) continue;
      addPine(tx, tz, 1.0 + (i % 5) * 0.18, 900 + i);
    }

    const pinePhGroup = new THREE.Group();
    pinePhGroup.userData.noMerge = true;
    const pinePhTrunk = buildInstancedMesh(new THREE.CylinderGeometry(0.24, 0.48, 1, 6), treeTrunkMat, trunkInsts, false, true);
    const pinePhT1 = buildInstancedMesh(new THREE.ConeGeometry(1, 1, 7), pineDarkMat, pineTier1Insts, false, true);
    const pinePhT2 = buildInstancedMesh(new THREE.ConeGeometry(0.82, 1, 7), pineMidMat, pineTier2Insts, false, true);
    const pinePhT3 = buildInstancedMesh(new THREE.ConeGeometry(0.58, 1, 7), pineTipMat, pineTier3Insts, false, true);
    pinePhGroup.add(pinePhTrunk, pinePhT1, pinePhT2, pinePhT3);
    worldGroup.add(pinePhGroup);

    // Prozedurale 9-11-Etagen-Tanne (2 Draw-Calls: Rinde + Nadelzweige mit Alpha-Cutout)
    loadMultiPartGlb('assets/models/pine_tree.glb', (parts) => {
      worldGroup.remove(pinePhGroup);
      pinePhTrunk.geometry.dispose();
      pinePhT1.geometry.dispose();
      pinePhT2.geometry.dispose();
      pinePhT3.geometry.dispose();
      for (const part of parts) {
        const inst = buildInstancedMesh(part.geo, part.mat, part.isFoliage ? pineFoliageInsts : pineGlbInsts, false, true);
        if (part.customDepthMaterial) inst.customDepthMaterial = part.customDepthMaterial;
        inst.userData.noMerge = true;
        worldGroup.add(inst);
      }
    });

    // Eichen (oak_tree.glb, gedämpfte warme Grüntöne) rund um Dorf Aschenbach, Flusswiese & Südtor
    const warmOakTints = [0xd4c9aa, 0xc8c0a0, 0xded3b2, 0xc2b998];
    const addOak = (x: number, z: number, scale: number, seed: number) => {
      if (isNearVillageStructure(x, z, 3.5)) return;
      const ty = sampleTerrainMeshHeight(x, z);
      const ry = (seed * 1.91) % (Math.PI * 2);
      const rx = Math.sin(seed * 2.3) * 0.035;
      const rz = Math.cos(seed * 1.7) * 0.035;
      oakInsts.push({
        x,
        y: ty - 0.14 * scale,
        z,
        sx: scale,
        sy: scale * (0.96 + (seed % 3) * 0.06),
        sz: scale,
        ry,
        rx,
        rz,
        color: seed % 2 === 0 ? 0xf5efe6 : 0xe4dbd0,
      });
      oakFoliageInsts.push({
        x,
        y: ty - 0.14 * scale,
        z,
        sx: scale,
        sy: scale * (0.96 + (seed % 3) * 0.06),
        sz: scale,
        ry,
        rx,
        rz,
        color: warmOakTints[seed % warmOakTints.length],
      });
      // Proportionale Stamm-Kollision passend zur Eichen-Instanzskalierung
      trunkColliders.push({
        x,
        z,
        radius: THREE.MathUtils.clamp(0.42 * scale, 0.34, 0.72),
        minY: ty - 0.5,
        maxY: ty + 5.5 * scale,
      });
    };
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const r = 40 + (i % 3) * 9.5;
      const ox = Math.cos(a) * r;
      const oz = VILLAGE_Z + Math.sin(a) * r;
      if (Math.abs(ox) < 13.5) continue;
      if (Math.hypot(ox - LAKE_CX, oz - LAKE_CZ) < LAKE_R + 6.5) continue;
      if (Math.hypot(ox - KAEL_HUT_X, oz - KAEL_HUT_Z) < 11.0) continue;
      addOak(ox, oz, 1.08 + (i % 4) * 0.14, 200 + i);
    }
    for (const [ox, oz, sc] of [
      [-31, VILLAGE_Z + 35, 1.18],
      [18, VILLAGE_Z + 30, 1.12],
      [21, VILLAGE_Z - 24, 1.24],
      [-23, VILLAGE_Z - 25, 1.15],
      [riverBridgeX - 24, RIVER_Z - 24, 1.32],
      [riverBridgeX + 26, RIVER_Z - 22, 1.20],
      [riverBridgeX - 26, RIVER_Z + 26, 1.18],
      [riverBridgeX + 24, RIVER_Z + 28, 1.28],
      [-42, 438, 1.25],
      [44, 432, 1.22],
      [-62, 472, 1.35],
      [66, 480, 1.30],
    ] as [number, number, number][]) {
      addOak(ox, oz, sc, Math.round(Math.abs(ox * 3 + oz)));
    }
    loadMultiPartGlb('assets/models/oak_tree.glb', (parts) => {
      for (const part of parts) {
        const inst = buildInstancedMesh(part.geo, part.mat, part.isFoliage ? oakFoliageInsts : oakInsts, false, true);
        if (part.customDepthMaterial) inst.customDepthMaterial = part.customDepthMaterial;
        inst.userData.noMerge = true;
        worldGroup.add(inst);
      }
    });

    // Büsche (forest_bush.glb, 10-15 cm im Boden versenkt, gedeckte warme Grüntöne)
    const warmBushTints = [0xcfc5a4, 0xc3bc9a, 0xd8cea9, 0xbab490];
    const addBush = (x: number, z: number, scale: number, seed: number, isFenceDecor = false) => {
      if (isNearVillageStructure(x, z, isFenceDecor ? 0.5 : 1.5, !isFenceDecor)) return;
      const ty = sampleTerrainMeshHeight(x, z);
      const sink = 0.10 + (seed % 6) * 0.01; // 10-15 cm Bodenhaftung
      bushInsts.push({
        x,
        y: ty - sink,
        z,
        sx: scale * (0.94 + (seed % 3) * 0.08),
        sy: scale * (0.86 + (seed % 4) * 0.07),
        sz: scale * (0.92 + (seed % 3) * 0.09),
        ry: (seed * 2.13) % (Math.PI * 2),
        rx: Math.sin(seed * 1.4) * 0.04,
        rz: Math.cos(seed * 1.8) * 0.04,
        color: warmBushTints[seed % warmBushTints.length],
      });
    };
    // Organische Büsche an Kaels Zaunecken, Häuserecken & rund um Dorf Aschenbach
    for (const [bx, bz, sc, sd] of [
      [KAEL_HUT_X - 7.3, KAEL_HUT_Z - 3.8, 0.92, 301],
      [KAEL_HUT_X - 7.4, KAEL_HUT_Z + 4.9, 1.05, 302],
      [KAEL_HUT_X + 9.8, KAEL_HUT_Z + 5.6, 0.95, 303],
      [KAEL_HUT_X + 1.8, KAEL_HUT_Z + 6.5, 0.88, 304],
      [-10.2, VILLAGE_Z + 11.2, 0.86, 305],
      [10.8, VILLAGE_Z + 12.2, 0.90, 306],
      [-11.2, VILLAGE_Z - 12.0, 0.92, 307],
      [11.4, VILLAGE_Z - 11.5, 0.88, 308],
      [-9.5, VILLAGE_Z - 24.8, 0.95, 309],
      [10.2, VILLAGE_Z - 23.6, 0.92, 310],
    ] as [number, number, number, number][]) {
      addBush(bx, bz, sc, sd, true);
    }
    for (let i = 0; i < 42; i++) {
      const a = (i / 42) * Math.PI * 2;
      const r = 34 + (i % 4) * 5.2;
      const bx = Math.cos(a) * r;
      const bz = VILLAGE_Z + Math.sin(a) * r;
      if (Math.abs(bx) < 9.5) continue;
      if (Math.hypot(bx - LAKE_CX, bz - LAKE_CZ) < LAKE_R + 2.2) continue;
      addBush(bx, bz, 0.90 + (i % 4) * 0.14, 400 + i);
    }
    // Waldsee-Ufer & Waldallee-Ränder
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      if (a < 0.38 || a > Math.PI * 2 - 0.38) continue;
      const bx = LAKE_CX + Math.cos(a) * (LAKE_R + 2.4 + (i % 2) * 1.2);
      const bz = LAKE_CZ + Math.sin(a) * (LAKE_R + 2.4 + (i % 2) * 1.2);
      addBush(bx, bz, 0.92 + (i % 3) * 0.16, 460 + i);
    }
    for (let i = 0; i < 76; i++) {
      const bz = 505 + (i / 76) * 790;
      if (Math.abs(bz - RIVER_Z) < RIVER_HALF_W + 3.5) continue;
      const side = i % 2 === 0 ? -1 : 1;
      const bx = getRoadCenterX(bz) + side * (6.2 + (i % 5) * 1.1);
      addBush(bx, bz, 0.82 + (i % 4) * 0.16, 520 + i);
    }
    loadMultiPartGlb('assets/models/forest_bush.glb', (parts) => {
      for (const part of parts) {
        const inst = buildInstancedMesh(part.geo, part.mat, bushInsts, false, true);
        if (part.customDepthMaterial) inst.customDepthMaterial = part.customDepthMaterial;
        inst.userData.noMerge = true;
        worldGroup.add(inst);
        forestSmallPropMeshes.push(inst);
      }
    });

    // Bemooste Felsen (mossy_rock.glb, H=0.80m, min_y=0.0 -> 20-30% im Boden versenkt + leichte Neigung!)
    const mossyRockInsts: InstanceTransform[] = rockInsts.map((it, idx) => {
      const baseY = it.y - (idx < 11 ? 0.65 : 0.42);
      const sy = it.sy * 1.18;
      return {
        x: it.x,
        y: baseY - 0.20 * sy, // 25% von H=0.80m in den Boden senken
        z: it.z,
        sx: it.sx * 0.92,
        sy,
        sz: it.sz * 0.92,
        ry: it.ry,
        rx: Math.sin(idx * 2.1) * 0.11,
        rz: Math.cos(idx * 1.7) * 0.11,
        color: idx % 3 === 0 ? 0xf4f2ea : idx % 3 === 1 ? 0xe0dfd8 : 0xd4d2c8,
      };
    });
    // Proportionale OBB-Collider für alle mossy_rock.glb-Instanzen (Büsche bleiben begehbar!)
    for (const mr of mossyRockInsts) {
      orientedColliders.push({
        cx: mr.x,
        cz: mr.z,
        halfW: 0.88 * mr.sx,
        halfD: 0.54 * mr.sz,
        rotY: mr.ry,
        minY: mr.y,
        maxY: mr.y + 0.78 * mr.sy,
      });
    }
    const rockPh = addCompactSmallPropMesh(new THREE.DodecahedronGeometry(1, 0), castleRockMat, rockInsts, false);
    loadMultiPartGlb('assets/models/mossy_rock.glb', (parts) => {
      if (rockPh.forestMesh) {
        worldGroup.remove(rockPh.forestMesh);
        rockPh.forestMesh.geometry.dispose();
        const fi = forestSmallPropMeshes.indexOf(rockPh.forestMesh);
        if (fi >= 0) forestSmallPropMeshes.splice(fi, 1);
      }
      if (rockPh.cityMesh) {
        worldGroup.remove(rockPh.cityMesh);
        rockPh.cityMesh.geometry.dispose();
        const ci = citySmallPropMeshes.indexOf(rockPh.cityMesh);
        if (ci >= 0) citySmallPropMeshes.splice(ci, 1);
      }
      for (const part of parts) {
        const swapped = addCompactSmallPropMesh(part.geo, part.mat, mossyRockInsts, false);
        if (swapped.forestMesh) swapped.forestMesh.userData.noMerge = true;
        if (swapped.cityMesh) swapped.cityMesh.userData.noMerge = true;
      }
    });
    if (ruinInsts.length > 0) {
      worldGroup.add(buildInstancedMesh(new THREE.CylinderGeometry(0.55, 0.65, 1, 8), castleMossyMat, ruinInsts, false, false));
    }
    if (signInsts.length > 0) {
      addCompactSmallPropMesh(new THREE.BoxGeometry(1, 1, 1), darkTimberMat, signInsts, false);
    }
    if (cartInsts.length > 0) {
      addCompactSmallPropMesh(new THREE.BoxGeometry(1, 1, 1), woodMat, cartInsts, false);
    }

    // Dichter Bodennebel-Schleier in der Tannen-Allee (38 weiche radiale Nebel-Scheiben mit frustumCulled=true!)
    const mistCanvas = document.createElement('canvas');
    mistCanvas.width = 128;
    mistCanvas.height = 128;
    const mCtx = mistCanvas.getContext('2d')!;
    const mGrad = mCtx.createRadialGradient(64, 64, 8, 64, 64, 64);
    mGrad.addColorStop(0, 'rgba(182, 204, 218, 0.40)');
    mGrad.addColorStop(0.52, 'rgba(138, 160, 178, 0.19)');
    mGrad.addColorStop(1, 'rgba(130, 152, 175, 0.0)');
    mCtx.fillStyle = mGrad;
    mCtx.fillRect(0, 0, 128, 128);
    const mistTex = new THREE.CanvasTexture(mistCanvas);
    mistTex.colorSpace = THREE.SRGBColorSpace;
    const mistMat = new THREE.MeshBasicMaterial({
      map: mistTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mistGeo = new THREE.PlaneGeometry(36, 36);
    for (let m = 0; m < 38; m++) {
      const mz = 490 + (m / 37) * 800;
      const mx = getRoadCenterX(mz) + ((m % 3) - 1) * 11.5;
      const my = sampleTerrainMeshHeight(mx, mz) + 0.85 + (m % 3) * 0.42;
      const wisp = new THREE.Mesh(mistGeo, mistMat);
      wisp.userData.noMerge = true;
      wisp.rotation.x = -Math.PI / 2;
      wisp.position.set(mx, my, mz);
      wisp.frustumCulled = true;
      worldGroup.add(wisp);
      fogWisps.push({ mesh: wisp, baseX: mx, baseZ: mz, phase: m * 0.9, speed: 0.35 + (m % 4) * 0.12 });
    }

    // 2 Windmühlen vor dem äußeren Südtor (z = 445..475)
    for (const [wx, wz] of [[-48, 455], [52, 468]] as [number, number][]) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 4.4, 15.0, 10), plasterCreamMat);
      tower.position.set(wx, 7.5, wz);
      worldGroup.add(tower);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(3.4, 4.2, 10), fireRoofMat);
      cap.position.set(wx, 17.0, wz);
      worldGroup.add(cap);
      const hub = new THREE.Group();
      hub.userData.noMerge = true;
      hub.position.set(wx, 13.8, wz + 3.2);
      for (let b = 0; b < 4; b++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.95, 7.8, 0.14), woodMat);
        blade.rotation.z = (b * Math.PI) / 2;
        blade.position.set(Math.sin(blade.rotation.z) * 3.9, Math.cos(blade.rotation.z) * 3.9, 0);
        hub.add(blade);
      }
      worldGroup.add(hub);
      windmillBlades.push(hub);
      colliders.push(createBoxCollider(wx, 7.5, wz, 8.6, 15.0, 8.6));
    }
  }

  // Spieler-zentriertes GPU-Wrap-Around 3D-Grasfeld (1 Draw-Call, R = 23m, 4-Tap NearestFilter Heightmap!)
  const GRASS_RADIUS = 23.0;
  const GRASS_SPAN = GRASS_RADIUS * 2.0;
  const GRASS_COUNT_HIGH = 3600;
  const GRASS_COUNT_MED = 2600;
  const GRASS_COUNT_LOW = 1200;

  // Heightmap als 16-bit RGBA DataTexture (100% WebGL-sicher ohne FloatType+LinearFilter!)
  const H_MIN = -2.0;
  const H_MAX = 120.0;
  const hCols = SEGS_X + 1;
  const hRows = SEGS_Z + 1;
  const hBytes = new Uint8Array(hCols * hRows * 4);
  for (let i = 0; i < terrainHeights.length; i++) {
    const norm = THREE.MathUtils.clamp((terrainHeights[i] - H_MIN) / (H_MAX - H_MIN), 0, 1);
    const v16 = Math.round(norm * 65535);
    hBytes[i * 4] = (v16 >> 8) & 255;
    hBytes[i * 4 + 1] = v16 & 255;
    hBytes[i * 4 + 2] = 0;
    hBytes[i * 4 + 3] = 255;
  }
  const terrainHeightTex = new THREE.DataTexture(hBytes, hCols, hRows, THREE.RGBAFormat, THREE.UnsignedByteType);
  terrainHeightTex.minFilter = THREE.NearestFilter;
  terrainHeightTex.magFilter = THREE.NearestFilter;
  terrainHeightTex.wrapS = THREE.ClampToEdgeWrapping;
  terrainHeightTex.wrapT = THREE.ClampToEdgeWrapping;
  terrainHeightTex.generateMipmaps = false;
  terrainHeightTex.flipY = false;
  terrainHeightTex.needsUpdate = true;

  // 14 Exclusions (11 Dorf-Hütten + Kaels Hütte + Lagerfeuer + Spawn)
  const grassExclVecs: THREE.Vector4[] = [];
  for (let i = 0; i < 14; i++) {
    grassExclVecs.push(i < grassExclusions.length ? grassExclusions[i] : new THREE.Vector4(99999, 99999, 0, 0));
  }

  // 60x60 = 3.600 gleichmäßig gejitterte Offsets, deterministisch gemischt für sauberes Preset-Slicing
  const grassGridSide = 60;
  const grassOffsets: Array<{ ox: number; oz: number; ry: number; sx: number; sy: number; sz: number; col: number }> = [];
  const grassTints = [0xf2f0de, 0xe0e6c8, 0xffffff, 0xe8e0be];
  let gRng = 1337;
  const nextRand = () => {
    gRng = (gRng * 1664525 + 1013904223) >>> 0;
    return gRng / 4294967296;
  };
  const cellStep = GRASS_SPAN / grassGridSide;
  for (let iz = 0; iz < grassGridSide; iz++) {
    for (let ix = 0; ix < grassGridSide; ix++) {
      const ox = -GRASS_RADIUS + (ix + 0.5) * cellStep + (nextRand() - 0.5) * cellStep * 0.88;
      const oz = -GRASS_RADIUS + (iz + 0.5) * cellStep + (nextRand() - 0.5) * cellStep * 0.88;
      const sBase = 0.82 + nextRand() * 0.44;
      grassOffsets.push({
        ox,
        oz,
        ry: nextRand() * Math.PI * 2,
        sx: sBase,
        sy: 0.78 + nextRand() * 0.52,
        sz: sBase,
        col: grassTints[Math.floor(nextRand() * grassTints.length)],
      });
    }
  }
  for (let i = grassOffsets.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = grassOffsets[i];
    grassOffsets[i] = grassOffsets[j];
    grassOffsets[j] = tmp;
  }

  const grassTuftGeo = createGrassTuftGeometry();
  const grassTuftMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  grassTuftMat.customProgramCacheKey = () => 'grass-gpu-wrap-v2';
  grassTuftMat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrassTime = grassWindUniform;
    shader.uniforms.uPlayerXZ = grassPlayerUniform;
    shader.uniforms.uHeightTex = { value: terrainHeightTex };
    shader.uniforms.uGrassExcl = { value: grassExclVecs };

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `
      #include <common>
      uniform float uGrassTime;
      uniform vec2 uPlayerXZ;
      uniform sampler2D uHeightTex;
      uniform vec4 uGrassExcl[14];

      float gRoadCenterX( float z ) {
        if ( z <= 480.0 || z >= 1270.0 ) return 0.0;
        float e0 = smoothstep( 480.0, 550.0, z );
        float e1 = 1.0 - smoothstep( 1195.0, 1270.0, z );
        return e0 * e1 * ( sin( ( z - 480.0 ) / 132.0 ) * 64.0 + sin( ( z - 480.0 ) / 64.0 ) * 20.0 );
      }

      float gDecodeH( vec2 uv ) {
        vec4 t = texture2D( uHeightTex, uv );
        float v = ( t.r * 255.0 * 256.0 + t.g * 255.0 ) / 65535.0;
        return -2.0 + v * 122.0;
      }

      float gSampleTerrainY( vec2 wp ) {
        float gx = clamp( ( wp.x + 820.0 ) / 10.0, 0.0, 163.999 );
        float gz = clamp( ( wp.y + 760.0 ) / 10.0, 0.0, 239.999 );
        float ix0 = floor( gx );
        float iz0 = floor( gz );
        float fx = gx - ix0;
        float fz = gz - iz0;
        float h00 = gDecodeH( vec2( ( ix0 + 0.5 ) / 165.0, ( iz0 + 0.5 ) / 241.0 ) );
        float h10 = gDecodeH( vec2( ( ix0 + 1.5 ) / 165.0, ( iz0 + 0.5 ) / 241.0 ) );
        float h01 = gDecodeH( vec2( ( ix0 + 0.5 ) / 165.0, ( iz0 + 1.5 ) / 241.0 ) );
        float h11 = gDecodeH( vec2( ( ix0 + 1.5 ) / 165.0, ( iz0 + 1.5 ) / 241.0 ) );
        return mix( mix( h00, h10, fx ), mix( h01, h11, fx ), fz );
      }
      `
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `
      vec2 gBaseOff = vec2( 0.0 );
      #ifdef USE_INSTANCING
        gBaseOff = vec2( instanceMatrix[3][0], instanceMatrix[3][2] );
      #endif
      vec2 gRel = mod( gBaseOff - uPlayerXZ + 23.0, 46.0 ) - 23.0;
      vec2 gWp = uPlayerXZ + gRel;
      float gGroundY = gSampleTerrainY( gWp );

      // Sanfter Rand-Fade (18..23m) + gemeinsame Aussparungs-Maske (Straße, Dorfplatz, Häuser, Wasser, Stadt)
      float gMask = smoothstep( 23.0, 17.5, length( gRel ) );
      if ( gGroundY < -0.10 ) gMask = 0.0;
      if ( length( gWp ) < 402.0 ) gMask = 0.0;
      if ( gWp.y > 394.0 && gWp.y < 1388.0 && abs( gWp.x - gRoadCenterX( gWp.y ) ) < 3.65 ) gMask = 0.0;
      if ( length( gWp - vec2( 0.0, 1352.0 ) ) < 11.2 ) gMask = 0.0;
      if ( abs( gWp.y - 840.0 ) < 14.5 ) gMask = 0.0;
      if ( length( gWp - vec2( -48.0, 1362.0 ) ) < 29.2 ) gMask = 0.0;
      if ( gWp.x > -28.5 && gWp.x < -16.5 && abs( gWp.y - 1362.0 ) < 2.6 ) gMask = 0.0;
      // Kaels Hütte + nördlicher Vorplatz + Ackerfeld + Trampelpfad + Querweg grasfrei halten
      if ( gWp.x > -25.2 && gWp.x < -15.0 && gWp.y > 1372.0 && gWp.y < 1382.6 ) gMask = 0.0;
      if ( gWp.x > -15.2 && gWp.x < -10.8 && gWp.y > 1376.0 && gWp.y < 1382.4 ) gMask = 0.0;
      {
        vec2 gFpA = vec2( -20.0, 1373.5 );
        vec2 gFpB = vec2( -4.0, 1356.0 );
        vec2 gFpAB = gFpB - gFpA;
        float gFpT = clamp( dot( gWp - gFpA, gFpAB ) / dot( gFpAB, gFpAB ), 0.0, 1.0 );
        if ( length( gWp - ( gFpA + gFpAB * gFpT ) ) < 1.9 ) gMask = 0.0;
      }
      if ( gWp.x > -22.0 && gWp.x < 24.0 && abs( gWp.y - 1352.0 ) < 2.5 ) gMask = 0.0;
      for ( int ei = 0; ei < 14; ei++ ) {
        vec2 ed = gWp - uGrassExcl[ei].xy;
        if ( dot( ed, ed ) < uGrassExcl[ei].z ) gMask = 0.0;
      }

      vec3 gLocalPos = transformed;
      float gPin = clamp( gLocalPos.y / 0.65, 0.0, 1.0 );
      gPin = gPin * gPin;
      #ifdef USE_INSTANCING
        gLocalPos = mat3( instanceMatrix ) * gLocalPos;
      #endif
      float gPhase = gWp.x * 0.23 + gWp.y * 0.19;
      float gWind = sin( uGrassTime * 1.85 + gPhase ) * 0.11 + sin( uGrassTime * 3.3 + gPhase * 1.7 ) * 0.04;
      gLocalPos.x += gWind * gPin;
      gLocalPos.z += gWind * 0.55 * gPin;
      gLocalPos *= gMask;

      vec4 mvPosition = modelViewMatrix * vec4( gLocalPos + vec3( gWp.x, gGroundY - 0.04, gWp.y ), 1.0 );
      gl_Position = projectionMatrix * mvPosition;
      `
    );
  };

  const grassFieldMesh = new THREE.InstancedMesh(grassTuftGeo, grassTuftMat, GRASS_COUNT_HIGH);
  grassFieldMesh.count = GRASS_COUNT_MED;
  grassFieldMesh.frustumCulled = false; // Pflicht für GPU-Wrap-Around!
  grassFieldMesh.castShadow = false;
  grassFieldMesh.receiveShadow = false;
  grassFieldMesh.userData.noMerge = true;
  grassFieldMesh.userData.noFrustumCull = true;
  {
    const gDummy = new THREE.Object3D();
    const gCol = new THREE.Color();
    for (let i = 0; i < GRASS_COUNT_HIGH; i++) {
      const it = grassOffsets[i];
      gDummy.position.set(it.ox, 0, it.oz);
      gDummy.rotation.set(0, it.ry, 0);
      gDummy.scale.set(it.sx, it.sy, it.sz);
      gDummy.updateMatrix();
      grassFieldMesh.setMatrixAt(i, gDummy.matrix);
      gCol.setHex(it.col);
      grassFieldMesh.setColorAt(i, gCol);
    }
    grassFieldMesh.instanceMatrix.needsUpdate = true;
    if (grassFieldMesh.instanceColor) grassFieldMesh.instanceColor.needsUpdate = true;
  }
  worldGroup.add(grassFieldMesh);

  // =========================================================================
  // 10. 37 VRM-NPCs (MITTELALTER-GEWÄNDER, GRÖSSEN- & STATUR-VIELFALT)
  // =========================================================================
  interface NPCSpec {
    id: string;
    name: string;
    role: string;
    accentColor: string;
    modelUrl: string;
    x: number;
    z: number;
    baseYaw: number;
    poseStyle: NPCPoseStyle;
    targetHeight?: number;
    bodyWidthScale?: number;
    outfitStyle?: MedievalOutfitStyle;
    clothingTintHex?: number;
    topColorHex?: number;
    bottomColorHex?: number;
    accentColorHex?: number;
    hairTintHex?: number;
    skinTintHex?: number;
    isQuestGiver?: boolean;
    hasHalberd?: boolean;
    hasHammer?: boolean;
    patrolPoints?: [number, number][];
    dialogue: NPCDialogueLine[];
  }

  const spawnNPC = (cfg: NPCSpec) => {
    const group = new THREE.Group();
    group.userData.noMerge = true;
    group.visible = false;
    const pos = new THREE.Vector3(cfg.x, 0, cfg.z);
    group.position.copy(pos);
    group.rotation.y = cfg.baseYaw;

    let questDiamond: THREE.Mesh | undefined;
    if (cfg.isQuestGiver) {
      questDiamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
      questDiamond.position.set(0, 2.52, 0);
      group.add(questDiamond);
    }

    const npcData: NPCData = {
      id: cfg.id,
      name: cfg.name,
      role: cfg.role,
      accentColor: cfg.accentColor,
      group,
      position: pos,
      baseYaw: cfg.baseYaw,
      poseStyle: cfg.poseStyle,
      isQuestGiver: cfg.isQuestGiver,
      questDiamond,
      patrolPoints: cfg.patrolPoints?.map(([px, pz]) => new THREE.Vector3(px, 0, pz)),
      patrolIndex: 0,
      patrolWait: Math.random() * 1.5,
      walkSpeed: 1.7,
      animAccum: Math.random() * 0.05,
      dialogue: cfg.dialogue,
    };

    const deterministicScale = (id: string): number => {
      let h = 2166136261;
      for (let i = 0; i < id.length; i++) {
        h ^= id.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      const t = ((h >>> 0) % 1000) / 1000;
      return 0.93 + t * 0.13; // 0.93–1.06× Variation
    };

    const attachNpcProps = (attachToRightHand: (obj: THREE.Object3D) => void, isVRM0: boolean, isMixamoGLB = false) => {
      if (cfg.hasHalberd) {
        const pole = new THREE.Group();
        if (isMixamoGLB) {
          // Mixamo RightHand (No Fingers): +Y entlang Handfläche, +X Daumenseite, +Z Handinnenfläche
          pole.position.set(0.005, 0.085, 0.032);
          pole.rotation.set(0.15, 0, -Math.PI * 0.48);
        } else {
          pole.position.set(isVRM0 ? 0.04 : -0.04, -0.02, 0.02);
          pole.rotation.set(isVRM0 ? -Math.PI * 0.5 : Math.PI * 0.5, 0, 0);
        }
        const shaft = new THREE.Mesh(
          createSculptedProfileGeometry(
            [
              { y: -0.48, rx: 0.022, rz: 0.022 },
              { y: 1.66, rx: 0.018, rz: 0.018 },
            ],
            6
          ),
          darkTimberMat
        );
        const head = new THREE.Mesh(
          createSculptedProfileGeometry(
            [
              { y: 1.58, rx: 0.02, rz: 0.01 },
              { y: 1.78, rx: 0.095, rz: 0.012 },
              { y: 2.04, rx: 0.008, rz: 0.006 },
            ],
            6
          ),
          ironMat
        );
        pole.add(shaft, head);
        attachToRightHand(pole);
      } else if (cfg.hasHammer) {
        const ham = new THREE.Group();
        if (isMixamoGLB) {
          ham.position.set(0.005, 0.085, 0.032);
          ham.rotation.set(0.15, 0, -Math.PI * 0.48);
        } else {
          ham.position.set(isVRM0 ? 0.04 : -0.04, -0.01, 0.02);
          ham.rotation.set(isVRM0 ? -Math.PI * 0.5 : Math.PI * 0.5, 0, 0);
        }
        const handle = new THREE.Mesh(
          createSculptedProfileGeometry(
            [
              { y: -0.06, rx: 0.02, rz: 0.02 },
              { y: 0.46, rx: 0.017, rz: 0.017 },
            ],
            6
          ),
          darkTimberMat
        );
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.1), ironMat);
        head.position.y = 0.48;
        ham.add(handle, head);
        attachToRightHand(ham);
      }
    };

    const loadFallbackVRM = () => {
      void loadVRMCharacterFromUrl(cfg.modelUrl, {
        targetHeight: cfg.targetHeight ?? 1.74,
        bodyWidthScale: cfg.bodyWidthScale,
        outfitStyle: cfg.outfitStyle,
        clothingTintHex: cfg.clothingTintHex,
        topColorHex: cfg.topColorHex,
        bottomColorHex: cfg.bottomColorHex,
        accentColorHex: cfg.accentColorHex,
        hairTintHex: cfg.hairTintHex,
        skinTintHex: cfg.skinTintHex,
        rimRole: 'npc',
      }).then((rig) => {
        if (!rig) return;
        rig.setShadowCasting(false);
        group.add(rig.wrapper);
        npcData.setShadowCasting = rig.setShadowCasting;
        attachNpcProps(rig.attachToRightHand, rig.vrm.meta?.metaVersion === '0');

        npcData.animator = {
          update: (dt, elapsed, moveSpeedNormalized, headLookYaw = 0, poseStyle = cfg.poseStyle, skipSpringUpdate = false) => {
            rig.animator.update({
              dt,
              elapsed,
              moveSpeedNormalized,
              actualGroundSpeed: moveSpeedNormalized * 3.4,
              isGrounded: true,
              verticalVelocity: 0,
              actionState: moveSpeedNormalized > 0.05 ? 'walk' : 'idle',
              attackProgress: 0,
              comboStep: 1,
              isShadowAiming: false,
              hasSwordInHand: Boolean(cfg.hasHalberd || cfg.hasHammer),
              headLookYaw,
              poseStyle,
              skipSpringUpdate,
            });
          },
        };
      });
    };

    let loadStarted = false;
    npcData.ensureLoaded = () => {
      if (loadStarted) return;
      loadStarted = true;

      const isMaleNpc = cfg.modelUrl === 'models/npc_male.vrm';
      const isFemaleNpc = cfg.modelUrl === 'models/npc_female.vrm';
      if (isMaleNpc || isFemaleNpc) {
        const glbPath = isMaleNpc
          ? 'assets/models/npc_villager_male_animated.glb'
          : 'assets/models/npc_villager_female_animated.glb';
        const baseHeight = isMaleNpc ? 1.8 : 1.68;
        const isChild = cfg.targetHeight !== undefined && cfg.targetHeight < 1.45;
        const scaleMultiplier = isChild
          ? (cfg.targetHeight as number) / baseHeight
          : cfg.targetHeight !== undefined
            ? THREE.MathUtils.clamp(cfg.targetHeight / baseHeight, 0.93, 1.06)
            : deterministicScale(cfg.id);

        void loadAnimatedNPCFromGLB(glbPath, {
          baseHeight,
          scaleMultiplier,
          clothingTintHex: cfg.clothingTintHex,
          topColorHex: cfg.topColorHex,
          hairTintHex: cfg.hairTintHex,
          rimRole: 'npc',
        }).then((rig) => {
          if (!rig) {
            loadFallbackVRM();
            return;
          }
          rig.setShadowCasting(false);
          group.add(rig.wrapper);
          npcData.setShadowCasting = rig.setShadowCasting;
          attachNpcProps(rig.attachToRightHand, false, true);
          npcData.animator = rig.animator;
        });
        return;
      }

      loadFallbackVRM();
    };

    worldGroup.add(group);
    npcs.push(npcData);
  };

  // --- A. START-DORF ASCHENBACH (9 PERMANENTE VRM-ANIME-BEWOHNER & KINDER!) ---
  spawnNPC({
    id: 'village_elder_bram',
    name: t('npc_elder_bram_name'),
    role: t('npc_elder_bram_role'),
    accentColor: '#fbbf24',
    modelUrl: 'models/npc_male.vrm',
    x: -5.2,
    z: VILLAGE_Z + 4.5,
    baseYaw: 0.6,
    poseStyle: 'idle_relaxed',
    targetHeight: 1.74,
    bodyWidthScale: 1.02,
    outfitStyle: 'merchant',
    topColorHex: 0x5d4734,
    bottomColorHex: 0x3a2f27,
    accentColorHex: 0x8d6c45,
    clothingTintHex: 0x574332,
    hairTintHex: 0xa8a298,
    dialogue: [
      {
        speaker: t('npc_elder_bram_name'),
        role: t('npc_elder_bram_role'),
        text: t('npc_elder_bram_l1'),
      },
      {
        speaker: t('npc_elder_bram_name'),
        role: t('npc_elder_bram_role'),
        text: t('npc_elder_bram_l2'),
      },
    ],
  });
  spawnNPC({
    id: 'village_fisher_marta',
    name: t('npc_fisher_marta_name'),
    role: t('npc_fisher_marta_role'),
    accentColor: '#38bdf8',
    modelUrl: 'models/npc_female.vrm',
    x: LAKE_CX + LAKE_R + 3.2,
    z: LAKE_CZ + 2.8,
    baseYaw: -1.4,
    poseStyle: 'idle_relaxed',
    targetHeight: 1.62,
    bodyWidthScale: 0.93,
    outfitStyle: 'villager_female',
    topColorHex: 0x45584e,
    bottomColorHex: 0x40352d,
    accentColorHex: 0xa4967d,
    clothingTintHex: 0x3e5248,
    hairTintHex: 0x5e3e29,
    dialogue: [
      { speaker: t('npc_fisher_marta_name'), role: t('npc_fisher_marta_role'), text: t('npc_fisher_marta_l1') },
    ],
  });
  spawnNPC({
    id: 'village_woodcutter',
    name: t('npc_woodcutter_jost_name'),
    role: t('npc_woodcutter_jost_role'),
    accentColor: '#a3e635',
    modelUrl: 'models/npc_male.vrm',
    x: 7.5,
    z: VILLAGE_Z - 9.0,
    baseYaw: -0.7,
    poseStyle: 'arms_crossed',
    targetHeight: 1.94,
    bodyWidthScale: 1.13,
    outfitStyle: 'villager_male',
    topColorHex: 0x5c412d,
    bottomColorHex: 0x332b24,
    accentColorHex: 0x725034,
    clothingTintHex: 0x4e3b2b,
    hairTintHex: 0x462f20,
    skinTintHex: 0xebd3bd,
    patrolPoints: [[7.5, VILLAGE_Z - 9.0], [7.5, VILLAGE_Z + 10.5]],
    dialogue: [
      { speaker: t('npc_woodcutter_jost_name'), role: t('npc_woodcutter_jost_role'), text: t('npc_woodcutter_jost_l1') },
    ],
  });
  spawnNPC({
    id: 'village_baker_greta',
    name: t('npc_baker_greta_name'),
    role: t('npc_baker_greta_role'),
    accentColor: '#fb923c',
    modelUrl: 'models/npc_female.vrm',
    x: -9.5,
    z: VILLAGE_Z - 5.5,
    baseYaw: 1.25,
    poseStyle: 'merchant_gesture',
    targetHeight: 1.60,
    bodyWidthScale: 0.96,
    outfitStyle: 'villager_female',
    topColorHex: 0x7b4a33,
    bottomColorHex: 0x543a2e,
    accentColorHex: 0xb29e80,
    clothingTintHex: 0x6d4534,
    hairTintHex: 0x784a2a,
    dialogue: [
      { speaker: t('npc_baker_greta_name'), role: t('npc_baker_greta_role'), text: t('npc_baker_greta_l1') },
    ],
  });
  spawnNPC({
    id: 'village_trader_matz',
    name: t('npc_trader_matz_name'),
    role: t('npc_trader_matz_role'),
    accentColor: '#facc15',
    modelUrl: 'models/npc_male.vrm',
    x: -7.2,
    z: VILLAGE_Z + 12.2,
    baseYaw: 0.9,
    poseStyle: 'idle_relaxed',
    targetHeight: 1.79,
    bodyWidthScale: 1.03,
    outfitStyle: 'merchant',
    topColorHex: 0x4d4a3a,
    bottomColorHex: 0x352e27,
    accentColorHex: 0x7c5a37,
    clothingTintHex: 0x4f4638,
    hairTintHex: 0x2c221b,
    dialogue: [
      { speaker: t('npc_trader_matz_name'), role: t('npc_trader_matz_role_short'), text: t('npc_trader_matz_l1') },
    ],
  });
  spawnNPC({
    id: 'village_shepherd_tobi',
    name: t('npc_shepherd_tobi_name'),
    role: t('npc_shepherd_tobi_role'),
    accentColor: '#4ade80',
    modelUrl: 'models/npc_male.vrm',
    x: 4.5,
    z: VILLAGE_Z + 16.0,
    baseYaw: -0.4,
    poseStyle: 'stroll',
    targetHeight: 1.24,
    bodyWidthScale: 0.92,
    outfitStyle: 'villager_child',
    topColorHex: 0x526142,
    bottomColorHex: 0x3d3328,
    accentColorHex: 0x9b8668,
    clothingTintHex: 0x4b5c3e,
    hairTintHex: 0x7d5c38,
    patrolPoints: [[4.5, VILLAGE_Z + 16.0], [-4.5, VILLAGE_Z + 18.0], [3.5, VILLAGE_Z + 8.0]],
    dialogue: [
      { speaker: t('npc_shepherd_tobi_name'), role: t('npc_shepherd_tobi_role'), text: t('npc_shepherd_tobi_l1') },
    ],
  });
  spawnNPC({
    id: 'village_child_mira',
    name: t('npc_child_mira_name'),
    role: t('npc_child_mira_role'),
    accentColor: '#fbbf24',
    modelUrl: 'models/npc_female.vrm',
    x: -1.5,
    z: VILLAGE_Z + 14.5,
    baseYaw: 0.35,
    poseStyle: 'stroll',
    targetHeight: 1.12,
    bodyWidthScale: 0.90,
    outfitStyle: 'villager_child',
    topColorHex: 0x7d4c3e,
    bottomColorHex: 0x584035,
    accentColorHex: 0xa89476,
    clothingTintHex: 0x73493c,
    hairTintHex: 0x623b25,
    patrolPoints: [[-1.5, VILLAGE_Z + 14.5], [3.2, VILLAGE_Z + 12.5], [-2.0, VILLAGE_Z + 8.0]],
    dialogue: [
      { speaker: t('npc_child_mira_name'), role: t('npc_child_mira_role'), text: t('npc_child_mira_l1') },
    ],
  });
  spawnNPC({
    id: 'village_herbalist_lin',
    name: t('npc_herbalist_lin_name'),
    role: t('npc_herbalist_lin_role'),
    accentColor: '#f472b6',
    modelUrl: 'models/npc_female.vrm',
    x: LAKE_CX + LAKE_R + 6.5,
    z: LAKE_CZ - 8.5,
    baseYaw: 0.4,
    poseStyle: 'stroll',
    targetHeight: 1.66,
    bodyWidthScale: 0.92,
    outfitStyle: 'villager_female',
    topColorHex: 0x3f5e4d,
    bottomColorHex: 0x3b352c,
    accentColorHex: 0x9c896d,
    clothingTintHex: 0x3f5e4d,
    hairTintHex: 0x241c1a,
    patrolPoints: [[LAKE_CX + LAKE_R + 6.5, LAKE_CZ - 8.5], [LAKE_CX + LAKE_R + 7.5, LAKE_CZ + 9.0]],
    dialogue: [
      { speaker: t('npc_herbalist_lin_name'), role: t('npc_herbalist_lin_role'), text: t('npc_herbalist_lin_l1') },
    ],
  });
  spawnNPC({
    id: 'village_watch_kuno',
    name: t('npc_watch_kuno_name'),
    role: t('npc_watch_kuno_role'),
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -3.2,
    z: VILLAGE_Z - 29.0,
    baseYaw: 0.25,
    poseStyle: 'guard_ready',
    targetHeight: 1.89,
    bodyWidthScale: 1.09,
    outfitStyle: 'guard',
    topColorHex: 0x4b4e54,
    bottomColorHex: 0x2e2623,
    accentColorHex: 0x6b282b,
    clothingTintHex: 0x5c2727,
    hairTintHex: 0x3e2a1e,
    hasHalberd: true,
    dialogue: [
      { speaker: t('npc_watch_kuno_name'), role: t('npc_watch_kuno_role'), text: t('npc_watch_kuno_l1') },
    ],
  });

  // --- B. GROSSER MARKTPLATZ, GILDENVIERTEL & STADTRINGE (12 VRM-NPCs!) ---
  spawnNPC({
    id: 'quest_guide',
    name: t('npc_aldric_name'),
    role: t('npc_aldric_role'),
    accentColor: '#fbbf24',
    modelUrl: 'models/npc_male.vrm',
    x: -6.8,
    z: 217.5,
    baseYaw: 0.45,
    poseStyle: 'idle_relaxed',
    targetHeight: 1.85,
    bodyWidthScale: 1.06,
    outfitStyle: 'royal',
    topColorHex: 0x6e2528,
    bottomColorHex: 0x2f2926,
    accentColorHex: 0x9b793e,
    clothingTintHex: 0x6b2427,
    hairTintHex: 0x523a28,
    isQuestGiver: true,
    dialogue: [{ speaker: t('npc_aldric_name'), role: t('npc_aldric_role'), text: t('npc_aldric_default_l1') }],
  });
  spawnNPC({
    id: 'blacksmith_torben',
    name: t('npc_torben_name'),
    role: t('npc_torben_role'),
    accentColor: '#f97316',
    modelUrl: 'models/npc_male.vrm',
    x: 18.8,
    z: 222.0,
    baseYaw: -1.45,
    poseStyle: 'blacksmith_work',
    targetHeight: 1.96,
    bodyWidthScale: 1.16,
    outfitStyle: 'blacksmith',
    topColorHex: 0x473326,
    bottomColorHex: 0x2d241e,
    accentColorHex: 0x6d4a30,
    clothingTintHex: 0x452b1b,
    hairTintHex: 0x291d17,
    skinTintHex: 0xe6c8b2,
    hasHammer: true,
    dialogue: [
      { speaker: t('npc_torben_name'), role: t('npc_torben_role'), text: t('npc_torben_default_l1') },
    ],
  });
  spawnNPC({
    id: 'merch_spice',
    name: t('npc_oskar_name'),
    role: t('npc_oskar_role'),
    accentColor: '#f59e0b',
    modelUrl: 'models/npc_male.vrm',
    x: -11.5,
    z: 207.8,
    baseYaw: 0.65,
    poseStyle: 'merchant_gesture',
    targetHeight: 1.76,
    bodyWidthScale: 1.05,
    outfitStyle: 'merchant',
    topColorHex: 0x764c2b,
    bottomColorHex: 0x3b2e24,
    accentColorHex: 0x99703c,
    clothingTintHex: 0x6d4729,
    hairTintHex: 0x4f3a29,
    dialogue: [{ speaker: t('npc_oskar_name'), role: t('npc_oskar_role'), text: t('npc_oskar_l1') }],
  });
  spawnNPC({
    id: 'merch_silk',
    name: t('npc_mira_silk_name'),
    role: t('npc_mira_silk_role'),
    accentColor: '#f472b6',
    modelUrl: 'models/npc_female.vrm',
    x: 11.5,
    z: 207.8,
    baseYaw: -0.65,
    poseStyle: 'merchant_gesture',
    targetHeight: 1.64,
    bodyWidthScale: 0.94,
    outfitStyle: 'noble_female',
    topColorHex: 0x6e2a38,
    bottomColorHex: 0x4b222c,
    accentColorHex: 0xa28b65,
    clothingTintHex: 0x6c2836,
    hairTintHex: 0x38241d,
    dialogue: [{ speaker: t('npc_mira_silk_name'), role: t('npc_mira_silk_role'), text: t('npc_mira_silk_l1') }],
  });
  spawnNPC({
    id: 'cit_market_stroll',
    name: t('npc_elena_name'),
    role: t('npc_elena_role'),
    accentColor: '#38bdf8',
    modelUrl: 'models/npc_female.vrm',
    x: -6.0,
    z: 226.0,
    baseYaw: 0,
    poseStyle: 'stroll',
    targetHeight: 1.61,
    bodyWidthScale: 0.93,
    outfitStyle: 'villager_female',
    topColorHex: 0x4b5c49,
    bottomColorHex: 0x43372e,
    accentColorHex: 0xa49276,
    clothingTintHex: 0x495747,
    hairTintHex: 0x6b4b32,
    patrolPoints: [[-6.0, 226.0], [-6.0, 202.0], [6.0, 202.0], [6.0, 226.0]],
    dialogue: [{ speaker: t('npc_elena_name'), role: t('npc_elena_role'), text: t('npc_elena_l1') }],
  });
  spawnNPC({
    id: 'guard_market',
    name: t('npc_dieter_name'),
    role: t('npc_dieter_role'),
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 8.5,
    z: 199.0,
    baseYaw: -0.4,
    poseStyle: 'guard_ready',
    targetHeight: 1.92,
    bodyWidthScale: 1.10,
    outfitStyle: 'guard',
    topColorHex: 0x4a4e56,
    bottomColorHex: 0x2c2724,
    accentColorHex: 0x6f262a,
    clothingTintHex: 0x602728,
    hairTintHex: 0x443427,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_dieter_name'), role: t('npc_dieter_role'), text: t('npc_dieter_l1') }],
  });
  spawnNPC({
    id: 'merch_armor_klara',
    name: t('npc_klara_name'),
    role: t('npc_klara_role'),
    accentColor: '#fb7185',
    modelUrl: 'models/npc_female.vrm',
    x: -10.5,
    z: 228.5,
    baseYaw: 0.9,
    poseStyle: 'merchant_gesture',
    targetHeight: 1.68,
    bodyWidthScale: 0.97,
    outfitStyle: 'merchant',
    topColorHex: 0x52423a,
    bottomColorHex: 0x352c27,
    accentColorHex: 0x73523b,
    clothingTintHex: 0x524139,
    hairTintHex: 0x5b3224,
    dialogue: [{ speaker: t('npc_klara_name'), role: t('npc_klara_role'), text: t('npc_klara_l1') }],
  });
  spawnNPC({
    id: 'cit_ring1_noble',
    name: t('npc_vivien_name'),
    role: t('npc_vivien_role'),
    accentColor: '#c084fc',
    modelUrl: 'models/npc_female.vrm',
    x: -18.0,
    z: 158.0,
    baseYaw: 1.5,
    poseStyle: 'stroll',
    targetHeight: 1.67,
    bodyWidthScale: 0.92,
    outfitStyle: 'noble_female',
    topColorHex: 0x592d46,
    bottomColorHex: 0x3f2032,
    accentColorHex: 0xa28859,
    clothingTintHex: 0x582c44,
    hairTintHex: 0x2a1d21,
    patrolPoints: [[-18.0, 158.0], [18.0, 158.0]],
    dialogue: [{ speaker: t('npc_vivien_name'), role: t('npc_vivien_role'), text: t('npc_vivien_l1') }],
  });
  spawnNPC({
    id: 'cit_ring2_scholar',
    name: t('npc_aurel_name'),
    role: t('npc_aurel_role'),
    accentColor: '#60a5fa',
    modelUrl: 'models/npc_male.vrm',
    x: 5.5,
    z: 232.0,
    baseYaw: -0.8,
    poseStyle: 'arms_crossed',
    targetHeight: 1.75,
    bodyWidthScale: 0.99,
    outfitStyle: 'merchant',
    topColorHex: 0x454954,
    bottomColorHex: 0x303038,
    accentColorHex: 0x806640,
    clothingTintHex: 0x454852,
    hairTintHex: 0x8e867c,
    dialogue: [{ speaker: t('npc_aurel_name'), role: t('npc_aurel_role'), text: t('npc_aurel_l1') }],
  });
  spawnNPC({
    id: 'cit_ring3_carpenter',
    name: t('npc_hannes_name'),
    role: t('npc_hannes_role'),
    accentColor: '#d97706',
    modelUrl: 'models/npc_male.vrm',
    x: -24.0,
    z: 266.0,
    baseYaw: 1.2,
    poseStyle: 'stroll',
    targetHeight: 1.84,
    bodyWidthScale: 1.07,
    outfitStyle: 'villager_male',
    topColorHex: 0x61442c,
    bottomColorHex: 0x362b23,
    accentColorHex: 0x7b5839,
    clothingTintHex: 0x5c412b,
    hairTintHex: 0x5a402b,
    patrolPoints: [[-24.0, 266.0], [24.0, 266.0]],
    dialogue: [{ speaker: t('npc_hannes_name'), role: t('npc_hannes_role'), text: t('npc_hannes_l1') }],
  });
  spawnNPC({
    id: 'cit_ring3_florist',
    name: t('npc_ida_name'),
    role: t('npc_ida_role'),
    accentColor: '#34d399',
    modelUrl: 'models/npc_female.vrm',
    x: 10.5,
    z: 229.0,
    baseYaw: -0.7,
    poseStyle: 'idle_relaxed',
    targetHeight: 1.59,
    bodyWidthScale: 0.91,
    outfitStyle: 'villager_female',
    topColorHex: 0x4b5c43,
    bottomColorHex: 0x453b2f,
    accentColorHex: 0xab9779,
    clothingTintHex: 0x4b5c43,
    hairTintHex: 0x7e5a34,
    dialogue: [{ speaker: t('npc_ida_name'), role: t('npc_ida_role'), text: t('npc_ida_l1') }],
  });
  spawnNPC({
    id: 'cit_ring4_courier',
    name: t('npc_jonas_name'),
    role: t('npc_jonas_role'),
    accentColor: '#fbbf24',
    modelUrl: 'models/npc_male.vrm',
    x: -4.2,
    z: 325.0,
    baseYaw: Math.PI,
    poseStyle: 'stroll',
    targetHeight: 1.73,
    bodyWidthScale: 0.98,
    outfitStyle: 'villager_male',
    topColorHex: 0x4d4a46,
    bottomColorHex: 0x332e2a,
    accentColorHex: 0x72583d,
    clothingTintHex: 0x4b4844,
    hairTintHex: 0x3d2a20,
    patrolPoints: [[-4.2, 325.0], [-4.2, 265.0]],
    dialogue: [{ speaker: t('npc_jonas_name'), role: t('npc_jonas_role'), text: t('npc_jonas_l1') }],
  });

  // --- C. ÄUSSERES SÜDTOR, BRÜCKEN & HAFENSTEG (6 VRM-NPCs!) ---
  spawnNPC({
    id: 'guard_captain_henrik',
    name: t('npc_henrik_name'),
    role: t('npc_henrik_role'),
    accentColor: '#ef4444',
    modelUrl: 'models/npc_male.vrm',
    x: 7.5,
    z: 372.0,
    baseYaw: Math.PI - 0.3,
    poseStyle: 'guard_ready',
    targetHeight: 1.98,
    bodyWidthScale: 1.14,
    outfitStyle: 'guard',
    topColorHex: 0x464a52,
    bottomColorHex: 0x2c2724,
    accentColorHex: 0x72262c,
    clothingTintHex: 0x5c272b,
    hairTintHex: 0x3b2a1e,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_henrik_name'), role: t('npc_henrik_role'), text: t('npc_henrik_default_l1') }],
  });
  spawnNPC({
    id: 'guard_south_west',
    name: t('npc_konrad_name'),
    role: t('npc_konrad_role'),
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -7.5,
    z: 372.0,
    baseYaw: Math.PI + 0.3,
    poseStyle: 'guard_ready',
    targetHeight: 1.90,
    bodyWidthScale: 1.09,
    outfitStyle: 'guard',
    topColorHex: 0x4a4e56,
    bottomColorHex: 0x2c2926,
    accentColorHex: 0x6c2429,
    clothingTintHex: 0x5b2b2b,
    hairTintHex: 0x25201e,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_konrad_name'), role: t('npc_konrad_role'), text: t('npc_konrad_l1') }],
  });
  spawnNPC({
    id: 'harbor_master_finn',
    name: t('npc_finn_name'),
    role: t('npc_finn_role'),
    accentColor: '#38bdf8',
    modelUrl: 'models/npc_male.vrm',
    x: Math.cos(harborClueAngle) * (CANAL1_OUTER_R + 3.8),
    z: Math.sin(harborClueAngle) * (CANAL1_OUTER_R + 3.8),
    baseYaw: harborClueAngle + Math.PI,
    poseStyle: 'arms_crossed',
    targetHeight: 1.77,
    bodyWidthScale: 1.04,
    outfitStyle: 'merchant',
    topColorHex: 0x3b4852,
    bottomColorHex: 0x2c2a26,
    accentColorHex: 0x6b5136,
    clothingTintHex: 0x3d4850,
    hairTintHex: 0x6b533b,
    dialogue: [{ speaker: t('npc_finn_name'), role: t('npc_finn_role_short'), text: t('npc_finn_l1') }],
  });
  spawnNPC({
    id: 'guard_north_gate',
    name: t('npc_bodo_name'),
    role: t('npc_bodo_role'),
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 7.5,
    z: -372.0,
    baseYaw: 0.25,
    poseStyle: 'guard_ready',
    targetHeight: 1.94,
    bodyWidthScale: 1.12,
    outfitStyle: 'guard',
    topColorHex: 0x454952,
    bottomColorHex: 0x2b2824,
    accentColorHex: 0x6d2328,
    clothingTintHex: 0x5c2626,
    hairTintHex: 0x4a3525,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_bodo_name'), role: t('npc_bodo_role'), text: t('npc_bodo_l1') }],
  });
  spawnNPC({
    id: 'guard_east_bridge',
    name: t('npc_kaspar_name'),
    role: t('npc_kaspar_role'),
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 146.0,
    z: 5.5,
    baseYaw: Math.PI * 0.5,
    poseStyle: 'guard_ready',
    targetHeight: 1.91,
    bodyWidthScale: 1.09,
    outfitStyle: 'guard',
    topColorHex: 0x464a52,
    bottomColorHex: 0x2e2a26,
    accentColorHex: 0x6a212e,
    clothingTintHex: 0x62252e,
    hairTintHex: 0x2c221d,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_kaspar_name'), role: t('npc_kaspar_role'), text: t('npc_kaspar_l1') }],
  });
  spawnNPC({
    id: 'cit_canal_walker',
    name: t('npc_nora_name'),
    role: t('npc_nora_role'),
    accentColor: '#38bdf8',
    modelUrl: 'models/npc_female.vrm',
    x: 4.5,
    z: 196.0,
    baseYaw: Math.PI,
    poseStyle: 'stroll',
    targetHeight: 1.63,
    bodyWidthScale: 0.94,
    outfitStyle: 'villager_female',
    topColorHex: 0x48584d,
    bottomColorHex: 0x4a3d33,
    accentColorHex: 0x9c8b74,
    clothingTintHex: 0x4a554c,
    hairTintHex: 0x5c3c28,
    patrolPoints: [[4.5, 198.0], [4.5, 162.0]],
    dialogue: [{ speaker: t('npc_nora_name'), role: t('npc_nora_role'), text: t('npc_nora_l1') }],
  });

  // --- D. KÖNIGLICHES FEUERSCHLOSS & BEGEHBARER THRONSAAL (10 VRM-NPCs!) ---
  spawnNPC({
    id: 'guard_castle_s1',
    name: t('npc_castle_bram_name'),
    role: t('npc_castle_bram_role'),
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -13.2,
    z: 99.0,
    baseYaw: 0.15,
    poseStyle: 'guard_ready',
    targetHeight: 1.93,
    bodyWidthScale: 1.10,
    outfitStyle: 'guard',
    topColorHex: 0x4c4f57,
    bottomColorHex: 0x322628,
    accentColorHex: 0x73232e,
    clothingTintHex: 0x6a242c,
    hairTintHex: 0x362820,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_castle_bram_name'), role: t('npc_castle_bram_role'), text: t('npc_castle_bram_l1') }],
  });
  spawnNPC({
    id: 'guard_castle_s2',
    name: t('npc_castle_erik_name'),
    role: t('npc_castle_erik_role'),
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 13.2,
    z: 99.0,
    baseYaw: -0.15,
    poseStyle: 'guard_ready',
    targetHeight: 1.95,
    bodyWidthScale: 1.11,
    outfitStyle: 'guard',
    topColorHex: 0x4c4f57,
    bottomColorHex: 0x322628,
    accentColorHex: 0x73232e,
    clothingTintHex: 0x6a242c,
    hairTintHex: 0x73563a,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_castle_erik_name'), role: t('npc_castle_erik_role'), text: t('npc_castle_erik_l1') }],
  });
  spawnNPC({
    id: 'king_ignis',
    name: t('npc_king_ignis_name'),
    role: t('npc_king_ignis_role'),
    accentColor: '#f59e0b',
    modelUrl: 'models/npc_male.vrm',
    x: -5.5,
    z: -24.0,
    baseYaw: 0.2,
    poseStyle: 'royal_poise',
    targetHeight: 1.92,
    bodyWidthScale: 1.08,
    outfitStyle: 'royal',
    topColorHex: 0x6b2025,
    bottomColorHex: 0x2b2422,
    accentColorHex: 0xa37e3a,
    clothingTintHex: 0x6a1d22,
    hairTintHex: 0x8e8880,
    dialogue: [
      {
        speaker: t('npc_king_ignis_name'),
        role: t('npc_king_ignis_role'),
        text: t('npc_king_ignis_l1'),
      },
      {
        speaker: t('npc_king_ignis_name'),
        role: t('npc_king_ignis_role'),
        text: t('npc_king_ignis_l2'),
      },
    ],
  });
  spawnNPC({
    id: 'priestess_lyra',
    name: t('npc_lyra_name'),
    role: t('npc_lyra_role'),
    accentColor: '#fda4af',
    modelUrl: 'models/npc_priestess.vrm',
    x: 5.5,
    z: -24.0,
    baseYaw: -0.2,
    poseStyle: 'priestess_serene',
    targetHeight: 1.69,
    bodyWidthScale: 0.94,
    outfitStyle: 'priestess',
    topColorHex: 0xb7ab98,
    bottomColorHex: 0x6d363e,
    accentColorHex: 0x9e7d43,
    clothingTintHex: 0x9f9282,
    hairTintHex: 0x4b3329,
    dialogue: [
      {
        speaker: t('npc_lyra_name'),
        role: t('npc_lyra_role'),
        text: t('npc_lyra_l1'),
      },
    ],
  });
  spawnNPC({
    id: 'throne_guard_w',
    name: t('npc_gregor_name'),
    role: t('npc_gregor_role'),
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -11.5,
    z: -20.0,
    baseYaw: 0.5,
    poseStyle: 'guard_ready',
    targetHeight: 1.96,
    bodyWidthScale: 1.12,
    outfitStyle: 'guard',
    topColorHex: 0x484b54,
    bottomColorHex: 0x2e2326,
    accentColorHex: 0x73232e,
    clothingTintHex: 0x68242c,
    hairTintHex: 0x2b211c,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_gregor_name'), role: t('npc_gregor_role'), text: t('npc_gregor_l1') }],
  });
  spawnNPC({
    id: 'throne_guard_e',
    name: t('npc_lukas_name'),
    role: t('npc_lukas_role'),
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 11.5,
    z: -20.0,
    baseYaw: -0.5,
    poseStyle: 'guard_ready',
    targetHeight: 1.94,
    bodyWidthScale: 1.12,
    outfitStyle: 'guard',
    topColorHex: 0x484b54,
    bottomColorHex: 0x2e2326,
    accentColorHex: 0x73232e,
    clothingTintHex: 0x68242c,
    hairTintHex: 0x5c422c,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_lukas_name'), role: t('npc_lukas_role'), text: t('npc_lukas_l1') }],
  });
  spawnNPC({
    id: 'castle_courtier_selene',
    name: t('npc_selene_name'),
    role: t('npc_selene_role'),
    accentColor: '#f472b6',
    modelUrl: 'models/npc_female.vrm',
    x: -9.0,
    z: 8.0,
    baseYaw: 0.1,
    poseStyle: 'stroll',
    targetHeight: 1.66,
    bodyWidthScale: 0.93,
    outfitStyle: 'noble_female',
    topColorHex: 0x632d3b,
    bottomColorHex: 0x4b212c,
    accentColorHex: 0xa2885c,
    clothingTintHex: 0x612b38,
    hairTintHex: 0x7a4830,
    patrolPoints: [[-9.0, 8.0], [-9.0, 26.0]],
    dialogue: [{ speaker: t('npc_selene_name'), role: t('npc_selene_role'), text: t('npc_selene_l1') }],
  });
  spawnNPC({
    id: 'castle_knight_roderic',
    name: t('npc_roderic_name'),
    role: t('npc_roderic_role'),
    accentColor: '#ef4444',
    modelUrl: 'models/npc_male.vrm',
    x: 9.0,
    z: 24.0,
    baseYaw: -0.45,
    poseStyle: 'guard_ready',
    targetHeight: 1.95,
    bodyWidthScale: 1.11,
    outfitStyle: 'guard',
    topColorHex: 0x4c5059,
    bottomColorHex: 0x2e2624,
    accentColorHex: 0x7c2d26,
    clothingTintHex: 0x642424,
    hairTintHex: 0x262124,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_roderic_name'), role: t('npc_roderic_role'), text: t('npc_roderic_l1') }],
  });
  spawnNPC({
    id: 'castle_guard_courtyard_w',
    name: t('npc_timo_name'),
    role: t('npc_timo_role'),
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -9.5,
    z: 102.5,
    baseYaw: 0.35,
    poseStyle: 'guard_ready',
    targetHeight: 1.90,
    bodyWidthScale: 1.08,
    outfitStyle: 'guard',
    topColorHex: 0x4a4e57,
    bottomColorHex: 0x2e2624,
    accentColorHex: 0x6f232c,
    clothingTintHex: 0x66252b,
    hairTintHex: 0x4b3828,
    hasHalberd: true,
    dialogue: [{ speaker: t('npc_timo_name'), role: t('npc_timo_role'), text: t('npc_timo_l1') }],
  });
  spawnNPC({
    id: 'castle_scribe_otto',
    name: t('npc_otto_name'),
    role: t('npc_otto_role'),
    accentColor: '#fbbf24',
    modelUrl: 'models/npc_male.vrm',
    x: 8.8,
    z: -4.0,
    baseYaw: -0.5,
    poseStyle: 'arms_crossed',
    targetHeight: 1.75,
    bodyWidthScale: 1.00,
    outfitStyle: 'royal',
    topColorHex: 0x464854,
    bottomColorHex: 0x312f36,
    accentColorHex: 0x8d6e3f,
    clothingTintHex: 0x454652,
    hairTintHex: 0x9b968e,
    dialogue: [{ speaker: t('npc_otto_name'), role: t('npc_otto_role'), text: t('npc_otto_l1') }],
  });


  // =========================================================================
  // 12. GEGNER-SPAWNS (KAPITEL 2: SPÄHER VOR DEM SÜDTOR · KAPITEL 3: SCHLOSS-BOSS VAEL)
  // =========================================================================
  const scoutCoords: [number, number, string][] = [
    [-16, 434, t('enemy_shadow_scout')],
    [18, 438, t('enemy_shadow_scout')],
    [-26, 456, t('enemy_shadow_guard')],
    [24, 460, t('enemy_shadow_scout')],
    [0, 470, t('enemy_shadow_leader')],
    [-14, 482, t('enemy_shadow_guard')],
    [16, 484, t('enemy_shadow_scout')],
  ];
  for (const [ex, ez, ename] of scoutCoords) {
    enemySpawns.push({ position: new THREE.Vector3(ex, 0, ez), patrolRadius: 7.5, name: ename, zone: 'scouts' });
  }

  // Prolog-Hinterhalte im nebligen Tannenwald (4 Gruppen, 10 echte VRM-Banditen mit 4 Archetypen!)
  const banditSpecs: [number, number, string, BanditArchetype][] = [
    // Hinterhalt 1 (nach den umgestürzten Baumstämmen, z ≈ 1094)
    [-4.0, 1094, t('enemy_bonebreaker_bandit'), 'axe_brute'],
    [4.4, 1089, t('enemy_shadow_knife'), 'dagger_skirmisher'],
    // Hinterhalt 2 (nach dem Wald- & Felsverhau, z ≈ 924)
    [-5.0, 926, t('enemy_pinewood_scout'), 'spear_scout'],
    [4.8, 922, t('enemy_highway_blade'), 'dagger_skirmisher'],
    [0.2, 916, t('enemy_raider_ringleader'), 'armored_captain'],
    // Hinterhalt 3 (nördlich der Aschenfluss-Felsenfurt, z ≈ 765)
    [-4.6, 767, t('enemy_bank_brawler'), 'axe_brute'],
    [4.6, 762, t('enemy_thicket_spearman'), 'spear_scout'],
    // Hinterhalt 4 (im tiefen Tannenwald vor der Stadt, z ≈ 630)
    [-5.4, 634, t('enemy_duskwood_assassin'), 'dagger_skirmisher'],
    [5.2, 629, t('enemy_bandit_executioner'), 'axe_brute'],
    [0.0, 622, t('enemy_bandit_captain'), 'armored_captain'],
  ];
  for (const [offX, bz, bname, archetype] of banditSpecs) {
    const bx = getRoadCenterX(bz) + offX;
    const by = sampleTerrainMeshHeight(bx, bz);
    enemySpawns.push({
      position: new THREE.Vector3(bx, by, bz),
      patrolRadius: 6.5,
      name: bname,
      zone: 'bandits',
      archetype,
    });
  }

  // Kapitel 3: Königlicher Palast-Vorplatz vor dem offenen Thronsaal-Portal (y = 20.0m, z = 54..66)!
  enemySpawns.push(
    { position: new THREE.Vector3(-12, CASTLE_TIER2_Y, 63), patrolRadius: 4.5, name: t('enemy_citadel_guard'), zone: 'citadel' },
    { position: new THREE.Vector3(12, CASTLE_TIER2_Y, 63), patrolRadius: 4.5, name: t('enemy_citadel_guard'), zone: 'citadel' },
    { position: new THREE.Vector3(0, CASTLE_TIER2_Y, 56), patrolRadius: 5.5, name: t('enemy_boss_vael'), zone: 'citadel', isBoss: true }
  );

  // =========================================================================
  // 13. EXAKTE BODENHÖHE, WASSERPRÜFUNG & REGIONEN-NAMEN
  // =========================================================================
  const getGroundHeight = (x: number, z: number): number => {
    const r = Math.hypot(x, z);
    const inCity =
      (r >= MOAT_OUTER_R && r <= CANAL1_INNER_R) ||
      (r >= CANAL1_OUTER_R && r <= CANAL2_INNER_R) ||
      (r >= CANAL2_OUTER_R && r <= OUTER_WALL_R + 2.5);
    const baseH = inCity ? ISLAND_Y : sampleTerrainMeshHeight(x, z);

    let bestH = -Infinity;
    let matched = false;
    for (const zone of heightZones) {
      if (x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ) {
        const zh = zone.getHeight(x, z);
        if (zh > -900) {
          if (zh > bestH) bestH = zh;
          matched = true;
        }
      }
    }
    if (matched) return Math.max(bestH, baseH);
    return baseH;
  };

  const isWater = (x: number, z: number): boolean => {
    const r = Math.hypot(x, z);
    // 1. Königlicher Burggraben (außer den 4 Königsbrücken)
    if (r > MOAT_INNER_R && r < MOAT_OUTER_R) {
      if (Math.abs(x) < 7.2 || Math.abs(z) < 7.2) return false;
      return true;
    }
    // 2. Stadtkanal 1 (außer 8 Brücken & Hafensteg)
    if (r > CANAL1_INNER_R && r < CANAL1_OUTER_R) {
      for (let i = 0; i < canal1Angles.length; i++) {
        const a = canal1Angles[i];
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        if (x * dx + z * dz > 0 && Math.abs(-x * dz + z * dx) <= (i < 4 ? 6.4 : 4.5)) return false;
      }
      const hx = Math.cos(harborClueAngle);
      const hz = Math.sin(harborClueAngle);
      const along = x * hx + z * hz;
      if (along >= CANAL1_OUTER_R - 8.8 && along <= CANAL1_OUTER_R + 1 && Math.abs(-x * hz + z * hx) <= 3.1) return false;
      return true;
    }
    // 3. Stadtkanal 2 (außer 8 Brücken)
    if (r > CANAL2_INNER_R && r < CANAL2_OUTER_R) {
      for (let i = 0; i < canal2Angles.length; i++) {
        const a = canal2Angles[i];
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        if (x * dx + z * dz > 0 && Math.abs(-x * dz + z * dx) <= (i < 4 ? 6.4 : 4.5)) return false;
      }
      return true;
    }
    // 4. Äußerer Festungsgraben (außer 4 Torbrücken)
    if (r > OUTER_MOAT_INNER_R && r < OUTER_MOAT_OUTER_R) {
      if (Math.abs(x) < 7.0 || Math.abs(z) < 7.0) return false;
      return true;
    }
    // 5. Aschenfluss (Süd-/Nord-Brückenköpfe + flacher Moos-Felsbrocken in der Flussmitte!)
    if (Math.abs(z - RIVER_Z) < RIVER_HALF_W) {
      const dxR = x - riverBridgeX;
      const dzR = z - RIVER_Z;
      const cosB = Math.cos(riverBridgeYaw);
      const sinB = Math.sin(riverBridgeYaw);
      const localX = dxR * cosB - dzR * sinB;
      const localZ = dxR * sinB + dzR * cosB;
      const onBoulder = Math.abs(localX) <= 2.5 && localZ >= -1.6 && localZ <= 1.8;
      const onHead = Math.abs(localX) <= 6.2 && Math.abs(localZ) >= 5.8;
      if (!onBoulder && !onHead) return true;
    }
    // 6. Waldsee von Aschenbach (außer Holzsteg)
    if (Math.hypot(x - LAKE_CX, z - LAKE_CZ) < LAKE_R - 0.5) {
      if (x > LAKE_CX + LAKE_R - 8.0 && Math.abs(z - LAKE_CZ) < 1.9) return false;
      return true;
    }
    return false;
  };

  const isInsideKaelHut = (x: number, z: number): boolean => {
    return x >= KAEL_HUT_X - 4.4 && x <= KAEL_HUT_X + 4.4 && z >= KAEL_HUT_Z - 4.0 && z <= KAEL_HUT_Z + 4.0;
  };

  const getSurfaceType = (x: number, z: number): SurfaceType => {
    if (isInsideKaelHut(x, z)) return 'wood';
    for (let i = 0; i < villageHouseFootprints.length; i++) {
      const fp = villageHouseFootprints[i];
      const dx = x - fp.cx;
      const dz = z - fp.cz;
      const cosR = Math.cos(fp.rotY);
      const sinR = Math.sin(fp.rotY);
      const lx = dx * cosR - dz * sinR;
      const lz = dx * sinR + dz * cosR;
      if (Math.abs(lx) <= fp.halfW && Math.abs(lz) <= fp.halfD) return 'wood';
    }
    if (x > LAKE_CX + LAKE_R - 8.5 && x < LAKE_CX + LAKE_R + 3.5 && Math.abs(z - LAKE_CZ) < 2.3) return 'wood';
    const r = Math.hypot(x, z);
    if (r <= OUTER_WALL_R + 12) return 'stone';
    if (Math.abs(z - RIVER_Z) < 15.0 && Math.abs(x - riverBridgeX) < 10.0) return 'stone';
    if (z > 400 && z < 1385 && Math.abs(x - getRoadCenterX(z)) < 6.2) return 'earth';
    return 'grass';
  };

  const getRegionName = (x: number, z: number): string => {
    if (isInsideKaelHut(x, z)) return t('reg_kael_hut');
    if (Math.hypot(x - LAKE_CX, z - LAKE_CZ) < LAKE_R + 18) return t('reg_forest_lake');
    if (Math.hypot(x, z - VILLAGE_Z) < 78) return t('reg_village');
    if (Math.abs(z - RIVER_Z) < 42) return t('reg_river_ford');
    if (z > 495) {
      return getRoadElevation(z) > 4.2 ? t('reg_duskwood_pass') : t('reg_duskwood_road');
    }
    const r = Math.hypot(x, z);
    if (Math.abs(x) <= 26 && z >= -44 && z <= 46) return t('reg_throne_hall');
    if (r <= 76) return t('reg_palace_courtyard');
    if (r <= 112) return t('reg_outer_courtyard');
    if (r <= 180) return t('reg_ring1');
    if (Math.hypot(x, z - 218) < 42) return t('reg_market');
    if (r <= 242) return t('reg_ring2');
    if (r <= 292) return t('reg_ring3');
    if (r <= 346) return t('reg_ring4');
    if (r <= 388) return t('reg_ring5');
    return t('reg_millfields');
  };

  // Alle permanenten 36 VRM-NPCs exakt auf Bodenhöhe setzen!
  for (const npc of npcs) {
    const gy = getGroundHeight(npc.position.x, npc.position.z);
    npc.position.y = gy;
    npc.group.position.y = gy;
    if (npc.patrolPoints) {
      for (const pt of npc.patrolPoints) pt.y = getGroundHeight(pt.x, pt.z);
    }
  }

  // =========================================================================
  // 14. PERFORMANCE-PRESET, DISTANCE + FRUSTUM-LOD, STATIC MERGE & ENVIRONMENT
  // =========================================================================
  let currentQuality: GraphicsQuality = 'medium';
  const setGraphicsQuality = (quality: GraphicsQuality) => {
    currentQuality = quality;
    sparkMesh.visible = quality !== 'low';
    sparkMesh.count = quality === 'high' ? maxSparks : Math.floor(maxSparks * 0.55);
    godRayMesh.visible = quality !== 'low';
    godRayMesh.count = quality === 'high' ? maxGodRays : Math.ceil(maxGodRays * 0.65);
    grassFieldMesh.count =
      quality === 'high' ? GRASS_COUNT_HIGH : quality === 'medium' ? GRASS_COUNT_MED : GRASS_COUNT_LOW;
  };

  const tmpDummy = new THREE.Object3D();
  tmpDummy.rotation.order = 'YXZ';
  const tmpChunkSphere = new THREE.Sphere(new THREE.Vector3(), 160);
  const nearbyBraziers: BrazierAnchor[] = [];
  let frameCounter = 0;

  const updateEnvironment = (elapsedTime: number, dt: number, playerPos?: THREE.Vector3, frustum?: THREE.Frustum) => {
    frameCounter += 1;
    canalWaterMat.timeUniform.value = elapsedTime;
    godRayMat.timeUniform.value = elapsedTime;
    grassWindUniform.value = elapsedTime;

    const px = playerPos ? playerPos.x : 0;
    const pz = playerPos ? playerPos.z : VILLAGE_Z;
    grassPlayerUniform.value.set(px, pz);
    grassFieldMesh.visible = pz > 375;

    // 0A. Sanfte Schwenk-Animation & dynamische Hitbox aller Dorf- & Hüttentüren
    if (dt > 0) {
      const doorLerp = 1 - Math.exp(-dt * 9.5);
      for (let i = 0; i < doors.length; i++) {
        const d = doors[i];
        if (Math.abs(d.targetAngle - d.currentAngle) > 0.002) {
          d.currentAngle = THREE.MathUtils.lerp(d.currentAngle, d.targetAngle, doorLerp);
          if (Math.abs(d.targetAngle - d.currentAngle) <= 0.002) {
            d.currentAngle = d.targetAngle;
          }
          d.pivot.rotation.y = d.currentAngle;
          syncDoorCollider(d);
        }
      }
    }

    // 0. Animiertes Dorf-Lagerfeuer (Flammen-Planes, Funken-Partikel & PointLight-Distanz-Toggle < 45m)
    {
      const fireDist = Math.hypot(px - campfirePos.x, pz - campfirePos.z);
      const fireNear = fireDist < 45;
      if (campfirePointLight) {
        campfirePointLight.visible = fireNear;
        if (fireNear) {
          campfirePointLight.intensity =
            2.8 + Math.sin(elapsedTime * 9.5) * 0.45 + Math.cos(elapsedTime * 15.2) * 0.25;
        }
      }
      if (fireNear && campfireFlamePlanes.length > 0) {
        for (let k = 0; k < campfireFlamePlanes.length; k++) {
          const p = campfireFlamePlanes[k];
          const flickerY = 0.90 + Math.sin(elapsedTime * (8.5 + k * 2.1) + k * 1.7) * 0.14;
          const flickerW = 0.94 + Math.cos(elapsedTime * (10.2 + k * 1.8) + k * 2.4) * 0.08;
          p.scale.set(flickerW, flickerY, 1.0);
          p.rotation.z = Math.sin(elapsedTime * 6.0 + k * 2.1) * 0.06;
        }
      }
      if (campfireEmbers && campfireEmberSeeds) {
        campfireEmbers.visible = fireNear && currentQuality !== 'low';
        if (campfireEmbers.visible) {
          const posAttr = campfireEmbers.geometry.getAttribute('position') as THREE.BufferAttribute;
          const arr = posAttr.array as Float32Array;
          const cnt = posAttr.count;
          for (let i = 0; i < cnt; i++) {
            const phase = campfireEmberSeeds[i * 3];
            const spd = campfireEmberSeeds[i * 3 + 1];
            const angSeed = campfireEmberSeeds[i * 3 + 2];
            const life = (elapsedTime * spd + phase) % 1.0;
            const sway = Math.sin(elapsedTime * 2.8 + angSeed) * (0.14 + life * 0.36);
            const swirl = Math.cos(elapsedTime * 2.2 + angSeed * 1.3) * (0.14 + life * 0.32);
            arr[i * 3] = campfirePos.x + sway;
            arr[i * 3 + 1] = campfirePos.y - 0.55 + life * 2.85;
            arr[i * 3 + 2] = campfirePos.z + swirl;
          }
          posAttr.needsUpdate = true;
        }
      }
    }

    // 1. DISTANCE- + FRUSTUM-CULLING (<= 60m Kleindetails, <= 130..160m Architektur-Trim)
    const propRange = currentQuality === 'low' ? 0 : 60;
    const detailRange = currentQuality === 'low' ? 95 : currentQuality === 'high' ? 160 : 130;
    for (const chunk of lodChunks) {
      const dist = Math.hypot(px - chunk.cx, pz - chunk.cz);
      const propPad = chunk.cz > 900 ? 18 : 30;
      const sectorPad = chunk.cz > 900 ? 45 : 78;
      let inView = true;
      if (frustum) {
        tmpChunkSphere.center.set(chunk.cx, chunk.cz > 900 ? 8 : 14, chunk.cz);
        tmpChunkSphere.radius = chunk.cz > 900 ? 115 : 225;
        inView = frustum.intersectsSphere(tmpChunkSphere);
      }
      chunk.propGroup.visible = inView && propRange > 0 && dist < propRange + propPad;
      chunk.detailGroup.visible = inView && dist < detailRange + sectorPad;
    }

    const inForestArea = pz > 395;
    const inCityArea = pz < 560;
    for (let i = 0; i < grassInstMeshes.length; i++) {
      const gm = grassInstMeshes[i];
      gm.mesh.visible = currentQuality !== 'low' && (gm.isForest ? inForestArea : inCityArea);
    }
    for (let i = 0; i < forestSmallPropMeshes.length; i++) {
      forestSmallPropMeshes[i].visible = inForestArea;
    }
    for (let i = 0; i < citySmallPropMeshes.length; i++) {
      citySmallPropMeshes[i].visible = inCityArea;
    }

    // 2. Schnellreise-Wegschreine & Rekrutierungs-Poster animieren
    for (const ws of wayshrineVisuals) {
      ws.crystal.rotation.y = elapsedTime * 1.4 + ws.phase;
      ws.crystal.position.y = ws.baseY + Math.sin(elapsedTime * 2.6 + ws.phase) * 0.24;
      ws.ring.rotation.z = -elapsedTime * 0.9;
    }
    if (recruitmentPoster && posterBeacon && posterRing) {
      const posterPulse = 0.72 + Math.sin(elapsedTime * 3.0) * 0.24;
      posterRing.rotation.z = elapsedTime * 0.75;
      posterBeacon.visible = !recruitmentPoster.collected;
      posterRing.visible = !recruitmentPoster.collected;
      (posterRing.material as THREE.MeshBasicMaterial).opacity = posterPulse;
    }

    if (destructibleBarricade && destructibleBarricade.hitFlash > 0) {
      destructibleBarricade.hitFlash = Math.max(0, destructibleBarricade.hitFlash - dt);
      if (destructibleBarricade.hitFlash <= 0 && !destructibleBarricade.destroyed && destructibleBarricade.group.children[0]) {
        destructibleBarricade.group.children[0].scale.setScalar(1);
      }
    }

    // 2B. Sammelbare 3D-Items animieren (<= 60m Sichtbarkeit)
    for (let i = 0; i < worldPickups.length; i++) {
      const p = worldPickups[i];
      if (p.collected) {
        p.group.visible = false;
        continue;
      }
      const dist = Math.hypot(px - p.position.x, pz - p.position.z);
      p.group.visible = dist < 60;
      const iconObj = p.group.userData.iconMesh as THREE.Object3D | undefined;
      if (p.group.visible && iconObj) {
        iconObj.rotation.y = elapsedTime * 1.9 + p.phase;
        iconObj.position.y = 0.72 + Math.sin(elapsedTime * 2.8 + p.phase) * 0.14;
      }
    }

    // 2C. Tannenwald-Bodennebel (<= 78m)
    if (inForestArea) {
      for (const w of fogWisps) {
        const dist = Math.hypot(px - w.baseX, pz - w.baseZ);
        w.mesh.visible = currentQuality !== 'low' && dist < 78;
        if (w.mesh.visible) {
          w.mesh.position.x = w.baseX + Math.sin(elapsedTime * w.speed + w.phase) * 4.2;
          w.mesh.position.z = w.baseZ + Math.cos(elapsedTime * w.speed * 0.7 + w.phase) * 2.8;
        }
      }
    } else if (frameCounter % 4 === 0) {
      for (const w of fogWisps) w.mesh.visible = false;
    }

    // 3. Windmühlen & Boote nur in Stadtnähe (< 490m) aktualisieren
    if (pz < 700) {
      for (const blade of windmillBlades) {
        blade.rotation.z -= dt * 0.6;
      }
    }
    if (frameCounter <= 2 || (pz < 490 && frameCounter % 2 === 0)) {
      for (let i = 0; i < boats.length; i++) {
        const b = boats[i];
        tmpDummy.position.set(b.x, (b.waterY ?? WATER_Y) + 0.15 + Math.sin(elapsedTime * 1.8 + b.phase) * 0.06, b.z);
        tmpDummy.rotation.set(0, b.ry, Math.sin(elapsedTime * 1.4 + b.phase) * 0.04);
        tmpDummy.scale.set(1, 1, 1);
        tmpDummy.updateMatrix();
        boatHullInst.setMatrixAt(i, tmpDummy.matrix);
      }
      boatHullInst.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < braziers.length; i++) {
        const br = braziers[i];
        const f1 = 0.88 + Math.sin(elapsedTime * 11.0 + br.phase) * 0.15;
        const f2 = 0.92 + Math.cos(elapsedTime * 13.5 + br.phase) * 0.12;
        tmpDummy.position.set(br.x, br.y + 1.55 * br.scale, br.z);
        tmpDummy.rotation.set(0, elapsedTime * 2.0 + br.phase, 0);
        tmpDummy.scale.set(br.scale * f2, br.scale * f1, br.scale * f2);
        tmpDummy.updateMatrix();
        flameOuterInst.setMatrixAt(i, tmpDummy.matrix);

        tmpDummy.position.set(br.x, br.y + 1.35 * br.scale, br.z);
        tmpDummy.scale.set(br.scale * f1, br.scale * f2, br.scale * f1);
        tmpDummy.updateMatrix();
        flameInnerInst.setMatrixAt(i, tmpDummy.matrix);
      }
      flameOuterInst.instanceMatrix.needsUpdate = true;
      flameInnerInst.instanceMatrix.needsUpdate = true;
    }

    if (currentQuality !== 'low' && braziers.length > 0) {
      nearbyBraziers.length = 0;
      for (let i = 0; i < braziers.length; i++) {
        const br = braziers[i];
        const bdx = px - br.x;
        const bdz = pz - br.z;
        if (bdx * bdx + bdz * bdz <= 60 * 60) {
          nearbyBraziers.push(br);
        }
      }
      if (nearbyBraziers.length === 0) {
        sparkMesh.visible = false;
      } else {
        sparkMesh.visible = true;
        const cap = Math.min(
          currentQuality === 'high' ? maxSparks : Math.floor(maxSparks * 0.55),
          nearbyBraziers.length * 10
        );
        sparkMesh.count = cap;
        for (let i = 0; i < cap; i++) {
          const br = nearbyBraziers[i % nearbyBraziers.length];
          const cycle = (elapsedTime * (0.45 + (i % 5) * 0.08) + i * 0.37) % 1.0;
          const swirl = elapsedTime * 2.2 + i * 1.7;
          const rad = (0.3 + cycle * 1.1) * br.scale;
          tmpDummy.position.set(br.x + Math.cos(swirl) * rad, br.y + cycle * (4.8 * br.scale), br.z + Math.sin(swirl) * rad);
          tmpDummy.rotation.set(swirl, swirl * 0.6, 0);
          tmpDummy.scale.setScalar(Math.max(0.02, Math.sin(cycle * Math.PI) * (0.55 + br.scale * 0.3)));
          tmpDummy.updateMatrix();
          sparkMesh.setMatrixAt(i, tmpDummy.matrix);
        }
        sparkMesh.instanceMatrix.needsUpdate = true;
      }
    } else {
      sparkMesh.visible = false;
    }
  };

  // =========================================================================
  // 15. STATISCHE MESHES PRO MATERIAL PER mergeGeometries ZUSAMMENFASSEN!
  // =========================================================================
  worldGroup.updateMatrixWorld(true);
  const hasNoMergeAncestor = (obj: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = obj;
    while (cur && cur !== worldGroup) {
      if (cur.userData?.noMerge) return true;
      cur = cur.parent;
    }
    return false;
  };

  const mergeBuckets = new Map<THREE.Material, THREE.Mesh[]>();
  worldGroup.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if ((obj as THREE.InstancedMesh).isInstancedMesh || (obj as THREE.SkinnedMesh).isSkinnedMesh) return;
    if (hasNoMergeAncestor(mesh)) return;
    if (Array.isArray(mesh.material) || !mesh.material || !mesh.geometry) return;
    let bucket = mergeBuckets.get(mesh.material);
    if (!bucket) {
      bucket = [];
      mergeBuckets.set(mesh.material, bucket);
    }
    bucket.push(mesh);
  });

  let mergedSourceCount = 0;
  let mergedOutputCount = 0;
  for (const [mat, sourceMeshes] of mergeBuckets.entries()) {
    if (sourceMeshes.length < 2) continue;
    const geosToMerge: THREE.BufferGeometry[] = [];
    for (let i = 0; i < sourceMeshes.length; i++) {
      const m = sourceMeshes[i];
      const src = m.geometry;
      const g = src.index ? src.toNonIndexed() : src.clone();
      g.morphAttributes = {};
      g.applyMatrix4(m.matrixWorld);
      if (!g.getAttribute('normal')) {
        g.computeVertexNormals();
      }
      const posAttr = g.getAttribute('position');
      if (!posAttr) {
        g.dispose();
        continue;
      }
      if (!g.getAttribute('uv')) {
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2));
      }
      for (const attrName of Object.keys(g.attributes)) {
        if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
          g.deleteAttribute(attrName);
        }
      }
      geosToMerge.push(g);
    }

    if (geosToMerge.length >= 2) {
      const mergedGeo = mergeGeometries(geosToMerge, false);
      for (let i = 0; i < geosToMerge.length; i++) geosToMerge[i].dispose();
      if (mergedGeo) {
        for (let i = 0; i < sourceMeshes.length; i++) {
          sourceMeshes[i].parent?.remove(sourceMeshes[i]);
        }
        const mergedMesh = new THREE.Mesh(mergedGeo, mat);
        mergedMesh.frustumCulled = true;
        mergedMesh.castShadow = false;
        mergedMesh.receiveShadow = false;
        mergedMesh.geometry.computeBoundingSphere();
        worldGroup.add(mergedMesh);
        mergedSourceCount += sourceMeshes.length;
        mergedOutputCount += 1;
      }
    } else {
      for (let i = 0; i < geosToMerge.length; i++) geosToMerge[i].dispose();
    }
  }

  let totalMeshNodes = 0;
  worldGroup.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      if (!obj.userData?.noFrustumCull) {
        obj.frustumCulled = true;
      }
      obj.castShadow = false;
      obj.receiveShadow = false;
      totalMeshNodes += 1;
    }
  });
  console.info(
    `[Schattenritter] Welt-Meshes nach mergeGeometries: ${totalMeshNodes} Nodes (${mergedSourceCount} statische Meshes -> ${mergedOutputCount} Batches)`
  );

  // Einmal vorab initialisieren, damit Effekte ab Frame 1 sauber platziert sind!
  updateEnvironment(0, 0.016, playerSpawn);

  const questGuide = npcs.find((n) => n.id === 'quest_guide');

  return {
    worldGroup,
    colliders,
    trunkColliders,
    orientedColliders,
    heightZones,
    walkableMeshes,
    cameraObstacleMeshes,
    npcs,
    enemySpawns,
    bridges,
    wayshrines,
    harborClue,
    citadelCourtyardCenter,
    playerSpawn,
    worldHalfExtent: WORLD_HALF,
    bossArenaRadius: 26.0,
    kaelHut,
    doors,
    ceilingZones,
    recruitmentPoster,
    barricade: destructibleBarricade,
    pickups: worldPickups,
    obstaclePositions: {
      chasm: new THREE.Vector3(getRoadCenterX(1166), sampleTerrainMeshHeight(getRoadCenterX(1166), 1166), 1166),
      barricade: destructibleBarricade.position.clone(),
      collapsedBridge: new THREE.Vector3(riverBridgeX, 0.2, RIVER_Z + 11.5),
      cityGateTrigger: new THREE.Vector3(0, 0, 412),
    },
    spawnWorldPickup,
    animatedObjects: {
      banners,
      questDiamond: questGuide?.questDiamond,
      setGraphicsQuality,
      updateEnvironment,
    },
    getGroundHeight,
    getSurfaceType,
    isInsideKaelHut,
    isWater,
    getRegionName,
  };
}
