import * as THREE from 'three';
import {
  createAnimeToonMaterial,
  createCanalWaterMaterial,
  createOutlineMaterial,
  createRoseWindowTexture,
  createWorldTextures,
} from './animeShaders';
import { createSculptedProfileGeometry, loadVRMCharacterFromUrl } from './characterSystem';
import type {
  BannerRef,
  BoxCollider,
  BridgeZone,
  EnemySpawnPoint,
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
}

interface BrazierFireRef {
  flameOuter: THREE.Mesh;
  flameInner: THREE.Mesh;
  phase: number;
  origin: THREE.Vector3;
  scale: number;
}

interface BoatRef {
  group: THREE.Group;
  baseY: number;
  phase: number;
}

interface Footprint2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function buildInstancedMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  items: InstanceTransform[],
  castShadow = true,
  receiveShadow = true
): THREE.InstancedMesh {
  const inst = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length));
  inst.castShadow = castShadow;
  inst.receiveShadow = receiveShadow;
  const dummy = new THREE.Object3D();
  items.forEach((it, idx) => {
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(0, it.ry, 0);
    dummy.scale.set(it.sx, it.sy, it.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
  });
  if (items.length === 0) {
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(0, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  return inst;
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

  // Feine Stoffwebung & Falten
  for (let x = 0; x < 256; x += 28) {
    ctx.fillStyle = x % 56 === 0 ? 'rgba(255,220,170,0.06)' : 'rgba(0,0,0,0.14)';
    ctx.fillRect(x, 0, 14, 512);
  }

  // Dunkler Stoffrand & leuchtender Goldsaum
  ctx.strokeStyle = '#24070a';
  ctx.lineWidth = 20;
  ctx.strokeRect(10, 10, 236, 492);
  ctx.strokeStyle = '#f2c14e';
  ctx.lineWidth = 10;
  ctx.strokeRect(24, 24, 208, 464);

  // Goldenes Sonnen- & Flammen-Wappen der Feuer-Dynastie
  ctx.save();
  ctx.translate(128, 205);
  ctx.fillStyle = '#f8d068';
  for (let i = 0; i < 8; i++) {
    ctx.rotate(Math.PI / 4);
    ctx.beginPath();
    ctx.moveTo(0, -78);
    ctx.lineTo(13, -32);
    ctx.lineTo(-13, -32);
    ctx.closePath();
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 38, 0, Math.PI * 2);
  ctx.fillStyle = '#d97706';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 22, 0, Math.PI * 2);
  ctx.fillStyle = '#fef08a';
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createAwningStripeTexture(stripeHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const stripes = 8;
  const sw = 256 / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? stripeHex : '#f5ebd8';
    ctx.fillRect(i * sw, 0, sw, 256);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(0, 236, 256, 20);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 5x GRÖSSERE HAUPTSTADT DES FEUERKÖNIGREICHS & KOLOSSALES KÖNIGSSCHLOSS:
 * - Zentrum (r = 0..64m): Gigantisches gestuftes Schloss der königlichen Feuer-Dynastie auf Felsenklippen
 *   (Außenhof y = 10.5m, Innenhof y = 19.0m, Thron-Türme bis y = 84m, roter Feuer-Aquädukt-Turm, Riesen-Feuerschalen!)
 * - Burggraben (r = 68..96m) mit 4 gewaltigen Königs-Bogenbrücken & 22 Booten
 * - Innerer Gilden-, Markt- & Abteiring (r = 96..142m) + zweiter konzentrischer Stadtkanal (r = 142..158m) mit 8 Brücken
 * - Äußere Altstadt (r = 158..204m) mit ~320 instanzierten Fachwerkhäusern & striktem Prop-Kollisions-Check (>= 0.65m Abstand!)
 * - Gigantische äußere Ringmauer (r = 210m) mit 24 brennenden Wachtürmen + äußerer Wassergraben (r = 216..226m)
 * - Weites Umland (r = 226..620m) mit 6 Windmühlen, Feldern, 4 Außenposten, Wäldern & rauchenden Vulkanbergen
 * - 34 lebendige VRM-NPCs mit individuellen Posen & Dialogen!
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
  const braziers: BrazierFireRef[] = [];
  const boats: BoatRef[] = [];
  const windmillBlades: THREE.Object3D[] = [];
  const volcanoPlumes: THREE.Object3D[] = [];
  const solidFootprints: Footprint2D[] = [];

  // Zentrale Welt-Radien (5x Fläche gegenüber der alten 82m-Stadt -> 210m Stadtmauer, 340m spielbar!)
  const WORLD_HALF = 340;
  const ISLAND_Y = 0.2;
  const WATER_Y = -0.35;
  const CASTLE_TIER1_Y = 10.5;
  const CASTLE_TIER2_Y = 19.0;
  const CASTLE_WALL_R = 62.0;
  const MOAT_INNER_R = 68.0;
  const MOAT_OUTER_R = 96.0;
  const CANAL2_INNER_R = 142.0;
  const CANAL2_OUTER_R = 158.0;
  const OUTER_WALL_R = 210.0;
  const OUTER_MOAT_INNER_R = 216.0;
  const OUTER_MOAT_OUTER_R = 226.0;

  // Spieler-Start: Zentraler Gilden- & Marktplatz mit freiem Blick über den Burggraben auf das kolossale Feuerschloss!
  const playerSpawn = new THREE.Vector3(0, ISLAND_Y, 118.0);
  const citadelCourtyardCenter = new THREE.Vector3(0, CASTLE_TIER2_Y, 22.0);

  // Striktes Prop-Footprint-Register -> garantiert >= 0.65m Abstand zu Wänden, Häusern & Türmen!
  const registerSolidFootprint = (cx: number, cz: number, halfW: number, halfD: number) => {
    solidFootprints.push({
      minX: cx - halfW,
      maxX: cx + halfW,
      minZ: cz - halfD,
      maxZ: cz + halfD,
    });
  };

  const isClearForProp = (x: number, z: number, radius: number, minGap = 0.65): boolean => {
    const r = Math.hypot(x, z);
    const pad = radius + minGap;

    // Nicht auf Wasserkanälen oder direkt an Mauerringen
    if (r > MOAT_INNER_R - pad && r < MOAT_OUTER_R + pad) return false;
    if (r > CANAL2_INNER_R - pad && r < CANAL2_OUTER_R + pad) return false;
    if (Math.abs(r - OUTER_WALL_R) < 4.8 + pad) return false;
    if (r > OUTER_MOAT_INNER_R - pad && r < OUTER_MOAT_OUTER_R + pad) return false;
    if (r < CASTLE_WALL_R + 4.5 + pad && r > 50) return false;

    // Nicht mitten auf den 4 Hauptstraßenachsen
    if (r > MOAT_OUTER_R - 2 && r < OUTER_MOAT_OUTER_R + 8) {
      if (Math.abs(x) < 6.4 + radius || Math.abs(z) < 6.4 + radius) return false;
    }

    // Strikter Abstandstest (>= 0.65m) gegen jedes registrierte Gebäude/Mauer-Footprint!
    for (const fp of solidFootprints) {
      if (x > fp.minX - pad && x < fp.maxX + pad && z > fp.minZ - pad && z < fp.maxZ + pad) {
        return false;
      }
    }
    return true;
  };

  const textures = createWorldTextures();
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x241d26, transparent: true, opacity: 0.44 });
  const addEdgeContours = (mesh: THREE.Mesh, thresholdDeg = 28) => {
    const edges = new THREE.EdgesGeometry(mesh.geometry, thresholdDeg);
    mesh.add(new THREE.LineSegments(edges, edgeMat));
  };

  // Gemeinsame Materialien (warmes Feuerkönigreich-Abendlicht!)
  const grassMat = createAnimeToonMaterial({
    map: textures.grass.map,
    normalMap: textures.grass.normalMap,
    normalScale: 0.55,
    roughnessMap: textures.grass.roughnessMap,
    roughness: 0.9,
    rimColor: 0xffd599,
    rimStrength: 0.16,
  });
  const plazaStoneMat = createAnimeToonMaterial({
    map: textures.stonePlaza.map,
    normalMap: textures.stonePlaza.normalMap,
    normalScale: 0.72,
    roughnessMap: textures.stonePlaza.roughnessMap,
    roughness: 0.84,
    rimColor: 0xffe2ba,
    rimStrength: 0.18,
  });
  const cobbleMat = createAnimeToonMaterial({
    map: textures.cobbleRoad.map,
    normalMap: textures.cobbleRoad.normalMap,
    normalScale: 0.8,
    roughnessMap: textures.cobbleRoad.roughnessMap,
    roughness: 0.86,
    rimColor: 0xffdeb0,
    rimStrength: 0.16,
  });
  const castleWallMat = createAnimeToonMaterial({
    map: textures.castleWall.map,
    normalMap: textures.castleWall.normalMap,
    normalScale: 0.9,
    roughnessMap: textures.castleWall.roughnessMap,
    roughness: 0.82,
    rimColor: 0xffcfa0,
    rimStrength: 0.28,
  });
  const castleMossyMat = createAnimeToonMaterial({
    map: textures.castleWallMossy.map,
    normalMap: textures.castleWallMossy.normalMap,
    normalScale: 0.92,
    roughnessMap: textures.castleWallMossy.roughnessMap,
    roughness: 0.88,
    rimColor: 0xffe0b5,
    rimStrength: 0.22,
  });
  const castleTrimMat = createAnimeToonMaterial({
    color: 0xdccbb4,
    map: textures.castleWall.map,
    roughness: 0.78,
    rimColor: 0xffe8c2,
    rimStrength: 0.3,
  });
  const crimsonCastleBrickMat = createAnimeToonMaterial({
    color: 0x9b3126,
    map: textures.castleWall.map,
    normalMap: textures.castleWall.normalMap,
    normalScale: 0.85,
    roughness: 0.78,
    rimColor: 0xffb366,
    rimStrength: 0.36,
  });
  const fireRoofMat = createAnimeToonMaterial({
    color: 0xb92b24,
    map: textures.roofTile.map,
    normalMap: textures.roofTile.normalMap,
    normalScale: 0.9,
    roughness: 0.74,
    rimColor: 0xffc680,
    rimStrength: 0.36,
  });
  const roofTileMat = createAnimeToonMaterial({
    map: textures.roofTile.map,
    normalMap: textures.roofTile.normalMap,
    normalScale: 0.86,
    roughness: 0.76,
    rimColor: 0xffcfa0,
    rimStrength: 0.28,
  });
  const slateRoofMat = createAnimeToonMaterial({
    color: 0x454f62,
    map: textures.roofTile.map,
    normalMap: textures.roofTile.normalMap,
    normalScale: 0.85,
    roughness: 0.78,
    rimColor: 0xd9c2b2,
    rimStrength: 0.26,
  });
  const plasterCreamMat = createAnimeToonMaterial({
    map: textures.plasterCream.map,
    normalMap: textures.plasterCream.normalMap,
    normalScale: 0.52,
    roughness: 0.86,
    rimColor: 0xffe4bc,
    rimStrength: 0.2,
  });
  const plasterOchreMat = createAnimeToonMaterial({
    map: textures.plasterOchre.map,
    normalMap: textures.plasterOchre.normalMap,
    normalScale: 0.52,
    roughness: 0.86,
    rimColor: 0xffdbb0,
    rimStrength: 0.2,
  });
  const plasterTerraMat = createAnimeToonMaterial({
    color: 0xd9a888,
    map: textures.plasterOchre.map,
    normalMap: textures.plasterOchre.normalMap,
    normalScale: 0.52,
    roughness: 0.86,
    rimColor: 0xffd2a8,
    rimStrength: 0.2,
  });
  const woodMat = createAnimeToonMaterial({
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    normalScale: 0.8,
    roughness: 0.84,
    rimColor: 0xffd8a8,
    rimStrength: 0.18,
  });
  const darkTimberMat = createAnimeToonMaterial({
    map: textures.darkTimber.map,
    normalMap: textures.darkTimber.normalMap,
    normalScale: 0.78,
    roughness: 0.86,
    rimColor: 0xebd0b0,
    rimStrength: 0.16,
  });
  const goldAccentMat = createAnimeToonMaterial({
    color: 0xf4c44e,
    emissive: 0x7c4808,
    emissiveIntensity: 0.35,
    roughness: 0.28,
    rimColor: 0xfff6cf,
    rimStrength: 0.65,
  });
  const ironMat = createAnimeToonMaterial({
    color: 0x353944,
    roughness: 0.44,
    rimColor: 0xe6c8a8,
    rimStrength: 0.34,
  });
  const windowGlowMat = new THREE.MeshBasicMaterial({ color: 0xffcb6e });
  const stainedGlassGlowMat = new THREE.MeshBasicMaterial({ color: 0xffaa44 });
  const rockMat = createAnimeToonMaterial({
    color: 0x625a5b,
    map: textures.castleWallMossy.map,
    normalMap: textures.castleWallMossy.normalMap,
    normalScale: 0.95,
    roughness: 0.92,
    rimColor: 0xffcfa0,
    rimStrength: 0.2,
  });
  const volcanoRockMat = createAnimeToonMaterial({
    color: 0x3a2e34,
    roughness: 0.94,
    rimColor: 0xff8c42,
    rimStrength: 0.26,
  });
  const lavaGlowMat = new THREE.MeshBasicMaterial({ color: 0xff5a1f });
  const bannerTex = createRoyalBannerTexture();
  const royalBannerMat = createAnimeToonMaterial({
    map: bannerTex,
    roughness: 0.82,
    rimColor: 0xffcf88,
    rimStrength: 0.32,
  });
  const bannerOutlineMat = createOutlineMaterial(0x1b0b0f);
  const fireOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff621a,
    transparent: true,
    opacity: 0.92,
  });
  const fireInnerMat = new THREE.MeshBasicMaterial({
    color: 0xffe478,
  });

  // Animierte Wasser-Materialien für alle 3 konzentrischen Wasserringe
  const royalMoatWater = createCanalWaterMaterial(MOAT_INNER_R, MOAT_OUTER_R);
  const cityCanalWater = createCanalWaterMaterial(CANAL2_INNER_R, CANAL2_OUTER_R);
  const outerMoatWater = createCanalWaterMaterial(OUTER_MOAT_INNER_R, OUTER_MOAT_OUTER_R);

  // -------------------------------------------------------------------------
  // HILFSFUNKTIONEN: FREISTEHENDE 3D-BANNER & BRENNENDE RIESEN-FEUERSCHALEN
  // -------------------------------------------------------------------------
  const addCastleBanner = (
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    normalZ: 1 | -1,
    rotY = 0
  ) => {
    const holder = new THREE.Group();
    holder.position.set(x, y, z);
    holder.rotation.y = rotY;

    const standoff = 0.55;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, width + 0.65, 8), darkTimberMat);
    rod.rotation.z = Math.PI / 2;
    rod.position.set(0, 0, normalZ * standoff);
    rod.castShadow = true;
    holder.add(rod);

    for (const sx of [-width * 0.42, width * 0.42]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, standoff + 0.14), ironMat);
      arm.position.set(sx, 0, normalZ * (standoff * 0.5));
      holder.add(arm);
    }

    const pivot = new THREE.Group();
    pivot.position.set(0, -0.05, normalZ * standoff);
    const clothGeo = new THREE.BoxGeometry(width, height, 0.085);
    const cloth = new THREE.Mesh(clothGeo, royalBannerMat);
    cloth.position.y = -height / 2;
    cloth.castShadow = true;
    const outline = new THREE.Mesh(clothGeo, bannerOutlineMat);
    outline.scale.set(1.045, 1.02, 1.38);
    cloth.add(outline);
    pivot.add(cloth);
    holder.add(pivot);

    worldGroup.add(holder);
    banners.push({ mesh: pivot, normalZ, phase: x * 0.13 + z * 0.11 });
  };

  const addFireBrazier = (x: number, y: number, z: number, scale = 1.0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);

    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(1.15 * scale, 0.62 * scale, 0.85 * scale, 10), ironMat);
    bowl.position.y = 0.42 * scale;
    bowl.castShadow = true;
    g.add(bowl);

    const coals = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95 * scale, 0.72 * scale, 0.25 * scale, 10),
      lavaGlowMat
    );
    coals.position.y = 0.84 * scale;
    g.add(coals);

    const flameOuter = new THREE.Mesh(new THREE.ConeGeometry(0.92 * scale, 2.7 * scale, 7), fireOuterMat);
    flameOuter.position.y = 2.0 * scale;
    g.add(flameOuter);

    const flameInner = new THREE.Mesh(new THREE.ConeGeometry(0.48 * scale, 1.85 * scale, 6), fireInnerMat);
    flameInner.position.y = 1.68 * scale;
    g.add(flameInner);

    worldGroup.add(g);
    braziers.push({
      flameOuter,
      flameInner,
      phase: x * 0.21 + z * 0.19,
      origin: new THREE.Vector3(x, y + 1.4 * scale, z),
      scale,
    });
  };

  // -------------------------------------------------------------------------
  // 1. GRUNDFLÄCHE, STADT-INSELN & 3 KONZENTRISCHE WASSERRINGE
  // -------------------------------------------------------------------------
  textures.grass.map.repeat.set(95, 95);
  textures.grass.normalMap.repeat.set(95, 95);
  textures.grass.roughnessMap.repeat.set(95, 95);
  const meadow = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), grassMat);
  meadow.name = 'MainGround';
  meadow.rotation.x = -Math.PI / 2;
  meadow.position.y = 0;
  meadow.receiveShadow = true;
  worldGroup.add(meadow);
  walkableMeshes.push(meadow);

  // Innerer Markt- & Gilden-Ring (r = 96..142m, Oberfläche EXAKT auf y = ISLAND_Y = 0.2!)
  {
    const ringGeo = new THREE.RingGeometry(MOAT_OUTER_R, CANAL2_INNER_R, 96, 2);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMesh = new THREE.Mesh(ringGeo, cobbleMat);
    ringMesh.position.y = ISLAND_Y;
    ringMesh.receiveShadow = true;
    worldGroup.add(ringMesh);
    walkableMeshes.push(ringMesh);

    // Äußerer Altstadt-Ring (r = 158..211m, Oberfläche EXAKT auf y = ISLAND_Y = 0.2!)
    const outerCityGeo = new THREE.RingGeometry(CANAL2_OUTER_R, OUTER_WALL_R + 1.8, 108, 2);
    outerCityGeo.rotateX(-Math.PI / 2);
    const outerCityMesh = new THREE.Mesh(outerCityGeo, cobbleMat);
    outerCityMesh.position.y = ISLAND_Y;
    outerCityMesh.receiveShadow = true;
    worldGroup.add(outerCityMesh);
    walkableMeshes.push(outerCityMesh);

    // Kaimauern rund um den Burggraben & den 2. Stadtkanal (Oberkante genau auf ISLAND_Y!)
    for (const qR of [MOAT_OUTER_R, CANAL2_INNER_R, CANAL2_OUTER_R]) {
      const quayGeo = new THREE.CylinderGeometry(qR, qR, 1.5, 84, 1, true);
      const quay = new THREE.Mesh(quayGeo, castleMossyMat);
      quay.position.y = ISLAND_Y - 0.75;
      worldGroup.add(quay);
    }

    // Großer südlicher Gilden- & Marktplatz (Steinplatten-Schmuckfläche bündig auf ISLAND_Y + 0.004)
    const southPlaza = new THREE.Mesh(new THREE.CircleGeometry(24.5, 48), plazaStoneMat);
    southPlaza.rotation.x = -Math.PI / 2;
    southPlaza.position.set(0, ISLAND_Y + 0.004, 118);
    southPlaza.receiveShadow = true;
    worldGroup.add(southPlaza);
    walkableMeshes.push(southPlaza);

    // Gepflasterte Hauptstraßen nach N / S / O / W (bündig auf ISLAND_Y + 0.005 bzw. 0.01 draußen)
    for (const [rx, rz, rw, rd, ry] of [
      [0, 184, 13.0, 52, ISLAND_Y + 0.005],
      [0, -184, 13.0, 52, ISLAND_Y + 0.005],
      [184, 0, 52, 13.0, ISLAND_Y + 0.005],
      [-184, 0, 52, 13.0, ISLAND_Y + 0.005],
      [0, 275, 11.5, 102, 0.012],
      [0, -275, 11.5, 102, 0.012],
      [275, 0, 102, 11.5, 0.012],
      [-275, 0, 102, 11.5, 0.012],
    ] as [number, number, number, number, number][]) {
      const road = new THREE.Mesh(new THREE.PlaneGeometry(rw, rd), plazaStoneMat);
      road.rotation.x = -Math.PI / 2;
      road.position.set(rx, ry, rz);
      road.receiveShadow = true;
      worldGroup.add(road);
      walkableMeshes.push(road);
    }
  }

  // Die 3 animierten konzentrischen Wasserflächen (Burggraben, 2. Stadtkanal & äußerer Graben)
  {
    const addWaterRing = (rIn: number, rOut: number, mat: THREE.ShaderMaterial, yPos: number) => {
      const geo = new THREE.RingGeometry(rIn, rOut, 96, 4);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = yPos;
      worldGroup.add(mesh);
    };
    addWaterRing(MOAT_INNER_R - 2.0, MOAT_OUTER_R + 0.8, royalMoatWater.material, WATER_Y);
    addWaterRing(CANAL2_INNER_R - 0.5, CANAL2_OUTER_R + 0.5, cityCanalWater.material, WATER_Y);
    addWaterRing(OUTER_MOAT_INNER_R - 0.5, OUTER_MOAT_OUTER_R + 0.5, outerMoatWater.material, WATER_Y + 0.12);
  }

  // -------------------------------------------------------------------------
  // 2. DAS KOLOSSALE SCHLOSS DER KÖNIGLICHEN FEUER-DYNASTIE (r = 0..70m, y bis 84m!)
  //    Gestufter Festungsfelsen, äußerer & innerer Burghof, gotischer Prachtpalast,
  //    feurig rote Dächer, Zwillings-Türme, roter Feuer-Aquädukt & Riesen-Feuerschalen!
  // -------------------------------------------------------------------------
  {
    // 2A. Massiver gestufter Festungsfelsen (Tier 1: r=64..73m bis y=10.5m)
    const cragTier1 = new THREE.Mesh(new THREE.CylinderGeometry(64.5, 74.5, CASTLE_TIER1_Y + 1.5, 28), rockMat);
    cragTier1.position.set(0, (CASTLE_TIER1_Y - 1.5) / 2, 0);
    cragTier1.receiveShadow = true;
    cragTier1.castShadow = true;
    addEdgeContours(cragTier1, 32);
    worldGroup.add(cragTier1);
    cameraObstacleMeshes.push(cragTier1);

    // Äußerer Schloss-Burghof (bündig auf y = CASTLE_TIER1_Y = 10.5!)
    const outerBaileyDeck = new THREE.Mesh(new THREE.CircleGeometry(63.2, 48), plazaStoneMat);
    outerBaileyDeck.rotation.x = -Math.PI / 2;
    outerBaileyDeck.position.set(0, CASTLE_TIER1_Y, 0);
    outerBaileyDeck.receiveShadow = true;
    worldGroup.add(outerBaileyDeck);
    walkableMeshes.push(outerBaileyDeck);

    // Dramatische zerklüftete Felssporen rund um die Schlossklippe (wie im Konzeptbild!)
    const cragInsts: InstanceTransform[] = [];
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2 + 0.11;
      // Die 4 Königsbrücken-Zufahrten frei lassen!
      const cosA = Math.abs(Math.cos(ang));
      const sinA = Math.abs(Math.sin(ang));
      if (cosA > 0.94 || sinA > 0.94) continue;
      const dist = 67.5 + (i % 3) * 2.2;
      cragInsts.push({
        x: Math.cos(ang) * dist,
        y: 4.0 + (i % 3) * 1.6,
        z: Math.sin(ang) * dist,
        sx: 5.5 + (i % 4) * 1.4,
        sy: 6.2 + (i % 3) * 2.1,
        sz: 5.2 + (i % 3) * 1.3,
        ry: ang + i * 0.4,
      });
    }
    worldGroup.add(buildInstancedMesh(new THREE.DodecahedronGeometry(1, 0), rockMat, cragInsts, true, true));

    // Tier 1 HeightZone (begehbarer äußerer Burghof auf y = 10.5m)
    heightZones.push({
      minX: -64,
      maxX: 64,
      minZ: -64,
      maxZ: 64,
      getHeight: (x, z) => {
        const r = Math.hypot(x, z);
        if (r <= 64.0) return CASTLE_TIER1_Y;
        return 0;
      },
    });

    // 2B. Kolossale äußere Schloss-Festungsmauer (r = 62m, InstancedMesh + Zinnen + 8 Bastionstürme!)
    const cWallSegs: InstanceTransform[] = [];
    const cMerlons: InstanceTransform[] = [];
    const cWallCount = 36;
    const cWallH = 14.5;
    for (let i = 0; i < cWallCount; i++) {
      const ang = (i / cWallCount) * Math.PI * 2;
      const wx = Math.cos(ang) * CASTLE_WALL_R;
      const wz = Math.sin(ang) * CASTLE_WALL_R;
      // 4 riesige Schlossportale (N/S/O/W) offen lassen!
      const isGateGap =
        (Math.abs(wx) < 7.8 && Math.abs(wz) > 54) || (Math.abs(wz) < 7.8 && Math.abs(wx) > 54);
      if (isGateGap) continue;

      const rotY = Math.atan2(wx, wz);
      cWallSegs.push({ x: wx, y: CASTLE_TIER1_Y + cWallH / 2, z: wz, sx: 11.4, sy: cWallH, sz: 3.6, ry: rotY });
      // Begehbarer Mauer-Kollider auf Außenhof-Ebene
      colliders.push(createBoxCollider(wx, CASTLE_TIER1_Y + cWallH / 2, wz, 7.6, cWallH, 7.6));

      for (let m = -2; m <= 2; m++) {
        const tx = -Math.sin(ang) * (m * 2.1);
        const tz = Math.cos(ang) * (m * 2.1);
        cMerlons.push({
          x: wx + tx,
          y: CASTLE_TIER1_Y + cWallH + 1.0,
          z: wz + tz,
          sx: 1.25,
          sy: 2.0,
          sz: 1.5,
          ry: rotY,
        });
      }
    }
    const cWallInst = buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleWallMat, cWallSegs, true, true);
    worldGroup.add(cWallInst);
    cameraObstacleMeshes.push(cWallInst);
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleTrimMat, cMerlons, true, false));

    // 8 gigantische quadratische Bastionstürme rund um die Schlossmauer (mit brennenden Riesen-Feuerschalen & roten Bannern!)
    const buildCastleBastionTower = (x: number, z: number, width: number, topY: number, withBrazier: boolean) => {
      const h = topY;
      const body = new THREE.Mesh(new THREE.BoxGeometry(width, h, width), castleWallMat);
      body.position.set(x, h / 2, z);
      body.castShadow = true;
      body.receiveShadow = true;
      addEdgeContours(body, 28);
      worldGroup.add(body);
      cameraObstacleMeshes.push(body);
      colliders.push(createBoxCollider(x, h / 2, z, width + 0.3, h, width + 0.3));

      const crown = new THREE.Mesh(new THREE.BoxGeometry(width + 1.2, 1.8, width + 1.2), castleTrimMat);
      crown.position.set(x, topY + 0.9, z);
      crown.castShadow = true;
      worldGroup.add(crown);

      if (withBrazier) {
        addFireBrazier(x, topY + 1.8, z, 2.1);
      }

      // Freistehendes rotes Prachtbanner an der nach außen gerichteten Turmseite!
      const outRot = Math.atan2(x, z);
      const bx = x + Math.sin(outRot) * (width / 2);
      const bz = z + Math.cos(outRot) * (width / 2);
      addCastleBanner(bx, topY - 4.2, bz, 3.0, 9.6, 1, outRot);
    };

    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      buildCastleBastionTower(
        Math.cos(ang) * (CASTLE_WALL_R + 1.5),
        Math.sin(ang) * (CASTLE_WALL_R + 1.5),
        9.4,
        34.0,
        true
      );
    }

    // 4 Monumentale Schloss-Portale (N/S/O/W) mit Zwillingstürmen, geschmiedetem Fallgitter & 4 Königsbrücken!
    const buildRoyalPortalAndBridge = (
      id: string,
      label: string,
      dirX: number,
      dirZ: number
    ) => {
      const isNS = dirZ !== 0;
      const gx = dirX * CASTLE_WALL_R;
      const gz = dirZ * CASTLE_WALL_R;
      const tOff = 9.5;

      // Zwillingstürme am Schlossportal
      if (isNS) {
        buildCastleBastionTower(gx - tOff, gz, 8.6, 37.5, true);
        buildCastleBastionTower(gx + tOff, gz, 8.6, 37.5, true);
      } else {
        buildCastleBastionTower(gx, gz - tOff, 8.6, 37.5, true);
        buildCastleBastionTower(gx, gz + tOff, 8.6, 37.5, true);
      }

      // Monumentaler Torbogen + geschmiedetes Eisengitter (hochgezogen, sodass Kael durchlaufen kann!)
      const lintel = new THREE.Mesh(
        new THREE.BoxGeometry(isNS ? 16.0 : 5.2, 6.2, isNS ? 5.2 : 16.0),
        castleWallMat
      );
      lintel.position.set(gx, CASTLE_TIER1_Y + 12.2, gz);
      lintel.castShadow = true;
      addEdgeContours(lintel, 26);
      worldGroup.add(lintel);

      // Geschmiedete Fallgitter-Zacken oben im Torbogen
      for (let b = -3; b <= 3; b++) {
        const spike = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.2, 0.28), ironMat);
        spike.position.set(
          gx + (isNS ? b * 1.45 : 0),
          CASTLE_TIER1_Y + 8.6,
          gz + (isNS ? 0 : b * 1.45)
        );
        worldGroup.add(spike);
      }

      // 4 gewaltige, sanft ansteigende Königs-Bogenbrücken über den Burggraben (r = 62..97m, y = 10.5m -> 0.2m!)
      const startR = CASTLE_WALL_R;
      const endR = MOAT_OUTER_R + 1.5;
      const span = endR - startR;
      const width = 12.0;
      const segs = 14;
      const segLen = span / segs;

      for (let s = 0; s < segs; s++) {
        const t = (s + 0.5) / segs; // 0 = Schlossportal (y=10.5), 1 = Stadtplatz (y=0.2)
        const deckY = THREE.MathUtils.lerp(CASTLE_TIER1_Y, ISLAND_Y, t) + Math.sin(t * Math.PI) * 0.75;
        const rPos = startR + t * span;
        const sx = dirX * rPos;
        const sz = dirZ * rPos;

        const slab = new THREE.Mesh(
          new THREE.BoxGeometry(isNS ? width : segLen + 0.28, 0.6, isNS ? segLen + 0.28 : width),
          plazaStoneMat
        );
        slab.position.set(sx, deckY - 0.3, sz);
        slab.receiveShadow = true;
        slab.castShadow = true;
        worldGroup.add(slab);
        walkableMeshes.push(slab);

        for (const side of [-1, 1]) {
          const rail = new THREE.Mesh(
            new THREE.BoxGeometry(isNS ? 0.72 : segLen + 0.14, 1.35, isNS ? segLen + 0.14 : 0.72),
            castleTrimMat
          );
          rail.position.set(
            sx + (isNS ? side * (width / 2 - 0.36) : 0),
            deckY + 0.65,
            sz + (isNS ? 0 : side * (width / 2 - 0.36))
          );
          rail.castShadow = true;
          worldGroup.add(rail);
        }
      }

      // Hohe steinerne Brückenpfeiler im Burggraben
      for (const frac of [0.22, 0.5, 0.78]) {
        const rPos = startR + frac * span;
        const deckY = THREE.MathUtils.lerp(CASTLE_TIER1_Y, ISLAND_Y, frac) + Math.sin(frac * Math.PI) * 0.75;
        const pierH = deckY + 2.4;
        const pier = new THREE.Mesh(
          new THREE.BoxGeometry(isNS ? width + 0.6 : 2.6, pierH, isNS ? 2.6 : width + 0.6),
          castleMossyMat
        );
        pier.position.set(dirX * rPos, pierH / 2 - 2.0, dirZ * rPos);
        pier.castShadow = true;
        worldGroup.add(pier);
      }

      // Zwei Tor-Brückentürme am äußeren Brückenkopf (r = 95m, genau wie im Konzeptbild!)
      for (const side of [-1, 1]) {
        const btx = dirX * 95.5 + (isNS ? side * 8.4 : 0);
        const btz = dirZ * 95.5 + (isNS ? 0 : side * 8.4);
        const bt = new THREE.Mesh(new THREE.BoxGeometry(4.6, 13.5, 4.6), castleWallMat);
        bt.position.set(btx, ISLAND_Y + 6.75, btz);
        bt.castShadow = true;
        bt.receiveShadow = true;
        addEdgeContours(bt, 28);
        worldGroup.add(bt);
        colliders.push(createBoxCollider(btx, ISLAND_Y + 6.75, btz, 4.8, 13.5, 4.8));
        registerSolidFootprint(btx, btz, 2.7, 2.7);
        addFireBrazier(btx, ISLAND_Y + 13.5, btz, 0.95);
      }

      // Begehbare Brücken-HeightZone (stetig & exakt!)
      if (isNS) {
        const minZ = Math.min(dirZ * startR, dirZ * endR);
        const maxZ = Math.max(dirZ * startR, dirZ * endR);
        heightZones.push({
          minX: -width / 2,
          maxX: width / 2,
          minZ,
          maxZ,
          getHeight: (_x, z) => {
            const r = Math.abs(z);
            const t = THREE.MathUtils.clamp((r - startR) / span, 0, 1);
            return THREE.MathUtils.lerp(CASTLE_TIER1_Y, ISLAND_Y, t) + Math.sin(t * Math.PI) * 0.75;
          },
        });
      } else {
        const minX = Math.min(dirX * startR, dirX * endR);
        const maxX = Math.max(dirX * startR, dirX * endR);
        heightZones.push({
          minX,
          maxX,
          minZ: -width / 2,
          maxZ: width / 2,
          getHeight: (x) => {
            const r = Math.abs(x);
            const t = THREE.MathUtils.clamp((r - startR) / span, 0, 1);
            return THREE.MathUtils.lerp(CASTLE_TIER1_Y, ISLAND_Y, t) + Math.sin(t * Math.PI) * 0.75;
          },
        });
      }

      bridges.push({
        id,
        label,
        center: new THREE.Vector3(dirX * ((startR + endR) / 2), (CASTLE_TIER1_Y + ISLAND_Y) / 2 + 0.75, dirZ * ((startR + endR) / 2)),
        radius: 9.5,
      });
    };

    buildRoyalPortalAndBridge('royal_bridge_south', 'Südliche Königsbrücke', 0, 1);
    buildRoyalPortalAndBridge('royal_bridge_north', 'Nördliche Königsbrücke', 0, -1);
    buildRoyalPortalAndBridge('royal_bridge_east', 'Östliche Königsbrücke', 1, 0);
    buildRoyalPortalAndBridge('royal_bridge_west', 'Westliche Königsbrücke', -1, 0);

    // 2C. TIER 2 — INNERER KÖNIGLICHER BURGHOF (r = 0..44m, y = 19.0m) + MONUMENTALE PRACHTTREPPE!
    const tier2Base = new THREE.Mesh(
      new THREE.CylinderGeometry(44.5, 48.0, CASTLE_TIER2_Y - CASTLE_TIER1_Y, 32),
      castleWallMat
    );
    tier2Base.position.set(0, (CASTLE_TIER1_Y + CASTLE_TIER2_Y) / 2, -2);
    tier2Base.castShadow = true;
    tier2Base.receiveShadow = true;
    addEdgeContours(tier2Base, 28);
    worldGroup.add(tier2Base);
    cameraObstacleMeshes.push(tier2Base);

    const innerBaileyDeck = new THREE.Mesh(new THREE.CircleGeometry(43.8, 48), plazaStoneMat);
    innerBaileyDeck.rotation.x = -Math.PI / 2;
    innerBaileyDeck.position.set(0, CASTLE_TIER2_Y, -2);
    innerBaileyDeck.receiveShadow = true;
    worldGroup.add(innerBaileyDeck);
    walkableMeshes.push(innerBaileyDeck);

    heightZones.push({
      minX: -45,
      maxX: 45,
      minZ: -47,
      maxZ: 43,
      getHeight: (x, z) => (Math.hypot(x, z + 2) <= 44.2 ? CASTLE_TIER2_Y : CASTLE_TIER1_Y),
    });

    // Monumentale Pracht-Freitreppe von Tier 1 (z = 55.2, y = 10.5) bündig hinauf in den Inneren Burghof (z = 42.2, y = 19.0)!
    const stairStartZ = 55.2;
    const stairEndZ = 42.2;
    const stairW = 14.0;
    const stairCount = 20;
    const stairStepD = (stairStartZ - stairEndZ) / stairCount;
    for (let s = 0; s < stairCount; s++) {
      const t = (s + 1) / stairCount;
      const topY = THREE.MathUtils.lerp(CASTLE_TIER1_Y, CASTLE_TIER2_Y, t);
      const stepH = topY - CASTLE_TIER1_Y + 0.4;
      const sz = stairStartZ - (s + 0.5) * stairStepD;
      const step = new THREE.Mesh(new THREE.BoxGeometry(stairW, stepH, stairStepD + 0.12), plazaStoneMat);
      step.position.set(0, topY - stepH / 2, sz);
      step.receiveShadow = true;
      step.castShadow = true;
      worldGroup.add(step);
      walkableMeshes.push(step);
    }
    for (const side of [-1, 1]) {
      // Pracht-Säulen & lodernde Feuerschalen entlang der Königstreppe
      const railWall = new THREE.Mesh(new THREE.BoxGeometry(2.2, 6.2, stairStartZ - stairEndZ + 1.0), castleTrimMat);
      railWall.position.set(side * (stairW / 2 + 1.1), CASTLE_TIER1_Y + 3.1, (stairStartZ + stairEndZ) / 2);
      railWall.castShadow = true;
      worldGroup.add(railWall);
      colliders.push(
        createBoxCollider(side * (stairW / 2 + 1.1), CASTLE_TIER1_Y + 4.5, (stairStartZ + stairEndZ) / 2, 2.4, 11, stairStartZ - stairEndZ + 1.2)
      );
      addFireBrazier(side * (stairW / 2 + 1.1), CASTLE_TIER1_Y + 6.2, stairStartZ - 1.2, 1.15);
      addFireBrazier(side * (stairW / 2 + 1.1), CASTLE_TIER2_Y + 1.2, stairEndZ + 0.8, 1.35);
    }
    heightZones.push({
      minX: -stairW / 2,
      maxX: stairW / 2,
      minZ: stairEndZ,
      maxZ: stairStartZ,
      getHeight: (_x, z) => {
        const t = THREE.MathUtils.clamp((stairStartZ - z) / (stairStartZ - stairEndZ), 0, 1);
        return THREE.MathUtils.lerp(CASTLE_TIER1_Y, CASTLE_TIER2_Y, t);
      },
    });

    // 2D. KOLONNEN-SÄULENHALLE & GIGANTISCHER GOTISCH-ROMANISCHER KÖNIGSPALAST (y bis 84m!)
    const palaceZ = -14;
    // Mächtige Pracht-Säulen vor dem Palast-Innenhof
    for (const sx of [-19, -12, 12, 19]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.38, 13.5, 12), castleTrimMat);
      col.position.set(sx, CASTLE_TIER2_Y + 6.75, 11.5);
      col.castShadow = true;
      worldGroup.add(col);
      colliders.push(createBoxCollider(sx, CASTLE_TIER2_Y + 6.75, 11.5, 2.8, 13.5, 2.8));
      addFireBrazier(sx, CASTLE_TIER2_Y + 13.5, 11.5, 1.05);
    }

    // Hauptpalast-Kathedralenschiff (massiv & hoch, mit gotischen Strebepfeilern & feurig rotem Dach!)
    const palaceHall = new THREE.Mesh(new THREE.BoxGeometry(38, 28, 30), castleWallMat);
    palaceHall.position.set(0, CASTLE_TIER2_Y + 14, palaceZ);
    palaceHall.castShadow = true;
    palaceHall.receiveShadow = true;
    addEdgeContours(palaceHall, 26);
    worldGroup.add(palaceHall);
    cameraObstacleMeshes.push(palaceHall);
    colliders.push(createBoxCollider(0, CASTLE_TIER2_Y + 14, palaceZ, 38.6, 28, 30.6));

    // Feurig rotes Steildach + goldener Dachfirst auf dem Hauptpalast
    const palaceRoof = new THREE.Mesh(new THREE.ConeGeometry(28.5, 16.0, 4), fireRoofMat);
    palaceRoof.position.set(0, CASTLE_TIER2_Y + 36, palaceZ);
    palaceRoof.rotation.y = Math.PI / 4;
    palaceRoof.scale.set(1.02, 1.0, 0.85);
    palaceRoof.castShadow = true;
    worldGroup.add(palaceRoof);

    // Gotische Strebepfeiler & warm glühende Buntglas-Lanzettfenster an der Palastfront
    for (let i = -3; i <= 3; i++) {
      const bx = i * 5.2;
      const buttress = new THREE.Mesh(new THREE.BoxGeometry(1.5, 25, 2.8), castleTrimMat);
      buttress.position.set(bx, CASTLE_TIER2_Y + 12.5, palaceZ + 15.8);
      buttress.castShadow = true;
      worldGroup.add(buttress);
      if (i !== 0 && Math.abs(i) <= 2) {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 11.0), stainedGlassGlowMat);
        win.position.set(bx + (i < 0 ? 2.6 : -2.6), CASTLE_TIER2_Y + 14.5, palaceZ + 15.12);
        worldGroup.add(win);
      }
    }

    // Monumentale goldene Buntglas-Rosette über dem Palast-Portal!
    const roseTex = createRoseWindowTexture();
    const roseWin = new THREE.Mesh(
      new THREE.CircleGeometry(5.2, 28),
      new THREE.MeshBasicMaterial({ map: roseTex })
    );
    roseWin.position.set(0, CASTLE_TIER2_Y + 18.5, palaceZ + 15.22);
    worldGroup.add(roseWin);
    const roseRing = new THREE.Mesh(new THREE.TorusGeometry(5.45, 0.45, 8, 28), goldAccentMat);
    roseRing.position.set(0, CASTLE_TIER2_Y + 18.5, palaceZ + 15.26);
    worldGroup.add(roseRing);

    // Palast-Prachtbanner links & rechts vom Portal
    addCastleBanner(-10.5, CASTLE_TIER2_Y + 21.5, palaceZ + 15.1, 3.2, 11.5, 1, 0);
    addCastleBanner(10.5, CASTLE_TIER2_Y + 21.5, palaceZ + 15.1, 3.2, 11.5, 1, 0);

    // 5 MAJESTÄTISCHE THRON-TÜRME MIT FEURIG ROTEN SPITZDÄCHERN (Zentralturm erreicht y = 84m!)
    const buildRoyalSpire = (
      x: number,
      z: number,
      width: number,
      shaftH: number,
      roofH: number,
      hasTopFlame: boolean
    ) => {
      const baseY = CASTLE_TIER2_Y;
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(width, shaftH, width), castleWallMat);
      shaft.position.set(x, baseY + shaftH / 2, z);
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      addEdgeContours(shaft, 28);
      worldGroup.add(shaft);
      cameraObstacleMeshes.push(shaft);

      // Goldene Galerie-Krone unter dem Spitzdach
      const gallery = new THREE.Mesh(new THREE.BoxGeometry(width + 1.4, 2.2, width + 1.4), castleTrimMat);
      gallery.position.set(x, baseY + shaftH + 0.6, z);
      worldGroup.add(gallery);

      // Feurig rotes Spitzdach + goldener Turmknauf
      const roof = new THREE.Mesh(new THREE.ConeGeometry(width * 0.86, roofH, 4), fireRoofMat);
      roof.position.set(x, baseY + shaftH + 1.6 + roofH / 2, z);
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      worldGroup.add(roof);

      const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.35, 5.2, 8), goldAccentMat);
      finial.position.set(x, baseY + shaftH + 1.6 + roofH + 2.2, z);
      worldGroup.add(finial);

      // Leuchtende hohe Turmfenster auf allen 4 Seiten
      for (let side = 0; side < 4; side++) {
        const ang = (side * Math.PI) / 2;
        const win = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.24, shaftH * 0.28), windowGlowMat);
        win.position.set(
          x + Math.sin(ang) * (width / 2 + 0.08),
          baseY + shaftH * 0.76,
          z + Math.cos(ang) * (width / 2 + 0.08)
        );
        win.rotation.y = ang;
        worldGroup.add(win);
      }

      if (hasTopFlame) {
        addFireBrazier(x, baseY + shaftH + 1.8 + roofH * 0.55, z, 2.4);
      }
    };

    // Zentraler Großer Thron-Bergfried (y = 19 + 44 + 21 = 84m!)
    buildRoyalSpire(0, palaceZ - 4, 13.5, 44.0, 21.0, true);
    // 4 majestätische Flankentürme
    buildRoyalSpire(-20.5, palaceZ + 11.5, 8.8, 33.0, 15.5, false);
    buildRoyalSpire(20.5, palaceZ + 11.5, 8.8, 33.0, 15.5, true);
    buildRoyalSpire(-19.5, palaceZ - 14.5, 9.2, 37.0, 16.5, false);
    buildRoyalSpire(19.5, palaceZ - 14.5, 9.2, 37.0, 16.5, true);

    // 2E. IKONISCHER FEUER-ROTER SIGNAL-AQUÄDUKT & RIESEN-LEUCHTTURM IM OSTEN (wie rechts im Konzeptbild!)
    {
      const aqX = 43.0;
      const aqZ = 4.0;
      // 3 hohe rote Ziegel-Aquädukt-Pfeiler & Bögen vom Palast zum roten Feuerturm
      for (let i = 0; i < 3; i++) {
        const px = 24.5 + i * 6.2;
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(2.6, 36.0, 3.8), crimsonCastleBrickMat);
        pillar.position.set(px, CASTLE_TIER1_Y + 18.0, aqZ);
        pillar.castShadow = true;
        worldGroup.add(pillar);
        const bridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.4, 4.0), crimsonCastleBrickMat);
        bridgeBeam.position.set(px + 3.1, CASTLE_TIER1_Y + 34.5, aqZ);
        bridgeBeam.castShadow = true;
        worldGroup.add(bridgeBeam);
      }
      // Gewaltiger roter Signal-Feuerturm (Höhe y = 56m) mit GIGANTISCHER lodernder Feuerschale!
      const redTower = new THREE.Mesh(new THREE.BoxGeometry(9.6, 46.0, 9.6), crimsonCastleBrickMat);
      redTower.position.set(aqX, CASTLE_TIER1_Y + 23.0, aqZ);
      redTower.castShadow = true;
      redTower.receiveShadow = true;
      addEdgeContours(redTower, 28);
      worldGroup.add(redTower);
      colliders.push(createBoxCollider(aqX, CASTLE_TIER1_Y + 23.0, aqZ, 10.0, 46.0, 10.0));
      const redCrown = new THREE.Mesh(new THREE.BoxGeometry(11.4, 2.4, 11.4), castleTrimMat);
      redCrown.position.set(aqX, CASTLE_TIER1_Y + 46.5, aqZ);
      worldGroup.add(redCrown);
      addFireBrazier(aqX, CASTLE_TIER1_Y + 47.7, aqZ, 3.6);
    }
  }

  // -------------------------------------------------------------------------
  // 3. ZWEITER KONZENTRISCHER STADTKANAL (r = 142..158m): 8 STEINBRÜCKEN & HAFENSTEG
  // -------------------------------------------------------------------------
  const buildCanal2Bridge = (id: string, label: string, angle: number, width = 9.4) => {
    const startR = CANAL2_INNER_R - 1.2;
    const endR = CANAL2_OUTER_R + 1.2;
    const span = endR - startR;
    const midR = (startR + endR) * 0.5;
    const archRise = 1.45;
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const cx = dirX * midR;
    const cz = dirZ * midR;

    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    g.rotation.y = Math.atan2(dirX, dirZ);

    const segs = 8;
    const segLen = span / segs;
    for (let i = 0; i < segs; i++) {
      const t = (i + 0.5) / segs;
      const deckY = ISLAND_Y + Math.sin(t * Math.PI) * archRise;
      const lz = -span / 2 + t * span;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(width, 0.48, segLen + 0.16), plazaStoneMat);
      slab.position.set(0, deckY - 0.24, lz);
      slab.receiveShadow = true;
      slab.castShadow = true;
      g.add(slab);
      walkableMeshes.push(slab);

      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.98, segLen + 0.08), castleTrimMat);
        rail.position.set(side * (width / 2 - 0.28), deckY + 0.48, lz);
        g.add(rail);
      }
    }

    for (const pz of [-5.0, 0, 5.0]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(width + 0.35, 3.2, 1.4), castleMossyMat);
      pier.position.set(0, WATER_Y + 0.5, pz);
      g.add(pier);
    }

    worldGroup.add(g);
    bridges.push({ id, label, center: new THREE.Vector3(cx, ISLAND_Y + archRise, cz), radius: 8.0 });

    heightZones.push({
      minX: Math.min(dirX * startR, dirX * endR) - 6.0,
      maxX: Math.max(dirX * startR, dirX * endR) + 6.0,
      minZ: Math.min(dirZ * startR, dirZ * endR) - 6.0,
      maxZ: Math.max(dirZ * startR, dirZ * endR) + 6.0,
      getHeight: (x, z) => {
        const along = x * dirX + z * dirZ;
        const perp = Math.abs(-x * dirZ + z * dirX);
        if (perp <= width * 0.54 && along >= startR && along <= endR) {
          const t = THREE.MathUtils.clamp((along - startR) / span, 0, 1);
          return ISLAND_Y + Math.sin(t * Math.PI) * archRise;
        }
        const r = Math.hypot(x, z);
        if ((r >= MOAT_OUTER_R && r <= CANAL2_INNER_R) || (r >= CANAL2_OUTER_R && r <= OUTER_WALL_R + 1.8)) {
          return ISLAND_Y;
        }
        return 0;
      },
    });
  };

  // 4 Haupt-Kanalbrücken + 4 Diagonal-Kanalbrücken rund um den 2. Stadtkanal!
  const canal2BridgeAngles = [0, Math.PI / 2, Math.PI, -Math.PI / 2, Math.PI / 4, (3 * Math.PI) / 4, -(3 * Math.PI) / 4, -Math.PI / 4];
  const canal2BridgeMeta: [string, string, number, number][] = [
    ['canal_bridge_south', 'Südliche Markt-Kanalbrücke', Math.PI / 2, 11.4],
    ['canal_bridge_north', 'Nördliche Kanalbrücke', -Math.PI / 2, 11.4],
    ['canal_bridge_east', 'Östliche Hafen-Kanalbrücke', 0, 11.4],
    ['canal_bridge_west', 'Westliche Abtei-Kanalbrücke', Math.PI, 11.4],
    ['canal_bridge_se', 'Südost-Handelsbrücke', Math.PI / 4, 8.2],
    ['canal_bridge_sw', 'Südwest-Bogenbrücke', (3 * Math.PI) / 4, 8.2],
    ['canal_bridge_nw', 'Nordwest-Bogenbrücke', -(3 * Math.PI) / 4, 8.2],
    ['canal_bridge_ne', 'Nordost-Bogenbrücke', -Math.PI / 4, 8.2],
  ];
  for (const [bid, blabel, bang, bw] of canal2BridgeMeta) {
    buildCanal2Bridge(bid, blabel, bang, bw);
  }

  // Südost-Hafensteg am Burggraben (Kapitel 2: Schatten-Spuren untersuchen!)
  const harborClueAngle = 0.62;
  let harborClue!: WorldData['harborClue'];
  {
    const dirX = Math.cos(harborClueAngle);
    const dirZ = Math.sin(harborClueAngle);
    const pierOuterR = MOAT_OUTER_R + 1.0;
    const pierInnerR = MOAT_OUTER_R - 9.0;
    const midR = (pierOuterR + pierInnerR) * 0.5;
    const pierGroup = new THREE.Group();
    pierGroup.position.set(dirX * midR, 0, dirZ * midR);
    pierGroup.rotation.y = Math.atan2(dirX, dirZ);

    const deck = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.34, 10.6), woodMat);
    deck.position.y = ISLAND_Y - 0.17;
    deck.receiveShadow = true;
    deck.castShadow = true;
    pierGroup.add(deck);
    walkableMeshes.push(deck);

    for (const side of [-2.4, 2.4]) {
      for (const pz of [-4.4, 0, 4.4]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 2.6, 8), darkTimberMat);
        post.position.set(side, 0.35, pz);
        pierGroup.add(post);
      }
    }
    worldGroup.add(pierGroup);

    heightZones.push({
      minX: Math.min(dirX * pierOuterR, dirX * pierInnerR) - 4.5,
      maxX: Math.max(dirX * pierOuterR, dirX * pierInnerR) + 4.5,
      minZ: Math.min(dirZ * pierOuterR, dirZ * pierInnerR) - 4.5,
      maxZ: Math.max(dirZ * pierOuterR, dirZ * pierInnerR) + 4.5,
      getHeight: (x, z) => {
        const along = x * dirX + z * dirZ;
        const perp = Math.abs(-x * dirZ + z * dirX);
        if (perp <= 3.1 && along >= pierInnerR && along <= pierOuterR) return ISLAND_Y;
        const r = Math.hypot(x, z);
        if (r >= MOAT_OUTER_R && r <= CANAL2_INNER_R) return ISLAND_Y;
        return 0;
      },
    });

    // Leuchtende violette Schatten-Kristalle als Story-Spur am Ende des Stegs
    const cluePos = new THREE.Vector3(dirX * (pierInnerR + 1.8), ISLAND_Y + 0.04, dirZ * (pierInnerR + 1.8));
    const clueGroup = new THREE.Group();
    clueGroup.position.copy(cluePos);
    const crystalMat = createAnimeToonMaterial({
      color: 0x9333ea,
      emissive: 0xa855f7,
      emissiveIntensity: 1.0,
      rimColor: 0xf5d0fe,
      rimStrength: 0.9,
    });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.28 + (i % 2) * 0.14, 0), crystalMat);
      shard.scale.set(0.65, 1.9, 0.65);
      shard.position.set(Math.cos(a) * 0.65, 0.45, Math.sin(a) * 0.65);
      shard.rotation.set((i % 2 ? 1 : -1) * 0.25, a, 0.18);
      clueGroup.add(shard);
    }
    const clueRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.35, 24),
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    clueRing.rotation.x = -Math.PI / 2;
    clueRing.position.y = 0.05;
    clueGroup.add(clueRing);
    worldGroup.add(clueGroup);

    harborClue = {
      id: 'harbor_shadow_clue',
      label: 'Schatten-Kristallspuren am Hafensteg',
      position: cluePos,
      group: clueGroup,
    };
  }

  // 34 Vertäute Segel- & Ruderboote im Burggraben & 2. Stadtkanal!
  {
    const sailMat = createAnimeToonMaterial({ color: 0xf5ead2, roughness: 0.88, side: THREE.DoubleSide });
    const spawnBoat = (r: number, ang: number, hasSail: boolean) => {
      const g = new THREE.Group();
      const bx = Math.cos(ang) * r;
      const bz = Math.sin(ang) * r;
      g.position.set(bx, WATER_Y + 0.14, bz);
      g.rotation.y = ang + Math.PI / 2 + (hasSail ? 0.12 : -0.15);

      const hull = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.68, hasSail ? 4.8 : 3.4), woodMat);
      hull.castShadow = true;
      g.add(hull);
      const bow = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.4, 4), darkTimberMat);
      bow.rotation.x = Math.PI / 2;
      bow.rotation.y = Math.PI / 4;
      bow.position.z = hasSail ? 2.95 : 2.15;
      g.add(bow);

      if (hasSail) {
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 4.6, 6), darkTimberMat);
        mast.position.y = 2.4;
        g.add(mast);
        const sail = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 3.0), sailMat);
        sail.position.set(0, 2.7, 0.25);
        g.add(sail);
      }

      worldGroup.add(g);
      boats.push({ group: g, baseY: WATER_Y + 0.14, phase: ang * 3.1 + r * 0.1 });
    };

    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2 + 0.18;
      if (Math.abs(Math.cos(ang)) > 0.94 || Math.abs(Math.sin(ang)) > 0.94) continue;
      if (Math.abs(ang - harborClueAngle) < 0.14) continue;
      spawnBoat(78 + (i % 3) * 5.2, ang, i % 2 === 0);
    }
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2 + 0.09;
      let tooClose = false;
      for (const ba of canal2BridgeAngles) {
        const diff = Math.abs(Math.atan2(Math.sin(ang - ba), Math.cos(ang - ba)));
        if (diff < 0.11) tooClose = true;
      }
      if (tooClose) continue;
      spawnBoat(150.0, ang, i % 3 === 0);
    }
  }

  // -------------------------------------------------------------------------
  // 4. MARKANTE WAHRZEICHEN IM INNEREN RING: BRUNNEN, GILDENHAUS, SCHMIEDE & ABTEI
  // -------------------------------------------------------------------------
  // 4A. Prachtvoller Königs-Dorfbrunnen am Südplatz (0, 0.2, 108)
  {
    const fx = 0;
    const fz = 108.0;
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.9, 1.15, 16), castleTrimMat);
    basin.position.set(fx, ISLAND_Y + 0.57, fz);
    basin.castShadow = true;
    basin.receiveShadow = true;
    worldGroup.add(basin);
    const fWater = new THREE.Mesh(new THREE.CircleGeometry(3.85, 20), royalMoatWater.material);
    fWater.rotation.x = -Math.PI / 2;
    fWater.position.set(fx, ISLAND_Y + 1.02, fz);
    worldGroup.add(fWater);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 1.15, 3.8, 12), castleTrimMat);
    spire.position.set(fx, ISLAND_Y + 2.1, fz);
    spire.castShadow = true;
    worldGroup.add(spire);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 0.55, 0.72, 12), goldAccentMat);
    bowl.position.set(fx, ISLAND_Y + 3.8, fz);
    worldGroup.add(bowl);
    colliders.push(createBoxCollider(fx, ISLAND_Y + 1.5, fz, 9.2, 3.6, 9.2));
    registerSolidFootprint(fx, fz, 5.2, 5.2);
  }

  // 4B. Abenteurer-Gildenhaus (-24, 0.2, 118)
  {
    const gx = -24;
    const gz = 118;
    const base = new THREE.Mesh(new THREE.BoxGeometry(12.5, 4.6, 10.5), castleWallMat);
    base.position.set(gx, ISLAND_Y + 2.3, gz);
    base.castShadow = true;
    base.receiveShadow = true;
    worldGroup.add(base);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(13.2, 4.4, 11.2), plasterCreamMat);
    upper.position.set(gx, ISLAND_Y + 6.8, gz);
    upper.castShadow = true;
    worldGroup.add(upper);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(9.8, 5.2, 4), fireRoofMat);
    roof.position.set(gx, ISLAND_Y + 11.5, gz);
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    worldGroup.add(roof);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.4, 2.2), goldAccentMat);
    sign.position.set(gx + 6.9, ISLAND_Y + 4.4, gz);
    worldGroup.add(sign);
    addCastleBanner(gx + 6.65, ISLAND_Y + 7.2, gz, 1.6, 4.2, 1, Math.PI / 2);
    colliders.push(createBoxCollider(gx, ISLAND_Y + 5, gz, 13.0, 10.5, 11.0));
    cameraObstacleMeshes.push(base, upper);
    registerSolidFootprint(gx, gz, 7.2, 6.2);
  }

  // 4C. Meisterschmied Torbens Schmiede (+24, 0.2, 118) mit glühender Esse & Funken!
  {
    const sx = 24;
    const sz = 118;
    const forgeHouse = new THREE.Mesh(new THREE.BoxGeometry(11.0, 4.8, 9.6), castleMossyMat);
    forgeHouse.position.set(sx + 2.5, ISLAND_Y + 2.4, sz);
    forgeHouse.castShadow = true;
    forgeHouse.receiveShadow = true;
    worldGroup.add(forgeHouse);
    const forgeRoof = new THREE.Mesh(new THREE.ConeGeometry(8.5, 4.4, 4), slateRoofMat);
    forgeRoof.position.set(sx + 2.5, ISLAND_Y + 7.0, sz);
    forgeRoof.rotation.y = Math.PI / 4;
    worldGroup.add(forgeRoof);
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(2.4, 9.5, 2.4), castleWallMat);
    chimney.position.set(sx + 5.2, ISLAND_Y + 4.75, sz - 2.2);
    chimney.castShadow = true;
    worldGroup.add(chimney);

    // Offene Esse + Amboss vor der Schmiede (sauberer Abstand!)
    const hearth = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.5, 2.2), castleWallMat);
    hearth.position.set(sx - 4.4, ISLAND_Y + 0.75, sz - 1.4);
    worldGroup.add(hearth);
    addFireBrazier(sx - 4.4, ISLAND_Y + 1.5, sz - 1.4, 0.68);
    const anvil = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.85, 0.55), ironMat);
    anvil.position.set(sx - 5.2, ISLAND_Y + 0.42, sz + 1.4);
    anvil.castShadow = true;
    worldGroup.add(anvil);

    colliders.push(createBoxCollider(sx + 2.5, ISLAND_Y + 4, sz, 11.4, 9.0, 10.0));
    colliders.push(createBoxCollider(sx - 4.4, ISLAND_Y + 1.2, sz - 1.4, 2.8, 2.6, 2.4));
    cameraObstacleMeshes.push(forgeHouse);
    registerSolidFootprint(sx + 0.5, sz, 8.2, 6.2);
  }

  // 4D. Westliche gotische Stadt-Abtei (-118, 0.2, 18) — wie links im Konzeptbild!
  {
    const ax = -118;
    const az = 18;
    const nave = new THREE.Mesh(new THREE.BoxGeometry(14, 13, 22), castleTrimMat);
    nave.position.set(ax, ISLAND_Y + 6.5, az);
    nave.castShadow = true;
    nave.receiveShadow = true;
    addEdgeContours(nave, 28);
    worldGroup.add(nave);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(13.5, 7.5, 4), slateRoofMat);
    roof.position.set(ax, ISLAND_Y + 16.5, az);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(0.85, 1.0, 1.32);
    worldGroup.add(roof);
    const steeple = new THREE.Mesh(new THREE.BoxGeometry(5.6, 22, 5.6), castleTrimMat);
    steeple.position.set(ax, ISLAND_Y + 11, az - 8);
    steeple.castShadow = true;
    worldGroup.add(steeple);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(4.4, 11, 4), slateRoofMat);
    spire.position.set(ax, ISLAND_Y + 27.5, az - 8);
    spire.rotation.y = Math.PI / 4;
    worldGroup.add(spire);
    colliders.push(createBoxCollider(ax, ISLAND_Y + 9, az, 14.8, 18, 22.8));
    cameraObstacleMeshes.push(nave, steeple);
    registerSolidFootprint(ax, az, 8.5, 12.5);
  }

  // -------------------------------------------------------------------------
  // 5. DICHTE 5x RINGSTADT: ~310 MEHRSTÖCKIGE FACHWERKHÄUSER (INSTANCEDMESH!)
  // -------------------------------------------------------------------------
  {
    const baseInsts: InstanceTransform[] = [];
    const upperCreamInsts: InstanceTransform[] = [];
    const upperOchreInsts: InstanceTransform[] = [];
    const upperTerraInsts: InstanceTransform[] = [];
    const timberInsts: InstanceTransform[] = [];
    const roofRedInsts: InstanceTransform[] = [];
    const roofSlateInsts: InstanceTransform[] = [];
    const winInsts: InstanceTransform[] = [];
    const chimneyInsts: InstanceTransform[] = [];

    const addInstancedHouse = (x: number, z: number, ry: number, w: number, h: number, d: number, seed: number) => {
      const baseH = h * 0.44;
      const upperH = h * 0.56;
      const roofH = 2.6 + (seed % 3) * 0.65;

      baseInsts.push({ x, y: ISLAND_Y + baseH / 2, z, sx: w, sy: baseH, sz: d, ry });
      const upperBucket = seed % 3 === 0 ? upperCreamInsts : seed % 3 === 1 ? upperOchreInsts : upperTerraInsts;
      upperBucket.push({ x, y: ISLAND_Y + baseH + upperH / 2, z, sx: w + 0.55, sy: upperH, sz: d + 0.55, ry });
      // Fachwerk-Gürtelbalken
      timberInsts.push({ x, y: ISLAND_Y + baseH, z, sx: w + 0.72, sy: 0.34, sz: d + 0.72, ry });
      timberInsts.push({ x, y: ISLAND_Y + baseH + upperH - 0.15, z, sx: w + 0.74, sy: 0.3, sz: d + 0.74, ry });

      const roofBucket = seed % 4 === 0 ? roofSlateInsts : roofRedInsts;
      roofBucket.push({
        x,
        y: ISLAND_Y + h + roofH / 2 - 0.1,
        z,
        sx: Math.max(w, d) * 0.86,
        sy: roofH,
        sz: Math.max(w, d) * 0.86,
        ry: ry + Math.PI / 4,
      });

      // Warm glühendes Abendfenster an der Straßenfront
      const cosR = Math.cos(ry);
      const sinR = Math.sin(ry);
      const frontOff = d / 2 + 0.34;
      winInsts.push({
        x: x + sinR * frontOff,
        y: ISLAND_Y + baseH + upperH * 0.48,
        z: z + cosR * frontOff,
        sx: w * 0.36,
        sy: 1.15,
        sz: 0.12,
        ry,
      });

      if (seed % 2 === 0) {
        chimneyInsts.push({
          x: x + cosR * (w * 0.22),
          y: ISLAND_Y + h + roofH * 0.72,
          z: z - sinR * (w * 0.22),
          sx: 0.85,
          sy: 2.6,
          sz: 0.85,
          ry,
        });
      }

      const halfSpan = Math.max(w, d) * 0.52;
      colliders.push(createBoxCollider(x, ISLAND_Y + h / 2, z, w + 0.3, h, d + 0.3));
      registerSolidFootprint(x, z, halfSpan, halfSpan);
    };

    const isRoadOrLandmarkBlocked = (x: number, z: number): boolean => {
      // 4 Hauptstraßen + Diagonal-Kanalbrücken-Zufahrten frei halten!
      if (Math.abs(x) < 11.5 || Math.abs(z) < 11.5) return true;
      // Südlicher Gilden- & Marktplatz frei halten!
      if (Math.hypot(x, z - 118) < 34.0) return true;
      // West-Abtei frei halten!
      if (Math.hypot(x + 118, z - 18) < 20.0) return true;
      // Hafensteg-Zufahrt im Südosten frei halten!
      const ang = Math.atan2(z, x);
      const r = Math.hypot(x, z);
      if (Math.abs(ang - harborClueAngle) < 0.13 && r < 118) return true;
      // Diagonal-Brücken-Gassen frei halten!
      for (const dAng of [Math.PI / 4, (3 * Math.PI) / 4, -(3 * Math.PI) / 4, -Math.PI / 4]) {
        const diff = Math.abs(Math.atan2(Math.sin(ang - dAng), Math.cos(ang - dAng)));
        if (diff < 0.085 && r > 128 && r < 176) return true;
      }
      return false;
    };

    let hSeed = 1;
    // Konzentrische Häuserreihen im Inneren Ring (r = 107m, 121m, 134m) & Äußeren Altstadt-Ring (r = 167m, 181m, 195m)!
    const houseRings: [number, number][] = [
      [108.0, 44],
      [122.0, 52],
      [134.5, 58],
      [168.0, 68],
      [182.5, 74],
      [196.5, 78],
    ];
    for (const [ringR, slots] of houseRings) {
      for (let i = 0; i < slots; i++) {
        const ang = (i / slots) * Math.PI * 2 + (ringR % 10) * 0.015;
        const hx = Math.cos(ang) * ringR;
        const hz = Math.sin(ang) * ringR;
        if (isRoadOrLandmarkBlocked(hx, hz)) continue;

        const w = 6.2 + (hSeed % 3) * 1.15;
        const d = 5.8 + ((hSeed + 1) % 3) * 1.05;
        const h = 6.6 + (hSeed % 4) * 1.35;
        const faceCenter = Math.atan2(-hx, -hz);
        addInstancedHouse(hx, hz, faceCenter, w, h, d, hSeed++);
      }
    }

    const baseInstMesh = buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleMossyMat, baseInsts, true, true);
    worldGroup.add(baseInstMesh);
    cameraObstacleMeshes.push(baseInstMesh);
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), plasterCreamMat, upperCreamInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), plasterOchreMat, upperOchreInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), plasterTerraMat, upperTerraInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), darkTimberMat, timberInsts, false, true));
    worldGroup.add(buildInstancedMesh(new THREE.ConeGeometry(1, 1, 4), roofTileMat, roofRedInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.ConeGeometry(1, 1, 4), slateRoofMat, roofSlateInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), windowGlowMat, winInsts, false, false));
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleWallMat, chimneyInsts, true, false));
  }

  // -------------------------------------------------------------------------
  // 6. MARKTPLATZ-STÄNDE, KARREN, KISTEN, FÄSSER & LATERNEN (STRIKTER >= 0.65m ABSTAND!)
  // -------------------------------------------------------------------------
  {
    const awningMats = [
      createAnimeToonMaterial({ map: createAwningStripeTexture('#b91c1c'), roughness: 0.85, side: THREE.DoubleSide }),
      createAnimeToonMaterial({ map: createAwningStripeTexture('#d97706'), roughness: 0.85, side: THREE.DoubleSide }),
      createAnimeToonMaterial({ map: createAwningStripeTexture('#1d4ed8'), roughness: 0.85, side: THREE.DoubleSide }),
      createAnimeToonMaterial({ map: createAwningStripeTexture('#15803d'), roughness: 0.85, side: THREE.DoubleSide }),
    ];

    const addMarketStall = (x: number, z: number, ry: number, colorIdx: number) => {
      if (!isClearForProp(x, z, 2.5, 0.7)) return;
      const g = new THREE.Group();
      g.position.set(x, ISLAND_Y, z);
      g.rotation.y = ry;

      const counter = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.05, 1.85), woodMat);
      counter.position.y = 0.52;
      counter.castShadow = true;
      counter.receiveShadow = true;
      g.add(counter);

      for (const px of [-1.95, 1.95]) {
        for (const pz of [-0.82, 0.82]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 2.85, 6), darkTimberMat);
          post.position.set(px, 1.42, pz);
          g.add(post);
        }
      }
      const awning = new THREE.Mesh(new THREE.BoxGeometry(4.65, 0.14, 2.55), awningMats[colorIdx % awningMats.length]);
      awning.position.set(0, 2.86, 0.08);
      awning.rotation.x = 0.2;
      awning.castShadow = true;
      g.add(awning);

      // Obst-/Gewürzkörbe auf dem Tresen
      for (let i = -1; i <= 1; i++) {
        const goods = new THREE.Mesh(
          new THREE.SphereGeometry(0.32, 8, 6),
          createAnimeToonMaterial({ color: i === 0 ? 0xf59e0b : i < 0 ? 0xdc2626 : 0x65a30d, roughness: 0.85 })
        );
        goods.scale.set(1.2, 0.65, 1.1);
        goods.position.set(i * 1.15, 1.18, 0);
        g.add(goods);
      }

      worldGroup.add(g);
      colliders.push(createBoxCollider(x, ISLAND_Y + 1.4, z, 4.4, 2.8, 2.2));
      registerSolidFootprint(x, z, 2.4, 1.4);
    };

    // Belebt den Süd-Marktplatz + Markt-Alleen (alle Positionen garantiert >= 0.7m von jeder Wand entfernt!)
    const stallPlacements: [number, number, number, number][] = [
      [-13.5, 108.5, Math.PI * 0.28, 0],
      [13.5, 108.5, -Math.PI * 0.28, 1],
      [-14.5, 126.5, Math.PI * 0.62, 2],
      [14.5, 126.5, -Math.PI * 0.62, 3],
      [-11.0, 134.5, Math.PI, 1],
      [11.0, 134.5, Math.PI, 0],
      [-112.0, -2.0, Math.PI * 0.5, 2],
      [112.0, 14.0, -Math.PI * 0.5, 0],
      [112.0, -14.0, -Math.PI * 0.5, 3],
      [14.0, -112.0, 0, 1],
      [-14.0, -112.0, 0, 2],
    ];
    for (const [sx, sz, sry, sc] of stallPlacements) {
      addMarketStall(sx, sz, sry, sc);
    }

    // Sauber platzierte Händler-Karren (strikte >= 0.75m Kollisionsprüfung gegen ALLE Gebäude & Mauern!)
    const addWoodenCart = (x: number, z: number, ry: number) => {
      if (!isClearForProp(x, z, 2.2, 0.8)) return;
      const g = new THREE.Group();
      g.position.set(x, ISLAND_Y, z);
      g.rotation.y = ry;

      const bed = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.82, 3.2), woodMat);
      bed.position.y = 0.96;
      bed.castShadow = true;
      g.add(bed);
      for (const wx of [-1.06, 1.06]) {
        const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.08, 6, 12), darkTimberMat);
        wheel.rotation.y = Math.PI / 2;
        wheel.position.set(wx, 0.58, 0);
        g.add(wheel);
      }
      const cargo = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.72, 1.65), plasterOchreMat);
      cargo.position.set(0, 1.56, -0.2);
      g.add(cargo);

      worldGroup.add(g);
      colliders.push(createBoxCollider(x, ISLAND_Y + 1.0, z, 2.4, 2.0, 3.2));
      registerSolidFootprint(x, z, 1.6, 2.0);
    };

    for (const [cx, cz, cry] of [
      [-12.5, 117.5, 0.25],
      [12.5, 117.5, -0.35],
      [9.5, 174.0, 0.15],
      [-9.5, 174.0, -0.2],
      [174.0, 10.5, Math.PI / 2],
      [-174.0, -10.5, Math.PI / 2],
      [10.5, -174.0, 0.1],
    ] as [number, number, number][]) {
      addWoodenCart(cx, cz, cry);
    }

    // Instanzierte Kisten, Fässer & warm leuchtende Straßenlaternen (alle mit isClearForProp >= 0.75m geprüft!)
    const crateInsts: InstanceTransform[] = [];
    const barrelInsts: InstanceTransform[] = [];
    const postInsts: InstanceTransform[] = [];
    const bulbInsts: InstanceTransform[] = [];

    for (let i = 0; i < 64; i++) {
      const ang = (i / 64) * Math.PI * 2;
      const ringR = i % 2 === 0 ? 100.5 : 162.5;
      const lx = Math.cos(ang) * ringR;
      const lz = Math.sin(ang) * ringR;
      if (isClearForProp(lx, lz, 0.5, 0.75)) {
        postInsts.push({ x: lx, y: ISLAND_Y + 2.2, z: lz, sx: 0.16, sy: 4.4, sz: 0.16, ry: 0 });
        bulbInsts.push({ x: lx, y: ISLAND_Y + 4.55, z: lz, sx: 0.42, sy: 0.56, sz: 0.42, ry: 0 });
      }
    }

    // Kisten- & Fässer-Gruppen an freien Gassenplätzen
    for (let i = 0; i < 42; i++) {
      const ang = (i / 42) * Math.PI * 2 + 0.08;
      const r = i % 2 === 0 ? 102.5 : 163.5;
      const px = Math.cos(ang) * r;
      const pz = Math.sin(ang) * r;
      if (!isClearForProp(px, pz, 1.15, 0.75)) continue;
      if (i % 2 === 0) {
        crateInsts.push({ x: px, y: ISLAND_Y + 0.55, z: pz, sx: 1.1, sy: 1.1, sz: 1.1, ry: ang });
        crateInsts.push({ x: px + 0.22, y: ISLAND_Y + 1.5, z: pz - 0.18, sx: 0.82, sy: 0.82, sz: 0.82, ry: ang + 0.4 });
      } else {
        barrelInsts.push({ x: px, y: ISLAND_Y + 0.55, z: pz, sx: 0.52, sy: 1.1, sz: 0.52, ry: 0 });
        barrelInsts.push({ x: px + 0.75, y: ISLAND_Y + 0.55, z: pz + 0.25, sx: 0.5, sy: 1.05, sz: 0.5, ry: 0 });
      }
      registerSolidFootprint(px, pz, 1.0, 1.0);
    }

    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), woodMat, crateInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.CylinderGeometry(1, 0.9, 1, 8), darkTimberMat, barrelInsts, true, true));
    worldGroup.add(buildInstancedMesh(new THREE.CylinderGeometry(1, 1.2, 1, 6), ironMat, postInsts, true, false));
    worldGroup.add(buildInstancedMesh(new THREE.OctahedronGeometry(1, 0), windowGlowMat, bulbInsts, false, false));
  }

  // -------------------------------------------------------------------------
  // 7. MASSIVE ÄUSSERE RINGMAUER (r = 210m) MIT 24 BRENNENDEN WACHTÜRMEN & TOREN!
  // -------------------------------------------------------------------------
  {
    const wallSegs: InstanceTransform[] = [];
    const merlons: InstanceTransform[] = [];
    const segCount = 96;
    const wallH = 14.5;
    for (let i = 0; i < segCount; i++) {
      const ang = (i / segCount) * Math.PI * 2;
      const wx = Math.cos(ang) * OUTER_WALL_R;
      const wz = Math.sin(ang) * OUTER_WALL_R;
      const isGate =
        (Math.abs(wx) < 11.0 && Math.abs(wz) > 195) || (Math.abs(wz) < 11.0 && Math.abs(wx) > 195);
      if (isGate) continue;

      const rotY = Math.atan2(wx, wz);
      wallSegs.push({ x: wx, y: wallH / 2, z: wz, sx: 14.5, sy: wallH, sz: 4.4, ry: rotY });
      colliders.push(createBoxCollider(wx, wallH / 2, wz, 10.5, wallH, 10.5));

      for (let m = -2; m <= 2; m++) {
        const tx = -Math.sin(ang) * (m * 2.5);
        const tz = Math.cos(ang) * (m * 2.5);
        merlons.push({ x: wx + tx, y: wallH + 1.0, z: wz + tz, sx: 1.35, sy: 2.0, sz: 1.6, ry: rotY });
      }
    }
    const wallMesh = buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleWallMat, wallSegs, true, true);
    worldGroup.add(wallMesh);
    cameraObstacleMeshes.push(wallMesh);
    worldGroup.add(buildInstancedMesh(new THREE.BoxGeometry(1, 1, 1), castleTrimMat, merlons, true, false));

    const buildOuterWatchTower = (x: number, z: number, size: number, height: number) => {
      const body = new THREE.Mesh(new THREE.BoxGeometry(size, height, size), castleWallMat);
      body.position.set(x, height / 2, z);
      body.castShadow = true;
      body.receiveShadow = true;
      addEdgeContours(body, 28);
      worldGroup.add(body);
      cameraObstacleMeshes.push(body);
      colliders.push(createBoxCollider(x, height / 2, z, size + 0.4, height, size + 0.4));

      const crown = new THREE.Mesh(new THREE.BoxGeometry(size + 1.2, 1.7, size + 1.2), castleTrimMat);
      crown.position.set(x, height + 0.85, z);
      worldGroup.add(crown);
      addFireBrazier(x, height + 1.7, z, 1.85);
    };

    // 16 Ringmauer-Wachtürme mit brennenden Leuchtfeuern!
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + Math.PI / 16;
      buildOuterWatchTower(Math.cos(ang) * OUTER_WALL_R, Math.sin(ang) * OUTER_WALL_R, 8.2, 22.0);
    }

    // 4 Monumentale Stadttore (N/S/O/W) mit Zwillingstürmen, Bannern & äußeren Torbrücken!
    const buildOuterCityGate = (dirX: number, dirZ: number) => {
      const isNS = dirZ !== 0;
      const gx = dirX * OUTER_WALL_R;
      const gz = dirZ * OUTER_WALL_R;
      const tOff = 11.2;

      if (isNS) {
        buildOuterWatchTower(gx - tOff, gz, 8.8, 25.5);
        buildOuterWatchTower(gx + tOff, gz, 8.8, 25.5);
        const lintel = new THREE.Mesh(new THREE.BoxGeometry(18.0, 5.2, 5.0), castleWallMat);
        lintel.position.set(gx, 13.8, gz);
        lintel.castShadow = true;
        addEdgeContours(lintel, 26);
        worldGroup.add(lintel);
        const normOut: 1 | -1 = dirZ > 0 ? 1 : -1;
        addCastleBanner(gx - tOff, 18.8, gz + normOut * 4.45, 2.4, 7.2, normOut, 0);
        addCastleBanner(gx + tOff, 18.8, gz + normOut * 4.45, 2.4, 7.2, normOut, 0);
      } else {
        buildOuterWatchTower(gx, gz - tOff, 8.8, 25.5);
        buildOuterWatchTower(gx, gz + tOff, 8.8, 25.5);
        const lintel = new THREE.Mesh(new THREE.BoxGeometry(5.0, 5.2, 18.0), castleWallMat);
        lintel.position.set(gx, 13.8, gz);
        lintel.castShadow = true;
        addEdgeContours(lintel, 26);
        worldGroup.add(lintel);
      }

      // Breite steinerne Torbrücke über den äußeren Wassergraben (r = 212..228m)
      const moatMidR = (OUTER_MOAT_INNER_R + OUTER_MOAT_OUTER_R) / 2;
      const bridgeDeck = new THREE.Mesh(
        new THREE.BoxGeometry(isNS ? 13.5 : 17.0, 0.45, isNS ? 17.0 : 13.5),
        plazaStoneMat
      );
      bridgeDeck.position.set(dirX * moatMidR, 0.05, dirZ * moatMidR);
      bridgeDeck.receiveShadow = true;
      worldGroup.add(bridgeDeck);
      walkableMeshes.push(bridgeDeck);
    };
    buildOuterCityGate(0, 1);
    buildOuterCityGate(0, -1);
    buildOuterCityGate(1, 0);
    buildOuterCityGate(-1, 0);
  }

  // -------------------------------------------------------------------------
  // 8. WEITES UMLAND (r = 226..620m): 6 WINDMÜHLEN, FELDER, 4 AUSSENPOSTEN, WÄLDER & VULKANE!
  // -------------------------------------------------------------------------
  {
    // 8A. Goldene Weizen- & grüne Ackerfelder rund um die Ringstadt
    const fieldColors = [0xc9a84c, 0x8f9d44, 0xb88f3d, 0x6f873c];
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2 + 0.14;
      if (Math.abs(Math.cos(ang)) > 0.94 || Math.abs(Math.sin(ang)) > 0.94) continue;
      const dist = 258 + (i % 3) * 32;
      const field = new THREE.Mesh(
        new THREE.PlaneGeometry(34 + (i % 3) * 10, 22 + (i % 2) * 8),
        createAnimeToonMaterial({ color: fieldColors[i % fieldColors.length], roughness: 0.94, rimStrength: 0.08 })
      );
      field.rotation.x = -Math.PI / 2;
      field.rotation.z = ang;
      field.position.set(Math.cos(ang) * dist, 0.03, Math.sin(ang) * dist);
      field.receiveShadow = true;
      worldGroup.add(field);
    }

    // 8B. 6 animierte Windmühlen mit Bauernhäusern vor den Stadtmauern
    for (const [wx, wz, rot] of [
      [-155, 225, 0.45],
      [165, 215, -0.5],
      [-265, -75, 0.8],
      [272, 65, -0.75],
      [-190, -210, 0.3],
      [195, -195, -0.4],
    ] as [number, number, number][]) {
      const g = new THREE.Group();
      g.position.set(wx, 0, wz);
      g.rotation.y = rot;
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 4.1, 13.5, 10), plasterCreamMat);
      tower.position.y = 6.75;
      tower.castShadow = true;
      g.add(tower);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(3.2, 3.8, 10), fireRoofMat);
      cap.position.y = 15.3;
      g.add(cap);

      const hub = new THREE.Group();
      hub.position.set(0, 11.8, 2.75);
      for (let b = 0; b < 4; b++) {
        const arm = new THREE.Group();
        arm.rotation.z = (b * Math.PI) / 2;
        const spar = new THREE.Mesh(new THREE.BoxGeometry(0.26, 7.6, 0.22), darkTimberMat);
        spar.position.y = 3.8;
        arm.add(spar);
        const sail = new THREE.Mesh(new THREE.BoxGeometry(1.45, 5.8, 0.08), plasterCreamMat);
        sail.position.set(0.75, 4.4, 0.06);
        arm.add(sail);
        hub.add(arm);
      }
      g.add(hub);
      windmillBlades.push(hub);
      worldGroup.add(g);
      colliders.push(createBoxCollider(wx, 6.5, wz, 7.6, 13.5, 7.6));
    }

    // 8C. 4 Steinerne Außenposten-Wachtürme in den Himmelsrichtungen (NW / NE / SW / SE)
    for (const [ox, oz] of [
      [-195, 195],
      [195, 195],
      [-195, -195],
      [195, -195],
    ] as [number, number][]) {
      const tower = new THREE.Mesh(new THREE.BoxGeometry(7.5, 17.0, 7.5), castleWallMat);
      tower.position.set(ox, 8.5, oz);
      tower.castShadow = true;
      addEdgeContours(tower, 28);
      worldGroup.add(tower);
      addFireBrazier(ox, 17.0, oz, 1.5);
      colliders.push(createBoxCollider(ox, 8.5, oz, 8.0, 17.0, 8.0));
    }

    // 8D. Übungs- & Kampfplatz südlich des Süd-Stadttors (z = 248..295)
    for (const tx of [-38, -24, 24, 38]) {
      const dummyPost = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 2.2, 8), darkTimberMat);
      dummyPost.position.set(tx, 1.1, 258);
      dummyPost.castShadow = true;
      worldGroup.add(dummyPost);
      const crossArm = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.22, 0.22), woodMat);
      crossArm.position.set(tx, 1.65, 258);
      worldGroup.add(crossArm);
    }

    // 8E. Sanfte Hügel & Instanzierte Wälder (mehrschichtige Bäume + Felsen)
    const hillInsts: InstanceTransform[] = [];
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2;
      const dist = 335 + (i % 4) * 32;
      hillInsts.push({
        x: Math.cos(ang) * dist,
        y: -2,
        z: Math.sin(ang) * dist,
        sx: 38 + (i % 3) * 14,
        sy: 11 + (i % 4) * 5,
        sz: 34 + (i % 3) * 12,
        ry: ang,
      });
    }
    worldGroup.add(buildInstancedMesh(new THREE.SphereGeometry(1, 10, 8), grassMat, hillInsts, false, true));

    const trunkInsts: InstanceTransform[] = [];
    const foliageDarkInsts: InstanceTransform[] = [];
    const foliageLightInsts: InstanceTransform[] = [];
    const rockOutInsts: InstanceTransform[] = [];
    for (let i = 0; i < 240; i++) {
      const ang = (i / 240) * Math.PI * 2 + (i % 7) * 0.03;
      const dist = 236 + ((i * 37) % 135);
      const tx = Math.cos(ang) * dist;
      const tz = Math.sin(ang) * dist;
      if (Math.abs(tx) < 16 || Math.abs(tz) < 16) continue;
      if (Math.abs(tx) < 55 && tz > 235 && tz < 305) continue; // Kampfplatz frei halten!

      const sc = 0.85 + (i % 5) * 0.22;
      trunkInsts.push({ x: tx, y: 2.3 * sc, z: tz, sx: 0.45 * sc, sy: 4.6 * sc, sz: 0.45 * sc, ry: i });
      foliageDarkInsts.push({ x: tx, y: 5.1 * sc, z: tz, sx: 2.8 * sc, sy: 2.6 * sc, sz: 2.8 * sc, ry: i * 0.6 });
      foliageLightInsts.push({
        x: tx - 0.5 * sc,
        y: 6.4 * sc,
        z: tz - 0.4 * sc,
        sx: 2.1 * sc,
        sy: 1.9 * sc,
        sz: 2.1 * sc,
        ry: i * 1.1,
      });
      if (i % 5 === 0) {
        rockOutInsts.push({
          x: tx + 3.2,
          y: 0.9,
          z: tz + 2.4,
          sx: 1.9 + (i % 3) * 0.8,
          sy: 1.4 + (i % 2) * 0.7,
          sz: 1.8,
          ry: i * 0.8,
        });
      }
    }
    worldGroup.add(buildInstancedMesh(new THREE.CylinderGeometry(0.65, 1.0, 1, 7), darkTimberMat, trunkInsts, true, true));
    worldGroup.add(
      buildInstancedMesh(
        new THREE.DodecahedronGeometry(1, 1),
        createAnimeToonMaterial({ color: 0x2c5636, roughness: 0.88, rimColor: 0xffc680, rimStrength: 0.28 }),
        foliageDarkInsts,
        true,
        true
      )
    );
    worldGroup.add(
      buildInstancedMesh(
        new THREE.DodecahedronGeometry(1, 1),
        createAnimeToonMaterial({ color: 0x5c843c, roughness: 0.84, rimColor: 0xffe299, rimStrength: 0.36 }),
        foliageLightInsts,
        true,
        false
      )
    );
    worldGroup.add(buildInstancedMesh(new THREE.DodecahedronGeometry(1, 0), rockMat, rockOutInsts, true, true));

    // 8F. MAJESTÄTISCHER BERGKAMM & RAUCHENDE VULKANE AM HORIZONT (r = 460..580m, wie im Konzeptbild!)
    const mountainInsts: InstanceTransform[] = [];
    for (let i = 0; i < 40; i++) {
      const ang = (i / 40) * Math.PI * 2;
      const dist = 490 + (i % 3) * 42;
      const mh = 68 + (i % 5) * 26;
      mountainInsts.push({
        x: Math.cos(ang) * dist,
        y: mh / 2 - 4,
        z: Math.sin(ang) * dist,
        sx: 78 + (i % 4) * 22,
        sy: mh,
        sz: 74 + (i % 3) * 18,
        ry: ang + i * 0.3,
      });
    }
    worldGroup.add(buildInstancedMesh(new THREE.ConeGeometry(1, 1, 6), volcanoRockMat, mountainInsts, false, false));

    // 2 ikonische Feuer-Vulkane im Westen/Nordwesten mit glühendem Lavakrater & Rauchfahne!
    for (const [vx, vz, vh, vr] of [
      [-420, -260, 118, 92],
      [-355, -165, 76, 62],
    ] as [number, number, number, number][]) {
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(vr * 0.16, vr, vh, 12), volcanoRockMat);
      cone.position.set(vx, vh / 2 - 4, vz);
      worldGroup.add(cone);
      const crater = new THREE.Mesh(new THREE.CircleGeometry(vr * 0.15, 14), lavaGlowMat);
      crater.rotation.x = -Math.PI / 2;
      crater.position.set(vx, vh - 3.6, vz);
      worldGroup.add(crater);

      const plume = new THREE.Group();
      plume.position.set(vx, vh + 6, vz);
      const smokeMat = new THREE.MeshBasicMaterial({ color: 0x3b262d, transparent: true, opacity: 0.42, depthWrite: false });
      for (let p = 0; p < 5; p++) {
        const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(9 + p * 4.5, 1), smokeMat);
        puff.position.set(p * 11, p * 8.5, p * 4.5);
        plume.add(puff);
      }
      worldGroup.add(plume);
      volcanoPlumes.push(plume);
    }
  }

  // -------------------------------------------------------------------------
  // 9. INSTANZIERTES GRAS, WILD-BLUMEN & FUNKEN-PARTIKEL FÜR ALLE FEUERSCHALEN
  // -------------------------------------------------------------------------
  const maxGrassCount = 2600;
  const grassBladeGeo = new THREE.ConeGeometry(0.11, 0.72, 3);
  grassBladeGeo.translate(0, 0.36, 0);
  const grassBladeMat = createAnimeToonMaterial({
    color: 0x5c853d,
    roughness: 0.88,
    rimColor: 0xffd288,
    rimStrength: 0.3,
  });
  const grassInst = new THREE.InstancedMesh(grassBladeGeo, grassBladeMat, maxGrassCount);
  grassInst.receiveShadow = false;
  const gDummy = new THREE.Object3D();
  for (let i = 0; i < maxGrassCount; i++) {
    const ang = (i * 2.39996) % (Math.PI * 2);
    const r = 228 + ((i * 53) % 115);
    const gx = Math.cos(ang) * r;
    const gz = Math.sin(ang) * r;
    gDummy.position.set(gx, 0, gz);
    gDummy.rotation.set(0, ang, (i % 3 - 1) * 0.14);
    const s = 0.75 + (i % 5) * 0.18;
    gDummy.scale.set(s, s * 1.15, s);
    gDummy.updateMatrix();
    grassInst.setMatrixAt(i, gDummy.matrix);
  }
  grassInst.instanceMatrix.needsUpdate = true;
  worldGroup.add(grassInst);

  // Aufsteigende gold-orange Funken über den Riesen-Feuerschalen (InstancedMesh -> 1 Draw-Call!)
  const maxSparks = 220;
  const sparkMesh = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(0.2, 0),
    new THREE.MeshBasicMaterial({ color: 0xffb84d }),
    maxSparks
  );
  sparkMesh.frustumCulled = false;
  worldGroup.add(sparkMesh);

  // -------------------------------------------------------------------------
  // 10. 34 LEBENDIGE VRM-NPCs (KÖNIGSHOF, SCHLOSSTORE, MARKTPLATZ, SCHMIEDE, BRÜCKEN & TORE!)
  // -------------------------------------------------------------------------
  const spawnNPC = (cfg: {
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
    hairTintHex?: number;
    isQuestGiver?: boolean;
    hasHalberd?: boolean;
    hasHammer?: boolean;
    patrolPoints?: [number, number][];
    walkSpeed?: number;
    dialogue: NPCDialogueLine[];
  }) => {
    const group = new THREE.Group();
    const pos = new THREE.Vector3(cfg.x, ISLAND_Y, cfg.z);
    group.position.copy(pos);
    group.rotation.y = cfg.baseYaw;

    let questDiamond: THREE.Mesh | undefined;
    if (cfg.isQuestGiver) {
      questDiamond = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.32, 0),
        new THREE.MeshBasicMaterial({ color: 0xfacc15 })
      );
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
      patrolPoints: cfg.patrolPoints?.map(([px, pz]) => new THREE.Vector3(px, ISLAND_Y, pz)),
      patrolIndex: 0,
      patrolWait: Math.random() * 1.6,
      walkSpeed: cfg.walkSpeed ?? 1.75,
      animAccum: Math.random() * 0.05,
      dialogue: cfg.dialogue,
    };

    void loadVRMCharacterFromUrl(cfg.modelUrl, {
      targetHeight: cfg.targetHeight ?? 1.74,
      clothingTintHex: cfg.clothingTintHex,
      hairTintHex: cfg.hairTintHex,
    }).then((rig) => {
      if (!rig) return;
      group.add(rig.wrapper);
      npcData.setShadowCasting = rig.setShadowCasting;

      if (cfg.hasHalberd) {
        const isVRM0 = rig.vrm.meta?.metaVersion === '0';
        const pole = new THREE.Group();
        pole.position.set(isVRM0 ? 0.04 : -0.04, -0.02, 0.02);
        pole.rotation.set(isVRM0 ? -Math.PI * 0.5 : Math.PI * 0.5, 0, 0);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 2.25, 6), darkTimberMat);
        shaft.position.y = 0.65;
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
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.52, 6), darkTimberMat);
        handle.position.y = 0.2;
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

  // --- SCHLÜSSEL-STORY-NPCs ---
  spawnNPC({
    id: 'quest_guide',
    name: 'Gildenführer Aldric',
    role: 'Gildenmeister',
    accentColor: '#fbbf24',
    modelUrl: 'models/npc_male.vrm',
    x: -6.5,
    z: 111.5,
    baseYaw: 0.45,
    poseStyle: 'idle_relaxed',
    targetHeight: 1.82,
    clothingTintHex: 0x991b1b,
    isQuestGiver: true,
    dialogue: [
      { speaker: 'Gildenführer Aldric', role: 'Gildenmeister', text: 'Willkommen am Platz der Feuer-Dynastie, Kael!' },
    ],
  });

  spawnNPC({
    id: 'blacksmith_torben',
    name: 'Meisterschmied Torben',
    role: 'Waffenschmied',
    accentColor: '#f97316',
    modelUrl: 'models/npc_merchant.vrm',
    x: 18.2,
    z: 118.2,
    baseYaw: -1.45,
    poseStyle: 'blacksmith_work',
    targetHeight: 1.83,
    clothingTintHex: 0x451a03,
    hasHammer: true,
    dialogue: [
      {
        speaker: 'Meisterschmied Torben',
        role: 'Waffenschmied',
        text: 'Die Glut der königlichen Essen brennt heiß! Schließ Kapitel 2 ab, dann schmiede ich dir eine echte Schattenstahl-Klinge!',
      },
    ],
  });

  spawnNPC({
    id: 'guard_captain_henrik',
    name: 'Hauptmann Henrik',
    role: 'Kommandant am Südtor',
    accentColor: '#ef4444',
    modelUrl: 'models/npc_male.vrm',
    x: 7.2,
    z: 204.0,
    baseYaw: Math.PI - 0.3,
    poseStyle: 'guard_ready',
    targetHeight: 1.85,
    clothingTintHex: 0x7f1d1d,
    hasHalberd: true,
    dialogue: [
      {
        speaker: 'Hauptmann Henrik',
        role: 'Kommandant am Südtor',
        text: 'Halte die Augen offen, Ritter! Die Signalfeuer der äußeren Ringmauer lodern nicht ohne Grund.',
      },
    ],
  });

  spawnNPC({
    id: 'harbor_master_finn',
    name: 'Hafenmeister Finn',
    role: 'Hafenmeister am Burggraben',
    accentColor: '#38bdf8',
    modelUrl: 'models/npc_merchant.vrm',
    x: Math.cos(harborClueAngle) * 98.5,
    z: Math.sin(harborClueAngle) * 98.5,
    baseYaw: harborClueAngle + Math.PI,
    poseStyle: 'arms_crossed',
    targetHeight: 1.77,
    clothingTintHex: 0x1e3a5f,
    dialogue: [
      {
        speaker: 'Hafenmeister Finn',
        role: 'Hafenmeister',
        text: 'Draußen auf dem Holzsteg glitzern unheimliche violette Splitter — seit letzter Nacht legt dort kein Schiffer mehr an!',
      },
    ],
  });

  spawnNPC({
    id: 'king_ignis',
    name: 'König Ignis IV.',
    role: 'Herrscher der Feuer-Dynastie',
    accentColor: '#f59e0b',
    modelUrl: 'models/npc_male.vrm',
    x: -7.5,
    z: 56.5,
    baseYaw: 0.25,
    poseStyle: 'royal_poise',
    targetHeight: 1.86,
    clothingTintHex: 0x7c1118,
    dialogue: [
      {
        speaker: 'König Ignis IV.',
        role: 'Herrscher der Feuer-Dynastie',
        text: 'Seit einem Jahrtausend wachen die ewigen Flammen über unser Schloss. Vertreibe Schatten-Kommandant Vael aus dem Inneren Burghof!',
      },
    ],
  });

  spawnNPC({
    id: 'priestess_lyra',
    name: 'Hohepriesterin Lyra',
    role: 'Hüterin der Ewigen Flamme',
    accentColor: '#fda4af',
    modelUrl: 'models/npc_priestess.vrm',
    x: 7.5,
    z: 56.5,
    baseYaw: -0.25,
    poseStyle: 'priestess_serene',
    targetHeight: 1.72,
    clothingTintHex: 0xfff1f2,
    dialogue: [
      {
        speaker: 'Hohepriesterin Lyra',
        role: 'Hüterin der Ewigen Flamme',
        text: 'Selbst ein Ritter der Schatten kann das Licht der Dynastie bewahren. Möge dein Pfad dich sicher über die große Treppe führen.',
      },
    ],
  });

  // --- 10 WACHEN AN SCHLOSSPORTALEN, KÖNIGSBRÜCKEN & STADTTOREN ---
  const guardSpecs: [string, string, number, number, number][] = [
    ['guard_royal_s1', 'Königsgardist Bram', -6.8, 97.5, 0],
    ['guard_royal_s2', 'Königsgardist Erik', 6.8, 97.5, 0],
    ['guard_castle_gate_w', 'Schlosswache Gregor', -8.0, 61.5, 0],
    ['guard_castle_gate_e', 'Schlosswache Lukas', 8.0, 61.5, 0],
    ['guard_south_gate_w', 'Torwache Konrad', -7.2, 204.0, Math.PI + 0.25],
    ['guard_north_gate', 'Nordtor-Wache Alwin', 7.2, -204.0, 0.2],
    ['guard_east_gate', 'Osttor-Wache Tilo', 204.0, 7.2, -Math.PI / 2],
    ['guard_west_gate', 'Westtor-Wache Hagen', -204.0, -7.2, Math.PI / 2],
    ['guard_bridge_se', 'Kanalwache Dieter', 105.0, 105.0, -Math.PI * 0.75],
    ['guard_abbey', 'Abteiwache Martin', -106.0, 18.0, Math.PI / 2],
  ];
  guardSpecs.forEach(([id, name, gx, gz, yaw], idx) => {
    spawnNPC({
      id,
      name,
      role: idx < 4 ? 'Königsgarde' : 'Stadtwache',
      accentColor: '#dc2626',
      modelUrl: 'models/npc_male.vrm',
      x: gx,
      z: gz,
      baseYaw: yaw,
      poseStyle: 'guard_ready',
      targetHeight: 1.81,
      clothingTintHex: idx < 4 ? 0x881337 : 0x7f1d1d,
      hasHalberd: true,
      dialogue: [
        {
          speaker: name,
          role: idx < 4 ? 'Königsgarde' : 'Stadtwache',
          text: idx < 4
            ? 'Hinter diesem Portal erhebt sich das Jahrtausende alte Schloss der Feuer-Dynastie. Tritt entschlossen vor, Ritter!'
            : 'Die Ringmauer steht fest und alle Leuchtfeuer brennen. Pass vor dem Südtor auf die Schatten-Späher auf!',
        },
      ],
    });
  });

  // --- 8 MARKTHÄNDLER, HANDWERKER & KÜNSTLER ---
  const merchantSpecs: [string, string, string, string, number, number, number, number][] = [
    ['merch_spice', 'Gewürzhändler Oskar', 'Gewürzstand', 'models/npc_merchant.vrm', -11.4, 110.6, 0.7, 0x92400e],
    ['merch_silk', 'Stoffhändlerin Mira', 'Seidenstand', 'models/npc_female.vrm', 11.4, 110.6, -0.7, 0x9d174d],
    ['merch_bakery', 'Bäckerin Greta', 'Hofbäckerei', 'models/npc_female.vrm', -12.4, 124.2, 2.2, 0xb45309],
    ['merch_potion', 'Alchemist Cedric', 'Trankmeister', 'models/npc_merchant.vrm', 12.4, 124.2, -2.2, 0x4c1d95],
    ['merch_fruit', 'Obstverkäuferin Klara', 'Marktstand', 'models/npc_female.vrm', -11.0, 132.2, Math.PI, 0x15803d],
    ['merch_armor', 'Rüstungsflicker Bruno', 'Lederhandwerk', 'models/npc_merchant.vrm', 11.0, 132.2, Math.PI, 0x3f2b1d],
    ['merch_east', 'Tuchhändler Jorin', 'Ostmarkt', 'models/npc_merchant.vrm', 109.5, 14.0, -Math.PI / 2, 0x1d4ed8],
    ['priest_abbey', 'Bruder Benedikt', 'Abteipriester', 'models/npc_priestess.vrm', -109.5, 24.5, Math.PI / 2, 0xfef3c7],
  ];
  merchantSpecs.forEach(([id, name, role, modelUrl, mx, mz, yaw, tint]) => {
    spawnNPC({
      id,
      name,
      role,
      accentColor: '#f59e0b',
      modelUrl,
      x: mx,
      z: mz,
      baseYaw: yaw,
      poseStyle: id === 'priest_abbey' ? 'priestess_serene' : 'merchant_gesture',
      targetHeight: modelUrl.includes('female') || modelUrl.includes('priestess') ? 1.69 : 1.77,
      clothingTintHex: tint,
      dialogue: [
        {
          speaker: name,
          role,
          text: 'Frische Waren aus allen Bezirken der Ringstadt! Dein Horn-Helm flößt den Banditen ordentlich Respekt ein, Fremder.',
        },
      ],
    });
  });

  // --- 10 SPAZIERENDE STADTBEWOHNER, ADELIGE & GELEHRTE (PATROUILLEN ÜBER BRÜCKEN & PLÄTZE!) ---
  const citizenSpecs: {
    id: string;
    name: string;
    role: string;
    modelUrl: string;
    tint: number;
    pose: NPCPoseStyle;
    points: [number, number][];
  }[] = [
    {
      id: 'cit_plaza_1',
      name: 'Bürgerin Elena',
      role: 'Stadtbewohnerin',
      modelUrl: 'models/npc_female.vrm',
      tint: 0x0f766e,
      pose: 'stroll',
      points: [
        [-7.5, 118],
        [-7.5, 138],
        [7.5, 138],
        [7.5, 118],
      ],
    },
    {
      id: 'cit_bridge_s',
      name: 'Bote Fabian',
      role: 'Königsbote',
      modelUrl: 'models/npc_male.vrm',
      tint: 0x1e40af,
      pose: 'stroll',
      points: [
        [2.6, 132],
        [2.6, 174],
        [-2.6, 174],
        [-2.6, 132],
      ],
    },
    {
      id: 'cit_royal_causeway',
      name: 'Hofschreiberin Tessa',
      role: 'Königshof',
      modelUrl: 'models/npc_priestess.vrm',
      tint: 0x7e22ce,
      pose: 'stroll',
      points: [
        [3.2, 98],
        [3.2, 62],
        [-3.2, 62],
        [-3.2, 98],
      ],
    },
    {
      id: 'cit_outer_s',
      name: 'Händlerknecht Leo',
      role: 'Altstadt-Bürger',
      modelUrl: 'models/npc_merchant.vrm',
      tint: 0x57534e,
      pose: 'stroll',
      points: [
        [-4.5, 166],
        [-4.5, 198],
        [4.5, 198],
        [4.5, 166],
      ],
    },
    {
      id: 'cit_east_walk',
      name: 'Bürgerin Hannah',
      role: 'Ostviertel',
      modelUrl: 'models/npc_female.vrm',
      tint: 0xb45309,
      pose: 'stroll',
      points: [
        [124, -4],
        [176, -4],
        [176, 4],
        [124, 4],
      ],
    },
    {
      id: 'cit_west_walk',
      name: 'Gelehrter Wilhelm',
      role: 'Abteiviertel',
      modelUrl: 'models/npc_male.vrm',
      tint: 0x334155,
      pose: 'stroll',
      points: [
        [-124, -4],
        [-176, -4],
        [-176, 4],
        [-124, 4],
      ],
    },
    {
      id: 'cit_north_walk',
      name: 'Edelfrau Astrid',
      role: 'Nordbezirk',
      modelUrl: 'models/npc_priestess.vrm',
      tint: 0x9f1239,
      pose: 'stroll',
      points: [
        [-4, -124],
        [-4, -176],
        [4, -176],
        [4, -124],
      ],
    },
    {
      id: 'cit_idle_fountain',
      name: 'Barde Jonas',
      role: 'Spielmann',
      modelUrl: 'models/npc_male.vrm',
      tint: 0x166534,
      pose: 'arms_crossed',
      points: [[5.8, 106.5]],
    },
    {
      id: 'cit_idle_guild',
      name: 'Knappe Robin',
      role: 'Gildenneuling',
      modelUrl: 'models/npc_male.vrm',
      tint: 0x475569,
      pose: 'idle_relaxed',
      points: [[-16.2, 118.0]],
    },
    {
      id: 'cit_idle_castle',
      name: 'Hofmarschall Darius',
      role: 'Schlosshof',
      modelUrl: 'models/npc_merchant.vrm',
      tint: 0x7c2d12,
      pose: 'royal_poise',
      points: [[11.5, 51.0]],
    },
  ];
  citizenSpecs.forEach((c) => {
    const [sx, sz] = c.points[0];
    spawnNPC({
      id: c.id,
      name: c.name,
      role: c.role,
      accentColor: '#38bdf8',
      modelUrl: c.modelUrl,
      x: sx,
      z: sz,
      baseYaw: 0,
      poseStyle: c.pose,
      targetHeight: c.modelUrl.includes('female') || c.modelUrl.includes('priestess') ? 1.68 : 1.76,
      clothingTintHex: c.tint,
      patrolPoints: c.points.length > 1 ? c.points : undefined,
      walkSpeed: 1.65 + (sx % 3) * 0.08,
      dialogue: [
        {
          speaker: c.name,
          role: c.role,
          text: 'Hast du das königliche Feuerschloss bei diesem Abendhimmel gesehen? Drück [V], wenn du dir die ganze Ringstadt von oben anschauen willst!',
        },
      ],
    });
  });

  // -------------------------------------------------------------------------
  // 11. GEGNER-SPAWNS (KAPITEL 2: SPÄHER VOR DEM SÜDTOR · KAPITEL 3: SCHLOSSHOF & BOSS VAEL!)
  // -------------------------------------------------------------------------
  const scoutCoords: [number, number, string][] = [
    [-14, 246, 'Schatten-Späher'],
    [16, 250, 'Schatten-Späher'],
    [-26, 266, 'Schatten-Wächter'],
    [22, 268, 'Schatten-Späher'],
    [0, 276, 'Schatten-Anführer'],
    [-12, 286, 'Schatten-Wächter'],
    [14, 288, 'Schatten-Späher'],
  ];
  for (const [ex, ez, ename] of scoutCoords) {
    enemySpawns.push({
      position: new THREE.Vector3(ex, 0, ez),
      patrolRadius: 7.5,
      name: ename,
      zone: 'scouts',
    });
  }

  // Kapitel 3: Innerer Königlicher Burghof (y = 19.0m) -> 3 Schatten-Ritter + Mehrphasen-Boss Vael!
  enemySpawns.push(
    {
      position: new THREE.Vector3(-12, CASTLE_TIER2_Y, 27),
      patrolRadius: 5.0,
      name: 'Zitadellen-Schattenwächter',
      zone: 'citadel',
    },
    {
      position: new THREE.Vector3(12, CASTLE_TIER2_Y, 27),
      patrolRadius: 5.0,
      name: 'Zitadellen-Schattenwächter',
      zone: 'citadel',
    },
    {
      position: new THREE.Vector3(0, CASTLE_TIER2_Y, 20),
      patrolRadius: 6.5,
      name: 'Schatten-Kommandant Vael',
      zone: 'citadel',
      isBoss: true,
    }
  );

  // -------------------------------------------------------------------------
  // 12. EXAKTE BODENHÖHE & WASSERPRÜFUNG FÜR ALLE 3 RINGE, BRÜCKEN & SCHLOSSSTUFEN
  // -------------------------------------------------------------------------
  const getGroundHeight = (x: number, z: number): number => {
    const r = Math.hypot(x, z);
    const inCityRings =
      (r >= MOAT_OUTER_R && r <= CANAL2_INNER_R) || (r >= CANAL2_OUTER_R && r <= OUTER_WALL_R + 1.8);
    const baseH = inCityRings ? ISLAND_Y : 0;

    let matched = false;
    let bestH = -Infinity;
    for (const zone of heightZones) {
      if (x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ) {
        const zh = zone.getHeight(x, z);
        if (zh > bestH) bestH = zh;
        matched = true;
      }
    }
    if (matched) {
      return Math.max(bestH, baseH);
    }
    return baseH;
  };

  const isWater = (x: number, z: number): boolean => {
    const r = Math.hypot(x, z);

    // 1. Königlicher Burggraben (r = 68..96m) — außer den 4 Königsbrücken & Hafensteg
    if (r > MOAT_INNER_R && r < MOAT_OUTER_R) {
      if (Math.abs(x) < 6.1 || Math.abs(z) < 6.1) return false;
      const hx = Math.cos(harborClueAngle);
      const hz = Math.sin(harborClueAngle);
      const along = x * hx + z * hz;
      const perp = Math.abs(-x * hz + z * hx);
      if (along >= MOAT_OUTER_R - 9.2 && along <= MOAT_OUTER_R + 1 && perp <= 3.1) return false;
      return true;
    }

    // 2. Zweiter Stadtkanal (r = 142..158m) — außer den 8 Kanalbrücken
    if (r > CANAL2_INNER_R && r < CANAL2_OUTER_R) {
      for (const [, , bAng, bw] of canal2BridgeMeta) {
        const dx = Math.cos(bAng);
        const dz = Math.sin(bAng);
        const along = x * dx + z * dz;
        const perp = Math.abs(-x * dz + z * dx);
        if (along > 0 && perp <= bw * 0.54) return false;
      }
      return true;
    }

    // 3. Äußerer Wassergraben (r = 216..226m) — außer den 4 äußeren Torbrücken
    if (r > OUTER_MOAT_INNER_R && r < OUTER_MOAT_OUTER_R) {
      if (Math.abs(x) < 6.8 || Math.abs(z) < 6.8) return false;
      return true;
    }

    return false;
  };

  // Alle 34 NPCs & Patrouillenpunkte direkt beim Start exakt auf Bodenhöhe setzen!
  for (const npc of npcs) {
    const gy = getGroundHeight(npc.position.x, npc.position.z);
    npc.position.y = gy;
    npc.group.position.y = gy;
    if (npc.patrolPoints) {
      for (const pt of npc.patrolPoints) {
        pt.y = getGroundHeight(pt.x, pt.z);
      }
    }
  }

  // Grafik-Preset-Steuerung für Gras & Feuerschalen-Funken
  const setGraphicsQuality = (quality: GraphicsQuality) => {
    const ratio = quality === 'low' ? 0.32 : quality === 'high' ? 1.0 : 0.68;
    grassInst.count = Math.max(200, Math.floor(maxGrassCount * ratio));
    sparkMesh.count = Math.max(48, Math.floor(maxSparks * ratio));
  };

  const sparkDummy = new THREE.Object3D();
  const updateEnvironment = (elapsedTime: number, dt: number) => {
    royalMoatWater.timeUniform.value = elapsedTime;
    cityCanalWater.timeUniform.value = elapsedTime;
    outerMoatWater.timeUniform.value = elapsedTime;

    for (const blade of windmillBlades) {
      blade.rotation.z -= dt * 0.65;
    }

    for (let i = 0; i < volcanoPlumes.length; i++) {
      volcanoPlumes[i].position.x += Math.sin(elapsedTime * 0.25 + i) * dt * 0.6;
      volcanoPlumes[i].rotation.y = Math.sin(elapsedTime * 0.15 + i) * 0.08;
    }

    for (const b of boats) {
      b.group.position.y = b.baseY + Math.sin(elapsedTime * 1.9 + b.phase) * 0.075;
      b.group.rotation.z = Math.sin(elapsedTime * 1.45 + b.phase) * 0.045;
    }

    // Flackernde Riesen-Feuerschalen & aufsteigende Funken-Partikel!
    for (const br of braziers) {
      const flick1 = 0.88 + Math.sin(elapsedTime * 11.5 + br.phase) * 0.16 + Math.sin(elapsedTime * 19.3 + br.phase * 2) * 0.08;
      const flick2 = 0.9 + Math.cos(elapsedTime * 13.8 + br.phase) * 0.14;
      br.flameOuter.scale.set(flick2, flick1, flick2);
      br.flameOuter.rotation.y = elapsedTime * 2.2 + br.phase;
      br.flameInner.scale.set(flick1 * 0.96, flick2 * 1.05, flick1 * 0.96);
    }

    const activeSparks = sparkMesh.count;
    if (braziers.length > 0) {
      for (let i = 0; i < activeSparks; i++) {
        const br = braziers[i % braziers.length];
        const cycle = (elapsedTime * (0.45 + (i % 5) * 0.08) + i * 0.37) % 1.0;
        const swirl = elapsedTime * 2.4 + i * 1.7;
        const rad = (0.35 + cycle * 1.15) * br.scale;
        sparkDummy.position.set(
          br.origin.x + Math.cos(swirl) * rad,
          br.origin.y + cycle * (5.2 * br.scale),
          br.origin.z + Math.sin(swirl) * rad
        );
        const s = Math.sin(cycle * Math.PI) * (0.65 + br.scale * 0.35);
        sparkDummy.scale.setScalar(Math.max(0.02, s));
        sparkDummy.rotation.set(swirl, swirl * 0.7, 0);
        sparkDummy.updateMatrix();
        sparkMesh.setMatrixAt(i, sparkDummy.matrix);
      }
      sparkMesh.instanceMatrix.needsUpdate = true;
    }
  };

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
    harborClue,
    citadelCourtyardCenter,
    playerSpawn,
    worldHalfExtent: WORLD_HALF,
    bossArenaRadius: 34.0,
    animatedObjects: {
      banners,
      questDiamond: questGuide?.questDiamond,
      setGraphicsQuality,
      updateEnvironment,
    },
    getGroundHeight,
    isWater,
  };
}
