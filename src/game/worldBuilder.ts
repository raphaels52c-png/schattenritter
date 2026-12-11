import * as THREE from 'three';
import { createAnimeToonMaterial, createOutlineMaterial, createWorldTextures, type PBRTextureBundle } from './animeShaders';
import {
  createSculptedProfileGeometry,
  createSmoothedLoftGeometry,
  loadVRMCharacterFromUrl,
} from './characterSystem';
import type {
  BannerRef,
  BoxCollider,
  EnemySpawnPoint,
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

function createSignTexture(title: string, subtitle: string, bgHex: string, icon: 'mug' | 'anvil' | 'bread' | 'sword'): THREE.CanvasTexture {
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

  // Kleines mittelalterliches Symbol oben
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
  } else {
    ctx.fillRect(124, 24, 8, 38);
    ctx.fillRect(110, 48, 36, 6);
  }

  ctx.fillStyle = '#fdf3d8';
  ctx.font = 'bold 26px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 128, 102);
  ctx.fillStyle = '#e5c687';
  ctx.font = '16px Georgia, serif';
  ctx.fillText(subtitle, 128, 128);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Erstellt die erweiterte, lebendige ~240x240 Burg-, Markt-, Fachwerkstadt-,
 * Schmiede-, Natur- & Ruinen-Welt mit:
 * - Freistehenden 3D-Bannern an Wandhaltern (0 Clipping, wehen nur nach außen!)
 * - Scharfen Architektur-Kantenkonturen, Zinnen, Strebepfeilern, Balkonen & Wirtshausschildern
 * - Belebtem Marktviertel mit Dorfbrunnen, 8 Ständen, Waffenständern, Karren, Säcken & Schmiede
 * - 16 individuellen VRoid-Anime-NPCs mit natürlichen Posen
 * - Mehrschichtigen organischen Bäumen, 6.200 Wind-Grasbüscheln, Wildblumen & gewundenen Pfaden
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
  const lanternGlows: THREE.Mesh[] = [];
  const treeCanopies: { group: THREE.Object3D; phase: number; baseRotZ: number }[] = [];

  const textures = createWorldTextures();

  // Gemeinsame scharfe Architektur-Kantenkontur (trennt Steine, Dächer & Balken klar voneinander!)
  const archEdgeMat = new THREE.LineBasicMaterial({
    color: 0x1a1722,
    transparent: true,
    opacity: 0.34,
  });
  const strongEdgeMat = new THREE.LineBasicMaterial({
    color: 0x14111a,
    transparent: true,
    opacity: 0.52,
  });
  const outlineMat = createOutlineMaterial(0x191520);

  const addEdgeContours = (mesh: THREE.Mesh, thresholdAngle = 24, strong = false) => {
    const edges = new THREE.EdgesGeometry(mesh.geometry, thresholdAngle);
    const lines = new THREE.LineSegments(edges, strong ? strongEdgeMat : archEdgeMat);
    lines.scale.setScalar(1.002);
    mesh.add(lines);
  };

  // Hochwertige Normal + Roughness Cel-Shading Materialien
  const grassMat = makeMatFromBundle(textures.grass, { normalScale: 0.65, roughness: 0.88, rimStrength: 0.14 });
  const earthPathMat = makeMatFromBundle(textures.earthPath, { normalScale: 0.82, roughness: 0.9, rimStrength: 0.14 });
  const plazaStoneMat = makeMatFromBundle(textures.stonePlaza, { normalScale: 0.9, roughness: 0.68, rimStrength: 0.18 });
  const cobbleRoadMat = makeMatFromBundle(textures.cobbleRoad, { normalScale: 0.96, roughness: 0.7, rimStrength: 0.16 });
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
  const plasterSageMat = makeMatFromBundle(textures.plasterCream, {
    color: 0xd9e1d2,
    normalScale: 0.6,
    roughness: 0.88,
    rimStrength: 0.22,
  });
  const roofTileMat = makeMatFromBundle(textures.roofTile, { normalScale: 1.15, roughness: 0.66, rimStrength: 0.3 });
  const roofSlateMat = makeMatFromBundle(textures.roofTile, {
    color: 0x5c6b82,
    normalScale: 1.1,
    roughness: 0.68,
    rimStrength: 0.28,
  });
  const ridgeTileMat = createAnimeToonMaterial({ color: 0x9b3727, roughness: 0.6, rimColor: 0xffe4b8, rimStrength: 0.34 });
  const woodMat = makeMatFromBundle(textures.wood, { normalScale: 0.9, roughness: 0.78, rimStrength: 0.24 });
  const darkTimberMat = makeMatFromBundle(textures.darkTimber, { normalScale: 0.95, roughness: 0.76, rimStrength: 0.26 });

  const redBannerMat = makeMatFromBundle(textures.cloth, {
    color: 0xb8242e,
    normalScale: 0.55,
    roughness: 0.86,
    rimColor: 0xffd699,
    rimStrength: 0.34,
  });
  const bannerBorderMat = createAnimeToonMaterial({
    color: 0x4b1218,
    roughness: 0.88,
    rimColor: 0xffd089,
    rimStrength: 0.26,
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

  const steelMat = createAnimeToonMaterial({
    color: 0x9ca5b5,
    roughness: 0.28,
    rimColor: 0xfff4d6,
    rimStrength: 0.52,
  });

  const burlapMat = makeMatFromBundle(textures.cloth, {
    color: 0xb89f78,
    normalScale: 0.7,
    roughness: 0.92,
    rimStrength: 0.18,
  });

  const windowGlowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.42, 1.08, 0.56),
  });

  const lanternGlowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.2, 1.55, 0.72),
  });

  const emberGlowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.45, 0.82, 0.22),
  });

  const waterMat = createAnimeToonMaterial({
    color: 0x3898c8,
    roughness: 0.16,
    rimColor: 0xe0f6ff,
    rimStrength: 0.56,
    transparent: true,
    opacity: 0.88,
  });

  const rockMat = makeMatFromBundle(textures.castleWall, {
    color: 0x8a9198,
    normalScale: 1.12,
    roughness: 0.85,
    rimColor: 0xdbeafe,
    rimStrength: 0.25,
  });

  const mossCapMat = createAnimeToonMaterial({
    color: 0x548b3c,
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

  // 4-stufige organische Baumkronen-Materialien (Schattenwald -> Sattgrün -> Frühlingsgrün -> Sonnenspitzen)
  const foliageShadowMat = createAnimeToonMaterial({
    color: 0x24562c,
    roughness: 0.88,
    rimColor: 0x84cc16,
    rimStrength: 0.18,
  });
  const foliageDeepMat = createAnimeToonMaterial({
    color: 0x357533,
    roughness: 0.85,
    rimColor: 0xa3e635,
    rimStrength: 0.24,
  });
  const foliageMidMat = createAnimeToonMaterial({
    color: 0x559d3c,
    roughness: 0.82,
    rimColor: 0xd9f99d,
    rimStrength: 0.32,
  });
  const foliageSunTipMat = createAnimeToonMaterial({
    color: 0x8ac449,
    roughness: 0.78,
    rimColor: 0xfef08a,
    rimStrength: 0.44,
  });

  // -------------------------------------------------------------------------
  // 1. WEITLÄUFIGES HAUPTGELÄNDE (~280x280) & BERGKULISSE
  // -------------------------------------------------------------------------
  const groundGeo = new THREE.PlaneGeometry(290, 290, 32, 32);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMesh = new THREE.Mesh(groundGeo, grassMat);
  groundMesh.receiveShadow = true;
  groundMesh.name = 'MainGround';
  worldGroup.add(groundMesh);
  walkableMeshes.push(groundMesh);
  cameraObstacleMeshes.push(groundMesh);

  // Sanfte grüne Hügel rund um den Horizont
  const hillMat = createAnimeToonMaterial({ color: 0x5a8a60, roughness: 0.9, rimColor: 0xd8f3dc, rimStrength: 0.16 });
  const hillCoords: [number, number, number, number][] = [
    [-130, -108, 42, 30],
    [-46, -135, 50, 38],
    [52, -130, 46, 34],
    [134, -98, 42, 28],
    [-142, 16, 40, 25],
    [142, 24, 42, 26],
    [-132, 125, 44, 26],
    [-25, 146, 52, 30],
    [45, 144, 48, 28],
    [134, 122, 44, 27],
  ];
  for (const [hx, hz, hr, hh] of hillCoords) {
    const hill = new THREE.Mesh(new THREE.ConeGeometry(hr, hh, 12), hillMat);
    hill.position.set(hx, hh * 0.42, hz);
    hill.scale.set(1.5, 1, 1.2);
    worldGroup.add(hill);
  }

  // -------------------------------------------------------------------------
  // 2. ZENTRALER STEINPLATZ, LEBENDIGER MARKTPLATZ & KOPFSTEINPFLASTER-GASSEN
  // -------------------------------------------------------------------------
  const plazaRadius = 17.2;
  const plazaBase = new THREE.Mesh(new THREE.CylinderGeometry(plazaRadius, plazaRadius + 0.7, 0.16, 56), plazaStoneMat);
  plazaBase.position.set(0, 0.04, 0);
  plazaBase.receiveShadow = true;
  worldGroup.add(plazaBase);
  walkableMeshes.push(plazaBase);

  const ringMat1 = createAnimeToonMaterial({ color: 0xe3dac6, roughness: 0.72, rimStrength: 0.14 });
  const ringMat2 = createAnimeToonMaterial({ color: 0x998e7e, roughness: 0.78, rimStrength: 0.14 });
  const ringRadii: [number, number, THREE.Material][] = [
    [16.2, 17.1, ringMat2],
    [11.4, 12.1, ringMat1],
    [6.1, 6.7, ringMat2],
    [2.5, 3.1, goldAccentMat],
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
    const ray = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 13.4), ringMat1);
    ray.rotation.x = -Math.PI / 2;
    ray.rotation.z = angle;
    ray.position.set(Math.sin(angle) * 9.3, 0.132, Math.cos(angle) * 9.3);
    ray.receiveShadow = true;
    worldGroup.add(ray);
  }

  // Gepflasterter großer Marktplatz vor dem Burgplatz (z = 14..42, x = -22..+22)
  const marketPlaza = new THREE.Mesh(new THREE.BoxGeometry(44, 0.13, 28), cobbleRoadMat);
  marketPlaza.position.set(0, 0.025, 27);
  marketPlaza.receiveShadow = true;
  worldGroup.add(marketPlaza);
  walkableMeshes.push(marketPlaza);

  // Eingelassene Ziersteine um den Dorfbrunnen (0, 26)
  const fountainPad = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.6, 0.14, 32), plazaStoneMat);
  fountainPad.position.set(0, 0.04, 26);
  fountainPad.receiveShadow = true;
  worldGroup.add(fountainPad);
  walkableMeshes.push(fountainPad);

  const addRoad = (cx: number, cz: number, w: number, l: number, mat: THREE.Material, curbs = true) => {
    const road = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, l), mat);
    road.position.set(cx, 0.025, cz);
    road.receiveShadow = true;
    worldGroup.add(road);
    walkableMeshes.push(road);

    if (curbs && mat === cobbleRoadMat) {
      if (l > w) {
        for (const sx of [-w / 2 - 0.16, w / 2 + 0.16]) {
          const curb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, l), castleTrimMat);
          curb.position.set(cx + sx, 0.06, cz);
          curb.receiveShadow = true;
          worldGroup.add(curb);
        }
      } else {
        for (const sz of [-l / 2 - 0.16, l / 2 + 0.16]) {
          const curb = new THREE.Mesh(new THREE.BoxGeometry(w, 0.18, 0.32), castleTrimMat);
          curb.position.set(cx, 0.06, cz + sz);
          curb.receiveShadow = true;
          worldGroup.add(curb);
        }
      }
    }
  };

  // Breite Hauptstraßen & verwinkelte Kopfsteinpflaster-Gassen durch die Stadt
  addRoad(0, 14, 10.2, 10, cobbleRoadMat, false); // Verbindung Burgplatz -> Marktplatz
  addRoad(0, 46, 10.0, 14, cobbleRoadMat, true); // Marktplatz -> Südtor (z = 52)
  addRoad(-41, 0, 50, 7.8, cobbleRoadMat, true); // Westliche Hauptstraße
  addRoad(41, 0, 50, 7.8, cobbleRoadMat, true); // Östliche Hauptstraße
  addRoad(-36, 26, 30, 6.2, cobbleRoadMat, true); // Westliche Marktgasse (Taverne)
  addRoad(36, 26, 30, 6.2, cobbleRoadMat, true); // Östliche Marktgasse (Schmiede)
  addRoad(-36, 13, 5.4, 24, cobbleRoadMat, false); // Quergasse West
  addRoad(36, 13, 5.4, 24, cobbleRoadMat, false); // Quergasse Ost

  // Unebene, gewundene Wald- & Wiesenwege vor dem Südtor (z = 53..102)
  const pathSegments: { x: number; z: number; w: number; l: number; rotY: number }[] = [
    { x: 0, z: 58, w: 6.8, l: 12, rotY: 0.04 },
    { x: -1.1, z: 68, w: 6.2, l: 12, rotY: -0.14 },
    { x: -0.4, z: 76, w: 6.4, l: 10, rotY: 0.12 },
    // Abzweig nach Westen in den Wald
    { x: -10.5, z: 62, w: 4.4, l: 14, rotY: 1.18 },
    { x: -23.5, z: 68, w: 4.0, l: 15, rotY: 1.05 },
    // Abzweig nach Osten in die Wiesen
    { x: 11.2, z: 63, w: 4.4, l: 14, rotY: -1.12 },
    { x: 24.0, z: 70, w: 4.0, l: 15, rotY: -0.96 },
  ];
  for (const seg of pathSegments) {
    const pMesh = new THREE.Mesh(new THREE.BoxGeometry(seg.w, 0.08, seg.l), earthPathMat);
    pMesh.position.set(seg.x, 0.015, seg.z);
    pMesh.rotation.y = seg.rotY;
    pMesh.receiveShadow = true;
    worldGroup.add(pMesh);
    walkableMeshes.push(pMesh);
  }

  // -------------------------------------------------------------------------
  // 2B. GROSSER STEINERNER DORFBRUNNEN IM ZENTRUM DES MARKTPLATZES (0, 0, 26)
  // -------------------------------------------------------------------------
  const fountainWaterStreams: THREE.Mesh[] = [];
  let fountainWaterSurface: THREE.Mesh | null = null;
  {
    const fx = 0;
    const fz = 26;
    const fg = new THREE.Group();
    fg.position.set(fx, 0.08, fz);

    // Gestufter achteckiger Steinsockel
    const stepBase = new THREE.Mesh(new THREE.CylinderGeometry(3.65, 3.9, 0.28, 8), castleTrimMat);
    stepBase.position.y = 0.14;
    stepBase.receiveShadow = true;
    stepBase.castShadow = true;
    addEdgeContours(stepBase, 25);
    fg.add(stepBase);

    // Äußeres Brunnenbecken mit bemoostem Mauerwerk & abgesetztem Steinrand
    const basinOuter = new THREE.Mesh(new THREE.CylinderGeometry(3.05, 3.25, 1.05, 8), castleMossyMat);
    basinOuter.position.y = 0.72;
    basinOuter.castShadow = true;
    basinOuter.receiveShadow = true;
    addEdgeContours(basinOuter, 25);
    fg.add(basinOuter);

    const basinRim = new THREE.Mesh(new THREE.TorusGeometry(2.92, 0.24, 8, 8), castleTrimMat);
    basinRim.rotation.x = Math.PI / 2;
    basinRim.rotation.z = Math.PI / 8;
    basinRim.position.y = 1.24;
    basinRim.castShadow = true;
    addEdgeContours(basinRim, 28);
    fg.add(basinRim);

    // 8 kleine steinerne Eck-Pfeiler am Beckenrand
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.42), castleTrimMat);
      post.position.set(Math.cos(ang) * 2.95, 1.38, Math.sin(ang) * 2.95);
      post.rotation.y = -ang;
      post.castShadow = true;
      addEdgeContours(post, 30);
      fg.add(post);
    }

    // Glitzernde Wasseroberfläche
    const waterSurf = new THREE.Mesh(new THREE.CylinderGeometry(2.74, 2.74, 0.08, 16), waterMat);
    waterSurf.position.y = 1.06;
    fg.add(waterSurf);
    fountainWaterSurface = waterSurf;

    // Zweistufige zentrale Brunnen-Säule mit Wasserspeiern & goldener Spitze
    const centerPillar = new THREE.Mesh(
      createSculptedProfileGeometry(
        [
          { y: 0.9, rx: 0.82, rz: 0.82 },
          { y: 1.45, rx: 0.62, rz: 0.62 },
          { y: 2.35, rx: 0.46, rz: 0.46 },
          { y: 2.55, rx: 1.18, rz: 1.18 },
          { y: 2.82, rx: 1.24, rz: 1.24 },
          { y: 2.95, rx: 0.42, rz: 0.42 },
          { y: 3.72, rx: 0.34, rz: 0.34 },
          { y: 3.92, rx: 0.52, rz: 0.52 },
          { y: 4.18, rx: 0.14, rz: 0.14 },
        ],
        10
      ),
      castleTrimMat
    );
    centerPillar.castShadow = true;
    centerPillar.receiveShadow = true;
    addEdgeContours(centerPillar, 28);
    fg.add(centerPillar);

    const upperWater = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 1.02, 0.06, 12), waterMat);
    upperWater.position.y = 2.82;
    fg.add(upperWater);

    const finialOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 1), goldAccentMat);
    finialOrb.position.y = 4.38;
    fg.add(finialOrb);

    // 4 bogenförmige Wasserstrahlen
    const jetMat = new THREE.MeshBasicMaterial({
      color: 0xd9f5ff,
      transparent: true,
      opacity: 0.72,
    });
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(ang) * 0.48, 3.65, Math.sin(ang) * 0.48),
        new THREE.Vector3(Math.cos(ang) * 1.15, 3.25, Math.sin(ang) * 1.15),
        new THREE.Vector3(Math.cos(ang) * 1.85, 2.2, Math.sin(ang) * 1.85),
        new THREE.Vector3(Math.cos(ang) * 2.1, 1.08, Math.sin(ang) * 2.1),
      ]);
      const jet = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.055, 6, false), jetMat);
      fg.add(jet);
      fountainWaterStreams.push(jet);
    }

    worldGroup.add(fg);
    cameraObstacleMeshes.push(basinOuter, centerPillar);
    colliders.push(createBoxCollider(fx, 1.6, fz, 6.8, 3.2, 6.8));
  }

  // -------------------------------------------------------------------------
  // 3. MONUMENTALES BURGTOR, ZINNEN, STREBEPFEILER, TÜRME & FREISTEHENDE 3D-BANNER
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
    addEdgeContours(step, 35);
    worldGroup.add(step);
    walkableMeshes.push(step);
  }

  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.2, 6.4), castleMossyMat);
    rail.position.set(side * (stairWidth / 2 + 0.45), 1.4, -20.5);
    rail.castShadow = true;
    rail.receiveShadow = true;
    addEdgeContours(rail, 26);
    worldGroup.add(rail);

    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.28, 6.65), castleTrimMat);
    cap.position.set(side * (stairWidth / 2 + 0.45), 2.58, -20.5);
    cap.castShadow = true;
    addEdgeContours(cap, 26);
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
  addEdgeContours(terraceMesh, 26);
  worldGroup.add(terraceMesh);
  walkableMeshes.push(terraceMesh);
  cameraObstacleMeshes.push(terraceMesh);

  const terraceFloor = new THREE.Mesh(new THREE.BoxGeometry(46.5, 0.14, 12.2), plazaStoneMat);
  terraceFloor.position.set(0, terraceY + 0.01, -29.8);
  terraceFloor.receiveShadow = true;
  worldGroup.add(terraceFloor);
  walkableMeshes.push(terraceFloor);

  const carpet = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.05, 10.4), redBannerMat);
  carpet.position.set(0, terraceY + 0.095, -28.8);
  carpet.receiveShadow = true;
  worldGroup.add(carpet);

  // Goldene Saumstreifen am königlichen Teppich
  for (const sx of [-1.72, 1.72]) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.055, 10.42), goldAccentMat);
    trim.position.set(sx, terraceY + 0.098, -28.8);
    worldGroup.add(trim);
  }

  heightZones.push({
    minX: -23.6,
    maxX: 23.6,
    minZ: -35.8,
    maxZ: -23.4,
    getHeight: () => terraceY + 0.08,
  });

  for (const side of [-1, 1]) {
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(17.5, 1.05, 0.85), castleTrimMat);
    parapet.position.set(side * 14.8, terraceY + 0.52, -23.6);
    parapet.castShadow = true;
    parapet.receiveShadow = true;
    addEdgeContours(parapet, 26);
    worldGroup.add(parapet);

    for (let px = 7; px <= 22; px += 5) {
      const pilaster = new THREE.Mesh(new THREE.BoxGeometry(1.22, terraceY + 1.4, 1.25), castleTrimMat);
      pilaster.position.set(side * px, (terraceY + 1.4) / 2, -23.5);
      pilaster.castShadow = true;
      addEdgeContours(pilaster, 26);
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
    registerCollider = true,
    withEdges = true
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    mesh.position.set(cx, cy, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (withEdges) addEdgeContours(mesh, 26);
    worldGroup.add(mesh);
    cameraObstacleMeshes.push(mesh);
    if (registerCollider) colliders.push(createBoxCollider(cx, cy, cz, sx, sy, sz));
    return mesh;
  };

  // Gestufter Strebepfeiler (Buttress) für klare mittelalterliche Burg-Architektur
  const addButtress = (x: number, wallFaceZ: number, height: number, normalZ: 1 | -1 = 1) => {
    const lowerH = height * 0.45;
    const midH = height * 0.35;
    const topH = height * 0.2;
    addSolidBox(x, lowerH / 2, wallFaceZ + normalZ * 0.65, 1.65, lowerH, 1.3, castleMossyMat, false);
    addSolidBox(x, lowerH + midH / 2, wallFaceZ + normalZ * 0.45, 1.38, midH, 0.92, castleTrimMat, false);
    addSolidBox(x, lowerH + midH + topH / 2, wallFaceZ + normalZ * 0.28, 1.12, topH, 0.56, castleTrimMat, false);
  };

  // Haupt-Torhaus mit Gesims, gestuften Strebepfeilern, Schießscharten & Zinnen
  addSolidBox(0, 9.5, -42, 34, 19, 12, castleWallMat);
  addSolidBox(0, 18.2, -35.65, 35.4, 0.95, 1.45, castleTrimMat, false);
  for (let i = -15; i <= 15; i += 3) {
    addSolidBox(i, 19.9, -36.2, 1.65, 1.9, 1.25, castleTrimMat, false);
  }
  for (const bx of [-13.2, -5.2, 5.2, 13.2]) {
    addButtress(bx, -36.0, 17.6, 1);
  }

  // Warm beleuchtete Burg-Bogenfenster im Obergeschoss des Torhauses
  for (const wx of [-9.2, 9.2]) {
    const wFrame = new THREE.Mesh(new THREE.BoxGeometry(1.75, 2.6, 0.4), castleTrimMat);
    wFrame.position.set(wx, 14.5, -35.9);
    addEdgeContours(wFrame, 28, true);
    worldGroup.add(wFrame);
    const wPane = new THREE.Mesh(new THREE.PlaneGeometry(1.22, 2.05), windowGlowMat);
    wPane.position.set(wx, 14.5, -35.68);
    worldGroup.add(wPane);
    const wBarV = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.1, 0.08), ironMat);
    wBarV.position.set(wx, 14.5, -35.65);
    worldGroup.add(wBarV);
    const wBarH = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.08, 0.08), ironMat);
    wBarH.position.set(wx, 14.5, -35.65);
    worldGroup.add(wBarH);
  }

  // Burgtor-Portal mit Eisen-Fallgatter
  const gatePortal = new THREE.Mesh(new THREE.BoxGeometry(7.2, 8.2, 0.8), new THREE.MeshBasicMaterial({ color: 0x14121d }));
  gatePortal.position.set(0, terraceY + 4.1, -35.85);
  worldGroup.add(gatePortal);

  for (let gx = -3.0; gx <= 3.0; gx += 1.0) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 8.0, 6), ironMat);
    bar.position.set(gx, terraceY + 4.0, -35.52);
    worldGroup.add(bar);
  }
  for (let gy = terraceY + 1.5; gy <= terraceY + 7.0; gy += 1.8) {
    const cross = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.14, 0.14), ironMat);
    cross.position.set(0, gy, -35.48);
    worldGroup.add(cross);
  }
  addSolidBox(0, terraceY + 8.65, -35.55, 9.5, 1.35, 1.75, castleTrimMat, false);

  // Hoher zentraler Bergfried mit Eck-Strebepfeilern, Zinnen & Ziegeldach
  addSolidBox(0, 16, -54, 18.4, 32, 14.4, castleWallMat);
  addSolidBox(0, 31.6, -46.8, 19.6, 1.1, 1.4, castleTrimMat, false);
  for (let kx = -8; kx <= 8; kx += 3.2) {
    addSolidBox(kx, 33.1, -46.8, 1.5, 1.7, 1.1, castleTrimMat, false);
  }
  const keepRoof = new THREE.Mesh(new THREE.ConeGeometry(14.2, 13.0, 4), roofTileMat);
  keepRoof.position.set(0, 39.2, -54);
  keepRoof.rotation.y = Math.PI / 4;
  keepRoof.castShadow = true;
  addEdgeContours(keepRoof, 24);
  worldGroup.add(keepRoof);

  const buildCastleTower = (tx: number, tz: number, radius: number, height: number) => {
    // Bemooster Steinsockel mit scharfer Kante
    const baseH = 3.4;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.12, radius * 1.24, baseH, 18), castleMossyMat);
    base.position.set(tx, baseH / 2, tz);
    base.castShadow = true;
    base.receiveShadow = true;
    addEdgeContours(base, 24);
    worldGroup.add(base);

    // Haupt-Turmschaft
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.06, height, 18), castleWallMat);
    tower.position.set(tx, height / 2, tz);
    tower.castShadow = true;
    tower.receiveShadow = true;
    addEdgeContours(tower, 28);
    worldGroup.add(tower);
    cameraObstacleMeshes.push(tower);
    colliders.push(createBoxCollider(tx, height / 2, tz, radius * 1.95, height, radius * 1.95));

    // Vorstehender steinerner Wehrgang-Kranz + umlaufende Zinnen!
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.2, radius * 1.08, 1.7, 18), castleTrimMat);
    crown.position.set(tx, height + 0.45, tz);
    crown.castShadow = true;
    addEdgeContours(crown, 24);
    worldGroup.add(crown);

    const merlonCount = 10;
    for (let m = 0; m < merlonCount; m++) {
      const ang = (m / merlonCount) * Math.PI * 2;
      const merlon = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.36, 1.15, 0.55), castleTrimMat);
      merlon.position.set(
        tx + Math.sin(ang) * (radius * 1.12),
        height + 1.8,
        tz + Math.cos(ang) * (radius * 1.12)
      );
      merlon.rotation.y = ang;
      merlon.castShadow = true;
      addEdgeContours(merlon, 30);
      worldGroup.add(merlon);
    }

    // Warm leuchtendes Turmfenster
    const tWin = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.65, 0.3), castleTrimMat);
    tWin.position.set(tx, height * 0.72, tz + radius * 1.01);
    worldGroup.add(tWin);
    const tPane = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 1.22), windowGlowMat);
    tPane.position.set(tx, height * 0.72, tz + radius * 1.01 + 0.17);
    worldGroup.add(tPane);

    const spire = new THREE.Mesh(new THREE.ConeGeometry(radius * 1.32, height * 0.44, 18), roofTileMat);
    spire.position.set(tx, height + 1.55 + height * 0.22, tz);
    spire.castShadow = true;
    addEdgeContours(spire, 28);
    worldGroup.add(spire);

    const finial = new THREE.Mesh(new THREE.ConeGeometry(0.3, 2.0, 6), goldAccentMat);
    finial.position.set(tx, height + 1.55 + height * 0.44 + 0.9, tz);
    worldGroup.add(finial);
  };

  buildCastleTower(-18.5, -36.5, 4.4, 22);
  buildCastleTower(18.5, -36.5, 4.4, 22);
  buildCastleTower(-38, -42, 3.8, 18);
  buildCastleTower(38, -42, 3.8, 18);

  // Nördliche Burgmauern links & rechts + Zinnen & Strebepfeiler
  addSolidBox(-41, 6.5, -38, 46, 13, 3.2, castleMossyMat);
  addSolidBox(41, 6.5, -38, 46, 13, 3.2, castleMossyMat);
  for (let x = -62; x <= -24; x += 4.2) {
    addSolidBox(x, 13.8, -36.9, 1.8, 1.6, 1.0, castleTrimMat, false);
    addSolidBox(-x, 13.8, -36.9, 1.8, 1.6, 1.0, castleTrimMat, false);
  }
  for (const bx of [-52, -32, 32, 52]) {
    addButtress(bx, -36.4, 11.5, 1);
  }

  // -------------------------------------------------------------------------
  // 3B. FREISTEHENDE 3D-BANNER AN HOLZSTANGEN & EISEN-WANDHALTERN (0 CLIPPING!)
  // -------------------------------------------------------------------------
  const addCastleBanner = (
    x: number,
    y: number,
    wallFaceZ: number,
    width: number,
    height: number,
    normalZ: 1 | -1 = 1
  ) => {
    // Mindestens +0.44m Abstand entlang der Wand-Normale (niemals in Steinwände oder Rundtürme!)
    const standoff = 0.46;
    const poleZ = wallFaceZ + normalZ * standoff;

    const mountGroup = new THREE.Group();
    mountGroup.position.set(x, y, 0);

    // 2 schmiedeeiserne Wandhalter mit Wandplatte & Strebe
    const bracketLen = standoff + 0.14;
    for (const side of [-1, 1]) {
      const bx = side * (width * 0.44);
      const wallPlate = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.56, 0.1), ironMat);
      wallPlate.position.set(bx, 0.04, wallFaceZ + normalZ * 0.03);
      mountGroup.add(wallPlate);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, bracketLen), ironMat);
      arm.position.set(bx, 0.08, wallFaceZ + normalZ * (bracketLen * 0.5 - 0.04));
      arm.castShadow = true;
      mountGroup.add(arm);

      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, bracketLen * 1.1), ironMat);
      brace.position.set(bx, -0.09, wallFaceZ + normalZ * (standoff * 0.48));
      brace.rotation.x = normalZ * 0.55;
      mountGroup.add(brace);
    }

    // Horizontale Holzstange mit goldenen/eisernen Endkappen
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, width + 0.72, 10), darkTimberMat);
    pole.rotation.z = Math.PI / 2;
    pole.position.set(0, 0.08, poleZ);
    pole.castShadow = true;
    addEdgeContours(pole, 35, true);
    mountGroup.add(pole);

    for (const side of [-1, 1]) {
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), goldAccentMat);
      finial.position.set(side * (width * 0.5 + 0.38), 0.08, poleZ);
      mountGroup.add(finial);
    }

    // Pivot exakt an der Holzstange -> schwingt NUR nach außen weg von der Wand!
    const clothPivot = new THREE.Group();
    clothPivot.position.set(0, 0.02, poleZ);
    mountGroup.add(clothPivot);

    // 3D-Stoffkörper mit echter Dicke (depth = 0.08) + Schwalbenschwanz-Spitze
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

    const clothGeo = new THREE.ExtrudeGeometry(shape, {
      depth: bannerDepth,
      bevelEnabled: false,
      curveSegments: 2,
    });
    clothGeo.translate(0, 0, -bannerDepth / 2);

    const clothMesh = new THREE.Mesh(clothGeo, redBannerMat);
    clothMesh.castShadow = true;
    clothMesh.receiveShadow = true;
    addEdgeContours(clothMesh, 25, true);

    // Feine dunkle Kontur (Outline) rund um das Banner für scharfe Lesbarkeit vor Stein
    const clothOut = new THREE.Mesh(clothGeo, outlineMat);
    clothOut.scale.set(1.035, 1.012, 1.18);
    clothMesh.add(clothOut);
    clothPivot.add(clothMesh);

    // Abgesetzter dunkler Stoffrand + Goldsaum an den Seiten & unten
    for (const side of [-1, 1]) {
      const darkTrim = new THREE.Mesh(new THREE.BoxGeometry(0.14, rectH, bannerDepth + 0.022), bannerBorderMat);
      darkTrim.position.set(side * (width / 2 - 0.07), -rectH / 2, 0);
      clothPivot.add(darkTrim);

      const goldLine = new THREE.Mesh(new THREE.BoxGeometry(0.065, rectH - 0.16, bannerDepth + 0.032), goldAccentMat);
      goldLine.position.set(side * (width / 2 - 0.19), -rectH / 2, 0);
      clothPivot.add(goldLine);
    }

    // Goldener Querbalken oben unter der Stange & 3D-Sonnenwappen auf der Vorderseite
    const topHem = new THREE.Mesh(new THREE.BoxGeometry(width + 0.02, 0.18, bannerDepth + 0.03), goldAccentMat);
    topHem.position.set(0, -0.09, 0);
    clothPivot.add(topHem);

    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(width * 0.25, 0), goldAccentMat);
    crest.scale.set(1, 1.32, 0.26);
    crest.position.set(0, -height * 0.36, normalZ * (bannerDepth * 0.5 + 0.04));
    clothPivot.add(crest);

    const crestRing = new THREE.Mesh(new THREE.TorusGeometry(width * 0.3, 0.045, 6, 12), goldAccentMat);
    crestRing.position.set(0, -height * 0.36, normalZ * (bannerDepth * 0.5 + 0.03));
    clothPivot.add(crestRing);

    // Anfangswinkel leicht nach außen weg von der Wand
    clothPivot.rotation.x = -normalZ * 0.08;

    worldGroup.add(mountGroup);
    banners.push({ mesh: clothPivot, normalZ, phase: banners.length * 1.37 });
  };

  // Torhaus-Banner (Wandvorderseite exakt bei z = -36.0 -> +0.46m nach vorn bei z = -35.54!)
  addCastleBanner(-9.0, 17.5, -36.0, 2.1, 6.8, 1);
  addCastleBanner(9.0, 17.5, -36.0, 2.1, 6.8, 1);
  // Burgturm-Banner (Türme z = -36.5, Radius 4.4..4.66 -> äußerste Steinkante bei z = -31.9 -> +0.46m davor!)
  addCastleBanner(-18.5, 17.8, -31.85, 1.85, 6.2, 1);
  addCastleBanner(18.5, 17.8, -31.85, 1.85, 6.2, 1);
  // Äußere Burgturm-Banner (z = -42, Radius 3.8..4.03 -> Steinkante bei z = -37.95)
  addCastleBanner(-38.0, 14.8, -37.95, 1.6, 5.2, 1);
  addCastleBanner(38.0, 14.8, -37.95, 1.6, 5.2, 1);

  // -------------------------------------------------------------------------
  // 4. MEHRSTÖCKIGE FACHWERKHÄUSER (VORKRAGENDE OBERGESCHOSSE, BALKONE, SCHILDER)
  // -------------------------------------------------------------------------
  const houseFootprints: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];

  interface HouseOptions {
    ochre?: boolean;
    sage?: boolean;
    slateRoof?: boolean;
    stories?: 2 | 3;
    hasBalcony?: boolean;
    sign?: { title: string; subtitle: string; bgHex: string; icon: 'mug' | 'anvil' | 'bread' | 'sword' };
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
    const { ochre = false, sage = false, slateRoof = false, stories = 2, hasBalcony = false, sign } = opts;
    const house = new THREE.Group();
    house.position.set(x, 0, z);
    house.rotation.y = rotY;

    const wallPlasterMat = sage ? plasterSageMat : ochre ? plasterOchreMat : plasterCreamMat;
    const activeRoofMat = slateRoof ? roofSlateMat : roofTileMat;

    // 1. Bemooster Steinsockel im Erdgeschoss + abgesetzte Sockelkante
    const baseH = stories === 3 ? h * 0.34 : h * 0.42;
    const baseMesh = new THREE.Mesh(new THREE.BoxGeometry(w, baseH, d), castleMossyMat);
    baseMesh.position.y = baseH / 2;
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    addEdgeContours(baseMesh, 26);
    house.add(baseMesh);

    const plinthLedge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.38, 0.38, d + 0.38), castleTrimMat);
    plinthLedge.position.y = 0.19;
    plinthLedge.receiveShadow = true;
    addEdgeContours(plinthLedge, 28);
    house.add(plinthLedge);

    // 2. Vorkragendes Obergeschoss (bei 3-stöckigen Häusern zweifach gestuft!)
    const upperW = w + 0.65;
    const upperD = d + 0.65;
    const upperH = h - baseH;
    const upperY = baseH + upperH / 2;

    const upperMesh = new THREE.Mesh(new THREE.BoxGeometry(upperW, upperH, upperD), wallPlasterMat);
    upperMesh.position.y = upperY;
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    addEdgeContours(upperMesh, 26);
    house.add(upperMesh);

    // 3. Vorstehende 3D-Fachwerkbalken & Konsolen
    const beamT = 0.24;
    const beamProtrude = 0.1;
    const horizYs = stories === 3 ? [baseH + 0.1, baseH + upperH * 0.5, h - 0.1] : [baseH + 0.1, h - 0.1];

    for (const by of horizYs) {
      const fBeam = new THREE.Mesh(new THREE.BoxGeometry(upperW + beamProtrude * 2, beamT, beamT), darkTimberMat);
      fBeam.position.set(0, by, upperD / 2 + beamProtrude * 0.35);
      fBeam.castShadow = true;
      addEdgeContours(fBeam, 35);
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

    // Vertikale Eckpfosten & Mittelständer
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

    // Diagonale Fachwerk-Streben
    for (const pz of [upperD / 2 + 0.04, -upperD / 2 - 0.04]) {
      for (const side of [-1, 1]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.16, upperH * 0.48, 0.14), darkTimberMat);
        strut.position.set(side * (upperW * 0.34), baseH + upperH * 0.32, pz);
        strut.rotation.z = side * 0.56;
        strut.castShadow = true;
        house.add(strut);
      }
    }

    // Kragsteine (Holzkonsolen) unter dem vorkragenden Obergeschoss
    for (let cx = -w * 0.42; cx <= w * 0.42 + 0.01; cx += w * 0.28) {
      const corbel = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.42, 0.48), darkTimberMat);
      corbel.position.set(cx, baseH - 0.2, d / 2 + 0.14);
      corbel.rotation.x = 0.25;
      house.add(corbel);
    }

    // Optionaler 3D-Holzbalkon am Obergeschoss!
    if (hasBalcony) {
      const balY = baseH + 0.08;
      const balW = Math.min(3.8, upperW * 0.46);
      const balD = 1.25;
      const balZ = upperD / 2 + balD / 2;

      const deck = new THREE.Mesh(new THREE.BoxGeometry(balW, 0.18, balD), darkTimberMat);
      deck.position.set(0, balY, balZ);
      deck.castShadow = true;
      addEdgeContours(deck, 30);
      house.add(deck);

      for (const bx of [-balW * 0.38, balW * 0.38]) {
        const brace = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.9, 0.18), darkTimberMat);
        brace.position.set(bx, balY - 0.42, upperD / 2 + 0.45);
        brace.rotation.x = 0.65;
        house.add(brace);
      }

      const railTop = new THREE.Mesh(new THREE.BoxGeometry(balW + 0.08, 0.12, 0.14), darkTimberMat);
      railTop.position.set(0, balY + 0.98, upperD / 2 + balD - 0.08);
      house.add(railTop);
      for (const sx of [-balW / 2 + 0.06, balW / 2 - 0.06]) {
        const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, balD), darkTimberMat);
        sideRail.position.set(sx, balY + 0.98, balZ);
        house.add(sideRail);
      }
      for (let bx = -balW / 2 + 0.12; bx <= balW / 2 - 0.1; bx += 0.42) {
        const baluster = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 0.08), woodMat);
        baluster.position.set(bx, balY + 0.5, upperD / 2 + balD - 0.08);
        house.add(baluster);
      }
    }

    // 4. Überstehendes Satteldach mit Firstziegeln, Giebeln & Schornstein
    const roofRise = Math.max(2.9, d * 0.44);
    const roofOverhangX = upperW + 1.45;
    const slopeHalfRun = upperD / 2 + 0.82;
    const slopeLen = Math.hypot(slopeHalfRun, roofRise);
    const slopeAngle = Math.atan2(roofRise, slopeHalfRun);

    const roofFront = new THREE.Mesh(new THREE.BoxGeometry(roofOverhangX, 0.26, slopeLen), activeRoofMat);
    roofFront.position.set(0, h + roofRise * 0.5 - 0.12, slopeHalfRun * 0.5);
    roofFront.rotation.x = slopeAngle;
    roofFront.castShadow = true;
    roofFront.receiveShadow = true;
    addEdgeContours(roofFront, 25);
    house.add(roofFront);

    const roofBack = new THREE.Mesh(new THREE.BoxGeometry(roofOverhangX, 0.26, slopeLen), activeRoofMat);
    roofBack.position.set(0, h + roofRise * 0.5 - 0.12, -slopeHalfRun * 0.5);
    roofBack.rotation.x = -slopeAngle;
    roofBack.castShadow = true;
    roofBack.receiveShadow = true;
    addEdgeContours(roofBack, 25);
    house.add(roofBack);

    // 3D-Firstziegel
    const ridgeCount = Math.max(6, Math.floor(roofOverhangX / 0.62));
    for (let ri = 0; ri < ridgeCount; ri++) {
      const rx = -roofOverhangX / 2 + 0.32 + (ri / (ridgeCount - 1)) * (roofOverhangX - 0.64);
      const rTile = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.2, 0.58, 8),
        slateRoof ? ironMat : ridgeTileMat
      );
      rTile.rotation.z = Math.PI / 2;
      rTile.position.set(rx, h + roofRise + 0.04, 0);
      rTile.castShadow = true;
      house.add(rTile);
    }

    // Giebelwände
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

    // Schornstein mit Steinkappe
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.7, 1.0), castleWallMat);
    chimney.position.set(w * 0.28, h + roofRise * 0.68, -d * 0.16);
    chimney.castShadow = true;
    addEdgeContours(chimney, 28);
    house.add(chimney);
    const chimCap = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.24, 1.24), castleTrimMat);
    chimCap.position.set(w * 0.28, h + roofRise * 0.68 + 1.4, -d * 0.16);
    addEdgeContours(chimCap, 28);
    house.add(chimCap);

    // 5. Holztür mit Eisenbeschlägen & Steinstufe
    const doorStep = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.24, 0.68), castleTrimMat);
    doorStep.position.set(0, 0.12, d / 2 + 0.26);
    addEdgeContours(doorStep, 30);
    house.add(doorStep);

    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.68, 2.5, 0.26), darkTimberMat);
    doorFrame.position.set(0, 1.26, d / 2 + 0.05);
    addEdgeContours(doorFrame, 30);
    house.add(doorFrame);

    const doorWood = new THREE.Mesh(new THREE.BoxGeometry(1.34, 2.26, 0.16), woodMat);
    doorWood.position.set(0, 1.2, d / 2 + 0.11);
    house.add(doorWood);

    for (const hy of [0.68, 1.78]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.09, 0.05), ironMat);
      hinge.position.set(-0.22, hy, d / 2 + 0.21);
      house.add(hinge);
    }
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.022, 6, 10), ironMat);
    handle.position.set(0.43, 1.14, d / 2 + 0.22);
    house.add(handle);

    // 6. Warm leuchtende 3D-Fenster mit Läden & Blumenkästen (auf allen Stockwerken!)
    const windowRows = stories === 3 ? [baseH + upperH * 0.26, baseH + upperH * 0.74] : [upperY + 0.12];
    for (const wy of windowRows) {
      for (const wx of [-upperW * 0.27, upperW * 0.27]) {
        const wz = upperD / 2 + 0.05;
        const winFrame = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.42, 0.22), darkTimberMat);
        winFrame.position.set(wx, wy, wz);
        addEdgeContours(winFrame, 30);
        house.add(winFrame);

        const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 1.1), windowGlowMat);
        pane.position.set(wx, wy, wz + 0.12);
        house.add(pane);

        const mullionV = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.14, 0.06), darkTimberMat);
        mullionV.position.set(wx, wy, wz + 0.13);
        house.add(mullionV);
        const mullionH = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.06, 0.06), darkTimberMat);
        mullionH.position.set(wx, wy, wz + 0.13);
        house.add(mullionH);

        for (const s of [-1, 1]) {
          const shutter = new THREE.Mesh(new THREE.BoxGeometry(0.44, 1.26, 0.08), woodMat);
          shutter.position.set(wx + s * 0.86, wy, wz + 0.07);
          shutter.rotation.y = -s * 0.24;
          house.add(shutter);
        }

        const sill = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.14, 0.36), darkTimberMat);
        sill.position.set(wx, wy - 0.74, wz + 0.14);
        house.add(sill);

        const flowers = new THREE.Mesh(
          new THREE.BoxGeometry(1.12, 0.24, 0.24),
          createAnimeToonMaterial({ color: sage ? 0xf43f5e : ochre ? 0xe11d48 : 0xeab308, rimStrength: 0.3 })
        );
        flowers.position.set(wx, wy - 0.56, wz + 0.18);
        house.add(flowers);
      }
    }

    // 7. Hängendes Wirtshaus- / Zunftschild am schmiedeeisernen Ausleger!
    if (sign) {
      const signGroup = new THREE.Group();
      signGroup.position.set(upperW * 0.42, baseH + 0.35, upperD / 2 + 0.05);
      const bracketArm = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 1.55), ironMat);
      bracketArm.position.set(0, 0, 0.75);
      signGroup.add(bracketArm);

      const signTex = createSignTexture(sign.title, sign.subtitle, sign.bgHex, sign.icon);
      const signMat = createAnimeToonMaterial({ map: signTex, roughness: 0.72, rimStrength: 0.22 });
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.92, 1.38), [
        signMat,
        signMat,
        darkTimberMat,
        darkTimberMat,
        darkTimberMat,
        darkTimberMat,
      ]);
      board.position.set(0, -0.58, 0.85);
      board.castShadow = true;
      addEdgeContours(board, 30, true);
      signGroup.add(board);
      house.add(signGroup);
    }

    worldGroup.add(house);
    cameraObstacleMeshes.push(baseMesh, upperMesh, roofFront, roofBack);

    const rotated90 = Math.abs(Math.sin(rotY)) > 0.7;
    const cw = rotated90 ? d + 0.8 : w + 0.8;
    const cd = rotated90 ? w + 0.8 : d + 0.8;
    colliders.push(createBoxCollider(x, h / 2, z, cw, h + 1.2, cd));
    houseFootprints.push({ minX: x - cw / 2 - 1.4, maxX: x + cw / 2 + 1.4, minZ: z - cd / 2 - 1.4, maxZ: z + cd / 2 + 1.4 });
  };

  // Westliches Stadtviertel & Taverne "Zum Goldenen Greif"
  buildHalfTimberHouse(-27, -11.5, 8.8, 7.2, 7.2, 0, { ochre: false, hasBalcony: true });
  buildHalfTimberHouse(-43, -12.0, 9.6, 7.8, 9.2, 0, { ochre: true, stories: 3, slateRoof: true });
  buildHalfTimberHouse(-56, -11.5, 8.6, 7.2, 7.0, 0, { sage: true });
  buildHalfTimberHouse(-27, 11.5, 9.4, 7.8, 8.8, Math.PI, {
    ochre: true,
    stories: 3,
    hasBalcony: true,
    sign: { title: 'GOLDENER GREIF', subtitle: 'Taverne & Rasthaus', bgHex: '#4f2419', icon: 'mug' },
  });
  buildHalfTimberHouse(-45, 12.2, 9.0, 7.4, 7.4, Math.PI, { sage: true, slateRoof: true });
  buildHalfTimberHouse(-57, 12.0, 8.2, 7.0, 6.8, Math.PI, { ochre: false });
  buildHalfTimberHouse(-28, 37.0, 9.0, 7.4, 8.6, Math.PI, {
    ochre: false,
    stories: 3,
    hasBalcony: true,
    sign: { title: 'STADTBÄCKEREI', subtitle: 'Frisches Brot', bgHex: '#5c3c1e', icon: 'bread' },
  });
  buildHalfTimberHouse(-44, 37.5, 8.8, 7.2, 7.0, Math.PI, { ochre: true });

  // Östliches Stadtviertel, Gildenhäuser & Markt-Flanke
  buildHalfTimberHouse(27, -11.5, 8.8, 7.2, 7.4, 0, { ochre: true, hasBalcony: true });
  buildHalfTimberHouse(43, -12.0, 9.6, 7.8, 9.4, 0, { sage: true, stories: 3, slateRoof: true });
  buildHalfTimberHouse(56, -11.5, 8.4, 7.2, 7.0, 0, { ochre: false });
  buildHalfTimberHouse(27.5, 11.5, 8.8, 7.2, 8.4, Math.PI, {
    sage: true,
    stories: 3,
    hasBalcony: true,
    sign: { title: 'EISEN & STAHL', subtitle: 'Waffenmeister', bgHex: '#2c3242', icon: 'sword' },
  });
  buildHalfTimberHouse(45, 12.2, 9.0, 7.4, 7.2, Math.PI, { ochre: true });
  buildHalfTimberHouse(57, 12.0, 8.2, 7.0, 6.8, Math.PI, { ochre: false, slateRoof: true });
  buildHalfTimberHouse(28, 37.5, 9.2, 7.4, 7.6, Math.PI, { ochre: true, hasBalcony: true });
  buildHalfTimberHouse(44, 37.5, 8.8, 7.2, 7.2, Math.PI, { sage: true });

  // -------------------------------------------------------------------------
  // 4B. SCHMIEDE MIT GLÜHENDER ESSE, AMBOSS, WAFFENSTÄNDER & FUNKEN (25, 0, 25)
  // -------------------------------------------------------------------------
  const forgeSparkPositions = new Float32Array(28 * 3);
  const forgeSparkPhase = new Float32Array(28);
  const forgeSparkGeo = new THREE.BufferGeometry();
  const forgeCenter = new THREE.Vector3(26.4, 1.45, 25.0);
  {
    const fx = 25.4;
    const fz = 25.0;
    const forge = new THREE.Group();
    forge.position.set(fx, 0, fz);

    // Gepflasterte Schmiede-Plattform
    const pad = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.16, 6.8), plazaStoneMat);
    pad.position.y = 0.08;
    pad.receiveShadow = true;
    forge.add(pad);

    // Offenes Fachwerk-Schutzdach auf 4 dicken Eichenpfosten
    for (const px of [-3.1, 3.1]) {
      for (const pz of [-2.9, 2.9]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.8, 0.28), darkTimberMat);
        post.position.set(px, 1.9, pz);
        post.castShadow = true;
        addEdgeContours(post, 30);
        forge.add(post);
      }
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.26, 7.4), roofSlateMat);
    roof.position.set(0, 4.05, 0);
    roof.rotation.z = -0.18;
    roof.castShadow = true;
    addEdgeContours(roof, 26);
    forge.add(roof);

    // Steinerne Esse mit glühender Kohle-Glut & hohem Kamin
    const hearth = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.35, 2.5), castleMossyMat);
    hearth.position.set(1.5, 0.72, 0);
    hearth.castShadow = true;
    hearth.receiveShadow = true;
    addEdgeContours(hearth, 26);
    forge.add(hearth);

    const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.55, 2.2, 4), castleWallMat);
    hood.rotation.y = Math.PI / 4;
    hood.position.set(1.5, 3.15, 0);
    hood.castShadow = true;
    addEdgeContours(hood, 26);
    forge.add(hood);

    const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.6, 1.1), castleWallMat);
    chimney.position.set(1.5, 5.4, 0);
    chimney.castShadow = true;
    addEdgeContours(chimney, 26);
    forge.add(chimney);

    // Glühende Kohlen (triggert dezenten Bloom!)
    const coalBed = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.26, 1.5), emberGlowMat);
    coalBed.position.set(1.18, 1.38, 0);
    forge.add(coalBed);

    // Schwerer Amboss auf massivem Eichenklotz (direkt vor Schmied Torben bei x=22.9, z=24.4!)
    const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.74, 12), darkTimberMat);
    stump.position.set(-1.35, 0.42, -0.4);
    stump.castShadow = true;
    forge.add(stump);

    const anvilBase = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.26, 0.82), ironMat);
    anvilBase.position.set(-1.35, 0.9, -0.4);
    anvilBase.castShadow = true;
    addEdgeContours(anvilBase, 26, true);
    forge.add(anvilBase);

    const anvilTop = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 1.05), steelMat);
    anvilTop.position.set(-1.35, 1.1, -0.4);
    anvilTop.castShadow = true;
    forge.add(anvilTop);

    const anvilHorn = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.46, 8), steelMat);
    anvilHorn.rotation.x = Math.PI / 2;
    anvilHorn.position.set(-1.35, 1.12, 0.32);
    forge.add(anvilHorn);

    // Abschreck-Wasserfass neben dem Amboss
    const quenchBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.38, 0.9, 12), woodMat);
    quenchBarrel.position.set(-1.2, 0.5, 1.55);
    quenchBarrel.castShadow = true;
    forge.add(quenchBarrel);
    const quenchWater = new THREE.Mesh(new THREE.CircleGeometry(0.37, 12), waterMat);
    quenchWater.rotation.x = -Math.PI / 2;
    quenchWater.position.set(-1.2, 0.88, 1.55);
    forge.add(quenchWater);

    // Hängendes Schmiede-Schild
    const forgeSignTex = createSignTexture('DORFSCHMIEDE', 'Torbens Esse', '#2a2220', 'anvil');
    const forgeSignMat = createAnimeToonMaterial({ map: forgeSignTex, roughness: 0.75 });
    const fBoard = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.82, 1.25), [
      forgeSignMat,
      forgeSignMat,
      darkTimberMat,
      darkTimberMat,
      darkTimberMat,
      darkTimberMat,
    ]);
    fBoard.position.set(-3.15, 2.95, 2.1);
    forge.add(fBoard);

    worldGroup.add(forge);
    cameraObstacleMeshes.push(hearth, hood, roof);
    colliders.push(createBoxCollider(fx + 1.5, 1.6, fz, 2.6, 3.2, 2.7));
    colliders.push(createBoxCollider(fx - 1.35, 0.7, fz - 0.4, 1.1, 1.4, 1.3));
    houseFootprints.push({ minX: fx - 4.2, maxX: fx + 4.2, minZ: fz - 4.0, maxZ: fz + 4.0 });

    // Schmiede-Funken über der Glut
    const rngSpark = seededRand(881);
    for (let i = 0; i < 28; i++) {
      forgeSparkPhase[i] = rngSpark() * 2.4;
      forgeSparkPositions[i * 3] = forgeCenter.x + (rngSpark() - 0.5) * 0.9;
      forgeSparkPositions[i * 3 + 1] = forgeCenter.y + rngSpark() * 1.8;
      forgeSparkPositions[i * 3 + 2] = forgeCenter.z + (rngSpark() - 0.5) * 0.9;
    }
    forgeSparkGeo.setAttribute('position', new THREE.BufferAttribute(forgeSparkPositions, 3));
    const sparkPoints = new THREE.Points(
      forgeSparkGeo,
      new THREE.PointsMaterial({
        color: new THREE.Color(2.5, 1.25, 0.35),
        size: 0.14,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    worldGroup.add(sparkPoints);
  }

  // -------------------------------------------------------------------------
  // 4C. BELEBTE MARKTSTÄNDE, WAFFENSTÄNDER, KARREN, SÄCKE, FÄSSER & KISTEN
  // -------------------------------------------------------------------------
  const buildMarketStall = (
    x: number,
    z: number,
    rotY: number,
    awningHex: number,
    goodsType: 'fruit' | 'bread' | 'potions' | 'weapons' = 'fruit'
  ) => {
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

    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.05, 1.55), woodMat);
    counter.position.set(0, 0.52, 0);
    counter.castShadow = true;
    counter.receiveShadow = true;
    addEdgeContours(counter, 28);
    stall.add(counter);

    const topBoard = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.12, 1.75), darkTimberMat);
    topBoard.position.set(0, 1.08, 0);
    addEdgeContours(topBoard, 28);
    stall.add(topBoard);

    for (const px of [-1.75, 1.75]) {
      for (const pz of [-0.68, 0.68]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.85, 0.15), darkTimberMat);
        post.position.set(px, 1.42, pz);
        post.castShadow = true;
        stall.add(post);
      }
    }

    // Bunte gestreifte Stoffmarkise mit 3D-Falten & vorderem Volant
    for (let s = 0; s < 5; s++) {
      const mat = s % 2 === 0 ? awningMat : creamClothMat;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.09, 2.45), mat);
      strip.position.set(-1.68 + s * 0.84, 2.84, 0.06);
      strip.rotation.x = 0.24;
      strip.castShadow = true;
      addEdgeContours(strip, 35);
      stall.add(strip);

      const valance = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.32, 0.07), mat);
      valance.position.set(-1.68 + s * 0.84, 2.42, 1.24);
      stall.add(valance);
    }

    // Waren je nach Stand-Typ
    if (goodsType === 'fruit') {
      const goodsColors = [0xd93832, 0xf59e0b, 0x4ca64c, 0x9333ea];
      for (let i = 0; i < 4; i++) {
        const bx = -1.32 + i * 0.88;
        const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.27, 0.3, 10), woodMat);
        basket.position.set(bx, 1.26, 0.08);
        stall.add(basket);
        for (let k = 0; k < 4; k++) {
          const fruit = new THREE.Mesh(
            new THREE.SphereGeometry(0.13, 8, 6),
            createAnimeToonMaterial({ color: goodsColors[i], roughness: 0.55 })
          );
          fruit.position.set(bx + Math.cos(k * 1.6) * 0.12, 1.42 + (k === 3 ? 0.09 : 0), 0.08 + Math.sin(k * 1.6) * 0.12);
          stall.add(fruit);
        }
      }
    } else if (goodsType === 'bread') {
      const loafMat = createAnimeToonMaterial({ color: 0xd99b4a, roughness: 0.82 });
      const cheeseMat = createAnimeToonMaterial({ color: 0xfacc15, roughness: 0.72 });
      for (let i = -1; i <= 1; i++) {
        const tray = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 0.85), woodMat);
        tray.position.set(i * 1.15, 1.18, 0.06);
        stall.add(tray);
        const loaf = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), i === 1 ? cheeseMat : loafMat);
        loaf.scale.set(1.2, 0.52, 0.85);
        loaf.position.set(i * 1.15, 1.32, 0.06);
        stall.add(loaf);
      }
    } else if (goodsType === 'potions') {
      const colors = [0xef4444, 0x3b82f6, 0x10b981, 0xa855f7, 0xf59e0b];
      for (let i = 0; i < 5; i++) {
        const bottle = new THREE.Mesh(
          new THREE.CylinderGeometry(0.1, 0.16, 0.34, 8),
          createAnimeToonMaterial({ color: colors[i], roughness: 0.25, rimStrength: 0.45 })
        );
        bottle.position.set(-1.35 + i * 0.68, 1.32, 0.12);
        stall.add(bottle);
      }
    } else {
      // Waffen & Schilde auf dem Verkaufstresen
      for (let i = -1; i <= 1; i++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 1.05), steelMat);
        blade.position.set(i * 0.72, 1.18, 0.05);
        blade.rotation.y = 0.15 * i;
        stall.add(blade);
        const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.05, 0.06), darkTimberMat);
        hilt.position.set(i * 0.72, 1.18, 0.48);
        stall.add(hilt);
      }
      const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.08, 12), ironMat);
      shield.rotation.x = 1.2;
      shield.position.set(1.38, 1.44, -0.2);
      stall.add(shield);
    }

    worldGroup.add(stall);
    cameraObstacleMeshes.push(counter);
    colliders.push(createBoxCollider(x, 1.2, z, 3.8, 2.6, 2.3));
  };

  // 8 lebendige Marktstände rund um den Dorfbrunnen & Platz
  buildMarketStall(-14.2, 21.8, Math.PI * 0.46, 0xc83737, 'fruit');
  buildMarketStall(-14.4, 30.8, Math.PI * 0.54, 0x7c3aed, 'potions');
  buildMarketStall(14.2, 21.8, -Math.PI * 0.46, 0xd97706, 'bread');
  buildMarketStall(14.4, 30.8, -Math.PI * 0.54, 0x2563eb, 'weapons');
  buildMarketStall(-17.8, 7.6, Math.PI * 0.74, 0x2e8b57, 'fruit');
  buildMarketStall(17.8, 7.6, -Math.PI * 0.74, 0xb91c1c, 'bread');
  buildMarketStall(-22.5, -5.0, Math.PI * 0.16, 0xd97706, 'potions');
  buildMarketStall(22.5, -5.0, -Math.PI * 0.16, 0x1d4ed8, 'weapons');

  // Waffenständer (Waffenständer beim Waffenhändler, an der Schmiede & am Südtor!)
  const addWeaponRack = (x: number, z: number, rotY: number) => {
    const rack = new THREE.Group();
    rack.position.set(x, 0, z);
    rack.rotation.y = rotY;

    for (const sx of [-0.95, 0.95]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.65, 0.55), darkTimberMat);
      leg.position.set(sx, 0.82, 0);
      leg.castShadow = true;
      rack.add(leg);
    }
    for (const ry of [0.35, 1.25]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.12, 0.14), darkTimberMat);
      bar.position.set(0, ry, 0);
      rack.add(bar);
    }
    // 4 Schwerter & Speere im Ständer
    for (let i = 0; i < 4; i++) {
      const wx = -0.66 + i * 0.44;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.028, 1.85, 6), i % 2 === 0 ? steelMat : woodMat);
      shaft.position.set(wx, 1.02, 0.05);
      shaft.rotation.x = -0.14;
      shaft.castShadow = true;
      rack.add(shaft);
      if (i % 2 === 1) {
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.34, 4), steelMat);
        tip.position.set(wx, 2.02, -0.09);
        rack.add(tip);
      } else {
        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.05), ironMat);
        guard.position.set(wx, 1.52, -0.02);
        rack.add(guard);
      }
    }
    worldGroup.add(rack);
    colliders.push(createBoxCollider(x, 0.9, z, 2.1, 1.8, 0.8));
  };

  addWeaponRack(16.6, 33.8, -Math.PI * 0.45);
  addWeaponRack(21.4, 28.4, Math.PI * 0.08);
  addWeaponRack(-10.5, 46.8, Math.PI * 0.12);
  addWeaponRack(10.5, 46.8, -Math.PI * 0.12);

  // Hölzerne Händler-Karren mit Speichenrädern & Säcken!
  const addMerchantCart = (x: number, z: number, rotY: number) => {
    const cart = new THREE.Group();
    cart.position.set(x, 0, z);
    cart.rotation.y = rotY;

    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.18, 2.85), woodMat);
    bed.position.y = 0.78;
    bed.castShadow = true;
    addEdgeContours(bed, 28);
    cart.add(bed);

    for (const sx of [-0.82, 0.82]) {
      const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.62, 2.85), woodMat);
      sideWall.position.set(sx, 1.16, 0);
      sideWall.castShadow = true;
      cart.add(sideWall);
    }
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.62, 0.1), woodMat);
    backWall.position.set(0, 1.16, -1.38);
    cart.add(backWall);

    // 2 Deichseln vorne
    for (const sx of [-0.52, 0.52]) {
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 1.65), darkTimberMat);
      shaft.position.set(sx, 0.64, 2.15);
      shaft.rotation.x = 0.22;
      cart.add(shaft);
    }

    // 2 große Holz-Speichenräder mit Eisenreifen
    for (const sx of [-1.02, 1.02]) {
      const wheel = new THREE.Group();
      wheel.position.set(sx, 0.72, -0.15);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.075, 8, 16), darkTimberMat);
      rim.rotation.y = Math.PI / 2;
      rim.castShadow = true;
      wheel.add(rim);
      for (let sp = 0; sp < 4; sp++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.24, 0.06), woodMat);
        spoke.rotation.x = (sp / 4) * Math.PI;
        wheel.add(spoke);
      }
      cart.add(wheel);
    }

    // Gestapelte Getreidesäcke & Kiste auf dem Karren
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.72, 0.76), woodMat);
    crate.position.set(-0.32, 1.22, -0.65);
    crate.castShadow = true;
    cart.add(crate);

    for (const [sx, sy, sz] of [
      [0.34, 1.12, -0.45],
      [0.12, 1.12, 0.42],
      [-0.22, 1.44, 0.12],
    ]) {
      const sack = new THREE.Mesh(new THREE.SphereGeometry(0.4, 10, 8), burlapMat);
      sack.scale.set(0.95, 0.72, 1.22);
      sack.position.set(sx, sy, sz);
      sack.castShadow = true;
      cart.add(sack);
    }

    worldGroup.add(cart);
    cameraObstacleMeshes.push(bed);
    colliders.push(createBoxCollider(x, 1.0, z, 2.3, 2.0, 3.2));
  };

  addMerchantCart(-16.8, 39.2, 0.38);
  addMerchantCart(18.5, 14.5, -0.82);
  addMerchantCart(-22.2, 26.8, 1.48);

  // Detaillierte Fässer, gestapelte Kisten & Getreidesäcke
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

  const addBarrelCrateSackCluster = (x: number, z: number, withStack = true) => {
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
    crate.position.set(x + 0.95, 0.46, z + 0.2);
    crate.rotation.y = 0.24;
    crate.castShadow = true;
    crate.receiveShadow = true;
    addEdgeContours(crate, 30);
    worldGroup.add(crate);

    if (withStack) {
      const topCrate = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.68, 0.68), darkTimberMat);
      topCrate.position.set(x + 0.92, 1.26, z + 0.18);
      topCrate.rotation.y = -0.35;
      topCrate.castShadow = true;
      addEdgeContours(topCrate, 30);
      worldGroup.add(topCrate);
    }

    // Praller Getreidesack daneben
    const sack = new THREE.Mesh(new THREE.SphereGeometry(0.38, 10, 8), burlapMat);
    sack.scale.set(0.95, 1.15, 0.88);
    sack.position.set(x - 0.68, 0.38, z + 0.42);
    sack.castShadow = true;
    worldGroup.add(sack);

    colliders.push(createBoxCollider(x + 0.25, 0.6, z + 0.15, 2.5, 1.5, 1.6));
  };

  addBarrelCrateSackCluster(-14.8, 14.5, true);
  addBarrelCrateSackCluster(14.5, 14.8, true);
  addBarrelCrateSackCluster(-18.8, 18.2, false);
  addBarrelCrateSackCluster(18.6, 36.2, true);
  addBarrelCrateSackCluster(-12.2, 42.5, true);
  addBarrelCrateSackCluster(12.0, 42.2, false);
  addBarrelCrateSackCluster(-31.5, 6.2, true);
  addBarrelCrateSackCluster(31.5, 6.0, false);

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
    [-12.2, -12.2],
    [12.2, -12.2],
    [-12.2, 12.2],
    [12.2, 12.2],
    [-24, -4.8],
    [-24, 4.8],
    [24, -4.8],
    [24, 4.8],
    [-46, -4.8],
    [46, -4.8],
    [-8.5, 20.0],
    [8.5, 20.0],
    [-8.5, 32.0],
    [8.5, 32.0],
    [-21, 22.0],
    [21, 20.0],
    [-6.2, 43.0],
    [6.2, 43.0],
    [-6.2, 56.5],
    [6.2, 56.5],
  ];
  for (const [lx, lz] of lanternCoords) addStreetLantern(lx, lz);

  // -------------------------------------------------------------------------
  // 5. ERWEITERTE STADTMAUER MIT ZINNEN & OFFENES SÜDTOR (z = 52)
  // -------------------------------------------------------------------------
  const southWallZ = 52;
  addSolidBox(-40, 4.6, southWallZ, 58, 9.2, 3.0, castleMossyMat);
  addSolidBox(40, 4.6, southWallZ, 58, 9.2, 3.0, castleMossyMat);
  addSolidBox(-68, 4.6, 7, 3.0, 9.2, 92, castleMossyMat);
  addSolidBox(68, 4.6, 7, 3.0, 9.2, 92, castleMossyMat);

  // Zinnen & Strebepfeiler an der südlichen Stadtmauer
  for (let mx = -65; mx <= -14; mx += 4.2) {
    addSolidBox(mx, 9.9, southWallZ + 1.0, 1.8, 1.5, 0.9, castleTrimMat, false);
    addSolidBox(-mx, 9.9, southWallZ + 1.0, 1.8, 1.5, 0.9, castleTrimMat, false);
  }
  for (const bx of [-54, -36, -20, 20, 36, 54]) {
    addButtress(bx, southWallZ + 1.5, 8.6, 1);
  }

  buildCastleTower(-9.4, southWallZ, 3.1, 14.5);
  buildCastleTower(9.4, southWallZ, 3.1, 14.5);
  buildCastleTower(-68, southWallZ, 3.6, 15.5);
  buildCastleTower(68, southWallZ, 3.6, 15.5);
  addSolidBox(0, 9.2, southWallZ, 15.2, 3.2, 3.6, castleWallMat, false);
  for (let gx = -5.5; gx <= 5.5; gx += 2.75) {
    addSolidBox(gx, 11.4, southWallZ + 1.2, 1.4, 1.4, 0.9, castleTrimMat, false);
  }

  // Südtor-Banner (Türme z = 52, Radius 3.1..3.29 -> Außenkante z = 55.29 / Innenkante z = 48.71)
  addCastleBanner(-9.4, 11.4, southWallZ + 3.3, 1.5, 4.6, 1);
  addCastleBanner(9.4, 11.4, southWallZ + 3.3, 1.5, 4.6, 1);
  addCastleBanner(-9.4, 11.4, southWallZ - 3.3, 1.5, 4.6, -1);
  addCastleBanner(9.4, 11.4, southWallZ - 3.3, 1.5, 4.6, -1);

  // -------------------------------------------------------------------------
  // 6. NATUR 10X BESSER: KNORRIGE MEHRSCHICHT-BÄUME, 6.200 WINDGRAS, WILDBLUMEN & POLLEN
  // -------------------------------------------------------------------------
  const gnarledTrunkGeo = createSculptedProfileGeometry(
    [
      { y: 0, rx: 0.78, rz: 0.72 }, // Breite Wurzelanläufe
      { y: 0.45, rx: 0.5, rz: 0.46, ox: 0.04 },
      { y: 1.45, rx: 0.38, rz: 0.36, ox: 0.1, oz: 0.04 },
      { y: 2.55, rx: 0.31, rz: 0.29, ox: -0.06, oz: -0.04 },
      { y: 3.65, rx: 0.24, rz: 0.23, ox: 0.05 },
      { y: 4.45, rx: 0.16, rz: 0.16 },
    ],
    10
  );

  // Organische flachgedrückte Laub-Kissen (KEINE simplen Kugeln!)
  const foliagePadGeo = new THREE.IcosahedronGeometry(1.0, 1);
  {
    const pos = foliagePadGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      // Organische Blattbüschel-Unregelmäßigkeit & flache Unterseite
      const wave = 1.0 + Math.sin(vx * 4.5 + vz * 3.8) * 0.13 + Math.cos(vy * 5.0) * 0.08;
      const flatY = vy < 0 ? vy * 0.52 : vy * 0.78;
      pos.setXYZ(i, vx * 1.24 * wave, flatY * wave, vz * 1.18 * wave);
    }
    foliagePadGeo.computeVertexNormals();
  }

  const addOrganicTree = (x: number, z: number, scale = 1.0, rotY = 0, phase = 0) => {
    const tree = new THREE.Group();
    tree.position.set(x, 0, z);
    tree.rotation.y = rotY;
    tree.scale.setScalar(scale);

    // Knorriger Hauptstamm + sichtbare Wurzeln
    const trunk = new THREE.Mesh(gnarledTrunkGeo, darkTimberMat);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    tree.add(trunk);

    for (let r = 0; r < 4; r++) {
      const ang = (r / 4) * Math.PI * 2 + 0.3;
      const root = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.22, 1.15, 6), darkTimberMat);
      root.position.set(Math.cos(ang) * 0.56, 0.26, Math.sin(ang) * 0.56);
      root.rotation.z = -Math.cos(ang) * 0.95;
      root.rotation.x = Math.sin(ang) * 0.95;
      tree.add(root);
    }

    // 4 ausladende knorrige Äste, die die geschichtete Krone tragen
    const branches: [number, number, number, number, number][] = [
      [-0.78, 3.25, 0.32, 0.22, 0.72],
      [0.82, 3.4, -0.28, -0.18, -0.68],
      [0.12, 3.55, 0.78, -0.68, -0.12],
      [-0.18, 3.45, -0.75, 0.65, 0.16],
    ];
    for (const [bx, by, bz, rx, rz] of branches) {
      const br = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.17, 2.0, 6), darkTimberMat);
      br.position.set(bx, by, bz);
      br.rotation.set(rx, 0, rz);
      br.castShadow = true;
      tree.add(br);
    }

    // Mehrschichtige organische Baumkrone (12 gestaffelte Laub-Kissen mit 4-Stufen-Sonnenverlauf!)
    const canopyGroup = new THREE.Group();
    canopyGroup.position.y = 3.95;
    tree.add(canopyGroup);

    const layers: [number, number, number, number, number, THREE.Material][] = [
      // Untere Schatten-Laubschicht (weit ausladend)
      [-1.55, 0.15, 0.75, 1.55, 0.85, foliageShadowMat],
      [1.52, 0.12, -0.68, 1.52, 0.82, foliageShadowMat],
      [0.18, 0.22, 1.48, 1.48, 0.84, foliageShadowMat],
      [-0.25, 0.18, -1.45, 1.45, 0.82, foliageShadowMat],
      // Mittlere volle Waldgrün-Schicht
      [0.0, 0.68, 0.0, 1.95, 0.92, foliageDeepMat],
      [-1.25, 0.95, -0.65, 1.42, 0.88, foliageDeepMat],
      [1.22, 1.02, 0.72, 1.46, 0.9, foliageDeepMat],
      // Obere sonnenbeschienene Schicht
      [-0.68, 1.62, 0.58, 1.38, 0.86, foliageMidMat],
      [0.74, 1.68, -0.45, 1.35, 0.88, foliageMidMat],
      [0.05, 2.08, 0.08, 1.42, 0.9, foliageMidMat],
      // Warme goldgrüne Sonnenspitzen ganz oben!
      [-0.45, 2.62, 0.26, 0.96, 0.78, foliageSunTipMat],
      [0.52, 2.7, -0.18, 0.92, 0.76, foliageSunTipMat],
    ];

    for (const [cx, cy, cz, sx, sy, mat] of layers) {
      const pad = new THREE.Mesh(foliagePadGeo, mat);
      pad.position.set(cx, cy, cz);
      pad.scale.set(sx, sy, sx * 0.95);
      pad.rotation.y = cx * 1.1 + cz * 0.7;
      pad.castShadow = true;
      pad.receiveShadow = true;
      canopyGroup.add(pad);
    }

    treeCanopies.push({ group: canopyGroup, phase, baseRotZ: 0 });
    worldGroup.add(tree);
    colliders.push(createBoxCollider(x, 1.9 * scale, z, 1.15 * scale, 3.8 * scale, 1.15 * scale));
  };

  const addBush = (x: number, z: number, scale = 1.0) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.scale.setScalar(scale);

    const b1 = new THREE.Mesh(foliagePadGeo, foliageShadowMat);
    b1.position.set(0, 0.42, 0);
    b1.scale.set(0.95, 0.72, 0.92);
    b1.castShadow = true;
    g.add(b1);

    const b2 = new THREE.Mesh(foliagePadGeo, foliageMidMat);
    b2.position.set(0.55, 0.46, 0.32);
    b2.scale.set(0.68, 0.62, 0.65);
    b2.castShadow = true;
    g.add(b2);

    const b3 = new THREE.Mesh(foliagePadGeo, foliageSunTipMat);
    b3.position.set(-0.34, 0.72, 0.14);
    b3.scale.set(0.5, 0.48, 0.5);
    g.add(b3);

    worldGroup.add(g);
  };

  const addMossyRock = (x: number, z: number, scale = 1.0, rotY = 0) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    g.scale.setScalar(scale);

    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.18, 1), rockMat);
    rock.position.y = 0.56;
    rock.scale.set(1.36, 0.8, 1.1);
    rock.castShadow = true;
    rock.receiveShadow = true;
    addEdgeContours(rock, 32);
    g.add(rock);

    const moss = new THREE.Mesh(new THREE.SphereGeometry(0.98, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.42), mossCapMat);
    moss.position.set(0.05, 0.78, 0);
    moss.scale.set(1.24, 0.64, 1.02);
    g.add(moss);

    worldGroup.add(g);
    cameraObstacleMeshes.push(rock);
    colliders.push(createBoxCollider(x, 0.7 * scale, z, 2.2 * scale, 1.6 * scale, 2.0 * scale));
  };

  // Reiche Baumbestände in der Stadt, an den Mauern und im weitläufigen südlichen Wald-Umland!
  const treeCoords: [number, number, number][] = [
    // Stadt & Burg-Rand
    [-16.5, -15.5, 0.92],
    [16.5, -15.5, 0.92],
    [-55, -24, 1.25],
    [55, -24, 1.2],
    [-60, 26, 1.22],
    [60, 26, 1.18],
    [-56, 44, 1.15],
    [56, 44, 1.15],
    // Weitläufiges Umland vor dem Südtor (z = 58..105)
    [-24, 60, 1.32],
    [-38, 63, 1.48],
    [-54, 68, 1.38],
    [-72, 62, 1.45],
    [-34, 78, 1.42],
    [-50, 84, 1.5],
    [-22, 95, 1.35],
    [-38, 98, 1.45],
    [24, 60, 1.28],
    [38, 64, 1.46],
    [54, 67, 1.36],
    [72, 63, 1.44],
    [34, 79, 1.4],
    [52, 86, 1.52],
    [22, 96, 1.32],
    [40, 99, 1.42],
    [0, 102, 1.55],
    [-12, 104, 1.35],
    [13, 104, 1.38],
    // Äußere Wiesen-Haine links & rechts der Stadt
    [-82, 12, 1.4],
    [-88, 36, 1.5],
    [-82, -16, 1.35],
    [82, 14, 1.42],
    [88, 38, 1.48],
    [82, -14, 1.38],
  ];
  treeCoords.forEach(([tx, tz, ts], i) => addOrganicTree(tx, tz, ts, i * 1.1, i * 0.72));

  const bushCoords: [number, number, number][] = [
    [-14, 57, 1.15],
    [14, 57, 1.18],
    [-21, 67, 1.3],
    [22, 68, 1.25],
    [-29, 75, 1.35],
    [29, 76, 1.28],
    [-26, 88, 1.22],
    [26, 88, 1.25],
    [-14, 98, 1.2],
    [14, 98, 1.18],
    [-33, -23, 1.05],
    [33, -23, 1.05],
    [-61, 38, 1.1],
    [61, 38, 1.1],
  ];
  for (const [bx, bz, bs] of bushCoords) addBush(bx, bz, bs);

  const rockCoords: [number, number, number, number][] = [
    [-19, 61, 1.2, 0.4],
    [20, 62, 1.35, 1.2],
    [-33, 72, 1.55, 2.1],
    [32, 74, 1.45, 0.8],
    [-24, 91, 1.3, 1.7],
    [24, 92, 1.35, 2.5],
    [-46, 76, 1.6, 0.9],
    [48, 77, 1.5, 1.9],
    [-76, 48, 1.6, 2.4],
    [76, 48, 1.55, 0.5],
  ];
  for (const [rx, rz, rs, rr] of rockCoords) addMossyRock(rx, rz, rs, rr);

  // Offenes Ruinen- & Trainings-Kampfareal (z = 82, weiter südlich in der großen Map!)
  const arenaZ = 82;
  const arenaRing = new THREE.Mesh(new THREE.CylinderGeometry(17.5, 18.2, 0.14, 36), plazaStoneMat);
  arenaRing.position.set(0, 0.03, arenaZ);
  arenaRing.receiveShadow = true;
  worldGroup.add(arenaRing);
  walkableMeshes.push(arenaRing);

  const addRuinColumn = (x: number, z: number, height: number, broken = false) => {
    const colBase = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.56, 1.55), ruinStoneMat);
    colBase.position.set(x, 0.28, z);
    colBase.castShadow = true;
    colBase.receiveShadow = true;
    addEdgeContours(colBase, 28);
    worldGroup.add(colBase);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.55, height, 12), ruinStoneMat);
    shaft.position.set(x, 0.56 + height / 2, z);
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    addEdgeContours(shaft, 30);
    worldGroup.add(shaft);

    if (!broken) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.46, 1.52), ruinStoneMat);
      cap.position.set(x, 0.56 + height + 0.2, z);
      cap.castShadow = true;
      addEdgeContours(cap, 28);
      worldGroup.add(cap);
    }

    cameraObstacleMeshes.push(shaft);
    colliders.push(createBoxCollider(x, height / 2, z, 1.55, height + 1, 1.55));
  };

  const ruinAngles = [0.35, 0.9, 1.5, 2.25, 2.85, 3.55, 4.2, 5.1, 5.75];
  ruinAngles.forEach((ang, idx) => {
    const rx = Math.cos(ang) * 17.2;
    const rz = arenaZ + Math.sin(ang) * 17.2;
    addRuinColumn(rx, rz, idx % 2 === 0 ? 5.8 : 3.3, idx % 2 === 1);
  });

  const archBeam = new THREE.Mesh(new THREE.BoxGeometry(7.0, 0.95, 1.45), ruinStoneMat);
  archBeam.position.set(0, 6.5, arenaZ + 16.5);
  archBeam.castShadow = true;
  addEdgeContours(archBeam, 28);
  worldGroup.add(archBeam);
  addRuinColumn(-2.7, arenaZ + 16.5, 5.5, false);
  addRuinColumn(2.7, arenaZ + 16.5, 5.5, false);

  // --- DICHTES, IM WIND WEHENDES INSTANCED-GRAS (6.200 BÜSCHEL) + 640 WILDBLUMEN ---
  const isGrassAllowed = (gx: number, gz: number): boolean => {
    if (gx * gx + gz * gz < (plazaRadius + 1.2) * (plazaRadius + 1.2)) return false; // Burgplatz
    if (gz < -22) return false; // Burg & Terrasse
    if (Math.abs(gx) < 23.5 && gz > 12 && gz < 42.5) return false; // Gepflasterter Marktplatz
    if (Math.abs(gx) < 6.0 && gz > 10 && gz < 82) return false; // Südstraße & Hauptpfad
    if (Math.abs(gz) < 5.0 && Math.abs(gx) < 66) return false; // Ost-/Weststraße
    if (Math.abs(gz - 26) < 4.2 && Math.abs(gx) < 52) return false; // Marktgassen
    if (Math.abs(gz - southWallZ) < 2.8 && Math.abs(gx) < 70) return false; // Südmauer
    const distArena = Math.hypot(gx, gz - arenaZ);
    if (distArena < 18.0) return false; // Ruinen-Arena
    for (const h of houseFootprints) {
      if (gx > h.minX && gx < h.maxX && gz > h.minZ && gz < h.maxZ) return false;
    }
    return true;
  };

  // Gekrümmtes 4-Halm-Grasbüschel (üppig & ultra-performant in 1 Draw-Call!)
  const createGrassTuftGeo = (): THREE.BufferGeometry => {
    const positions = new Float32Array([
      -0.16, 0, 0.0, 0.16, 0, 0.0, 0.04, 0.62, 0.08,
      0.0, 0, -0.16, 0.0, 0, 0.16, -0.07, 0.56, -0.03,
      -0.12, 0, -0.12, 0.12, 0, 0.12, 0.09, 0.48, -0.07,
      -0.11, 0, 0.12, 0.11, 0, -0.12, -0.06, 0.44, 0.09,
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
      vBladeHeight = clamp(position.y / 0.62, 0.0, 1.0);
      vec3 worldInst = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      float wave = sin(uWindTime * 2.15 + worldInst.x * 0.22 + worldInst.z * 0.17) * 0.16
                 + cos(uWindTime * 3.5 + worldInst.z * 0.34) * 0.055;
      transformed.x += wave * vBladeHeight * vBladeHeight;
      transformed.z += wave * 0.58 * vBladeHeight * vBladeHeight;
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
      vec3 rootCol = vec3(0.22, 0.46, 0.19);
      vec3 tipCol  = vec3(0.58, 0.81, 0.31);
      vec4 diffuseColor = vec4( diffuse * mix(rootCol, tipCol, vBladeHeight), opacity );
      `
    );
  };

  const randGrass = seededRand(1337);
  const grassCount = 6200;
  const grassInst = new THREE.InstancedMesh(createGrassTuftGeo(), grassBladeMat, grassCount);
  grassInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  let placedGrass = 0;
  let attempts = 0;
  while (placedGrass < grassCount && attempts < grassCount * 7) {
    attempts++;
    const gx = (randGrass() - 0.5) * 204;
    const gz = -20 + randGrass() * 126;
    if (!isGrassAllowed(gx, gz)) continue;

    dummy.position.set(gx, 0, gz);
    dummy.rotation.set(0, randGrass() * Math.PI * 2, 0);
    const sc = 0.72 + randGrass() * 0.9;
    dummy.scale.set(sc, sc * (0.85 + randGrass() * 0.48), sc);
    dummy.updateMatrix();
    grassInst.setMatrixAt(placedGrass, dummy.matrix);

    tmpColor.setHSL(0.25 + (randGrass() - 0.5) * 0.055, 0.44, 0.88 + (randGrass() - 0.5) * 0.22);
    grassInst.setColorAt(placedGrass, tmpColor);
    placedGrass++;
  }
  grassInst.count = placedGrass;
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  worldGroup.add(grassInst);

  // Bunte geclusterte Wildblumen auf den Wiesen & an den Pfaden
  const flowerCount = 640;
  const flowerGeo = new THREE.OctahedronGeometry(0.125, 0);
  const flowerMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const flowerInst = new THREE.InstancedMesh(flowerGeo, flowerMat, flowerCount);
  const flowerPalette = [0xfff5b8, 0xffd24c, 0xc9e8ff, 0xff8a7a, 0xf0abfc, 0xfef08a];
  let placedFlowers = 0;
  attempts = 0;
  while (placedFlowers < flowerCount && attempts < flowerCount * 7) {
    attempts++;
    const cx = (randGrass() - 0.5) * 190;
    const cz = -16 + randGrass() * 120;
    if (!isGrassAllowed(cx, cz)) continue;
    const colHex = flowerPalette[Math.floor(randGrass() * flowerPalette.length)];
    const clusterSize = 1 + Math.floor(randGrass() * 4);
    for (let k = 0; k < clusterSize && placedFlowers < flowerCount; k++) {
      const fx = cx + (randGrass() - 0.5) * 1.4;
      const fz = cz + (randGrass() - 0.5) * 1.4;
      dummy.position.set(fx, 0.26 + randGrass() * 0.18, fz);
      dummy.rotation.set(randGrass(), randGrass(), randGrass());
      const fsc = 0.85 + randGrass() * 0.55;
      dummy.scale.set(fsc, fsc * 0.52, fsc);
      dummy.updateMatrix();
      flowerInst.setMatrixAt(placedFlowers, dummy.matrix);
      tmpColor.setHex(colHex);
      flowerInst.setColorAt(placedFlowers, tmpColor);
      placedFlowers++;
    }
  }
  flowerInst.count = placedFlowers;
  flowerInst.instanceMatrix.needsUpdate = true;
  if (flowerInst.instanceColor) flowerInst.instanceColor.needsUpdate = true;
  worldGroup.add(flowerInst);

  // Schwebende goldene Sonnenstaub- & Pollenpartikel
  const pollenCount = 340;
  const pollenPositions = new Float32Array(pollenCount * 3);
  const pollenBaseY = new Float32Array(pollenCount);
  const pollenBaseX = new Float32Array(pollenCount);
  const pollenPhase = new Float32Array(pollenCount);
  for (let i = 0; i < pollenCount; i++) {
    pollenBaseX[i] = (randGrass() - 0.5) * 165;
    pollenPositions[i * 3] = pollenBaseX[i];
    pollenBaseY[i] = 0.9 + randGrass() * 9.5;
    pollenPositions[i * 3 + 1] = pollenBaseY[i];
    pollenPositions[i * 3 + 2] = -25 + randGrass() * 130;
    pollenPhase[i] = randGrass() * Math.PI * 2;
  }
  const pollenGeo = new THREE.BufferGeometry();
  pollenGeo.setAttribute('position', new THREE.BufferAttribute(pollenPositions, 3));
  const pollenMat = new THREE.PointsMaterial({
    color: 0xfff4c4,
    size: 0.19,
    transparent: true,
    opacity: 0.74,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pollenPoints = new THREE.Points(pollenGeo, pollenMat);
  worldGroup.add(pollenPoints);

  // -------------------------------------------------------------------------
  // 7. 16 LEBENDIGE VROID STUDIO 3D-ANIME-NPCs MIT INDIVIDUELLEN POSEN & REQUISITEN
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
      poseStyle: spec.poseStyle,
      isQuestGiver: spec.isQuestGiver,
      questDiamond,
      patrolPoints: spec.patrolPoints?.map(([px, pz]) => new THREE.Vector3(px, spec.y, pz)),
      patrolIndex: 0,
      patrolWait: 0,
      walkSpeed: 1.75,
      dialogue: spec.dialogue,
      questActiveDialogue: spec.questActiveDialogue,
      questCompleteDialogue: spec.questCompleteDialogue,
      postQuestDialogue: spec.postQuestDialogue,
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
          const crownGeo = createSmoothedLoftGeometry(
            [
              { y: 0.145, rx: 0.11, rz: 0.115 },
              { y: 0.21, rx: 0.125, rz: 0.13 },
              { y: 0.255, rx: 0.132, rz: 0.138 },
            ],
            14,
            1,
            false,
            false
          );
          const crown = new THREE.Mesh(crownGeo, goldAccentMat);
          rig.attachToHead(crown);
        } else if (spec.propStyle === 'staff') {
          const staff = new THREE.Group();
          const staffGeo = createSmoothedLoftGeometry(
            [
              { y: -0.68, rx: 0.016, rz: 0.016 },
              { y: 0.24, rx: 0.019, rz: 0.019 },
              { y: 1.08, rx: 0.022, rz: 0.022 },
            ],
            10
          );
          staff.add(new THREE.Mesh(staffGeo, goldAccentMat));
          const orb = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.085, 0),
            new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 1.75, 0.85) })
          );
          orb.position.set(0, 1.16, 0);
          staff.add(orb);
          staff.position.set(-f * 0.04, 0, 0.02);
          rig.attachToRightHand(staff);
        } else if (spec.propStyle === 'halberd') {
          const halberd = new THREE.Group();
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.021, 2.25, 8), darkTimberMat);
          pole.position.y = 0.5;
          halberd.add(pole);
          const spearTip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.36, 4), steelMat);
          spearTip.position.y = 1.78;
          halberd.add(spearTip);
          const axeHead = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.28, 0.19), steelMat);
          axeHead.position.set(0, 1.48, f * 0.09);
          halberd.add(axeHead);
          halberd.position.set(-f * 0.04, 0, 0.02);
          rig.attachToRightHand(halberd);
        } else if (spec.propStyle === 'hammer') {
          const hammer = new THREE.Group();
          const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.42, 8), darkTimberMat);
          handle.position.y = 0.16;
          hammer.add(handle);
          const head = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.09, 0.19), ironMat);
          head.position.y = 0.36;
          hammer.add(head);
          hammer.position.set(-f * 0.04, -0.01, 0.01);
          hammer.rotation.set(isVRM0 ? -Math.PI * 0.45 : Math.PI * 0.45, 0, 0);
          rig.attachToRightHand(hammer);
        }

        npcData.animator = {
          update: (dt, elapsed, moveSpeedNormalized, headLookYaw = 0, poseStyle = spec.poseStyle, skipSpringUpdate = false) => {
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
              hasSwordInHand: spec.propStyle === 'staff' || spec.propStyle === 'halberd',
              headLookYaw,
              poseStyle,
              skipSpringUpdate,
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
      targetHeight: 1.79,
      clothingTintHex: 0xb83030,
      hairTintHex: 0x6b4423,
      poseStyle: 'idle_relaxed',
      propStyle: 'none',
      isQuestGiver: true,
      dialogue: [
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Willkommen in Sonnenfeste, junger Knappe! Deine abgetragene Lederrüstung verrät, dass du weit gereist bist.',
        },
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Hinter unserem belebten Marktviertel, jenseits des Südtors, haben Schatten-Plünderer die alten Ruinen besetzt.',
        },
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Man sagt, in dir ruht die seltene Schatten-Gabe ([SHIFT]). Besiegst du 5 Plünderer vor dem Südtor für die Gilde?',
        },
      ],
      questActiveDialogue: [
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Gehe südlich durch den Marktplatz am Dorfbrunnen vorbei bis durchs Südtor! Nutze [SHIFT] im Kampf für kritische Hinterhalte.',
        },
      ],
      questCompleteDialogue: [
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Starke Leistung! Alle 5 Plünderer wurden vertrieben — für einen jungen Knappen führst du dein Eisenschwert meisterhaft!',
        },
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Nimm den Segen der Gilde an. König Aurelius auf der Burgterrasse und Schmied Torben am Markt werden von deinen Taten hören!',
        },
      ],
      postQuestDialogue: [
        {
          speaker: 'Gildenführer Aldric',
          role: 'Quest-Guide',
          text: 'Die Händler atmen auf! Doch in den südlichen Ruinen sammeln sich gelegentlich neue Plünderer — trainiere jederzeit weiter.',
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
      hairTintHex: 0xd4d4dc,
      poseStyle: 'royal_poise',
      propStyle: 'crown',
      dialogue: [
        {
          speaker: 'König Aurelius',
          role: 'Herrscher von Sonnenfeste',
          text: 'Tritt näher, junger Knappe. Jeder große Ritter begann einst mit einer geflickten Tunika und einem schlichten Eisenschwert.',
        },
        {
          speaker: 'König Aurelius',
          role: 'Herrscher von Sonnenfeste',
          text: 'Sprich mit Aldric auf dem großen Platz und hilf uns, die Handelswege hinter dem Südtor wieder sicher zu machen!',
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
      x: 6.4,
      y: terraceY + 0.08,
      z: -27.4,
      yaw: -0.35,
      vrmModel: 'models/npc_priestess.vrm',
      targetHeight: 1.66,
      poseStyle: 'priestess_serene',
      propStyle: 'staff',
      dialogue: [
        {
          speaker: 'Hohepriesterin Selene',
          role: 'Hüterin des Lichts',
          text: 'Möge das Licht deine Schritte leiten. Ich spüre eine ruhige, gezähmte Schattenkraft in dir — sie gehorcht deinem Willen.',
        },
        {
          speaker: 'Hohepriesterin Selene',
          role: 'Hüterin des Lichts',
          text: 'Wenn du mit [SHIFT] in Zeitlupe hinter einen Gegner schlüpfst, trifft dein nächster Schwertschlag als kritischer Hinterhalt!',
        },
      ],
    })
  );

  // 4. Ritterhauptmann Roland auf der Burg-Terrasse
  npcs.push(
    buildNPC({
      id: 'knight_roland',
      name: 'Ritterhauptmann Roland',
      role: 'Kommandant der Burgwache',
      accentColor: '#38bdf8',
      x: -6.4,
      y: terraceY + 0.08,
      z: -27.4,
      yaw: 0.35,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.83,
      clothingTintHex: 0x334155,
      hairTintHex: 0x92400e,
      poseStyle: 'guard_ready',
      propStyle: 'halberd',
      dialogue: [
        {
          speaker: 'Ritterhauptmann Roland',
          role: 'Kommandant der Burgwache',
          text: 'Du hast breite Schultern und einen festen Stand, Knappe! Lass deine 3-Hit-Kombo sauber durchschwingen, dann brichst du jede Deckung.',
        },
      ],
    })
  );

  // 5. Schmied Torben an der glühenden Dorfschmiede
  npcs.push(
    buildNPC({
      id: 'blacksmith_torben',
      name: 'Meisterschmied Torben',
      role: 'Waffenschmied',
      accentColor: '#f97316',
      x: 22.8,
      y: 0.16,
      z: 24.6,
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
          text: 'Ha! Hörst du den Klang von Stahl auf dem Amboss? Dein Eisenschwert hat schon ein paar Scharten abbekommen, Junge!',
        },
        {
          speaker: 'Meisterschmied Torben',
          role: 'Waffenschmied',
          text: 'Aber guter geschmiedeter Stahl verlässt dich nie. Wenn du die Plünderer vertreibst, schmiede ich dir eine ordentliche Brustplatte!',
        },
      ],
    })
  );

  // 6. Obst-Händlerin Mira am West-Marktstand
  npcs.push(
    buildNPC({
      id: 'merchant_mira',
      name: 'Händlerin Mira',
      role: 'Obst- & Kräuterstand',
      accentColor: '#10b981',
      x: -11.6,
      y: 0.08,
      z: 21.8,
      yaw: Math.PI * 0.48,
      vrmModel: 'models/npc_female.vrm',
      targetHeight: 1.65,
      clothingTintHex: 0x16803d,
      poseStyle: 'merchant_gesture',
      dialogue: [
        {
          speaker: 'Händlerin Mira',
          role: 'Obst- & Kräuterstand',
          text: 'Frische Äpfel, süße Trauben und Heilkräuter vom heutigen Markt! Immer hereinspaziert!',
        },
        {
          speaker: 'Händlerin Mira',
          role: 'Obst- & Kräuterstand',
          text: 'Am Dorfbrunnen herrscht endlich wieder Leben — jetzt müssen nur noch die Straßen hinter dem Südtor sicher werden.',
        },
      ],
    })
  );

  // 7. Bäcker Bram am Ost-Marktstand
  npcs.push(
    buildNPC({
      id: 'merchant_bram',
      name: 'Bäcker Bram',
      role: 'Brot- & Käsestand',
      accentColor: '#eab308',
      x: 11.6,
      y: 0.08,
      z: 21.8,
      yaw: -Math.PI * 0.48,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.75,
      clothingTintHex: 0xb45309,
      hairTintHex: 0xd97706,
      poseStyle: 'merchant_gesture',
      dialogue: [
        {
          speaker: 'Bäcker Bram',
          role: 'Brot- & Käsestand',
          text: 'Warmes Bauernbrot direkt aus dem Steinofen und würziger Bergkäse! Stärkung für jeden Abenteurer!',
        },
      ],
    })
  );

  // 8. Kräuter- & Trankhändlerin Sora am Südwest-Stand
  npcs.push(
    buildNPC({
      id: 'merchant_sora',
      name: 'Alchemistin Sora',
      role: 'Trankhändlerin',
      accentColor: '#c084fc',
      x: -11.8,
      y: 0.08,
      z: 30.8,
      yaw: Math.PI * 0.54,
      vrmModel: 'models/npc_merchant.vrm',
      targetHeight: 1.64,
      clothingTintHex: 0x6d28d9,
      poseStyle: 'merchant_gesture',
      dialogue: [
        {
          speaker: 'Alchemistin Sora',
          role: 'Trankhändlerin',
          text: 'Elixiere aus Mondblumen und Wiesenkräutern! Wenn dir draußen im Kampf die Puste ausgeht, hilft ein kurzer Rückzug.',
        },
      ],
    })
  );

  // 9. Waffenhändler Kain am Südost-Stand
  npcs.push(
    buildNPC({
      id: 'merchant_kain',
      name: 'Waffenhändler Kain',
      role: 'Rüstungs- & Waffenstand',
      accentColor: '#ef4444',
      x: 11.8,
      y: 0.08,
      z: 30.8,
      yaw: -Math.PI * 0.54,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.8,
      clothingTintHex: 0x7f1d1d,
      hairTintHex: 0x27272a,
      poseStyle: 'arms_crossed',
      dialogue: [
        {
          speaker: 'Waffenhändler Kain',
          role: 'Rüstungs- & Waffenstand',
          text: 'Ordentliche Eisen-Schulterschützer trägst du da — zerkratzt, aber zäh! Genau so mag ich meine Kunden.',
        },
      ],
    })
  );

  // 10. Wirtin Greta vor der Taverne "Zum Goldenen Greif"
  npcs.push(
    buildNPC({
      id: 'tavern_greta',
      name: 'Wirtin Greta',
      role: 'Taverne Zum Goldenen Greif',
      accentColor: '#fb7185',
      x: -24.5,
      y: 0.08,
      z: 17.5,
      yaw: 0.35,
      vrmModel: 'models/npc_merchant.vrm',
      targetHeight: 1.66,
      clothingTintHex: 0x9f1239,
      hairTintHex: 0x7c2d12,
      poseStyle: 'idle_relaxed',
      dialogue: [
        {
          speaker: 'Wirtin Greta',
          role: 'Taverne Zum Goldenen Greif',
          text: 'Willkommen beim Goldenen Greif! Nach einem harten Kampf gegen die Plünderer wartet hier ein kühler Krug auf dich.',
        },
      ],
    })
  );

  // 11. Stadtwache Henrik (Südtor Ost)
  npcs.push(
    buildNPC({
      id: 'guard_henrik',
      name: 'Stadtwache Henrik',
      role: 'Torwache',
      accentColor: '#38bdf8',
      x: 5.8,
      y: 0.08,
      z: 47.4,
      yaw: -0.38,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.81,
      clothingTintHex: 0x1d4ed8,
      poseStyle: 'guard_ready',
      propStyle: 'halberd',
      dialogue: [
        {
          speaker: 'Stadtwache Henrik',
          role: 'Torwache',
          text: 'Halt dein Eisenschwert bereit, Junge! Direkt hinter dem Südtor folgen die Wiesenpfade hin zu den besetzten Ruinen.',
        },
        {
          speaker: 'Stadtwache Henrik',
          role: 'Torwache',
          text: 'Die Plünderer umkreisen dich vor dem Schlag — nutze [SHIFT], um in Zeitlupe hinter sie zu springen!',
        },
      ],
    })
  );

  // 12. Stadtwache Tomas (Südtor West)
  npcs.push(
    buildNPC({
      id: 'guard_tomas',
      name: 'Stadtwache Tomas',
      role: 'Torwache',
      accentColor: '#38bdf8',
      x: -5.8,
      y: 0.08,
      z: 47.4,
      yaw: 0.38,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.8,
      clothingTintHex: 0x1e40af,
      hairTintHex: 0xb45309,
      poseStyle: 'guard_ready',
      propStyle: 'halberd',
      dialogue: [
        {
          speaker: 'Stadtwache Tomas',
          role: 'Torwache',
          text: 'Alles ruhig am Westwall! Solange wir das Tor halten, können die Händler am Brunnen in Frieden ihre Waren verkaufen.',
        },
      ],
    })
  );

  // 13. Ritter Garrick am Fuß der Burgtreppe
  npcs.push(
    buildNPC({
      id: 'knight_garrick',
      name: 'Ritter Garrick',
      role: 'Palastgarde',
      accentColor: '#60a5fa',
      x: -8.2,
      y: 0.12,
      z: -14.4,
      yaw: 0.42,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.82,
      clothingTintHex: 0x475569,
      hairTintHex: 0x1e293b,
      poseStyle: 'arms_crossed',
      dialogue: [
        {
          speaker: 'Ritter Garrick',
          role: 'Palastgarde',
          text: 'Die Treppe führt hinauf zur königlichen Terrasse. König Aurelius und Hohepriesterin Selene empfangen heute Besucher.',
        },
      ],
    })
  );

  // 14. Patrouillierende Bürgerin Elena (Platz & Dorfbrunnen)
  npcs.push(
    buildNPC({
      id: 'villager_elena',
      name: 'Bürgerin Elena',
      role: 'Stadtbewohnerin',
      accentColor: '#fb7185',
      x: 5.5,
      y: 0.08,
      z: 18.5,
      yaw: 0,
      vrmModel: 'models/npc_priestess.vrm',
      targetHeight: 1.64,
      clothingTintHex: 0xe11d48,
      hairTintHex: 0x92400e,
      poseStyle: 'stroll',
      patrolPoints: [
        [6.8, 19.5],
        [6.8, 33.5],
        [-6.8, 33.5],
        [-6.8, 19.5],
      ],
      dialogue: [
        {
          speaker: 'Bürgerin Elena',
          role: 'Stadtbewohnerin',
          text: 'Der neue Dorfbrunnen mitten auf dem Marktplatz ist der schönste Treffpunkt in ganz Sonnenfeste!',
        },
      ],
    })
  );

  // 15. Patrouillierender Handwerker Lukas (Westgassen & Burgplatz)
  npcs.push(
    buildNPC({
      id: 'villager_lukas',
      name: 'Zimmermann Lukas',
      role: 'Handwerker',
      accentColor: '#14b8a6',
      x: -24,
      y: 0.08,
      z: -0.6,
      yaw: Math.PI / 2,
      vrmModel: 'models/npc_male.vrm',
      targetHeight: 1.76,
      clothingTintHex: 0x0f766e,
      hairTintHex: 0x451a03,
      poseStyle: 'stroll',
      patrolPoints: [
        [-44, -0.6],
        [-14, -1.0],
        [-12, 10.0],
        [-35, 2.0],
      ],
      dialogue: [
        {
          speaker: 'Zimmermann Lukas',
          role: 'Handwerker',
          text: 'Hast du die neuen Balkone und die Zinnen an der Stadtmauer gesehen? Wir haben die ganze Woche daran gearbeitet!',
        },
      ],
    })
  );

  // 16. Patrouillierende Bürgerin Nina (Ostgasse -> Schmiede -> Platz)
  npcs.push(
    buildNPC({
      id: 'villager_nina',
      name: 'Bürgerin Nina',
      role: 'Stadtbewohnerin',
      accentColor: '#f59e0b',
      x: 24,
      y: 0.08,
      z: 0.8,
      yaw: -Math.PI / 2,
      vrmModel: 'models/npc_female.vrm',
      targetHeight: 1.63,
      clothingTintHex: 0xd97706,
      hairTintHex: 0xd97706,
      poseStyle: 'stroll',
      patrolPoints: [
        [44, 0.8],
        [36, 25.0],
        [18, 26.5],
        [16, 1.5],
      ],
      dialogue: [
        {
          speaker: 'Bürgerin Nina',
          role: 'Stadtbewohnerin',
          text: 'Bei Torbens Schmiede riecht es nach Kohle und heißem Eisen, und ein paar Schritte weiter bei Bram nach frischem Brot!',
        },
      ],
    })
  );

  // -------------------------------------------------------------------------
  // 8. GEGNER-SPAWNS IM WEITLÄUFIGEN RUINEN-KAMPFGEBIET VOR DEM SÜDTOR (z = 66..93)
  // -------------------------------------------------------------------------
  const enemySpawns: EnemySpawnPoint[] = [
    { position: new THREE.Vector3(-9.5, 0, 67), patrolRadius: 5.5, name: 'Schatten-Plünderer' },
    { position: new THREE.Vector3(10.5, 0, 68), patrolRadius: 5.5, name: 'Schatten-Plünderer' },
    { position: new THREE.Vector3(-11.0, 0, 81), patrolRadius: 6.0, name: 'Schatten-Wächter' },
    { position: new THREE.Vector3(11.0, 0, 82), patrolRadius: 6.0, name: 'Schatten-Plünderer' },
    { position: new THREE.Vector3(0, 0, 91), patrolRadius: 5.0, name: 'Plünderer-Hauptmann' },
  ];

  const getGroundHeight = (x: number, z: number): number => {
    let h = 0;
    for (const zone of heightZones) {
      if (x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ) {
        h = Math.max(h, zone.getHeight(x, z));
      }
    }
    if (h === 0 && x * x + z * z <= plazaRadius * plazaRadius) h = 0.12;
    else if (h === 0 && Math.abs(x) <= 22 && z >= 13 && z <= 41) h = 0.08;
    return h;
  };

  // Umwelt-Animation (Wind in Gras & Bäumen, Dorfbrunnen-Wasser, Schmiede-Funken, Sonnen-Pollen)
  const updateEnvironment = (elapsedTime: number, _dt: number) => {
    windTimeUniform.value = elapsedTime;

    for (const tc of treeCanopies) {
      tc.group.rotation.z = tc.baseRotZ + Math.sin(elapsedTime * 1.4 + tc.phase) * 0.036;
      tc.group.rotation.x = Math.cos(elapsedTime * 1.1 + tc.phase) * 0.022;
    }

    // Lebendiges Dorfbrunnen-Wasser
    if (fountainWaterSurface) {
      fountainWaterSurface.position.y = 1.06 + Math.sin(elapsedTime * 3.2) * 0.018;
    }
    fountainWaterStreams.forEach((jet, i) => {
      const pulse = 0.92 + Math.sin(elapsedTime * 7.5 + i * 1.5) * 0.1;
      jet.scale.set(pulse, 1, pulse);
    });

    // Aufsteigende Funken aus Torbens Schmiede-Esse
    const sparkAttr = forgeSparkGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < 28; i++) {
      const cycle = (elapsedTime * 1.25 + forgeSparkPhase[i]) % 2.4;
      const t = cycle / 2.4;
      sparkAttr.setXYZ(
        i,
        forgeCenter.x + Math.sin(elapsedTime * 3.0 + i) * 0.32,
        forgeCenter.y + t * 2.55,
        forgeCenter.z + Math.cos(elapsedTime * 2.6 + i * 1.3) * 0.32
      );
    }
    sparkAttr.needsUpdate = true;

    // Sanft treibende goldene Pollen
    const posAttr = pollenGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pollenCount; i++) {
      const ph = pollenPhase[i];
      posAttr.setX(i, pollenBaseX[i] + Math.cos(elapsedTime * 0.45 + ph) * 0.85);
      posAttr.setY(i, pollenBaseY[i] + Math.sin(elapsedTime * 0.82 + ph) * 0.68);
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
