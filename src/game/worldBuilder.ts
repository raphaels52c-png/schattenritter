import * as THREE from 'three';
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
  loadVRMCharacterFromUrl,
} from './characterSystem';
import type {
  BannerRef,
  BoxCollider,
  BridgeZone,
  DestructibleBarricade,
  EnemySpawnPoint,
  FastTravelPoint,
  GraphicsQuality,
  HeightZone,
  InventoryItemId,
  KaelHutData,
  NPCData,
  NPCDialogueLine,
  NPCPoseStyle,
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
  const addCompactSmallPropMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    insts: InstanceTransform[],
    isGrass = false
  ) => {
    const forestArr: InstanceTransform[] = [];
    const cityArr: InstanceTransform[] = [];
    for (let i = 0; i < insts.length; i++) {
      if (insts[i].z > 500) forestArr.push(insts[i]);
      else cityArr.push(insts[i]);
    }
    if (forestArr.length > 0) {
      const m = buildInstancedMesh(geo, mat, forestArr, false, false);
      worldGroup.add(m);
      if (isGrass) grassInstMeshes.push({ mesh: m, isForest: true });
      else forestSmallPropMeshes.push(m);
    }
    if (cityArr.length > 0) {
      const m = buildInstancedMesh(geo, mat, cityArr, false, false);
      worldGroup.add(m);
      if (isGrass) grassInstMeshes.push({ mesh: m, isForest: false });
      else citySmallPropMeshes.push(m);
    }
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

  const playerSpawn = new THREE.Vector3(0.4, 0.08, VILLAGE_Z + 28.2);
  const citadelCourtyardCenter = new THREE.Vector3(0, CASTLE_TIER2_Y, 58.0);

  // 4 Schnellreise-Wegschreine (Explorer-TP-Spots!)
  const wayshrines: FastTravelPoint[] = [
    {
      id: 'village',
      name: 'Dorf Aschenbach',
      subtitle: 'Kaels ärmliches Heimatdorf am Waldsee (1,35 km südlich)',
      position: new THREE.Vector3(10.5, 0.0, VILLAGE_Z + 4.0),
      spawnYaw: Math.PI,
    },
    {
      id: 'south_gate',
      name: 'Äußeres Südtor',
      subtitle: 'Kolossale Festungsmauer & Späher-Felder',
      position: new THREE.Vector3(14.0, 0.0, 405.5),
      spawnYaw: Math.PI,
    },
    {
      id: 'grand_market',
      name: 'Großer Marktplatz',
      subtitle: 'Gildenhaus, Meisterschmied Torben & Kanalviertel',
      position: new THREE.Vector3(13.5, ISLAND_Y, 224.0),
      spawnYaw: Math.PI,
    },
    {
      id: 'royal_castle',
      name: 'Königliches Feuerschloss',
      subtitle: 'Äußerer Burghof vor der Großen Treppe & Thronhalle',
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
  repeatPBR(tex.grass, 140, 220);
  repeatPBR(tex.stonePlaza, 36, 36);
  repeatPBR(tex.cobbleRoad, 3, 28);
  repeatPBR(tex.castleWall, 4, 2.6);
  repeatPBR(tex.castleWallMossy, 2, 1.4);
  repeatPBR(tex.roofTile, 2, 2);

  const grassMat = createAnimeToonMaterial({
    map: tex.grass.map,
    normalMap: tex.grass.normalMap,
    normalScale: 0.72,
    roughnessMap: tex.grass.roughnessMap,
    roughness: 0.94,
    rimColor: 0xffd18c,
    rimStrength: 0.14,
  });

  const mudRoadMat = createAnimeToonMaterial({
    map: tex.earthPath.map,
    normalMap: tex.earthPath.normalMap,
    normalScale: 0.85,
    color: 0xb69573,
    roughness: 0.96,
    rimStrength: 0.12,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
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
  const treeCanopyDarkMat = createAnimeToonMaterial({ color: 0x3b6932, roughness: 0.88, rimColor: 0xffe296, rimStrength: 0.28 });
  const treeCanopyLightMat = createAnimeToonMaterial({ color: 0x5d8d3b, roughness: 0.85, rimColor: 0xfff0a8, rimStrength: 0.34 });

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

    // Hindernis 1: Steiler Schluchtspalt quer über die Königsstraße (z ≈ 1161) für Sprint + Sprung!
    const ravineDistZ = Math.abs(wz - 1161.0);
    if (ravineDistZ < 7.4 && Math.abs(wx - getRoadCenterX(1161.0)) < 28.0) {
      const chasmMask = 1.0 - smooth01(1.8, 7.4, ravineDistZ);
      h -= chasmMask * 5.8;
    }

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

  // Gut sichtbare, geschwungene 3-Vertex-Königsstraße mit polygonOffset + Randsteinen (Dorf -> Südtor)!
  {
    const rPos: number[] = [];
    const rUvs: number[] = [];
    const rIdx: number[] = [];
    const kerbInsts: InstanceTransform[] = [];
    const rSteps = 180;
    const roadStartZ = 400;
    const roadEndZ = 1385;
    const halfW = 5.6;

    for (let i = 0; i <= rSteps; i++) {
      const z = THREE.MathUtils.lerp(roadStartZ, roadEndZ, i / rSteps);
      const cx = getRoadCenterX(z);
      const slopeX = (getRoadCenterX(z + 2) - getRoadCenterX(z - 2)) / 4;
      const invLen = 1 / Math.hypot(slopeX, 1);
      const nx = invLen * halfW;
      const nz = -slopeX * invLen * halfW;

      const lx = cx - nx;
      const lz = z - nz;
      const rx = cx + nx;
      const rz = z + nz;
      const ly = Math.max(-0.08, sampleTerrainMeshHeight(lx, lz)) + 0.095;
      const cy = Math.max(-0.08, sampleTerrainMeshHeight(cx, z)) + 0.095;
      const ry = Math.max(-0.08, sampleTerrainMeshHeight(rx, rz)) + 0.095;

      rPos.push(lx, ly, lz);
      rPos.push(cx, cy, z);
      rPos.push(rx, ry, rz);
      const vCoord = (z - roadStartZ) / 9.0;
      rUvs.push(0, vCoord, 0.5, vCoord, 1, vCoord);

      if (i % 4 === 0 && Math.abs(z - RIVER_Z) > RIVER_HALF_W + 3.0) {
        const yawR = Math.atan2(slopeX, 1);
        kerbInsts.push({ x: lx - nx * 0.08, y: ly + 0.14, z: lz - nz * 0.08, sx: 0.55, sy: 0.34, sz: 0.9, ry: yawR });
        kerbInsts.push({ x: rx + nx * 0.08, y: ry + 0.14, z: rz + nz * 0.08, sx: 0.55, sy: 0.34, sz: 0.9, ry: yawR });
      }

      if (i < rSteps) {
        const zNext = THREE.MathUtils.lerp(roadStartZ, roadEndZ, (i + 1) / rSteps);
        const zMid = 0.5 * (z + zNext);
        if (Math.abs(zMid - RIVER_Z) > RIVER_HALF_W + 2.0 && Math.abs(zMid - 1161.0) > 4.6) {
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
    countryRoadMesh.receiveShadow = true;
    countryRoadMesh.renderOrder = 1;
    worldGroup.add(countryRoadMesh);
    worldGroup.add(buildInstancedMesh(new THREE.DodecahedronGeometry(0.55, 0), castleMossyMat, kerbInsts, false, true));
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

    // HeightZones für Schloss-Plateaus, Große Treppe (z = 98.0 -> 74.5) & Thron-Podest
    heightZones.push({
      minX: -112,
      maxX: 112,
      minZ: -112,
      maxZ: 112,
      getHeight: (x, z) => {
        const r = Math.hypot(x, z);
        if (Math.abs(x) <= 12.2 && z >= -40.5 && z <= -27.5) {
          const t = THREE.MathUtils.clamp((-27.5 - z) / 5.5, 0, 1);
          return CASTLE_TIER2_Y + t * 2.4;
        }
        // Treppe ZUERST prüfen (damit oben bei z = 74.5..75.2 kein vorzeitiger Snap stattfindet!)
        if (Math.abs(x) <= 11.6 && z >= 74.5 && z <= 98.0) {
          const t = THREE.MathUtils.clamp((98.0 - z) / 23.5, 0, 1);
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
    addRadialBridge('royal_bridge_s', 'Südliche Königsbrücke', Math.PI / 2, 139.0, 106.0, ISLAND_Y, CASTLE_TIER1_Y, 0.9, 14.0, true);
    addRadialBridge('royal_bridge_n', 'Nördliche Königsbrücke', -Math.PI / 2, 139.0, 106.0, ISLAND_Y, CASTLE_TIER1_Y, 0.9, 14.0, true);
    addRadialBridge('royal_bridge_e', 'Östliche Königsbrücke', 0, 139.0, 106.0, ISLAND_Y, CASTLE_TIER1_Y, 0.9, 14.0, true);
    addRadialBridge('royal_bridge_w', 'Westliche Königsbrücke', Math.PI, 139.0, 106.0, ISLAND_Y, CASTLE_TIER1_Y, 0.9, 14.0, true);

    // 8 Brücken über Stadtkanal 1 (r = 179..195m)
    canal1Angles.forEach((ang, idx) => {
      const isMain = idx < 4;
      addRadialBridge(`canal1_b_${idx}`, isMain ? 'Innere Kanalbrücke' : 'Diagonal-Kanalbrücke', ang, CANAL1_INNER_R - 1.2, CANAL1_OUTER_R + 1.2, ISLAND_Y, ISLAND_Y, 1.35, isMain ? 12.0 : 8.4, isMain);
    });

    // 8 Brücken über Stadtkanal 2 (r = 291..307m)
    canal2Angles.forEach((ang, idx) => {
      const isMain = idx < 4;
      addRadialBridge(`canal2_b_${idx}`, isMain ? 'Äußere Handelsbrücke' : 'Gassen-Kanalbrücke', ang, CANAL2_INNER_R - 1.2, CANAL2_OUTER_R + 1.2, ISLAND_Y, ISLAND_Y, 1.35, isMain ? 12.0 : 8.4, false);
    });

    // 4 Brücken über den Äußeren Festungsgraben (r = 386..402m)
    for (const [idx, ang] of [Math.PI / 2, -Math.PI / 2, 0, Math.PI].entries()) {
      addRadialBridge(`outer_gate_b_${idx}`, 'Festungstor-Brücke', ang, OUTER_MOAT_INNER_R - 2.0, OUTER_MOAT_OUTER_R + 2.0, ISLAND_Y, 0, 0.8, 13.5, false);
    }

    // Alte Steinbrücke über den Aschenfluss — MITTELTEIL EINGESTÜRZT (Hindernis 3: Shift-Teleport über 14m!)
    const rSegs = 8;
    const rSpan = 28.0;
    const cosB = Math.cos(riverBridgeYaw);
    const sinB = Math.sin(riverBridgeYaw);
    for (let i = 0; i < rSegs; i++) {
      // Nur Nord-Brückenkopf (0,1) und Süd-Brückenkopf (6,7) intakt; Mitte eingestürzt!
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
    // Eingestürzte Trümmer-Blöcke im Aschenfluss
    for (const [rOffsetZ, rOffsetX, rTilt] of [
      [-3.8, -1.8, 0.36],
      [0.4, 2.1, -0.44],
      [3.9, -1.4, 0.28],
    ] as [number, number, number][]) {
      const rx = riverBridgeX + sinB * rOffsetZ + cosB * rOffsetX;
      const rz = RIVER_Z + cosB * rOffsetZ - sinB * rOffsetX;
      bridgePierInsts.push({
        x: rx,
        y: -0.15,
        z: rz,
        sx: 3.8,
        sy: 1.4,
        sz: 2.6,
        ry: riverBridgeYaw + rTilt,
        rx: rTilt * 0.7,
        rz: -rTilt * 0.5,
      });
    }
    // Leuchtender violetter Schatten-Teleport-Zielring auf dem Nord-Brückenkopf (localZ = -9.6)
    {
      const tx = riverBridgeX + sinB * -9.6;
      const tz = RIVER_Z + cosB * -9.6;
      const targetY = Math.sin(((4.4) / 28.0) * Math.PI) * 1.65 + 0.08;
      const shiftPad = new THREE.Mesh(
        new THREE.RingGeometry(1.4, 2.05, 24),
        new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.8, side: THREE.DoubleSide })
      );
      shiftPad.rotation.x = -Math.PI / 2;
      shiftPad.position.set(tx, targetY, tz);
      worldGroup.add(shiftPad);
      const shiftBeacon = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.38, 4.5, 8, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xa855f7,
          transparent: true,
          opacity: 0.24,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      shiftBeacon.position.set(tx, targetY + 2.2, tz);
      worldGroup.add(shiftBeacon);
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
        if (Math.abs(localX) <= 6.2 && Math.abs(localZ) >= 6.4 && Math.abs(localZ) <= 14.5) {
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
    harborClue = { id: 'harbor_shadow_clue', label: 'Schatten-Kristallspuren am Hafensteg', position: cluePos, group: clueGroup };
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
      props: InstanceTransform[];     // Fässer, Kisten & Karren (<90m)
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
        b.props.push({
          x: fx + cosR * (w * 0.32) + sinR * 0.55,
          y: groundY + 0.42,
          z: fz - sinR * (w * 0.32) + cosR * 0.55,
          sx: 1.15,
          sy: 0.84,
          sz: 0.72,
          ry,
        });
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
        if (seed % 2 === 1) {
          b.props.push({
            x: x + sinR * (d * 0.5 + 1.05) + cosR * (w * 0.32),
            y: groundY + 0.52,
            z: z + cosR * (d * 0.5 + 1.05) - sinR * (w * 0.32),
            sx: 0.92,
            sy: 1.04,
            sz: 0.92,
            ry: ry + 0.3,
          });
        }
      }

      colliders.push(createBoxCollider(x, groundY + h / 2, z, w + 0.35, h, d + 0.35));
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
    for (const [mx, mz, mry, colIdx] of marketStallSpecs) {
      buckets[4].props.push({ x: mx, y: ISLAND_Y + 0.55, z: mz, sx: 4.2, sy: 1.1, sz: 1.9, ry: mry });
      buckets[4].awnings.push({ x: mx, y: ISLAND_Y + 2.65, z: mz, sx: 4.6, sy: 0.16, sz: 2.8, ry: mry, rx: 0.22, color: awningPalette[colIdx] });
      colliders.push(createBoxCollider(mx, ISLAND_Y + 1.2, mz, 4.3, 2.8, 2.2));
    }

    // =========================================================================
    // 6. START-DORF "ASCHENBACH" (1.35 KM SÜDLICH) + KAELS HÜTTE + POSTER + PROLOG-HINDERNISSE
    // =========================================================================
    const villageHuts: [number, number, number, number, number][] = [
      [-15.5, VILLAGE_Z + 12.0, 1.35, 5.4, 4.8],
      [-17.5, VILLAGE_Z - 4.0, 1.55, 5.8, 5.0],
      [-14.5, VILLAGE_Z - 20.0, 1.15, 5.2, 4.5],
      [16.5, VILLAGE_Z + 16.0, -1.45, 5.6, 4.8],
      [18.5, VILLAGE_Z - 2.0, -1.65, 6.2, 5.2],
      [16.0, VILLAGE_Z - 18.0, -1.3, 5.0, 4.4],
      [-28.0, VILLAGE_Z - 16.0, 0.75, 5.4, 4.6],
      [30.0, VILLAGE_Z + 8.0, -0.9, 5.2, 4.6],
      [29.0, VILLAGE_Z - 12.0, -2.1, 4.8, 4.4],
      [-14.5, VILLAGE_Z + 30.0, 2.7, 5.5, 4.8],
      [15.5, VILLAGE_Z + 31.0, -2.6, 5.2, 4.6],
    ];
    villageHuts.forEach(([vx, vz, vry, vw, vd], idx) => {
      addDetailedMedievalHouse(vx, vz, vry, vw, 4.4 + (idx % 2) * 0.7, vd, 'village', 700 + idx, 0);
    });

    // 6B. KAELS BEGEHBARE ELTERNHÜTTE AM SÜDRAND VON ASCHENBACH (x=0, z=1378)
    {
      const hutX = 0;
      const hutZ = VILLAGE_Z + 28.0; // 1378
      const hutGroup = new THREE.Group();
      worldGroup.add(hutGroup);

      // Holzdielen-Boden (Top y = 0.08) + Eingangsschwelle
      const hutFloor = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.16, 7.2), woodMat);
      hutFloor.position.set(hutX, 0.0, hutZ);
      hutFloor.receiveShadow = true;
      hutGroup.add(hutFloor);
      walkableMeshes.push(hutFloor);

      const stoop = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.08, 1.6), woodMat);
      stoop.position.set(hutX, 0.04, hutZ - 4.2);
      stoop.receiveShadow = true;
      hutGroup.add(stoop);

      heightZones.push({
        minX: hutX - 4.3,
        maxX: hutX + 4.3,
        minZ: hutZ - 4.8,
        maxZ: hutZ + 3.7,
        getHeight: (_x, z) => (z < hutZ - 3.6 ? 0.04 : 0.08),
      });

      // Solide Fachwerkwände + offene 2.5m Türöffnung im Norden (z = 1374.4)
      const addHutWall = (wx: number, wy: number, wz: number, ww: number, wh: number, wd: number, addCol = true) => {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, wh, wd), plasterCreamMat);
        wall.position.set(wx, wy, wz);
        wall.castShadow = true;
        wall.receiveShadow = true;
        hutGroup.add(wall);
        cameraObstacleMeshes.push(wall);
        if (addCol) colliders.push(createBoxCollider(wx, wy, wz, ww, wh, wd));
      };
      addHutWall(hutX - 4.1, 1.85, hutZ, 0.28, 3.6, 7.2); // Westwand
      addHutWall(hutX + 4.1, 1.85, hutZ, 0.28, 3.6, 7.2); // Ostwand
      addHutWall(hutX, 1.85, hutZ + 3.55, 8.4, 3.6, 0.28); // Südwand
      addHutWall(hutX - 2.75, 1.85, hutZ - 3.55, 2.95, 3.6, 0.28); // Nordwand West
      addHutWall(hutX + 2.75, 1.85, hutZ - 3.55, 2.95, 3.6, 0.28); // Nordwand Ost
      addHutWall(hutX, 3.15, hutZ - 3.55, 2.6, 1.0, 0.28, false); // Türsturz

      // Eckbalken & Dachsparren
      for (const sx of [-4.08, 4.08]) {
        for (const sz of [hutZ - 3.52, hutZ + 3.52]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.65, 0.32), darkTimberMat);
          post.position.set(sx, 1.85, sz);
          hutGroup.add(post);
        }
      }

      // Scharnier-Haustür (Schwingt in Akt 3 auf / steht im Gameplay offen!)
      const doorPivot = new THREE.Group();
      doorPivot.userData.noMerge = true;
      doorPivot.position.set(-1.18, 0.08, hutZ - 3.55);
      const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.55, 0.14), darkTimberMat);
      doorLeaf.position.set(1.15, 1.28, 0);
      doorLeaf.castShadow = true;
      doorPivot.add(doorLeaf);
      doorPivot.rotation.y = -1.35;
      hutGroup.add(doorPivot);

      // Stroh-Giebeldach über der Hütte (hoch genug für Innenkamera)
      const hutRoofL = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.22, 4.8), thatchRoofMat);
      hutRoofL.position.set(hutX, 4.45, hutZ - 1.9);
      hutRoofL.rotation.x = 0.44;
      hutRoofL.castShadow = true;
      hutGroup.add(hutRoofL);
      const hutRoofR = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.22, 4.8), thatchRoofMat);
      hutRoofR.position.set(hutX, 4.45, hutZ + 1.9);
      hutRoofR.rotation.x = -0.44;
      hutRoofR.castShadow = true;
      hutGroup.add(hutRoofR);

      // Großer Holzkasten / Kleiderschrank (links hinten, für Akt 2 & Akt 3 Kastenschlitz-POV!)
      const wardrobePos = new THREE.Vector3(-2.6, 0.08, hutZ + 0.4);
      const cabW = 1.45;
      const cabH = 2.05;
      const cabD = 1.2;
      const cabBack = new THREE.Mesh(new THREE.BoxGeometry(cabW, cabH, 0.12), darkTimberMat);
      cabBack.position.set(wardrobePos.x, wardrobePos.y + cabH / 2, wardrobePos.z + cabD / 2);
      hutGroup.add(cabBack);
      const cabTop = new THREE.Mesh(new THREE.BoxGeometry(cabW, 0.12, cabD), darkTimberMat);
      cabTop.position.set(wardrobePos.x, wardrobePos.y + cabH, wardrobePos.z);
      hutGroup.add(cabTop);
      for (const s of [-1, 1]) {
        const cabSide = new THREE.Mesh(new THREE.BoxGeometry(0.12, cabH, cabD), darkTimberMat);
        cabSide.position.set(wardrobePos.x + s * (cabW / 2 - 0.06), wardrobePos.y + cabH / 2, wardrobePos.z);
        hutGroup.add(cabSide);
      }
      const cabinetDoorPivot = new THREE.Group();
      cabinetDoorPivot.userData.noMerge = true;
      cabinetDoorPivot.position.set(wardrobePos.x - cabW / 2 + 0.08, wardrobePos.y, wardrobePos.z - cabD / 2);
      const cabDoorL = new THREE.Mesh(new THREE.BoxGeometry(cabW * 0.46, cabH - 0.12, 0.1), woodMat);
      cabDoorL.position.set(cabW * 0.23, cabH / 2, 0);
      cabinetDoorPivot.add(cabDoorL);
      hutGroup.add(cabinetDoorPivot);
      const cabDoorR = new THREE.Mesh(new THREE.BoxGeometry(cabW * 0.46, cabH - 0.12, 0.1), woodMat);
      cabDoorR.position.set(wardrobePos.x + cabW * 0.24, wardrobePos.y + cabH / 2, wardrobePos.z - cabD / 2);
      hutGroup.add(cabDoorR);
      colliders.push(createBoxCollider(wardrobePos.x, wardrobePos.y + cabH / 2, wardrobePos.z, cabW, cabH, cabD));

      // Holztisch rechts vorne + Helm darauf (für Akt 5)
      const helmetTablePos = new THREE.Vector3(1.55, 0.08, hutZ - 1.15);
      const tableTop = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.12, 1.05), woodMat);
      tableTop.position.set(helmetTablePos.x, helmetTablePos.y + 0.78, helmetTablePos.z);
      tableTop.castShadow = true;
      hutGroup.add(tableTop);
      for (const lx of [-0.72, 0.72]) {
        for (const lz of [-0.42, 0.42]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.76, 0.1), darkTimberMat);
          leg.position.set(helmetTablePos.x + lx, helmetTablePos.y + 0.38, helmetTablePos.z + lz);
          hutGroup.add(leg);
        }
      }
      colliders.push(createBoxCollider(helmetTablePos.x, helmetTablePos.y + 0.45, helmetTablePos.z, 1.75, 0.9, 1.1));

      const tableHelmetProp = createTableHelmetProp();
      tableHelmetProp.userData.noMerge = true;
      tableHelmetProp.position.set(helmetTablePos.x - 0.24, helmetTablePos.y + 0.96, helmetTablePos.z);
      tableHelmetProp.rotation.y = -0.35;
      hutGroup.add(tableHelmetProp);

      // Warme Kerze auf dem Tisch
      const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.2, 7), plasterCreamMat);
      candle.position.set(helmetTablePos.x + 0.5, helmetTablePos.y + 0.94, helmetTablePos.z - 0.22);
      hutGroup.add(candle);
      const candleFlame = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), flameInnerMat);
      candleFlame.position.set(helmetTablePos.x + 0.5, helmetTablePos.y + 1.08, helmetTablePos.z - 0.22);
      hutGroup.add(candleFlame);

      // Einfaches Strohbett in der Südwest-Ecke
      const bedFrame = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.34, 2.2), darkTimberMat);
      bedFrame.position.set(-2.6, 0.25, hutZ + 2.0);
      hutGroup.add(bedFrame);
      const strawMat = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.14, 2.0), thatchRoofMat);
      strawMat.position.set(-2.6, 0.45, hutZ + 2.0);
      hutGroup.add(strawMat);
      colliders.push(createBoxCollider(-2.6, 0.35, hutZ + 2.0, 1.5, 0.8, 2.3));

      kaelHut = {
        center: new THREE.Vector3(hutX, 0.08, hutZ),
        interiorSpawn: new THREE.Vector3(hutX + 0.4, 0.08, hutZ + 0.2),
        doorPivot,
        cabinetDoorPivot,
        cabinetPos: wardrobePos,
        tableHelmProp: tableHelmetProp,
        doorOpen: true,
        setDoorOpen: (open: boolean) => {
          kaelHut.doorOpen = open;
          doorPivot.rotation.y = open ? -1.38 : 0;
        },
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
      pCtx.fillText('BEKANNTMACHUNG', 128, 128);
      pCtx.font = 'bold 16px serif';
      pCtx.fillStyle = '#7f1d1d';
      pCtx.fillText('FEUER-DYNASTIE', 128, 156);
      pCtx.fillStyle = '#1f1610';
      pCtx.font = '14px serif';
      pCtx.fillText('Qualifikation für die', 128, 196);
      pCtx.fillText('KÖNIGLICHE LEIBWACHE', 128, 218);
      pCtx.fillText('Prüfung am Südtor', 128, 246);
      pCtx.fillStyle = '#991b1b';
      pCtx.beginPath();
      pCtx.arc(198, 272, 20, 0, Math.PI * 2);
      pCtx.fill();

      const posterTex = new THREE.CanvasTexture(pCanvas);
      posterTex.colorSpace = THREE.SRGBColorSpace;
      const posterGroup = new THREE.Group();
      const posterPos = new THREE.Vector3(-2.9, 0.0, VILLAGE_Z + 4.2);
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
          return 'Heiltrank';
        case 'shadow_elixir':
          return 'Schatten-Elixier';
        case 'rusty_whetstone':
          return 'Rostiger Wetzstein';
        case 'recruitment_poster':
          return 'Königlicher Aushang';
        case 'gold':
          return `${amount} Goldmünzen`;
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

    // Start-Items in Hütte, Dorf & Gruselwald verteilen
    spawnWorldPickup('health_potion', 1, new THREE.Vector3(2.2, 0.08, VILLAGE_Z + 26.8));
    spawnWorldPickup('shadow_elixir', 1, new THREE.Vector3(LAKE_CX + LAKE_R - 1.5, 0.28, LAKE_CZ));
    spawnWorldPickup('gold', 15, new THREE.Vector3(-8.5, sampleTerrainMeshHeight(-8.5, VILLAGE_Z + 8), VILLAGE_Z + 8));
    spawnWorldPickup('gold', 20, new THREE.Vector3(9.0, sampleTerrainMeshHeight(9.0, VILLAGE_Z - 14), VILLAGE_Z - 14));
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

    // 6E. HINDERNIS 1: UMGESTÜRZTER RIESENBAUM & SCHLUCHTSPALT (z ≈ 1161, Sprint + Sprung!)
    {
      const rz = 1161.0;
      const rx = getRoadCenterX(rz);
      const rYaw = Math.atan2(getRoadCenterX(rz + 4) - getRoadCenterX(rz - 4), 8);
      const logZ = 1166.0;
      const logX = getRoadCenterX(logZ);
      const edgeY = sampleTerrainMeshHeight(logX, logZ);

      // Umgestürzter knorriger Riesenstamm über den südlichen Rand des Spalts
      const fallenLog = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.78, 17.5, 9), darkTimberMat);
      fallenLog.rotation.order = 'YXZ';
      fallenLog.rotation.y = rYaw;
      fallenLog.rotation.z = Math.PI / 2;
      fallenLog.position.set(logX, edgeY + 0.56, logZ);
      fallenLog.castShadow = true;
      fallenLog.receiveShadow = true;
      worldGroup.add(fallenLog);
      colliders.push(createBoxCollider(logX, edgeY + 0.52, logZ, 16.5, 1.05, 1.45));

      // Leuchtende Wind-/Sprung-Rune als visuelle Hilfestellung vor dem Stamm
      const leapRune = new THREE.Mesh(
        new THREE.RingGeometry(1.1, 1.55, 24),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.65, side: THREE.DoubleSide })
      );
      leapRune.rotation.x = -Math.PI / 2;
      leapRune.position.set(getRoadCenterX(1171.0), sampleTerrainMeshHeight(getRoadCenterX(1171.0), 1171.0) + 0.1, 1171.0);
      worldGroup.add(leapRune);

      // Flankierende Canyon-Felsen rechts & links, plus Ausstiegs-Steinstufen falls man in die Schlucht fällt
      for (const side of [-1, 1]) {
        const fx = rx + side * 11.5;
        const fRock = new THREE.Mesh(new THREE.DodecahedronGeometry(3.8, 0), castleRockMat);
        fRock.position.set(fx, edgeY + 1.8, rz);
        fRock.scale.set(1.4, 1.6, 2.2);
        fRock.castShadow = true;
        worldGroup.add(fRock);
        colliders.push(createBoxCollider(fx, edgeY + 2.0, rz, 7.2, 7.0, 12.0));
      }
      // Kletterstufen aus flachen Felsen auf der Südost-Seite für sicheres Entkommen aus der Schlucht
      for (let st = 0; st < 3; st++) {
        const sx = rx - 4.2 + st * 2.2;
        const sz = rz + 1.5 + st * 1.8;
        const sy = sampleTerrainMeshHeight(sx, sz);
        const stepRock = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.9, 2.2), castleRockMat);
        stepRock.position.set(sx, sy + 0.45, sz);
        worldGroup.add(stepRock);
      }
    }

    // 6F. HINDERNIS 2: VERFLUCHTE HOLZ- & DORNENBARRIKADE (z = 1005, zerstörbar per Schwert / Q!)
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
      const curseMat = createAnimeToonMaterial({
        color: 0x3b0764,
        emissive: 0x9333ea,
        emissiveIntensity: 0.72,
        rimColor: 0xe9d5ff,
        rimStrength: 0.85,
      });

      // Gekreuzte schwere Palisaden-Pfähle & Dornenranken über den gesamten Weg
      for (let s = -6.0; s <= 6.0; s += 1.5) {
        const stakeL = new THREE.Mesh(new THREE.ConeGeometry(0.24, 3.2, 6), darkTimberMat);
        stakeL.position.set(s, 1.35, -0.35);
        stakeL.rotation.set(0.45, 0, (s % 2) * 0.14);
        stakeL.castShadow = true;
        visualGroup.add(stakeL);

        const stakeR = new THREE.Mesh(new THREE.ConeGeometry(0.22, 3.0, 6), woodMat);
        stakeR.position.set(s + 0.55, 1.25, 0.42);
        stakeR.rotation.set(-0.42, 0, -0.15);
        stakeR.castShadow = true;
        visualGroup.add(stakeR);

        const thorn = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.08, 6, 12), curseMat);
        thorn.position.set(s * 0.85, 1.1 + (Math.abs(s) % 1.2) * 0.4, 0);
        thorn.rotation.set(s * 0.4, s * 0.3, 0.25);
        visualGroup.add(thorn);
      }
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(13.6, 0.48, 0.52), darkTimberMat);
      crossBeam.position.set(0, 1.25, 0);
      crossBeam.castShadow = true;
      visualGroup.add(crossBeam);

      barGroup.add(visualGroup);

      // Zersplitterte Überreste (zunächst unsichtbar, nach Zerstörung sichtbar)
      const rubbleGroup = new THREE.Group();
      rubbleGroup.visible = false;
      for (let s = -5.5; s <= 5.5; s += 1.8) {
        const shard = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.22, 0.42), darkTimberMat);
        shard.position.set(s, 0.12, (s % 2) * 0.5);
        shard.rotation.y = s * 0.7;
        rubbleGroup.add(shard);
      }
      barGroup.add(rubbleGroup);
      worldGroup.add(barGroup);

      // Unpassierbare Fels-Flanken neben der Barrikade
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

    // Saubere Pfosten-und-Riegel-Holzzäune entlang des Dorfangers!
    const vb = buckets[6];
    for (const side of [-1, 1]) {
      const fx = side * 10.6;
      for (let i = 0; i < 8; i++) {
        const fz = VILLAGE_Z - 22.0 + i * 5.2;
        vb.timbers.push({ x: fx, y: 0.54, z: fz, sx: 0.22, sy: 1.08, sz: 0.22, ry: 0 });
        if (i < 7) {
          vb.props.push({ x: fx, y: 0.78, z: fz + 2.6, sx: 0.12, sy: 0.12, sz: 5.2, ry: 0 });
          vb.props.push({ x: fx, y: 0.42, z: fz + 2.6, sx: 0.12, sy: 0.12, sz: 5.2, ry: 0 });
        }
      }
    }

    // Gemütliches Dorf-Lagerfeuer mit Steinring, Scheiten & Sitzbänken neben dem Spawn (-3.8, z = 1368.5)
    {
      const fireX = -3.8;
      const fireZ = VILLAGE_Z + 18.5;
      for (let s = 0; s < 8; s++) {
        const a = (s / 8) * Math.PI * 2;
        const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), castleRockMat);
        stone.position.set(fireX + Math.cos(a) * 0.92, 0.14, fireZ + Math.sin(a) * 0.92);
        stone.scale.set(1.2, 0.65, 1.0);
        worldGroup.add(stone);
      }
      for (const lRot of [0.35, -0.55]) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.25, 6), darkTimberMat);
        log.position.set(fireX, 0.16, fireZ);
        log.rotation.set(Math.PI / 2 - 0.15, lRot, 0);
        worldGroup.add(log);
      }
      const cOuter = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.15, 6), flameOuterMat);
      cOuter.position.set(fireX, 0.68, fireZ);
      const cInner = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.78, 5), flameInnerMat);
      cInner.position.set(fireX, 0.56, fireZ);
      worldGroup.add(cOuter, cInner);

      // Zwei rustikale Sitzstämme neben dem Lagerfeuer
      for (const benchAng of [0.3, 2.2]) {
        const bx = fireX + Math.cos(benchAng) * 2.15;
        const bz = fireZ + Math.sin(benchAng) * 2.15;
        vb.timbers.push({ x: bx, y: 0.24, z: bz, sx: 1.85, sy: 0.44, sz: 0.48, ry: -benchAng + Math.PI / 2 });
        colliders.push(createBoxCollider(bx, 0.24, bz, 1.6, 0.55, 0.8));
      }
      colliders.push(createBoxCollider(fireX, 0.4, fireZ, 1.7, 1.2, 1.7));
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

      worldGroup.add(detailGroup);
      worldGroup.add(propGroup);
      lodChunks.push({ cx: b.cx, cz: b.cz, detailGroup, propGroup });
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
  const brazierBowls: InstanceTransform[] = braziers.map((b) => ({
    x: b.x,
    y: b.y + 0.35 * b.scale,
    z: b.z,
    sx: 0.9 * b.scale,
    sy: 0.7 * b.scale,
    sz: 0.9 * b.scale,
    ry: 0,
  }));
  worldGroup.add(buildInstancedMesh(new THREE.CylinderGeometry(1.0, 0.55, 1.0, 8), ironMat, brazierBowls, false, false));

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
  const boatHullInst = buildInstancedMesh(
    new THREE.BoxGeometry(1.8, 0.7, 4.4),
    woodMat,
    boats.map((b) => ({ x: b.x, y: (b.waterY ?? WATER_Y) + 0.15, z: b.z, sx: 1, sy: 1, sz: 1, ry: b.ry })),
    false,
    false
  );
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

  // Volumetrische Sonnenlicht-Strahlen (God-Rays: Thronsaal, Skyline & Waldsee, 1 Draw-Call!)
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
    { x: 0, y: 18.0, z: 1055, sx: 10.0, sy: 34.0, sz: 10.0, ry: 0, rz: -0.22, rx: 0.16 },
  ];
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
  // 9. UMLAND: GLATTE BERGHÄNGE, WÄLDER, WINDMÜHLEN & GRAS (EXAKT GEERDET!)
  // =========================================================================
  {
    const trunkInsts: InstanceTransform[] = [];
    const canopy1Insts: InstanceTransform[] = [];
    const canopy2Insts: InstanceTransform[] = [];
    const rockInsts: InstanceTransform[] = [];

    const addTree = (x: number, z: number, scale: number, seed: number) => {
      const ty = sampleTerrainMeshHeight(x, z);
      const isSpooky = z >= 510 && z <= 1285;
      const effScale = isSpooky ? scale * 1.28 : scale;
      const ry = (seed * 1.37) % (Math.PI * 2);
      const canopyCol = isSpooky ? (seed % 2 === 0 ? 0x6f847c : 0x7e948c) : 0xffffff;
      const crownCol = isSpooky ? 0x758880 : 0xffffff;
      trunkInsts.push({ x, y: ty + 2.2 * effScale, z, sx: 0.55 * effScale, sy: 4.4 * effScale, sz: 0.55 * effScale, ry });
      canopy1Insts.push({ x, y: ty + 5.0 * effScale, z, sx: 2.7 * effScale, sy: 2.2 * effScale, sz: 2.7 * effScale, ry, color: canopyCol });
      canopy2Insts.push({
        x: x + Math.cos(ry) * 0.5,
        y: ty + 6.8 * effScale,
        z: z + Math.sin(ry) * 0.5,
        sx: 2.0 * effScale,
        sy: 1.9 * effScale,
        sz: 2.0 * effScale,
        ry: ry + 1.0,
        color: crownCol,
      });
    };

    // Dichte Wälder rund um Dorf Aschenbach & entlang der kurvigen Serpentinen-Königsstraße!
    let tSeed = 1;
    for (let i = 0; i < 310; i++) {
      const z = 420 + (i / 310) * 1010;
      const roadX = getRoadCenterX(z);
      const side = i % 2 === 0 ? -1 : 1;
      const x = roadX + side * (11.5 + ((tSeed * 37) % 165));
      tSeed++;
      if (Math.hypot(x, z - VILLAGE_Z) < 42) continue;
      if (Math.hypot(x - LAKE_CX, z - LAKE_CZ) < LAKE_R + 4.5) continue;
      if (Math.abs(z - RIVER_Z) < RIVER_HALF_W + 5) continue;
      if (Math.abs(x - roadX) < 10.5) continue;
      if (z < 495 && Math.abs(x) < 42) continue;
      addTree(x, z, 0.88 + (tSeed % 5) * 0.16, tSeed);
    }

    // Wegmarkierungs-Felsen (Cairns), alte Ruinen-Säulen, schiefe Wegweiser & verlassene Karren im Düsterwald!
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

      // Verwitterte Ruinen-Säulen entlang des Gruselwalds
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
        rx: (side * 0.08),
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

    // Bäume & Felsen rund um den Waldsee & außerhalb der Ringstadt
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      if (Math.abs(a) < 0.35) continue; // Fischersteg frei lassen
      const tx = LAKE_CX + Math.cos(a) * (LAKE_R + 4.5 + (i % 3) * 2.4);
      const tz = LAKE_CZ + Math.sin(a) * (LAKE_R + 4.5 + (i % 3) * 2.4);
      addTree(tx, tz, 0.95 + (i % 3) * 0.2, 500 + i);
      const rx = LAKE_CX + Math.cos(a + 0.12) * (LAKE_R + 1.2);
      const rz = LAKE_CZ + Math.sin(a + 0.12) * (LAKE_R + 1.2);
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
    for (let i = 0; i < 90; i++) {
      const a = (i / 90) * Math.PI * 2;
      const r = 420 + (i % 5) * 24;
      const tx = Math.cos(a) * r;
      const tz = Math.sin(a) * r;
      if (Math.abs(tx) < 22 || Math.abs(tz) < 22) continue;
      addTree(tx, tz, 1.05 + (i % 4) * 0.18, 900 + i);
    }

    worldGroup.add(buildInstancedMesh(new THREE.CylinderGeometry(0.7, 1.0, 1, 6), treeTrunkMat, trunkInsts, false, true));
    worldGroup.add(buildInstancedMesh(new THREE.DodecahedronGeometry(1, 0), treeCanopyDarkMat, canopy1Insts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.DodecahedronGeometry(1, 0), treeCanopyLightMat, canopy2Insts, false, true));
    addCompactSmallPropMesh(new THREE.DodecahedronGeometry(1, 0), castleRockMat, rockInsts, false);
    if (ruinInsts.length > 0) {
      worldGroup.add(buildInstancedMesh(new THREE.CylinderGeometry(0.55, 0.65, 1, 8), castleMossyMat, ruinInsts, false, false));
    }
    if (signInsts.length > 0) {
      addCompactSmallPropMesh(new THREE.BoxGeometry(1, 1, 1), darkTimberMat, signInsts, false);
    }
    if (cartInsts.length > 0) {
      addCompactSmallPropMesh(new THREE.BoxGeometry(1, 1, 1), woodMat, cartInsts, false);
    }

    // Dichter Bodennebel-Schleier im Düsterwald (26 weiche radiale Nebel-Scheiben mit frustumCulled=true!)
    const mistCanvas = document.createElement('canvas');
    mistCanvas.width = 128;
    mistCanvas.height = 128;
    const mCtx = mistCanvas.getContext('2d')!;
    const mGrad = mCtx.createRadialGradient(64, 64, 6, 64, 64, 64);
    mGrad.addColorStop(0, 'rgba(175, 198, 218, 0.34)');
    mGrad.addColorStop(0.5, 'rgba(130, 152, 175, 0.16)');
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
    const mistGeo = new THREE.PlaneGeometry(34, 34);
    for (let m = 0; m < 26; m++) {
      const mz = 535 + (m / 25) * 740;
      const mx = getRoadCenterX(mz) + ((m % 3) - 1) * 14.0;
      const my = sampleTerrainMeshHeight(mx, mz) + 1.05;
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

  // Instanced Gras rund um Dorf Aschenbach & entlang des Serpentinen-Pfades (2 Zonen, max 700 Halme!)
  const maxGrassCount = 700;
  const grassInsts: InstanceTransform[] = [];
  for (let i = 0; i < maxGrassCount; i++) {
    const gz =
      i < 390
        ? VILLAGE_Z - 65 + ((i * 41) % 145)
        : i < 550
          ? 410 + ((i * 53) % 120)
          : 530 + ((i * 61) % 720);
    const roadX = getRoadCenterX(gz);
    const offset = i < 390 ? ((i * 73) % 160) - 80 : ((i * 97) % 140) - 70;
    const gx = i < 550 ? offset : roadX + offset;
    if (Math.abs(gx - roadX) < 7.5) continue;
    if (Math.abs(gz - RIVER_Z) < RIVER_HALF_W + 2.5) continue;
    if (Math.hypot(gx - LAKE_CX, gz - LAKE_CZ) < LAKE_R + 1.5) continue;
    const gy = sampleTerrainMeshHeight(gx, gz);
    grassInsts.push({ x: gx, y: gy + 0.32, z: gz, sx: 0.55, sy: 0.68 + (i % 3) * 0.22, sz: 0.55, ry: (i * 1.1) % Math.PI });
  }
  addCompactSmallPropMesh(
    new THREE.ConeGeometry(0.28, 1.0, 3),
    createAnimeToonMaterial({ color: 0x5c8b39, roughness: 0.9, rimColor: 0xffe49c, rimStrength: 0.24 }),
    grassInsts,
    true
  );

  // =========================================================================
  // 10. 18 VRM-SCHLÜSSEL-NPCs (DORF, MARKT, SÜDTOR, HAFEN, SCHLOSS & THRONSAAL!)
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
    clothingTintHex?: number;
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

    let loadStarted = false;
    npcData.ensureLoaded = () => {
      if (loadStarted) return;
      loadStarted = true;
      void loadVRMCharacterFromUrl(cfg.modelUrl, {
        targetHeight: cfg.targetHeight ?? 1.74,
        clothingTintHex: cfg.clothingTintHex,
        rimRole: 'npc',
      }).then((rig) => {
        if (!rig) return;
        rig.setShadowCasting(false);
        group.add(rig.wrapper);
        npcData.setShadowCasting = rig.setShadowCasting;

        if (cfg.hasHalberd) {
          const isVRM0 = rig.vrm.meta?.metaVersion === '0';
          const pole = new THREE.Group();
          pole.position.set(isVRM0 ? 0.04 : -0.04, -0.02, 0.02);
          pole.rotation.set(isVRM0 ? -Math.PI * 0.5 : Math.PI * 0.5, 0, 0);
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
          rig.attachToRightHand(pole);
        } else if (cfg.hasHammer) {
          const isVRM0 = rig.vrm.meta?.metaVersion === '0';
          const ham = new THREE.Group();
          ham.position.set(isVRM0 ? 0.04 : -0.04, -0.01, 0.02);
          ham.rotation.set(isVRM0 ? -Math.PI * 0.5 : Math.PI * 0.5, 0, 0);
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
          rig.attachToRightHand(ham);
        }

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

    worldGroup.add(group);
    npcs.push(npcData);
  };

  // --- A. START-DORF ASCHENBACH (8 PERMANENTE VRM-ANIME-BEWOHNER!) ---
  spawnNPC({
    id: 'village_elder_bram',
    name: 'Dorfältester Bram',
    role: 'Ältester von Aschenbach',
    accentColor: '#fbbf24',
    modelUrl: 'models/npc_merchant.vrm',
    x: -5.2,
    z: VILLAGE_Z + 5.5,
    baseYaw: 0.6,
    poseStyle: 'idle_relaxed',
    clothingTintHex: 0x574332,
    dialogue: [
      {
        speaker: 'Dorfältester Bram',
        role: 'Ältester von Aschenbach',
        text: 'Deine Reise beginnt heute, Kael! Folge der Alten Königsstraße nach Norden bis zur Riesenstadt Sonnenfeste — oder nutze den blauen Wegschrein [T] direkt drüben für die Schnellreise!',
      },
      {
        speaker: 'Dorfältester Bram',
        role: 'Ältester von Aschenbach',
        text: 'Am Großen Marktplatz wartet Gildenführer Aldric auf dich. Und vergiss nicht: Mit [V] kannst du dich in die Lüfte erheben und das ganze Königreich überblicken!',
      },
    ],
  });
  spawnNPC({
    id: 'village_fisher_marta',
    name: 'Fischerin Marta',
    role: 'Waldsee-Bewohnerin',
    accentColor: '#38bdf8',
    modelUrl: 'models/npc_female.vrm',
    x: LAKE_CX + LAKE_R + 3.2,
    z: LAKE_CZ + 2.8,
    baseYaw: -1.4,
    poseStyle: 'idle_relaxed',
    clothingTintHex: 0x3b5249,
    dialogue: [
      { speaker: 'Fischerin Marta', role: 'Waldsee-Bewohnerin', text: 'Hier draußen am Waldsee ist es ruhig... doch weit im Norden leuchten die Feuer des Königsschlosses über der Metropole.' },
    ],
  });
  spawnNPC({
    id: 'village_woodcutter',
    name: 'Holzfäller Jost',
    role: 'Dorfbewohner',
    accentColor: '#a3e635',
    modelUrl: 'models/npc_male.vrm',
    x: 8.2,
    z: VILLAGE_Z - 9.5,
    baseYaw: -0.7,
    poseStyle: 'arms_crossed',
    clothingTintHex: 0x4b3b2c,
    patrolPoints: [[8.2, VILLAGE_Z - 9.5], [8.2, VILLAGE_Z + 12.0]],
    dialogue: [
      { speaker: 'Holzfäller Jost', role: 'Dorfbewohner', text: 'Über die Aschenfluss-Brücke dauert der Fußmarsch zur Hauptstadt eine Weile — drück [T], wenn du schneller ankommen willst!' },
    ],
  });
  spawnNPC({
    id: 'village_baker_greta',
    name: 'Bäckerin Greta',
    role: 'Dorfbewohnerin',
    accentColor: '#fb923c',
    modelUrl: 'models/npc_female.vrm',
    x: -10.5,
    z: VILLAGE_Z - 5.2,
    baseYaw: 1.25,
    poseStyle: 'merchant_gesture',
    clothingTintHex: 0x6d4534,
    dialogue: [
      { speaker: 'Bäckerin Greta', role: 'Dorfbewohnerin', text: 'Nimm dir warmes Brot mit auf die lange Wanderung die Königsstraße hinauf, Kael!' },
    ],
  });
  spawnNPC({
    id: 'village_trader_matz',
    name: 'Dorfhändler Matz',
    role: 'Fahrender Händler am Lagerfeuer',
    accentColor: '#facc15',
    modelUrl: 'models/npc_merchant.vrm',
    x: -5.8,
    z: VILLAGE_Z + 18.2,
    baseYaw: 0.9,
    poseStyle: 'idle_relaxed',
    clothingTintHex: 0x4f4638,
    dialogue: [
      { speaker: 'Dorfhändler Matz', role: 'Fahrender Händler', text: 'Wärm dich ruhig am Lagerfeuer auf. Vor dem Südtor von Sonnenfeste wimmelt es schon von Schatten-Spähern!' },
    ],
  });
  spawnNPC({
    id: 'village_shepherd_tobi',
    name: 'Hirte Tobi',
    role: 'Dorfjunge',
    accentColor: '#4ade80',
    modelUrl: 'models/npc_male.vrm',
    x: 4.8,
    z: VILLAGE_Z + 22.0,
    baseYaw: -0.4,
    poseStyle: 'stroll',
    targetHeight: 1.68,
    clothingTintHex: 0x4b5c3e,
    patrolPoints: [[4.8, VILLAGE_Z + 22.0], [-5.2, VILLAGE_Z + 25.5], [3.5, VILLAGE_Z + 12.0]],
    dialogue: [
      { speaker: 'Hirte Tobi', role: 'Dorfjunge', text: 'Ich habe die riesigen Türme des Königsschlosses am Horizont funkeln sehen!' },
    ],
  });
  spawnNPC({
    id: 'village_herbalist_lin',
    name: 'Kräuterkundige Lin',
    role: 'Heilerin am See',
    accentColor: '#f472b6',
    modelUrl: 'models/npc_female.vrm',
    x: LAKE_CX + LAKE_R + 6.5,
    z: LAKE_CZ - 8.5,
    baseYaw: 0.4,
    poseStyle: 'stroll',
    clothingTintHex: 0x3f6250,
    patrolPoints: [[LAKE_CX + LAKE_R + 6.5, LAKE_CZ - 8.5], [LAKE_CX + LAKE_R + 7.5, LAKE_CZ + 9.0]],
    dialogue: [
      { speaker: 'Kräuterkundige Lin', role: 'Heilerin am See', text: 'Am Ufer des Waldsees wachsen heilende Kräuter im sanften Nachmittagslicht.' },
    ],
  });
  spawnNPC({
    id: 'village_watch_kuno',
    name: 'Dorfwächter Kuno',
    role: 'Wachtposten Nordpfad',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -3.2,
    z: VILLAGE_Z - 31.0,
    baseYaw: 0.25,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x5c2727,
    hasHalberd: true,
    dialogue: [
      { speaker: 'Dorfwächter Kuno', role: 'Wachtposten Nordpfad', text: 'Folge dem befestigten Pfad nach Norden zur Aschenfluss-Brücke und weiter nach Sonnenfeste.' },
    ],
  });

  // --- B. GROSSER MARKTPLATZ, GILDENVIERTEL & STADTRINGE (12 VRM-NPCs!) ---
  spawnNPC({
    id: 'quest_guide',
    name: 'Gildenführer Aldric',
    role: 'Gildenmeister',
    accentColor: '#fbbf24',
    modelUrl: 'models/npc_male.vrm',
    x: -6.8,
    z: 217.5,
    baseYaw: 0.45,
    poseStyle: 'idle_relaxed',
    targetHeight: 1.82,
    clothingTintHex: 0x991b1b,
    isQuestGiver: true,
    dialogue: [{ speaker: 'Gildenführer Aldric', role: 'Gildenmeister', text: 'Willkommen am Großen Marktplatz von Sonnenfeste, Kael!' }],
  });
  spawnNPC({
    id: 'blacksmith_torben',
    name: 'Meisterschmied Torben',
    role: 'Waffenschmied',
    accentColor: '#f97316',
    modelUrl: 'models/npc_merchant.vrm',
    x: 18.8,
    z: 222.0,
    baseYaw: -1.45,
    poseStyle: 'blacksmith_work',
    targetHeight: 1.83,
    clothingTintHex: 0x451a03,
    hasHammer: true,
    dialogue: [
      { speaker: 'Meisterschmied Torben', role: 'Waffenschmied', text: 'Die Glut brennt heiß! Schließ Kapitel 2 ab, dann schmiede ich dir eine echte Schattenstahl-Klinge!' },
    ],
  });
  spawnNPC({
    id: 'merch_spice',
    name: 'Gewürzhändler Oskar',
    role: 'Marktstand',
    accentColor: '#f59e0b',
    modelUrl: 'models/npc_merchant.vrm',
    x: -11.5,
    z: 207.8,
    baseYaw: 0.65,
    poseStyle: 'merchant_gesture',
    clothingTintHex: 0x92400e,
    dialogue: [{ speaker: 'Gewürzhändler Oskar', role: 'Marktstand', text: 'Frische Waren aus allen 5 Ringen der Metropole!' }],
  });
  spawnNPC({
    id: 'merch_silk',
    name: 'Seidenhändlerin Mira',
    role: 'Marktstand',
    accentColor: '#f472b6',
    modelUrl: 'models/npc_female.vrm',
    x: 11.5,
    z: 207.8,
    baseYaw: -0.65,
    poseStyle: 'merchant_gesture',
    clothingTintHex: 0x9d174d,
    dialogue: [{ speaker: 'Seidenhändlerin Mira', role: 'Marktstand', text: 'Schau dir das gigantische Königsschloss da oben an — der Thronsaal steht heute offen!' }],
  });
  spawnNPC({
    id: 'cit_market_stroll',
    name: 'Bürgerin Elena',
    role: 'Stadtbewohnerin',
    accentColor: '#38bdf8',
    modelUrl: 'models/npc_female.vrm',
    x: -6.0,
    z: 226.0,
    baseYaw: 0,
    poseStyle: 'stroll',
    clothingTintHex: 0x0f766e,
    patrolPoints: [[-6.0, 226.0], [-6.0, 202.0], [6.0, 202.0], [6.0, 226.0]],
    dialogue: [{ speaker: 'Bürgerin Elena', role: 'Stadtbewohnerin', text: 'Die Straßen sind so belebt heute! Überall strömen Bürger über die offenen Kanalbrücken.' }],
  });
  spawnNPC({
    id: 'guard_market',
    name: 'Marktwache Dieter',
    role: 'Stadtwache',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 8.5,
    z: 199.0,
    baseYaw: -0.4,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x7f1d1d,
    hasHalberd: true,
    dialogue: [{ speaker: 'Marktwache Dieter', role: 'Stadtwache', text: 'Nördlich hinter der Kanalbrücke liegt das Adelsviertel und die große Königsbrücke zum Schloss.' }],
  });
  spawnNPC({
    id: 'merch_armor_klara',
    name: 'Rüstungshändlerin Klara',
    role: 'Marktstand',
    accentColor: '#fb7185',
    modelUrl: 'models/npc_female.vrm',
    x: -10.5,
    z: 228.5,
    baseYaw: 0.9,
    poseStyle: 'merchant_gesture',
    clothingTintHex: 0x581c87,
    dialogue: [{ speaker: 'Rüstungshändlerin Klara', role: 'Marktstand', text: 'Feuergehärteter Stahl hält selbst Schattenklingen stand!' }],
  });
  spawnNPC({
    id: 'cit_ring1_noble',
    name: 'Edelfrau Vivien',
    role: 'Adelsviertel',
    accentColor: '#c084fc',
    modelUrl: 'models/npc_female.vrm',
    x: -18.0,
    z: 158.0,
    baseYaw: 1.5,
    poseStyle: 'stroll',
    clothingTintHex: 0x6b21a8,
    patrolPoints: [[-18.0, 158.0], [18.0, 158.0]],
    dialogue: [{ speaker: 'Edelfrau Vivien', role: 'Adelsviertel', text: 'Im Adelsviertel vor den Königsbrücken herrscht festlicher Glanz.' }],
  });
  spawnNPC({
    id: 'cit_ring2_scholar',
    name: 'Chronist Aurel',
    role: 'Gelehrter',
    accentColor: '#60a5fa',
    modelUrl: 'models/npc_merchant.vrm',
    x: 5.5,
    z: 232.0,
    baseYaw: -0.8,
    poseStyle: 'arms_crossed',
    clothingTintHex: 0x1e3a8a,
    dialogue: [{ speaker: 'Chronist Aurel', role: 'Gelehrter', text: 'Jede Welle deiner Schattenkraft stammt aus einer vergessenen Dynastie.' }],
  });
  spawnNPC({
    id: 'cit_ring3_carpenter',
    name: 'Zimmermann Hannes',
    role: 'Handwerker',
    accentColor: '#d97706',
    modelUrl: 'models/npc_male.vrm',
    x: -24.0,
    z: 266.0,
    baseYaw: 1.2,
    poseStyle: 'stroll',
    clothingTintHex: 0x78350f,
    patrolPoints: [[-24.0, 266.0], [24.0, 266.0]],
    dialogue: [{ speaker: 'Zimmermann Hannes', role: 'Handwerker', text: 'Alle Fachwerkhäuser zwischen dem ersten und zweiten Kanal werden ständig gepflegt.' }],
  });
  spawnNPC({
    id: 'cit_ring3_florist',
    name: 'Blumenhändlerin Ida',
    role: 'Marktstand',
    accentColor: '#34d399',
    modelUrl: 'models/npc_female.vrm',
    x: 10.5,
    z: 229.0,
    baseYaw: -0.7,
    poseStyle: 'idle_relaxed',
    clothingTintHex: 0x065f46,
    dialogue: [{ speaker: 'Blumenhändlerin Ida', role: 'Marktstand', text: 'Frische Sonnenblumen direkt vor dem Brunnenplatz!' }],
  });
  spawnNPC({
    id: 'cit_ring4_courier',
    name: 'Eilbote Jonas',
    role: 'Bote der Unterstadt',
    accentColor: '#fbbf24',
    modelUrl: 'models/npc_male.vrm',
    x: -4.2,
    z: 325.0,
    baseYaw: Math.PI,
    poseStyle: 'stroll',
    clothingTintHex: 0x334155,
    patrolPoints: [[-4.2, 325.0], [-4.2, 265.0]],
    dialogue: [{ speaker: 'Eilbote Jonas', role: 'Bote der Unterstadt', text: 'Alle großen Stadttore stehen offen — freie Durchfahrt bis zum Schloss!' }],
  });

  // --- C. ÄUSSERES SÜDTOR, BRÜCKEN & HAFENSTEG (6 VRM-NPCs!) ---
  spawnNPC({
    id: 'guard_captain_henrik',
    name: 'Hauptmann Henrik',
    role: 'Kommandant am Südtor',
    accentColor: '#ef4444',
    modelUrl: 'models/npc_male.vrm',
    x: 7.5,
    z: 372.0,
    baseYaw: Math.PI - 0.3,
    poseStyle: 'guard_ready',
    targetHeight: 1.85,
    clothingTintHex: 0x7f1d1d,
    hasHalberd: true,
    dialogue: [{ speaker: 'Hauptmann Henrik', role: 'Kommandant am Südtor', text: 'Halte die Augen offen, Ritter! Draußen vor der äußeren Festungsmauer treiben sich Schatten-Späher herum.' }],
  });
  spawnNPC({
    id: 'guard_south_west',
    name: 'Torwache Konrad',
    role: 'Stadtwache',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -7.5,
    z: 372.0,
    baseYaw: Math.PI + 0.3,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x7f1d1d,
    hasHalberd: true,
    dialogue: [{ speaker: 'Torwache Konrad', role: 'Stadtwache', text: 'Willkommen in Sonnenfeste! Direkt vor dem offenen Tor steht der blaue Schnellreise-Wegschrein.' }],
  });
  spawnNPC({
    id: 'harbor_master_finn',
    name: 'Hafenmeister Finn',
    role: 'Hafenmeister am Kanal',
    accentColor: '#38bdf8',
    modelUrl: 'models/npc_merchant.vrm',
    x: Math.cos(harborClueAngle) * (CANAL1_OUTER_R + 3.8),
    z: Math.sin(harborClueAngle) * (CANAL1_OUTER_R + 3.8),
    baseYaw: harborClueAngle + Math.PI,
    poseStyle: 'arms_crossed',
    clothingTintHex: 0x1e3a5f,
    dialogue: [{ speaker: 'Hafenmeister Finn', role: 'Hafenmeister', text: 'Draußen auf dem Holzsteg glitzern unheimliche violette Schatten-Kristalle!' }],
  });
  spawnNPC({
    id: 'guard_north_gate',
    name: 'Nordtor-Wache Bodo',
    role: 'Stadtwache',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 7.5,
    z: -372.0,
    baseYaw: 0.25,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x7f1d1d,
    hasHalberd: true,
    dialogue: [{ speaker: 'Nordtor-Wache Bodo', role: 'Stadtwache', text: 'Das Nordtor liegt genau vor dem großen Souverän-Bergfried des Feuer-Schlosses!' }],
  });
  spawnNPC({
    id: 'guard_east_bridge',
    name: 'Brückenwache Kaspar',
    role: 'Brückengarde',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 146.0,
    z: 5.5,
    baseYaw: Math.PI * 0.5,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x881337,
    hasHalberd: true,
    dialogue: [{ speaker: 'Brückenwache Kaspar', role: 'Brückengarde', text: 'Die östliche Königsbrücke führt direkt hinauf in den Äußeren Burghof.' }],
  });
  spawnNPC({
    id: 'cit_canal_walker',
    name: 'Spaziergängerin Nora',
    role: 'Stadtbewohnerin',
    accentColor: '#38bdf8',
    modelUrl: 'models/npc_female.vrm',
    x: 4.5,
    z: 196.0,
    baseYaw: Math.PI,
    poseStyle: 'stroll',
    clothingTintHex: 0x0e7490,
    patrolPoints: [[4.5, 198.0], [4.5, 162.0]],
    dialogue: [{ speaker: 'Spaziergängerin Nora', role: 'Stadtbewohnerin', text: 'Der Blick von den Kanalbrücken auf die Boote und Türme ist unvergleichlich.' }],
  });

  // --- D. KÖNIGLICHES FEUERSCHLOSS & BEGEHBARER THRONSAAL (10 VRM-NPCs!) ---
  spawnNPC({
    id: 'guard_castle_s1',
    name: 'Königsgardist Bram',
    role: 'Königsgarde',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -13.2,
    z: 99.0,
    baseYaw: 0.15,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x881337,
    hasHalberd: true,
    dialogue: [{ speaker: 'Königsgardist Bram', role: 'Königsgarde', text: 'Steig die Große Treppe direkt hinauf! Das Hauptportal der Großen Thronhalle steht weit offen.' }],
  });
  spawnNPC({
    id: 'guard_castle_s2',
    name: 'Königsgardist Erik',
    role: 'Königsgarde',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 13.2,
    z: 99.0,
    baseYaw: -0.15,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x881337,
    hasHalberd: true,
    dialogue: [{ speaker: 'Königsgardist Erik', role: 'Königsgarde', text: 'Sei gewarnt: Auf dem Vorplatz der Thronhalle lauert Schatten-Kommandant Vael!' }],
  });
  spawnNPC({
    id: 'king_ignis',
    name: 'König Ignis IV.',
    role: 'Herrscher der Feuer-Dynastie',
    accentColor: '#f59e0b',
    modelUrl: 'models/npc_male.vrm',
    x: -5.5,
    z: -24.0,
    baseYaw: 0.2,
    poseStyle: 'royal_poise',
    targetHeight: 1.86,
    clothingTintHex: 0x7c1118,
    dialogue: [
      {
        speaker: 'König Ignis IV.',
        role: 'Herrscher der Feuer-Dynastie',
        text: 'Willkommen in der Großen Thronhalle der Feuer-Dynastie, junger Schattenritter! Seit tausend Jahren wachen unsere Flammen über alle fünf Ringe von Sonnenfeste.',
      },
      {
        speaker: 'König Ignis IV.',
        role: 'Herrscher der Feuer-Dynastie',
        text: 'Bezwinge Schatten-Kommandant Vael auf dem Palast-Vorplatz und sichere den Frieden unseres Reiches!',
      },
    ],
  });
  spawnNPC({
    id: 'priestess_lyra',
    name: 'Hohepriesterin Lyra',
    role: 'Hüterin der Ewigen Flamme',
    accentColor: '#fda4af',
    modelUrl: 'models/npc_priestess.vrm',
    x: 5.5,
    z: -24.0,
    baseYaw: -0.2,
    poseStyle: 'priestess_serene',
    targetHeight: 1.72,
    clothingTintHex: 0xfff1f2,
    dialogue: [
      {
        speaker: 'Hohepriesterin Lyra',
        role: 'Hüterin der Ewigen Flamme',
        text: 'Möge das Licht der Buntglas-Rosette deine Klinge segnen. Selbst im Schatten ruht die Kraft, das Königreich zu bewahren.',
      },
    ],
  });
  spawnNPC({
    id: 'throne_guard_w',
    name: 'Thronwache Gregor',
    role: 'Leibgarde',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -11.5,
    z: -20.0,
    baseYaw: 0.5,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x881337,
    hasHalberd: true,
    dialogue: [{ speaker: 'Thronwache Gregor', role: 'Leibgarde', text: 'Du stehst im Allerheiligsten des Königsschlosses. Zeig dem König gebührenden Respekt!' }],
  });
  spawnNPC({
    id: 'throne_guard_e',
    name: 'Thronwache Lukas',
    role: 'Leibgarde',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 11.5,
    z: -20.0,
    baseYaw: -0.5,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x881337,
    hasHalberd: true,
    dialogue: [{ speaker: 'Thronwache Lukas', role: 'Leibgarde', text: 'Die Säulen dieser Großen Halle tragen die Krone des Feuerkönigreichs seit einem Jahrtausend.' }],
  });
  spawnNPC({
    id: 'castle_courtier_selene',
    name: 'Hofdame Selene',
    role: 'Königlicher Hof',
    accentColor: '#f472b6',
    modelUrl: 'models/npc_female.vrm',
    x: -9.0,
    z: 8.0,
    baseYaw: 0.1,
    poseStyle: 'stroll',
    clothingTintHex: 0x86198f,
    patrolPoints: [[-9.0, 8.0], [-9.0, 26.0]],
    dialogue: [{ speaker: 'Hofdame Selene', role: 'Königlicher Hof', text: 'Goldene Sonnenstrahlen fluten durch die hohen Buntglasfenster der Thronhalle.' }],
  });
  spawnNPC({
    id: 'castle_knight_roderic',
    name: 'Palastritter Roderic',
    role: 'Orden der Flamme',
    accentColor: '#ef4444',
    modelUrl: 'models/npc_male.vrm',
    x: 9.0,
    z: 24.0,
    baseYaw: -0.45,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x7f1d1d,
    hasHalberd: true,
    dialogue: [{ speaker: 'Palastritter Roderic', role: 'Orden der Flamme', text: 'Nur ein wahrer Ritter bezwingt die Stufen zur oberen Zitadelle.' }],
  });
  spawnNPC({
    id: 'castle_guard_courtyard_w',
    name: 'Burghof-Wache Timo',
    role: 'Königsgarde',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -9.5,
    z: 102.5,
    baseYaw: 0.35,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x881337,
    hasHalberd: true,
    dialogue: [{ speaker: 'Burghof-Wache Timo', role: 'Königsgarde', text: 'Die Königsbrücke verbindet die innere Metropole direkt mit diesem Burghof.' }],
  });
  spawnNPC({
    id: 'castle_scribe_otto',
    name: 'Hofgelehrter Otto',
    role: 'Königlicher Chronist',
    accentColor: '#fbbf24',
    modelUrl: 'models/npc_merchant.vrm',
    x: 8.8,
    z: -4.0,
    baseYaw: -0.5,
    poseStyle: 'arms_crossed',
    clothingTintHex: 0x4338ca,
    dialogue: [{ speaker: 'Hofgelehrter Otto', role: 'Königlicher Chronist', text: 'Deine Taten am Hafensteg und am Südtor werden bereits in den Annalen verzeichnet.' }],
  });


  // =========================================================================
  // 12. GEGNER-SPAWNS (KAPITEL 2: SPÄHER VOR DEM SÜDTOR · KAPITEL 3: SCHLOSS-BOSS VAEL)
  // =========================================================================
  const scoutCoords: [number, number, string][] = [
    [-16, 434, 'Schatten-Späher'],
    [18, 438, 'Schatten-Späher'],
    [-26, 456, 'Schatten-Wächter'],
    [24, 460, 'Schatten-Späher'],
    [0, 470, 'Schatten-Anführer'],
    [-14, 482, 'Schatten-Wächter'],
    [16, 484, 'Schatten-Späher'],
  ];
  for (const [ex, ez, ename] of scoutCoords) {
    enemySpawns.push({ position: new THREE.Vector3(ex, 0, ez), patrolRadius: 7.5, name: ename, zone: 'scouts' });
  }

  // Prolog-Hinterhalte im Düsterwald (3 Gruppen, 8 echte VRM-Anime-Banditen!)
  const banditSpecs: [number, number, string][] = [
    // Hinterhalt 1 (nach Schluchtspalt, z ≈ 1092)
    [-3.8, 1094, 'Waldbandit'],
    [4.4, 1089, 'Banditen-Plünderer'],
    // Hinterhalt 2 (nach Barrikade, z ≈ 924)
    [-5.0, 926, 'Düsterwald-Wegelagerer'],
    [4.6, 922, 'Banditen-Klingenläufer'],
    [0.2, 916, 'Räuber-Rädelsführer'],
    // Hinterhalt 3 (im nördlichen Gruselwald vor der Stadt, z ≈ 665)
    [-5.5, 668, 'Finsterwald-Bandit'],
    [5.2, 664, 'Banditen-Scharfrichter'],
    [0.0, 656, 'Banditen-Hauptmann'],
  ];
  for (const [offX, bz, bname] of banditSpecs) {
    const bx = getRoadCenterX(bz) + offX;
    const by = sampleTerrainMeshHeight(bx, bz);
    enemySpawns.push({ position: new THREE.Vector3(bx, by, bz), patrolRadius: 6.5, name: bname, zone: 'bandits' });
  }

  // Kapitel 3: Königlicher Palast-Vorplatz vor dem offenen Thronsaal-Portal (y = 20.0m, z = 54..66)!
  enemySpawns.push(
    { position: new THREE.Vector3(-12, CASTLE_TIER2_Y, 63), patrolRadius: 4.5, name: 'Zitadellen-Schattenwächter', zone: 'citadel' },
    { position: new THREE.Vector3(12, CASTLE_TIER2_Y, 63), patrolRadius: 4.5, name: 'Zitadellen-Schattenwächter', zone: 'citadel' },
    { position: new THREE.Vector3(0, CASTLE_TIER2_Y, 56), patrolRadius: 5.5, name: 'Schatten-Kommandant Vael', zone: 'citadel', isBoss: true }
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
    // 5. Aschenfluss (außer erhaltene Nord/Süd-Brückenköpfe entlang der Straße — Mitte eingestürzt!)
    if (Math.abs(z - RIVER_Z) < RIVER_HALF_W) {
      const dxR = x - riverBridgeX;
      const dzR = z - RIVER_Z;
      const cosB = Math.cos(riverBridgeYaw);
      const sinB = Math.sin(riverBridgeYaw);
      const localX = dxR * cosB - dzR * sinB;
      const localZ = dxR * sinB + dzR * cosB;
      if (Math.abs(localX) > 6.2 || Math.abs(localZ) < 6.4) return true;
    }
    // 6. Waldsee von Aschenbach (außer Holzsteg)
    if (Math.hypot(x - LAKE_CX, z - LAKE_CZ) < LAKE_R - 0.5) {
      if (x > LAKE_CX + LAKE_R - 8.0 && Math.abs(z - LAKE_CZ) < 1.9) return false;
      return true;
    }
    return false;
  };

  const isInsideKaelHut = (x: number, z: number): boolean => {
    return x >= -4.4 && x <= 4.4 && z >= VILLAGE_Z + 24.0 && z <= VILLAGE_Z + 32.0;
  };

  const getSurfaceType = (x: number, z: number): SurfaceType => {
    if (isInsideKaelHut(x, z)) return 'wood';
    if (x > LAKE_CX + LAKE_R - 8.5 && x < LAKE_CX + LAKE_R + 3.5 && Math.abs(z - LAKE_CZ) < 2.3) return 'wood';
    const r = Math.hypot(x, z);
    if (r <= OUTER_WALL_R + 12) return 'stone';
    if (Math.abs(z - RIVER_Z) < 15.0 && Math.abs(x - riverBridgeX) < 10.0) return 'stone';
    if (z > 400 && z < 1385 && Math.abs(x - getRoadCenterX(z)) < 6.2) return 'earth';
    return 'grass';
  };

  const getRegionName = (x: number, z: number): string => {
    if (isInsideKaelHut(x, z)) return 'Kaels Elternhütte · Dorf Aschenbach';
    if (Math.hypot(x - LAKE_CX, z - LAKE_CZ) < LAKE_R + 18) return 'Waldsee von Aschenbach';
    if (Math.hypot(x, z - VILLAGE_Z) < 78) return 'Dorf Aschenbach';
    if (Math.abs(z - RIVER_Z) < 42) return 'Eingestürzte Aschenfluss-Brücke';
    if (z > 495) {
      return getRoadElevation(z) > 4.2 ? 'Düsterwald · Serpentinen-Pass' : 'Düsterwald · Alte Königsstraße';
    }
    const r = Math.hypot(x, z);
    if (Math.abs(x) <= 26 && z >= -44 && z <= 46) return 'Großer Thronsaal · Königsschloss';
    if (r <= 76) return 'Königliches Feuerschloss · Palasthof';
    if (r <= 112) return 'Königliches Feuerschloss · Äußerer Burghof';
    if (r <= 180) return 'Sonnenfeste · Ring I (Adelsviertel)';
    if (Math.hypot(x, z - 218) < 42) return 'Sonnenfeste · Großer Marktplatz';
    if (r <= 242) return 'Sonnenfeste · Ring II (Gilden- & Marktviertel)';
    if (r <= 292) return 'Sonnenfeste · Ring III (Handwerkerviertel)';
    if (r <= 346) return 'Sonnenfeste · Ring IV (Unterstadt)';
    if (r <= 388) return 'Sonnenfeste · Ring V (Äußere Festungsmauer)';
    return 'Mühlenfelder vor dem Südtor';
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

    const px = playerPos ? playerPos.x : 0;
    const pz = playerPos ? playerPos.z : VILLAGE_Z;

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

    const inForestArea = pz > 440;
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

    // 2C. Gruselwald-Bodennebel (<= 60m)
    if (inForestArea) {
      for (const w of fogWisps) {
        const dist = Math.hypot(px - w.baseX, pz - w.baseZ);
        w.mesh.visible = currentQuality !== 'low' && dist < 60;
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
      obj.frustumCulled = true;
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
