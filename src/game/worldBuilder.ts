import * as THREE from 'three';
import {
  createAnimeToonMaterial,
  createCanalWaterMaterial,
  createOutlineMaterial,
  createRoseWindowTexture,
  createWorldTextures,
  getSoftGlowTexture,
  type PBRTextureBundle,
} from './animeShaders';
import {
  createSculptedProfileGeometry,
  createSmoothedLoftGeometry,
  loadVRMCharacterFromUrl,
} from './characterSystem';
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
  StoryClueObject,
  WorldData,
} from './types';

function createBoxCollider(
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  walkableTop = false
): BoxCollider {
  return {
    minX: cx - sx / 2,
    maxX: cx + sx / 2,
    minY: cy - sy / 2,
    maxY: cy + sy / 2,
    minZ: cz - sz / 2,
    maxZ: cz + sz / 2,
    walkableTop,
  };
}

function makeMatFromBundle(
  bundle: PBRTextureBundle,
  opts: {
    color?: THREE.ColorRepresentation;
    normalScale?: number;
    roughness?: number;
    rimColor?: THREE.ColorRepresentation;
    rimStrength?: number;
    side?: THREE.Side;
  } = {}
): THREE.MeshToonMaterial {
  return createAnimeToonMaterial({
    color: opts.color ?? 0xffffff,
    map: bundle.map,
    normalMap: bundle.normalMap,
    normalScale: opts.normalScale ?? 0.85,
    roughnessMap: bundle.roughnessMap,
    roughness: opts.roughness ?? 0.78,
    rimColor: opts.rimColor ?? 0xffe2ad,
    rimStrength: opts.rimStrength ?? 0.24,
    side: opts.side ?? THREE.FrontSide,
  });
}

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function createSignTexture(
  title: string,
  subtitle: string,
  bgHex: string,
  icon: 'mug' | 'anvil' | 'bread' | 'sword' | 'guild'
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 160);
  ctx.strokeStyle = '#d9b25f';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 240, 144);
  ctx.strokeStyle = '#2a1d14';
  ctx.lineWidth = 3;
  ctx.strokeRect(16, 16, 224, 128);

  ctx.fillStyle = '#f2cc6c';
  if (icon === 'mug') {
    ctx.fillRect(112, 26, 30, 34);
    ctx.strokeStyle = '#f2cc6c';
    ctx.lineWidth = 5;
    ctx.strokeRect(142, 33, 11, 20);
  } else if (icon === 'anvil') {
    ctx.fillRect(102, 36, 52, 14);
    ctx.fillRect(116, 50, 24, 12);
    ctx.fillRect(108, 60, 40, 8);
  } else if (icon === 'bread') {
    ctx.beginPath();
    ctx.ellipse(128, 46, 30, 16, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (icon === 'guild') {
    ctx.beginPath();
    ctx.moveTo(128, 20);
    ctx.lineTo(146, 44);
    ctx.lineTo(128, 68);
    ctx.lineTo(110, 44);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillRect(124, 24, 8, 38);
    ctx.fillRect(110, 48, 36, 6);
  }

  ctx.fillStyle = '#fdf3d8';
  ctx.font = 'bold 24px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 128, 102);
  ctx.fillStyle = '#e5c687';
  ctx.font = '15px Georgia, serif';
  ctx.fillText(subtitle, 128, 128);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Konzentrische mittelalterliche Kanal- & Ringmauer-Stadt "Sonnenfeste":
 * - Zentrum: Monumentale gotische Kathedrale (Buntglas-Rosette, Goldfenster, hoher Mittelturm),
 *   Gildenhaus, Dorfbrunnen, Schmiede & belebte Marktstände
 * - Wasserkanal: Animiertes Wasser, 4 mehrbogige Steinbrücken, Holzsteg (Hafen) & 8 Boote
 * - Äußerer Stadtring & zweistufige Ringmauer: InstancedMesh-Mauern/Zinnen, 4 Tore,
 *   12 Wachtürme mit brennenden Feuerschalen (Brazier + Funken), 16 Fachwerkhäuser
 * - Nördliche Anhöhe: Burg-Zitadelle mit Boss-Arena für Schatten-Kommandant Vael
 * - Umland: 2 drehende Windmühlen, Instanced-Weizenfelder, 56 Instanced-Bäume, 5.000 Wind-Gras,
 *   22 lebendige VRM-NPCs & Story-Trigger
 */
export function buildWorld(): WorldData {
  const worldGroup = new THREE.Group();
  worldGroup.name = 'WorldRoot';

  const colliders: BoxCollider[] = [];
  const heightZones: HeightZone[] = [];
  const walkableMeshes: THREE.Object3D[] = [];
  const cameraObstacleMeshes: THREE.Object3D[] = [];
  const npcs: NPCData[] = [];
  const banners: BannerRef[] = [];

  const textures = createWorldTextures();
  const glowTex = getSoftGlowTexture();

  // Scharfe, dezente Architektur-Kantenkontur
  const archEdgeMat = new THREE.LineBasicMaterial({ color: 0x1a1722, transparent: true, opacity: 0.34 });
  const strongEdgeMat = new THREE.LineBasicMaterial({ color: 0x14111a, transparent: true, opacity: 0.52 });
  const outlineMat = createOutlineMaterial(0x18141f);

  const addEdgeContours = (mesh: THREE.Mesh, thresholdAngle = 25, strong = false) => {
    const edges = new THREE.EdgesGeometry(mesh.geometry, thresholdAngle);
    const lines = new THREE.LineSegments(edges, strong ? strongEdgeMat : archEdgeMat);
    lines.scale.setScalar(1.002);
    mesh.add(lines);
  };

  // Leichtgewichtige Glow-Halo-Sprites (ersetzen schweren Multi-Pass-Bloom!)
  const warmGlowSpriteMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xffb84d,
    transparent: true,
    opacity: 0.62,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const fireGlowSpriteMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xff7b29,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const violetGlowSpriteMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xc084fc,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Materialien
  const grassMat = makeMatFromBundle(textures.grass, { normalScale: 0.65, roughness: 0.88, rimStrength: 0.14 });
  const earthPathMat = makeMatFromBundle(textures.earthPath, { normalScale: 0.82, roughness: 0.9, rimStrength: 0.14 });
  const plazaStoneMat = makeMatFromBundle(textures.stonePlaza, { normalScale: 0.9, roughness: 0.68, rimStrength: 0.18 });
  const cobbleRoadMat = makeMatFromBundle(textures.cobbleRoad, { normalScale: 0.96, roughness: 0.7, rimStrength: 0.16 });
  const castleWallMat = makeMatFromBundle(textures.castleWall, { normalScale: 1.0, roughness: 0.8, rimStrength: 0.24 });
  const castleMossyMat = makeMatFromBundle(textures.castleWallMossy, { normalScale: 1.05, roughness: 0.84, rimStrength: 0.22 });
  const castleTrimMat = makeMatFromBundle(textures.castleWall, {
    color: 0xe6dfd2,
    normalScale: 0.55,
    roughness: 0.72,
    rimStrength: 0.3,
  });
  const cathedralStoneMat = makeMatFromBundle(textures.castleWall, {
    color: 0xeee8dc,
    normalScale: 0.7,
    roughness: 0.7,
    rimColor: 0xffe4b3,
    rimStrength: 0.32,
  });
  const plasterCreamMat = makeMatFromBundle(textures.plasterCream, { normalScale: 0.6, roughness: 0.88, rimStrength: 0.22 });
  const plasterOchreMat = makeMatFromBundle(textures.plasterOchre, { normalScale: 0.6, roughness: 0.88, rimStrength: 0.22 });
  const plasterSageMat = makeMatFromBundle(textures.plasterCream, {
    color: 0xd9e1d2,
    normalScale: 0.6,
    roughness: 0.88,
    rimStrength: 0.22,
  });
  const roofTileMat = makeMatFromBundle(textures.roofTile, { normalScale: 1.12, roughness: 0.66, rimStrength: 0.3 });
  const roofSlateMat = makeMatFromBundle(textures.roofTile, {
    color: 0x485870,
    normalScale: 1.1,
    roughness: 0.66,
    rimStrength: 0.28,
  });
  const woodMat = makeMatFromBundle(textures.wood, { normalScale: 0.9, roughness: 0.78, rimStrength: 0.24 });
  const darkTimberMat = makeMatFromBundle(textures.darkTimber, { normalScale: 0.95, roughness: 0.76, rimStrength: 0.26 });

  const redBannerMat = makeMatFromBundle(textures.cloth, {
    color: 0xb8242e,
    normalScale: 0.55,
    roughness: 0.86,
    rimColor: 0xffd699,
    rimStrength: 0.34,
  });
  const bannerBorderMat = createAnimeToonMaterial({ color: 0x4b1218, roughness: 0.88, rimStrength: 0.24 });
  const sailClothMat = makeMatFromBundle(textures.cloth, {
    color: 0xf6eedb,
    normalScale: 0.45,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });
  const goldAccentMat = createAnimeToonMaterial({
    color: 0xebb948,
    roughness: 0.28,
    rimColor: 0xfff8d6,
    rimStrength: 0.54,
  });
  const ironMat = createAnimeToonMaterial({ color: 0x2c303a, roughness: 0.36, rimColor: 0xcbd5e1, rimStrength: 0.44 });
  const steelMat = createAnimeToonMaterial({ color: 0x9ca5b5, roughness: 0.28, rimColor: 0xfff4d6, rimStrength: 0.52 });
  const burlapMat = makeMatFromBundle(textures.cloth, { color: 0xb89f78, normalScale: 0.7, roughness: 0.92, rimStrength: 0.18 });
  const windowGlowMat = new THREE.MeshBasicMaterial({ color: 0xffd98a });
  const goldWindowMat = new THREE.MeshBasicMaterial({ color: 0xffe49e });
  const flameOuterMat = new THREE.MeshBasicMaterial({ color: 0xff6a1a, transparent: true, opacity: 0.92 });
  const flameCoreMat = new THREE.MeshBasicMaterial({ color: 0xfff0a6 });
  const fountainWaterMat = createAnimeToonMaterial({
    color: 0x3898c8,
    roughness: 0.18,
    rimColor: 0xe0f6ff,
    rimStrength: 0.54,
    transparent: true,
    opacity: 0.88,
  });
  const rockMat = makeMatFromBundle(textures.castleWall, { color: 0x858c94, normalScale: 1.12, roughness: 0.86, rimStrength: 0.24 });

  // -------------------------------------------------------------------------
  // INSTANCED-SAMMLER (drastisch weniger Draw-Calls für stabile Laptop-FPS!)
  // -------------------------------------------------------------------------
  const instWallBlocks: THREE.Matrix4[] = [];
  const instMerlons: THREE.Matrix4[] = [];
  const instButtresses: THREE.Matrix4[] = [];
  const instCrates: THREE.Matrix4[] = [];
  const instBarrels: THREE.Matrix4[] = [];
  const instSacks: THREE.Matrix4[] = [];
  const instLanternPosts: THREE.Matrix4[] = [];
  const instPavingAccents: THREE.Matrix4[] = [];
  const brazierPositions: THREE.Vector3[] = [];
  const brazierFlames: { mesh: THREE.Object3D; phase: number }[] = [];
  const mooredBoats: { group: THREE.Group; baseY: number; phase: number }[] = [];
  const windmillBlades: THREE.Object3D[] = [];
  const houseFootprints: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];

  const tmpObj = new THREE.Object3D();
  const pushInst = (
    list: THREE.Matrix4[],
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1,
    ry = 0,
    rx = 0,
    rz = 0
  ) => {
    tmpObj.position.set(x, y, z);
    tmpObj.rotation.set(rx, ry, rz);
    tmpObj.scale.set(sx, sy, sz);
    tmpObj.updateMatrix();
    list.push(tmpObj.matrix.clone());
  };

  // Hilfsfunktion: Freistehendes 3D-Banner mit Eisen-Wandhaltern (+0.46m Abstand -> 0 Clipping!)
  const addCastleBanner = (
    x: number,
    y: number,
    wallFaceZ: number,
    width: number,
    height: number,
    normalZ: 1 | -1 = 1
  ) => {
    const standoff = 0.46;
    const poleZ = wallFaceZ + normalZ * standoff;
    const mount = new THREE.Group();
    mount.position.set(x, y, 0);

    const bracketLen = standoff + 0.14;
    for (const side of [-1, 1]) {
      const bx = side * (width * 0.44);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, bracketLen), ironMat);
      arm.position.set(bx, 0.08, wallFaceZ + normalZ * (bracketLen * 0.5 - 0.04));
      mount.add(arm);
    }

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, width + 0.68, 8), darkTimberMat);
    pole.rotation.z = Math.PI / 2;
    pole.position.set(0, 0.08, poleZ);
    mount.add(pole);

    const clothPivot = new THREE.Group();
    clothPivot.position.set(0, 0.02, poleZ);
    mount.add(clothPivot);

    const bannerDepth = 0.085;
    const tipH = width * 0.42;
    const rectH = height - tipH;
    const shape = new THREE.Shape();
    shape.moveTo(-width / 2, 0);
    shape.lineTo(width / 2, 0);
    shape.lineTo(width / 2, -rectH);
    shape.lineTo(0, -height);
    shape.lineTo(-width / 2, -rectH);
    shape.closePath();

    const clothGeo = new THREE.ExtrudeGeometry(shape, { depth: bannerDepth, bevelEnabled: false, curveSegments: 1 });
    clothGeo.translate(0, 0, -bannerDepth / 2);
    const clothMesh = new THREE.Mesh(clothGeo, redBannerMat);
    clothMesh.castShadow = true;
    const clothOut = new THREE.Mesh(clothGeo, outlineMat);
    clothOut.scale.set(1.035, 1.012, 1.18);
    clothMesh.add(clothOut);
    clothPivot.add(clothMesh);

    for (const side of [-1, 1]) {
      const darkTrim = new THREE.Mesh(new THREE.BoxGeometry(0.14, rectH, bannerDepth + 0.022), bannerBorderMat);
      darkTrim.position.set(side * (width / 2 - 0.07), -rectH / 2, 0);
      clothPivot.add(darkTrim);

      const goldLine = new THREE.Mesh(new THREE.BoxGeometry(0.06, rectH - 0.16, bannerDepth + 0.03), goldAccentMat);
      goldLine.position.set(side * (width / 2 - 0.19), -rectH / 2, 0);
      clothPivot.add(goldLine);
    }

    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(width * 0.24, 0), goldAccentMat);
    crest.scale.set(1, 1.3, 0.26);
    crest.position.set(0, -height * 0.36, normalZ * (bannerDepth * 0.5 + 0.04));
    clothPivot.add(crest);

    clothPivot.rotation.x = -normalZ * 0.08;
    worldGroup.add(mount);
    banners.push({ mesh: clothPivot, normalZ, phase: banners.length * 1.37 });
  };

  // Brennende Feuerschale (Signal-Brazier) für Wachtürme, Tore & Zitadelle!
  const addBurningBrazier = (x: number, y: number, z: number, scale = 1.0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.scale.setScalar(scale);

    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.56, 0.55, 8), ironMat);
    stand.position.y = 0.28;
    g.add(stand);

    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.44, 0.48, 8), ironMat);
    bowl.position.y = 0.72;
    addEdgeContours(bowl, 28);
    g.add(bowl);

    const flameGroup = new THREE.Group();
    flameGroup.position.y = 0.96;
    const fOuter = new THREE.Mesh(new THREE.ConeGeometry(0.56, 1.35, 7), flameOuterMat);
    fOuter.position.y = 0.62;
    const fCore = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.95, 6), flameCoreMat);
    fCore.position.y = 0.44;
    flameGroup.add(fOuter, fCore);
    g.add(flameGroup);

    const halo = new THREE.Sprite(fireGlowSpriteMat);
    halo.position.set(0, 1.55, 0);
    halo.scale.set(4.6, 4.6, 1);
    g.add(halo);

    worldGroup.add(g);
    brazierPositions.push(new THREE.Vector3(x, y + 1.15 * scale, z));
    brazierFlames.push({ mesh: flameGroup, phase: brazierFlames.length * 1.13 });
  };

  // -------------------------------------------------------------------------
  // 1. HAUPTGELÄNDE, INNERE INSEL, KONZENTRISCHER WASSERKANAL & ÄUSSERER RING
  // -------------------------------------------------------------------------
  const INNER_ISLAND_R = 36;
  const CANAL_OUTER_R = 51;
  const OUTER_WALL_R = 82;
  const ISLAND_Y = 0.2;
  const WATER_Y = -0.95;

  // Weitläufige grüne Umland-Wiese (360x360)
  const groundGeo = new THREE.PlaneGeometry(360, 360, 24, 24);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMesh = new THREE.Mesh(groundGeo, grassMat);
  groundMesh.receiveShadow = true;
  groundMesh.name = 'MainGround';
  worldGroup.add(groundMesh);
  walkableMeshes.push(groundMesh);
  cameraObstacleMeshes.push(groundMesh);

  // Sanfte Berge & Hügel am fernen Horizont
  const hillMat = createAnimeToonMaterial({ color: 0x5c8a62, roughness: 0.9, rimColor: 0xe6f2dc, rimStrength: 0.14 });
  const hillCoords: [number, number, number, number][] = [
    [-168, -148, 52, 36],
    [-68, -185, 58, 44],
    [72, -182, 54, 42],
    [168, -142, 52, 35],
    [-184, 18, 48, 30],
    [184, 22, 50, 32],
    [-164, 162, 52, 30],
    [-32, 186, 60, 34],
    [52, 184, 56, 32],
    [168, 158, 52, 30],
  ];
  for (const [hx, hz, hr, hh] of hillCoords) {
    const hill = new THREE.Mesh(new THREE.ConeGeometry(hr, hh, 10), hillMat);
    hill.position.set(hx, hh * 0.42, hz);
    hill.scale.set(1.5, 1, 1.2);
    worldGroup.add(hill);
  }

  // Dunkler Kanalboden + animierte konzentrische Wasserfläche
  const canalBed = new THREE.Mesh(
    new THREE.RingGeometry(INNER_ISLAND_R - 1.5, CANAL_OUTER_R + 1.5, 64),
    createAnimeToonMaterial({ color: 0x16384c, roughness: 0.95 })
  );
  canalBed.rotation.x = -Math.PI / 2;
  canalBed.position.y = -1.65;
  worldGroup.add(canalBed);

  const { material: canalWaterMat, timeUniform: waterTimeUniform } = createCanalWaterMaterial(INNER_ISLAND_R, CANAL_OUTER_R);
  const canalWaterGeo = new THREE.RingGeometry(INNER_ISLAND_R - 0.5, CANAL_OUTER_R + 0.5, 84, 8);
  canalWaterGeo.rotateX(-Math.PI / 2);
  const canalWater = new THREE.Mesh(canalWaterGeo, canalWaterMat);
  canalWater.position.y = WATER_Y;
  worldGroup.add(canalWater);

  // Innere Stadtinsel (Kathedralen- & Gildenplatz, r = 36m, y = 0.20m)
  const innerIsland = new THREE.Mesh(new THREE.CylinderGeometry(INNER_ISLAND_R, INNER_ISLAND_R + 0.8, 2.2, 64), plazaStoneMat);
  innerIsland.position.y = ISLAND_Y - 1.1;
  innerIsland.receiveShadow = true;
  worldGroup.add(innerIsland);
  walkableMeshes.push(innerIsland);

  // Steinerner Kaimauer-Rand der Inneninsel
  const innerQuayRim = new THREE.Mesh(new THREE.TorusGeometry(INNER_ISLAND_R - 0.15, 0.35, 8, 64), castleTrimMat);
  innerQuayRim.rotation.x = Math.PI / 2;
  innerQuayRim.position.y = ISLAND_Y + 0.08;
  worldGroup.add(innerQuayRim);

  // Äußerer Stadtring (gepflasterter Ring zwischen Kanal r=51m und Ringmauer r=83m, y = 0.20m)
  const outerRingShape = new THREE.Shape();
  outerRingShape.absarc(0, 0, OUTER_WALL_R + 1.5, 0, Math.PI * 2, false);
  const outerHole = new THREE.Path();
  outerHole.absarc(0, 0, CANAL_OUTER_R, 0, Math.PI * 2, true);
  outerRingShape.holes.push(outerHole);
  const outerRingGeo = new THREE.ExtrudeGeometry(outerRingShape, { depth: 2.0, bevelEnabled: false, curveSegments: 56 });
  outerRingGeo.rotateX(Math.PI / 2);
  const outerRingMesh = new THREE.Mesh(outerRingGeo, cobbleRoadMat);
  outerRingMesh.position.y = ISLAND_Y;
  outerRingMesh.receiveShadow = true;
  worldGroup.add(outerRingMesh);
  walkableMeshes.push(outerRingMesh);

  const outerQuayRim = new THREE.Mesh(new THREE.TorusGeometry(CANAL_OUTER_R + 0.15, 0.35, 8, 64), castleTrimMat);
  outerQuayRim.rotation.x = Math.PI / 2;
  outerQuayRim.position.y = ISLAND_Y + 0.08;
  worldGroup.add(outerQuayRim);

  // Zier-Kreisringe auf dem Kathedralenplatz
  const plazaRing1 = new THREE.Mesh(new THREE.RingGeometry(10.8, 11.4, 48), goldAccentMat);
  plazaRing1.rotation.x = -Math.PI / 2;
  plazaRing1.position.set(0, ISLAND_Y + 0.02, 6.5);
  worldGroup.add(plazaRing1);

  // Instanced Zier-Pflastersteine entlang der Hauptachsen & Ringstraße
  for (let i = 0; i < 44; i++) {
    const ang = (i / 44) * Math.PI * 2;
    pushInst(instPavingAccents, Math.cos(ang) * 28.5, ISLAND_Y + 0.015, Math.sin(ang) * 28.5, 1.4, 0.05, 0.9, -ang);
    pushInst(instPavingAccents, Math.cos(ang) * 66.0, ISLAND_Y + 0.015, Math.sin(ang) * 66.0, 1.7, 0.05, 1.0, -ang);
  }

  // Kanal-Ufer-Kollisionen (lassen die 4 Hauptbrücken, SW-Holzdachbrücke, SO-Bogenbrücke & SO-Hafensteg frei!)
  const isBridgeAngle = (ang: number): boolean => {
    const a = ((ang % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const cardinals = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
    for (const c of cardinals) {
      let diff = Math.abs(a - c);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < 0.17) return true;
    }
    return false;
  };
  const isDiagonalBridgeAngle = (ang: number): boolean => {
    const a = ((ang % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    for (const c of [0.94, 2.38]) {
      let diff = Math.abs(a - c);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < 0.14) return true;
    }
    return false;
  };

  // Innere befestigte Kanal-Ringmauer um die Kathedralen-Insel (exakt wie im Konzeptbild!)
  for (let i = 0; i < 48; i++) {
    const ang = (i / 48) * Math.PI * 2;
    const onMainBridge = isBridgeAngle(ang);
    const onDiagBridge = isDiagonalBridgeAngle(ang);
    const isHarborOpening = Math.abs(ang - 0.62) < 0.13;
    const midR = (INNER_ISLAND_R + CANAL_OUTER_R) * 0.5;

    if (!onMainBridge && !onDiagBridge && !isHarborOpening) {
      const ix = Math.cos(ang) * (INNER_ISLAND_R - 0.5);
      const iz = Math.sin(ang) * (INNER_ISLAND_R - 0.5);
      const segLen = (2 * Math.PI * INNER_ISLAND_R) / 48 + 0.35;
      pushInst(instWallBlocks, ix, ISLAND_Y + 2.1, iz, 1.45, 4.2, segLen, -ang);
      pushInst(instMerlons, Math.cos(ang) * (INNER_ISLAND_R + 0.12), ISLAND_Y + 4.55, Math.sin(ang) * (INNER_ISLAND_R + 0.12), 0.58, 0.95, 1.4, -ang);
      colliders.push(createBoxCollider(ix, 1.6, iz, 2.4, 4.6, 2.4));
    }

    if (!onMainBridge && !onDiagBridge) {
      const ox = Math.cos(ang) * (CANAL_OUTER_R - 1.1);
      const oz = Math.sin(ang) * (CANAL_OUTER_R - 1.1);
      colliders.push(createBoxCollider(ox, 0.5, oz, 3.6, 2.2, 3.6));
      if (!isHarborOpening) {
        colliders.push(createBoxCollider(Math.cos(ang) * midR, 0.2, Math.sin(ang) * midR, 4.8, 2.2, 4.8));
      }
    }
  }

  // Kleine innere Eck-Wachtürme & Torhäuser an der inneren Kanalmauer (wie im Konzeptbild!)
  for (const ang of [0.34, 1.24, 1.9, 2.78, 3.55, 4.35, 5.12, 5.9]) {
    const tx = Math.cos(ang) * (INNER_ISLAND_R - 0.4);
    const tz = Math.sin(ang) * (INNER_ISLAND_R - 0.4);
    const turret = new THREE.Mesh(new THREE.BoxGeometry(3.4, 7.2, 3.4), castleWallMat);
    turret.position.set(tx, ISLAND_Y + 3.6, tz);
    turret.rotation.y = -ang;
    turret.castShadow = true;
    addEdgeContours(turret, 28);
    worldGroup.add(turret);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(2.65, 3.4, 4), roofTileMat);
    cap.rotation.y = -ang + Math.PI / 4;
    cap.position.set(tx, ISLAND_Y + 8.9, tz);
    worldGroup.add(cap);
    colliders.push(createBoxCollider(tx, ISLAND_Y + 3.5, tz, 3.5, 7.2, 3.5));
  }

  // -------------------------------------------------------------------------
  // 2. MONUMENTALE GOTISCHE KATHEDRALE (ZENTRUM: x = 0, z = -19.5)
  // -------------------------------------------------------------------------
  {
    const cz = -19.5;
    const cat = new THREE.Group();
    cat.position.set(0, ISLAND_Y, cz);

    // Gestuftes Eingangs-Podest (begehbar über exakte HeightZone!)
    const podium = new THREE.Mesh(new THREE.BoxGeometry(17.5, 1.2, 23.0), castleTrimMat);
    podium.position.set(0, 0.6, 0);
    podium.castShadow = true;
    podium.receiveShadow = true;
    addEdgeContours(podium, 26);
    cat.add(podium);

    // 5 breite Eingangsstufen vorne (+Z -> Welt z = -5.9 .. -8.6)
    for (let s = 0; s < 5; s++) {
      const stepH = (s + 1) * 0.24;
      const step = new THREE.Mesh(new THREE.BoxGeometry(10.5, stepH, 0.72), castleTrimMat);
      step.position.set(0, stepH / 2, 13.6 - s * 0.68);
      step.receiveShadow = true;
      cat.add(step);
      walkableMeshes.push(step);
    }

    // EXAKTE HeightZone für die Kathedralen-Freitreppe & Vorpodest (kein Schweben / Durchclippen!)
    heightZones.push({
      minX: -5.4,
      maxX: 5.4,
      minZ: cz + 9.8,
      maxZ: cz + 14.1,
      getHeight: (_x, z) => {
        const localZ = z - cz;
        if (localZ <= 10.6) return ISLAND_Y + 1.2;
        const t = THREE.MathUtils.clamp((14.0 - localZ) / 3.4, 0, 1);
        return ISLAND_Y + t * 1.2;
      },
    });

    // Zwei ikonische lodernde Feuerschalen auf Steinsockeln vor den Kathedralen-Stufen (wie im Konzeptbild!)
    for (const side of [-1, 1]) {
      const ped = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.6, 1.7), castleTrimMat);
      ped.position.set(side * 6.8, ISLAND_Y + 0.8, cz + 14.8);
      ped.castShadow = true;
      addEdgeContours(ped, 28);
      worldGroup.add(ped);
      colliders.push(createBoxCollider(side * 6.8, ISLAND_Y + 1.1, cz + 14.8, 1.85, 2.4, 1.85));
      addBurningBrazier(side * 6.8, ISLAND_Y + 1.6, cz + 14.8, 1.15);
    }

    // Hohes gotisches Hauptschiff (Nave) + Dach
    const nave = new THREE.Mesh(new THREE.BoxGeometry(13.6, 17.5, 20.5), cathedralStoneMat);
    nave.position.set(0, 1.2 + 8.75, -0.5);
    nave.castShadow = true;
    nave.receiveShadow = true;
    addEdgeContours(nave, 26);
    cat.add(nave);

    const roofPitch = 0.72;
    const slopeLen = 9.4;
    for (const side of [-1, 1]) {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.4, 21.4), roofSlateMat);
      roof.position.set(side * 3.55, 21.5, -0.5);
      roof.rotation.z = -side * roofPitch;
      roof.castShadow = true;
      addEdgeContours(roof, 26);
      cat.add(roof);
    }
    const roofCrest = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.65, 21.4), goldAccentMat);
    roofCrest.position.set(0, 24.75, -0.5);
    cat.add(roofCrest);

    // Gotischer Dreiecksgiebel vorne mit Goldkante
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-7.0, 0);
    gableShape.lineTo(7.0, 0);
    gableShape.lineTo(0, 6.4);
    gableShape.closePath();
    const gable = new THREE.Mesh(new THREE.ExtrudeGeometry(gableShape, { depth: 0.6, bevelEnabled: false }), cathedralStoneMat);
    gable.position.set(0, 18.6, 9.45);
    addEdgeContours(gable, 26, true);
    cat.add(gable);

    // Monumentales gotisches Portal mit goldenem Spitzbogen
    const portalRecess = new THREE.Mesh(new THREE.BoxGeometry(5.2, 6.4, 0.65), new THREE.MeshBasicMaterial({ color: 0x1a1520 }));
    portalRecess.position.set(0, 4.4, 9.65);
    cat.add(portalRecess);
    const portalDoor = new THREE.Mesh(new THREE.BoxGeometry(4.4, 5.8, 0.35), darkTimberMat);
    portalDoor.position.set(0, 4.1, 9.88);
    cat.add(portalDoor);
    const portalArch = new THREE.Mesh(new THREE.TorusGeometry(2.65, 0.32, 8, 18, Math.PI), goldAccentMat);
    portalArch.position.set(0, 6.8, 9.85);
    cat.add(portalArch);

    // LEUCHTENDE BUNTGLAS-ROSETTE ÜBER DEM PORTAL!
    const roseTex = createRoseWindowTexture();
    const roseMat = new THREE.MeshBasicMaterial({ map: roseTex });
    const roseDisc = new THREE.Mesh(new THREE.CircleGeometry(3.25, 28), roseMat);
    roseDisc.position.set(0, 13.4, 9.85);
    cat.add(roseDisc);

    const roseFrame = new THREE.Mesh(new THREE.TorusGeometry(3.32, 0.28, 8, 28), goldAccentMat);
    roseFrame.position.set(0, 13.4, 9.86);
    cat.add(roseFrame);

    const roseHalo = new THREE.Sprite(warmGlowSpriteMat);
    roseHalo.position.set(0, 13.4, 10.6);
    roseHalo.scale.set(9.2, 9.2, 1);
    cat.add(roseHalo);

    // Zwillings-Glockentürme links & rechts der Fassade (h = 39m)
    for (const side of [-1, 1]) {
      const tx = side * 7.8;
      const tz = 7.5;
      const tower = new THREE.Mesh(new THREE.BoxGeometry(4.6, 26, 4.6), cathedralStoneMat);
      tower.position.set(tx, 14.2, tz);
      tower.castShadow = true;
      tower.receiveShadow = true;
      addEdgeContours(tower, 26);
      cat.add(tower);

      const spire = new THREE.Mesh(new THREE.ConeGeometry(3.55, 11.5, 4), roofSlateMat);
      spire.rotation.y = Math.PI / 4;
      spire.position.set(tx, 27.2 + 5.75, tz);
      spire.castShadow = true;
      addEdgeContours(spire, 26);
      cat.add(spire);

      const finial = new THREE.Mesh(new THREE.ConeGeometry(0.26, 2.4, 6), goldAccentMat);
      finial.position.set(tx, 39.8, tz);
      cat.add(finial);

      for (const wy of [8.2, 16.5, 22.8]) {
        const winFrame = new THREE.Mesh(new THREE.BoxGeometry(1.55, 3.6, 0.28), goldAccentMat);
        winFrame.position.set(tx, wy, tz + 2.28);
        cat.add(winFrame);
        const winGlow = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 3.1), goldWindowMat);
        winGlow.position.set(tx, wy, tz + 2.45);
        cat.add(winGlow);
      }
    }

    // Hoher gotischer Mittelturm mit GOLDENER LEUCHT-LATERNE (exakt wie im Konzeptbild!)
    const centralBase = new THREE.Mesh(new THREE.BoxGeometry(6.6, 13.5, 6.6), cathedralStoneMat);
    centralBase.position.set(0, 27.5, -2.5);
    centralBase.castShadow = true;
    addEdgeContours(centralBase, 26);
    cat.add(centralBase);

    // Leuchtende goldene Vierungs-Laterne im Zentrum des Turms
    const lanternCore = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.8, 7.6, 8), goldWindowMat);
    lanternCore.position.set(0, 31.0, -2.5);
    cat.add(lanternCore);
    const lanternHalo = new THREE.Sprite(warmGlowSpriteMat);
    lanternHalo.position.set(0, 31.2, -2.5);
    lanternHalo.scale.set(14.5, 14.5, 1);
    cat.add(lanternHalo);

    const centralSpire = new THREE.Mesh(new THREE.ConeGeometry(4.4, 17.5, 8), goldAccentMat);
    centralSpire.position.set(0, 34.5 + 8.75, -2.5);
    centralSpire.castShadow = true;
    addEdgeContours(centralSpire, 26);
    cat.add(centralSpire);

    const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.34, 3.4, 0.34), goldAccentMat);
    crossV.position.set(0, 53.2, -2.5);
    const crossH = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.34, 0.34), goldAccentMat);
    crossH.position.set(0, 54.0, -2.5);
    cat.add(crossV, crossH);

    // Gotische Strebebögen & leuchtende Seitenfenster an beiden Flanken
    for (const side of [-1, 1]) {
      for (let bz = -8.0; bz <= 4.0; bz += 4.0) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 14.5, 1.4), castleTrimMat);
        pillar.position.set(side * 8.6, 8.4, bz);
        pillar.castShadow = true;
        addEdgeContours(pillar, 28);
        cat.add(pillar);

        const flyer = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.65, 0.8), castleTrimMat);
        flyer.position.set(side * 7.6, 14.4, bz);
        flyer.rotation.z = -side * 0.42;
        cat.add(flyer);

        const sideWin = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 4.6), goldWindowMat);
        sideWin.rotation.y = side * (Math.PI / 2);
        sideWin.position.set(side * 6.86, 10.5, bz + 2.0);
        cat.add(sideWin);
      }
    }

    worldGroup.add(cat);
    cameraObstacleMeshes.push(nave, podium);
    colliders.push(createBoxCollider(0, 9, cz - 0.5, 18.2, 18, 20.6));
    houseFootprints.push({ minX: -12, maxX: 12, minZ: cz - 14, maxZ: cz + 14 });

    addCastleBanner(-7.8, 17.5, cz + 7.5 + 2.3, 1.85, 6.2, 1);
    addCastleBanner(7.8, 17.5, cz + 7.5 + 2.3, 1.85, 6.2, 1);
  }

  // 2A. NORDWEST-ABTEI / RATHAUS-BURG AUF DER INNENINSEL (wie links neben der Kathedrale im Konzeptbild!)
  {
    const ax = -22.5;
    const az = -20.0;
    const abbey = new THREE.Group();
    abbey.position.set(ax, ISLAND_Y, az);
    abbey.rotation.y = 0.35;

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(12.5, 2.2, 9.6), castleMossyMat);
    plinth.position.y = 1.1;
    abbey.add(plinth);
    const hall = new THREE.Mesh(new THREE.BoxGeometry(11.0, 9.4, 8.0), cathedralStoneMat);
    hall.position.y = 6.9;
    hall.castShadow = true;
    addEdgeContours(hall, 28);
    abbey.add(hall);
    const hallRoof = new THREE.Mesh(new THREE.ConeGeometry(7.2, 5.4, 4), roofSlateMat);
    hallRoof.rotation.y = Math.PI / 4;
    hallRoof.scale.set(1.25, 1, 0.9);
    hallRoof.position.y = 14.3;
    abbey.add(hallRoof);
    for (const tx of [-4.6, 4.6]) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(3.2, 15.5, 3.2), cathedralStoneMat);
      t.position.set(tx, 7.75, 2.4);
      t.castShadow = true;
      abbey.add(t);
      const sp = new THREE.Mesh(new THREE.ConeGeometry(2.5, 6.2, 4), roofSlateMat);
      sp.rotation.y = Math.PI / 4;
      sp.position.set(tx, 18.6, 2.4);
      abbey.add(sp);
    }
    worldGroup.add(abbey);
    cameraObstacleMeshes.push(hall);
    colliders.push(createBoxCollider(ax, ISLAND_Y + 6, az, 12.6, 14, 10.2));
    houseFootprints.push({ minX: ax - 8, maxX: ax + 8, minZ: az - 7, maxZ: az + 7 });
  }

  // -------------------------------------------------------------------------
  // 2B. GROSSER STEINERNER DORFBRUNNEN AUF DEM KATHEDRALENPLATZ (0, 0.2, 6.5)
  // -------------------------------------------------------------------------
  const fountainWaterStreams: THREE.Mesh[] = [];
  let fountainWaterSurface: THREE.Mesh | null = null;
  {
    const fx = 0;
    const fz = 6.5;
    const fg = new THREE.Group();
    fg.position.set(fx, ISLAND_Y, fz);

    const stepBase = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.65, 0.26, 8), castleTrimMat);
    stepBase.position.y = 0.13;
    stepBase.receiveShadow = true;
    addEdgeContours(stepBase, 26);
    fg.add(stepBase);

    const basinOuter = new THREE.Mesh(new THREE.CylinderGeometry(2.85, 3.05, 1.0, 8), castleMossyMat);
    basinOuter.position.y = 0.68;
    basinOuter.castShadow = true;
    addEdgeContours(basinOuter, 26);
    fg.add(basinOuter);

    const basinRim = new THREE.Mesh(new THREE.TorusGeometry(2.74, 0.22, 8, 8), castleTrimMat);
    basinRim.rotation.x = Math.PI / 2;
    basinRim.rotation.z = Math.PI / 8;
    basinRim.position.y = 1.18;
    fg.add(basinRim);

    const waterSurf = new THREE.Mesh(new THREE.CylinderGeometry(2.58, 2.58, 0.08, 16), fountainWaterMat);
    waterSurf.position.y = 1.02;
    fg.add(waterSurf);
    fountainWaterSurface = waterSurf;

    const centerPillar = new THREE.Mesh(
      createSculptedProfileGeometry(
        [
          { y: 0.85, rx: 0.74, rz: 0.74 },
          { y: 1.5, rx: 0.52, rz: 0.52 },
          { y: 2.35, rx: 0.4, rz: 0.4 },
          { y: 2.55, rx: 1.05, rz: 1.05 },
          { y: 2.78, rx: 1.1, rz: 1.1 },
          { y: 2.9, rx: 0.36, rz: 0.36 },
          { y: 3.7, rx: 0.28, rz: 0.28 },
          { y: 4.05, rx: 0.12, rz: 0.12 },
        ],
        10
      ),
      castleTrimMat
    );
    centerPillar.castShadow = true;
    fg.add(centerPillar);

    const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 1), goldAccentMat);
    orb.position.y = 4.28;
    fg.add(orb);

    const jetMat = new THREE.MeshBasicMaterial({ color: 0xd9f5ff, transparent: true, opacity: 0.72 });
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(ang) * 0.44, 3.55, Math.sin(ang) * 0.44),
        new THREE.Vector3(Math.cos(ang) * 1.1, 3.15, Math.sin(ang) * 1.1),
        new THREE.Vector3(Math.cos(ang) * 1.75, 2.1, Math.sin(ang) * 1.75),
        new THREE.Vector3(Math.cos(ang) * 1.98, 1.04, Math.sin(ang) * 1.98),
      ]);
      const jet = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.05, 5, false), jetMat);
      fg.add(jet);
      fountainWaterStreams.push(jet);
    }

    worldGroup.add(fg);
    cameraObstacleMeshes.push(basinOuter, centerPillar);
    colliders.push(createBoxCollider(fx, 1.5, fz, 6.2, 3.0, 6.2));
  }

  // -------------------------------------------------------------------------
  // 3. VIER MEHRBOGIGE STEINBRÜCKEN, HAFENSTEG & VERTÄUTE SEGEL-/RUDERBOOTE
  // -------------------------------------------------------------------------
  const bridges: BridgeZone[] = [];

  const buildStoneBridge = (id: string, label: string, dirX: number, dirZ: number) => {
    const startR = INNER_ISLAND_R - 1.0; // 35
    const endR = CANAL_OUTER_R + 1.0; // 52
    const span = endR - startR; // 17
    const midR = (startR + endR) * 0.5; // 43.5
    const width = 9.4;
    const archRise = 1.42;
    const isNS = Math.abs(dirZ) > 0.5;

    const g = new THREE.Group();
    const cx = dirX * midR;
    const cz = dirZ * midR;
    g.position.set(cx, 0, cz);
    if (!isNS) g.rotation.y = Math.PI / 2;

    // 10 sanft gewölbte Fahrbahn-Platten entlang der Brücke (entlang lokaler Z-Achse)
    const segs = 10;
    const segLen = span / segs;
    for (let i = 0; i < segs; i++) {
      const t = (i + 0.5) / segs;
      const deckY = ISLAND_Y + Math.sin(t * Math.PI) * archRise;
      const lz = -span / 2 + t * span;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(width, 0.45, segLen + 0.14), plazaStoneMat);
      slab.position.set(0, deckY - 0.22, lz);
      slab.receiveShadow = true;
      slab.castShadow = true;
      g.add(slab);
      walkableMeshes.push(slab);

      // Steinerne Brüstungen links & rechts
      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.92, segLen + 0.08), castleTrimMat);
        rail.position.set(side * (width / 2 - 0.28), deckY + 0.42, lz);
        rail.castShadow = true;
        addEdgeContours(rail, 30);
        g.add(rail);
      }
    }

    // 4 steinerne Brückenpfeiler im Wasser + 3 sichtbare Steinbögen
    for (const pz of [-6.0, -2.0, 2.0, 6.0]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(width + 0.35, 3.2, 1.35), castleMossyMat);
      pier.position.set(0, WATER_Y + 0.5, pz);
      pier.castShadow = true;
      addEdgeContours(pier, 28);
      g.add(pier);
    }

    // 4 warm leuchtende Brückenlaternen an den Enden & der Mitte
    for (const side of [-1, 1]) {
      for (const lz of [-span * 0.42, 0, span * 0.42]) {
        const t = (lz + span / 2) / span;
        const deckY = ISLAND_Y + Math.sin(t * Math.PI) * archRise;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 2.35, 6), ironMat);
        post.position.set(side * (width / 2 - 0.28), deckY + 2.0, lz);
        g.add(post);
        const lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), windowGlowMat);
        lamp.position.set(side * (width / 2 - 0.28), deckY + 3.25, lz);
        g.add(lamp);
        const halo = new THREE.Sprite(warmGlowSpriteMat);
        halo.position.set(side * (width / 2 - 0.28), deckY + 3.25, lz);
        halo.scale.set(2.4, 2.4, 1);
        g.add(halo);
      }
    }

    worldGroup.add(g);

    // Exakte HeightZone für absolut flüssiges Überqueren der Bogenbrücke!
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
          return ISLAND_Y + Math.sin(t * Math.PI) * archRise;
        },
      });
      // Brüstungs-Kollider links/rechts
      for (const side of [-1, 1]) {
        colliders.push(createBoxCollider(side * (width / 2 + 0.15), 1.4, cz, 0.65, 3.2, span));
      }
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
          return ISLAND_Y + Math.sin(t * Math.PI) * archRise;
        },
      });
      for (const side of [-1, 1]) {
        colliders.push(createBoxCollider(cx, 1.4, side * (width / 2 + 0.15), span, 3.2, 0.65));
      }
    }

    bridges.push({ id, label, center: new THREE.Vector3(cx, ISLAND_Y + archRise, cz), radius: 7.0 });
  };

  buildStoneBridge('bridge_south', 'Südbrücke', 0, 1);
  buildStoneBridge('bridge_north', 'Nordbrücke', 0, -1);
  buildStoneBridge('bridge_east', 'Ostbrücke', 1, 0);
  buildStoneBridge('bridge_west', 'Westbrücke', -1, 0);

  // Zusätzliche ikonische Diagonal-Brücken aus dem Konzeptbild:
  // 1) Südwestliche überdachte Fachwerkbrücke (Ponte-Vecchio-Stil!) bei ang = 2.38 rad
  // 2) Südöstliche Steinbogenbrücke bei ang = 0.94 rad
  const buildDiagonalBridge = (id: string, label: string, angle: number, covered: boolean) => {
    const startR = INNER_ISLAND_R - 1.0;
    const endR = CANAL_OUTER_R + 1.0;
    const span = endR - startR;
    const midR = (startR + endR) * 0.5;
    const width = 7.4;
    const archRise = 1.35;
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
      const slab = new THREE.Mesh(new THREE.BoxGeometry(width, 0.45, segLen + 0.14), plazaStoneMat);
      slab.position.set(0, deckY - 0.22, lz);
      slab.receiveShadow = true;
      slab.castShadow = true;
      g.add(slab);
      walkableMeshes.push(slab);

      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.92, segLen + 0.08), castleTrimMat);
        rail.position.set(side * (width / 2 - 0.24), deckY + 0.42, lz);
        g.add(rail);
      }
    }

    for (const pz of [-5.2, 0, 5.2]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(width + 0.3, 3.2, 1.3), castleMossyMat);
      pier.position.set(0, WATER_Y + 0.5, pz);
      g.add(pier);
    }

    if (covered) {
      // Überdachte Fachwerk-Galerie mit rotem Ziegeldach über der SW-Brücke!
      for (const side of [-1, 1]) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(0.32, 2.8, span - 1.2), plasterOchreMat);
        wall.position.set(side * (width / 2 - 0.2), ISLAND_Y + archRise + 1.8, 0);
        wall.castShadow = true;
        g.add(wall);
        const slope = new THREE.Mesh(new THREE.BoxGeometry(width * 0.62, 0.24, span + 0.6), roofTileMat);
        slope.position.set(side * (width * 0.26), ISLAND_Y + archRise + 4.15, 0);
        slope.rotation.z = -side * 0.52;
        slope.castShadow = true;
        g.add(slope);
      }
    }

    worldGroup.add(g);
    bridges.push({ id, label, center: new THREE.Vector3(cx, ISLAND_Y + archRise, cz), radius: 6.5 });

    // Begehbare Diagonal-HeightZone (prüft lokalen Abstand zur Brückenachse!)
    heightZones.push({
      minX: Math.min(dirX * startR, dirX * endR) - 4.8,
      maxX: Math.max(dirX * startR, dirX * endR) + 4.8,
      minZ: Math.min(dirZ * startR, dirZ * endR) - 4.8,
      maxZ: Math.max(dirZ * startR, dirZ * endR) + 4.8,
      getHeight: (x, z) => {
        const along = x * dirX + z * dirZ;
        const perp = Math.abs(-x * dirZ + z * dirX);
        if (perp <= width * 0.56 && along >= startR && along <= endR) {
          const t = THREE.MathUtils.clamp((along - startR) / span, 0, 1);
          return ISLAND_Y + Math.sin(t * Math.PI) * archRise;
        }
        const r = Math.hypot(x, z);
        if (r <= INNER_ISLAND_R || r >= CANAL_OUTER_R) return ISLAND_Y;
        return 0;
      },
    });
  };

  buildDiagonalBridge('bridge_sw_covered', 'Überdachte Handelsbrücke', 2.38, true);
  buildDiagonalBridge('bridge_se_arched', 'Hafen-Bogenbrücke', 0.94, false);

  // Zusätzliche dekorative Holz-Anlegestege rund um den Kanal (wie im Konzeptbild!)
  for (const [dockAng, fromOuter] of [
    [1.82, false],
    [2.82, true],
    [3.55, false],
    [4.28, true],
    [5.85, false],
  ] as [number, boolean][]) {
    const dx = Math.cos(dockAng);
    const dz = Math.sin(dockAng);
    const rDock = fromOuter ? CANAL_OUTER_R - 2.6 : INNER_ISLAND_R + 2.6;
    const dg = new THREE.Group();
    dg.position.set(dx * rDock, WATER_Y + 0.58, dz * rDock);
    dg.rotation.y = Math.atan2(dx, dz);
    const dDeck = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.2, 5.6), woodMat);
    dDeck.receiveShadow = true;
    dg.add(dDeck);
    for (const sx of [-1.5, 1.5]) {
      for (const sz of [-2.2, 2.2]) {
        const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.8, 6), darkTimberMat);
        pil.position.set(sx, -0.5, sz);
        dg.add(pil);
      }
    }
    worldGroup.add(dg);
  }

  // Begehbarer Holz-Hafensteg am südöstlichen Kanalufer (Kapitel-2-Untersuchungsort!)
  let harborClue: StoryClueObject;
  {
    const ang = 0.62;
    const dirX = Math.cos(ang);
    const dirZ = Math.sin(ang);
    const pierGroup = new THREE.Group();
    const pierStartX = dirX * 34.5;
    const pierStartZ = dirZ * 34.5;
    const pierEndX = dirX * 42.2;
    const pierEndZ = dirZ * 42.2;
    const pierMidX = (pierStartX + pierEndX) * 0.5;
    const pierMidZ = (pierStartZ + pierEndZ) * 0.5;

    pierGroup.position.set(pierMidX, 0, pierMidZ);
    pierGroup.rotation.y = Math.atan2(dirX, dirZ);

    const deck = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.24, 9.2), woodMat);
    deck.position.y = -0.22;
    deck.receiveShadow = true;
    deck.castShadow = true;
    addEdgeContours(deck, 28);
    pierGroup.add(deck);
    walkableMeshes.push(deck);

    for (const sx of [-2.2, 2.2]) {
      for (const sz of [-3.6, 0, 3.6]) {
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 2.5, 7), darkTimberMat);
        piling.position.set(sx, -0.4, sz);
        pierGroup.add(piling);
      }
    }
    worldGroup.add(pierGroup);

    heightZones.push({
      minX: Math.min(pierStartX, pierEndX) - 3.6,
      maxX: Math.max(pierStartX, pierEndX) + 3.6,
      minZ: Math.min(pierStartZ, pierEndZ) - 3.6,
      maxZ: Math.max(pierStartZ, pierEndZ) + 3.6,
      getHeight: (x, z) => {
        const r = Math.hypot(x, z);
        if (r <= INNER_ISLAND_R) return ISLAND_Y;
        const t = THREE.MathUtils.clamp((r - INNER_ISLAND_R) / 3.0, 0, 1);
        return THREE.MathUtils.lerp(ISLAND_Y, -0.1, t);
      },
    });

    const cluePos = new THREE.Vector3(dirX * 39.2, -0.06, dirZ * 39.2);
    const clueGroup = new THREE.Group();
    clueGroup.position.copy(cluePos);

    const runeRing = new THREE.Mesh(
      new THREE.RingGeometry(0.65, 0.92, 24),
      new THREE.MeshBasicMaterial({ color: 0xc084fc, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    );
    runeRing.rotation.x = -Math.PI / 2;
    runeRing.position.y = 0.04;
    clueGroup.add(runeRing);

    const shardMat = createAnimeToonMaterial({
      color: 0x3b125e,
      emissive: 0x7e22ce,
      emissiveIntensity: 0.75,
      rimColor: 0xe879f9,
      rimStrength: 0.7,
    });
    for (let i = 0; i < 3; i++) {
      const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.24 - i * 0.04, 0), shardMat);
      shard.scale.set(0.65, 1.8, 0.65);
      shard.position.set((i - 1) * 0.34, 0.42 + (i === 1 ? 0.14 : 0), (i % 2) * 0.24 - 0.1);
      shard.rotation.z = (i - 1) * 0.25;
      clueGroup.add(shard);
    }
    const clueHalo = new THREE.Sprite(violetGlowSpriteMat);
    clueHalo.position.set(0, 0.75, 0);
    clueHalo.scale.set(2.8, 2.8, 1);
    clueGroup.add(clueHalo);
    worldGroup.add(clueGroup);

    harborClue = {
      id: 'harbor_shadow_clue',
      label: 'Schatten-Spuren am Hafensteg',
      position: cluePos,
      group: clueGroup,
    };
  }

  // 18 vertäute Segel- & Ruderboote auf dem Wasserkanal (belebtes Kanalbild!)
  const addCanalBoat = (angle: number, radius: number, isSailboat: boolean) => {
    const boat = new THREE.Group();
    const bx = Math.cos(angle) * radius;
    const bz = Math.sin(angle) * radius;
    boat.position.set(bx, WATER_Y + 0.16, bz);
    boat.rotation.y = -angle;

    const hullLen = isSailboat ? 5.6 : 3.4;
    const hullW = isSailboat ? 1.85 : 1.25;
    const hull = new THREE.Mesh(new THREE.BoxGeometry(hullW, 0.72, hullLen), darkTimberMat);
    hull.castShadow = true;
    addEdgeContours(hull, 28);
    boat.add(hull);

    const prow = new THREE.Mesh(new THREE.ConeGeometry(hullW * 0.56, 1.4, 4), darkTimberMat);
    prow.rotation.x = Math.PI / 2;
    prow.rotation.y = Math.PI / 4;
    prow.position.set(0, 0.04, hullLen / 2 + 0.55);
    boat.add(prow);

    const bench = new THREE.Mesh(new THREE.BoxGeometry(hullW - 0.2, 0.12, 0.5), woodMat);
    bench.position.set(0, 0.34, 0);
    boat.add(bench);

    if (isSailboat) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 5.4, 6), woodMat);
      mast.position.set(0, 2.9, 0.2);
      mast.castShadow = true;
      boat.add(mast);

      const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.2, 6), woodMat);
      yard.rotation.z = Math.PI / 2;
      yard.position.set(0, 4.6, 0.35);
      boat.add(yard);

      const sail = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 3.2, 2, 3), sailClothMat);
      sail.position.set(0, 3.1, 0.42);
      sail.rotation.x = -0.14;
      boat.add(sail);
    }

    worldGroup.add(boat);
    mooredBoats.push({ group: boat, baseY: WATER_Y + 0.16, phase: angle * 2.7 });
  };

  const boatSpecs: [number, number, boolean][] = [
    [0.24, 43.2, true],
    [0.44, 46.8, false],
    [0.76, 44.5, false],
    [1.18, 42.5, true],
    [1.36, 46.2, false],
    [1.82, 43.4, true],
    [2.05, 46.5, false],
    [2.64, 43.8, true],
    [2.84, 46.0, false],
    [3.38, 43.0, true],
    [3.65, 45.8, false],
    [3.92, 42.6, true],
    [4.24, 45.2, false],
    [4.46, 42.8, true],
    [5.04, 43.5, true],
    [5.35, 46.2, false],
    [5.68, 42.8, true],
    [6.02, 45.5, false],
  ];
  for (const [ba, br, isSail] of boatSpecs) addCanalBoat(ba, br, isSail);

  // -------------------------------------------------------------------------
  // 4. FACHWERKHÄUSER, GILDENHAUS, SCHMIEDE & MARKTSTÄNDE
  // -------------------------------------------------------------------------
  interface HouseOptions {
    ochre?: boolean;
    sage?: boolean;
    slateRoof?: boolean;
    stories?: 2 | 3;
    hasBalcony?: boolean;
    yBase?: number;
    sign?: { title: string; subtitle: string; bgHex: string; icon: 'mug' | 'anvil' | 'bread' | 'sword' | 'guild' };
  }

  const buildHalfTimberHouse = (
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    rotY: number,
    opts: HouseOptions = {}
  ) => {
    const { ochre = false, sage = false, slateRoof = false, stories = 2, hasBalcony = false, yBase = ISLAND_Y, sign } = opts;
    const house = new THREE.Group();
    house.position.set(x, yBase, z);
    house.rotation.y = rotY;

    const wallPlasterMat = sage ? plasterSageMat : ochre ? plasterOchreMat : plasterCreamMat;
    const activeRoofMat = slateRoof ? roofSlateMat : roofTileMat;

    const baseH = stories === 3 ? h * 0.34 : h * 0.42;
    const baseMesh = new THREE.Mesh(new THREE.BoxGeometry(w, baseH, d), castleMossyMat);
    baseMesh.position.y = baseH / 2;
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    addEdgeContours(baseMesh, 28);
    house.add(baseMesh);

    const upperW = w + 0.62;
    const upperD = d + 0.62;
    const upperH = h - baseH;
    const upperY = baseH + upperH / 2;

    const upperMesh = new THREE.Mesh(new THREE.BoxGeometry(upperW, upperH, upperD), wallPlasterMat);
    upperMesh.position.y = upperY;
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    addEdgeContours(upperMesh, 28);
    house.add(upperMesh);

    // Vorstehende Fachwerkbalken (kompakt für hohe FPS!)
    const beamT = 0.24;
    for (const by of [baseH + 0.1, h - 0.1]) {
      const fBeam = new THREE.Mesh(new THREE.BoxGeometry(upperW + 0.18, beamT, upperD + 0.18), darkTimberMat);
      fBeam.position.y = by;
      house.add(fBeam);
    }
    for (const px of [-upperW / 2, 0, upperW / 2]) {
      for (const pz of [-upperD / 2, upperD / 2]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(beamT, upperH, beamT), darkTimberMat);
        post.position.set(px + Math.sign(px) * 0.03, upperY, pz + Math.sign(pz) * 0.03);
        house.add(post);
      }
    }

    if (hasBalcony) {
      const balW = Math.min(3.6, upperW * 0.48);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(balW, 0.18, 1.2), darkTimberMat);
      deck.position.set(0, baseH + 0.08, upperD / 2 + 0.6);
      house.add(deck);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(balW, 0.14, 0.14), darkTimberMat);
      rail.position.set(0, baseH + 1.0, upperD / 2 + 1.12);
      house.add(rail);
    }

    // Satteldach mit Überstand
    const roofRise = Math.max(2.8, d * 0.44);
    const roofOverhangX = upperW + 1.3;
    const slopeHalfRun = upperD / 2 + 0.78;
    const slopeLen = Math.hypot(slopeHalfRun, roofRise);
    const slopeAngle = Math.atan2(roofRise, slopeHalfRun);

    const roofFront = new THREE.Mesh(new THREE.BoxGeometry(roofOverhangX, 0.26, slopeLen), activeRoofMat);
    roofFront.position.set(0, h + roofRise * 0.5 - 0.12, slopeHalfRun * 0.5);
    roofFront.rotation.x = slopeAngle;
    roofFront.castShadow = true;
    addEdgeContours(roofFront, 26);
    house.add(roofFront);

    const roofBack = new THREE.Mesh(new THREE.BoxGeometry(roofOverhangX, 0.26, slopeLen), activeRoofMat);
    roofBack.position.set(0, h + roofRise * 0.5 - 0.12, -slopeHalfRun * 0.5);
    roofBack.rotation.x = -slopeAngle;
    roofBack.castShadow = true;
    addEdgeContours(roofBack, 26);
    house.add(roofBack);

    const gableShape = new THREE.Shape();
    gableShape.moveTo(-upperD / 2, 0);
    gableShape.lineTo(upperD / 2, 0);
    gableShape.lineTo(0, roofRise);
    gableShape.closePath();
    const gableGeo = new THREE.ShapeGeometry(gableShape);
    const gableLeft = new THREE.Mesh(gableGeo, wallPlasterMat);
    gableLeft.rotation.y = -Math.PI / 2;
    gableLeft.position.set(-upperW / 2, h, 0);
    house.add(gableLeft);
    const gableRight = new THREE.Mesh(gableGeo, wallPlasterMat);
    gableRight.rotation.y = Math.PI / 2;
    gableRight.position.set(upperW / 2, h, 0);
    house.add(gableRight);

    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.5, 0.95), castleWallMat);
    chimney.position.set(w * 0.28, h + roofRise * 0.68, -d * 0.14);
    house.add(chimney);

    // Holztür + warme Fenster
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.45, 2.35, 0.22), darkTimberMat);
    door.position.set(0, 1.18, d / 2 + 0.06);
    house.add(door);

    for (const wx of [-upperW * 0.26, upperW * 0.26]) {
      const wz = upperD / 2 + 0.06;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.26, 1.38, 0.18), darkTimberMat);
      frame.position.set(wx, upperY + 0.1, wz);
      house.add(frame);
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 1.08), windowGlowMat);
      pane.position.set(wx, upperY + 0.1, wz + 0.1);
      house.add(pane);
    }

    if (sign) {
      const signTex = createSignTexture(sign.title, sign.subtitle, sign.bgHex, sign.icon);
      const signMat = createAnimeToonMaterial({ map: signTex, roughness: 0.72 });
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 1.5), ironMat);
      arm.position.set(upperW * 0.42, baseH + 0.35, upperD / 2 + 0.75);
      house.add(arm);
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 1.35), [
        signMat,
        signMat,
        darkTimberMat,
        darkTimberMat,
        darkTimberMat,
        darkTimberMat,
      ]);
      board.position.set(upperW * 0.42, baseH - 0.22, upperD / 2 + 0.85);
      house.add(board);
    }

    worldGroup.add(house);
    cameraObstacleMeshes.push(baseMesh, upperMesh, roofFront, roofBack);

    const rad = Math.hypot(w, d) * 0.44;
    colliders.push(createBoxCollider(x, yBase + h / 2, z, rad * 1.45, h + 1.2, rad * 1.45));
    houseFootprints.push({ minX: x - rad - 1.5, maxX: x + rad + 1.5, minZ: z - rad - 1.5, maxZ: z + rad + 1.5 });
  };

  // Gildenhaus & Adelssitz auf dem Kathedralenplatz (Inneninsel)
  buildHalfTimberHouse(-23.5, -8.5, 9.6, 8.2, 8.8, Math.PI * 0.42, {
    ochre: true,
    stories: 3,
    hasBalcony: true,
    slateRoof: true,
    sign: { title: 'ABENTEURER-GILDE', subtitle: 'Aufträge & Segen', bgHex: '#3c2454', icon: 'guild' },
  });
  buildHalfTimberHouse(23.5, -8.5, 9.4, 8.0, 8.4, -Math.PI * 0.42, {
    sage: true,
    stories: 3,
    hasBalcony: true,
  });

  // 16 Fachwerkhäuser entlang des äußeren Stadtrings (r ≈ 65m, außerhalb der 4 Hauptstraßen!)
  const ringHouseAngles: { ang: number; ochre?: boolean; sage?: boolean; slate?: boolean; stories?: 2 | 3; sign?: HouseOptions['sign'] }[] = [
    { ang: 0.26, ochre: true, stories: 3, sign: { title: 'HAFENSCHENKE', subtitle: 'Fisch & Met', bgHex: '#254252', icon: 'mug' } },
    { ang: 0.56, sage: true },
    { ang: 0.88, ochre: false, slate: true, stories: 3 },
    { ang: 1.24, ochre: true, sign: { title: 'STADTBÄCKEREI', subtitle: 'Frisches Brot', bgHex: '#5c3c1e', icon: 'bread' } },
    { ang: 1.88, ochre: false, stories: 3, sign: { title: 'GOLDENER GREIF', subtitle: 'Taverne', bgHex: '#4f2419', icon: 'mug' } },
    { ang: 2.22, sage: true, slate: true },
    { ang: 2.55, ochre: true },
    { ang: 2.86, ochre: false, stories: 3 },
    { ang: 3.44, sage: true, slate: true },
    { ang: 3.82, ochre: true, stories: 3 },
    { ang: 4.18, ochre: false },
    { ang: 4.46, sage: true },
    { ang: 4.98, ochre: true, slate: true },
    { ang: 5.34, ochre: false, stories: 3, sign: { title: 'EISEN & STAHL', subtitle: 'Rüstmeister', bgHex: '#2c3242', icon: 'sword' } },
    { ang: 5.68, sage: true },
    { ang: 5.98, ochre: true },
  ];
  ringHouseAngles.forEach((spec, idx) => {
    const r = idx % 2 === 0 ? 64.5 : 68.5;
    const hx = Math.cos(spec.ang) * r;
    const hz = Math.sin(spec.ang) * r;
    const faceCenterYaw = Math.atan2(-hx, -hz);
    buildHalfTimberHouse(hx, hz, 8.6, 7.2, spec.stories === 3 ? 8.6 : 7.0, faceCenterYaw, {
      ochre: spec.ochre,
      sage: spec.sage,
      slateRoof: spec.slate,
      stories: spec.stories ?? 2,
      hasBalcony: idx % 3 === 0,
      sign: spec.sign,
    });
  });

  // -------------------------------------------------------------------------
  // 4A. DICHTE INSTANCED-ALTSTADTGASSEN (~105 MEHRSTÖCKIGE FACHWERKHÄUSER IN NUR 7 DRAW-CALLS!)
  // Füllt Inneninsel, doppelten äußeren Stadtring & Vorstädte exakt wie im Konzeptbild!
  // -------------------------------------------------------------------------
  {
    const randCity = seededRand(8842);
    const iBaseList: THREE.Matrix4[] = [];
    const iPlasterList: { m: THREE.Matrix4; col: number }[] = [];
    const iTimberList: THREE.Matrix4[] = [];
    const iRoofRedList: THREE.Matrix4[] = [];
    const iRoofSlateList: THREE.Matrix4[] = [];
    const iWindowList: THREE.Matrix4[] = [];
    const iChimneyList: THREE.Matrix4[] = [];
    const iFlowerList: THREE.Matrix4[] = [];

    const wallPalette = [0xf2e8d4, 0xe8d4ab, 0xddd9c8, 0xe6cbb2, 0xcfd6c6];
    const tmpM = new THREE.Matrix4();
    const tmpP = new THREE.Vector3();
    const tmpQ = new THREE.Quaternion();
    const tmpS = new THREE.Vector3();
    const tmpE = new THREE.Euler();

    const addPart = (list: THREE.Matrix4[], x: number, y: number, z: number, sx: number, sy: number, sz: number, rx: number, ry: number, rz: number) => {
      tmpE.set(rx, ry, rz, 'YXZ');
      tmpQ.setFromEuler(tmpE);
      tmpP.set(x, y, z);
      tmpS.set(sx, sy, sz);
      tmpM.compose(tmpP, tmpQ, tmpS);
      list.push(tmpM.clone());
    };

    const isBlockedCitySpot = (x: number, z: number, pad: number): boolean => {
      // Hauptstraßen (N/S/O/W), Diagonalbrücken-Zufahrten & Hafensteg frei halten!
      if (Math.abs(x) < 7.4 || Math.abs(z) < 7.4) return true;
      const ang = ((Math.atan2(z, x) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      if (Math.abs(ang - 0.62) < 0.16 && Math.hypot(x, z) < 56) return true; // Hafensteg-Zufahrt
      if (Math.abs(ang - 0.94) < 0.14 || Math.abs(ang - 2.38) < 0.14) return true; // Diagonalbrücken-Gassen
      // Zentraler Kathedralen- & Marktplatz frei halten
      if (x > -19 && x < 19 && z > -28 && z < 26) return true;
      // Schmiede frei halten
      if (Math.hypot(x - 20.8, z - 16.5) < 7.5) return true;
      // Bestehende Hero-Häuser & Gebäude-Footprints nicht überschneiden
      for (const fp of houseFootprints) {
        if (x > fp.minX - pad && x < fp.maxX + pad && z > fp.minZ - pad && z < fp.maxZ + pad) return true;
      }
      return false;
    };

    const placeInstancedHouse = (hx: number, hz: number, yBase: number, w: number, d: number, h: number, rotY: number) => {
      const baseH = h * 0.36;
      const upperH = h - baseH;
      const upperW = w + 0.42;
      const upperD = d + 0.42;
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
        hx + lx * cosR + lz * sinR,
        yBase + ly,
        hz - lx * sinR + lz * cosR,
      ];

      // 1. Steinsockel
      addPart(iBaseList, hx, yBase + baseH * 0.5, hz, w, baseH, d, 0, rotY, 0);
      // 2. Vorkragendes verputztes Obergeschoss (mit sanfter Farbvariation!)
      tmpE.set(0, rotY, 0, 'YXZ');
      tmpQ.setFromEuler(tmpE);
      tmpP.set(hx, yBase + baseH + upperH * 0.5, hz);
      tmpS.set(upperW, upperH, upperD);
      tmpM.compose(tmpP, tmpQ, tmpS);
      iPlasterList.push({ m: tmpM.clone(), col: wallPalette[Math.floor(randCity() * wallPalette.length)] });

      // 3. Fachwerk-Gurtbalken (unten & oben)
      addPart(iTimberList, hx, yBase + baseH + 0.08, hz, upperW + 0.16, 0.24, upperD + 0.16, 0, rotY, 0);
      addPart(iTimberList, hx, yBase + h - 0.1, hz, upperW + 0.16, 0.24, upperD + 0.16, 0, rotY, 0);

      // 4. Steiles rotes Ziegel- oder Schiefer-Satteldach (2 Dachschrägen)
      const roofRise = Math.max(2.4, d * 0.48);
      const halfRun = upperD * 0.5 + 0.65;
      const slopeLen = Math.hypot(halfRun, roofRise);
      const slopeAng = Math.atan2(roofRise, halfRun);
      const roofBucket = randCity() < 0.78 ? iRoofRedList : iRoofSlateList;

      const [rfx, rfy, rfz] = toWorld(0, h + roofRise * 0.48, halfRun * 0.48);
      addPart(roofBucket, rfx, rfy, rfz, upperW + 0.95, 0.28, slopeLen, slopeAng, rotY, 0);
      const [rbx, rby, rbz] = toWorld(0, h + roofRise * 0.48, -halfRun * 0.48);
      addPart(roofBucket, rbx, rby, rbz, upperW + 0.95, 0.28, slopeLen, -slopeAng, rotY, 0);

      // 5. Warme Fenster an Vorder- & Rückseite + Blumenkasten
      for (const sideZ of [1, -1]) {
        for (const wx of [-upperW * 0.24, upperW * 0.24]) {
          const [fx, fy, fz] = toWorld(wx, baseH + upperH * 0.52, sideZ * (upperD * 0.5 + 0.06));
          addPart(iWindowList, fx, fy, fz, 1.02, 1.18, 0.12, 0, rotY, 0);
        }
        const [flx, fly, flz] = toWorld(0, baseH + upperH * 0.25, sideZ * (upperD * 0.5 + 0.2));
        addPart(iFlowerList, flx, fly, flz, 1.25, 0.28, 0.34, 0, rotY, 0);
      }

      // 6. Schornstein
      const [cx, cy, cz] = toWorld(w * 0.28, h + roofRise * 0.68, -d * 0.16);
      addPart(iChimneyList, cx, cy, cz, 0.85, 2.2, 0.85, 0, rotY, 0);

      const rad = Math.hypot(w, d) * 0.42;
      colliders.push(createBoxCollider(hx, yBase + h * 0.5, hz, rad * 1.42, h + 1.0, rad * 1.42));
      houseFootprints.push({ minX: hx - rad - 0.55, maxX: hx + rad + 0.55, minZ: hz - rad - 0.55, maxZ: hz + rad + 0.55 });
    };

    // A) Dicht bebaute Altstadt-Quartiere auf der INNENINSEL (r = 21..30m rund um Kathedrale & Markt)
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2 + 0.08;
      const r = i % 2 === 0 ? 27.5 : 23.2;
      const hx = Math.cos(ang) * r;
      const hz = Math.sin(ang) * r;
      if (isBlockedCitySpot(hx, hz, 2.2)) continue;
      const w = 5.4 + randCity() * 2.2;
      const d = 4.8 + randCity() * 1.8;
      const h = 5.8 + randCity() * 3.0;
      placeInstancedHouse(hx, hz, ISLAND_Y, w, d, h, Math.atan2(-hx, -hz) + (randCity() - 0.5) * 0.25);
    }

    // B) DOPPELTER DICHTER ALTSTADTRING zwischen Kanal (r=51m) & Ringmauer (r=82m) -> 2 enge Häuserringe mit Gasse dazwischen!
    for (const [ringR, count] of [
      [56.2, 46],
      [75.4, 58],
      [65.5, 26],
    ] as [number, number][]) {
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + (ringR === 75.4 ? 0.05 : 0.02);
        const hx = Math.cos(ang) * (ringR + (randCity() - 0.5) * 1.4);
        const hz = Math.sin(ang) * (ringR + (randCity() - 0.5) * 1.4);
        if (isBlockedCitySpot(hx, hz, 1.4)) continue;
        const w = 5.8 + randCity() * 2.4;
        const d = 5.0 + randCity() * 1.8;
        const h = 5.6 + randCity() * 3.6;
        // Häuser blicken zur ringförmigen Altstadt-Gasse!
        const faceYaw = ringR < 64 ? Math.atan2(hx, hz) : Math.atan2(-hx, -hz);
        placeInstancedHouse(hx, hz, ISLAND_Y, w, d, h, faceYaw + (randCity() - 0.5) * 0.2);
      }
    }

    // C) Kleine Vorstadt-Häusergruppen vor dem West-, Ost- & Nordwest-Tor (wie im Konzeptbild!)
    for (const [subAngStart, subAngEnd, subCount] of [
      [2.6, 3.05, 6],
      [3.25, 3.85, 7],
      [0.2, 0.72, 6],
      [5.55, 6.08, 6],
    ] as [number, number, number][]) {
      for (let i = 0; i < subCount; i++) {
        const t = i / Math.max(1, subCount - 1);
        const ang = THREE.MathUtils.lerp(subAngStart, subAngEnd, t);
        const r = 97.5 + (i % 2) * 8.0 + randCity() * 2.5;
        const hx = Math.cos(ang) * r;
        const hz = Math.sin(ang) * r;
        if (Math.hypot(hx, hz - -132) < 42 || Math.hypot(hx, hz - 112) < 22) continue;
        placeInstancedHouse(hx, hz, 0, 5.4 + randCity() * 2.0, 4.6 + randCity() * 1.6, 4.8 + randCity() * 2.2, Math.atan2(-hx, -hz));
      }
    }

    // Alle ~100 Altstadthäuser in nur 7 InstancedMeshes auf die GPU laden (60 FPS Laptop-Performance!)
    const finalizeSimpleInst = (list: THREE.Matrix4[], geo: THREE.BufferGeometry, mat: THREE.Material, castShadow: boolean, addCamObs = false) => {
      if (list.length === 0) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      im.castShadow = castShadow;
      im.receiveShadow = true;
      for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i]);
      im.instanceMatrix.needsUpdate = true;
      worldGroup.add(im);
      if (addCamObs) cameraObstacleMeshes.push(im);
    };

    finalizeSimpleInst(iBaseList, new THREE.BoxGeometry(1, 1, 1), castleMossyMat, true, true);
    if (iPlasterList.length > 0) {
      const plasterInstMat = makeMatFromBundle(textures.plasterCream, { color: 0xffffff, normalScale: 0.55, roughness: 0.85, rimStrength: 0.24 });
      const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), plasterInstMat, iPlasterList.length);
      im.castShadow = true;
      im.receiveShadow = true;
      const cTmp = new THREE.Color();
      for (let i = 0; i < iPlasterList.length; i++) {
        im.setMatrixAt(i, iPlasterList[i].m);
        cTmp.setHex(iPlasterList[i].col);
        im.setColorAt(i, cTmp);
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      worldGroup.add(im);
      cameraObstacleMeshes.push(im);
    }
    finalizeSimpleInst(iTimberList, new THREE.BoxGeometry(1, 1, 1), darkTimberMat, false);
    finalizeSimpleInst(iRoofRedList, new THREE.BoxGeometry(1, 1, 1), roofTileMat, true, true);
    finalizeSimpleInst(iRoofSlateList, new THREE.BoxGeometry(1, 1, 1), roofSlateMat, true, true);
    finalizeSimpleInst(iWindowList, new THREE.BoxGeometry(1, 1, 1), windowGlowMat, false);
    finalizeSimpleInst(iChimneyList, new THREE.BoxGeometry(1, 1, 1), castleWallMat, false);
    finalizeSimpleInst(iFlowerList, new THREE.BoxGeometry(1, 1, 1), createAnimeToonMaterial({ color: 0x4ca64c, roughness: 0.88 }), false);

    // 2 charmante Viertel-Kapellen mit spitzen Kirchtürmen im äußeren Stadtring (wie im Konzeptbild!)
    for (const [cx, cz] of [
      [-58, 34],
      [60, -24],
    ]) {
      const chap = new THREE.Group();
      chap.position.set(cx, ISLAND_Y, cz);
      const nave = new THREE.Mesh(new THREE.BoxGeometry(7.2, 8.2, 10.5), cathedralStoneMat);
      nave.position.y = 4.1;
      nave.castShadow = true;
      addEdgeContours(nave, 28);
      chap.add(nave);
      const spireTower = new THREE.Mesh(new THREE.BoxGeometry(3.4, 15.5, 3.4), cathedralStoneMat);
      spireTower.position.set(0, 7.75, 4.0);
      spireTower.castShadow = true;
      chap.add(spireTower);
      const spireRoof = new THREE.Mesh(new THREE.ConeGeometry(2.6, 8.5, 4), roofSlateMat);
      spireRoof.rotation.y = Math.PI / 4;
      spireRoof.position.set(0, 19.75, 4.0);
      chap.add(spireRoof);
      worldGroup.add(chap);
      colliders.push(createBoxCollider(cx, ISLAND_Y + 5, cz, 8.0, 12, 11.2));
    }

    // Mittelalterliche Holzkarren in den Gassen & am Markt
    const buildCart = (kx: number, kz: number, rotY: number) => {
      const cart = new THREE.Group();
      cart.position.set(kx, ISLAND_Y, kz);
      cart.rotation.y = rotY;
      const bed = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.55, 2.3), woodMat);
      bed.position.y = 0.78;
      bed.castShadow = true;
      cart.add(bed);
      const wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.14, 10);
      wheelGeo.rotateZ(Math.PI / 2);
      for (const sx of [-0.82, 0.82]) {
        const wh = new THREE.Mesh(wheelGeo, darkTimberMat);
        wh.position.set(sx, 0.45, 0);
        cart.add(wh);
      }
      worldGroup.add(cart);
      colliders.push(createBoxCollider(kx, ISLAND_Y + 0.6, kz, 1.8, 1.3, 2.4));
    };
    buildCart(-10.5, 29.0, 0.4);
    buildCart(16.5, 62.5, -0.5);
    buildCart(-56.0, 18.0, 1.1);
    buildCart(56.0, -16.0, -1.2);
  }

  // -------------------------------------------------------------------------
  // 4B. DORFSCHMIEDE AUF DEM KATHEDRALENPLATZ (x = 20.5, z = 16.5)
  // -------------------------------------------------------------------------
  const forgeCenter = new THREE.Vector3(21.8, ISLAND_Y + 1.45, 16.5);
  {
    const fx = 20.8;
    const fz = 16.5;
    const forge = new THREE.Group();
    forge.position.set(fx, ISLAND_Y, fz);

    for (const px of [-2.9, 2.9]) {
      for (const pz of [-2.6, 2.6]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.26, 3.6, 0.26), darkTimberMat);
        post.position.set(px, 1.8, pz);
        post.castShadow = true;
        forge.add(post);
      }
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.24, 6.6), roofSlateMat);
    roof.position.set(0, 3.85, 0);
    roof.rotation.z = -0.18;
    roof.castShadow = true;
    addEdgeContours(roof, 26);
    forge.add(roof);

    const hearth = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.3, 2.3), castleMossyMat);
    hearth.position.set(1.3, 0.65, 0);
    hearth.castShadow = true;
    forge.add(hearth);

    const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.1, 4.5, 1.1), castleWallMat);
    chimney.position.set(1.3, 3.6, 0);
    forge.add(chimney);

    const coals = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.24, 1.4), flameOuterMat);
    coals.position.set(1.0, 1.32, 0);
    forge.add(coals);

    const coalHalo = new THREE.Sprite(fireGlowSpriteMat);
    coalHalo.position.set(1.0, 1.65, 0);
    coalHalo.scale.set(3.2, 3.2, 1);
    forge.add(coalHalo);

    const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.46, 0.72, 10), darkTimberMat);
    stump.position.set(-1.3, 0.36, -0.35);
    forge.add(stump);
    const anvil = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.32, 0.96), steelMat);
    anvil.position.set(-1.3, 0.88, -0.35);
    addEdgeContours(anvil, 28, true);
    forge.add(anvil);

    worldGroup.add(forge);
    colliders.push(createBoxCollider(fx + 1.3, ISLAND_Y + 1.5, fz, 2.5, 3.2, 2.5));
    colliders.push(createBoxCollider(fx - 1.3, ISLAND_Y + 0.7, fz - 0.35, 1.1, 1.4, 1.2));
    brazierPositions.push(forgeCenter.clone());
  }

  // -------------------------------------------------------------------------
  // 4C. BELEBTE MARKTSTÄNDE & INSTANCED-REQUISITEN (KISTEN, FÄSSER, SÄCKE, LATERNEN)
  // -------------------------------------------------------------------------
  const buildMarketStall = (x: number, z: number, rotY: number, awningHex: number, goodsType: 'fruit' | 'bread' | 'potions' | 'weapons') => {
    const stall = new THREE.Group();
    stall.position.set(x, ISLAND_Y, z);
    stall.rotation.y = rotY;

    const awningMat = makeMatFromBundle(textures.cloth, { color: awningHex, normalScale: 0.45, roughness: 0.88, side: THREE.DoubleSide });
    const creamMat = makeMatFromBundle(textures.cloth, { color: 0xf4ecd8, normalScale: 0.45, roughness: 0.88, side: THREE.DoubleSide });

    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.7, 1.02, 1.5), woodMat);
    counter.position.y = 0.51;
    counter.castShadow = true;
    addEdgeContours(counter, 28);
    stall.add(counter);

    for (const px of [-1.7, 1.7]) {
      for (const pz of [-0.65, 0.65]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.75, 0.14), darkTimberMat);
        post.position.set(px, 1.37, pz);
        stall.add(post);
      }
    }

    for (let s = 0; s < 5; s++) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.08, 2.35), s % 2 === 0 ? awningMat : creamMat);
      strip.position.set(-1.64 + s * 0.82, 2.76, 0.06);
      strip.rotation.x = 0.24;
      strip.castShadow = true;
      stall.add(strip);
    }

    if (goodsType === 'fruit') {
      const cols = [0xd93832, 0xf59e0b, 0x4ca64c];
      for (let i = -1; i <= 1; i++) {
        const item = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), createAnimeToonMaterial({ color: cols[i + 1] }));
        item.scale.set(1.1, 0.55, 1.1);
        item.position.set(i * 1.05, 1.18, 0.06);
        stall.add(item);
      }
    } else if (goodsType === 'bread') {
      const loafMat = createAnimeToonMaterial({ color: 0xd99b4a });
      for (let i = -1; i <= 1; i++) {
        const loaf = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 6), loafMat);
        loaf.scale.set(1.2, 0.5, 0.8);
        loaf.position.set(i * 1.05, 1.16, 0.06);
        stall.add(loaf);
      }
    } else if (goodsType === 'potions') {
      const cols = [0xef4444, 0x3b82f6, 0x10b981, 0xa855f7];
      for (let i = 0; i < 4; i++) {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.32, 7), createAnimeToonMaterial({ color: cols[i] }));
        b.position.set(-1.1 + i * 0.72, 1.2, 0.1);
        stall.add(b);
      }
    } else {
      for (let i = -1; i <= 1; i++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 1.02), steelMat);
        blade.position.set(i * 0.75, 1.12, 0.04);
        stall.add(blade);
      }
    }

    worldGroup.add(stall);
    colliders.push(createBoxCollider(x, ISLAND_Y + 1.1, z, 3.7, 2.5, 2.2));
  };

  buildMarketStall(-14.5, 7.5, Math.PI * 0.45, 0xc83737, 'fruit');
  buildMarketStall(-15.5, 16.5, Math.PI * 0.52, 0x7c3aed, 'potions');
  buildMarketStall(14.5, 7.5, -Math.PI * 0.45, 0xd97706, 'bread');
  buildMarketStall(11.5, 23.5, -Math.PI * 0.68, 0x2563eb, 'weapons');
  buildMarketStall(-11.5, 23.5, Math.PI * 0.68, 0x2e8b57, 'fruit');
  buildMarketStall(-14.5, 57.5, Math.PI * 0.15, 0xb91c1c, 'bread');
  buildMarketStall(14.5, 57.5, -Math.PI * 0.15, 0x1d4ed8, 'weapons');

  // Instanced Markt-Requisiten (Fässer, Kisten, Säcke & Straßenlaternen)
  const propClusters: [number, number][] = [
    [-19.5, 11.5],
    [18.5, 11.2],
    [-16.5, 22.0],
    [25.5, 21.5],
    [28.5, 18.5],
    [-10.5, 56.0],
    [10.5, 56.0],
    [-18.0, 68.0],
    [18.0, 68.0],
    [-58.0, 12.0],
    [58.0, -12.0],
    [-12.0, -58.0],
    [12.0, -58.0],
  ];
  for (const [px, pz] of propClusters) {
    pushInst(instBarrels, px, ISLAND_Y, pz, 1, 1, 1, px);
    pushInst(instCrates, px + 0.95, ISLAND_Y + 0.45, pz + 0.2, 0.9, 0.9, 0.9, 0.28);
    pushInst(instCrates, px + 0.92, ISLAND_Y + 1.22, pz + 0.18, 0.66, 0.66, 0.66, -0.35);
    pushInst(instSacks, px - 0.66, ISLAND_Y + 0.36, pz + 0.4, 0.92, 1.12, 0.86, 0.4);
    colliders.push(createBoxCollider(px + 0.25, ISLAND_Y + 0.6, pz + 0.15, 2.3, 1.4, 1.5));
  }

  // Straßenlaternen rund um Kathedralenplatz & Ringstraße (Instanced-Pfosten + leichte Glow-Sprites!)
  const lanternPositions: [number, number][] = [
    [-9.5, -3.5],
    [9.5, -3.5],
    [-9.5, 13.5],
    [9.5, 13.5],
    [-6.2, 29.0],
    [6.2, 29.0],
    [-25.0, 0],
    [25.0, 0],
    [-6.5, 58.0],
    [6.5, 58.0],
    [-6.5, 72.0],
    [6.5, 72.0],
    [-6.5, -58.0],
    [6.5, -58.0],
    [-6.5, -72.0],
    [6.5, -72.0],
    [-58.0, 6.2],
    [58.0, 6.2],
  ];
  for (const [lx, lz] of lanternPositions) {
    pushInst(instLanternPosts, lx, ISLAND_Y + 1.85, lz, 1, 1, 1, 0);
    const halo = new THREE.Sprite(warmGlowSpriteMat);
    halo.position.set(lx, ISLAND_Y + 3.7, lz);
    halo.scale.set(2.3, 2.3, 1);
    worldGroup.add(halo);
  }

  // -------------------------------------------------------------------------
  // 5. ZWEISTUFIGE RINGMAUER (INSTANCED), 4 STADTTORE & 12 FEUER-WACHTÜRME
  // -------------------------------------------------------------------------
  const wallSegments = 64;
  for (let i = 0; i < wallSegments; i++) {
    const ang = (i / wallSegments) * Math.PI * 2;
    if (isBridgeAngle(ang)) continue; // 4 große Stadttore (N/S/O/W) offen lassen!

    const wx = Math.cos(ang) * OUTER_WALL_R;
    const wz = Math.sin(ang) * OUTER_WALL_R;
    const rotY = -ang;
    const segArcLen = (2 * Math.PI * OUTER_WALL_R) / wallSegments + 0.55;

    // Haupt-Ringmauer (Instanced)
    pushInst(instWallBlocks, wx, 4.8, wz, 3.2, 9.6, segArcLen, rotY);
    // Zinnen oben auf der äußeren Wehrgang-Kante (Instanced)
    const merlonX = Math.cos(ang) * (OUTER_WALL_R + 1.15);
    const merlonZ = Math.sin(ang) * (OUTER_WALL_R + 1.15);
    pushInst(instMerlons, merlonX, 10.35, merlonZ, 0.95, 1.65, 2.1, rotY);

    // Gestufter Strebepfeiler an jedem zweiten Mauer-Segment
    if (i % 2 === 0) {
      const bx = Math.cos(ang) * (OUTER_WALL_R + 2.1);
      const bz = Math.sin(ang) * (OUTER_WALL_R + 2.1);
      pushInst(instButtresses, bx, 4.0, bz, 1.6, 8.0, 1.5, rotY);
    }

    colliders.push(createBoxCollider(wx, 4.8, wz, 4.8, 10.5, 4.8));
  }

  const buildWatchTower = (tx: number, tz: number, halfW: number, height: number, withBrazier = true, rotY = 0) => {
    const size = halfW * 1.92;
    const base = new THREE.Mesh(new THREE.BoxGeometry(size * 1.12, 3.2, size * 1.12), castleMossyMat);
    base.position.set(tx, 1.6, tz);
    base.rotation.y = rotY;
    base.castShadow = true;
    worldGroup.add(base);

    const shaft = new THREE.Mesh(new THREE.BoxGeometry(size, height, size), castleWallMat);
    shaft.position.set(tx, height / 2, tz);
    shaft.rotation.y = rotY;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    addEdgeContours(shaft, 28);
    worldGroup.add(shaft);
    cameraObstacleMeshes.push(shaft);
    colliders.push(createBoxCollider(tx, height / 2, tz, size + 0.4, height, size + 0.4));

    const crown = new THREE.Mesh(new THREE.BoxGeometry(size * 1.16, 1.5, size * 1.16), castleTrimMat);
    crown.position.set(tx, height + 0.45, tz);
    crown.rotation.y = rotY;
    addEdgeContours(crown, 26);
    worldGroup.add(crown);

    if (withBrazier) {
      // Lodernde Leuchtfeuer-Schale oben auf jedem quadratischen Wachturm (exakt wie im Konzeptbild!)
      addBurningBrazier(tx, height + 1.25, tz, 1.25);
    }
  };

  // 12 quadratische Ring-Wachtürme mit brennenden Leuchtfeuern rund um die gesamte Ringmauer!
  for (const ang of [0.32, 0.72, 1.14, 1.98, 2.38, 2.78, 3.52, 3.92, 4.32, 5.1, 5.5, 5.92]) {
    buildWatchTower(Math.cos(ang) * OUTER_WALL_R, Math.sin(ang) * OUTER_WALL_R, 3.0, 15.0, true, -ang);
  }

  // 4 Monumentale Stadttore (N/S/O/W) mit Zwillings-Tortürmen, Feuerschalen & freistehenden Bannern!
  const buildCityGate = (dirX: number, dirZ: number) => {
    const isNS = Math.abs(dirZ) > 0.5;
    const gx = dirX * OUTER_WALL_R;
    const gz = dirZ * OUTER_WALL_R;
    const tOffset = 8.4;

    if (isNS) {
      buildWatchTower(gx - tOffset, gz, 3.1, 16.5, true, 0);
      buildWatchTower(gx + tOffset, gz, 3.1, 16.5, true, 0);
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(14.0, 3.4, 3.8), castleWallMat);
      lintel.position.set(gx, 9.5, gz);
      lintel.castShadow = true;
      addEdgeContours(lintel, 26);
      worldGroup.add(lintel);

      const normOut: 1 | -1 = dirZ > 0 ? 1 : -1;
      addCastleBanner(gx - tOffset, 12.2, gz + normOut * 3.4, 1.65, 5.0, normOut);
      addCastleBanner(gx + tOffset, 12.2, gz + normOut * 3.4, 1.65, 5.0, normOut);
      addCastleBanner(gx - tOffset, 12.2, gz - normOut * 3.4, 1.65, 5.0, (normOut * -1) as 1 | -1);
      addCastleBanner(gx + tOffset, 12.2, gz - normOut * 3.4, 1.65, 5.0, (normOut * -1) as 1 | -1);
    } else {
      buildWatchTower(gx, gz - tOffset, 3.1, 16.5, true, 0);
      buildWatchTower(gx, gz + tOffset, 3.1, 16.5, true, 0);
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.4, 14.0), castleWallMat);
      lintel.position.set(gx, 9.5, gz);
      lintel.castShadow = true;
      addEdgeContours(lintel, 26);
      worldGroup.add(lintel);
    }

    // Äußere Steinbrücke über den äußeren Wassergraben vor jedem Stadttor!
    const moatMidR = OUTER_WALL_R + 6.5;
    const bx = dirX * moatMidR;
    const bz = dirZ * moatMidR;
    const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(isNS ? 9.6 : 10.5, 0.45, isNS ? 10.5 : 9.6), plazaStoneMat);
    bridgeDeck.position.set(bx, 0.06, bz);
    bridgeDeck.receiveShadow = true;
    worldGroup.add(bridgeDeck);
    walkableMeshes.push(bridgeDeck);
  };
  buildCityGate(0, 1);
  buildCityGate(0, -1);
  buildCityGate(1, 0);
  buildCityGate(-1, 0);

  // Äußerer Wassergraben rund um die Ringmauer (r = 85.2..91.2m, wie im Konzeptbild!)
  {
    const outerMoatGeo = new THREE.RingGeometry(OUTER_WALL_R + 3.2, OUTER_WALL_R + 9.4, 72, 2);
    outerMoatGeo.rotateX(-Math.PI / 2);
    const outerMoatMesh = new THREE.Mesh(outerMoatGeo, canalWaterMat);
    outerMoatMesh.position.y = -0.18;
    worldGroup.add(outerMoatMesh);
  }

  // -------------------------------------------------------------------------
  // 6. ERHÖHTE FELS-ZITADELLE IM NORDEN (y = +8.5m, Boss-Arena für Kapitel 3!)
  // Mit Zwillings-Bergfried-Türmen & gigantischen Leuchtfeuern wie oben rechts im Konzeptbild!
  // -------------------------------------------------------------------------
  const CITADEL_Y = 8.5;
  const CITADEL_Z = -132;
  const citadelCourtyardCenter = new THREE.Vector3(0, CITADEL_Y, CITADEL_Z);
  {
    const rampStartZ = -84;
    const rampEndZ = -104.2;
    const rampSteps = 18;
    const rampW = 12.6;
    for (let i = 0; i < rampSteps; i++) {
      const t = (i + 1) / rampSteps;
      const stepH = CITADEL_Y * t;
      const stepD = (rampStartZ - rampEndZ) / rampSteps;
      const sz = rampStartZ - (i + 0.5) * stepD;
      const step = new THREE.Mesh(new THREE.BoxGeometry(rampW, stepH, stepD + 0.14), castleMossyMat);
      step.position.set(0, stepH / 2, sz);
      step.receiveShadow = true;
      step.castShadow = true;
      worldGroup.add(step);
      walkableMeshes.push(step);
    }

    for (const side of [-1, 1]) {
      const flank = new THREE.Mesh(new THREE.BoxGeometry(2.6, 5.5, 21.0), rockMat);
      flank.position.set(side * (rampW / 2 + 1.3), 2.75, -94.2);
      flank.castShadow = true;
      worldGroup.add(flank);
      colliders.push(createBoxCollider(side * (rampW / 2 + 1.3), 4.5, -94.2, 2.6, 9.5, 21.0));
    }

    heightZones.push({
      minX: -rampW / 2,
      maxX: rampW / 2,
      minZ: rampEndZ,
      maxZ: rampStartZ,
      getHeight: (_x, z) => THREE.MathUtils.clamp((rampStartZ - z) / (rampStartZ - rampEndZ), 0, 1) * CITADEL_Y,
    });

    // Zerklüftete Felsen-Anhöhe & begehbarer Burghof (r = 28m, y = 8.5m)
    const hillRock = new THREE.Mesh(new THREE.CylinderGeometry(28.5, 37.5, CITADEL_Y, 20), rockMat);
    hillRock.position.set(0, CITADEL_Y / 2, CITADEL_Z);
    hillRock.castShadow = true;
    hillRock.receiveShadow = true;
    addEdgeContours(hillRock, 30);
    worldGroup.add(hillRock);
    walkableMeshes.push(hillRock);
    cameraObstacleMeshes.push(hillRock);

    // Zusätzliche dramatische Felsen-Sporen rund um den Zitadellenberg
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + 0.25;
      if (Math.abs(ang - Math.PI / 2) < 0.35) continue;
      const crag = new THREE.Mesh(new THREE.DodecahedronGeometry(5.8 + (i % 3) * 1.4, 0), rockMat);
      crag.position.set(Math.cos(ang) * 32.5, 3.6 + (i % 2) * 1.4, CITADEL_Z + Math.sin(ang) * 32.5);
      crag.scale.set(1.2, 1.35, 1.0);
      crag.rotation.set(i * 0.4, i * 0.7, 0);
      crag.castShadow = true;
      worldGroup.add(crag);
    }

    const courtyard = new THREE.Mesh(new THREE.CylinderGeometry(26.5, 27.0, 0.2, 32), plazaStoneMat);
    courtyard.position.set(0, CITADEL_Y + 0.04, CITADEL_Z);
    courtyard.receiveShadow = true;
    worldGroup.add(courtyard);
    walkableMeshes.push(courtyard);

    // KREISFÖRMIGE HeightZone für das Zitadellen-Plateau (kein Schweben in den Ecken!)
    heightZones.push({
      minX: -28.0,
      maxX: 28.0,
      minZ: CITADEL_Z - 28.0,
      maxZ: CITADEL_Z + 28.0,
      getHeight: (x, z) => (Math.hypot(x, z - CITADEL_Z) <= 28.0 ? CITADEL_Y + 0.08 : 0),
    });

    // Imposanter Zitadellen-Bergfried mit ZWILLINGS-FEUERTÜRMEN (wie oben rechts im Konzeptbild!)
    const keep = new THREE.Mesh(new THREE.BoxGeometry(26, 20, 14), castleWallMat);
    keep.position.set(0, CITADEL_Y + 10, CITADEL_Z - 19);
    keep.castShadow = true;
    keep.receiveShadow = true;
    addEdgeContours(keep, 26);
    worldGroup.add(keep);
    cameraObstacleMeshes.push(keep);
    colliders.push(createBoxCollider(0, CITADEL_Y + 10, CITADEL_Z - 19, 26.5, 20, 14.5));

    for (const side of [-1, 1]) {
      // Zwei gewaltige quadratische Bergfried-Türme mit gigantischen Leuchtfeuern!
      const ktX = side * 7.8;
      const ktZ = CITADEL_Z - 19;
      const ktH = side === -1 ? 30.0 : 26.5;
      const keepTower = new THREE.Mesh(new THREE.BoxGeometry(8.2, ktH, 8.2), castleWallMat);
      keepTower.position.set(ktX, CITADEL_Y + ktH / 2, ktZ);
      keepTower.castShadow = true;
      addEdgeContours(keepTower, 26);
      worldGroup.add(keepTower);
      const ktCrown = new THREE.Mesh(new THREE.BoxGeometry(9.2, 1.6, 9.2), castleTrimMat);
      ktCrown.position.set(ktX, CITADEL_Y + ktH + 0.6, ktZ);
      worldGroup.add(ktCrown);
      addBurningBrazier(ktX, CITADEL_Y + ktH + 1.5, ktZ, 1.85);

      // Eck-Bastionstürme der Zitadelle mit Leuchtfeuern & Bannern
      const tx = side * 16.5;
      const tz = CITADEL_Z - 12;
      const tMesh = new THREE.BoxGeometry(6.8, 17, 6.8);
      const tObj = new THREE.Mesh(tMesh, castleWallMat);
      tObj.position.set(tx, CITADEL_Y + 8.5, tz);
      tObj.castShadow = true;
      addEdgeContours(tObj, 28);
      worldGroup.add(tObj);
      addBurningBrazier(tx, CITADEL_Y + 17.4, tz, 1.45);
      addCastleBanner(tx, CITADEL_Y + 13.5, tz + 3.55, 2.0, 6.0, 1);

      addBurningBrazier(side * 9.5, CITADEL_Y, CITADEL_Z + 18.0, 1.25);
      addBurningBrazier(side * 16.5, CITADEL_Y, CITADEL_Z + 4.0, 1.25);
    }

    // Zitadellen-Mauerkranz (verhindert Herunterfallen im Bosskampf!)
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      if (Math.abs(ang - Math.PI / 2) < 0.32) continue;
      const px = Math.cos(ang) * 26.8;
      const pz = CITADEL_Z + Math.sin(ang) * 26.8;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.2, 10.5), castleTrimMat);
      wall.position.set(px, CITADEL_Y + 1.1, pz);
      wall.rotation.y = -ang;
      addEdgeContours(wall, 30);
      worldGroup.add(wall);
      colliders.push(createBoxCollider(px, CITADEL_Y + 1.5, pz, 3.8, 4.0, 3.8));
    }
  }

  // -------------------------------------------------------------------------
  // 7. UMLAND: 4 WINDMÜHLEN, GOLDENE FELDER, SCHATTENLAGER & INSTANCED NATUR
  // -------------------------------------------------------------------------
  const southTrail = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.08, 46), earthPathMat);
  southTrail.position.set(0, 0.02, 105);
  southTrail.receiveShadow = true;
  worldGroup.add(southTrail);
  walkableMeshes.push(southTrail);

  // Farmland-Patchwork-Felder (grün & goldgelb wie im Umland des Konzeptbilds!)
  for (const [fx, fz, fw, fd, rot, col] of [
    [-55, 112, 24, 20, 0.12, 0xcab058],
    [58, 108, 24, 20, -0.1, 0xbca24b],
    [-112, -24, 28, 22, 0.25, 0xc2ab52],
    [108, -42, 28, 24, -0.18, 0xc8b25c],
    [104, 48, 24, 22, 0.14, 0x99a84c],
  ] as [number, number, number, number, number, number][]) {
    const patch = new THREE.Mesh(
      new THREE.PlaneGeometry(fw, fd),
      createAnimeToonMaterial({ color: col, roughness: 0.94, rimStrength: 0.06 })
    );
    patch.rotation.x = -Math.PI / 2;
    patch.rotation.z = rot;
    patch.position.set(fx, 0.015, fz);
    patch.receiveShadow = true;
    worldGroup.add(patch);
  }

  const buildWindmill = (mx: number, mz: number, rotY: number) => {
    const mill = new THREE.Group();
    mill.position.set(mx, 0, mz);
    mill.rotation.y = rotY;

    const base = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.5, 9.2, 10), plasterCreamMat);
    base.position.y = 4.6;
    base.castShadow = true;
    base.receiveShadow = true;
    addEdgeContours(base, 28);
    mill.add(base);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(3.0, 3.2, 10), roofTileMat);
    cap.position.y = 10.8;
    cap.castShadow = true;
    mill.add(cap);

    const hub = new THREE.Group();
    hub.position.set(0, 8.2, 2.75);
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1.0, 8), darkTimberMat);
    axle.rotation.x = Math.PI / 2;
    hub.add(axle);

    for (let b = 0; b < 4; b++) {
      const armGroup = new THREE.Group();
      armGroup.rotation.z = (b / 4) * Math.PI * 2;
      const spar = new THREE.Mesh(new THREE.BoxGeometry(0.22, 6.2, 0.16), darkTimberMat);
      spar.position.y = 3.1;
      armGroup.add(spar);
      const sail = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 4.8), sailClothMat);
      sail.position.set(0.75, 3.5, 0.08);
      armGroup.add(sail);
      hub.add(armGroup);
    }
    mill.add(hub);
    windmillBlades.push(hub);

    worldGroup.add(mill);
    cameraObstacleMeshes.push(base);
    colliders.push(createBoxCollider(mx, 4.5, mz, 6.8, 9.5, 6.8));
    houseFootprints.push({ minX: mx - 6, maxX: mx + 6, minZ: mz - 6, maxZ: mz + 6 });
  };

  buildWindmill(-42, 108, 0.55);
  buildWindmill(46, 104, -0.48);
  buildWindmill(-108, -42, 1.2);
  buildWindmill(112, -56, -0.85);

  const randNat = seededRand(2026);
  const wheatGeo = new THREE.ConeGeometry(0.16, 1.15, 4);
  wheatGeo.translate(0, 0.57, 0);
  const wheatMat = createAnimeToonMaterial({ color: 0xe3b94c, roughness: 0.85, rimColor: 0xfff5b8, rimStrength: 0.34 });
  const wheatInst = new THREE.InstancedMesh(wheatGeo, wheatMat, 950);
  let placedWheat = 0;
  for (const [fx, fz] of [
    [-55, 112],
    [58, 108],
  ]) {
    for (let k = 0; k < 475; k++) {
      const wx = fx + (randNat() - 0.5) * 20;
      const wz = fz + (randNat() - 0.5) * 18;
      tmpObj.position.set(wx, 0, wz);
      tmpObj.rotation.set((randNat() - 0.5) * 0.14, randNat() * Math.PI * 2, (randNat() - 0.5) * 0.14);
      const sc = 0.8 + randNat() * 0.45;
      tmpObj.scale.set(sc, sc, sc);
      tmpObj.updateMatrix();
      wheatInst.setMatrixAt(placedWheat++, tmpObj.matrix);
    }
  }
  wheatInst.count = placedWheat;
  wheatInst.instanceMatrix.needsUpdate = true;
  worldGroup.add(wheatInst);

  // Schatten-Späher-Lager vor dem Südtor (z = 112) mit Ruinen-Säulen & dunklen Lagerfeuern
  {
    const campZ = 112;
    const campPad = new THREE.Mesh(new THREE.CylinderGeometry(17.5, 18.2, 0.14, 32), plazaStoneMat);
    campPad.position.set(0, 0.03, campZ);
    campPad.receiveShadow = true;
    worldGroup.add(campPad);
    walkableMeshes.push(campPad);

    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + 0.35;
      const rx = Math.cos(ang) * 17.2;
      const rz = campZ + Math.sin(ang) * 17.2;
      const h = i % 2 === 0 ? 5.2 : 3.0;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.56, h, 10), castleMossyMat);
      col.position.set(rx, h / 2, rz);
      col.castShadow = true;
      worldGroup.add(col);
      colliders.push(createBoxCollider(rx, h / 2, rz, 1.4, h + 1, 1.4));
    }
    addBurningBrazier(-8.5, 0.05, campZ - 6.5, 0.9);
    addBurningBrazier(8.5, 0.05, campZ + 6.5, 0.9);
  }

  // --- INSTANCED ORGANISCHE MEHRSCHICHT-BÄUME (56 Bäume in nur 4 Draw-Calls + GPU-Wind!) ---
  const windTimeUniform = { value: 0 };

  const makeFoliageWindMat = (colorHex: number, rimHex: number, rimStr: number) => {
    const mat = createAnimeToonMaterial({ color: colorHex, roughness: 0.84, rimColor: rimHex, rimStrength: rimStr });
    mat.customProgramCacheKey = () => `anime-foliage-wind-${colorHex}`;
    const prevCompile = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prevCompile(shader, renderer);
      shader.uniforms.uWindTime = windTimeUniform;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWindTime;');
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float sway = sin(uWindTime * 1.65 + instPos.x * 0.14 + instPos.z * 0.12) * 0.14;
        transformed.x += sway * (position.y * 0.4 + 0.6);
        transformed.z += sway * 0.55;
        `
      );
    };
    return mat;
  };

  const gnarledTrunkGeo = createSculptedProfileGeometry(
    [
      { y: 0, rx: 0.74, rz: 0.7 },
      { y: 0.6, rx: 0.46, rz: 0.44, ox: 0.05 },
      { y: 1.9, rx: 0.35, rz: 0.34, ox: -0.06 },
      { y: 3.4, rx: 0.25, rz: 0.24, ox: 0.04 },
      { y: 4.3, rx: 0.16, rz: 0.16 },
    ],
    8
  );

  const foliagePadGeo = new THREE.IcosahedronGeometry(1.0, 1);
  {
    const pos = foliagePadGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const wave = 1.0 + Math.sin(vx * 4.5 + vz * 3.8) * 0.12;
      pos.setXYZ(i, vx * 1.24 * wave, (vy < 0 ? vy * 0.52 : vy * 0.78) * wave, vz * 1.18 * wave);
    }
    foliagePadGeo.computeVertexNormals();
  }

  const treeCoords: [number, number, number][] = [
    // Bäume auf der Inneninsel & am äußeren Ring
    [-25, 16, 0.92],
    [25, 6, 0.92],
    [-19, -25, 0.95],
    [19, -25, 0.95],
    // Äußerer Stadtring Parks
    [-55, -30, 1.15],
    [55, -30, 1.15],
    [-56, 32, 1.12],
    [56, 32, 1.12],
  ];
  // 48 Bäume rund um das äußere Umland (r = 92..145m, lässt Straßen, Mühlen, Lager & Zitadelle frei!)
  for (let i = 0; i < 48; i++) {
    const ang = (i / 48) * Math.PI * 2 + (randNat() - 0.5) * 0.08;
    const dist = 94 + randNat() * 48;
    const tx = Math.cos(ang) * dist;
    const tz = Math.sin(ang) * dist;
    if (Math.abs(tx) < 12 && Math.abs(tz) > 78) continue; // Hauptstraßen & Zitadellen-Rampe frei
    if (Math.hypot(tx, tz - 112) < 21) continue; // Späher-Lager frei
    if (Math.hypot(tx, tz - CITADEL_Z) < 38) continue; // Zitadelle frei
    if (Math.hypot(tx + 42, tz - 108) < 14 || Math.hypot(tx - 46, tz - 104) < 14) continue; // Mühlen frei
    treeCoords.push([tx, tz, 1.15 + randNat() * 0.45]);
  }

  const trunkMatrices: THREE.Matrix4[] = [];
  const shadowPadMatrices: THREE.Matrix4[] = [];
  const midPadMatrices: THREE.Matrix4[] = [];
  const tipPadMatrices: THREE.Matrix4[] = [];

  for (const [tx, tz, ts] of treeCoords) {
    const ry = randNat() * Math.PI * 2;
    const y0 = Math.hypot(tx, tz) < OUTER_WALL_R ? ISLAND_Y : 0;
    pushInst(trunkMatrices, tx, y0, tz, ts, ts, ts, ry);

    const addPad = (list: THREE.Matrix4[], lx: number, ly: number, lz: number, sx: number, sy: number) => {
      const cosR = Math.cos(ry);
      const sinR = Math.sin(ry);
      const wx = tx + (lx * cosR - lz * sinR) * ts;
      const wz = tz + (lx * sinR + lz * cosR) * ts;
      pushInst(list, wx, y0 + ly * ts, wz, sx * ts, sy * ts, sx * 0.94 * ts, ry + lx);
    };
    addPad(shadowPadMatrices, -1.35, 4.1, 0.65, 1.5, 0.85);
    addPad(shadowPadMatrices, 1.35, 4.05, -0.6, 1.48, 0.82);
    addPad(shadowPadMatrices, 0.1, 4.15, 1.35, 1.42, 0.82);
    addPad(midPadMatrices, 0.0, 4.75, 0.0, 1.88, 0.92);
    addPad(midPadMatrices, -0.95, 5.2, -0.65, 1.38, 0.86);
    addPad(midPadMatrices, 0.95, 5.3, 0.55, 1.38, 0.88);
    addPad(tipPadMatrices, -0.35, 6.25, 0.25, 0.96, 0.78);
    addPad(tipPadMatrices, 0.42, 6.35, -0.2, 0.9, 0.76);

    colliders.push(createBoxCollider(tx, y0 + 1.8 * ts, tz, 1.15 * ts, 3.6 * ts, 1.15 * ts));
  }

  const finalizeInstanced = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
    castShadow = true,
    receiveShadow = true
  ) => {
    if (matrices.length === 0) return null;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) inst.setMatrixAt(i, matrices[i]);
    inst.castShadow = castShadow;
    inst.receiveShadow = receiveShadow;
    inst.instanceMatrix.needsUpdate = true;
    worldGroup.add(inst);
    return inst;
  };

  // Alle InstancedMeshes finalisieren (massive Draw-Call-Ersparnis!)
  finalizeInstanced(new THREE.BoxGeometry(1, 1, 1), castleMossyMat, instWallBlocks, true, true);
  finalizeInstanced(new THREE.BoxGeometry(1, 1, 1), castleTrimMat, instMerlons, true, true);
  finalizeInstanced(new THREE.BoxGeometry(1, 1, 1), castleTrimMat, instButtresses, true, true);
  finalizeInstanced(new THREE.BoxGeometry(1, 1, 1), woodMat, instCrates, true, true);
  finalizeInstanced(
    createSculptedProfileGeometry(
      [
        { y: 0, rx: 0.36, rz: 0.36 },
        { y: 0.52, rx: 0.45, rz: 0.45 },
        { y: 1.04, rx: 0.36, rz: 0.36 },
      ],
      10
    ),
    woodMat,
    instBarrels,
    true,
    true
  );
  finalizeInstanced(new THREE.SphereGeometry(0.38, 8, 6), burlapMat, instSacks, true, true);
  finalizeInstanced(new THREE.CylinderGeometry(0.075, 0.11, 3.7, 7), ironMat, instLanternPosts, false, false);
  finalizeInstanced(new THREE.BoxGeometry(1, 1, 1), castleTrimMat, instPavingAccents, false, true);

  // Alle 56 organischen Bäume in genau 4 Draw-Calls!
  finalizeInstanced(gnarledTrunkGeo, darkTimberMat, trunkMatrices, true, true);
  finalizeInstanced(foliagePadGeo, makeFoliageWindMat(0x286030, 0x84cc16, 0.2), shadowPadMatrices, true, true);
  finalizeInstanced(foliagePadGeo, makeFoliageWindMat(0x4c933a, 0xd9f99d, 0.3), midPadMatrices, true, true);
  finalizeInstanced(foliagePadGeo, makeFoliageWindMat(0x88c248, 0xfef08a, 0.42), tipPadMatrices, false, true);

  // --- INSTANCED WIND-GRAS (5.000 Büschel, dynamisch skalierbar für Low/Med/High!) ---
  const createGrassTuftGeo = (): THREE.BufferGeometry => {
    const positions = new Float32Array([
      -0.16, 0, 0, 0.16, 0, 0, 0.04, 0.6, 0.08,
      0, 0, -0.16, 0, 0, 0.16, -0.06, 0.54, -0.03,
      -0.12, 0, -0.12, 0.12, 0, 0.12, 0.08, 0.46, -0.07,
    ]);
    const normals = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      normals[i] = 0;
      normals[i + 1] = 1;
      normals[i + 2] = 0;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    return geo;
  };

  const grassBladeMat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  grassBladeMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTimeUniform;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>\nuniform float uWindTime;\nvarying float vBladeHeight;'
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vBladeHeight = clamp(position.y / 0.60, 0.0, 1.0);
      vec3 wi = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      float wv = sin(uWindTime * 2.1 + wi.x * 0.20 + wi.z * 0.16) * 0.15;
      transformed.x += wv * vBladeHeight * vBladeHeight;
      transformed.z += wv * 0.55 * vBladeHeight * vBladeHeight;
      `
    );
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vBladeHeight;');
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec4 diffuseColor = vec4( diffuse, opacity );',
      `
      vec3 rootCol = vec3(0.24, 0.48, 0.20);
      vec3 tipCol  = vec3(0.58, 0.80, 0.30);
      vec4 diffuseColor = vec4( diffuse * mix(rootCol, tipCol, vBladeHeight), opacity );
      `
    );
  };

  const maxGrassCount = 5000;
  const grassInst = new THREE.InstancedMesh(createGrassTuftGeo(), grassBladeMat, maxGrassCount);
  grassInst.receiveShadow = true;
  const tmpColor = new THREE.Color();
  let placedGrass = 0;
  for (let attempts = 0; placedGrass < maxGrassCount && attempts < maxGrassCount * 5; attempts++) {
    const gx = (randNat() - 0.5) * 280;
    const gz = (randNat() - 0.5) * 280;
    const r = Math.hypot(gx, gz);
    if (r < OUTER_WALL_R + 3.5) continue; // Nur grüne Wiesen außerhalb der gepflasterten Stadt!
    if (Math.abs(gx) < 6.5 && gz > 80 && gz < 130) continue; // Süd-Pfad frei
    if (Math.hypot(gx, gz - 112) < 18) continue; // Späher-Lager frei
    if (Math.hypot(gx, gz - CITADEL_Z) < 37) continue; // Zitadellenberg frei
    if (Math.abs(gx) < 9.5 && gz < -82 && gz > -114) continue; // Nord-Rampe frei

    tmpObj.position.set(gx, 0, gz);
    tmpObj.rotation.set(0, randNat() * Math.PI * 2, 0);
    const sc = 0.78 + randNat() * 0.85;
    tmpObj.scale.set(sc, sc * (0.85 + randNat() * 0.45), sc);
    tmpObj.updateMatrix();
    grassInst.setMatrixAt(placedGrass, tmpObj.matrix);
    tmpColor.setHSL(0.25 + (randNat() - 0.5) * 0.05, 0.42, 0.88 + (randNat() - 0.5) * 0.2);
    grassInst.setColorAt(placedGrass, tmpColor);
    placedGrass++;
  }
  grassInst.count = Math.floor(placedGrass * 0.72); // Standard: Medium-Preset
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  worldGroup.add(grassInst);

  // Instanced Wildblumen
  const maxFlowerCount = 520;
  const flowerInst = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), maxFlowerCount);
  const flowerPalette = [0xfff5b8, 0xffd24c, 0xc9e8ff, 0xff8a7a, 0xf0abfc];
  let placedFlowers = 0;
  for (let attempts = 0; placedFlowers < maxFlowerCount && attempts < maxFlowerCount * 5; attempts++) {
    const fx = (randNat() - 0.5) * 260;
    const fz = (randNat() - 0.5) * 260;
    if (Math.hypot(fx, fz) < OUTER_WALL_R + 5) continue;
    if (Math.hypot(fx, fz - CITADEL_Z) < 38) continue;
    tmpObj.position.set(fx, 0.26 + randNat() * 0.16, fz);
    tmpObj.rotation.set(randNat(), randNat(), randNat());
    tmpObj.scale.set(1, 0.55, 1);
    tmpObj.updateMatrix();
    flowerInst.setMatrixAt(placedFlowers, tmpObj.matrix);
    tmpColor.setHex(flowerPalette[Math.floor(randNat() * flowerPalette.length)]);
    flowerInst.setColorAt(placedFlowers, tmpColor);
    placedFlowers++;
  }
  flowerInst.count = Math.floor(placedFlowers * 0.72);
  flowerInst.instanceMatrix.needsUpdate = true;
  if (flowerInst.instanceColor) flowerInst.instanceColor.needsUpdate = true;
  worldGroup.add(flowerInst);

  // Gemeinsame Funken-Partikel für alle brennenden Feuerschalen & Schmiede-Esse (nur 1 Draw-Call!)
  const sparksPerBrazier = 4;
  const totalSparks = Math.max(1, brazierPositions.length * sparksPerBrazier);
  const sparkPositions = new Float32Array(totalSparks * 3);
  const sparkPhase = new Float32Array(totalSparks);
  for (let i = 0; i < totalSparks; i++) {
    sparkPhase[i] = randNat() * 2.2;
    const bp = brazierPositions[Math.floor(i / sparksPerBrazier)];
    sparkPositions[i * 3] = bp.x;
    sparkPositions[i * 3 + 1] = bp.y;
    sparkPositions[i * 3 + 2] = bp.z;
  }
  const brazierSparkGeo = new THREE.BufferGeometry();
  brazierSparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
  const brazierSparkPoints = new THREE.Points(
    brazierSparkGeo,
    new THREE.PointsMaterial({
      color: 0xffb347,
      size: 0.22,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  worldGroup.add(brazierSparkPoints);

  // Schwebende goldene Nachmittags-Pollen
  const maxPollenCount = 240;
  const pollenPositions = new Float32Array(maxPollenCount * 3);
  const pollenBaseY = new Float32Array(maxPollenCount);
  const pollenPhase = new Float32Array(maxPollenCount);
  for (let i = 0; i < maxPollenCount; i++) {
    pollenPositions[i * 3] = (randNat() - 0.5) * 210;
    pollenBaseY[i] = 1.0 + randNat() * 10.0;
    pollenPositions[i * 3 + 1] = pollenBaseY[i];
    pollenPositions[i * 3 + 2] = (randNat() - 0.5) * 210;
    pollenPhase[i] = randNat() * Math.PI * 2;
  }
  const pollenGeo = new THREE.BufferGeometry();
  pollenGeo.setAttribute('position', new THREE.BufferAttribute(pollenPositions, 3));
  const pollenPoints = new THREE.Points(
    pollenGeo,
    new THREE.PointsMaterial({
      color: 0xfff3c4,
      size: 0.2,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  worldGroup.add(pollenPoints);

  // -------------------------------------------------------------------------
  // 8. 22 LEBENDIGE VRM-NPCs (KATHEDRALENPLATZ, BRÜCKEN, MARKT, HAFEN, TORE & UMLAND)
  // -------------------------------------------------------------------------
  interface NPCSpec {
    id: string;
    name: string;
    role: string;
    accentColor: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    vrmModel: string;
    targetHeight: number;
    clothingTintHex?: number;
    hairTintHex?: number;
    poseStyle: NPCPoseStyle;
    propStyle?: 'crown' | 'staff' | 'halberd' | 'hammer' | 'none';
    isQuestGiver?: boolean;
    patrolPoints?: [number, number][];
    dialogue: NPCDialogueLine[];
  }

  let questDiamondRef: THREE.Mesh | undefined;

  const buildNPC = (spec: NPCSpec): NPCData => {
    const group = new THREE.Group();
    group.position.set(spec.x, spec.y, spec.z);
    group.rotation.y = spec.yaw;

    let questDiamond: THREE.Mesh | undefined;
    if (spec.isQuestGiver) {
      questDiamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), new THREE.MeshBasicMaterial({ color: 0xffd75e }));
      questDiamond.scale.set(0.7, 1.32, 0.7);
      questDiamond.position.set(0, 2.38, 0);
      group.add(questDiamond);
      questDiamondRef = questDiamond;
    }

    worldGroup.add(group);

    const npcData: NPCData = {
      id: spec.id,
      name: spec.name,
      role: spec.role,
      accentColor: spec.accentColor,
      group,
      position: new THREE.Vector3(spec.x, spec.y, spec.z),
      baseYaw: spec.yaw,
      poseStyle: spec.poseStyle,
      isQuestGiver: spec.isQuestGiver,
      questDiamond,
      patrolPoints: spec.patrolPoints?.map(([px, pz]) => new THREE.Vector3(px, spec.y, pz)),
      patrolIndex: 0,
      patrolWait: 0,
      walkSpeed: 1.75,
      animAccum: Math.random() * 0.06,
      dialogue: spec.dialogue,
    };

    void loadVRMCharacterFromUrl(spec.vrmModel, {
      targetHeight: spec.targetHeight,
      clothingTintHex: spec.clothingTintHex,
      hairTintHex: spec.hairTintHex,
    })
      .then((rig) => {
        if (!rig) return;
        group.add(rig.wrapper);

        const isVRM0 = rig.vrm.meta?.metaVersion === '0';
        const f = isVRM0 ? -1 : 1;

        if (spec.propStyle === 'crown') {
          const crown = new THREE.Mesh(
            createSmoothedLoftGeometry(
              [
                { y: 0.145, rx: 0.11, rz: 0.115 },
                { y: 0.25, rx: 0.132, rz: 0.138 },
              ],
              12,
              1,
              false,
              false
            ),
            goldAccentMat
          );
          rig.attachToHead(crown);
        } else if (spec.propStyle === 'staff') {
          const staff = new THREE.Group();
          staff.add(new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.78, 8), goldAccentMat));
          const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), new THREE.MeshBasicMaterial({ color: 0xffe49e }));
          orb.position.y = 0.96;
          staff.add(orb);
          staff.position.set(-f * 0.04, 0.2, 0.02);
          rig.attachToRightHand(staff);
        } else if (spec.propStyle === 'halberd') {
          const halberd = new THREE.Group();
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 2.2, 7), darkTimberMat);
          pole.position.y = 0.5;
          halberd.add(pole);
          const tip = new THREE.Mesh(new THREE.ConeGeometry(0.044, 0.34, 4), steelMat);
          tip.position.y = 1.74;
          halberd.add(tip);
          const axe = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.26, 0.18), steelMat);
          axe.position.set(0, 1.44, f * 0.09);
          halberd.add(axe);
          halberd.position.set(-f * 0.04, 0, 0.02);
          rig.attachToRightHand(halberd);
        } else if (spec.propStyle === 'hammer') {
          const hammer = new THREE.Group();
          const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.42, 7), darkTimberMat);
          handle.position.y = 0.16;
          hammer.add(handle);
          const head = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.09, 0.19), ironMat);
          head.position.y = 0.36;
          hammer.add(head);
          hammer.position.set(-f * 0.04, -0.01, 0.01);
          hammer.rotation.set(isVRM0 ? -Math.PI * 0.45 : Math.PI * 0.45, 0, 0);
          rig.attachToRightHand(hammer);
        }

        npcData.setShadowCasting = rig.setShadowCasting;
        npcData.animator = {
          update: (dt, elapsed, moveSpeedNormalized, headLookYaw = 0, poseStyle = spec.poseStyle, skipSpringUpdate = false) => {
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
              hasSwordInHand: spec.propStyle === 'staff' || spec.propStyle === 'halberd',
              headLookYaw,
              poseStyle,
              skipSpringUpdate,
            });
          },
        };
      })
      .catch((err) => console.warn(`NPC VRM Fehler (${spec.id}):`, err));

    return npcData;
  };

  // --- 22 NPCs ---
  npcs.push(
    // 1. Gildenführer Aldric (Story Hub & Gilden-Segen-Upgrade)
    buildNPC({
      id: 'quest_guide',
      name: 'Gildenführer Aldric',
      role: 'Gildenmeister',
      accentColor: '#f59e0b',
      x: 0,
      y: ISLAND_Y,
      z: -2.2,
      yaw: 0,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.8,
      clothingTintHex: 0xb83030,
      hairTintHex: 0x6b4423,
      poseStyle: 'idle_relaxed',
      isQuestGiver: true,
      dialogue: [
        { speaker: 'Gildenführer Aldric', role: 'Gildenmeister', text: 'Willkommen am Kathedralenplatz von Sonnenfeste, junger Knappe!' },
      ],
    }),
    // 2. Meisterschmied Torben (Schmiede + Klingen-Upgrade!)
    buildNPC({
      id: 'blacksmith_torben',
      name: 'Meisterschmied Torben',
      role: 'Waffenschmied',
      accentColor: '#f97316',
      x: 18.2,
      y: ISLAND_Y,
      z: 16.2,
      yaw: Math.PI * 0.5,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.82,
      clothingTintHex: 0x7c2d12,
      hairTintHex: 0x78716c,
      poseStyle: 'blacksmith_work',
      propStyle: 'hammer',
      dialogue: [
        {
          speaker: 'Meisterschmied Torben',
          role: 'Waffenschmied',
          text: 'Guter Stahl rettet Leben! Schließe Kapitel 2 der Gilde ab, dann schmiede ich dir eine echte Schattenstahl-Klinge!',
        },
      ],
    }),
    // 3. Hohepriesterin Selene vor der Kathedrale
    buildNPC({
      id: 'priestess',
      name: 'Hohepriesterin Selene',
      role: 'Kathedralen-Hüterin',
      accentColor: '#f43f5e',
      x: 5.5,
      y: ISLAND_Y,
      z: -4.2,
      yaw: -0.35,
      vrmModel: 'models/npc_priestess.vrm',
      targetHeight: 1.66,
      poseStyle: 'priestess_serene',
      propStyle: 'staff',
      dialogue: [
        {
          speaker: 'Hohepriesterin Selene',
          role: 'Kathedralen-Hüterin',
          text: 'Das Licht der Buntglas-Rosette schützt die innere Insel, doch am Kanalufer regt sich dunkle Schattenmagie.',
        },
      ],
    }),
    // 4. König Aurelius vor der Kathedrale
    buildNPC({
      id: 'king',
      name: 'König Aurelius',
      role: 'Herrscher von Sonnenfeste',
      accentColor: '#a855f7',
      x: -5.5,
      y: ISLAND_Y,
      z: -4.2,
      yaw: 0.35,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.84,
      clothingTintHex: 0x5b21b6,
      hairTintHex: 0xd4d4dc,
      poseStyle: 'royal_poise',
      propStyle: 'crown',
      dialogue: [
        {
          speaker: 'König Aurelius',
          role: 'Herrscher von Sonnenfeste',
          text: 'Die Leuchtfeuer auf den Ringmauern brennen bereits. Wenn die Zitadelle fällt, fällt ganz Sonnenfeste — steh uns bei, Knappe!',
        },
      ],
    }),
    // 5. Hauptmann Henrik am äußeren Südtor (Kapitel-1-Ziel!)
    buildNPC({
      id: 'guard_captain_henrik',
      name: 'Hauptmann Henrik',
      role: 'Kommandant am Südtor',
      accentColor: '#38bdf8',
      x: 5.4,
      y: ISLAND_Y,
      z: 76.5,
      yaw: Math.PI,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.83,
      clothingTintHex: 0x1d4ed8,
      poseStyle: 'guard_ready',
      propStyle: 'halberd',
      dialogue: [
        {
          speaker: 'Hauptmann Henrik',
          role: 'Kommandant am Südtor',
          text: 'Die äußere Ringmauer hält stand, aber vor dem Tor schleichen Schatten-Späher durch die Felder!',
        },
      ],
    }),
    // 6. Torwache Tomas am Südtor
    buildNPC({
      id: 'guard_tomas',
      name: 'Torwache Tomas',
      role: 'Südtor-Wache',
      accentColor: '#38bdf8',
      x: -5.4,
      y: ISLAND_Y,
      z: 76.5,
      yaw: Math.PI,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.8,
      clothingTintHex: 0x1e40af,
      hairTintHex: 0xb45309,
      poseStyle: 'guard_ready',
      propStyle: 'halberd',
      dialogue: [
        {
          speaker: 'Torwache Tomas',
          role: 'Südtor-Wache',
          text: 'Nutze [Q] Schattenhieb gegen Gruppen und [E] Schattenvorstoß, um durch ihre Deckung zu brechen!',
        },
      ],
    }),
    // 7 & 8. Nordtor-Wachen Erik & Falk (Eingang Richtung Zitadelle)
    buildNPC({
      id: 'guard_north_erik',
      name: 'Wache Erik',
      role: 'Nordtor-Wache',
      accentColor: '#38bdf8',
      x: -5.4,
      y: ISLAND_Y,
      z: -76.5,
      yaw: 0,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.8,
      clothingTintHex: 0x1d4ed8,
      poseStyle: 'guard_ready',
      propStyle: 'halberd',
      dialogue: [
        {
          speaker: 'Wache Erik',
          role: 'Nordtor-Wache',
          text: 'Hinter diesem Tor steigt der Felsenweg hinauf zur Burg-Zitadelle. Oben wartet Schatten-Kommandant Vael!',
        },
      ],
    }),
    buildNPC({
      id: 'guard_north_falk',
      name: 'Wache Falk',
      role: 'Nordtor-Wache',
      accentColor: '#38bdf8',
      x: 5.4,
      y: ISLAND_Y,
      z: -76.5,
      yaw: 0,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.81,
      clothingTintHex: 0x334155,
      hairTintHex: 0x78350f,
      poseStyle: 'guard_ready',
      propStyle: 'halberd',
      dialogue: [
        {
          speaker: 'Wache Falk',
          role: 'Nordtor-Wache',
          text: 'Lass dir unbedingt erst bei Schmied Torben deine Klinge verbessern, bevor du dich Vael stellst!',
        },
      ],
    }),
    // 9 & 10. Brückenwachen Roland & Garrick
    buildNPC({
      id: 'guard_bridge_s',
      name: 'Brückenwache Roland',
      role: 'Kanal-Garde',
      accentColor: '#60a5fa',
      x: 5.4,
      y: ISLAND_Y,
      z: 32.5,
      yaw: -0.45,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.81,
      clothingTintHex: 0x334155,
      poseStyle: 'guard_ready',
      propStyle: 'halberd',
      dialogue: [
        {
          speaker: 'Brückenwache Roland',
          role: 'Kanal-Garde',
          text: 'Die Südbrücke verbindet den Kathedralenplatz mit dem äußeren Ring. Alles ruhig auf den Booten!',
        },
      ],
    }),
    buildNPC({
      id: 'guard_bridge_n',
      name: 'Brückenwache Garrick',
      role: 'Kanal-Garde',
      accentColor: '#60a5fa',
      x: -5.4,
      y: ISLAND_Y,
      z: -32.5,
      yaw: 2.7,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.8,
      clothingTintHex: 0x475569,
      hairTintHex: 0x1e293b,
      poseStyle: 'arms_crossed',
      dialogue: [
        {
          speaker: 'Brückenwache Garrick',
          role: 'Kanal-Garde',
          text: 'Von der Nordbrücke aus hast du einen herrlichen Blick auf die felsige Zitadelle und die brennenden Wachtürme.',
        },
      ],
    }),
    // 11-14. Markthändler Mira, Bram, Sora, Kain
    buildNPC({
      id: 'merchant_mira',
      name: 'Händlerin Mira',
      role: 'Obststand',
      accentColor: '#10b981',
      x: -11.8,
      y: ISLAND_Y,
      z: 7.5,
      yaw: Math.PI * 0.45,
      vrmModel: 'models/npc_female.vrm',
      targetHeight: 1.65,
      clothingTintHex: 0x16803d,
      poseStyle: 'merchant_gesture',
      dialogue: [
        { speaker: 'Händlerin Mira', role: 'Obststand', text: 'Frisches Obst direkt von den Booten aus dem Kanal! Greif zu, junger Ritter!' },
      ],
    }),
    buildNPC({
      id: 'merchant_bram',
      name: 'Bäcker Bram',
      role: 'Brotstand',
      accentColor: '#eab308',
      x: 11.8,
      y: ISLAND_Y,
      z: 7.5,
      yaw: -Math.PI * 0.45,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.76,
      clothingTintHex: 0xb45309,
      hairTintHex: 0xd97706,
      poseStyle: 'merchant_gesture',
      dialogue: [
        { speaker: 'Bäcker Bram', role: 'Brotstand', text: 'Warmes Bauernbrot aus dem Steinofen — gemahlen in den Mühlen vor dem Südtor!' },
      ],
    }),
    buildNPC({
      id: 'merchant_sora',
      name: 'Alchemistin Sora',
      role: 'Trankhändlerin',
      accentColor: '#c084fc',
      x: -12.8,
      y: ISLAND_Y,
      z: 16.5,
      yaw: Math.PI * 0.52,
      vrmModel: 'models/npc_merchant.vrm',
      targetHeight: 1.64,
      clothingTintHex: 0x6d28d9,
      poseStyle: 'merchant_gesture',
      dialogue: [
        { speaker: 'Alchemistin Sora', role: 'Trankhändlerin', text: 'Deine Schatten-Energie regeneriert sich stetig — spare sie dir im Bosskampf für [R] Domäne der Schatten!' },
      ],
    }),
    buildNPC({
      id: 'merchant_kain',
      name: 'Waffenhändler Kain',
      role: 'Waffenstand',
      accentColor: '#ef4444',
      x: 9.8,
      y: ISLAND_Y,
      z: 21.8,
      yaw: -2.2,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.8,
      clothingTintHex: 0x7f1d1d,
      hairTintHex: 0x27272a,
      poseStyle: 'arms_crossed',
      dialogue: [
        { speaker: 'Waffenhändler Kain', role: 'Waffenstand', text: 'Solide Schulterschützer! Und mit deiner gebogenen Schwert-Kombo machst du ordentlich Eindruck.' },
      ],
    }),
    // 15. Hafenmeister Finn am Südost-Kanalsteg
    buildNPC({
      id: 'harbor_finn',
      name: 'Hafenmeister Finn',
      role: 'Kanalhafen',
      accentColor: '#0ea5e9',
      x: 27.6,
      y: ISLAND_Y,
      z: 19.6,
      yaw: 0.62,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.77,
      clothingTintHex: 0x0369a1,
      hairTintHex: 0x92400e,
      poseStyle: 'idle_relaxed',
      dialogue: [
        {
          speaker: 'Hafenmeister Finn',
          role: 'Kanalhafen',
          text: 'Dort draußen auf dem Holzsteg habe ich heute Morgen seltsame violette Kristallspuren entdeckt — schau es dir lieber an!',
        },
      ],
    }),
    // 16. Wirtin Greta im äußeren Stadtring
    buildNPC({
      id: 'tavern_greta',
      name: 'Wirtin Greta',
      role: 'Goldener Greif',
      accentColor: '#fb7185',
      x: -20.0,
      y: ISLAND_Y,
      z: 58.0,
      yaw: 0.4,
      vrmModel: 'models/npc_merchant.vrm',
      targetHeight: 1.66,
      clothingTintHex: 0x9f1239,
      hairTintHex: 0x7c2d12,
      poseStyle: 'idle_relaxed',
      dialogue: [
        { speaker: 'Wirtin Greta', role: 'Goldener Greif', text: 'Im äußeren Ring herrscht heute große Aufregung wegen der brennenden Leuchtfeuer auf den Mauern!' },
      ],
    }),
    // 17 & 18. Adlige auf dem Kathedralenplatz
    buildNPC({
      id: 'noble_claire',
      name: 'Edelfrau Claire',
      role: 'Adelige',
      accentColor: '#ec4899',
      x: 17.5,
      y: ISLAND_Y,
      z: -3.5,
      yaw: -1.2,
      vrmModel: 'models/npc_priestess.vrm',
      targetHeight: 1.65,
      clothingTintHex: 0xbe185d,
      hairTintHex: 0xf59e0b,
      poseStyle: 'royal_poise',
      dialogue: [
        { speaker: 'Edelfrau Claire', role: 'Adelige', text: 'Die gotische Kathedrale leuchtet im goldenen Nachmittagslicht wie ein Juwel über den Kanälen.' },
      ],
    }),
    buildNPC({
      id: 'noble_cedric',
      name: 'Ratsherr Cedric',
      role: 'Stadtrat',
      accentColor: '#8b5cf6',
      x: -17.5,
      y: ISLAND_Y,
      z: -3.5,
      yaw: 1.2,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.79,
      clothingTintHex: 0x4c1d95,
      hairTintHex: 0x94a3b8,
      poseStyle: 'arms_crossed',
      dialogue: [
        { speaker: 'Ratsherr Cedric', role: 'Stadtrat', text: 'Gildenführer Aldric hat volles Vertrauen in dich, Knappe. Öffne mit [J] jederzeit dein Quest-Journal!' },
      ],
    }),
    // 19-21. Patrouillierende Bürger über Brücken & Plätze
    buildNPC({
      id: 'villager_elena',
      name: 'Bürgerin Elena',
      role: 'Stadtbewohnerin',
      accentColor: '#fb7185',
      x: 4.5,
      y: ISLAND_Y,
      z: 22.0,
      yaw: 0,
      vrmModel: 'models/npc_female.vrm',
      targetHeight: 1.64,
      clothingTintHex: 0xe11d48,
      hairTintHex: 0x92400e,
      poseStyle: 'stroll',
      patrolPoints: [
        [2.2, 24.0],
        [2.2, 56.0],
        [-2.2, 56.0],
        [-2.2, 24.0],
      ],
      dialogue: [
        { speaker: 'Bürgerin Elena', role: 'Stadtbewohnerin', text: 'Ich liebe den Spaziergang über die Südbrücke — das Wasser im Kanal funkelt so schön!' },
      ],
    }),
    buildNPC({
      id: 'villager_lukas',
      name: 'Zimmermann Lukas',
      role: 'Handwerker',
      accentColor: '#14b8a6',
      x: -24.0,
      y: ISLAND_Y,
      z: 2.0,
      yaw: Math.PI / 2,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.76,
      clothingTintHex: 0x0f766e,
      hairTintHex: 0x451a03,
      poseStyle: 'stroll',
      patrolPoints: [
        [-24.0, 1.5],
        [-56.0, 1.5],
        [-56.0, -2.0],
        [-24.0, -2.0],
      ],
      dialogue: [
        { speaker: 'Zimmermann Lukas', role: 'Handwerker', text: 'Die Steinbögen der Westbrücke halten noch tausend Jahre — solide Arbeit!' },
      ],
    }),
    buildNPC({
      id: 'villager_nina',
      name: 'Bürgerin Nina',
      role: 'Stadtbewohnerin',
      accentColor: '#f59e0b',
      x: 24.0,
      y: ISLAND_Y,
      z: -1.5,
      yaw: -Math.PI / 2,
      vrmModel: 'models/npc_merchant.vrm',
      targetHeight: 1.63,
      clothingTintHex: 0xd97706,
      hairTintHex: 0xd97706,
      poseStyle: 'stroll',
      patrolPoints: [
        [24.0, -1.5],
        [56.0, -1.5],
        [56.0, 2.0],
        [24.0, 2.0],
      ],
      dialogue: [
        { speaker: 'Bürgerin Nina', role: 'Stadtbewohnerin', text: 'Auf der Ostbrücke sieht man die Segelboote direkt unter den Steinbögen liegen!' },
      ],
    }),
    // 22. Müller Hans an der Windmühle & Späher Marcus am Fuß der Zitadelle (23 total!)
    buildNPC({
      id: 'miller_hans',
      name: 'Müller Hans',
      role: 'Windmüller',
      accentColor: '#eab308',
      x: -35.5,
      y: 0,
      z: 105.0,
      yaw: 1.2,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.75,
      clothingTintHex: 0xa16207,
      poseStyle: 'idle_relaxed',
      dialogue: [
        { speaker: 'Müller Hans', role: 'Windmüller', text: 'Pass auf im Süden! Die Schatten-Späher haben sich direkt neben unseren Feldern breitgemacht!' },
      ],
    }),
    buildNPC({
      id: 'scout_marcus',
      name: 'Späher Marcus',
      role: 'Vorhut der Zitadelle',
      accentColor: '#a855f7',
      x: 8.5,
      y: 0,
      z: -86.5,
      yaw: 0.4,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.78,
      clothingTintHex: 0x3f3f46,
      poseStyle: 'guard_ready',
      propStyle: 'halberd',
      dialogue: [
        {
          speaker: 'Späher Marcus',
          role: 'Vorhut der Zitadelle',
          text: 'Dort oben auf dem Felsen lauert Schatten-Kommandant Vael. Wenn er unter halbe Lebenspunkte fällt, entfesselt er eine violette Schockwelle!',
        },
      ],
    })
  );

  // -------------------------------------------------------------------------
  // 9. GEGNER-SPAWNS: KAPITEL-2-SPÄHER (SÜDEN) + KAPITEL-3-BOSS VAEL (ZITADELLE!)
  // -------------------------------------------------------------------------
  const enemySpawns: EnemySpawnPoint[] = [
    // Kapitel 2 — Schatten-Späher vor dem äußeren Südtor (z = 98..124)
    { position: new THREE.Vector3(-8.5, 0, 100), patrolRadius: 5.5, name: 'Schatten-Späher', zone: 'scouts' },
    { position: new THREE.Vector3(9.0, 0, 102), patrolRadius: 5.5, name: 'Schatten-Späher', zone: 'scouts' },
    { position: new THREE.Vector3(-10.5, 0, 114), patrolRadius: 6.0, name: 'Schatten-Wächter', zone: 'scouts' },
    { position: new THREE.Vector3(10.5, 0, 115), patrolRadius: 6.0, name: 'Schatten-Späher', zone: 'scouts' },
    { position: new THREE.Vector3(0, 0, 122), patrolRadius: 5.0, name: 'Späher-Anführer', zone: 'scouts' },
    // Kapitel 3 — Belagerung der Zitadelle (erhöhtes Felsplateau y = 8.5, z = -132)
    { position: new THREE.Vector3(-10.5, CITADEL_Y + 0.08, CITADEL_Z + 5), patrolRadius: 4.5, name: 'Zitadellen-Wächter', zone: 'citadel' },
    { position: new THREE.Vector3(10.5, CITADEL_Y + 0.08, CITADEL_Z + 5), patrolRadius: 4.5, name: 'Zitadellen-Wächter', zone: 'citadel' },
    {
      position: new THREE.Vector3(0, CITADEL_Y + 0.08, CITADEL_Z - 4),
      patrolRadius: 5.5,
      name: 'Schatten-Kommandant Vael',
      zone: 'citadel',
      isBoss: true,
    },
  ];

  const getGroundHeight = (x: number, z: number): number => {
    const r = Math.hypot(x, z);
    let baseH = r <= INNER_ISLAND_R || (r >= CANAL_OUTER_R && r <= OUTER_WALL_R + 1.5) ? ISLAND_Y : 0;
    // 1. Explizite Brücken, Kathedralen-Freitreppe, Hafensteg, Zitadellen-Rampe & Zitadellen-Plateau
    let matchedZone = false;
    let bestZoneH = -Infinity;
    for (const zone of heightZones) {
      if (x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ) {
        const zh = zone.getHeight(x, z);
        if (zh > bestZoneH) bestZoneH = zh;
        matchedZone = true;
      }
    }
    if (matchedZone) return Math.max(bestZoneH, baseH === ISLAND_Y && r <= INNER_ISLAND_R ? ISLAND_Y : bestZoneH);
    return baseH;
  };

  // Alle 23 NPCs beim Start exakt auf die exakte Bodenhöhe (Pflaster / Brücke / Treppe) erden!
  for (const npc of npcs) {
    const gy = getGroundHeight(npc.position.x, npc.position.z);
    npc.position.y = gy;
    npc.group.position.y = gy;
  }

  // Grafik-Preset-Steuerung für Gras, Blumen & Partikel (Low / Medium / High)
  let currentQuality: GraphicsQuality = 'medium';
  const setGraphicsQuality = (quality: GraphicsQuality) => {
    currentQuality = quality;
    const density = quality === 'low' ? 0.36 : quality === 'high' ? 1.0 : 0.72;
    grassInst.count = Math.floor(placedGrass * density);
    flowerInst.count = Math.floor(placedFlowers * density);
    pollenPoints.visible = quality !== 'low';
  };

  // Leichtgewichtige Umwelt-Animation (Wasser, Wind, Boote, Mühlen, Feuerschalen & Funken)
  const updateEnvironment = (elapsedTime: number, dt: number) => {
    windTimeUniform.value = elapsedTime;
    waterTimeUniform.value = elapsedTime;

    // Dorfbrunnen-Wasser
    if (fountainWaterSurface) {
      fountainWaterSurface.position.y = 1.02 + Math.sin(elapsedTime * 3.2) * 0.018;
    }
    for (let i = 0; i < fountainWaterStreams.length; i++) {
      const pulse = 0.92 + Math.sin(elapsedTime * 7.2 + i * 1.5) * 0.09;
      fountainWaterStreams[i].scale.set(pulse, 1, pulse);
    }

    // Sanft schaukelnde Segel- & Ruderboote im Kanal
    for (const boat of mooredBoats) {
      boat.group.position.y = boat.baseY + Math.sin(elapsedTime * 1.7 + boat.phase) * 0.07;
      boat.group.rotation.z = Math.cos(elapsedTime * 1.35 + boat.phase) * 0.045;
    }

    // Drehende Windmühlenflügel
    for (const blades of windmillBlades) {
      blades.rotation.z -= dt * 0.62;
    }

    // Flackernde Feuerschalen-Flammen auf den Wachtürmen
    for (const bf of brazierFlames) {
      const flick = 0.88 + Math.sin(elapsedTime * 11.5 + bf.phase) * 0.16 + Math.cos(elapsedTime * 17.0 + bf.phase) * 0.08;
      bf.mesh.scale.set(0.95 + (flick - 0.9) * 0.4, flick, 0.95 + (flick - 0.9) * 0.4);
      bf.mesh.rotation.y += dt * 1.8;
    }

    // Aufsteigende Funken über allen Feuerschalen & Schmiede-Esse
    const sparkAttr = brazierSparkGeo.getAttribute('position') as THREE.BufferAttribute;
    const sparkStep = currentQuality === 'low' ? 2 : 1;
    for (let i = 0; i < totalSparks; i += sparkStep) {
      const bp = brazierPositions[Math.floor(i / sparksPerBrazier)];
      const t = ((elapsedTime * 1.2 + sparkPhase[i]) % 2.2) / 2.2;
      sparkAttr.setXYZ(
        i,
        bp.x + Math.sin(elapsedTime * 3.1 + i) * 0.42,
        bp.y + t * 2.8,
        bp.z + Math.cos(elapsedTime * 2.7 + i * 1.2) * 0.42
      );
    }
    sparkAttr.needsUpdate = true;

    // Goldene Nachmittags-Pollen
    if (pollenPoints.visible) {
      const posAttr = pollenGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < maxPollenCount; i++) {
        posAttr.setY(i, pollenBaseY[i] + Math.sin(elapsedTime * 0.8 + pollenPhase[i]) * 0.65);
      }
      posAttr.needsUpdate = true;
    }
  };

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
    animatedObjects: {
      banners,
      questDiamond: questDiamondRef,
      setGraphicsQuality,
      updateEnvironment,
    },
    getGroundHeight,
  };
}
