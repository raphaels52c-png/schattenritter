import * as THREE from 'three';
import {
  createAnimeFaceTexture,
  createAnimeToonMaterial,
  createCanalWaterMaterial,
  createClothingTexture,
  createGodRayMaterial,
  createRoseWindowTexture,
  createWorldTextures,
} from './animeShaders';
import {
  createOrganicAnimeHeadGeometry,
  createSculptedAnimeArmGeometry,
  createSculptedAnimeHairGeometry,
  createSculptedAnimeLegBootGeometry,
  createSculptedAnimeTorsoGeometry,
  createSculptedProfileGeometry,
  loadVRMCharacterFromUrl,
  type VRMCharacterRig,
} from './characterSystem';
import type {
  BannerRef,
  BoxCollider,
  BridgeZone,
  EnemySpawnPoint,
  FastTravelPoint,
  GraphicsQuality,
  HeightZone,
  NPCData,
  NPCDialogueLine,
  NPCPoseStyle,
  WorldData,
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

interface CrowdAgent {
  waypoints: [number, number][];
  wpIdx: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  waitTimer: number;
  maxWait: number;
  phase: number;
  scale: number;
  gender: 'male' | 'female';
  hairStyle: 'short' | 'long';
  boundVrmSlot: number;
  tunicColor: number;
  pantsColor: number;
  hairColor: number;
  skinColor: number;
  stride: number;
  isMoving: boolean;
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

  const playerSpawn = new THREE.Vector3(0, 0, VILLAGE_Z + 14.0);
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
  const stainedGlassMat = new THREE.MeshBasicMaterial({ map: stainedGlassTex, side: THREE.DoubleSide });
  const carpetMat = createAnimeToonMaterial({ map: carpetTex, roughness: 0.9, rimStrength: 0.14 });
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
    clothPivot.position.set(0, -0.05, normalZ * 0.42);
    const cloth = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.08), bannerMat);
    cloth.position.y = -h / 2;
    clothPivot.add(cloth);
    holder.add(clothPivot);
    worldGroup.add(holder);
    banners.push({ mesh: clothPivot, normalZ, phase: x * 0.13 + z * 0.17 });
  };

  // =========================================================================
  // 1. TERRAIN (STADT-EBENE + HÜGELIGES UMLAND), KANÄLE, WALDSEE & KURVIGE STRASSE
  // =========================================================================
  const cityGroundMesh = new THREE.Mesh(new THREE.PlaneGeometry(1240, 1080), grassMat);
  cityGroundMesh.name = 'CityGround';
  cityGroundMesh.rotation.x = -Math.PI / 2;
  cityGroundMesh.position.set(0, 0, -20);
  cityGroundMesh.receiveShadow = true;
  worldGroup.add(cityGroundMesh);
  walkableMeshes.push(cityGroundMesh);

  // Unterteiltes Umland-Terrain (z = 480..1560) mit echten Hügeln, Wäldern & Serpentinen-Pass!
  const countryGeo = new THREE.PlaneGeometry(760, 1080, 72, 108);
  countryGeo.rotateX(-Math.PI / 2);
  const cPosAttr = countryGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < cPosAttr.count; i++) {
    const wx = cPosAttr.getX(i);
    const wz = cPosAttr.getZ(i) + 1020;
    let wy = getCountrysideHeight(wx, wz);
    if (Math.abs(wz - RIVER_Z) < RIVER_HALF_W - 0.5) {
      wy = -0.58; // Flussbett vertieft, damit kein Gras durch die Wasserfläche sticht
    } else if (Math.hypot(wx - LAKE_CX, wz - LAKE_CZ) < LAKE_R - 1.2) {
      wy = -0.65; // Seebett am Waldsee
    }
    cPosAttr.setY(i, wy);
  }
  countryGeo.computeVertexNormals();
  const countryGroundMesh = new THREE.Mesh(countryGeo, grassMat);
  countryGroundMesh.name = 'CountryGround';
  countryGroundMesh.position.set(0, 0, 1020);
  countryGroundMesh.receiveShadow = true;
  worldGroup.add(countryGroundMesh);
  walkableMeshes.push(countryGroundMesh);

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
  addCityRingDisc(MOAT_OUTER_R, CANAL1_INNER_R, 64);      // Ring 1
  addCityRingDisc(CANAL1_OUTER_R, CANAL2_INNER_R, 72);    // Ring 2 & 3
  addCityRingDisc(CANAL2_OUTER_R, OUTER_WALL_R + 2.5, 84); // Ring 4 & 5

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

  // Geschwungene, kurvige Landstraße (Alte Königsstraße) über Bergpass & durch Wälder (1 Draw-Call!)
  {
    const rPos: number[] = [];
    const rUvs: number[] = [];
    const rIdx: number[] = [];
    const rSteps = 96;
    const roadStartZ = 400;
    const roadEndZ = 1385;
    const halfW = 5.4;

    for (let i = 0; i <= rSteps; i++) {
      const z = THREE.MathUtils.lerp(roadStartZ, roadEndZ, i / rSteps);
      const cx = getRoadCenterX(z);
      const cy = Math.max(0, getRoadElevation(z)) + 0.065;
      const slopeX = (getRoadCenterX(z + 2) - getRoadCenterX(z - 2)) / 4;
      const invLen = 1 / Math.hypot(slopeX, 1);
      // Normale senkrecht zur Tangente (slopeX, 1) -> (1, -slopeX) * invLen
      const nx = invLen * halfW;
      const nz = -slopeX * invLen * halfW;

      rPos.push(cx - nx, cy, z - nz);
      rPos.push(cx + nx, cy, z + nz);
      const vCoord = (z - roadStartZ) / 9.0;
      rUvs.push(0, vCoord, 1, vCoord);

      if (i < rSteps) {
        const zNext = THREE.MathUtils.lerp(roadStartZ, roadEndZ, (i + 1) / rSteps);
        const zMid = 0.5 * (z + zNext);
        if (Math.abs(zMid - RIVER_Z) > RIVER_HALF_W + 0.5) {
          const a = i * 2;
          rIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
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
    worldGroup.add(countryRoadMesh);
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

    // 2A. Massiver stufiger Festungsfelsen (Tier 1: r = 112m, y = 10.5m)
    const rockBase = new THREE.Mesh(new THREE.CylinderGeometry(107, CASTLE_ROCK_R + 4, CASTLE_TIER1_Y + 2.5, 36), castleRockMat);
    rockBase.position.y = CASTLE_TIER1_Y / 2 - 1.25;
    rockBase.receiveShadow = true;
    worldGroup.add(rockBase);

    const baileyDeck = new THREE.Mesh(new THREE.CircleGeometry(106.5, 36), royalFloorMat);
    baileyDeck.rotation.x = -Math.PI / 2;
    baileyDeck.position.y = CASTLE_TIER1_Y;
    baileyDeck.receiveShadow = true;
    worldGroup.add(baileyDeck);
    walkableMeshes.push(baileyDeck);

    // Tier 2: Königliches Palast-Plateau (r = 76m, y = 20.0m, polierter Reflex-Marmor im Thronsaal!)
    const tier2Base = new THREE.Mesh(new THREE.CylinderGeometry(75, 79, CASTLE_TIER2_Y - CASTLE_TIER1_Y, 32), castleWallMat);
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

    // HeightZones für Schloss-Plateaus & Große Treppe
    heightZones.push({
      minX: -112,
      maxX: 112,
      minZ: -112,
      maxZ: 112,
      getHeight: (x, z) => {
        const r = Math.hypot(x, z);
        // Thron-Podest im begehbaren Thronsaal (z = -28..-40, x ∈ [-12, 12], steigt auf 22.4m!)
        if (Math.abs(x) <= 12.2 && z >= -40.5 && z <= -27.5) {
          const t = THREE.MathUtils.clamp((-27.5 - z) / 5.5, 0, 1);
          return CASTLE_TIER2_Y + t * 2.4;
        }
        if (r <= 75.2) return CASTLE_TIER2_Y;
        // Große Zeremonien-Treppe im Süden (x ∈ [-11, 11], z = 92 -> 73)
        if (Math.abs(x) <= 11.5 && z >= 73.0 && z <= 93.0) {
          const t = THREE.MathUtils.clamp((93.0 - z) / 20.0, 0, 1);
          return CASTLE_TIER1_Y + t * (CASTLE_TIER2_Y - CASTLE_TIER1_Y);
        }
        if (r <= 107.0) return CASTLE_TIER1_Y;
        return WATER_Y;
      },
    });

    // 2B. Äußere Schloss-Ringmauer (r = 104m) mit 4 offenen Riesen-Portalen & 12 Bastionstürmen
    const castleWallSegs = 36;
    for (let i = 0; i < castleWallSegs; i++) {
      const a0 = (i / castleWallSegs) * Math.PI * 2;
      const a1 = ((i + 1) / castleWallSegs) * Math.PI * 2;
      const midA = (a0 + a1) / 2;
      const mx = Math.cos(midA) * 103.5;
      const mz = Math.sin(midA) * 103.5;

      // 4 monumentale Portal-Öffnungen bei N/S/E/W komplett frei lassen!
      if (Math.abs(mx) < 11.5 || Math.abs(mz) < 11.5) continue;

      const segLen = 2 * 103.5 * Math.sin(Math.PI / castleWallSegs) + 1.4;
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

    // 4 Monumentale Zwillings-Portal-Türme am äußeren Burghof (Offene Durchfahrt 18m breit!)
    for (const [gx, gz, rotY] of [
      [0, 103.5, 0],
      [0, -103.5, Math.PI],
      [103.5, 0, Math.PI / 2],
      [-103.5, 0, -Math.PI / 2],
    ] as [number, number, number][]) {
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      for (const side of [-1, 1]) {
        const tx = gx + cosR * side * 12.0;
        const tz = gz - sinR * side * 12.0;
        castleStoneInsts.push({ x: tx, y: CASTLE_TIER1_Y + 15.0, z: tz, sx: 9.2, sy: 30.0, sz: 9.2, ry: rotY });
        castleRoofInsts.push({ x: tx, y: CASTLE_TIER1_Y + 36.0, z: tz, sx: 11.6, sy: 13.0, sz: 11.6, ry: rotY + Math.PI / 4 });
        castleGoldInsts.push({ x: tx, y: CASTLE_TIER1_Y + 43.2, z: tz, sx: 0.55, sy: 5.0, sz: 0.55, ry: rotY });
        braziers.push({ x: tx, y: CASTLE_TIER1_Y + 30.8, z: tz, scale: 2.1, phase: tx * 0.1 });
        colliders.push(createBoxCollider(tx, CASTLE_TIER1_Y + 15.0, tz, 9.6, 30.0, 9.6));
      }
      // Hoher Torbogen-Sturz (Durchfahrtshöhe 15m -> völlig frei begehbar!)
      castleTrimInsts.push({ x: gx, y: CASTLE_TIER1_Y + 18.0, z: gz, sx: 24.0, sy: 4.5, sz: 6.2, ry: rotY });
      if (gz > 50) {
        addCastleBanner(gx - 12.0, CASTLE_TIER1_Y + 19.5, gz + 4.7, 3.2, 10.5, 1, 0);
        addCastleBanner(gx + 12.0, CASTLE_TIER1_Y + 19.5, gz + 4.7, 3.2, 10.5, 1, 0);
      }
    }

    // 2C. Große Zeremonien-Treppe zum Palast-Plateau (z = 93 -> 73, y = 10.5 -> 20.0m)
    const stairSteps = 22;
    for (let s = 0; s < stairSteps; s++) {
      const t = (s + 0.5) / stairSteps;
      const sy = CASTLE_TIER1_Y + t * (CASTLE_TIER2_Y - CASTLE_TIER1_Y);
      const sz = 93.0 - t * 20.0;
      castleTrimInsts.push({ x: 0, y: sy - 0.35, z: sz, sx: 22.0, sy: 0.72, sz: 1.15, ry: 0 });
    }
    for (const side of [-11.8, 11.8]) {
      castleStoneInsts.push({ x: side, y: (CASTLE_TIER1_Y + CASTLE_TIER2_Y) / 2 + 1.2, z: 83.0, sx: 2.0, sy: 12.0, sz: 21.0, ry: 0 });
      colliders.push(createBoxCollider(side, CASTLE_TIER1_Y + 6.0, 83.0, 2.2, 14.0, 21.0));
      braziers.push({ x: side, y: CASTLE_TIER1_Y + 3.2, z: 92.8, scale: 1.4, phase: side });
      braziers.push({ x: side, y: CASTLE_TIER2_Y + 1.5, z: 73.5, scale: 1.5, phase: side + 2 });
    }

    // 2D. BEGEHBARER PALAST-KOMPLEX: GROSSE HALLE & THRONSAAL (52m × 90m, INNEN 100% BEGEHBAR!)
    // Innenraum: x ∈ [-24, +24], z ∈ [-42, +45], Boden y = 20.0m, Gewölbedecke y = 44.0m
    const hallFloorY = CASTLE_TIER2_Y;
    const hallH = 24.0;
    const hallMidY = hallFloorY + hallH / 2;

    // West- & Ost-Außenwände (Hohl gebaut -> Innenraum völlig frei!)
    castleStoneInsts.push({ x: -26.0, y: hallMidY, z: 1.0, sx: 3.2, sy: hallH, sz: 90.0, ry: 0 });
    castleStoneInsts.push({ x: 26.0, y: hallMidY, z: 1.0, sx: 3.2, sy: hallH, sz: 90.0, ry: 0 });
    colliders.push(createBoxCollider(-26.0, hallMidY, 1.0, 3.4, hallH, 90.0));
    colliders.push(createBoxCollider(26.0, hallMidY, 1.0, 3.4, hallH, 90.0));

    // Nord-Apsis-Wand hinter dem Königsthron (z = -44)
    castleStoneInsts.push({ x: 0, y: hallMidY, z: -44.0, sx: 55.0, sy: hallH, sz: 3.4, ry: 0 });
    colliders.push(createBoxCollider(0, hallMidY, -44.0, 55.0, hallH, 3.4));

    // Süd-Portal-Fassade (z = +46): Links & Rechts solide, MITTE x ∈ [-9, +9] KOMPLETT OFFEN & BEGEHBAR!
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
    // 1. 82m langer königlicher Prachtteppich (Rot-Gold) vom offenen Portal bis zum Thronpodest!
    const royalCarpet = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 76.0), carpetMat);
    royalCarpet.rotation.x = -Math.PI / 2;
    royalCarpet.position.set(0, hallFloorY + 0.06, 9.5);
    royalCarpet.receiveShadow = true;
    worldGroup.add(royalCarpet);

    // 2. 16 Hohe Innensäulen mit goldenen Kapitellen + seitliche Galerien (y = 31m) + Innen-Feuerschalen!
    for (let cz = -32; cz <= 38; cz += 10) {
      for (const side of [-1, 1]) {
        castleTrimInsts.push({ x: side * 15.5, y: hallMidY, z: cz, sx: 2.1, sy: hallH, sz: 2.1, ry: 0 });
        castleGoldInsts.push({ x: side * 15.5, y: hallFloorY + hallH - 1.2, z: cz, sx: 2.8, sy: 1.2, sz: 2.8, ry: 0 });
        castleGoldInsts.push({ x: side * 15.5, y: hallFloorY + 0.6, z: cz, sx: 2.7, sy: 1.2, sz: 2.7, ry: 0 });
        colliders.push(createBoxCollider(side * 15.5, hallMidY, cz, 2.3, hallH, 2.3));

        // Innen-Feuerschalen an jedem zweiten Säulenpaar!
        if (Math.abs(cz) % 20 === 12 || cz === 38) {
          braziers.push({ x: side * 11.8, y: hallFloorY + 1.6, z: cz, scale: 0.95, phase: cz * 0.3 + side });
          castleTrimInsts.push({ x: side * 11.8, y: hallFloorY + 0.8, z: cz, sx: 1.3, sy: 1.6, sz: 1.3, ry: 0 });
        }
      }
    }
    // Seitliche Emporen / Galerien links & rechts (y = 31m)
    castleTrimInsts.push({ x: -20.5, y: hallFloorY + 11.5, z: 1.0, sx: 8.5, sy: 1.0, sz: 82.0, ry: 0 });
    castleTrimInsts.push({ x: 20.5, y: hallFloorY + 11.5, z: 1.0, sx: 8.5, sy: 1.0, sz: 82.0, ry: 0 });
    castleGoldInsts.push({ x: -16.4, y: hallFloorY + 12.8, z: 1.0, sx: 0.45, sy: 1.4, sz: 82.0, ry: 0 });
    castleGoldInsts.push({ x: 16.4, y: hallFloorY + 12.8, z: 1.0, sx: 0.45, sy: 1.4, sz: 82.0, ry: 0 });

    // 3. Hohe gotische Buntglasfenster an Ost- & Westwand (innen & außen sichtbar!)
    const sgGeo = new THREE.PlaneGeometry(4.4, 14.0);
    const sgInsts: InstanceTransform[] = [];
    for (let wz = -30; wz <= 30; wz += 12) {
      sgInsts.push({ x: -24.25, y: hallFloorY + 14.5, z: wz, sx: 1, sy: 1, sz: 1, ry: Math.PI / 2 });
      sgInsts.push({ x: 24.25, y: hallFloorY + 14.5, z: wz, sx: 1, sy: 1, sz: 1, ry: -Math.PI / 2 });
      sgInsts.push({ x: -27.75, y: hallFloorY + 14.5, z: wz, sx: 1, sy: 1, sz: 1, ry: -Math.PI / 2 });
      sgInsts.push({ x: 27.75, y: hallFloorY + 14.5, z: wz, sx: 1, sy: 1, sz: 1, ry: Math.PI / 2 });
    }
    worldGroup.add(buildInstancedMesh(sgGeo, stainedGlassMat, sgInsts, false, false));

    // Monumentale goldene Buntglas-Rosette über dem Königsthron (Nordwand z = -42.1)!
    const roseMat = new THREE.MeshBasicMaterial({ map: roseWindowTex, side: THREE.DoubleSide });
    const throneRose = new THREE.Mesh(new THREE.CircleGeometry(7.2, 32), roseMat);
    throneRose.position.set(0, hallFloorY + 15.2, -42.1);
    worldGroup.add(throneRose);

    // 4. Hängende eiserne Kronleuchter mit Flammen-Ringen über dem roten Teppich!
    for (let lz = -18; lz <= 30; lz += 16) {
      castleGoldInsts.push({ x: 0, y: hallFloorY + 20.5, z: lz, sx: 0.25, sy: 7.0, sz: 0.25, ry: 0 });
      castleGoldInsts.push({ x: 0, y: hallFloorY + 16.8, z: lz, sx: 5.4, sy: 0.45, sz: 5.4, ry: Math.PI / 4 });
      braziers.push({ x: 0, y: hallFloorY + 17.2, z: lz, scale: 1.05, phase: lz * 0.2 });
    }

    // 5. Stufen-Podest & Königlicher Feuer-Thron am Ende der Halle (z = -28..-40)!
    for (let st = 0; st < 4; st++) {
      const sy = hallFloorY + (st + 1) * 0.6;
      const depth = 13.0 - st * 1.4;
      const cz = -40.5 + depth / 2;
      castleTrimInsts.push({ x: 0, y: sy - 0.3, z: cz, sx: 24.0 - st * 1.6, sy: 0.6, sz: depth, ry: 0 });
    }
    // Königsthron auf Podest (y = 22.4m, z = -37.2)
    const throneY = hallFloorY + 2.4;
    castleGoldInsts.push({ x: 0, y: throneY + 1.0, z: -37.2, sx: 3.4, sy: 2.0, sz: 2.6, ry: 0 }); // Sitzblock
    castleRedInsts.push({ x: 0, y: throneY + 1.5, z: -36.8, sx: 2.6, sy: 0.7, sz: 2.0, ry: 0 });  // Samtkissen
    castleGoldInsts.push({ x: 0, y: throneY + 4.4, z: -38.3, sx: 3.6, sy: 6.4, sz: 0.7, ry: 0 }); // Hohe goldene Rückenlehne
    castleRedInsts.push({ x: 0, y: throneY + 4.2, z: -37.9, sx: 2.4, sy: 5.0, sz: 0.3, ry: 0 });  // Rotes Lehnen-Inlay
    castleGoldInsts.push({ x: -1.8, y: throneY + 2.1, z: -36.8, sx: 0.55, sy: 1.8, sz: 2.4, ry: 0 }); // Armlehne L
    castleGoldInsts.push({ x: 1.8, y: throneY + 2.1, z: -36.8, sx: 0.55, sy: 1.8, sz: 2.4, ry: 0 });  // Armlehne R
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

    // Zentraler Souverän-Bergfried im Norden (y = 20 + 82 + 38 + 8 = 148m — vom 1.35km entfernten Dorf aus sichtbar!)
    addRoyalSpire(0, -50.0, 21.0, 82.0, 38.0, true);
    // 4 Gigantische Ecktürme des Palasts
    addRoyalSpire(-29.0, 44.0, 13.5, 58.0, 26.0, false);
    addRoyalSpire(29.0, 44.0, 13.5, 58.0, 26.0, true);
    addRoyalSpire(-29.0, -44.0, 14.5, 68.0, 29.0, true);
    addRoyalSpire(29.0, -44.0, 14.5, 68.0, 29.0, true);
    // 2 Flankentürme am offenen Hauptportal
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

    // Alle Schloss-Bauteile in nur 6 InstancedMeshes bündeln!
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
      const segs = 9;
      const segLen = span / segs;

      for (let i = 0; i < segs; i++) {
        const t = (i + 0.5) / segs;
        const r = startR + t * span;
        const deckY = THREE.MathUtils.lerp(startY, endY, t) + Math.sin(t * Math.PI) * archRise;
        const bx = dirX * r;
        const bz = dirZ * r;
        const slopePitch = Math.atan2(endY - startY + Math.cos(t * Math.PI) * Math.PI * archRise, span);

        bridgeDeckInsts.push({ x: bx, y: deckY - 0.35, z: bz, sx: width, sy: 0.7, sz: segLen + 0.35, ry: rotY, rx: -slopePitch });
        for (const side of [-1, 1]) {
          const rx = bx - dirZ * side * (width / 2 - 0.35);
          const rz = bz + dirX * side * (width / 2 - 0.35);
          bridgeRailInsts.push({ x: rx, y: deckY + 0.52, z: rz, sx: 0.65, sy: 1.05, sz: segLen + 0.2, ry: rotY, rx: -slopePitch });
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

      heightZones.push({
        minX: Math.min(dirX * startR, dirX * endR) - width * 0.75,
        maxX: Math.max(dirX * startR, dirX * endR) + width * 0.75,
        minZ: Math.min(dirZ * startR, dirZ * endR) - width * 0.75,
        maxZ: Math.max(dirZ * startR, dirZ * endR) + width * 0.75,
        getHeight: (x, z) => {
          const along = x * dirX + z * dirZ;
          const perp = Math.abs(-x * dirZ + z * dirX);
          if (perp <= width * 0.54 && along >= startR - 1.5 && along <= endR + 1.5) {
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

    // Alte Steinbrücke über den Aschenfluss entlang der kurvigen Straße (z = 826..854)
    const rSegs = 8;
    const rSpan = 28.0;
    const cosB = Math.cos(riverBridgeYaw);
    const sinB = Math.sin(riverBridgeYaw);
    for (let i = 0; i < rSegs; i++) {
      const t = (i + 0.5) / rSegs;
      const localZ = -14.0 + t * rSpan;
      const by = Math.sin(t * Math.PI) * 1.65;
      const bx = riverBridgeX + sinB * localZ;
      const bz = RIVER_Z + cosB * localZ;
      bridgeDeckInsts.push({ x: bx, y: by - 0.3, z: bz, sx: 11.5, sy: 0.65, sz: rSpan / rSegs + 0.25, ry: riverBridgeYaw });
      bridgeRailInsts.push({ x: bx - cosB * 5.4, y: by + 0.5, z: bz + sinB * 5.4, sx: 0.55, sy: 0.95, sz: rSpan / rSegs + 0.15, ry: riverBridgeYaw });
      bridgeRailInsts.push({ x: bx + cosB * 5.4, y: by + 0.5, z: bz - sinB * 5.4, sx: 0.55, sy: 0.95, sz: rSpan / rSegs + 0.15, ry: riverBridgeYaw });
    }
    bridgePierInsts.push({ x: riverBridgeX - sinB * 6, y: 0.4, z: RIVER_Z - cosB * 6, sx: 12.0, sy: 3.0, sz: 1.6, ry: riverBridgeYaw });
    bridgePierInsts.push({ x: riverBridgeX + sinB * 6, y: 0.4, z: RIVER_Z + cosB * 6, sx: 12.0, sy: 3.0, sz: 1.6, ry: riverBridgeYaw });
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
        if (Math.abs(localX) <= 6.2 && Math.abs(localZ) <= 14.5) {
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
      const baseH = isVillage ? h * 0.62 : h * 0.42;
      const upperH = isVillage ? h * 0.38 : h * 0.58;
      const roofH = isVillage ? 2.1 + (seed % 2) * 0.6 : 2.9 + (seed % 3) * 0.75;
      const tiltZ = isVillage ? ((seed % 5) - 2) * 0.028 : 0; // Schiefe Hütten im Startdorf!

      // 1. Steinernes Erdgeschoss (im Dorf: dunkles Holz!)
      if (isVillage) {
        b.timbers.push({ x, y: groundY + baseH / 2, z, sx: w, sy: baseH, sz: d, ry, rz: tiltZ });
      } else {
        globalBaseStone.push({ x, y: groundY + baseH / 2, z, sx: w, sy: baseH, sz: d, ry });
      }

      // 2. Vorkragendes Fachwerk-Obergeschoss (Breiter als Erdgeschoss = echter Mittelalter-Überhang!)
      const overhang = isPoor ? 0.25 : 0.68;
      const upperBucket = seed % 2 === 0 ? globalUpperCream : globalUpperOchre;
      if (!isVillage) {
        upperBucket.push({ x, y: groundY + baseH + upperH / 2, z, sx: w + overhang, sy: upperH, sz: d + overhang, ry });
      }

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
        y: groundY + (isVillage ? baseH : h) - 0.08,
        z,
        sx: w + overhang + 0.15,
        sy: roofH,
        sz: d + overhang + 0.15,
        ry,
        rz: tiltZ,
      });

      const cosR = Math.cos(ry);
      const sinR = Math.sin(ry);
      const frontOff = (d + overhang) * 0.5 + 0.08;
      const fx = x + sinR * frontOff;
      const fz = z + cosR * frontOff;

      // 4. TIER-2 ARCHITECTURAL TRIM (< 180m): Fachwerkbalken, Dachgauben, Balkone, Schornsteine, Fenster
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
      }

      // Warm glühendes Fenster + Schornstein
      b.windows.push({
        x: fx,
        y: groundY + (isVillage ? baseH * 0.55 : baseH + upperH * 0.52),
        z: fz,
        sx: isVillage ? 1.1 : w * 0.28,
        sy: isVillage ? 0.95 : 1.32,
        sz: 0.12,
        ry,
      });
      if (seed % 2 === 0) {
        b.chimneys.push({
          x: x + cosR * (w * 0.26),
          y: groundY + (isVillage ? baseH : h) + roofH * 0.75,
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
    // 6. NEUES START-DORF "ASCHENBACH" (1.35 KM SÜDLICH) + WALDSEE + FISCHERSTEG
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
      [-9.5, VILLAGE_Z + 30.0, 2.7, 5.5, 4.8],
      [12.5, VILLAGE_Z + 31.0, -2.6, 5.2, 4.6],
    ];
    villageHuts.forEach(([vx, vz, vry, vw, vd], idx) => {
      addDetailedMedievalHouse(vx, vz, vry, vw, 4.2 + (idx % 2) * 0.7, vd, 'village', 700 + idx, 0);
    });

    // Morsche Zäune, Dorfbrunnen-Trog, Holzkarren & Steg am Waldsee!
    const vb = buckets[6];
    for (let i = 0; i < 16; i++) {
      const side = i < 8 ? -1 : 1;
      const fz = VILLAGE_Z - 24 + (i % 8) * 7.5;
      vb.props.push({ x: side * 9.5, y: 0.55, z: fz, sx: 0.25, sy: 1.05, sz: 6.2, ry: (i % 3 - 1) * 0.08, rz: ((i % 3) - 1) * 0.09 });
    }
    // Alter Holzsteg am ruhigen Waldsee (-22..-31, z = 1362)
    const lakePier = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.28, 3.2), woodMat);
    lakePier.position.set(LAKE_CX + LAKE_R - 2.5, 0.12, LAKE_CZ);
    lakePier.receiveShadow = true;
    worldGroup.add(lakePier);
    walkableMeshes.push(lakePier);
    heightZones.push({
      minX: LAKE_CX + LAKE_R - 8.2,
      maxX: LAKE_CX + LAKE_R + 3.2,
      minZ: LAKE_CZ - 2.0,
      maxZ: LAKE_CZ + 2.0,
      getHeight: () => 0.26,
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
  // 7. KOLOSSALE ÄUSSERE FESTUNGSMUER (r = 380m) MIT 36 TÖRMEN & 4 STADTTOREN
  // =========================================================================
  {
    const wallInsts: InstanceTransform[] = [];
    const towerInsts: InstanceTransform[] = [];
    const roofInsts: InstanceTransform[] = [];
    const segs = 64;

    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const midA = (a0 + a1) / 2;
      const mx = Math.cos(midA) * OUTER_WALL_R;
      const mz = Math.sin(midA) * OUTER_WALL_R;

      // 4 riesige offene Stadttore (N/S/E/W) frei halten!
      if (Math.abs(mx) < 15.0 || Math.abs(mz) < 15.0) continue;

      const segLen = 2 * OUTER_WALL_R * Math.sin(Math.PI / segs) + 1.5;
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

    // 4 Monumentale Stadttore (Zwillings-Tortürme + hoher Torbogen -> offene Durchfahrt!)
    for (const [gx, gz, rotY] of [
      [0, OUTER_WALL_R, 0],
      [0, -OUTER_WALL_R, Math.PI],
      [OUTER_WALL_R, 0, Math.PI / 2],
      [-OUTER_WALL_R, 0, -Math.PI / 2],
    ] as [number, number, number][]) {
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      for (const side of [-1, 1]) {
        const tx = gx + cosR * side * 13.0;
        const tz = gz - sinR * side * 13.0;
        towerInsts.push({ x: tx, y: 16.0, z: tz, sx: 10.5, sy: 32.0, sz: 10.5, ry: rotY });
        roofInsts.push({ x: tx, y: 37.5, z: tz, sx: 13.0, sy: 12.5, sz: 13.0, ry: rotY + Math.PI / 4 });
        braziers.push({ x: tx, y: 32.5, z: tz, scale: 2.3, phase: tx * 0.05 });
        colliders.push(createBoxCollider(tx, 16.0, tz, 11.0, 32.0, 11.0));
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
      crystal.scale.set(0.78, 1.45, 0.78);
      crystal.position.set(ws.position.x, ws.position.y + 4.65, ws.position.z);
      worldGroup.add(crystal);

      const ring = new THREE.Mesh(new THREE.RingGeometry(1.55, 1.95, 24), shrineRingMat);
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

  // Funken-Partikel für Feuerschalen (auf Low automatisch komplett deaktiviert -> 0 Overhead!)
  const maxSparks = 140;
  const sparkMesh = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(0.14, 0),
    new THREE.MeshBasicMaterial({ color: 0xffd27d }),
    maxSparks
  );
  sparkMesh.frustumCulled = false;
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
    boats.map((b) => ({ x: b.x, y: WATER_Y + 0.15, z: b.z, sx: 1, sy: 1, sz: 1, ry: b.ry })),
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
    // 6 goldene Lichtschächte durch die Buntglasfenster in den Großen Thronsaal
    { x: -11.5, y: CASTLE_TIER2_Y + 13.0, z: -22, sx: 6.4, sy: 25.0, sz: 6.4, ry: 0.15, rz: -0.34, rx: 0.1 },
    { x: 11.5, y: CASTLE_TIER2_Y + 13.0, z: -22, sx: 6.4, sy: 25.0, sz: 6.4, ry: -0.15, rz: 0.34, rx: 0.1 },
    { x: -11.5, y: CASTLE_TIER2_Y + 13.0, z: 2, sx: 6.4, sy: 25.0, sz: 6.4, ry: 0.15, rz: -0.34, rx: 0.1 },
    { x: 11.5, y: CASTLE_TIER2_Y + 13.0, z: 2, sx: 6.4, sy: 25.0, sz: 6.4, ry: -0.15, rz: 0.34, rx: 0.1 },
    { x: -11.5, y: CASTLE_TIER2_Y + 13.0, z: 26, sx: 6.4, sy: 25.0, sz: 6.4, ry: 0.15, rz: -0.34, rx: 0.1 },
    { x: 11.5, y: CASTLE_TIER2_Y + 13.0, z: 26, sx: 6.4, sy: 25.0, sz: 6.4, ry: -0.15, rz: 0.34, rx: 0.1 },
    // 4 monumentale Lichtstrahlen über dem Königsschloss & Großen Marktplatz
    { x: 0, y: 56.0, z: 84, sx: 14.0, sy: 54.0, sz: 14.0, ry: 0.2, rz: -0.22, rx: 0.18 },
    { x: -18, y: 42.0, z: 218, sx: 12.0, sy: 48.0, sz: 12.0, ry: 0.1, rz: -0.2, rx: 0.18 },
    { x: 18, y: 42.0, z: 218, sx: 12.0, sy: 48.0, sz: 12.0, ry: -0.1, rz: -0.2, rx: 0.18 },
    { x: 0, y: 64.0, z: -28, sx: 16.0, sy: 60.0, sz: 16.0, ry: 0, rz: -0.18, rx: 0.16 },
    // 4 warme Nachmittags-Strahlen über Dorf Aschenbach & dem Waldsee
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
  godRayMesh.frustumCulled = false;
  godRayMesh.renderOrder = 6;
  worldGroup.add(godRayMesh);

  // =========================================================================
  // 9. UMLAND: HÜGEL, WÄLDER, WINDMÜHLEN, GRAS & VULKAN-GEBIRGE (INSTANCED!)
  // =========================================================================
  {
    const trunkInsts: InstanceTransform[] = [];
    const canopy1Insts: InstanceTransform[] = [];
    const canopy2Insts: InstanceTransform[] = [];
    const rockInsts: InstanceTransform[] = [];

    const addTree = (x: number, z: number, scale: number, seed: number) => {
      const ty = z > 495 ? Math.max(0, getCountrysideHeight(x, z)) : 0;
      const ry = (seed * 1.37) % (Math.PI * 2);
      trunkInsts.push({ x, y: ty + 2.2 * scale, z, sx: 0.55 * scale, sy: 4.4 * scale, sz: 0.55 * scale, ry });
      canopy1Insts.push({ x, y: ty + 5.0 * scale, z, sx: 2.7 * scale, sy: 2.2 * scale, sz: 2.7 * scale, ry });
      canopy2Insts.push({ x: x + Math.cos(ry) * 0.5, y: ty + 6.8 * scale, z: z + Math.sin(ry) * 0.5, sx: 2.0 * scale, sy: 1.9 * scale, sz: 2.0 * scale, ry: ry + 1.0 });
    };

    // Dichte Wälder rund um Dorf Aschenbach & entlang der kurvigen Serpentinen-Königsstraße!
    let tSeed = 1;
    for (let i = 0; i < 280; i++) {
      const z = 420 + (i / 280) * 1010;
      const roadX = getRoadCenterX(z);
      const side = i % 2 === 0 ? -1 : 1;
      const x = roadX + side * (11.5 + ((tSeed * 37) % 165));
      tSeed++;
      // Dorfplatz, Waldsee, Fluss, kurvige Straße & Späher-Lager frei halten
      if (Math.hypot(x, z - VILLAGE_Z) < 40) continue;
      if (Math.hypot(x - LAKE_CX, z - LAKE_CZ) < LAKE_R + 4.5) continue;
      if (Math.abs(z - RIVER_Z) < RIVER_HALF_W + 5) continue;
      if (Math.abs(x - roadX) < 10.5) continue;
      if (z < 495 && Math.abs(x) < 42) continue;
      addTree(x, z, 0.85 + (tSeed % 5) * 0.16, tSeed);
    }

    // Wegmarkierungs-Felsen (Cairns) entlang des kurvigen Serpentinen-Passes!
    for (let rz = 530; rz <= 1250; rz += 68) {
      const rx = getRoadCenterX(rz);
      const ryBase = Math.max(0, getRoadElevation(rz));
      const side = (rz / 68) % 2 === 0 ? -1 : 1;
      rockInsts.push({
        x: rx + side * 7.6,
        y: ryBase + 0.72,
        z: rz,
        sx: 1.45,
        sy: 1.45,
        sz: 1.35,
        ry: rz * 0.11,
      });
    }

    // Bäume & Felsen rund um den Waldsee & außerhalb der Ringstadt
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      if (Math.abs(a) < 0.35) continue; // Fischersteg frei lassen
      const tx = LAKE_CX + Math.cos(a) * (LAKE_R + 4.5 + (i % 3) * 2.4);
      const tz = LAKE_CZ + Math.sin(a) * (LAKE_R + 4.5 + (i % 3) * 2.4);
      addTree(tx, tz, 0.95 + (i % 3) * 0.2, 500 + i);
      rockInsts.push({
        x: LAKE_CX + Math.cos(a + 0.12) * (LAKE_R + 1.2),
        y: 0.45,
        z: LAKE_CZ + Math.sin(a + 0.12) * (LAKE_R + 1.2),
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
    worldGroup.add(buildInstancedMesh(new THREE.DodecahedronGeometry(1, 0), castleRockMat, rockInsts, false, true));

    // 2 Windmühlen vor dem äußeren Südtor (z = 445..475)
    for (const [wx, wz] of [[-48, 455], [52, 468]] as [number, number][]) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 4.4, 15.0, 10), plasterCreamMat);
      tower.position.set(wx, 7.5, wz);
      tower.castShadow = true;
      worldGroup.add(tower);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(3.4, 4.2, 10), fireRoofMat);
      cap.position.set(wx, 17.0, wz);
      worldGroup.add(cap);
      const hub = new THREE.Group();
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

    // Dramatisches Nord- & Panorama-Gebirge am Horizont (1 InstancedMesh!)
    const mtnInsts: InstanceTransform[] = [];
    for (let i = 0; i < 26; i++) {
      const ang = (i / 26) * Math.PI * 2;
      const dist = 580 + (i % 3) * 90;
      const mx = Math.cos(ang) * dist;
      const mz = Math.sin(ang) * dist;
      if (mz > 420 && Math.abs(mx) < 160) continue; // Landstraße nach Aschenbach frei halten!
      const mh = mz < -200 ? 115 + (i % 4) * 35 : 65 + (i % 3) * 28;
      mtnInsts.push({ x: mx, y: mh * 0.48, z: mz, sx: 110 + (i % 3) * 35, sy: mh, sz: 110 + (i % 2) * 35, ry: ang });
    }
    worldGroup.add(buildInstancedMesh(new THREE.ConeGeometry(1, 1, 7), castleRockMat, mtnInsts, false, false));
  }

  // Instanced Gras rund um Dorf Aschenbach & entlang des Serpentinen-Pfades (auf Low ausgeblendet!)
  const maxGrassCount = 1600;
  const grassInsts: InstanceTransform[] = [];
  for (let i = 0; i < maxGrassCount; i++) {
    const gz =
      i < 900
        ? VILLAGE_Z - 65 + ((i * 41) % 145)
        : i < 1250
          ? 410 + ((i * 53) % 120)
          : 530 + ((i * 61) % 720);
    const roadX = getRoadCenterX(gz);
    const offset = i < 900 ? ((i * 73) % 160) - 80 : ((i * 97) % 140) - 70;
    const gx = i < 1250 ? offset : roadX + offset;
    if (Math.abs(gx - roadX) < 7.2) continue;
    if (Math.abs(gz - RIVER_Z) < RIVER_HALF_W + 2.5) continue;
    if (Math.hypot(gx - LAKE_CX, gz - LAKE_CZ) < LAKE_R + 1.5) continue;
    const gy = gz > 495 ? Math.max(0, getCountrysideHeight(gx, gz)) : 0;
    grassInsts.push({ x: gx, y: gy + 0.32, z: gz, sx: 0.55, sy: 0.68 + (i % 3) * 0.22, sz: 0.55, ry: (i * 1.1) % Math.PI });
  }
  const grassMesh = buildInstancedMesh(
    new THREE.ConeGeometry(0.28, 1.0, 3),
    createAnimeToonMaterial({ color: 0x5c8b39, roughness: 0.9, rimColor: 0xffe49c, rimStrength: 0.24 }),
    grassInsts,
    false,
    false
  );
  worldGroup.add(grassMesh);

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

    void loadVRMCharacterFromUrl(cfg.modelUrl, {
      targetHeight: cfg.targetHeight ?? 1.74,
      clothingTintHex: cfg.clothingTintHex,
      rimRole: 'npc',
    }).then((rig) => {
      if (!rig) return;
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

    worldGroup.add(group);
    npcs.push(npcData);
  };

  // --- A. START-DORF ASCHENBACH (3 VRM-BEWOHNER!) ---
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
    x: LAKE_CX + LAKE_R + 2.5,
    z: LAKE_CZ + 3.2,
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

  // --- B. GROSSER MARKTPLATZ & GILDENVIERTEL (6 VRM-NPCs!) ---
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
    dialogue: [{ speaker: 'Bürgerin Elena', role: 'Stadtbewohnerin', text: 'Die Straßen sind so belebt heute! Hunderte Bürger strömen über die Kanalbrücken.' }],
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

  // --- C. ÄUSSERES SÜDTOR & HAFENSTEG (3 VRM-NPCs!) ---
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
    dialogue: [{ speaker: 'Torwache Konrad', role: 'Stadtwache', text: 'Willkommen in Sonnenfeste! Direkt vor dem Tor steht der blaue Schnellreise-Wegschrein.' }],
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

  // --- D. KÖNIGLICHES FEUERSCHLOSS & BEGEHBARER THRONSAAL (6 VRM-NPCs!) ---
  spawnNPC({
    id: 'guard_castle_s1',
    name: 'Königsgardist Bram',
    role: 'Königsgarde',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: -8.5,
    z: 96.5,
    baseYaw: 0.15,
    poseStyle: 'guard_ready',
    clothingTintHex: 0x881337,
    hasHalberd: true,
    dialogue: [{ speaker: 'Königsgardist Bram', role: 'Königsgarde', text: 'Steig die Große Treppe hinauf! Das Hauptportal der Großen Thronhalle steht weit offen.' }],
  });
  spawnNPC({
    id: 'guard_castle_s2',
    name: 'Königsgardist Erik',
    role: 'Königsgarde',
    accentColor: '#dc2626',
    modelUrl: 'models/npc_male.vrm',
    x: 8.5,
    z: 96.5,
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

  // =========================================================================
  // 11. 118 ORGANISCHE ANIME-CROWD-NPCs (0 RÖHREN/KAPSELN) + 3-SLOT VRM POOL!
  // =========================================================================
  const crowdAgents: CrowdAgent[] = [];
  {
    const tunicPalette = [0x9f2c3b, 0x346b59, 0x43598c, 0xa87536, 0x6b4735, 0x7a4786, 0x526072, 0xa83e19, 0x264b9e, 0x4b741c];
    const pantsPalette = [0x2a2420, 0x36302a, 0x1f2937, 0x3b2f26];
    const hairPalette = [0x1f1916, 0x4a3121, 0x8c5b2e, 0x2d2a32, 0xa8824c, 0x5e2c1e, 0x22273a];
    const skinPalette = [0xfff2e8, 0xfbe9dc, 0xf4dccb, 0xedd0b9];

    const addCrowdRoute = (waypoints: [number, number][], seed: number, maxWait = 2.0) => {
      const [sx, sz] = waypoints[0];
      const gender: 'male' | 'female' = seed % 2 === 0 ? 'male' : 'female';
      crowdAgents.push({
        waypoints,
        wpIdx: waypoints.length > 1 ? 1 : 0,
        x: sx,
        y: 0,
        z: sz,
        yaw: (seed * 1.1) % (Math.PI * 2),
        speed: 1.55 + (seed % 5) * 0.24,
        waitTimer: (seed % 4) * 0.5,
        maxWait,
        phase: seed * 1.73,
        scale: gender === 'female' ? 0.94 + (seed % 3) * 0.035 : 0.99 + (seed % 4) * 0.04,
        gender,
        hairStyle: gender === 'female' || seed % 5 === 0 ? 'long' : 'short',
        boundVrmSlot: -1,
        tunicColor: tunicPalette[seed % tunicPalette.length],
        pantsColor: pantsPalette[seed % pantsPalette.length],
        hairColor: hairPalette[seed % hairPalette.length],
        skinColor: skinPalette[seed % skinPalette.length],
        stride: 0,
        isMoving: waypoints.length > 1,
      });
    };

    let cSeed = 1;
    // 1. 22 Marktplatz-Besucher & Händler im Großen Marktviertel (z = 196..240)
    for (let i = 0; i < 22; i++) {
      const a1 = (i / 22) * Math.PI * 2;
      const r1 = 10 + (i % 4) * 5.2;
      const a2 = a1 + 0.9 + (i % 3) * 0.4;
      addCrowdRoute(
        [
          [Math.cos(a1) * r1, 218 + Math.sin(a1) * r1],
          [Math.cos(a2) * (r1 + 3), 218 + Math.sin(a2) * (r1 + 3)],
        ],
        cSeed++,
        2.8
      );
    }

    // 2. 48 Spaziergänger entlang aller 5 konzentrischen Stadtringe & Hauptstraßen!
    const ringPatrolRadii = [144, 160, 175, 200, 236, 265, 285, 312, 342, 360];
    for (let i = 0; i < 48; i++) {
      const r = ringPatrolRadii[i % ringPatrolRadii.length];
      const baseA = (i / 48) * Math.PI * 2;
      const arc = 0.22 + (i % 3) * 0.1;
      addCrowdRoute(
        [
          [Math.cos(baseA) * r, Math.sin(baseA) * r],
          [Math.cos(baseA + arc) * r, Math.sin(baseA + arc) * r],
        ],
        cSeed++,
        1.6
      );
    }

    // 3. 16 Brücken-Passanten auf den 4 Haupt-Alleen (N/S/E/W über Kanäle & Königsbrücken)
    const avenueSpecs: [[number, number], [number, number]][] = [
      [[-4.5, 145], [-4.5, 235]],
      [[4.5, 235], [4.5, 145]],
      [[-4.5, 255], [-4.5, 365]],
      [[4.5, 365], [4.5, 255]],
      [[-4.5, 138], [-4.5, 98]],
      [[4.5, 98], [4.5, 138]],
      [[145, -4.5], [235, -4.5]],
      [[235, 4.5], [145, 4.5]],
      [[255, -4.5], [355, -4.5]],
      [[-145, 4.5], [-235, 4.5]],
      [[-235, -4.5], [-145, -4.5]],
      [[-255, 4.5], [-355, 4.5]],
      [[-4.5, -145], [-4.5, -235]],
      [[4.5, -235], [4.5, -145]],
      [[-4.5, -255], [-4.5, -355]],
      [[4.5, -355], [4.5, -255]],
    ];
    for (const [p0, p1] of avenueSpecs) {
      addCrowdRoute([p0, p1], cSeed++, 1.2);
    }

    // 4. 12 Höflinge & Palastwachen im Äußeren Burghof & in der Begehbaren Großen Thronhalle!
    for (let i = 0; i < 6; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const cz = -12 + Math.floor(i / 2) * 18;
      addCrowdRoute(
        [
          [side * 8.5, cz],
          [side * 8.5, cz + 12],
        ],
        cSeed++,
        3.0
      );
    }
    for (let i = 0; i < 6; i++) {
      const a = 0.5 + (i / 6) * 2.1;
      addCrowdRoute(
        [
          [Math.cos(a) * 86, Math.sin(a) * 86],
          [Math.cos(a + 0.35) * 86, Math.sin(a + 0.35) * 86],
        ],
        cSeed++,
        2.2
      );
    }

    // 5. 20 Dorfbewohner in Aschenbach & am Waldsee (20+ echte Anime-Bürger im Start-Dorf!)
    const villageRoutes: [number, number][][] = [
      [[-7.5, VILLAGE_Z + 18], [-7.5, VILLAGE_Z - 14]],
      [[7.5, VILLAGE_Z - 12], [7.5, VILLAGE_Z + 20]],
      [[-11.0, VILLAGE_Z + 6], [-20.0, VILLAGE_Z + 8]],
      [[11.0, VILLAGE_Z + 8], [22.0, VILLAGE_Z + 6]],
      [[-3.0, VILLAGE_Z + 26], [4.0, VILLAGE_Z + 26]],
      [[-4.0, VILLAGE_Z - 24], [4.0, VILLAGE_Z - 24]],
      [[LAKE_CX + LAKE_R + 5, LAKE_CZ - 6], [LAKE_CX + LAKE_R + 5, LAKE_CZ + 8]],
      [[-2.5, VILLAGE_Z - 35], [-2.5, VILLAGE_Z - 64]],
      [[-12.0, VILLAGE_Z - 10], [-22.0, VILLAGE_Z - 18]],
      [[12.5, VILLAGE_Z - 8], [24.0, VILLAGE_Z - 14]],
      [[-5.0, VILLAGE_Z + 8], [-5.0, VILLAGE_Z + 24]],
      [[5.5, VILLAGE_Z + 22], [5.5, VILLAGE_Z - 6]],
      [[LAKE_CX + LAKE_R + 8, LAKE_CZ + 14], [LAKE_CX + LAKE_R + 14, LAKE_CZ - 10]],
      [[LAKE_CX + LAKE_R - 1.5, LAKE_CZ + 0.2], [LAKE_CX + LAKE_R + 4.5, LAKE_CZ + 0.2]],
      [[-14.0, VILLAGE_Z + 22], [-4.0, VILLAGE_Z + 32]],
      [[14.0, VILLAGE_Z + 24], [4.5, VILLAGE_Z + 33]],
      [[2.5, VILLAGE_Z - 18], [2.5, VILLAGE_Z - 52]],
      [[-23.0, VILLAGE_Z + 18], [-15.0, VILLAGE_Z + 26]],
      [[23.0, VILLAGE_Z - 18], [15.0, VILLAGE_Z - 25]],
      [[-18.0, VILLAGE_Z - 26], [-9.0, VILLAGE_Z - 32]],
    ];
    for (const vr of villageRoutes) {
      addCrowdRoute(vr, cSeed++, 2.4);
    }
  }

  // 7 Organische Anime-Crowd-InstancedMeshes (Loft + CatmullRomCurve3-Haare + Anime-Gesicht + Faltenkleidung)
  const crowdCount = crowdAgents.length;
  const crowdFaceTex = createAnimeFaceTexture({
    skinHex: '#f6d8be',
    eyeMainHex: '#3b6ea5',
    eyeDarkHex: '#182848',
    browHex: '#3a2a20',
    expression: 'gentle',
  });
  const crowdClothBundle = createClothingTexture({
    baseHex: '#dedad2',
    vestHex: '#8d7b68',
    trimHex: '#d4b47c',
    beltHex: '#3e291b',
    pattern: 'villager',
    seed: 11,
  });

  const crowdTunicMat = createAnimeToonMaterial({
    color: 0xffffff,
    map: crowdClothBundle.map,
    normalMap: crowdClothBundle.normalMap,
    normalScale: 0.45,
    roughness: 0.78,
    rimColor: 0xffe4b5,
    rimStrength: 0.42,
  });
  const crowdHeadMat = createAnimeToonMaterial({
    color: 0xffffff,
    map: crowdFaceTex,
    roughness: 0.75,
    rimColor: 0xffecd2,
    rimStrength: 0.34,
  });
  const crowdHairMat = createAnimeToonMaterial({
    color: 0xffffff,
    roughness: 0.68,
    rimColor: 0xffe8c2,
    rimStrength: 0.48,
  });
  const crowdPantsMat = createAnimeToonMaterial({
    color: 0xffffff,
    roughness: 0.85,
    rimColor: 0xd8c8b8,
    rimStrength: 0.25,
  });

  const crowdTorsoInst = new THREE.InstancedMesh(createSculptedAnimeTorsoGeometry(), crowdTunicMat, crowdCount);
  const crowdHeadInst = new THREE.InstancedMesh(createOrganicAnimeHeadGeometry(), crowdHeadMat, crowdCount);
  const crowdHairShortInst = new THREE.InstancedMesh(createSculptedAnimeHairGeometry('short'), crowdHairMat, crowdCount);
  const crowdHairLongInst = new THREE.InstancedMesh(createSculptedAnimeHairGeometry('long'), crowdHairMat, crowdCount);
  const crowdLegLInst = new THREE.InstancedMesh(createSculptedAnimeLegBootGeometry(), crowdPantsMat, crowdCount);
  const crowdLegRInst = new THREE.InstancedMesh(createSculptedAnimeLegBootGeometry(), crowdPantsMat, crowdCount);
  const crowdArmInst = new THREE.InstancedMesh(createSculptedAnimeArmGeometry(), crowdTunicMat, crowdCount * 2);

  for (const inst of [
    crowdTorsoInst,
    crowdHeadInst,
    crowdHairShortInst,
    crowdHairLongInst,
    crowdLegLInst,
    crowdLegRInst,
    crowdArmInst,
  ]) {
    inst.castShadow = false;
    inst.receiveShadow = true;
    inst.frustumCulled = false;
    worldGroup.add(inst);
  }

  const cTmpCol = new THREE.Color();
  crowdAgents.forEach((ag, i) => {
    crowdTorsoInst.setColorAt(i, cTmpCol.setHex(ag.tunicColor));
    crowdHeadInst.setColorAt(i, cTmpCol.setHex(ag.skinColor));
    crowdHairShortInst.setColorAt(i, cTmpCol.setHex(ag.hairColor));
    crowdHairLongInst.setColorAt(i, cTmpCol.setHex(ag.hairColor));
    crowdLegLInst.setColorAt(i, cTmpCol.setHex(ag.pantsColor));
    crowdLegRInst.setColorAt(i, cTmpCol.setHex(ag.pantsColor));
    crowdArmInst.setColorAt(i * 2, cTmpCol.setHex(ag.tunicColor));
    crowdArmInst.setColorAt(i * 2 + 1, cTmpCol.setHex(ag.tunicColor));
  });
  for (const inst of [
    crowdTorsoInst,
    crowdHeadInst,
    crowdHairShortInst,
    crowdHairLongInst,
    crowdLegLInst,
    crowdLegRInst,
    crowdArmInst,
  ]) {
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  }

  // Dynamischer 3-Slot VRM-Pool für allernächste Spaziergänger (< 20m, Med/High)
  interface DynamicVRMSlot {
    group: THREE.Group;
    rig: VRMCharacterRig | null;
    assignedIdx: number;
    isFemale: boolean;
  }
  const dynamicVrmPool: DynamicVRMSlot[] = (
    [
      { url: 'models/npc_male.vrm', isFemale: false },
      { url: 'models/npc_female.vrm', isFemale: true },
      { url: 'models/npc_merchant.vrm', isFemale: false },
    ] as const
  ).map((spec) => {
    const group = new THREE.Group();
    group.visible = false;
    worldGroup.add(group);
    const slot: DynamicVRMSlot = { group, rig: null, assignedIdx: -1, isFemale: spec.isFemale };
    void loadVRMCharacterFromUrl(spec.url, { targetHeight: 1.72, rimRole: 'npc' }).then((rig) => {
      if (!rig) return;
      slot.rig = rig;
      group.add(rig.wrapper);
    });
    return slot;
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
    let baseH = inCity ? ISLAND_Y : 0;
    if (!inCity && z > 495) {
      baseH = Math.max(0, getCountrysideHeight(x, z));
    }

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
    // 5. Aschenfluss (außer gedrehter Steinbrücke entlang der kurvigen Straße!)
    if (Math.abs(z - RIVER_Z) < RIVER_HALF_W) {
      const dxR = x - riverBridgeX;
      const dzR = z - RIVER_Z;
      const cosB = Math.cos(riverBridgeYaw);
      const sinB = Math.sin(riverBridgeYaw);
      const localX = dxR * cosB - dzR * sinB;
      if (Math.abs(localX) > 6.2) return true;
    }
    // 6. Waldsee von Aschenbach (außer Holzsteg)
    if (Math.hypot(x - LAKE_CX, z - LAKE_CZ) < LAKE_R - 0.5) {
      if (x > LAKE_CX + LAKE_R - 8.0 && Math.abs(z - LAKE_CZ) < 1.9) return false;
      return true;
    }
    return false;
  };

  const getRegionName = (x: number, z: number): string => {
    if (Math.hypot(x - LAKE_CX, z - LAKE_CZ) < LAKE_R + 18) return 'Waldsee von Aschenbach';
    if (Math.hypot(x, z - VILLAGE_Z) < 78) return 'Dorf Aschenbach';
    if (Math.abs(z - RIVER_Z) < 42) return 'Aschenfluss-Brücke';
    if (z > 495) {
      return getRoadElevation(z) > 4.2 ? 'Serpentinen-Pass · Alte Königsstraße' : 'Alte Königsstraße · Waldweg';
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

  // Alle VRM-NPCs & Crowd-NPCs exakt auf Bodenhöhe setzen!
  for (const npc of npcs) {
    const gy = getGroundHeight(npc.position.x, npc.position.z);
    npc.position.y = gy;
    npc.group.position.y = gy;
    if (npc.patrolPoints) {
      for (const pt of npc.patrolPoints) pt.y = getGroundHeight(pt.x, pt.z);
    }
  }
  for (const ag of crowdAgents) {
    ag.y = getGroundHeight(ag.x, ag.z);
  }

  // =========================================================================
  // 14. PERFORMANCE-PRESET, DISTANCE-LOD, GOD-RAYS & 118-CROWD-UPDATE-LOOP!
  // =========================================================================
  let currentQuality: GraphicsQuality = 'medium';
  const setGraphicsQuality = (quality: GraphicsQuality) => {
    currentQuality = quality;
    sparkMesh.visible = quality !== 'low';
    sparkMesh.count = quality === 'high' ? maxSparks : Math.floor(maxSparks * 0.55);
    grassMesh.visible = quality !== 'low';
    grassMesh.count = quality === 'high' ? maxGrassCount : Math.floor(maxGrassCount * 0.55);
    godRayMesh.visible = quality !== 'low';
    godRayMesh.count = quality === 'high' ? maxGodRays : Math.ceil(maxGodRays * 0.65);
    if (quality === 'low') {
      for (const slot of dynamicVrmPool) {
        slot.assignedIdx = -1;
        slot.group.visible = false;
      }
      for (const ag of crowdAgents) ag.boundVrmSlot = -1;
    }
  };

  const tmpDummy = new THREE.Object3D();
  tmpDummy.rotation.order = 'YXZ';
  let frameCounter = 0;

  const updateEnvironment = (elapsedTime: number, dt: number, playerPos?: THREE.Vector3) => {
    frameCounter += 1;
    canalWaterMat.timeUniform.value = elapsedTime;
    godRayMat.timeUniform.value = elapsedTime;

    const px = playerPos ? playerPos.x : 0;
    const pz = playerPos ? playerPos.z : VILLAGE_Z;

    // 1. DISTANCE-LOD & CULLING (< 90m Kleindetails, < 180m Architektur-Trim, Low = ohne Kleindetails!)
    const propRange = currentQuality === 'low' ? 0 : currentQuality === 'high' ? 105 : 90;
    const detailRange = currentQuality === 'low' ? 110 : currentQuality === 'high' ? 200 : 180;
    for (const chunk of lodChunks) {
      const dist = Math.hypot(px - chunk.cx, pz - chunk.cz);
      const sectorPad = chunk.cz > 900 ? 35 : 68;
      chunk.propGroup.visible = propRange > 0 && dist < propRange + sectorPad;
      chunk.detailGroup.visible = dist < detailRange + sectorPad;
    }

    // 2. Schnellreise-Wegschreine animieren
    for (const ws of wayshrineVisuals) {
      ws.crystal.rotation.y = elapsedTime * 1.4 + ws.phase;
      ws.crystal.position.y = ws.baseY + Math.sin(elapsedTime * 2.6 + ws.phase) * 0.24;
      ws.ring.rotation.z = -elapsedTime * 0.9;
    }

    // 3. Windmühlen & sanft schaukelnde Boote (alle 2 Frames reicht vollkommen!)
    for (const blade of windmillBlades) {
      blade.rotation.z -= dt * 0.6;
    }
    if (frameCounter % 2 === 0) {
      for (let i = 0; i < boats.length; i++) {
        const b = boats[i];
        tmpDummy.position.set(b.x, WATER_Y + 0.15 + Math.sin(elapsedTime * 1.8 + b.phase) * 0.06, b.z);
        tmpDummy.rotation.set(0, b.ry, Math.sin(elapsedTime * 1.4 + b.phase) * 0.04);
        tmpDummy.scale.set(1, 1, 1);
        tmpDummy.updateMatrix();
        boatHullInst.setMatrixAt(i, tmpDummy.matrix);
      }
      boatHullInst.instanceMatrix.needsUpdate = true;
    }

    // 4. Flackernde Feuerschalen (alle 2 Frames) & Funken (nur auf Med/High!)
    if (frameCounter % 2 === 0) {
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

    if (sparkMesh.visible && braziers.length > 0) {
      const activeSparks = sparkMesh.count;
      for (let i = 0; i < activeSparks; i++) {
        const br = braziers[i % braziers.length];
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

    // 5. DYNAMISCHER 3-SLOT VRM-POOL FÜR DIE NÄCHSTEN BÜRGER (< 20m, nur Med/High)
    const hideCrowdInst = (idx: number) => {
      tmpDummy.scale.set(0, 0, 0);
      tmpDummy.updateMatrix();
      crowdTorsoInst.setMatrixAt(idx, tmpDummy.matrix);
      crowdHeadInst.setMatrixAt(idx, tmpDummy.matrix);
      crowdHairShortInst.setMatrixAt(idx, tmpDummy.matrix);
      crowdHairLongInst.setMatrixAt(idx, tmpDummy.matrix);
      crowdLegLInst.setMatrixAt(idx, tmpDummy.matrix);
      crowdLegRInst.setMatrixAt(idx, tmpDummy.matrix);
      crowdArmInst.setMatrixAt(idx * 2, tmpDummy.matrix);
      crowdArmInst.setMatrixAt(idx * 2 + 1, tmpDummy.matrix);
    };

    let anyCrowdUpdated = false;
    if (currentQuality !== 'low' && playerPos && frameCounter > 2) {
      for (let sIdx = 0; sIdx < dynamicVrmPool.length; sIdx++) {
        const slot = dynamicVrmPool[sIdx];
        if (slot.assignedIdx >= 0) {
          const ag = crowdAgents[slot.assignedIdx];
          const d = Math.hypot(px - ag.x, pz - ag.z);
          if (d > 22.0 || Math.abs((playerPos.y ?? 0) - ag.y) > 8.0) {
            ag.boundVrmSlot = -1;
            slot.assignedIdx = -1;
            slot.group.visible = false;
          }
        }
      }

      if (frameCounter % 6 === 0) {
        for (let sIdx = 0; sIdx < dynamicVrmPool.length; sIdx++) {
          const slot = dynamicVrmPool[sIdx];
          if (slot.assignedIdx >= 0 || !slot.rig) continue;
          let bestIdx = -1;
          let bestScore = Infinity;
          for (let i = 0; i < crowdCount; i++) {
            const ag = crowdAgents[i];
            if (ag.boundVrmSlot >= 0) continue;
            if (Math.abs((playerPos.y ?? 0) - ag.y) > 6.5) continue;
            const d = Math.hypot(px - ag.x, pz - ag.z);
            if (d > 20.0) continue;
            const genderMismatch = (ag.gender === 'female') !== slot.isFemale ? 4.0 : 0.0;
            const score = d + genderMismatch;
            if (score < bestScore) {
              bestScore = score;
              bestIdx = i;
            }
          }
          if (bestIdx >= 0) {
            slot.assignedIdx = bestIdx;
            crowdAgents[bestIdx].boundVrmSlot = sIdx;
            slot.group.visible = true;
            hideCrowdInst(bestIdx);
            anyCrowdUpdated = true;
          }
        }
      }
    }

    // 6. 118 ORGANISCH MODELLIERTE ANIME-CROWD-BÜRGER (DISTANZ-GESTAFFELT BEI 60 FPS!)
    const crowdVisDist = currentQuality === 'low' ? 140 : currentQuality === 'high' ? 260 : 195;
    for (let i = 0; i < crowdCount; i++) {
      const ag = crowdAgents[i];
      const dist = Math.hypot(px - ag.x, pz - ag.z);

      const stepFrames = ag.boundVrmSlot >= 0 ? 1 : dist < 45 ? 1 : dist < 110 ? 3 : 10;
      if (frameCounter > 2 && (frameCounter + i) % stepFrames !== 0) continue;
      anyCrowdUpdated = true;

      const effDt = Math.min(0.2, dt * stepFrames);
      const target = ag.waypoints[ag.wpIdx];
      const dx = target[0] - ag.x;
      const dz = target[1] - ag.z;
      const dToWp = Math.hypot(dx, dz);

      if (dToWp > 0.4) {
        ag.isMoving = true;
        const step = Math.min(dToWp, ag.speed * effDt);
        ag.x += (dx / dToWp) * step;
        ag.z += (dz / dToWp) * step;
        ag.y = getGroundHeight(ag.x, ag.z);
        ag.yaw = Math.atan2(dx, dz);
        ag.stride += effDt * ag.speed * 3.8;
      } else {
        ag.isMoving = false;
        ag.waitTimer += effDt;
        if (ag.waitTimer >= ag.maxWait) {
          ag.waitTimer = 0;
          ag.wpIdx = (ag.wpIdx + 1) % ag.waypoints.length;
        }
      }

      if (ag.boundVrmSlot >= 0) {
        const slot = dynamicVrmPool[ag.boundVrmSlot];
        if (slot && slot.rig) {
          hideCrowdInst(i);
          slot.group.position.set(ag.x, ag.y, ag.z);
          slot.group.rotation.y = ag.yaw;
          slot.rig.animator.update({
            dt: effDt,
            elapsed: elapsedTime + ag.phase,
            moveSpeedNormalized: ag.isMoving ? 0.56 : 0,
            actualGroundSpeed: ag.isMoving ? ag.speed : 0,
            isGrounded: true,
            verticalVelocity: 0,
            actionState: ag.isMoving ? 'walk' : 'idle',
            attackProgress: 0,
            comboStep: 1,
            isShadowAiming: false,
            hasSwordInHand: false,
            poseStyle: ag.gender === 'female' ? 'idle_relaxed' : 'arms_crossed',
            skipSpringUpdate: false,
          });
          continue;
        }
      }

      if (dist > crowdVisDist) {
        hideCrowdInst(i);
        continue;
      }

      const s = ag.scale;
      const swing = ag.isMoving ? Math.sin(ag.stride + ag.phase) * 0.44 : 0;
      const bob = ag.isMoving ? Math.abs(Math.sin(ag.stride + ag.phase)) * 0.036 : Math.sin(elapsedTime * 2.1 + ag.phase) * 0.008;
      const cosY = Math.cos(ag.yaw);
      const sinY = Math.sin(ag.yaw);

      // Torso (Hüfte y = 0.78 * s)
      tmpDummy.position.set(ag.x, ag.y + (0.78 + bob) * s, ag.z);
      tmpDummy.rotation.set(ag.isMoving ? 0.065 : 0.015, ag.yaw, 0);
      tmpDummy.scale.set(s, s, s);
      tmpDummy.updateMatrix();
      crowdTorsoInst.setMatrixAt(i, tmpDummy.matrix);

      // Kopf + geschwungene 3D-Haare (Halsansatz y = 1.38 * s)
      tmpDummy.position.set(ag.x, ag.y + (1.38 + bob) * s, ag.z);
      tmpDummy.rotation.set(ag.isMoving ? 0.03 : Math.sin(elapsedTime * 0.8 + ag.phase) * 0.04, ag.yaw + Math.sin(elapsedTime * 0.5 + ag.phase) * 0.12, 0);
      tmpDummy.scale.set(s, s, s);
      tmpDummy.updateMatrix();
      crowdHeadInst.setMatrixAt(i, tmpDummy.matrix);
      if (ag.hairStyle === 'short') {
        crowdHairShortInst.setMatrixAt(i, tmpDummy.matrix);
        tmpDummy.scale.set(0, 0, 0);
        tmpDummy.updateMatrix();
        crowdHairLongInst.setMatrixAt(i, tmpDummy.matrix);
      } else {
        crowdHairLongInst.setMatrixAt(i, tmpDummy.matrix);
        tmpDummy.scale.set(0, 0, 0);
        tmpDummy.updateMatrix();
        crowdHairShortInst.setMatrixAt(i, tmpDummy.matrix);
      }

      // Organische Beine + Stiefel (Hüfte y = 0.78*s, Sohle exakt bei ag.y)
      const hipX = 0.092 * s;
      const kneeLiftL = ag.isMoving ? Math.max(0, Math.sin(ag.stride + ag.phase)) * 0.045 * s : 0;
      const kneeLiftR = ag.isMoving ? Math.max(0, -Math.sin(ag.stride + ag.phase)) * 0.045 * s : 0;
      tmpDummy.position.set(ag.x + cosY * hipX, ag.y + 0.78 * s + kneeLiftL, ag.z - sinY * hipX);
      tmpDummy.rotation.set(-swing, ag.yaw, 0);
      tmpDummy.scale.set(s, s, s);
      tmpDummy.updateMatrix();
      crowdLegLInst.setMatrixAt(i, tmpDummy.matrix);

      tmpDummy.position.set(ag.x - cosY * hipX, ag.y + 0.78 * s + kneeLiftR, ag.z + sinY * hipX);
      tmpDummy.rotation.set(swing, ag.yaw, 0);
      tmpDummy.scale.set(s, s, s);
      tmpDummy.updateMatrix();
      crowdLegRInst.setMatrixAt(i, tmpDummy.matrix);

      // Organische Arme (Schulter y = 1.27 * s)
      const shX = 0.22 * s;
      tmpDummy.position.set(ag.x + cosY * shX, ag.y + (1.27 + bob) * s, ag.z - sinY * shX);
      tmpDummy.rotation.set(swing * 0.85, ag.yaw, 0.1);
      tmpDummy.scale.set(s, s, s);
      tmpDummy.updateMatrix();
      crowdArmInst.setMatrixAt(i * 2, tmpDummy.matrix);

      tmpDummy.position.set(ag.x - cosY * shX, ag.y + (1.27 + bob) * s, ag.z + sinY * shX);
      tmpDummy.rotation.set(-swing * 0.85, ag.yaw, -0.1);
      tmpDummy.scale.set(s, s, s);
      tmpDummy.updateMatrix();
      crowdArmInst.setMatrixAt(i * 2 + 1, tmpDummy.matrix);
    }

    if (anyCrowdUpdated) {
      crowdTorsoInst.instanceMatrix.needsUpdate = true;
      crowdHeadInst.instanceMatrix.needsUpdate = true;
      crowdHairShortInst.instanceMatrix.needsUpdate = true;
      crowdHairLongInst.instanceMatrix.needsUpdate = true;
      crowdLegLInst.instanceMatrix.needsUpdate = true;
      crowdLegRInst.instanceMatrix.needsUpdate = true;
      crowdArmInst.instanceMatrix.needsUpdate = true;
    }
  };

  // Einmal vorab initialisieren, damit alle 118 Anime-Bürger ab Frame 1 sauber geerdet stehen!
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
    animatedObjects: {
      banners,
      questDiamond: questGuide?.questDiamond,
      setGraphicsQuality,
      updateEnvironment,
    },
    getGroundHeight,
    isWater,
    getRegionName,
  };
}
