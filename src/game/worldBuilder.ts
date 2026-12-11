import * as THREE from 'three';
import { createAnimeToonMaterial, createWorldTextures, type PBRTextureBundle } from './animeShaders';
import {
  createSculptedProfileGeometry,
  createSmoothedLoftGeometry,
  loadVRMCharacterFromUrl,
} from './characterSystem';
import type { BoxCollider, EnemySpawnPoint, HeightZone, NPCData, NPCDialogueLine, WorldData } from './types';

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
    rimColor: opts.rimColor ?? 0xffe8c2,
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

/**
 * Erstellt die detaillierte 160x160 Burg-, Fachwerkstadt-, Wiesen- und Ruinen-Welt
 * mit echter 3D-Architektur-Tiefe, Normal/Roughness-Texturen, Instanced-Windgras,
 * Wildblumen, Pollenpartikeln und organisch modellierten Anime-NPCs.
 */
export function buildWorld(): WorldData {
  const worldGroup = new THREE.Group();
  worldGroup.name = 'WorldRoot';

  const colliders: BoxCollider[] = [];
  const heightZones: HeightZone[] = [];
  const walkableMeshes: THREE.Object3D[] = [];
  const cameraObstacleMeshes: THREE.Object3D[] = [];
  const npcs: NPCData[] = [];
  const banners: THREE.Mesh[] = [];
  const lanternGlows: THREE.Mesh[] = [];
  const treeCanopies: { group: THREE.Object3D; phase: number; baseRotZ: number }[] = [];

  const textures = createWorldTextures();

  // Hochwertige Normal + Roughness Cel-Shading Materialien
  const grassMat = makeMatFromBundle(textures.grass, { normalScale: 0.65, roughness: 0.88, rimStrength: 0.14 });
  const earthPathMat = makeMatFromBundle(textures.earthPath, { normalScale: 0.8, roughness: 0.9, rimStrength: 0.14 });
  const plazaStoneMat = makeMatFromBundle(textures.stonePlaza, { normalScale: 0.9, roughness: 0.68, rimStrength: 0.18 });
  const cobbleRoadMat = makeMatFromBundle(textures.cobbleRoad, { normalScale: 0.95, roughness: 0.7, rimStrength: 0.16 });
  const castleWallMat = makeMatFromBundle(textures.castleWall, { normalScale: 1.0, roughness: 0.8, rimStrength: 0.24 });
  const castleMossyMat = makeMatFromBundle(textures.castleWallMossy, { normalScale: 1.05, roughness: 0.84, rimStrength: 0.22 });
  const castleTrimMat = makeMatFromBundle(textures.castleWall, {
    color: 0xe2dbd0,
    normalScale: 0.55,
    roughness: 0.72,
    rimStrength: 0.3,
  });
  const plasterCreamMat = makeMatFromBundle(textures.plasterCream, { normalScale: 0.6, roughness: 0.88, rimStrength: 0.22 });
  const plasterOchreMat = makeMatFromBundle(textures.plasterOchre, { normalScale: 0.6, roughness: 0.88, rimStrength: 0.22 });
  const roofTileMat = makeMatFromBundle(textures.roofTile, { normalScale: 1.15, roughness: 0.66, rimStrength: 0.3 });
  const ridgeTileMat = createAnimeToonMaterial({ color: 0x9b3727, roughness: 0.6, rimColor: 0xffe4b8, rimStrength: 0.34 });
  const woodMat = makeMatFromBundle(textures.wood, { normalScale: 0.9, roughness: 0.78, rimStrength: 0.24 });
  const darkTimberMat = makeMatFromBundle(textures.darkTimber, { normalScale: 0.95, roughness: 0.76, rimStrength: 0.26 });

  const redBannerMat = makeMatFromBundle(textures.cloth, {
    color: 0xc22b33,
    normalScale: 0.55,
    roughness: 0.86,
    rimColor: 0xffd699,
    rimStrength: 0.36,
    side: THREE.DoubleSide,
  });

  const goldAccentMat = createAnimeToonMaterial({
    color: 0xe6b94c,
    roughness: 0.28,
    rimColor: 0xfff8d6,
    rimStrength: 0.52,
  });

  const ironMat = createAnimeToonMaterial({
    color: 0x2c303a,
    roughness: 0.36,
    rimColor: 0xcbd5e1,
    rimStrength: 0.44,
  });

  const windowGlowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.42, 1.08, 0.56),
  });

  const lanternGlowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.2, 1.55, 0.72),
  });

  const rockMat = makeMatFromBundle(textures.castleWall, {
    color: 0x8e959c,
    normalScale: 1.1,
    roughness: 0.85,
    rimColor: 0xdbeafe,
    rimStrength: 0.25,
  });

  const mossCapMat = createAnimeToonMaterial({
    color: 0x568a3e,
    roughness: 0.9,
    rimColor: 0xd9f99d,
    rimStrength: 0.28,
  });

  const ruinStoneMat = makeMatFromBundle(textures.castleWallMossy, {
    color: 0xd8d2c6,
    normalScale: 1.0,
    roughness: 0.82,
    rimColor: 0xfff1d6,
    rimStrength: 0.3,
  });

  // Mehrschichtige Laub-Materialien (Schattengrün -> Sattgrün -> warmes Sonnenlicht an den Spitzen)
  const foliageDeepMat = createAnimeToonMaterial({
    color: 0x2d6634,
    roughness: 0.86,
    rimColor: 0xa3e635,
    rimStrength: 0.22,
  });
  const foliageMidMat = createAnimeToonMaterial({
    color: 0x458b3c,
    roughness: 0.84,
    rimColor: 0xd9f99d,
    rimStrength: 0.3,
  });
  const foliageSunTipMat = createAnimeToonMaterial({
    color: 0x76b848,
    roughness: 0.8,
    rimColor: 0xfef08a,
    rimStrength: 0.42,
  });

  // -------------------------------------------------------------------------
  // 1. HAUPTGELÄNDE & ENTFERNTE BERGKULISSE
  // -------------------------------------------------------------------------
  const groundGeo = new THREE.PlaneGeometry(240, 240, 28, 28);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMesh = new THREE.Mesh(groundGeo, grassMat);
  groundMesh.receiveShadow = true;
  groundMesh.name = 'MainGround';
  worldGroup.add(groundMesh);
  walkableMeshes.push(groundMesh);
  cameraObstacleMeshes.push(groundMesh);

  // Sanfte grüne Hügel am fernen Horizont
  const hillMat = createAnimeToonMaterial({ color: 0x5c8b63, roughness: 0.9, rimColor: 0xd8f3dc, rimStrength: 0.16 });
  const hillCoords: [number, number, number, number][] = [
    [-115, -96, 36, 26],
    [-42, -120, 44, 34],
    [46, -116, 40, 30],
    [118, -88, 36, 25],
    [-124, 12, 34, 21],
    [124, 18, 36, 23],
    [-112, 108, 38, 22],
    [0, 126, 46, 25],
    [114, 105, 38, 24],
  ];
  for (const [hx, hz, hr, hh] of hillCoords) {
    const hill = new THREE.Mesh(new THREE.ConeGeometry(hr, hh, 11), hillMat);
    hill.position.set(hx, hh * 0.44, hz);
    hill.scale.set(1.45, 1, 1.18);
    worldGroup.add(hill);
  }

  // -------------------------------------------------------------------------
  // 2. ZENTRALER KREISFÖRMIGER STEINPLATZ & PFLASTERSTRASSEN
  // -------------------------------------------------------------------------
  const plazaRadius = 18.5;
  const plazaBase = new THREE.Mesh(new THREE.CylinderGeometry(plazaRadius, plazaRadius + 0.65, 0.16, 56), plazaStoneMat);
  plazaBase.position.set(0, 0.04, 0);
  plazaBase.receiveShadow = true;
  worldGroup.add(plazaBase);
  walkableMeshes.push(plazaBase);

  const ringMat1 = createAnimeToonMaterial({ color: 0xe3dac6, roughness: 0.72, rimStrength: 0.14 });
  const ringMat2 = createAnimeToonMaterial({ color: 0x998e7e, roughness: 0.78, rimStrength: 0.14 });
  const ringRadii: [number, number, THREE.Material][] = [
    [17.5, 18.4, ringMat2],
    [12.0, 12.7, ringMat1],
    [6.4, 7.0, ringMat2],
    [2.6, 3.2, goldAccentMat],
  ];
  for (const [innerR, outerR, mat] of ringRadii) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(innerR, outerR, 48), mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.135;
    ring.receiveShadow = true;
    worldGroup.add(ring);
  }

  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const ray = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 14.5), ringMat1);
    ray.rotation.x = -Math.PI / 2;
    ray.rotation.z = angle;
    ray.position.set(Math.sin(angle) * 9.8, 0.132, Math.cos(angle) * 9.8);
    ray.receiveShadow = true;
    worldGroup.add(ray);
  }

  // Breite Pflasterstraßen in der Stadt & erdiger Steinpfad ins Umland
  const addRoad = (cx: number, cz: number, w: number, l: number, mat: THREE.Material) => {
    const road = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, l), mat);
    road.position.set(cx, 0.03, cz);
    road.receiveShadow = true;
    worldGroup.add(road);
    walkableMeshes.push(road);

    // Seitliche Bordsteine entlang der Pflasterstraße
    if (mat === cobbleRoadMat) {
      const curbMat = castleTrimMat;
      if (l > w) {
        for (const sx of [-w / 2 - 0.15, w / 2 + 0.15]) {
          const curb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, l), curbMat);
          curb.position.set(cx + sx, 0.06, cz);
          curb.receiveShadow = true;
          worldGroup.add(curb);
        }
      } else {
        for (const sz of [-l / 2 - 0.15, l / 2 + 0.15]) {
          const curb = new THREE.Mesh(new THREE.BoxGeometry(w, 0.18, 0.32), curbMat);
          curb.position.set(cx, 0.06, cz + sz);
          curb.receiveShadow = true;
          worldGroup.add(curb);
        }
      }
    }
  };
  addRoad(0, 28, 9.2, 23, cobbleRoadMat);
  addRoad(-35, 0, 36, 8.0, cobbleRoadMat);
  addRoad(35, 0, 36, 8.0, cobbleRoadMat);
  addRoad(0, 49, 6.8, 22, earthPathMat);

  // Dekorativer Steinbrunnen am westlichen Platzrand (lässt Mittelachse komplett frei)
  const buildStoneWell = (wx: number, wz: number) => {
    const well = new THREE.Group();
    well.position.set(wx, 0.12, wz);

    const wall = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 0.95, 16), castleMossyMat);
    wall.position.y = 0.47;
    wall.castShadow = true;
    wall.receiveShadow = true;
    well.add(wall);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.14, 0.14, 8, 18), castleTrimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.95;
    well.add(rim);

    const water = new THREE.Mesh(
      new THREE.CircleGeometry(1.0, 16),
      createAnimeToonMaterial({ color: 0x3b82b6, roughness: 0.15, rimColor: 0xe0f2fe, rimStrength: 0.5 })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.76;
    well.add(water);

    for (const sx of [-1.02, 1.02]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.2, 0.16), darkTimberMat);
      post.position.set(sx, 1.65, 0);
      post.castShadow = true;
      well.add(post);
    }
    const roofL = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 1.35), roofTileMat);
    roofL.position.set(0, 2.95, -0.5);
    roofL.rotation.x = -0.55;
    roofL.castShadow = true;
    well.add(roofL);

    const roofR = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 1.35), roofTileMat);
    roofR.position.set(0, 2.95, 0.5);
    roofR.rotation.x = 0.55;
    roofR.castShadow = true;
    well.add(roofR);

    const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.66, 8), ridgeTileMat);
    ridge.rotation.z = Math.PI / 2;
    ridge.position.set(0, 3.3, 0);
    well.add(ridge);

    worldGroup.add(well);
    cameraObstacleMeshes.push(wall);
    colliders.push(createBoxCollider(wx, 1.2, wz, 2.5, 2.6, 2.5));
  };
  buildStoneWell(-13.2, -7.2);

  // -------------------------------------------------------------------------
  // 3. MONUMENTALES BURGTOR, TÜRME, BANNER & BEGEHBARE TERRASSEN
  // -------------------------------------------------------------------------
  const terraceY = 2.6;
  const stairStartZ = -17.5;
  const stairEndZ = -23.5;
  const stairWidth = 10.4;
  const stairSteps = 12;

  for (let i = 0; i < stairSteps; i++) {
    const t = (i + 1) / stairSteps;
    const stepH = terraceY * t;
    const stepDepth = (stairStartZ - stairEndZ) / stairSteps;
    const stepZ = stairStartZ - (i + 0.5) * stepDepth;
    const step = new THREE.Mesh(new THREE.BoxGeometry(stairWidth, stepH, stepDepth + 0.08), castleTrimMat);
    step.position.set(0, stepH / 2, stepZ);
    step.castShadow = true;
    step.receiveShadow = true;
    worldGroup.add(step);
    walkableMeshes.push(step);
  }

  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.2, 6.4), castleMossyMat);
    rail.position.set(side * (stairWidth / 2 + 0.45), 1.4, -20.5);
    rail.castShadow = true;
    rail.receiveShadow = true;
    worldGroup.add(rail);

    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.25, 6.6), castleTrimMat);
    cap.position.set(side * (stairWidth / 2 + 0.45), 2.55, -20.5);
    cap.castShadow = true;
    worldGroup.add(cap);

    colliders.push(createBoxCollider(side * (stairWidth / 2 + 0.45), 1.4, -20.5, 1.0, 2.7, 6.4));
    cameraObstacleMeshes.push(rail);
  }

  heightZones.push({
    minX: -stairWidth / 2,
    maxX: stairWidth / 2,
    minZ: stairEndZ,
    maxZ: stairStartZ,
    getHeight: (_x, z) => THREE.MathUtils.clamp((stairStartZ - z) / (stairStartZ - stairEndZ), 0, 1) * terraceY,
  });

  const terraceMesh = new THREE.Mesh(new THREE.BoxGeometry(48, terraceY, 13), castleMossyMat);
  terraceMesh.position.set(0, terraceY / 2, -29.8);
  terraceMesh.castShadow = true;
  terraceMesh.receiveShadow = true;
  worldGroup.add(terraceMesh);
  walkableMeshes.push(terraceMesh);
  cameraObstacleMeshes.push(terraceMesh);

  const terraceFloor = new THREE.Mesh(new THREE.BoxGeometry(46.5, 0.14, 12.2), plazaStoneMat);
  terraceFloor.position.set(0, terraceY + 0.01, -29.8);
  terraceFloor.receiveShadow = true;
  worldGroup.add(terraceFloor);
  walkableMeshes.push(terraceFloor);

  const carpet = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.04, 10.4), redBannerMat);
  carpet.position.set(0, terraceY + 0.09, -28.8);
  carpet.receiveShadow = true;
  worldGroup.add(carpet);

  heightZones.push({
    minX: -23.6,
    maxX: 23.6,
    minZ: -35.8,
    maxZ: -23.4,
    getHeight: () => terraceY + 0.08,
  });

  for (const side of [-1, 1]) {
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(17.5, 1.05, 0.8), castleTrimMat);
    parapet.position.set(side * 14.8, terraceY + 0.52, -23.6);
    parapet.castShadow = true;
    parapet.receiveShadow = true;
    worldGroup.add(parapet);

    // Vorstehende steinerne Deckplatten & Pilaster an der Brüstung
    for (let px = 7; px <= 22; px += 5) {
      const pilaster = new THREE.Mesh(new THREE.BoxGeometry(1.15, terraceY + 1.35, 1.15), castleTrimMat);
      pilaster.position.set(side * px, (terraceY + 1.35) / 2, -23.5);
      pilaster.castShadow = true;
      worldGroup.add(pilaster);
    }

    colliders.push(createBoxCollider(side * 14.8, terraceY + 0.52, -23.6, 17.5, 2.2, 0.9));
    colliders.push(createBoxCollider(side * 14.8, terraceY / 2, -23.6, 18.2, terraceY, 1.1));
  }

  const addSolidBox = (
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    mat: THREE.Material,
    registerCollider = true
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    mesh.position.set(cx, cy, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    worldGroup.add(mesh);
    cameraObstacleMeshes.push(mesh);
    if (registerCollider) colliders.push(createBoxCollider(cx, cy, cz, sx, sy, sz));
    return mesh;
  };

  // Haupt-Torhaus mit vorstehendem Gesims, Stützpfeilern und Zinnen
  addSolidBox(0, 9.5, -42, 34, 19, 12, castleWallMat);
  addSolidBox(0, 18.2, -35.8, 35.2, 0.9, 1.2, castleTrimMat, false);
  for (let i = -15; i <= 15; i += 3) {
    addSolidBox(i, 19.8, -36.5, 1.6, 1.8, 1.2, castleTrimMat, false);
  }
  for (const bx of [-12.5, -5.2, 5.2, 12.5]) {
    addSolidBox(bx, 9.5, -35.6, 1.6, 18.5, 1.3, castleTrimMat, false);
  }

  // Burgtor-Portal mit Eisen-Fallgatter (Vertikal- & Querstäbe)
  const gatePortal = new THREE.Mesh(new THREE.BoxGeometry(7.2, 8.2, 0.8), new THREE.MeshBasicMaterial({ color: 0x16141f }));
  gatePortal.position.set(0, terraceY + 4.1, -35.85);
  worldGroup.add(gatePortal);

  for (let gx = -3.0; gx <= 3.0; gx += 1.0) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 8.0, 6), ironMat);
    bar.position.set(gx, terraceY + 4.0, -35.55);
    worldGroup.add(bar);
  }
  for (let gy = terraceY + 1.5; gy <= terraceY + 7.0; gy += 1.8) {
    const cross = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.14, 0.14), ironMat);
    cross.position.set(0, gy, -35.52);
    worldGroup.add(cross);
  }
  addSolidBox(0, terraceY + 8.6, -35.65, 9.2, 1.3, 1.6, castleTrimMat, false);

  // Hoher zentraler Bergfried
  addSolidBox(0, 16, -54, 18, 32, 14, castleWallMat);
  const keepRoof = new THREE.Mesh(new THREE.ConeGeometry(13.8, 12.5, 4), roofTileMat);
  keepRoof.position.set(0, 38.2, -54);
  keepRoof.rotation.y = Math.PI / 4;
  keepRoof.castShadow = true;
  worldGroup.add(keepRoof);

  const buildCastleTower = (tx: number, tz: number, radius: number, height: number) => {
    // Bemooster Steinsockel unten am Turm
    const baseH = 3.2;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.12, radius * 1.22, baseH, 18), castleMossyMat);
    base.position.set(tx, baseH / 2, tz);
    base.castShadow = true;
    base.receiveShadow = true;
    worldGroup.add(base);

    const tower = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.06, height, 18), castleWallMat);
    tower.position.set(tx, height / 2, tz);
    tower.castShadow = true;
    tower.receiveShadow = true;
    worldGroup.add(tower);
    cameraObstacleMeshes.push(tower);
    colliders.push(createBoxCollider(tx, height / 2, tz, radius * 1.95, height, radius * 1.95));

    // Vorstehender steinerner Wehrgang-Kranz
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.18, radius * 1.06, 1.6, 18), castleTrimMat);
    crown.position.set(tx, height + 0.4, tz);
    crown.castShadow = true;
    worldGroup.add(crown);

    const spire = new THREE.Mesh(new THREE.ConeGeometry(radius * 1.28, height * 0.44, 18), roofTileMat);
    spire.position.set(tx, height + 1.2 + height * 0.22, tz);
    spire.castShadow = true;
    worldGroup.add(spire);

    const finial = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.9, 6), goldAccentMat);
    finial.position.set(tx, height + 1.2 + height * 0.44 + 0.85, tz);
    worldGroup.add(finial);
  };

  buildCastleTower(-18.5, -36.5, 4.4, 22);
  buildCastleTower(18.5, -36.5, 4.4, 22);
  buildCastleTower(-36, -42, 3.8, 18);
  buildCastleTower(36, -42, 3.8, 18);

  addSolidBox(-34, 6.5, -38, 28, 13, 3.2, castleMossyMat);
  addSolidBox(34, 6.5, -38, 28, 13, 3.2, castleMossyMat);

  const addBanner = (x: number, y: number, z: number, width: number, height: number) => {
    const geo = new THREE.PlaneGeometry(width, height, 2, 6);
    geo.translate(0, -height / 2, 0);
    const mesh = new THREE.Mesh(geo, redBannerMat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    worldGroup.add(mesh);
    banners.push(mesh);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, width + 0.55, 8), goldAccentMat);
    pole.rotation.z = Math.PI / 2;
    pole.position.set(x, y + 0.05, z);
    worldGroup.add(pole);

    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(width * 0.24, 0), goldAccentMat);
    crest.scale.set(1, 1.3, 0.25);
    crest.position.set(0, -height * 0.36, 0.05);
    mesh.add(crest);
  };

  addBanner(-8.8, 16.5, -35.65, 2.2, 7.6);
  addBanner(8.8, 16.5, -35.65, 2.2, 7.6);
  addBanner(-18.5, 17.0, -31.7, 1.9, 6.4);
  addBanner(18.5, 17.0, -31.7, 1.9, 6.4);

  // -------------------------------------------------------------------------
  // 4. DETAILLIERTE 3D-FACHWERKHÄUSER (VORSTEHENDE BALKEN, FIRSTZIEGEL, FENSTER)
  // -------------------------------------------------------------------------
  const houseFootprints: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];

  const buildHalfTimberHouse = (
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    rotY: number,
    ochre = false
  ) => {
    const house = new THREE.Group();
    house.position.set(x, 0, z);
    house.rotation.y = rotY;

    // 1. Bemooster Steinsockel im Erdgeschoss + vorstehende Sockelkante
    const baseH = h * 0.42;
    const baseMesh = new THREE.Mesh(new THREE.BoxGeometry(w, baseH, d), castleMossyMat);
    baseMesh.position.y = baseH / 2;
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    house.add(baseMesh);

    const plinthLedge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.36, d + 0.3), castleTrimMat);
    plinthLedge.position.y = 0.18;
    plinthLedge.receiveShadow = true;
    house.add(plinthLedge);

    // 2. Leicht vorkragendes Obergeschoss mit verputzter Wand
    const upperW = w + 0.55;
    const upperD = d + 0.55;
    const upperH = h * 0.58;
    const upperY = baseH + upperH / 2;

    const upperMesh = new THREE.Mesh(
      new THREE.BoxGeometry(upperW, upperH, upperD),
      ochre ? plasterOchreMat : plasterCreamMat
    );
    upperMesh.position.y = upperY;
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    house.add(upperMesh);

    // 3. ECHTE VORSTEHENDE 3D-FACHWERKBALKEN & KONSOLEN
    const beamT = 0.22;
    const beamProtrude = 0.09;

    // Horizontale Stockwerks- & Traufbalken rundherum
    for (const by of [baseH + 0.1, h - 0.1]) {
      const fBeam = new THREE.Mesh(new THREE.BoxGeometry(upperW + beamProtrude * 2, beamT, beamT), darkTimberMat);
      fBeam.position.set(0, by, upperD / 2 + beamProtrude * 0.35);
      fBeam.castShadow = true;
      house.add(fBeam);

      const bBeam = fBeam.clone();
      bBeam.position.z = -upperD / 2 - beamProtrude * 0.35;
      house.add(bBeam);

      const lBeam = new THREE.Mesh(new THREE.BoxGeometry(beamT, beamT, upperD + beamProtrude * 2), darkTimberMat);
      lBeam.position.set(-upperW / 2 - beamProtrude * 0.35, by, 0);
      lBeam.castShadow = true;
      house.add(lBeam);

      const rBeam = lBeam.clone();
      rBeam.position.x = upperW / 2 + beamProtrude * 0.35;
      house.add(rBeam);
    }

    // Vertikale 3D-Eckpfosten & Mittelständer
    const postXs = [-upperW / 2, 0, upperW / 2];
    const postZs = [-upperD / 2, upperD / 2];
    for (const px of postXs) {
      for (const pz of postZs) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(beamT, upperH, beamT), darkTimberMat);
        post.position.set(px + Math.sign(px) * 0.03, upperY, pz + Math.sign(pz) * 0.03);
        post.castShadow = true;
        house.add(post);
      }
    }

    // Diagonale Fachwerk-Streben an der Vorder- & Rückseite
    for (const pz of [upperD / 2 + 0.04, -upperD / 2 - 0.04]) {
      for (const side of [-1, 1]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.16, upperH * 0.72, 0.14), darkTimberMat);
        strut.position.set(side * (upperW * 0.34), upperY - 0.15, pz);
        strut.rotation.z = side * 0.56;
        strut.castShadow = true;
        house.add(strut);
      }
    }

    // Holz-Kragsteine (Konsolen) unter dem vorkragenden Obergeschoss
    for (let cx = -w * 0.4; cx <= w * 0.4 + 0.01; cx += w * 0.4) {
      const corbel = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.38, 0.42), darkTimberMat);
      corbel.position.set(cx, baseH - 0.18, d / 2 + 0.12);
      corbel.rotation.x = 0.25;
      house.add(corbel);
    }

    // 4. ÜBERSTEHENDES SATTELDACH MIT FIRSTZIEGELN & GIEBELN
    const roofRise = Math.max(2.7, d * 0.42);
    const roofOverhangX = upperW + 1.35;
    const slopeHalfRun = upperD / 2 + 0.75;
    const slopeLen = Math.hypot(slopeHalfRun, roofRise);
    const slopeAngle = Math.atan2(roofRise, slopeHalfRun);

    const roofFront = new THREE.Mesh(new THREE.BoxGeometry(roofOverhangX, 0.24, slopeLen), roofTileMat);
    roofFront.position.set(0, h + roofRise * 0.5 - 0.12, slopeHalfRun * 0.5);
    roofFront.rotation.x = slopeAngle;
    roofFront.castShadow = true;
    roofFront.receiveShadow = true;
    house.add(roofFront);

    const roofBack = new THREE.Mesh(new THREE.BoxGeometry(roofOverhangX, 0.24, slopeLen), roofTileMat);
    roofBack.position.set(0, h + roofRise * 0.5 - 0.12, -slopeHalfRun * 0.5);
    roofBack.rotation.x = -slopeAngle;
    roofBack.castShadow = true;
    roofBack.receiveShadow = true;
    house.add(roofBack);

    // 3D-Firstziegel (gerundete Reihe entlang der Dachspitze!)
    const ridgeCount = Math.max(6, Math.floor(roofOverhangX / 0.62));
    for (let ri = 0; ri < ridgeCount; ri++) {
      const rx = -roofOverhangX / 2 + 0.32 + (ri / (ridgeCount - 1)) * (roofOverhangX - 0.64);
      const rTile = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.58, 8), ridgeTileMat);
      rTile.rotation.z = Math.PI / 2;
      rTile.position.set(rx, h + roofRise + 0.03, 0);
      rTile.castShadow = true;
      house.add(rTile);
    }

    // Dreieckige Giebelwände links & rechts
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-upperD / 2, 0);
    gableShape.lineTo(upperD / 2, 0);
    gableShape.lineTo(0, roofRise);
    gableShape.closePath();
    const gableGeo = new THREE.ShapeGeometry(gableShape);

    const gableLeft = new THREE.Mesh(gableGeo, ochre ? plasterOchreMat : plasterCreamMat);
    gableLeft.rotation.y = -Math.PI / 2;
    gableLeft.position.set(-upperW / 2, h, 0);
    house.add(gableLeft);

    const gableRight = new THREE.Mesh(gableGeo, ochre ? plasterOchreMat : plasterCreamMat);
    gableRight.rotation.y = Math.PI / 2;
    gableRight.position.set(upperW / 2, h, 0);
    house.add(gableRight);

    // Schornstein mit Steinkappe
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.5, 0.95), castleWallMat);
    chimney.position.set(w * 0.28, h + roofRise * 0.68, -d * 0.16);
    chimney.castShadow = true;
    house.add(chimney);
    const chimCap = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.22, 1.18), castleTrimMat);
    chimCap.position.set(w * 0.28, h + roofRise * 0.68 + 1.28, -d * 0.16);
    house.add(chimCap);

    // 5. HOLZTÜR MIT EISENBESCHLÄGEN & STEINSTUFE
    const doorStep = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.24, 0.65), castleTrimMat);
    doorStep.position.set(0, 0.12, d / 2 + 0.24);
    house.add(doorStep);

    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.62, 2.45, 0.24), darkTimberMat);
    doorFrame.position.set(0, 1.24, d / 2 + 0.04);
    house.add(doorFrame);

    const doorWood = new THREE.Mesh(new THREE.BoxGeometry(1.32, 2.24, 0.16), woodMat);
    doorWood.position.set(0, 1.18, d / 2 + 0.1);
    house.add(doorWood);

    // Eisenbeschläge & Türgriff
    for (const hy of [0.68, 1.75]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.09, 0.05), ironMat);
      hinge.position.set(-0.22, hy, d / 2 + 0.2);
      house.add(hinge);
    }
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.02, 6, 10), ironMat);
    handle.position.set(0.42, 1.12, d / 2 + 0.21);
    house.add(handle);

    // 6. WARM LEUCHTENDE 3D-FENSTER MIT FENSTERLÄDEN & BLUMENKÄSTEN
    for (const wx of [-upperW * 0.26, upperW * 0.26]) {
      const wy = upperY + 0.12;
      const wz = upperD / 2 + 0.04;

      const winFrame = new THREE.Mesh(new THREE.BoxGeometry(1.26, 1.38, 0.2), darkTimberMat);
      winFrame.position.set(wx, wy, wz);
      house.add(winFrame);

      const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 1.08), windowGlowMat);
      pane.position.set(wx, wy, wz + 0.11);
      house.add(pane);

      // Fensterkreuz-Sprossen
      const mullionV = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.12, 0.06), darkTimberMat);
      mullionV.position.set(wx, wy, wz + 0.12);
      house.add(mullionV);
      const mullionH = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.06, 0.06), darkTimberMat);
      mullionH.position.set(wx, wy, wz + 0.12);
      house.add(mullionH);

      // Geöffnete Holz-Fensterläden links & rechts
      for (const s of [-1, 1]) {
        const shutter = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.24, 0.08), woodMat);
        shutter.position.set(wx + s * 0.84, wy, wz + 0.06);
        shutter.rotation.y = -s * 0.24;
        house.add(shutter);
      }

      // Blumenkasten auf der Fensterbank
      const sill = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.14, 0.34), darkTimberMat);
      sill.position.set(wx, wy - 0.72, wz + 0.12);
      house.add(sill);

      const flowers = new THREE.Mesh(
        new THREE.BoxGeometry(1.08, 0.22, 0.22),
        createAnimeToonMaterial({ color: ochre ? 0xd94848 : 0xeab308, rimStrength: 0.3 })
      );
      flowers.position.set(wx, wy - 0.56, wz + 0.16);
      house.add(flowers);
    }

    worldGroup.add(house);
    cameraObstacleMeshes.push(baseMesh, upperMesh, roofFront, roofBack);

    const rotated90 = Math.abs(Math.sin(rotY)) > 0.7;
    const cw = rotated90 ? d + 0.7 : w + 0.7;
    const cd = rotated90 ? w + 0.7 : d + 0.7;
    colliders.push(createBoxCollider(x, h / 2, z, cw, h + 1.2, cd));
    houseFootprints.push({ minX: x - cw / 2 - 1.2, maxX: x + cw / 2 + 1.2, minZ: z - cd / 2 - 1.2, maxZ: z + cd / 2 + 1.2 });
  };

  // Westliches Stadtviertel
  buildHalfTimberHouse(-27, -11, 8.6, 7.2, 6.8, 0, false);
  buildHalfTimberHouse(-41, -11.5, 9.2, 7.6, 7.4, 0, true);
  buildHalfTimberHouse(-27, 11.5, 8.2, 7.0, 6.4, Math.PI, true);
  buildHalfTimberHouse(-42, 12.0, 9.0, 7.5, 7.2, Math.PI, false);
  buildHalfTimberHouse(-17.5, 24.5, 8.0, 7.2, 6.6, Math.PI / 2, false);

  // Östliches Stadtviertel
  buildHalfTimberHouse(27, -11, 8.6, 7.2, 7.0, 0, true);
  buildHalfTimberHouse(41.5, -11.5, 9.0, 7.6, 7.5, 0, false);
  buildHalfTimberHouse(27.5, 11.5, 8.4, 7.0, 6.5, Math.PI, false);
  buildHalfTimberHouse(42, 12.2, 8.8, 7.4, 7.0, Math.PI, true);
  buildHalfTimberHouse(17.5, 24.5, 8.0, 7.2, 6.6, -Math.PI / 2, true);

  // Marktstände mit Stofftextur, Holzstreben & Waren
  const buildMarketStall = (x: number, z: number, rotY: number, awningHex: number) => {
    const stall = new THREE.Group();
    stall.position.set(x, 0, z);
    stall.rotation.y = rotY;

    const awningMat = makeMatFromBundle(textures.cloth, {
      color: awningHex,
      normalScale: 0.5,
      roughness: 0.88,
      side: THREE.DoubleSide,
    });
    const creamClothMat = makeMatFromBundle(textures.cloth, {
      color: 0xf4ecd8,
      normalScale: 0.5,
      roughness: 0.88,
      side: THREE.DoubleSide,
    });

    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.05, 1.5), woodMat);
    counter.position.set(0, 0.52, 0);
    counter.castShadow = true;
    counter.receiveShadow = true;
    stall.add(counter);

    const topBoard = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.1, 1.68), darkTimberMat);
    topBoard.position.set(0, 1.07, 0);
    stall.add(topBoard);

    for (const px of [-1.55, 1.55]) {
      for (const pz of [-0.65, 0.65]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.75, 0.14), darkTimberMat);
        post.position.set(px, 1.37, pz);
        post.castShadow = true;
        stall.add(post);
      }
    }

    // Gestreifte Stoffmarkise mit 3D-Bögen
    for (let s = 0; s < 5; s++) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 2.25), s % 2 === 0 ? awningMat : creamClothMat);
      strip.position.set(-1.52 + s * 0.76, 2.76, 0.06);
      strip.rotation.x = 0.22;
      strip.castShadow = true;
      stall.add(strip);
    }

    const goodsColors = [0xd9483b, 0xeab308, 0x4ca64c];
    for (let i = -1; i <= 1; i++) {
      const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.26, 0.3, 10), woodMat);
      basket.position.set(i * 0.95, 1.24, 0);
      stall.add(basket);
      const goods = new THREE.Mesh(
        new THREE.SphereGeometry(0.25, 8, 6),
        createAnimeToonMaterial({ color: goodsColors[i + 1], roughness: 0.65 })
      );
      goods.scale.set(1, 0.55, 1);
      goods.position.set(i * 0.95, 1.38, 0);
      stall.add(goods);
    }

    worldGroup.add(stall);
    cameraObstacleMeshes.push(counter);
    colliders.push(createBoxCollider(x, 1.2, z, 3.6, 2.6, 2.2));
  };

  buildMarketStall(17.5, 7.2, -Math.PI * 0.72, 0xc83737);
  buildMarketStall(21.5, -5.2, -Math.PI * 0.18, 0x2b6cb0);
  buildMarketStall(-17.5, 7.2, Math.PI * 0.72, 0x2e8b57);
  buildMarketStall(-21.5, -5.2, Math.PI * 0.18, 0xd97706);

  // Detaillierte Fässer mit Eisenreifen & Holzkisten
  const addBarrelAndCrateCluster = (x: number, z: number) => {
    const barrelGeo = createSculptedProfileGeometry(
      [
        { y: 0, rx: 0.36, rz: 0.36 },
        { y: 0.25, rx: 0.43, rz: 0.43 },
        { y: 0.52, rx: 0.45, rz: 0.45 },
        { y: 0.8, rx: 0.43, rz: 0.43 },
        { y: 1.05, rx: 0.36, rz: 0.36 },
      ],
      14
    );
    const barrel = new THREE.Mesh(barrelGeo, woodMat);
    barrel.position.set(x, 0, z);
    barrel.castShadow = true;
    barrel.receiveShadow = true;
    worldGroup.add(barrel);

    for (const hy of [0.24, 0.82]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.028, 6, 14), ironMat);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.set(x, hy, z);
      worldGroup.add(hoop);
    }

    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.92, 0.92), woodMat);
    crate.position.set(x + 0.95, 0.46, z + 0.22);
    crate.rotation.y = 0.26;
    crate.castShadow = true;
    crate.receiveShadow = true;
    worldGroup.add(crate);

    colliders.push(createBoxCollider(x + 0.45, 0.5, z + 0.1, 2.0, 1.2, 1.4));
  };

  addBarrelAndCrateCluster(-14.5, 13.5);
  addBarrelAndCrateCluster(14.0, 13.8);
  addBarrelAndCrateCluster(-21.5, 6.2);
  addBarrelAndCrateCluster(21.5, 6.0);
  addBarrelAndCrateCluster(-9.5, 29.5);
  addBarrelAndCrateCluster(9.2, 29.0);

  // Schmiedeeiserne Straßenlaternen mit Glasgehäuse & warmem Lichtkern
  const addStreetLantern = (x: number, z: number) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.5, 8), ironMat);
    base.position.y = 0.25;
    base.castShadow = true;
    g.add(base);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.095, 3.65, 8), ironMat);
    pole.position.y = 2.05;
    pole.castShadow = true;
    g.add(pole);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.08), ironMat);
    arm.position.set(0.34, 3.74, 0);
    g.add(arm);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.3, 6), ironMat);
    cap.position.set(0.64, 3.68, 0);
    g.add(cap);

    const bulb = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 1), lanternGlowMat);
    bulb.position.set(0.64, 3.38, 0);
    g.add(bulb);
    lanternGlows.push(bulb);

    worldGroup.add(g);
    colliders.push(createBoxCollider(x, 1.8, z, 0.55, 3.6, 0.55));
  };

  const lanternCoords: [number, number][] = [
    [-12.5, -12.5],
    [12.5, -12.5],
    [-12.5, 12.5],
    [12.5, 12.5],
    [-25, -4.8],
    [-25, 4.8],
    [25, -4.8],
    [25, 4.8],
    [-5.8, 22],
    [5.8, 22],
    [-5.8, 33],
    [5.8, 33],
  ];
  for (const [lx, lz] of lanternCoords) addStreetLantern(lx, lz);

  // -------------------------------------------------------------------------
  // 5. SÜDLICHE STADTMAUER & OFFENES STADTTOR (z = 36)
  // -------------------------------------------------------------------------
  addSolidBox(-35, 4.5, 36, 54, 9, 2.8, castleMossyMat);
  addSolidBox(35, 4.5, 36, 54, 9, 2.8, castleMossyMat);
  addSolidBox(-62, 4.5, -1, 2.8, 9, 76, castleMossyMat);
  addSolidBox(62, 4.5, -1, 2.8, 9, 76, castleMossyMat);

  buildCastleTower(-8.8, 36, 2.9, 13.5);
  buildCastleTower(8.8, 36, 2.9, 13.5);
  addSolidBox(0, 8.8, 36, 14, 3.0, 3.4, castleWallMat, false);
  addBanner(-8.8, 10.5, 39.05, 1.4, 4.2);
  addBanner(8.8, 10.5, 39.05, 1.4, 4.2);

  // -------------------------------------------------------------------------
  // 6. LEBENDIGE NATUR: ORGANISCHE BÄUME, WINDGRAS, WILDBLUMEN, FELSEN & POLLEN
  // -------------------------------------------------------------------------
  const treeTrunkGeo = createSculptedProfileGeometry(
    [
      { y: 0, rx: 0.62, rz: 0.58 }, // Wurzelanlauf
      { y: 0.45, rx: 0.42, rz: 0.4 },
      { y: 1.6, rx: 0.34, rz: 0.33, ox: 0.05 },
      { y: 2.9, rx: 0.27, rz: 0.26, ox: -0.04 },
      { y: 3.8, rx: 0.18, rz: 0.18 },
    ],
    10
  );

  const addStylizedTree = (x: number, z: number, scale = 1.0, phase = 0) => {
    const tree = new THREE.Group();
    tree.position.set(x, 0, z);
    tree.scale.setScalar(scale);

    const trunk = new THREE.Mesh(treeTrunkGeo, darkTimberMat);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    tree.add(trunk);

    // Äste unter der Krone
    for (const [bx, bz, rz] of [
      [-0.45, 0.2, 0.55],
      [0.45, -0.2, -0.52],
    ] as [number, number, number][]) {
      const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.15, 1.6, 6), darkTimberMat);
      branch.position.set(bx, 3.1, bz);
      branch.rotation.z = rz;
      branch.castShadow = true;
      tree.add(branch);
    }

    // Mehrschichtige organische Baumkrone mit Farbverlauf (Tiefgrün -> Sattgrün -> Sonnenspitzen)
    const canopyGroup = new THREE.Group();
    canopyGroup.position.y = 3.6;
    tree.add(canopyGroup);

    const puffs: [number, number, number, number, THREE.Material][] = [
      [0, 0.2, 0, 2.05, foliageDeepMat],
      [-1.15, 0.55, 0.65, 1.55, foliageDeepMat],
      [1.15, 0.5, -0.55, 1.5, foliageDeepMat],
      [-0.6, 1.1, -0.8, 1.5, foliageMidMat],
      [0.75, 1.15, 0.72, 1.55, foliageMidMat],
      [0.0, 1.65, 0.0, 1.5, foliageMidMat],
      [-0.45, 2.15, 0.35, 1.12, foliageSunTipMat],
      [0.52, 2.25, -0.25, 1.05, foliageSunTipMat],
    ];
    for (const [cx, cy, cz, r, mat] of puffs) {
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), mat);
      puff.position.set(cx, cy, cz);
      puff.scale.set(1.16, 0.82, 1.12);
      puff.castShadow = true;
      puff.receiveShadow = true;
      canopyGroup.add(puff);
    }

    treeCanopies.push({ group: canopyGroup, phase, baseRotZ: 0 });
    worldGroup.add(tree);
    colliders.push(createBoxCollider(x, 1.8 * scale, z, 1.05 * scale, 3.6 * scale, 1.05 * scale));
  };

  const addBush = (x: number, z: number, scale = 1.0) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.scale.setScalar(scale);

    const b1 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.82, 1), foliageDeepMat);
    b1.position.set(0, 0.46, 0);
    b1.scale.set(1.28, 0.76, 1.14);
    b1.castShadow = true;
    g.add(b1);

    const b2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.58, 1), foliageMidMat);
    b2.position.set(0.52, 0.44, 0.28);
    b2.castShadow = true;
    g.add(b2);

    const b3 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), foliageSunTipMat);
    b3.position.set(-0.32, 0.72, 0.12);
    g.add(b3);

    worldGroup.add(g);
  };

  const addMossyRock = (x: number, z: number, scale = 1.0, rotY = 0) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    g.scale.setScalar(scale);

    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.15, 1), rockMat);
    rock.position.y = 0.55;
    rock.scale.set(1.32, 0.82, 1.08);
    rock.castShadow = true;
    rock.receiveShadow = true;
    g.add(rock);

    // Bemooste Oberseite des Felsens
    const moss = new THREE.Mesh(new THREE.SphereGeometry(0.95, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.42), mossCapMat);
    moss.position.set(0.05, 0.78, 0);
    moss.scale.set(1.22, 0.65, 1.0);
    g.add(moss);

    worldGroup.add(g);
    cameraObstacleMeshes.push(rock);
    colliders.push(createBoxCollider(x, 0.7 * scale, z, 2.2 * scale, 1.6 * scale, 2.0 * scale));
  };

  const treeCoords: [number, number, number][] = [
    [-16, -15, 0.95],
    [16, -15, 0.95],
    [-52, -18, 1.2],
    [52, -18, 1.15],
    [-52, 22, 1.25],
    [52, 22, 1.2],
    [-26, 44, 1.3],
    [-40, 48, 1.45],
    [-52, 58, 1.35],
    [-34, 68, 1.4],
    [-16, 74, 1.3],
    [25, 44, 1.25],
    [39, 49, 1.45],
    [52, 56, 1.35],
    [35, 69, 1.4],
    [18, 75, 1.25],
    [0, 77, 1.5],
    [-68, 44, 1.4],
    [68, 45, 1.4],
  ];
  treeCoords.forEach(([tx, tz, ts], i) => addStylizedTree(tx, tz, ts, i * 0.75));

  const bushCoords: [number, number, number][] = [
    [-14, 41, 1.1],
    [14, 41, 1.15],
    [-23, 52, 1.25],
    [24, 53, 1.2],
    [-28, 63, 1.3],
    [27, 64, 1.2],
    [-12, 69, 1.1],
    [11, 70, 1.15],
    [-31, -22, 1.0],
    [31, -22, 1.0],
  ];
  for (const [bx, bz, bs] of bushCoords) addBush(bx, bz, bs);

  const rockCoords: [number, number, number, number][] = [
    [-21, 46, 1.15, 0.4],
    [22, 47, 1.3, 1.2],
    [-31, 58, 1.5, 2.1],
    [30, 61, 1.4, 0.8],
    [-15, 72, 1.2, 1.7],
    [16, 72, 1.25, 2.5],
  ];
  for (const [rx, rz, rs, rr] of rockCoords) addMossyRock(rx, rz, rs, rr);

  // Offenes Ruinen- & Trainings-Kampfareal (z = 59)
  const arenaRing = new THREE.Mesh(new THREE.CylinderGeometry(16.5, 17.2, 0.14, 36), plazaStoneMat);
  arenaRing.position.set(0, 0.03, 59);
  arenaRing.receiveShadow = true;
  worldGroup.add(arenaRing);
  walkableMeshes.push(arenaRing);

  const addRuinColumn = (x: number, z: number, height: number, broken = false) => {
    const colBase = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.55, 1.5), ruinStoneMat);
    colBase.position.set(x, 0.28, z);
    colBase.castShadow = true;
    colBase.receiveShadow = true;
    worldGroup.add(colBase);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.54, height, 12), ruinStoneMat);
    shaft.position.set(x, 0.55 + height / 2, z);
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    worldGroup.add(shaft);

    if (!broken) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.45, 1.48), ruinStoneMat);
      cap.position.set(x, 0.55 + height + 0.2, z);
      cap.castShadow = true;
      worldGroup.add(cap);
    }

    cameraObstacleMeshes.push(shaft);
    colliders.push(createBoxCollider(x, height / 2, z, 1.5, height + 1, 1.5));
  };

  const ruinAngles = [0.35, 0.9, 1.5, 2.25, 2.85, 3.55, 4.2, 5.1, 5.75];
  ruinAngles.forEach((ang, idx) => {
    const rx = Math.cos(ang) * 16.2;
    const rz = 59 + Math.sin(ang) * 16.2;
    addRuinColumn(rx, rz, idx % 2 === 0 ? 5.6 : 3.2, idx % 2 === 1);
  });

  const archBeam = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.9, 1.4), ruinStoneMat);
  archBeam.position.set(0, 6.4, 74.5);
  archBeam.castShadow = true;
  worldGroup.add(archBeam);
  addRuinColumn(-2.6, 74.5, 5.4, false);
  addRuinColumn(2.6, 74.5, 5.4, false);

  // --- DICHTES, IM WIND WEHENDES INSTANCED-GRAS + WILDBLUMEN ---
  const isGrassAllowed = (gx: number, gz: number): boolean => {
    if (gx * gx + gz * gz < (plazaRadius + 1.0) * (plazaRadius + 1.0)) return false; // Steinplatz
    if (gz < -22) return false; // Burg & Terrasse
    if (Math.abs(gx) < 5.4 && gz > 15 && gz < 62) return false; // Südstraße & Erdpfad
    if (Math.abs(gz) < 4.9 && Math.abs(gx) < 56) return false; // Ost-/Weststraße
    if (Math.abs(gz - 36) < 2.6) return false; // Stadtmauer
    const distArena = Math.hypot(gx, gz - 59);
    if (distArena < 16.8) return false; // Ruinen-Kampfkreis
    for (const h of houseFootprints) {
      if (gx > h.minX && gx < h.maxX && gz > h.minZ && gz < h.maxZ) return false;
    }
    return true;
  };

  // Kreuz-Büschel aus 2 gekreuzten spitzen Grashalmen (sehr performant in 1 InstancedMesh!)
  const createGrassTuftGeo = (): THREE.BufferGeometry => {
    const positions = new Float32Array([
      // Halm 1
      -0.14, 0, 0,
      0.14, 0, 0,
      0.0, 0.56, 0.04,
      // Halm 2 (90° gedreht)
      0, 0, -0.14,
      0, 0, 0.14,
      -0.04, 0.52, 0.0,
      // Halm 3 (leicht schräg)
      -0.11, 0, -0.09,
      0.11, 0, 0.09,
      0.07, 0.44, -0.05,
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

  const windTimeUniform = { value: 0 };
  const grassBladeMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
  });
  grassBladeMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTimeUniform;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `
      #include <common>
      uniform float uWindTime;
      varying float vBladeHeight;
      `
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vBladeHeight = clamp(position.y / 0.56, 0.0, 1.0);
      vec3 worldInst = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      float wave = sin(uWindTime * 2.1 + worldInst.x * 0.24 + worldInst.z * 0.19) * 0.14
                 + cos(uWindTime * 3.4 + worldInst.z * 0.35) * 0.05;
      transformed.x += wave * vBladeHeight * vBladeHeight;
      transformed.z += wave * 0.55 * vBladeHeight * vBladeHeight;
      `
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `
      #include <common>
      varying float vBladeHeight;
      `
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec4 diffuseColor = vec4( diffuse, opacity );',
      `
      vec3 rootCol = vec3(0.24, 0.48, 0.20);
      vec3 tipCol  = vec3(0.56, 0.78, 0.30);
      vec4 diffuseColor = vec4( diffuse * mix(rootCol, tipCol, vBladeHeight), opacity );
      `
    );
  };

  const randGrass = seededRand(1337);
  const grassCount = 3800;
  const grassInst = new THREE.InstancedMesh(createGrassTuftGeo(), grassBladeMat, grassCount);
  grassInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  let placedGrass = 0;
  let attempts = 0;
  while (placedGrass < grassCount && attempts < grassCount * 6) {
    attempts++;
    const gx = (randGrass() - 0.5) * 144;
    const gz = -18 + randGrass() * 94;
    if (!isGrassAllowed(gx, gz)) continue;

    dummy.position.set(gx, 0, gz);
    dummy.rotation.set(0, randGrass() * Math.PI * 2, 0);
    const sc = 0.75 + randGrass() * 0.85;
    dummy.scale.set(sc, sc * (0.85 + randGrass() * 0.45), sc);
    dummy.updateMatrix();
    grassInst.setMatrixAt(placedGrass, dummy.matrix);

    tmpColor.setHSL(0.25 + (randGrass() - 0.5) * 0.05, 0.42, 0.88 + (randGrass() - 0.5) * 0.22);
    grassInst.setColorAt(placedGrass, tmpColor);
    placedGrass++;
  }
  grassInst.count = placedGrass;
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  worldGroup.add(grassInst);

  // Instanced Wildblumen auf den Wiesen
  const flowerCount = 380;
  const flowerGeo = new THREE.OctahedronGeometry(0.11, 0);
  const flowerMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const flowerInst = new THREE.InstancedMesh(flowerGeo, flowerMat, flowerCount);
  const flowerPalette = [0xfff6c2, 0xffd257, 0xd8ecff, 0xffb3a7, 0xf5d0fe];
  let placedFlowers = 0;
  attempts = 0;
  while (placedFlowers < flowerCount && attempts < flowerCount * 6) {
    attempts++;
    const fx = (randGrass() - 0.5) * 136;
    const fz = -16 + randGrass() * 90;
    if (!isGrassAllowed(fx, fz)) continue;
    dummy.position.set(fx, 0.28 + randGrass() * 0.16, fz);
    dummy.rotation.set(randGrass(), randGrass(), randGrass());
    dummy.scale.set(1, 0.55, 1);
    dummy.updateMatrix();
    flowerInst.setMatrixAt(placedFlowers, dummy.matrix);
    tmpColor.setHex(flowerPalette[Math.floor(randGrass() * flowerPalette.length)]);
    flowerInst.setColorAt(placedFlowers, tmpColor);
    placedFlowers++;
  }
  flowerInst.count = placedFlowers;
  flowerInst.instanceMatrix.needsUpdate = true;
  if (flowerInst.instanceColor) flowerInst.instanceColor.needsUpdate = true;
  worldGroup.add(flowerInst);

  // Schwebende Sonnenlicht-Staub- & Pollenpartikel
  const pollenCount = 220;
  const pollenPositions = new Float32Array(pollenCount * 3);
  const pollenBaseY = new Float32Array(pollenCount);
  const pollenPhase = new Float32Array(pollenCount);
  for (let i = 0; i < pollenCount; i++) {
    pollenPositions[i * 3] = (randGrass() - 0.5) * 110;
    pollenBaseY[i] = 0.8 + randGrass() * 8.5;
    pollenPositions[i * 3 + 1] = pollenBaseY[i];
    pollenPositions[i * 3 + 2] = -25 + randGrass() * 98;
    pollenPhase[i] = randGrass() * Math.PI * 2;
  }
  const pollenGeo = new THREE.BufferGeometry();
  pollenGeo.setAttribute('position', new THREE.BufferAttribute(pollenPositions, 3));
  const pollenMat = new THREE.PointsMaterial({
    color: 0xfff5cc,
    size: 0.18,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pollenPoints = new THREE.Points(pollenGeo, pollenMat);
  worldGroup.add(pollenPoints);

  // -------------------------------------------------------------------------
  // 7. ECHTE VROID STUDIO 3D-ANIME-NPCs (CC0 .vrm MIT MTOON, BLINKEN & SPRINGBONES)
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
    hatStyle?: 'quest_pointed' | 'crown' | 'circlet' | 'spear' | 'none';
    isQuestGiver?: boolean;
    patrolPoints?: [number, number][];
    dialogue: NPCDialogueLine[];
    questActiveDialogue?: NPCDialogueLine[];
    questCompleteDialogue?: NPCDialogueLine[];
    postQuestDialogue?: NPCDialogueLine[];
  }

  let questDiamondRef: THREE.Mesh | undefined;

  const buildNPC = (spec: NPCSpec): NPCData => {
    const group = new THREE.Group();
    group.position.set(spec.x, spec.y, spec.z);
    group.rotation.y = spec.yaw;

    let questDiamond: THREE.Mesh | undefined;
    if (spec.isQuestGiver) {
      questDiamond = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.22, 0),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(2.3, 1.85, 0.45) })
      );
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
      isQuestGiver: spec.isQuestGiver,
      questDiamond,
      patrolPoints: spec.patrolPoints?.map(([px, pz]) => new THREE.Vector3(px, spec.y, pz)),
      patrolIndex: 0,
      patrolWait: 0,
      walkSpeed: 1.8,
      dialogue: spec.dialogue,
      questActiveDialogue: spec.questActiveDialogue,
      questCompleteDialogue: spec.questCompleteDialogue,
      postQuestDialogue: spec.postQuestDialogue,
    };

    // Echtes CC0 VRoid-3D-Modell asynchron aus Cache laden (blockiert nicht den ersten Frame!)
    void loadVRMCharacterFromUrl(spec.vrmModel, {
      targetHeight: spec.targetHeight,
      clothingTintHex: spec.clothingTintHex,
    })
      .then((rig) => {
        if (!rig) return;
        group.add(rig.wrapper);

        // Dezente Rollen-Accessoires (Krone, Priesterinnen-Stab, Wachen-Speer) an echte VRM-Bones heften
        if (spec.hatStyle === 'crown') {
          const crownGeo = createSmoothedLoftGeometry(
            [
              { y: 0.145, rx: 0.11, rz: 0.115 },
              { y: 0.21, rx: 0.125, rz: 0.13 },
              { y: 0.25, rx: 0.132, rz: 0.138 },
            ],
            14,
            1,
            false,
            false
          );
          const crown = new THREE.Mesh(crownGeo, goldAccentMat);
          rig.attachToHead(crown);
        } else if (spec.hatStyle === 'circlet') {
          const staff = new THREE.Group();
          const staffGeo = createSmoothedLoftGeometry(
            [
              { y: -0.62, rx: 0.016, rz: 0.016 },
              { y: 0.24, rx: 0.019, rz: 0.019 },
              { y: 1.06, rx: 0.022, rz: 0.022 },
            ],
            10
          );
          staff.add(new THREE.Mesh(staffGeo, goldAccentMat));
          const orb = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.08, 0),
            new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 1.75, 0.85) })
          );
          orb.position.set(0, 1.14, 0);
          staff.add(orb);
          staff.position.set(0.04, 0, 0.02);
          rig.attachToRightHand(staff);
        } else if (spec.hatStyle === 'spear') {
          const spearGeo = createSmoothedLoftGeometry(
            [
              { y: -0.6, rx: 0.018, rz: 0.018 },
              { y: 0.55, rx: 0.02, rz: 0.02 },
              { y: 1.62, rx: 0.018, rz: 0.018 },
              { y: 1.72, rx: 0.044, rz: 0.014 },
              { y: 1.94, rx: 0.004, rz: 0.003 },
            ],
            10
          );
          const spear = new THREE.Mesh(spearGeo, darkTimberMat);
          spear.position.set(0.04, 0, 0.02);
          rig.attachToRightHand(spear);
        }

        npcData.animator = {
          update: (dt, elapsed, moveSpeedNormalized, headLookYaw = 0) => {
            rig.animator.update({
              dt,
              elapsed,
              moveSpeedNormalized,
              isGrounded: true,
              verticalVelocity: 0,
              actionState: moveSpeedNormalized > 0.06 ? 'run' : 'idle',
              attackProgress: 0,
              comboStep: 1,
              isShadowAiming: false,
              hasSwordInHand: spec.hatStyle === 'circlet' || spec.hatStyle === 'spear',
              headLookYaw,
            });
          },
        };
      })
      .catch((err) => {
        console.warn(`NPC VRM Ladefehler (${spec.id}):`, err);
      });

    return npcData;
  };

  // 1. Quest-Guide auf dem zentralen Platz
  npcs.push(
    buildNPC({
      id: 'quest_guide',
      name: 'Gildenführer Aldric',
      role: 'Quest-Guide',
      accentColor: '#f59e0b',
      x: 0,
      y: 0.12,
      z: -4.2,
      yaw: 0,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.78,
      clothingTintHex: 0xb83030,
      hatStyle: 'none',
      isQuestGiver: true,
      dialogue: [
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Willkommen in Sonnenfeste, junger Abenteurer! Schön, dass ein neuer Knappe endlich den Mut fasst.',
        },
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Vor dem südlichen Stadttor haben Plünderer die alten Ruinen besetzt und bedrohen unsere Händler.',
        },
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Man sagt, in dir schlummert eine seltene Schatten-Gabe ([SHIFT]). Besiegst du 5 Plünderer vor dem Stadttor für die Gilde?',
        },
      ],
      questActiveDialogue: [
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Die Plünderer lauern hinter dem Südtor bei den alten Ruinen-Säulen. Achte auf ihre Aushol-Bewegungen und nutze [SHIFT] im richtigen Moment!',
        },
      ],
      questCompleteDialogue: [
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Hervorragende Arbeit! Alle 5 Plünderer wurden vertrieben — für einen Anfänger kämpfst du bemerkenswert geschickt!',
        },
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Nimm den Segen der Gilde als Belohnung an. König Aurelius auf der Burgterrasse wird von deinen Taten erfahren!',
        },
      ],
      postQuestDialogue: [
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Die Straßen vor dem Südtor sind wieder ruhiger, doch in den Ruinen sammeln sich gelegentlich neue Gegner. Trainiere gerne weiter!',
        },
      ],
    })
  );

  // 2. König Aurelius auf der Burg-Terrasse
  npcs.push(
    buildNPC({
      id: 'king',
      name: 'König Aurelius',
      role: 'Herrscher von Sonnenfeste',
      accentColor: '#a855f7',
      x: 0,
      y: terraceY + 0.08,
      z: -29.2,
      yaw: 0,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.84,
      clothingTintHex: 0x5b21b6,
      hatStyle: 'crown',
      dialogue: [
        {
          speaker: 'König Aurelius',
          role: 'Herrscher von Sonnenfeste',
          text: 'Tritt näher, junger Knappe. Jeder große Ritter begann einst mit einem einfachen Eisenschwert und Mut im Herzen.',
        },
        {
          speaker: 'König Aurelius',
          role: 'Herrscher von Sonnenfeste',
          text: 'Sprich mit Gildenführer Aldric auf dem großen Platz und hilf uns, die Wiesen vor dem Südtor zu sichern!',
        },
      ],
    })
  );

  // 3. Hohepriesterin Selene auf der Burg-Terrasse
  npcs.push(
    buildNPC({
      id: 'priestess',
      name: 'Hohepriesterin Selene',
      role: 'Hüterin des Lichts',
      accentColor: '#f43f5e',
      x: 6.2,
      y: terraceY + 0.08,
      z: -27.4,
      yaw: -0.35,
      vrmModel: 'models/npc_priestess.vrm',
      targetHeight: 1.66,
      hatStyle: 'circlet',
      dialogue: [
        {
          speaker: 'Hohepriesterin Selene',
          role: 'Hüterin des Lichts',
          text: 'Möge das Licht deine Schritte leiten, junger Reisender. Ich spüre einen leisen Hauch von Schattenmagie in dir — nutze sie weise.',
        },
        {
          speaker: 'Hohepriesterin Selene',
          role: 'Hüterin des Lichts',
          text: 'Tipp: Wenn du mit [SHIFT] ausweichst und dich hinter einen Gegner teleportierst, trifft dein nächster Schwertschlag kritisch als Hinterhalt!',
        },
      ],
    })
  );

  // 4. Händlerin Mira am Marktstand
  npcs.push(
    buildNPC({
      id: 'merchant_mira',
      name: 'Händlerin Mira',
      role: 'Markthändlerin',
      accentColor: '#10b981',
      x: 15.6,
      y: 0.12,
      z: 6.0,
      yaw: -2.1,
      vrmModel: 'models/npc_female.vrm',
      targetHeight: 1.65,
      clothingTintHex: 0x16803d,
      dialogue: [
        {
          speaker: 'Händlerin Mira',
          role: 'Markthändlerin',
          text: 'Frische Äpfel, Heilkräuter und warmes Brot! Dein Reise-Outfit sieht aus, als hättest du schon einige Meilen hinter dir.',
        },
        {
          speaker: 'Händlerin Mira',
          role: 'Markthändlerin',
          text: 'Seit die Plünderer vor dem Südtor lagern, trauen sich keine Händler mehr über die Brücke. Pass draußen gut auf dich auf!',
        },
      ],
    })
  );

  // 5. Stadtwache Henrik am Südtor
  npcs.push(
    buildNPC({
      id: 'guard_henrik',
      name: 'Stadtwache Henrik',
      role: 'Torwache',
      accentColor: '#38bdf8',
      x: 5.8,
      y: 0.08,
      z: 32.0,
      yaw: -0.45,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.81,
      clothingTintHex: 0x1d4ed8,
      hatStyle: 'spear',
      dialogue: [
        {
          speaker: 'Stadtwache Henrik',
          role: 'Torwache',
          text: 'Halt dein Eisenschwert bereit, Junge! Direkt hinter dem Tor patrouillieren die Plünderer zwischen den alten Säulen.',
        },
        {
          speaker: 'Stadtwache Henrik',
          role: 'Torwache',
          text: 'Sie umkreisen dich, bevor sie weit ausholen — weiche rechtzeitig aus oder nutze [SHIFT], um hinter ihren Rücken zu schlüpfen!',
        },
      ],
    })
  );

  // 6. Patrouillierende Bürgerin Elena
  npcs.push(
    buildNPC({
      id: 'villager_elena',
      name: 'Bürgerin Elena',
      role: 'Stadtbewohnerin',
      accentColor: '#fb7185',
      x: 22,
      y: 0.08,
      z: 0.8,
      yaw: -Math.PI / 2,
      vrmModel: 'models/npc_priestess.vrm',
      targetHeight: 1.64,
      clothingTintHex: 0xe11d48,
      patrolPoints: [
        [36, 0.8],
        [14, 1.2],
        [10, -8.5],
        [24, -1.5],
      ],
      dialogue: [
        {
          speaker: 'Bürgerin Elena',
          role: 'Stadtbewohnerin',
          text: 'Ein herrlicher sonniger Tag in Sonnenfeste! Der Wind trägt sogar den Duft der Wiesen bis auf den Platz.',
        },
      ],
    })
  );

  // 7. Patrouillierender Handwerker Lukas
  npcs.push(
    buildNPC({
      id: 'villager_lukas',
      name: 'Handwerker Lukas',
      role: 'Zimmermann',
      accentColor: '#60a5fa',
      x: -22,
      y: 0.08,
      z: -0.8,
      yaw: Math.PI / 2,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.76,
      clothingTintHex: 0x0f766e,
      patrolPoints: [
        [-36, -0.8],
        [-14, -1.2],
        [-11, 8.8],
        [-24, 1.2],
      ],
      dialogue: [
        {
          speaker: 'Handwerker Lukas',
          role: 'Zimmermann',
          text: 'Schau dir die neuen Eichenbalken an den Fachwerkhäusern an — solide Handwerkskunst hält selbst Stürmen stand!',
        },
      ],
    })
  );

  // -------------------------------------------------------------------------
  // 8. GEGNER-SPAWNS IM KAMPFGEBIET VOR DEM STADTTOR
  // -------------------------------------------------------------------------
  const enemySpawns: EnemySpawnPoint[] = [
    { position: new THREE.Vector3(-8, 0, 47), patrolRadius: 5, name: 'Schatten-Plünderer' },
    { position: new THREE.Vector3(9, 0, 48), patrolRadius: 5, name: 'Schatten-Plünderer' },
    { position: new THREE.Vector3(-10, 0, 58), patrolRadius: 5.5, name: 'Schatten-Wächter' },
    { position: new THREE.Vector3(10, 0, 59), patrolRadius: 5.5, name: 'Schatten-Plünderer' },
    { position: new THREE.Vector3(0, 0, 67), patrolRadius: 4.5, name: 'Plünderer-Hauptmann' },
  ];

  const getGroundHeight = (x: number, z: number): number => {
    let h = 0;
    for (const zone of heightZones) {
      if (x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ) {
        h = Math.max(h, zone.getHeight(x, z));
      }
    }
    if (h === 0 && x * x + z * z <= plazaRadius * plazaRadius) h = 0.12;
    return h;
  };

  // Umwelt-Animation (Wind in Gras & Bäumen + schwebende Sonnen-Pollen)
  const updateEnvironment = (elapsedTime: number, _dt: number) => {
    windTimeUniform.value = elapsedTime;

    for (const tc of treeCanopies) {
      tc.group.rotation.z = tc.baseRotZ + Math.sin(elapsedTime * 1.45 + tc.phase) * 0.035;
      tc.group.rotation.x = Math.cos(elapsedTime * 1.15 + tc.phase) * 0.022;
    }

    const posAttr = pollenGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pollenCount; i++) {
      const ph = pollenPhase[i];
      posAttr.setY(i, pollenBaseY[i] + Math.sin(elapsedTime * 0.85 + ph) * 0.65);
    }
    posAttr.needsUpdate = true;
  };

  return {
    worldGroup,
    colliders,
    heightZones,
    walkableMeshes,
    cameraObstacleMeshes,
    npcs,
    enemySpawns,
    animatedObjects: {
      banners,
      lanternGlows,
      treeCanopies,
      questDiamond: questDiamondRef,
      updateEnvironment,
    },
    getGroundHeight,
  };
}
