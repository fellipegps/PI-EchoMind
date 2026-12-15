import * as THREE from 'three';
import {createGenericCampusModel} from './campus-model-generic.js';

const origin = [-48.944138, -16.294593];
const latitudeMeters = 111319.49;
const longitudeMeters = latitudeMeters * Math.cos(THREE.MathUtils.degToRad(origin[1]));

// Padrão de pavimentos: blocos com `levels` nos dados usam a mesma altura de piso a piso e uma platibanda no topo.
export const FLOOR_HEIGHT = 3.5;
export const PARAPET_HEIGHT = .85;

// Cores das fotos dos blocos: fachada bege-acinzentada, pilastras verticais e arremate da platibanda em
// marrom-arroxeado, letra do bloco em branco no topo. O Ginásio (amarelo) e o CT mantêm cores próprias.
const blockColors = {wall: '#d6ceb6', roof: '#c9c4b5', accent: '#6e5250', base: '#c4bba2', letters: true};
const profiles = {
  biblioteca: {...blockColors, windows: 'ribbon'},
  'bloco-b1': {...blockColors, windows: 'framed'},
  'bloco-b2': {...blockColors, windows: 'framed'},
  // Térreo do B2, abaixo da Biblioteca: no lado da rua o B2 tem um andar a mais que o B1 (desnível do terreno).
  'b2-terreo': {...blockColors, windows: 'framed'},
  'b1-b2-ligacao': {...blockColors, windows: 'framed'},
  'b1-b2-patio-1': {...blockColors, roof: '#a9aca6', windows: 'framed'},
  'b1-b2-patio-2': {...blockColors, roof: '#b4b6ae', windows: 'framed'},
  'bloco-a': {...blockColors, levels: 4, windows: 'vertical'},
  'bloco-c': {...blockColors, levels: 5, windows: 'framed'},
  ginasio: {wall: '#e1b02a', roof: '#e5e7e3', accent: '#667681'},
  tecnologico: {wall: '#2443a8', roof: '#eceee9', accent: '#d8cfa8', windows: 'hall'},
  // Entre H e I (fotos aéreas de 2026-12-08): a ligação tem a cor dos blocos; as escadas ao lado dela, na mesma
  // altura, ficam em cinza claro para não parecerem mais um bloco, assim como a caixa de escada no topo do I.
  'h-i-ligacao': {...blockColors, windows: 'framed'},
  'h-i-escadas': {wall: '#e2e4e0', roof: '#eef0ec', accent: '#c4c7c2'},
  'i-caixa-escada': {wall: '#e2e4e0', roof: '#eef0ec', accent: '#c4c7c2'},
};
const contextProfile = {wall: '#bfc0ae', roof: '#a4ab9c', accent: '#8d9c90'};
const campusProfile = {...blockColors, windows: 'framed'};

export function campusPosition([lng, lat], elevation = 0) {
  return new THREE.Vector3((lng - origin[0]) * longitudeMeters, elevation, (origin[1] - lat) * latitudeMeters);
}

function material(color, properties = {}) {
  return new THREE.MeshStandardMaterial({color, roughness: .84, ...properties});
}

function shapeOf(points) {
  return new THREE.Shape(points.map(({x, z}) => new THREE.Vector2(x, -z)));
}

function polygonMesh(points, surface, y, depth = 0, walls = surface) {
  const shape = shapeOf(points);
  const geometry = depth
    ? new THREE.ExtrudeGeometry(shape, {depth, bevelEnabled: false})
    : new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, depth ? [surface, walls] : surface);
  mesh.position.y = y;
  mesh.receiveShadow = true;
  mesh.castShadow = depth > 0;
  return mesh;
}

function addGymRoof(group, points, base, top, roofMaterial, wallMaterial) {
  const longest = points.reduce((index, point, i) => point.distanceToSquared(points[(i + 1) % 4]) >
    points[index].distanceToSquared(points[(index + 1) % 4]) ? i : index, 0);
  const [a, b, c, d] = points.map((_, i) => points[(longest + i) % 4].clone().setY(base));
  const first = a.clone().lerp(d, .5).setY(top);
  const second = b.clone().lerp(c, .5).setY(top);
  const face = (corners, expectedNormal, surface) => {
    const positions = [];
    for (let i = 1; i < corners.length - 1; i++) {
      const [p0, p1, p2] = [corners[0], corners[i], corners[i + 1]];
      const normal = p1.clone().sub(p0).cross(p2.clone().sub(p0));
      const triangle = normal.dot(expectedNormal) > 0 ? [p0, p1, p2] : [p0, p2, p1];
      positions.push(...triangle.flatMap(({x, y, z}) => [x, y, z]));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, surface);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  const up = new THREE.Vector3(0, 1, 0);
  face([a, b, second, first], up, roofMaterial);
  face([first, second, c, d], up, roofMaterial);
  face([a, first, d], first.clone().sub(second), wallMaterial);
  face([b, c, second], second.clone().sub(first), wallMaterial);
}

// Letreiro pintado nas laterais inclinadas do Ginásio: marca vermelha, "UniEVANGÉLICA" em azul e o nome por extenso.
function gymLetteringTexture() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 2304;
  canvas.height = 320;
  const context = canvas.getContext('2d');
  context.fillStyle = '#c8322d';
  context.beginPath();
  context.moveTo(40, 215);
  context.lineTo(130, 30);
  context.lineTo(215, 30);
  context.lineTo(125, 215);
  context.closePath();
  context.fill();
  context.fillStyle = '#2f4db3';
  context.textBaseline = 'alphabetic';
  context.font = 'italic bold 205px Arial, sans-serif';
  context.fillText('UniEVANGÉLICA', 235, 215, 2030);
  context.font = 'bold 66px Arial, sans-serif';
  context.fillText('UNIVERSIDADE EVANGÉLICA DE GOIÁS', 250, 302, 1960);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Ginásio (fotos de 2026-12-11): embasamento azul-claro com janelinhas; corpo em trapézio, com as laterais compridas em
// chapa branca inclinada até um topo quase plano e o letreiro azul nas duas; fundos amarelos com cinco brises brancos
// verticais; anexo azul de entrada na frente (sul) e, nos fundos (norte), anexo azul com porta, rampa e portão escuro.
// A lateral oeste, voltada para a avenida, tem um aterro de grama com contrafortes brancos inclinados.
function addGym(group, points, {base, height}) {
  const plinth = 3.2;
  const eave = base + plinth;
  const top = height - 1.2;
  const edges = edgesOf(points);
  const sides = edges.filter(({length}) => length > 80);
  const ends = edges.filter(({length}) => length <= 80);
  const inset = ends[0].length * .19;
  const endPoint = (edge) => atEdge(edge, edge.length);
  const sideOf = (corner) => sides.find((edge) => edge.start.distanceTo(corner) < .1 || endPoint(edge).distanceTo(corner) < .1);
  const endOf = (corner) => ends.find((edge) => edge.start.distanceTo(corner) < .1 || endPoint(edge).distanceTo(corner) < .1);
  // Cada quina sobe para dentro, perpendicular à lateral comprida em que está; a cumeeira baixa fica no meio de cada fundo.
  const raised = (corner) => corner.clone().addScaledVector(sideOf(corner).outward, -inset).setY(top);
  const ridgeOf = (corner) => atEdge(endOf(corner), endOf(corner).length / 2).setY(height);
  const at = (point, y) => point.clone().setY(y);
  const surfaces = [material('#bccbd9'), material('#e5e7e3'), material('#d2d5d1'), material('#e1b02a')];
  const [plinthSurface, sheetSurface, topSurface, endSurface] = [0, 1, 2, 3];
  const buckets = surfaces.map(() => []);
  const face = (corners, expected, index) => {
    for (let i = 1; i < corners.length - 1; i++) {
      const [p0, p1, p2] = [corners[0], corners[i], corners[i + 1]];
      const normal = p1.clone().sub(p0).cross(p2.clone().sub(p0));
      const triangle = normal.dot(expected) > 0 ? [p0, p1, p2] : [p0, p2, p1];
      buckets[index].push(...triangle.flatMap(({x, y, z}) => [x, y, z]));
    }
  };
  const up = new THREE.Vector3(0, 1, 0);
  for (const edge of edges) {
    const [a, b] = [edge.start, endPoint(edge)];
    face([at(a, base), at(b, base), at(b, eave), at(a, eave)], edge.outward, plinthSurface);
  }
  for (const edge of sides) {
    const [a, b] = [edge.start, endPoint(edge)];
    face([at(a, eave), at(b, eave), raised(b), raised(a)], edge.outward.clone().setY(.6), sheetSurface);
    face([raised(a), raised(b), ridgeOf(b), ridgeOf(a)], up, topSurface);
  }
  for (const edge of ends) {
    const [a, b] = [edge.start, endPoint(edge)];
    face([at(a, eave), at(b, eave), raised(b), ridgeOf(b), raised(a)], edge.outward, endSurface);
  }
  const geometry = new THREE.BufferGeometry();
  const positions = [];
  buckets.forEach((bucket, index) => {
    geometry.addGroup(positions.length / 3, bucket.length / 3, index);
    positions.push(...bucket);
  });
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const body = new THREE.Mesh(geometry, surfaces);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const details = boxBatches(group);
  const dark = material('#3a464d', {roughness: .4});
  const white = material('#eef0ec');
  const slat = material('#9aa1a3');
  const gutter = material('#8f9696');
  const blue = material('#6d9cdc');
  const blueLow = material('#79a4df');
  const frame = material('#f2f3ef');
  const steel = material('#33383a', {metalness: .3, roughness: .5});
  const concrete = material('#b9bab3');
  const grass = material('#8f9e78');
  const front = ends.find(({outward}) => outward.z > 0) ?? ends[0];
  const rear = ends.find((edge) => edge !== front);
  const west = sides.find(({outward}) => outward.x < 0) ?? sides[0];
  const box = (surface, edge, along, outward, y, width, tall, depth, pitch = 0, roll = 0) => {
    const point = atEdge(edge, along, outward);
    details.add(surface, width, tall, depth, point.x, y, point.z, edge.yaw, pitch, roll);
  };
  // Calha na beira das chapas inclinadas.
  for (const edge of sides) box(gutter, edge, edge.length / 2, .15, eave + .1, edge.length, .3, .4);
  // Janelinhas do embasamento (lateral leste e fundos, fora dos anexos).
  // Fundos (foto de 2026-12-12): anexo azul centrado (36,6 m, parte alta de 26 m) e portão escuro 23,4 m à direita do centro.
  const rearSpan = (from, to) => [.5 + from / rear.length, .5 + to / rear.length];
  const annexSpans = new Map([[front, [[.2, .8]]], [rear, [rearSpan(-18.3, 18.3), rearSpan(20.4, 26.4)]]]);
  for (const edge of edges.filter((candidate) => candidate !== west)) {
    const blocked = annexSpans.get(edge) ?? [];
    for (let along = 4; along <= edge.length - 4; along += 6) {
      if (blocked.some(([from, to]) => along / edge.length > from - .03 && along / edge.length < to + .03)) continue;
      box(dark, edge, along, .03, base + 2.05, 2.4, .75, .1);
    }
  }
  // Brises brancos verticais nos dois fundos amarelos, com ripas cinza.
  // Nos fundos ficam mais juntos (8,9 m), centrados no anexo, e o último termina antes do portão escuro.
  for (const edge of ends) {
    const alongs = edge === rear
      ? [-2, -1, 0, 1, 2].map((step) => edge.length / 2 + step * 8.9)
      : [.17, .335, .5, .665, .83].map((fraction) => edge.length * fraction);
    for (const along of alongs) {
      const outline = eave + (top - eave) * Math.min(1, Math.min(along, edge.length - along) / inset);
      const [from, to] = [eave + 1.4, outline - 2.2];
      box(white, edge, along, .1, (from + to) / 2, 1.5, to - from, .2);
      for (let y = from + .3; y < to - .2; y += .45) box(slat, edge, along, .22, y, 1.25, .07, .05);
    }
  }
  // Escada marinheiro no fundo norte, entre os dois últimos brises.
  const ladder = rear.length / 2 + 12.4;
  for (const offset of [-.25, .25]) box(steel, rear, ladder + offset, .25, (eave + 7 + top) / 2, .06, top - eave - 7, .06);
  for (let y = eave + 7.3; y < top; y += .9) box(steel, rear, ladder, .25, y, .5, .05, .05);

  // Anexo de entrada (frente, sul): azul, dois andares com a parte do meio mais alta, janelas de moldura branca.
  const middle = front.length / 2;
  box(blue, front, middle, 4.5, base + 4, 36, 8, 9);
  box(blue, front, middle, 4.7, base + 5.25, 13, 10.5, 9.4);
  for (const [y, span] of [[base + 2.3, 17], [base + 5.4, 17], [base + 8.5, 6]]) {
    for (let offset = -span + 1.5; offset <= span - 1.5; offset += 3) {
      if (y < base + 3 && Math.abs(offset) < 3.5) continue;
      const depth = Math.abs(offset) < 6.5 ? 9.4 : 9;
      box(frame, front, middle + offset, depth + .02, y, 2, 1, .08);
      box(dark, front, middle + offset, depth + .05, y, 1.75, .78, .08);
    }
  }
  box(dark, front, middle, 9.45, base + 1.35, 4, 2.7, .1);
  box(frame, front, middle, 9.42, base + 1.4, 4.4, 2.9, .06);
  const sign = signTexture(['UniEVANGÉLICA'], 6 / 1.1);
  if (sign) {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.1), new THREE.MeshStandardMaterial({map: sign, roughness: .6}));
    plate.position.copy(atEdge(front, middle, 9.5)).setY(base + 3.45);
    plate.rotation.y = front.yaw;
    group.add(plate);
  }

  // Anexo dos fundos (norte), centrado: parte central mais alta, alas baixas, respiros, porta sobre plataforma com rampa e portão.
  const center = rear.length / 2;
  const span = (from, to) => [center + from, center + to];
  for (const [[from, to], tall] of [[span(-18.3, -13), 4.5], [span(-13, 13), 9], [span(13, 18.3), 4.5]]) {
    box(blueLow, rear, (from + to) / 2, 2.5, base + tall / 2, to - from, tall, 5);
    for (let along = from + 1.2; along < to - 1; along += 2.2) box(dark, rear, along, 5.03, base + .55, 1.4, .35, .08);
  }
  const door = center;
  box(material('#4b3a31'), rear, door, 5.05, base + 2.3, 2.6, 2.6, .1);
  box(concrete, rear, door, 6, base + .5, 4, 1, 2);
  const ramp = 11;
  box(concrete, rear, door + 2 + ramp / 2, 6.4, base + .5 - .1, Math.hypot(ramp, 1), .2, 1.4, 0, -Math.atan2(1, ramp));
  for (const lift of [.5, 1]) {
    box(steel, rear, door + 2 + ramp / 2, 7.1, base + .5 + lift, Math.hypot(ramp, 1), .05, .05, 0, -Math.atan2(1, ramp));
    box(steel, rear, door, 7, base + 1 + lift, 4, .05, .05);
  }
  box(material('#4b4f52'), rear, center + 23.4, .12, base + 3.25, 5.4, 6.5, .12);

  // Aterro de grama na lateral oeste, com contrafortes brancos inclinados.
  const slope = Math.atan2(plinth, 3.6);
  const run = Math.hypot(plinth, 3.6);
  box(grass, west, west.length / 2, 1.8, base + plinth / 2, west.length, .3, run, slope);
  for (let along = 5; along <= west.length - 5; along += 9.5) box(white, west, along, 1.8, base + plinth / 2 + .3, .5, .55, run + .2, slope);
  // As duas pontas do aterro (fundos e frente) fecham com uma parede branca em triângulo, como na foto dos fundos.
  const capPositions = [];
  for (const along of [.15, west.length - .15]) {
    const corners = [-.15, .15].map((shift) => [
      at(atEdge(west, along + shift, 0), base),
      at(atEdge(west, along + shift, 0), base + plinth + .35),
      at(atEdge(west, along + shift, 3.6 + .35), base),
    ]);
    const [[a0, a1, a2], [b0, b1, b2]] = corners;
    for (const triangle of [[a0, a1, a2], [b0, b2, b1], [a0, b0, b1], [a0, b1, a1], [a1, b1, b2], [a1, b2, a2], [a0, a2, b2], [a0, b2, b0]]) {
      capPositions.push(...triangle.flatMap(({x, y, z}) => [x, y, z]));
    }
  }
  const capGeometry = new THREE.BufferGeometry();
  capGeometry.setAttribute('position', new THREE.Float32BufferAttribute(capPositions, 3));
  capGeometry.computeVertexNormals();
  const caps = new THREE.Mesh(capGeometry, material('#eef0ec', {side: THREE.DoubleSide}));
  caps.castShadow = true;
  caps.receiveShadow = true;
  group.add(caps);
  details.flush();

  // Letreiro nas duas laterais inclinadas.
  const lettering = gymLetteringTexture();
  if (lettering) {
    const letters = new THREE.MeshStandardMaterial({map: lettering, transparent: true, depthWrite: false, roughness: .7,
      side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2});
    for (const edge of sides) {
      const normal = edge.outward.clone().multiplyScalar(top - eave).add(new THREE.Vector3(0, inset, 0)).normalize();
      const corner = (along, t) => atEdge(edge, along, -inset * t).setY(eave + (top - eave) * t).addScaledVector(normal, .06);
      const [s0, s1, t0, t1] = [edge.length / 2 - 34, edge.length / 2 + 34, .1, .52];
      const quad = [corner(s0, t0), corner(s1, t0), corner(s1, t1), corner(s0, t1)];
      const plane = new THREE.BufferGeometry();
      plane.setAttribute('position', new THREE.Float32BufferAttribute(quad.flatMap(({x, y, z}) => [x, y, z]), 3));
      plane.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      plane.setIndex([0, 1, 2, 0, 2, 3]);
      plane.computeVertexNormals();
      group.add(new THREE.Mesh(plane, letters));
    }
  }
  return {body, entrance: {position: atEdge(front, middle, 10.4), outward: front.outward}};
}

function signTexture(lines, aspect = 1024 / 168) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(168 * aspect);
  canvas.height = 168;
  const context = canvas.getContext('2d');
  context.fillStyle = '#2a3fb3';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = 'bold 54px Arial, sans-serif';
  lines.forEach((line, index) => context.fillText(line, canvas.width / 2,
    canvas.height / 2 + (index - (lines.length - 1) / 2) * 64, canvas.width - 30));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Galpão de duas naves lado a lado (Parque Científico e Tecnológico): telhados de duas águas com cumeeiras paralelas
// ao lado maior (perfil em M na fachada), chapa metálica azul ondulada, faixa bege de alvenaria embaixo,
// letreiro azul com moldura vermelha na fachada principal (o lado menor voltado para `access`).
function addTwinHall(group, points, {eave, ridge, access, roofMaterial, wallMaterial}) {
  const longest = points.reduce((index, point, i) => point.distanceToSquared(points[(i + 1) % 4]) >
    points[index].distanceToSquared(points[(index + 1) % 4]) ? i : index, 0);
  const [a, b, c, d] = points.map((_, i) => points[(longest + i) % 4]);
  const m = a.clone().lerp(d, .5);
  const n = b.clone().lerp(c, .5);
  for (const nave of [[a, b, n, m], [m, n, c, d]]) addGymRoof(group, nave, eave, ridge, roofMaterial, wallMaterial);

  const details = boxBatches(group);
  const beige = material('#d8cfa8');
  const rib = material('#1b3590');
  const trim = material('#e9eae4');
  const red = material('#d8432f');
  const edges = edgesOf(points);
  const place = (edge, along, y, out, w, h, depth, surface) => {
    const {x, z} = atEdge(edge, along, out);
    details.add(surface, w, h, depth, x, y, z, edge.yaw);
  };
  for (const edge of edges) {
    const {length} = edge;
    place(edge, length / 2, 1.3, .015, length + .03, 2.6, .03, beige);
    place(edge, length / 2, eave - .1, .08, length + .16, .22, .18, trim);
    for (let along = .45; along < length; along += .9) place(edge, along, (2.6 + eave) / 2, .04, .1, eave - 2.6, .1, rib);
  }
  const shortEdges = edges.filter(({length}) => length < edges.reduce((max, edge) => Math.max(max, edge.length), 0) * .9);
  const front = access && shortEdges.length
    ? shortEdges.reduce((best, edge) => atEdge(edge, edge.length / 2).distanceToSquared(access) <
      atEdge(best, best.length / 2).distanceToSquared(access) ? edge : best)
    : null;
  if (front) {
    const middle = front.length / 2;
    const signWidth = Math.min(15, front.length * .4);
    place(front, middle, 5.05, .18, signWidth + .9, 2.9, .22, red);
    place(front, middle, 3.1, .12, signWidth - 1, 1.1, .18, material('#2443a8'));
    const map = signTexture(['Parque Científico e Tecnológico', 'UniEVANGÉLICA']);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(signWidth, 2.15),
      map ? new THREE.MeshStandardMaterial({map, roughness: .6}) : material('#2a3fb3'));
    const {x, z} = atEdge(front, middle, .31);
    sign.position.set(x, 5.05, z);
    sign.rotation.y = front.yaw;
    group.add(sign);
  }
  details.flush();
  return front && {position: atEdge(front, front.length / 2 - 2.2, .7), outward: front.outward};
}

function letterTexture(letter, background = '#8a5546') {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128 * Math.max(1, letter.length * .75);
  canvas.height = 160;
  const context = canvas.getContext('2d');
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.fillStyle = '#f4f1ea';
  if (!background) {
    context.shadowColor = 'rgba(60, 45, 40, .45)';
    context.shadowBlur = 6;
  }
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = 'bold 118px Arial, sans-serif';
  context.fillText(letter, canvas.width / 2, 84);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Letra do bloco em branco no alto das duas fachadas menores (cabeceiras), como o "J" e o "D" das fotos.
function addBlockLetters(group, edges, letter, top, placement) {
  const map = letterTexture(letter, null);
  if (!map) return;
  const surface = new THREE.MeshStandardMaterial({map, transparent: true, roughness: .7});
  const ends = [...edges].sort((a, b) => a.length - b.length).slice(0, 2);
  const width = 1.3 * Math.max(1, letter.length * .75);
  for (const edge of ends) {
    if (edge.length < 8) continue;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, 1.6), surface);
    const alongs = placement?.edge === edge ? placement.alongs : [edge.length / 2];
    for (const along of alongs) {
      const at = atEdge(edge, along, .6);
      const letterMesh = mesh.clone();
      letterMesh.position.set(at.x, top + .1, at.z);
      letterMesh.rotation.y = edge.yaw;
      group.add(letterMesh);
    }
  }
}

// Faixa comprida de cor com um título em branco (como a faixa azul da Biblioteca Central). O título fica centrado em
// `textAt`, a fração do comprimento da faixa onde está a porta.
function bandTexture(title, aspect, textAt = .5, color = '#2638a8') {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.height = 96;
  canvas.width = Math.min(8192, Math.round(96 * aspect));
  const context = canvas.getContext('2d');
  context.fillStyle = color;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  // Diminui a fonte quando o título não cabe na faixa (a da clínica é curta).
  context.font = 'bold 60px Arial, sans-serif';
  const size = Math.min(60, Math.floor(60 * canvas.width * .9 / context.measureText(title).width));
  context.font = `bold ${size}px Arial, sans-serif`;
  context.fillText(title, canvas.width * textAt, 50 + size * .03);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

const BAND_BAY = 8.4;

// A porta da Biblioteca fica centrada no vão entre duas pilastras mais próximo do acesso (como na foto).
function libraryDoorAlong(edge, access, shift = 0) {
  const wanted = access ? access.clone().sub(edge.start).dot(edge.along) : edge.length / 2;
  const spacing = edge.length / Math.max(1, Math.round(edge.length / BAND_BAY));
  const bay = THREE.MathUtils.clamp(Math.floor(wanted / spacing) + shift, 0, Math.round(edge.length / spacing) - 1);
  return (bay + .5) * spacing;
}

// Frente da Biblioteca Central (térreo do B1): faixa azul com o nome ao longo de toda a fachada, porta de vidro
// sob o nome.
function addLibraryFront(group, edges, {facing, title, doorShift}, access, base = 0) {
  const edge = outermostEdge(edges, facing);
  if (!edge) return null;
  const door = libraryDoorAlong(edge, access, doorShift);
  const details = boxBatches(group);
  // `base`: altura do piso da Biblioteca (no platô, um andar acima da rua).
  const place = (along, y, out, w, h, depth, surface) => {
    const {x, z} = atEdge(edge, along, out);
    details.add(surface, w, h, depth, x, y + base, z, edge.yaw);
  };
  const frames = material('#3d4442');
  const glass = material('#3f5553', {roughness: .15, metalness: .3});
  // Porta de vidro com caixilhos.
  place(door, 1.45, .3, 5.2, 2.9, .2, glass);
  for (const d of [-2.6, -1.3, 0, 1.3, 2.6]) place(door + d, 1.45, .42, .1, 2.9, .1, frames);
  place(door, 2.92, .42, 5.3, .1, .12, frames);
  // Faixa azul contínua com o nome centrado sobre a porta.
  const length = edge.length + .2;
  const map = bandTexture(title, length / .95, (door + .1) / length);
  const band = new THREE.Mesh(new THREE.BoxGeometry(length, .95, .3), [
    ...Array(4).fill(material('#2638a8')),
    map ? new THREE.MeshStandardMaterial({map, roughness: .6}) : material('#2638a8'),
    material('#2638a8'),
  ]);
  const bandAt = atEdge(edge, edge.length / 2, .72);
  band.position.set(bandAt.x, base + 3.55, bandAt.z);
  band.rotation.y = edge.yaw;
  band.castShadow = true;
  group.add(band);
  details.flush();
  return {position: atEdge(edge, door, .9), outward: edge.outward};
}

// Faixa colorida contínua numa fachada (a faixa rosa entre andares do B1).
function addStripe(group, edges, {facing, y, color, height = .9}) {
  const edge = outermostEdge(edges, facing);
  if (!edge) return;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(edge.length + .2, height, .5), material(color));
  const at = atEdge(edge, edge.length / 2, .3);
  stripe.position.set(at.x, y, at.z);
  stripe.rotation.y = edge.yaw;
  stripe.castShadow = true;
  group.add(stripe);
}

// Frente do Bloco D: na fachada leste, entre os dois vértices, ficam lado a lado um pilar marrom alto com a letra do
// bloco, a entrada do primeiro letreiro, a torre de vidro espelhado, a entrada do segundo letreiro e outro pilar igual.
// A face é a mais externa voltada para `facing`; a sequência começa na ponta `from`.
const facings = {south: new THREE.Vector3(0, 0, 1), north: new THREE.Vector3(0, 0, -1),
  east: new THREE.Vector3(1, 0, 0), west: new THREE.Vector3(-1, 0, 0)};
// A face mais externa voltada para `facing` (num recorte em L há mais de uma face com a mesma orientação).
function outermostEdge(edges, facing) {
  const reach = (edge) => atEdge(edge, edge.length / 2).dot(facings[facing]);
  return edges.filter((candidate) => candidate.outward.dot(facings[facing]) > .8)
    .reduce((best, candidate) => !best || reach(candidate) > reach(best) ? candidate : best, null);
}

// Fachada do Bloco E voltada para o D (foto do usuário): parede bege com frisos finos a cada meio andar, janelas
// estreitas em pares dos dois lados, e no centro uma pele de vidro espelhado em 3 faixas altas entre 4 pilastras
// marrom-rosadas com frisos claros, que sobem acima da platibanda. A entrada do bloco fica nessa face, no térreo do
// vão de vidro do meio (pedido de 2026-12-14), só como ponto de entrada, sem porta desenhada.
function addGlassFront(group, edges, {facing}, height) {
  const edge = outermostEdge(edges, facing);
  if (!edge) return null;
  const {length} = edge;
  const details = boxBatches(group);
  const place = (along, y, out, w, h, d, surface, pitch = 0) => {
    const {x, z} = atEdge(edge, along, out);
    details.add(surface, w, h, d, x, y, z, edge.yaw, pitch);
  };
  const groove = material('#b8ad92');
  const plinth = material('#c4bba2');
  const pilaster = material('#8c6f69');
  const light = material('#e6dcc8');
  const mirror = material('#8098a6', {roughness: .08, metalness: .45});
  const mullion = material('#353b3c');
  const dark = material('#2e3637', {roughness: .3});
  const sill = material('#e1d8c4');
  const levels = Math.max(1, Math.round((height - .85) / FLOOR_HEIGHT));

  // Pele de vidro central: pilastras largas nas pontas, mais estreitas no meio.
  // Vãos de vidro: 2 painéis nos laterais e 4 no do meio.
  const widths = [2, 1.8, 1.3, 3.4, 1.3, 1.8, 2];
  const panelsIn = {1: 2, 3: 4, 5: 2};
  const total = widths.reduce((a, b) => a + b, 0);
  const glassStart = (length - total) / 2;
  let cursor = glassStart;
  widths.forEach((width, index) => {
    const center = cursor + width / 2;
    cursor += width;
    if (index % 2 === 0) {
      // Sobem do chão até um pouco acima da platibanda, como na foto.
      const top = height + 2.1;
      place(center, top / 2, .45, width, top, .9, pilaster);
      for (let y = 1.75; y < top - .3; y += 1.75) place(center, y, .91, width + .02, .07, .04, light);
    } else {
      // O vidro acompanha as pilastras até acima do topo do bloco.
      const glassTop = height + 1.9;
      place(center, glassTop / 2 + .1, .12, width, glassTop - .2, .1, mirror);
      const panels = panelsIn[index];
      for (let panel = 1; panel < panels; panel++) {
        place(center - width / 2 + panel * width / panels, glassTop / 2 + .1, .19, .06, glassTop - .2, .06, mullion);
      }
      for (let y = .9; y < glassTop - .1; y += 1.15) place(center, y, .19, width, .05, .06, mullion);
      place(center, glassTop, .19, width, .08, .08, mullion);
    }
  });

  // Platibanda dessa face (o resto do bloco a recebe em buildArchitecture),
  // fora da pele de vidro, que passa por cima dela.
  const parapet = material('#d6ceb6');
  place(glassStart / 2, height + .45, .03, glassStart, .9, .38, parapet);
  place(length - glassStart / 2, height + .45, .03, glassStart, .9, .38, parapet);
  // Arremate marrom no topo da platibanda, o mesmo padrão dos outros blocos.
  const cap = material('#6e5250');
  place(glassStart / 2 - .05, height + .93, .03, glassStart + .1, .14, .46, cap);
  place(length - glassStart / 2 + .05, height + .93, .03, glassStart + .1, .14, .46, cap);
  // Frisos horizontais finos e embasamento, fora da pele de vidro.
  for (const [from, to] of [[0, glassStart], [glassStart + total, length]]) {
    const span = to - from;
    if (span < .5) continue;
    const mid = (from + to) / 2;
    place(mid, .3, .04, span, .6, .1, plinth);
    for (let y = 1.75; y < height - .4; y += 1.75) place(mid, y, .03, span, .06, .07, groove);
  }

  // Janelas estreitas em pares: grupo externo (alta no último andar) e grupo interno (altas nos andares de cima).
  const side = glassStart;
  const groups = [
    {at: side * .38, tall: (level) => level === levels - 1},
    {at: side * .78, tall: (level) => level > 0},
  ];
  for (const mirrorSide of [false, true]) {
    for (const {at, tall} of groups) {
      const center = mirrorSide ? length - at : at;
      for (let level = 0; level < levels; level++) {
        const h = tall(level) ? 2.5 : 1.5;
        const y = level * FLOOR_HEIGHT + (tall(level) ? 1.85 : 2.05);
        for (const offset of [-.72, .72]) {
          place(center + offset, y, .03, .85, h, .1, dark);
          place(center + offset, y - h / 2 - .05, .07, 1, .08, .14, sill);
          place(center + offset, y, .08, .04, h, .03, mullion);
        }
      }
    }
  }
  // A entrada (só o ponto do mapa e da câmera, sem porta desenhada) fica no térreo do vão de vidro do meio.
  const middle = length / 2;
  details.flush();
  return {edge, entrance: {position: atEdge(edge, middle, 1.8), outward: edge.outward}};
}

// Letreiro azul do topo do Bloco H: "UniEVANGÉLICA | EAD" em branco, com o "EAD" separado por um traço vertical.
function eadSignTexture(title, subtitle, caption, aspect) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  // Altura limitada para a largura caber em 4096 px sem esticar o texto.
  canvas.height = Math.min(256, Math.floor(4096 / aspect));
  canvas.width = Math.round(canvas.height * aspect);
  const context = canvas.getContext('2d');
  // Chapa azul ondulada: fundo azul com nervuras verticais finas, como na foto.
  // Mesmo azul do letreiro do Bloco D.
  context.fillStyle = '#2a3fb3';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const rib = Math.max(6, canvas.height / 26);
  for (let x = 0; x < canvas.width; x += rib) {
    context.fillStyle = 'rgba(10, 20, 80, .12)';
    context.fillRect(x, 0, rib * .28, canvas.height);
    context.fillStyle = 'rgba(255, 255, 255, .03)';
    context.fillRect(x + rib * .5, 0, rib * .18, canvas.height);
  }
  context.fillStyle = '#ffffff';
  context.textBaseline = 'alphabetic';
  const titleFont = (size) => `900 ${size}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  const eadFont = (size) => `900 ${Math.round(size * .62)}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  const captionFont = (size) => `600 ${Math.round(size * .2)}px Arial, sans-serif`;
  // Pouco respiro: o texto ocupa quase toda a altura da chapa.
  let size = canvas.height * .82;
  const measure = () => {
    context.font = titleFont(size);
    const a = context.measureText(title).width;
    context.font = eadFont(size);
    const b = context.measureText(subtitle).width;
    context.font = captionFont(size);
    const c = caption ? context.measureText(caption).width : 0;
    return {title: a, right: Math.max(b, c), total: a + size * .5 + Math.max(b, c)};
  };
  while (measure().total > canvas.width * .84 && size > 12) size -= 2;
  const widths = measure();
  // O texto fica um pouco à direita do centro, como no letreiro real.
  let x = canvas.width * .54 - widths.total / 2;
  const base = canvas.height * .8;
  context.font = titleFont(size);
  context.fillText(title, x, base);
  x += widths.title + size * .22;
  // Barra vertical fina entre o nome e o EAD.
  context.fillRect(x, base - size * .78, Math.max(3, size * .03), size * .86);
  x += size * .26;
  context.font = eadFont(size);
  const eadBase = caption ? base - size * .26 : base;
  context.fillText(subtitle, x, eadBase);
  if (caption) {
    context.font = captionFont(size);
    context.fillText(caption, x + size * .02, base + size * .02);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

// Fachada de entrada do Bloco H (fotos de 2026-12-08): parede creme clara, 5 pilastras grafite do chão ao letreiro
// formando 4 vãos, faixas grafite entre os andares, janelas escuras quase quadradas nos andares de cima, térreo liso
// com a porta no centro e, no topo, o letreiro azul de filete vermelho "UniEVANGÉLICA | EAD" com "Educação a Distância"
// embaixo do EAD (foto de 2026-12-11). Acima do letreiro, uma fileira de refletores em hastes curvadas para a frente.
// Sem `title` (Bloco I, pedido de 2026-12-14) a fachada é a mesma, mas sem letreiro nem refletores: a parede e as
// pilastras sobem até o topo, com a platibanda e o arremate marrom dos outros blocos.
function addSignFront(group, edges, {facing, title, subtitle, caption, windows: perBay = [1, 2, 1, 1]}, height) {
  const edge = outermostEdge(edges, facing);
  if (!edge) return null;
  const {length} = edge;
  const details = boxBatches(group);
  const place = (along, y, out, w, h, d, surface, pitch = 0) => {
    const {x, z} = atEdge(edge, along, out);
    details.add(surface, w, h, d, x, y, z, edge.yaw, pitch);
  };
  // Mesma cor de parede dos outros blocos.
  const cream = material(blockColors.wall);
  const blinds = material('#6d5c4b', {roughness: .7});
  const steel = material('#5d6266', {roughness: .5, metalness: .4});
  const concrete = material('#b9b4a8');
  const doorBlue = material('#2f4fc0');
  // Pilastras e faixas no mesmo marrom padrão dos blocos.
  const graphite = material(blockColors.accent);
  const glass = material('#2d373c', {roughness: .2, metalness: .35});
  const frame = material('#3a3f42');
  const red = material('#d8394a');

  // O letreiro fica justo com o topo do prédio: o filete vermelho de cima termina na altura do arremate marrom da
  // platibanda (0,9 m de platibanda + 0,1 m de arremate acima da parede).
  const trim = .3;
  const plain = !title;
  const signTop = height + 1 - trim;
  const signBottom = plain ? height : signTop - 2.2;
  const levels = Math.max(1, Math.round((height - .85) / FLOOR_HEIGHT));
  // Pele creme da face, do chão até o letreiro.
  place(length / 2, signBottom / 2, .03, length, signBottom, .1, cream);

  // Porta no centro do bloco, com moldura grafite; a pilastra do meio começa logo acima dela.
  const door = length / 2;
  const doorTop = 2.6;
  place(door, doorTop / 2, .12, 2.4, doorTop, .14, frame);
  place(door, (doorTop - .1) / 2, .2, 2, doorTop - .1, .06, glass);
  place(door, (doorTop - .1) / 2, .25, .07, doorTop - .1, .05, frame);
  // Faixa azul na altura do puxador e bancos de concreto dos dois lados da entrada.
  place(door, 1.1, .25, 2, .12, .04, doorBlue);
  for (const side of [-1, 1]) {
    const along = door + side * 4.2;
    place(along, .42, 1.6, 1.9, .1, .5, concrete);
    for (const leg of [-.7, .7]) place(along + leg, .19, 1.6, .18, .38, .42, concrete);
  }

  // Pilastras grafite: 5, igualmente espaçadas, do chão até o letreiro.
  const spacing = length / 4;
  for (let i = 0; i <= 4; i++) {
    const along = Math.min(length - .3, Math.max(.3, i * spacing));
    const bottom = i === 2 ? doorTop : 0;
    place(along, (bottom + signBottom) / 2, .25, .6, signBottom - bottom, .5, graphite);
  }
  // Faixas grafite entre os andares.
  for (let level = 1; level < levels; level++) place(length / 2, level * FLOOR_HEIGHT, .12, length, .35, .22, graphite);

  // Janelas escuras quase quadradas nos andares de cima, em cada vão (térreo liso).
  perBay.forEach((count, bay) => {
    const from = bay * spacing + .3;
    const to = (bay + 1) * spacing - .3;
    const span = to - from;
    const w = count === 1 ? Math.min(2.1, span * .42) : Math.min(1.5, span * .3);
    for (let level = 1; level < levels; level++) {
      const y = level * FLOOR_HEIGHT + 1.85;
      if (y + 1 > signBottom) continue;
      for (let k = 0; k < count; k++) {
        const along = from + span * (k + 1) / (count + 1);
        place(along, y, .08, w + .14, 1.95, .1, frame);
        // No último andar as janelas têm persianas marrons fechadas; no do meio, vidro escuro.
        place(along, y, .12, w, 1.8, .06, level === levels - 1 ? blinds : glass);
        for (const dx of [-w / 4, 0, w / 4]) place(along + dx, y, .16, .035, 1.8, .03, frame);
        place(along, y - 1, .12, w + .2, .07, .18, cream);
      }
    }
  });

  if (plain) {
    // Platibanda creme com arremate marrom, como no resto do bloco.
    place(length / 2, height + .45, .03, length, .9, .38, cream);
    place(length / 2, height + .95, .03, length + .1, .14, .46, material('#6e5250'));
    for (let i = 0; i <= 4; i++) {
      const along = Math.min(length - .3, Math.max(.3, i * spacing));
      place(along, height + .45, .25, .6, .9, .5, graphite);
    }
    details.flush();
    return {edge, entrance: {position: atEdge(edge, door, .9), outward: edge.outward}};
  }

  // Letreiro azul com filete vermelho em volta, da largura da fachada.
  const signHeight = signTop - signBottom;
  const width = length + .2;
  const map = eadSignTexture(title, subtitle, caption, width / signHeight);
  const blue = new THREE.MeshStandardMaterial({color: '#2a3fb3', roughness: .6});
  const face = map ? new THREE.MeshStandardMaterial({map, roughness: .55, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: .35}) : blue;
  const sign = new THREE.Mesh(new THREE.BoxGeometry(width, signHeight, .3), [blue, blue, blue, blue, face, blue]);
  const at = atEdge(edge, length / 2, .45);
  sign.position.set(at.x, (signBottom + signTop) / 2, at.z);
  sign.rotation.y = edge.yaw;
  sign.castShadow = true;
  group.add(sign);
  place(length / 2, signTop + trim / 2, .45, width + trim * 2, trim, .4, red);
  // O filete vermelho fica no topo e nas laterais; embaixo o letreiro encosta na faixa grafite.
  place(length / 2, signBottom - .1, .2, length, .2, .3, graphite);
  place(-.1 - trim / 2, (signBottom + signTop) / 2, .45, trim, signHeight, .4, red);
  place(length + .1 + trim / 2, (signBottom + signTop) / 2, .45, trim, signHeight, .4, red);

  // Refletores: hastes finas presas atrás do letreiro, subindo e curvando para a frente, com a luminária na ponta.
  const lamps = Math.max(4, Math.round(length / 2));
  const pole = 2.3;
  const lean = .55;
  for (let k = 0; k < lamps; k++) {
    const along = (k + .5) * length / lamps;
    const rise = pole * Math.cos(lean);
    const reach = pole * Math.sin(lean);
    place(along, signTop + .1 + rise / 2, .25 + reach / 2, .06, pole, .06, steel, lean);
    place(along, signTop + .1 + rise + .05, .25 + reach + .12, .22, .12, .34, steel, 1.1);
  }
  details.flush();
  return {edge, entrance: {position: atEdge(edge, door, .9), outward: edge.outward}};
}

// Face de entrada do Bloco J (foto de 2026-12-14): painéis lisos (na foto, com uma pintura, que não é reproduzida)
// entre pilastras marrons e, no meio da face (pedido de 2026-12-14), um vão estreito com a porta de vidro dos Blocos
// H e I, sem bancos, e uma coluna de janelas, uma por andar, acima dela.
function addColumnFront(group, edges, {facing, end = 'east'}, height) {
  const edge = outermostEdge(edges, facing);
  if (!edge) return null;
  const {length} = edge;
  const details = boxBatches(group);
  // `along` contado a partir da ponta oposta a `end`.
  const startFirst = edge.start.dot(facings[end]) < atEdge(edge, length).dot(facings[end]);
  const place = (along, y, out, w, h, d, surface) => {
    const {x, z} = atEdge(edge, startFirst ? along : length - along, out);
    details.add(surface, w, h, d, x, y, z, edge.yaw);
  };
  const cream = material(blockColors.wall);
  const accent = material(blockColors.accent);
  const plinth = material(blockColors.base);
  const frame = material('#3a3f42');
  const glass = material('#2d373c', {roughness: .2, metalness: .35});
  const levels = Math.max(1, Math.round((height - .85) / FLOOR_HEIGHT));
  const bay = 4.3;
  const door = length / 2;
  const doorTop = 2.6;

  place(length / 2, height / 2, .03, length, height, .1, cream);
  place(length / 2, .34, .05, length, .68, .32, plinth);
  // Platibanda com arremate marrom, como nos outros blocos.
  place(length / 2, height + .45, .03, length, .9, .38, cream);
  place(length / 2, height + .95, .03, length + .1, .14, .46, accent);
  // Pilastras: nas duas quinas e dos dois lados do vão da entrada.
  for (const along of [.3, door - bay / 2, door + bay / 2, length - .3]) {
    place(along, (height + .9) / 2, .25, .62, height + .9, .5, accent);
  }
  // Porta de vidro igual à dos Blocos H e I.
  place(door, doorTop / 2, .3, 2.4, doorTop, .14, frame);
  place(door, (doorTop - .1) / 2, .38, 2, doorTop - .1, .06, glass);
  place(door, (doorTop - .1) / 2, .43, .07, doorTop - .1, .05, frame);
  place(door, 1.1, .43, 2, .12, .04, material('#2f4fc0'));
  // Coluna de janelas acima da porta, uma por andar.
  for (let level = 1; level < levels; level++) {
    const y = level * FLOOR_HEIGHT + 1.85;
    place(door, y, .08, 1.9, 1.75, .1, frame);
    place(door, y, .12, 1.7, 1.6, .06, glass);
    place(door, y, .16, .04, 1.6, .03, frame);
    place(door, y - .9, .12, 2.1, .07, .18, cream);
  }
  details.flush();
  const {x, z} = atEdge(edge, startFirst ? door : length - door, .9);
  return {edge, entrance: {position: new THREE.Vector3(x, 0, z), outward: edge.outward}};
}

// Face leste do B1 e da Biblioteca abaixo dele, do lado do B2 (foto de 2026-12-15): parede bege lisa entre pilastras
// marrons finas, em 5 vãos contados a partir da ponta `from`. Os dois primeiros formam um volume um pouco saliente,
// na altura da platibanda (sem passar do bloco, pedido de 2026-12-15); o terceiro, estreito, tem uma coluna de janelas baixas e largas, uma por andar; os dois
// últimos são lisos, e no térreo do quarto (só no volume de baixo, `door`) fica uma porta de serviço cinza.
const SLIT_BAYS = [.25, .25, .12, .2, .18];
function addSlitFront(group, edges, {facing, from = 'south', door = false, walk, top: raised = false}, bottom, height) {
  const edge = outermostEdge(edges, facing);
  if (!edge) return null;
  const {length} = edge;
  const details = boxBatches(group);
  const startFirst = edge.start.dot(facings[from]) > atEdge(edge, length).dot(facings[from]);
  const place = (along, y, out, w, h, d, surface) => {
    const {x, z} = atEdge(edge, startFirst ? along : length - along, out);
    details.add(surface, w, h, d, x, y, z, edge.yaw);
  };
  const cream = material(blockColors.wall);
  const accent = material(blockColors.accent);
  const frame = material('#3a3f42');
  const glass = material('#2d373c', {roughness: .2, metalness: .35});
  const wall = height - bottom;
  const levels = Math.max(1, Math.round(wall / FLOOR_HEIGHT));
  const marks = SLIT_BAYS.reduce((list, fraction) => [...list, list.at(-1) + fraction * length], [0]);
  const bay = (index) => [marks[index], marks[index + 1]];

  place(length / 2, bottom + wall / 2, .03, length, wall, .1, cream);
  // Volume saliente dos dois primeiros vãos; no volume de cima ele vai até a platibanda.
  const [boxFrom, boxTo] = [marks[0], marks[2]];
  const boxTop = raised ? height + .9 : height;
  place((boxFrom + boxTo) / 2, (bottom + boxTop) / 2, .25, boxTo - boxFrom, boxTop - bottom, .5, cream);
  if (raised) {
    place((boxFrom + boxTo) / 2, height + .95, .25, boxTo - boxFrom + .1, .14, .56, accent);
    // Resto da face: platibanda com arremate marrom.
    place((boxTo + length) / 2, height + .45, .03, length - boxTo, .9, .38, cream);
    place((boxTo + length) / 2, height + .95, .03, length - boxTo + .1, .14, .46, accent);
  }
  const pilasterTop = raised ? height + .9 : height;
  for (const [index, along] of marks.entries()) {
    const at = Math.min(length - .2, Math.max(.2, along));
    const onBox = index <= 2;
    const top = onBox && raised ? boxTop : pilasterTop;
    place(at, (bottom + top) / 2, onBox ? .55 : .25, .4, top - bottom, .5, accent);
  }
  // Coluna de janelas baixas e largas no vão estreito.
  const [slitFrom, slitTo] = bay(2);
  const slitWidth = (slitTo - slitFrom) * .78;
  for (let level = 0; level < levels; level++) {
    const y = bottom + level * FLOOR_HEIGHT + 2.1;
    place((slitFrom + slitTo) / 2, y, .08, slitWidth + .14, .8, .1, frame);
    place((slitFrom + slitTo) / 2, y, .12, slitWidth, .66, .06, glass);
  }
  let entrance = null;
  if (door) {
    const [doorFrom, doorTo] = bay(3);
    const along = (doorFrom + doorTo) / 2;
    place(along, bottom + 1.2, .1, 1.5, 2.4, .1, material('#8c9396', {metalness: .3, roughness: .5}));
    place(along, bottom + 2.45, .1, 1.7, .12, .14, frame);
    // `walk`: calçada de concreto rente à face, da porta até `walk` metros da outra ponta (topo da escada do platô).
    if (walk !== undefined) {
      const [walkFrom, walkTo] = [along - 1, length - walk];
      place((walkFrom + walkTo) / 2, bottom - .27, .9, walkTo - walkFrom, .6, 1.8, material('#b9b4a8'));
    }
    const {x, z} = atEdge(edge, startFirst ? along : length - along, .9);
    entrance = {position: new THREE.Vector3(x, 0, z), outward: edge.outward};
  }
  details.flush();
  return {edge, entrance};
}

// Lateral do Bloco C junto à Clínica (fotos de 2026-12-08): parede creme lisa entre duas pilastras marrons largas só
// nas pontas, platibanda marrom alta no topo com uma fita contínua de vidro espelhado logo abaixo, uma coluna central de
// janelas fechadas pequenas (uma por lance da escada) e, no térreo, uma porta sob uma marquise fina de concreto.
function addStairFront(group, edges, {facing}, height) {
  const edge = outermostEdge(edges, facing);
  if (!edge) return null;
  const {length} = edge;
  const index = edges.indexOf(edge);
  const previous = edges[(index - 1 + edges.length) % edges.length];
  const next = edges[(index + 1) % edges.length];
  const details = boxBatches(group);
  const place = (target, along, y, out, w, h, d, surface, pitch = 0) => {
    const {x, z} = atEdge(target, along, out);
    details.add(surface, w, h, d, x, y, z, target.yaw, pitch);
  };
  const brown = material('#6e5250');
  const cream = material('#e4dcc8');
  const mirror = material('#8fa9bc', {roughness: .08, metalness: .45});
  const frame = material('#2b3132');
  const dark = material('#2a3436', {roughness: .25, metalness: .3});
  const slab = material('#ebe5d6');
  const plinth = material('#c4bba2');

  const bandBottom = height - 1.5;
  const bandTop = height + 1;
  const ribbonBottom = bandBottom - 1.4;
  const pier = 1.8;

  // Pilastras largas nas duas pontas, dobrando a quina para as faces compridas.
  for (const along of [pier / 2, length - pier / 2]) place(edge, along, bandTop / 2, .28, pier, bandTop, .56, brown);
  const wrap = .8;
  if (previous.length > pier * 2) place(previous, previous.length - wrap / 2, bandTop / 2, .28, wrap, bandTop, .56, brown);
  if (next.length > pier * 2) place(next, wrap / 2, bandTop / 2, .28, wrap, bandTop, .56, brown);

  // Platibanda marrom alta e, embaixo dela, a fita de vidro espelhado de ponta a ponta.
  const inner = length - pier * 2;
  place(edge, length / 2, (bandBottom + bandTop) / 2, .2, inner, bandTop - bandBottom, .4, brown);
  place(edge, length / 2, (ribbonBottom + bandBottom) / 2, .08, inner, bandBottom - ribbonBottom, .1, mirror);
  const panes = Math.max(4, Math.round(inner / 1.25));
  for (let pane = 1; pane < panes; pane++) {
    place(edge, pier + pane * inner / panes, (ribbonBottom + bandBottom) / 2, .15, .06, bandBottom - ribbonBottom, .06, frame);
  }
  place(edge, length / 2, (ribbonBottom + bandBottom) / 2, .15, inner, .05, .06, frame);
  place(edge, length / 2, ribbonBottom - .04, .12, inner, .08, .14, frame);
  place(edge, length / 2, .3, .04, inner, .6, .1, plinth);

  // Coluna de janelas no centro da face, uma por lance da escada: fechadas, no mesmo vidro espelhado em grade da fita
  // do topo.
  const column = length / 2;
  // Sempre três janelas (pedido de 2026-12-12), maiores e distribuídas por igual entre a marquise e a fita do topo.
  const w = 1.9;
  const h = 1.8;
  const low = 3.2;
  const high = ribbonBottom - .4;
  const gap = (high - low - 3 * h) / 3;
  for (const y of [0, 1, 2].map((k) => low + gap / 2 + h / 2 + k * (h + gap))) {
    place(edge, column, y, .04, w + .12, h + .12, .1, frame);
    place(edge, column, y, .08, w, h, .1, mirror);
    place(edge, column, y, .15, .06, h, .06, frame);
    place(edge, column, y, .15, w, .05, .06, frame);
    place(edge, column, y - h / 2 - .06, .1, w + .25, .07, .2, slab);
  }

  // Porta estreita no térreo, no mesmo eixo das janelas, com a marquise fina centrada sobre ela.
  const door = column;
  place(edge, door, 1.1, .05, 1.1, 2.2, .1, frame);
  place(edge, door, 1.05, .09, .9, 2.05, .05, dark);
  const canopy = 4.2;
  place(edge, door, 2.75, .7, canopy, .16, 1.4, slab);
  place(edge, door, 2.83, 1.4, canopy, .32, .06, slab);
  details.flush();
  return {edge, entrance: {position: atEdge(edge, door, .9), outward: edge.outward}};
}

// Face leste do B2, voltada para a avenida ao lado da Clínica (fotos de 2026-12-11): parede creme em placas entre
// pilastras marrons iguais nas pontas, uma fileira de placas cada, platibanda marrom alta, uma coluna de 4 janelas (do 2º ao 5º
// andar) com placas cinza entre elas e uma escada metálica preta que sobe da calçada direto para a porta do 2º andar,
// onde fica a Biblioteca. A escada tem dois lances paralelos à parede que se encontram num patamar e um lance central
// até a porta. A face vai do chão da rua ao topo, cobrindo também a Biblioteca e o térreo do B2.
// `door` e `windows` são as distâncias (m) da ponta esquerda da face, vista de fora, ao eixo da porta e das janelas.
function addOuterStairFront(group, edges, {facing, door: doorAt, windows: windowsAt, leftPier = 1.5, rightPier = 1.5}, height) {
  const edge = outermostEdge(edges, facing);
  if (!edge) return null;
  const {length} = edge;
  // Sem `windows`, a coluna de janelas fica no centro da face, entre pilastras iguais; `door` posiciona a porta e a escada.
  const center = leftPier + (length - leftPier - rightPier) / 2;
  const door = doorAt ?? center;
  const windows = windowsAt ?? center;
  const index = edges.indexOf(edge);
  const details = boxBatches(group);
  const place = (target, along, y, out, w, h, d, surface, pitch = 0, roll = 0) => {
    const {x, z} = atEdge(target, along, out);
    details.add(surface, w, h, d, x, y, z, target.yaw, pitch, roll);
  };
  const brown = material('#6e5250');
  const cream = material('#ddd3ba');
  const joint = material('#b9b09a');
  const brownJoint = material('#5b4443');
  const louver = material('#d3d5d0');
  const louverLine = material('#a9aca7');
  const frame = material('#2b3132');
  const glass = material('#40575a', {roughness: .2, metalness: .3});
  const frosted = material('#c9d0cf', {roughness: .5});
  const steel = material('#1f2223', {roughness: .5, metalness: .4});
  const tread = material('#7b7d7b', {roughness: .8});
  const lit = material('#f3d08c', {emissive: '#e0a94e', emissiveIntensity: .55});
  const lamp = material('#fff4d6', {emissive: '#ffe2a0', emissiveIntensity: .9});

  const bandBottom = height - 1.5;
  const bandTop = height + 1;
  // Pele creme de ponta a ponta, cobrindo as paredes dos volumes de trás.
  place(edge, length / 2, bandBottom / 2, .06, length, bandBottom, .12, cream);
  // Juntas das placas: horizontais a cada meio andar, verticais a cada ~1,5 m.
  const cols = Math.max(4, Math.round((length - leftPier - rightPier) / 1.5));
  const colWidth = (length - leftPier - rightPier) / cols;
  for (let k = 1; k < cols; k++) place(edge, leftPier + k * colWidth, bandBottom / 2, .13, .05, bandBottom, .03, joint);
  for (let y = FLOOR_HEIGHT / 2; y < bandBottom - .2; y += FLOOR_HEIGHT / 2) {
    place(edge, length / 2, y, .13, length, .05, .03, joint);
  }

  // Pilastras marrons nas pontas (dobrando a quina) e platibanda marrom alta no topo, também em placas.
  place(edge, leftPier / 2, bandTop / 2, .28, leftPier, bandTop, .56, brown);
  place(edge, length - rightPier / 2, bandTop / 2, .28, rightPier, bandTop, .56, brown);
  place(edge, length / 2, (bandBottom + bandTop) / 2, .2, length - .2, bandTop - bandBottom, .4, brown);
  for (let y = FLOOR_HEIGHT / 2; y < bandTop - .3; y += FLOOR_HEIGHT / 2) {
    for (const [from, to] of [[0, leftPier], [length - rightPier, length]]) place(edge, (from + to) / 2, y, .57, to - from, .05, .02, brownJoint);
  }

  // Coluna de janelas: faixa de placas cinza com frisos do 2º andar ao topo e uma janela basculante por andar.
  const ww = 1.9;
  place(edge, windows, (FLOOR_HEIGHT + bandBottom) / 2 - .15, .1, ww + .5, bandBottom - FLOOR_HEIGHT + .3, .1, louver);
  for (let y = FLOOR_HEIGHT - .3; y < bandBottom; y += .25) place(edge, windows, y, .16, ww + .5, .03, .03, louverLine);
  for (let level = 1; level <= 4; level++) {
    const floor = level * FLOOR_HEIGHT;
    const [bottom, top] = [floor + .8, Math.min(floor + 2.75, bandBottom - .1)];
    const mid = (bottom + top) / 2;
    place(edge, windows, mid, .14, ww + .14, top - bottom + .14, .1, frame);
    place(edge, windows, mid, .2, ww, top - bottom, .06, glass);
    place(edge, windows, mid, .25, .06, top - bottom, .05, frame);
    for (let row = 1; row < 3; row++) {
      const y = bottom + row * (top - bottom) / 3;
      place(edge, windows, y, .25, ww, .05, .05, frame);
      // Vidros basculantes abertos para fora.
      place(edge, windows, y - .22, .33, ww - .1, .42, .03, glass, -.35);
    }
    place(edge, windows, bottom - .06, .2, ww + .3, .08, .25, louver);
    // No 2º andar, uma placa de vidro fosco embaixo da janela.
    if (level === 1) place(edge, windows, (floor - .2 + bottom - .1) / 2, .2, ww, bottom - .1 - floor + .2, .06, frosted);
  }

  // Porta do 2º andar, recuada e iluminada por dentro, com a arandela em cima.
  const doorWidth = 1.3;
  const doorTop = FLOOR_HEIGHT + 2.4;
  place(edge, door, (FLOOR_HEIGHT + doorTop) / 2, .13, doorWidth + .16, doorTop - FLOOR_HEIGHT + .08, .04, frame);
  place(edge, door, (FLOOR_HEIGHT + doorTop) / 2, .16, doorWidth, doorTop - FLOOR_HEIGHT, .04, lit);
  place(edge, door, doorTop + .3, .22, .25, .16, .2, lamp);

  // Escada: patamar junto à porta, lance central perpendicular à parede até o patamar intermediário e dois lances
  // paralelos à parede descendo dele para os dois lados. Estrutura e guarda-corpos em aço preto.
  // Lance central com 10 degraus; os laterais, mais compridos, com 11 (contados nas fotos).
  const rise = FLOOR_HEIGHT / 20;
  const lowerSteps = 11;
  const lowerRise = FLOOR_HEIGHT / 2 / lowerSteps;
  const run = .3;
  const flight = 1.3;
  const half = FLOOR_HEIGHT / 2;
  const span = 10 * run;
  const topDepth = 1.2;
  const midOut = topDepth + span;
  const midDepth = 1.4;
  const midCenter = midOut + midDepth / 2;
  const midWidth = flight + .2;
  const angle = Math.atan2(rise, run);
  const stringer = Math.hypot(span, half);
  const lowerSpan = lowerSteps * run;
  const lowerAngle = Math.atan2(lowerRise, run);
  const lowerStringer = Math.hypot(lowerSpan, half);
  // Patamar de cima e patamar intermediário (com pilares até o chão).
  place(edge, door, FLOOR_HEIGHT - .1, .15 + topDepth / 2, flight + .2, .2, topDepth, steel);
  place(edge, door, half - .1, midCenter, midWidth, .2, midDepth, steel);
  place(edge, door, half - .02, midCenter, midWidth - .1, .04, midDepth - .1, tread);
  for (const side of [-1, 1]) {
    for (const out of [midOut + .1, midOut + midDepth - .1]) place(edge, door + side * (midWidth / 2 - .08), half / 2, out, .1, half, .1, steel);
    place(edge, door + side * (flight / 2 + .05), FLOOR_HEIGHT / 2, topDepth + .1, .1, FLOOR_HEIGHT, .1, steel);
  }
  // Lance central: sobe do patamar intermediário (longe da parede) até a porta.
  for (let step = 0; step < 10; step++) {
    const y = half + (step + 1) * rise;
    place(edge, door, y - .03, midOut - (step + .5) * run, flight, .06, run + .02, tread);
  }
  for (const side of [-1, 1]) {
    place(edge, door + side * (flight / 2 + .03), (half + FLOOR_HEIGHT) / 2 - .15, topDepth + span / 2, .06, .3, stringer, steel, angle);
  }
  // Lances laterais: descem do patamar intermediário, paralelos à parede, para a esquerda e para a direita.
  const lowerCenter = midCenter;
  for (const side of [-1, 1]) {
    const start = door + side * midWidth / 2;
    for (let step = 0; step < lowerSteps; step++) {
      const y = half - step * lowerRise;
      place(edge, start + side * (step + .5) * run, y - .03, lowerCenter, run + .02, .06, flight, tread);
    }
    for (const out of [lowerCenter - flight / 2 - .03, lowerCenter + flight / 2 + .03]) {
      place(edge, start + side * lowerSpan / 2, half / 2 - .15, out, lowerStringer, .3, .06, steel, 0, -side * lowerAngle);
    }
  }

  // Guarda-corpos: montantes e cinco barras paralelas à inclinação de cada lance.
  const railHeight = 1.05;
  const bars = [.25, .45, .65, .85, railHeight];
  const sloped = (fromAlong, fromOut, fromY, toAlong, toOut, toY) => {
    const dAlong = toAlong - fromAlong;
    const dOut = toOut - fromOut;
    const dy = toY - fromY;
    const along = (fromAlong + toAlong) / 2;
    const out = (fromOut + toOut) / 2;
    for (const bar of bars) {
      const y = (fromY + toY) / 2 + bar;
      if (Math.abs(dOut) > Math.abs(dAlong)) place(edge, along, y, out, .04, .04, Math.hypot(dOut, dy), steel, Math.atan2(-dy, dOut) * Math.sign(1));
      else place(edge, along, y, out, Math.hypot(dAlong, dy), .04, .04, steel, 0, Math.atan2(dy, dAlong));
    }
    const posts = Math.max(1, Math.round(Math.hypot(dAlong, dOut) / 1.4));
    for (let k = 0; k <= posts; k++) {
      const t = k / posts;
      place(edge, fromAlong + dAlong * t, fromY + dy * t + railHeight / 2, fromOut + dOut * t, .05, railHeight, .05, steel);
    }
  };
  for (const side of [-1, 1]) {
    const edgeAlong = door + side * (flight / 2 + .03);
    sloped(edgeAlong, topDepth, FLOOR_HEIGHT, edgeAlong, midOut, half);
    const start = door + side * midWidth / 2;
    for (const out of [lowerCenter - flight / 2 - .03, lowerCenter + flight / 2 + .03]) {
      sloped(start, out, half, start + side * lowerSpan, out, 0);
    }
  }
  // Guarda-corpo na borda de fora do patamar intermediário.
  sloped(door - midWidth / 2, midOut + midDepth, half, door + midWidth / 2, midOut + midDepth, half);
  details.flush();
  return {edge, entrance: {position: atEdge(edge, door, midOut + midDepth + 1.2), outward: edge.outward}};
}

// Texto branco sobre fundo transparente (letreiro pequeno colado no vidro).
function glassTextTexture(text, aspect) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.height = 96;
  canvas.width = Math.round(96 * aspect);
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = 'bold 58px Arial, sans-serif';
  context.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width - 20);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// As faces da frente da Clínica Odontológica: a fachada principal voltada para `facing` e as faces da ponta em
// ângulo ("proa") que saem dela.
function clinicEdges(edges, facing) {
  const front = edges.filter((edge) => edge.outward.dot(facings[facing]) > .3);
  const main = front.reduce((best, edge) => !best || edge.length > best.length ? edge : best, null);
  return {main, front};
}

// Clínica Odontológica de Ensino (fotos do usuário): fachada bege com 3 colunas de janelas escuras em grade e painéis
// claros entre os andares; no topo, uma faixa azul larga com o nome em branco e filete vermelho em cima, que segue
// pela ponta em ângulo. A ponta é toda de vidro escuro em grade, com a entrada e um letreiro pequeno no vidro.
// Caixa ao longo de uma face com as pontas em meia-esquadria: `turns` dá o ângulo de giro (com sinal, positivo
// numa quina convexa) para a face anterior e a seguinte, e cada vértice avança/recua conforme a distância à parede.
function miteredBox(edge, {y, height, from, to, turns: [before, after]}, materials) {
  const depth = to - from;
  const geometry = new THREE.BoxGeometry(edge.length, height, depth);
  const position = geometry.attributes.position;
  const center = (from + to) / 2;
  for (let i = 0; i < position.count; i++) {
    const distance = center + position.getZ(i);
    const x = position.getX(i) < 0
      ? -edge.length / 2 - distance * Math.tan(before / 2)
      : edge.length / 2 + distance * Math.tan(after / 2);
    position.setX(i, x);
  }
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, materials);
  const at = atEdge(edge, edge.length / 2, center);
  mesh.position.set(at.x, y, at.z);
  mesh.rotation.y = edge.yaw;
  mesh.castShadow = true;
  return mesh;
}

// Giro com sinal entre duas faces seguidas (positivo quando a quina é convexa, para fora).
function cornerTurn(previous, next) {
  if (!previous || !next) return 0;
  const angle = Math.acos(THREE.MathUtils.clamp(previous.along.dot(next.along), -1, 1));
  return next.along.dot(previous.outward) < 0 ? angle : -angle;
}

function addClinicFront(group, edges, {facing, title, doorSign}, height) {
  const {main, front} = clinicEdges(edges, facing);
  if (!main) return null;
  const details = boxBatches(group);
  const place = (edge, along, y, out, w, h, d, surface) => {
    const {x, z} = atEdge(edge, along, out);
    details.add(surface, w, h, d, x, y, z, edge.yaw);
  };
  const blue = material('#2340b0');
  const red = material('#e2445a');
  const glass = material('#3d4c52', {roughness: .1, metalness: .45});
  const frame = material('#151a1b');
  const steel = material('#9aa3a3', {metalness: .3});
  const panel = material('#ece7da');
  const groove = material('#cfc8b6');
  const plinth = material('#c4bba2');
  const bandBottom = height - 1.05;
  const bandTop = height + .75;
  const bandMid = (bandBottom + bandTop) / 2;
  const bandHeight = bandTop - bandBottom;

  // Coluna de janelas escuras (térreo e 1º andar) com painel claro frisado entre elas.
  const windowColumn = (edge, along, width, double) => {
    for (const level of [0, 1]) {
      const y = level * FLOOR_HEIGHT + 1.85;
      place(edge, along, y, .05, width + .16, 2.4 + .16, .1, frame);
      place(edge, along, y, .11, width, 2.4, .04, glass);
      if (double) place(edge, along, y, .15, .07, 2.4, .05, frame);
      place(edge, along, y + .25, .15, width, .07, .05, frame);
    }
    place(edge, along, 3.55, .07, width + .16, 1.1, .08, panel);
    for (const dy of [-.3, 0, .3]) place(edge, along, 3.55 + dy, .12, width + .16, .03, .03, groove);
  };

  const inFront = new Set(front);
  const neighbour = (edge, step) => {
    const other = edges[(edges.indexOf(edge) + step + edges.length) % edges.length];
    return inFront.has(other) ? other : null;
  };
  for (const edge of front) {
    const {length} = edge;
    const isMain = edge === main;
    // Lateral reta da ponta (junto ao B2): parede normal do bloco, sem vidro.
    const isSide = !isMain && edge.outward.dot(facings[facing]) > .95;
    // Faixa azul e filete vermelho em cima, com as quinas em meia-esquadria.
    const turns = [cornerTurn(neighbour(edge, -1), edge), cornerTurn(edge, neighbour(edge, 1))];
    const map = isMain ? bandTexture(title, length / bandHeight, .5, '#2340b0') : null;
    group.add(miteredBox(edge, {y: bandMid, height: bandHeight, from: .15, to: .55, turns}, [
      ...Array(4).fill(blue),
      map ? new THREE.MeshStandardMaterial({map, roughness: .6}) : blue,
      blue,
    ]));
    group.add(miteredBox(edge, {y: bandTop + .11, height: .22, from: .15, to: .65, turns}, red));
    // Filete vermelho descendo na ponta da faixa, junto ao bloco vizinho.
    if (isMain) place(edge, length - .15, bandMid, .45, .3, bandHeight + .2, .5, red);

    if (isMain) {
      // Três colunas de janelas escuras em grade, com painel claro entre os andares: a da esquerda (junto à
      // ponta de vidro) é estreita, de uma folha; a do meio e a da direita são duplas.
      place(edge, length / 2, .3, .04, length, .6, .1, plinth);
      for (const [fraction, double] of [[.2, false], [.5, true], [.8, true]]) {
        const along = length * fraction;
        const width = double ? Math.min(2.8, length * .23) : Math.min(1.35, length * .12);
        windowColumn(edge, along, width, double);
      }
    } else if (isSide) {
      // Lateral à esquerda da ponta de vidro: uma janela dupla por andar, centralizada.
      place(edge, length / 2, .3, .04, length, .6, .1, plinth);
      windowColumn(edge, length / 2, Math.min(2.2, length - .6), true);
    } else {
      // Ponta de vidro escuro em grade, do chão até a faixa azul.
      const top = bandBottom;
      place(edge, length / 2, top / 2, .08, length + .2, top, .12, glass);
      const columns = Math.max(1, Math.round(length / 1.25));
      for (let c = 0; c <= columns; c++) place(edge, c * length / columns, top / 2, .16, .07, top, .06, frame);
      for (let y = 1.4; y < top; y += 1.4) place(edge, length / 2, y, .16, length, .06, .06, frame);
      // Coluna metálica na quina da ponta.
      place(edge, length, top / 2, .2, .22, top, .22, steel);
    }
  }

  // Entrada: na face da ponta encostada na fachada principal (a que termina onde ela começa).
  const doorEdge = front.find((edge) => edge !== main && edge.start.clone().addScaledVector(edge.along, edge.length)
    .distanceTo(main.start) < .5) ?? front.find((edge) => edge !== main);
  let entrance = null;
  if (doorEdge) {
    const along = doorEdge.length / 2;
    place(doorEdge, along, 1.3, .2, 2.2, 2.6, .08, material('#1d2526', {roughness: .1, metalness: .4}));
    place(doorEdge, along, 2.65, .26, 2.5, .12, .12, steel);
    for (const side of [-1.18, 0, 1.18]) place(doorEdge, along + side, 1.3, .26, .09, 2.6, .09, steel);
    const map = glassTextTexture(doorSign, 9);
    if (map) {
      const signWidth = Math.min(doorEdge.length - .2, 3.4);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(signWidth, signWidth / 9),
        new THREE.MeshStandardMaterial({map, transparent: true, roughness: .5}));
      const at = atEdge(doorEdge, along, .25);
      sign.position.set(at.x, 3.1, at.z);
      sign.rotation.y = doorEdge.yaw;
      group.add(sign);
    }
    entrance = {position: atEdge(doorEdge, along, .9), outward: doorEdge.outward};
  }
  details.flush();
  return entrance;
}

function addFrontEntrances(group, edges, {facing, from, entrances, label}) {
  const edge = outermostEdge(edges, facing);
  if (!edge) return null;
  const fromStart = edge.start.dot(facings[from]) >= atEdge(edge, edge.length).dot(facings[from]);
  const along = (distance) => fromStart ? distance : edge.length - distance;
  const details = boxBatches(group);
  const brick = material('#8a5546');
  const glass = material('#8fb0bb', {roughness: .1, metalness: .35});
  const darkGlass = material('#3e5359', {roughness: .2, metalness: .3});
  const mullion = material('#5d6a6c', {roughness: .5});
  const doorway = material('#2b3436', {roughness: .4});
  const red = material('#cf3a2c');
  const place = (distance, y, out, w, h, depth, surface) => {
    const {x, z} = atEdge(edge, along(distance), out);
    details.add(surface, w, h, depth, x, y, z, edge.yaw);
  };
  const plane = (distance, y, out, w, h, map, fallback) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      map ? new THREE.MeshStandardMaterial({map, roughness: .6}) : fallback);
    const at = atEdge(edge, along(distance), out);
    mesh.position.set(at.x, y, at.z);
    mesh.rotation.y = edge.yaw;
    group.add(mesh);
  };
  const pillarWidth = 1.6;
  const pillarTop = 13.4;
  const tower = Math.min(3.2, edge.length * .22);
  const width = (edge.length - 2 * pillarWidth - tower - 1.2) / 2;
  // Pilares iguais nos dois vértices da fachada, no mesmo alinhamento, com a letra do bloco no topo.
  for (const distance of [pillarWidth / 2, edge.length - pillarWidth / 2]) {
    place(distance, pillarTop / 2, .6, pillarWidth, pillarTop, 1.2, brick);
    if (label) plane(distance, pillarTop - 1.3, 1.21, 1.15, 1.45, letterTexture(label), brick);
  }
  // Entradas lado a lado: vão escuro da porta, letreiro azul de moldura vermelha e pano de vidro escuro acima.
  const doors = [pillarWidth + .3 + width / 2, edge.length - pillarWidth - .3 - width / 2];
  doors.forEach((middle, index) => {
    place(middle, 1.6, .4, width, 3.2, .24, doorway);
    place(middle, 6.85, .45, width, 4.7, .2, darkGlass);
    for (let d = -width / 2; d <= width / 2 + .01; d += width / 3) place(middle + d, 6.85, .58, .08, 4.7, .08, mullion);
    place(middle, 4.05, .7, width + .2, 1.5, .25, red);
    plane(middle, 4.05, .84, width - .15, 1.2, signTexture(entrances[index], (width - .15) / 1.2), material('#2a3fb3'));
  });
  // Torre de vidro espelhado entre as duas entradas, com pilares marrons nas laterais.
  const towerMiddle = edge.length / 2;
  const towerTop = 11.2;
  const jut = 1.1;
  place(towerMiddle, towerTop / 2, jut / 2, tower, towerTop, jut + .1, glass);
  for (let d = -tower / 2; d <= tower / 2 + .01; d += tower / 3) place(towerMiddle + d, towerTop / 2, jut + .02, .09, towerTop, .09, mullion);
  for (let y = 1.4; y < towerTop; y += 1.4) place(towerMiddle, y, jut + .02, tower, .07, .09, mullion);
  for (const side of [-1, 1]) place(towerMiddle + side * (tower / 2 + .1), towerTop / 2, jut / 2 + .1, .3, towerTop, jut + .3, brick);
  place(towerMiddle, towerTop + .1, jut / 2, tower + .5, .2, jut + .3, brick);
  details.flush();
  return {position: atEdge(edge, along(doors[1]), .9), outward: edge.outward};
}

// Letreiro de faixa comprida (como o da Praça de alimentação): painéis brancos iguais nas duas pontas com a marca
// da mantenedora ("Associação Educativa EVANGÉLICA", sem símbolo), faixa azul com corte diagonal e o título em branco.
const BANNER_RATIO = 7;
function bannerTexture(title) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 2100;
  canvas.height = 300;
  const {width, height} = canvas;
  const context = canvas.getContext('2d');
  const blue = '#2f3b9f';
  const panel = 500;
  const slant = 70;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.fillStyle = blue;
  context.beginPath();
  context.moveTo(panel, 0);
  context.lineTo(width - panel, 0);
  context.lineTo(width - panel - slant, height);
  context.lineTo(panel + slant, height);
  context.closePath();
  context.fill();
  const logo = (left) => {
    const middle = left ? width - panel / 2 - slant / 4 : panel / 2 + slant / 4;
    const room = panel - 70;
    context.fillStyle = blue;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = '600 36px Arial, sans-serif';
    context.fillText('ASSOCIAÇÃO EDUCATIVA', middle, 116, room);
    context.font = 'bold 74px Arial, sans-serif';
    context.fillText('EVANGÉLICA', middle, 180, room);
  };
  logo(0);
  logo(width - panel);
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = 'bold 128px Arial, sans-serif';
  context.fillText(title, width / 2, 156, width - 2 * panel - 2 * slant - 70);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// O letreiro fica à frente das pilastras e passa um pouco acima da platibanda, como na foto.
function addBanner(group, edge, {title, top, along = edge.length / 2}) {
  const width = Math.min(15, edge.length * .6);
  const height = width / BANNER_RATIO;
  const map = bannerTexture(title);
  const banner = new THREE.Mesh(new THREE.BoxGeometry(width, height, .12), [
    ...Array(4).fill(material('#e9eae4')),
    map ? new THREE.MeshStandardMaterial({map, roughness: .55}) : material('#2f3b9f'),
    material('#e9eae4'),
  ]);
  const {x, z} = atEdge(edge, along, .66);
  banner.position.set(x, top - height / 2, z);
  banner.rotation.y = edge.yaw;
  banner.castShadow = true;
  group.add(banner);
}

// Escadaria entre os blocos H e I (pedido de 2026-12-11, com a vista aérea): no lugar do volume cheio, uma escada
// em "U" que sobe do térreo a todos os andares, com patamares ligando H e I em cada andar e uma cobertura contra
// chuva no topo. A face voltada para fora dos blocos (`open`) fica aberta, só com guarda-corpos.
function addOpenStair(group, points, height, {open = 'west', levels: dataLevels} = {}) {
  const edges = edgesOf(points);
  const edge = outermostEdge(edges, open);
  const concrete = material('#e2e4e0');
  // Lances em cinza, para destacar a escada dos pisos e da cobertura.
  const step = material('#8f9492');
  const flightBody = material('#a2a6a4');
  const rail = material('#7d8380', {roughness: .5, metalness: .3});
  const roof = material('#eef0ec');
  // Cobertura: laje fina no topo, do tamanho do vão entre H e I.
  const canopy = polygonMesh(points, roof, height - .3, .3, concrete);
  canopy.castShadow = true;
  group.add(canopy);
  if (!edge) return canopy;
  const width = edge.length;
  // Profundidade: até o ponto mais para dentro do contorno, a partir da face aberta.
  const depth = Math.max(...points.map((point) => -point.clone().sub(edge.start).dot(edge.outward)));
  const details = boxBatches(group);
  // `inward` mede a distância para dentro a partir da face aberta.
  const place = (along, y, inward, w, h, d, surface) => {
    const {x, z} = atEdge(edge, along, -inward);
    details.add(surface, w, h, d, x, y, z, edge.yaw);
  };
  const floors = dataLevels ?? Math.max(1, Math.round((height - .85) / FLOOR_HEIGHT));
  const half = FLOOR_HEIGHT / 2;
  const risers = 10;
  const rise = half / risers;
  const tread = .3;
  const run = risers * tread;
  const landing = 1.6;
  const well = landing + run;
  const flight = width / 2 - .15;
  const railHeight = 1.05;
  // Guarda-corpo vazado: corrimão no topo, uma barra no meio e montantes a cada 1,2 m.
  const railing = (center, y, inward, length) => {
    place(center, y + railHeight, inward, length, .06, .06, rail);
    place(center, y + railHeight / 2, inward, length, .04, .04, rail);
    const posts = Math.max(1, Math.round(length / 1.2));
    for (let k = 0; k <= posts; k++) place(center - length / 2 + k * length / posts, y + railHeight / 2, inward, .05, railHeight, .05, rail);
  };

  // Pisos de cada andar, do fundo da escada até o fundo do vão, ligando H e I.
  for (let floor = 1; floor < floors; floor++) {
    const y = floor * FLOOR_HEIGHT;
    place(width / 2, y - .15, (well + depth) / 2, width, .3, depth - well, concrete);
  }
  // Lances em "U": o primeiro sobe em direção à face aberta até o patamar intermediário; o segundo volta até o andar.
  for (let floor = 0; floor < floors - 1; floor++) {
    const y0 = floor * FLOOR_HEIGHT;
    for (let i = 0; i < risers; i++) {
      // Lance 1, metade esquerda: sobe de `well` para a face aberta.
      const top1 = y0 + (i + 1) * rise;
      place(width / 4, top1 - rise / 2, well - (i + .5) * tread, flight, rise, tread, step);
      place(width / 4, (y0 + top1 - rise) / 2, well - (i + .5) * tread, flight, Math.max(.01, top1 - rise - y0), tread, flightBody);
      // Lance 2, metade direita: sobe do patamar para dentro, até o andar de cima.
      const top2 = y0 + half + (i + 1) * rise;
      place(width * .75, top2 - rise / 2, landing + (i + .5) * tread, flight, rise, tread, step);
      place(width * .75, (y0 + half + top2 - rise) / 2, landing + (i + .5) * tread, flight, Math.max(.01, top2 - rise - y0 - half), tread, flightBody);
    }
    // Patamar intermediário junto à face aberta, com guarda-corpo para fora.
    place(width / 2, y0 + half - .1, landing / 2, width, .2, landing, concrete);
    railing(width / 2, y0 + half, .05, width - .3);
  }
  // Parede baixa entre os lances, do chão até o último andar.
  const coreTop = (floors - 1) * FLOOR_HEIGHT;
  // No último andar não há lance subindo: guarda-corpo na borda do piso sobre o vão do lance de baixo.
  railing(width / 4, coreTop, well + .03, width / 2 - .3);
  place(width / 2, coreTop / 2, landing + run / 2, .12, coreTop, run, concrete);
  // Beiral da cobertura na face aberta e pilares nas quinas.
  place(width / 2, height - .45, .05, width + .2, .3, .3, concrete);
  for (const along of [.15, width - .15]) place(along, (height - .3) / 2, .15, .3, height - .3, .3, concrete);
  details.flush();
  return canopy;
}

function boxBatches(group) {
  const batches = new Map();
  const transform = new THREE.Object3D();
  return {
    // `pitch` inclina a profundidade (eixo da face para fora); `roll` inclina o comprimento (ao longo da face).
    add(surface, width, height, depth, x, y, z, yaw = 0, pitch = 0, roll = 0) {
      const matrices = batches.get(surface) ?? [];
      if (!batches.has(surface)) batches.set(surface, matrices);
      transform.position.set(x, y, z);
      transform.rotation.set(pitch, yaw, roll, 'YXZ');
      transform.scale.set(width, height, depth);
      transform.updateMatrix();
      matrices.push(transform.matrix.clone());
    },
    flush() {
      const geometry = new THREE.BoxGeometry();
      for (const [surface, matrices] of batches) {
        const mesh = new THREE.InstancedMesh(geometry, surface, matrices.length);
        matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
      }
    },
  };
}

function edgesOf(points) {
  const winding = points.reduce((area, point, index) => {
    const next = points[(index + 1) % points.length];
    return area + point.x * next.z - next.x * point.z;
  }, 0);
  return points.map((point, index) => {
    const next = points[(index + 1) % points.length];
    const [start, end] = winding > 0 ? [next, point] : [point, next];
    const along = end.clone().sub(start);
    const length = along.length();
    along.divideScalar(length);
    const outward = new THREE.Vector3(-along.z, 0, along.x);
    return {start, along, outward, length, yaw: -Math.atan2(along.z, along.x)};
  });
}

function subdivisionEdgeKey(osmWayId, ring, index) {
  const endpoints = [ring[index].join(','), ring[index + 1].join(',')].sort();
  return `${osmWayId}:${endpoints.join('|')}`;
}

function sharedSubdivisionEdges(features) {
  const seen = new Set();
  const shared = new Set();
  for (const {geometry, properties} of features) {
    if (properties.geometryStatus !== 'subdivision') continue;
    const ring = geometry.coordinates[0];
    for (let index = 0; index < ring.length - 1; index++) {
      const key = subdivisionEdgeKey(properties.osmWayId, ring, index);
      if (seen.has(key)) shared.add(key);
      seen.add(key);
    }
  }
  return shared;
}

// Ponto (x, z) dentro de um polígono de pontos do campus.
function insidePolygon({x, z}, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function atEdge(edge, along, outward = 0) {
  return edge.start.clone().addScaledVector(edge.along, along).addScaledVector(edge.outward, outward);
}

function accessEdge(edges, point) {
  if (!point) return null;
  let closest = null;
  for (const edge of edges) {
    if (edge.length < 6) continue;
    const offset = point.clone().sub(edge.start).dot(edge.along);
    const along = THREE.MathUtils.clamp(offset, 2.6, edge.length - 2.6);
    const distance = atEdge(edge, along).distanceToSquared(point);
    if (!closest || distance < closest.distance) closest = {edge, along, distance};
  }
  return closest;
}

// Trechos [de, até] de uma aresta de comprimento `length` onde `blocked(along)` é falso, amostrados a cada ~0,5 m.
function freeSpans(length, blocked) {
  const steps = Math.max(1, Math.ceil(length / .5));
  const spans = [];
  let start = null;
  for (let i = 0; i <= steps; i++) {
    const along = i * length / steps;
    const free = !blocked(Math.min(length - .05, Math.max(.05, along)));
    if (free && start === null) start = along;
    if ((!free || i === steps) && start !== null) {
      const end = free ? along : Math.max(start, along - length / steps / 2);
      if (end - start > 1) spans.push([start, end]);
      start = null;
    }
  }
  return spans;
}

function buildArchitecture(group, {points, edges, profile, height, base = 0, levels: dataLevels, access, doors, roofDetails, band, plainCorners, covered, grounded}) {
  const details = boxBatches(group);
  const frames = material('#293c39');
  const glass = material('#547878', {roughness: .25, metalness: .17});
  const darkGlass = material('#365958', {roughness: .29, metalness: .1});
  const warmGlass = material('#a38b67', {roughness: .33, metalness: .05});
  const accent = material(profile.accent);
  const coping = material(profile.wall);
  const plinth = material(profile.base ?? profile.accent);
  const metal = material('#a9b1a7');
  // Vidro espelhado azulado das faixas de janela da frente da Biblioteca (fotos da fachada sul do B1).
  const mirror = material('#93abbb', {roughness: .1, metalness: .4});
  // `doors` (Bloco A, pedido de 2026-12-14): várias entradas, uma por face. Cada uma é {facing}, no meio da face, ou
  // {facing, end, bay}, no centro do vão de janela número `bay` (0 = o da ponta) contado a partir da ponta da face
  // voltada para `end`. A primeira é a entrada do mapa.
  // `style: "glass"` troca a marquise pela porta de vidro da entrada dos Blocos H e I (moldura grafite, faixa azul,
  // bancos de concreto dos lados). `benches: false` tira os bancos (entradas laterais de H e I).
  const entrances = doors ? doors.map(({facing, end, bay: index = 0, style, benches = true}) => {
    const edge = outermostEdge(edges, facing);
    if (!edge) return null;
    if (!end) return {edge, along: edge.length / 2, style, benches};
    const bay = edge.length / Math.max(1, Math.round(edge.length / BAND_BAY));
    const startFirst = edge.start.dot(facings[end]) > atEdge(edge, edge.length).dot(facings[end]);
    const fromEnd = bay * (index + .5);
    return {edge, along: startFirst ? fromEnd : edge.length - fromEnd, style, benches};
  }).filter(Boolean) : [accessEdge(edges, access)].filter(Boolean);
  const entrance = entrances[0];
  const doorOn = (edge) => entrances.find((candidate) => candidate.edge === edge);
  const hall = profile.windows === 'hall';
  const levels = dataLevels ?? profile.levels ?? THREE.MathUtils.clamp(Math.round(height / 3.7), 1, 5);
  const floorHeight = dataLevels ? FLOOR_HEIGHT : (height - .85) / levels;
  // `grounded`: volume apoiado no platô (Bloco A), com térreo, embasamento e porta mesmo com a base elevada.
  const ground = grounded || base < 1;
  const capped = height - levels * floorHeight > .3;
  const place = (edge, along, y, out, w, h, d, surface) => {
    const {x, z} = atEdge(edge, along, out);
    details.add(surface, w, h, d, x, y + base, z, edge.yaw);
  };

  for (const [side, edge] of edges.entries()) {
    const {length} = edge;
    // Onde o topo encosta em outro volume da mesma altura (ligação entre H e I), a platibanda e o arremate marrom
    // param: eles seguem só o contorno de fora do conjunto, sem cruzar o telhado nas emendas.
    const roofTouch = (along) => covered?.(atEdge(edge, along, 1.2), height + base - .3);
    if (!hall && capped) {
      for (const [from, to] of freeSpans(length, roofTouch)) {
        const span = to - from;
        const grow = (from < .01 ? .1 : 0) + (to > length - .01 ? .1 : 0);
        const mid = (from + to) / 2 + ((to > length - .01 ? .1 : 0) - (from < .01 ? .1 : 0)) / 2;
        place(edge, (from + to) / 2, height + .45, .03, span, .9, .38, coping);
        // Arremate marrom no topo da platibanda e nas quinas, como nas fotos.
        if (profile.letters) place(edge, mid, height + .93, .03, span + grow, .14, .46, accent);
      }
    }
    // Sem pilastra de quina onde a aresta começa encostada em outro volume (quina interna ou emenda).
    if (profile.letters && !plainCorners?.has(edge) && !roofTouch(.6) && !roofTouch(-.6)) {
      place(edge, .15, height / 2 + .2, .23, .38, height + .4, .56, accent);
    }
    if (ground) place(edge, length / 2, .34, .05, length, .68, .32, plinth);
    else place(edge, length / 2, .1, .12, length, .2, .37, coping);
    if (length < 3.5 || profile.windows === 'none') continue;
    if (band?.edge === edge) {
      addBandWindows(edge, band.door);
      continue;
    }
    // Padrão dos blocos (pedido de 2026-12-08): as mesmas faixas de vidro espelhado da frente da Biblioteca, uma por
    // vão entre pilastras, no lugar das janelas recortadas antigas. As quinas continuam com a pilastra de cima.
    if (profile.letters && !hall) {
      addBandWindows(edge, doorOn(edge)?.along, false, doorOn(edge)?.style);
      continue;
    }

    const bayWidth = hall ? 11 : profile.windows === 'framed' ? 4.2 : 5.2;
    const bays = Math.max(1, Math.round(length / bayWidth));
    const spacing = length / bays;
    const span = spacing * (profile.windows === 'ribbon' ? .88 : profile.windows === 'vertical' ? .56 : .67);
    for (let level = 0; level < levels; level++) {
      const y = (ground ? .72 : 0) + (level + (hall ? .76 : .5)) * floorHeight;
      if (level && profile.windows !== 'vertical') {
        place(edge, length / 2, .57 + level * floorHeight, .12, length, .19, .37, coping);
      }
      for (let bay = 0; bay < bays; bay++) {
        const along = (bay + .5) * spacing;
        if (!level && ground && doorOn(edge) && Math.abs(along - doorOn(edge).along) < 2.8 + span / 2) continue;
        if (covered?.(atEdge(edge, along, 1.2), y + base)) continue;
        const opening = floorHeight * (hall ? .16 : profile.windows === 'vertical' ? .69 : .53);
        const shade = (side * 3 + level * 7 + bay) % 13;
        place(edge, along, y, .10, span + .22, opening + .19, .28, frames);
        place(edge, along, y, .27, span, opening, .10, shade === 5 ? warmGlass : shade < 4 ? darkGlass : glass);
        place(edge, along, y, .34, .09, opening, .09, frames);
        place(edge, along, y - opening / 2 - .09, .24, span + .42, .14, .39, coping);
      }
    }
    for (let bay = 1; bay < bays; bay += profile.windows === 'ribbon' || profile.letters ? 2 : 3) {
      place(edge, bay * spacing, height / 2, .23, profile.windows === 'vertical' ? .72 : .38, height, .56, accent);
    }
  }

  // Fachada da frente da Biblioteca/B1: em cada vão entre pilastras marrons, uma faixa larga de vidro espelhado
  // com montantes finos, e parede bege lisa entre um andar e outro.
  function addBandWindows(edge, door, corners = true, doorStyle) {
    // A porta de vidro (H e I) fica sob a pilastra do meio: a pilastra começa logo acima dela e o térreo em volta é liso.
    const glassDoor = doorStyle === 'glass' && door !== undefined;
    const {length} = edge;
    const bays = Math.max(1, Math.round(length / BAND_BAY));
    const spacing = length / bays;
    const span = spacing - 1.15;
    const opening = floorHeight * .42;
    for (let bay = corners ? 0 : 1; bay <= (corners ? bays : bays - 1); bay++) {
      // Pilastra escondida dentro de um volume encostado só apareceria como mancha no telhado dele.
      if (covered?.(atEdge(edge, bay * spacing, 1.2), height + base - .3)) continue;
      if (glassDoor && Math.abs(bay * spacing - door) < .5) {
        place(edge, bay * spacing, (height + 2.6) / 2, .23, .62, height - 2.6, .56, accent);
        continue;
      }
      place(edge, bay * spacing, height / 2, .23, .62, height, .56, accent);
    }
    for (let level = 0; level < levels; level++) {
      const y = (ground ? .72 : 0) + (level + .55) * floorHeight;
      for (let bay = 0; bay < bays; bay++) {
        const along = (bay + .5) * spacing;
        if (!level && ground && door !== undefined && Math.abs(along - door) < spacing / 2 + (glassDoor ? .05 : 0)) continue;
        // Sem janela onde a faixa encosta em outro prédio.
        if (covered && [-.5, 0, .5].some((f) => covered(atEdge(edge, along + f * (span - .6), 1.2), y + base))) continue;
        place(edge, along, y, .1, span + .12, opening + .12, .26, frames);
        place(edge, along, y, .26, span, opening, .08, mirror);
        const panes = Math.max(3, Math.round(span / 1.6));
        for (let pane = 1; pane < panes; pane++) place(edge, along - span / 2 + pane * span / panes, y, .32, .07, opening, .07, frames);
        place(edge, along, y - opening / 2 - .08, .24, span + .2, .1, .34, coping);
      }
    }
  }

  for (const {edge, along, style, benches} of ground ? entrances : []) {
    if (style === 'glass') {
      // Mesma porta da entrada do Bloco H (addSignFront), um pouco para fora por causa do embasamento.
      const doorFrame = material('#3a3f42');
      const doorGlass = material('#2d373c', {roughness: .2, metalness: .35});
      const concrete = material('#b9b4a8');
      const doorTop = 2.6;
      place(edge, along, doorTop / 2, .3, 2.4, doorTop, .14, doorFrame);
      place(edge, along, (doorTop - .1) / 2, .38, 2, doorTop - .1, .06, doorGlass);
      place(edge, along, (doorTop - .1) / 2, .43, .07, doorTop - .1, .05, doorFrame);
      place(edge, along, 1.1, .43, 2, .12, .04, material('#2f4fc0'));
      for (const side of benches ? [-1, 1] : []) {
        const at = along + side * 3.2;
        place(edge, at, .42, 1.6, 1.9, .1, .5, concrete);
        for (const leg of [-.7, .7]) place(edge, at + leg, .19, 1.6, .18, .38, .42, concrete);
      }
      continue;
    }
    place(edge, along, 1.62, .14, 4.7, 3.24, .52, frames);
    place(edge, along, 1.57, .48, 4.25, 2.98, .18, darkGlass);
    place(edge, along, 1.57, .62, .16, 2.98, .12, metal);
    place(edge, along, 3.45, 1.42, 6.4, .34, 3.1, accent);
    place(edge, along, .12, 1.75, 6.6, .24, 3.75, coping);
    for (const direction of [-1, 1]) {
      place(edge, along + direction * 2.74, 1.71, 2.72, .32, 3.17, .36, frames);
    }
  }

  if (roofDetails && !hall) {
    const center = points.reduce((total, point) => total.add(point), new THREE.Vector3()).divideScalar(points.length);
    details.add(coping, 5.4, 1.65, 4.7, center.x + 2, base + height + .82, center.z - 2);
    details.add(metal, 2.9, .62, 1.7, center.x - 3, base + height + .31, center.z + 1.7);
    details.add(frames, 2.6, .21, 1.4, center.x - 3, base + height + .70, center.z + 1.7);
  }
  details.flush();

  return entrance && ground && {position: atEdge(entrance.edge, entrance.along, .7), outward: entrance.edge.outward};
}

// Pilares sob volumes elevados (`pilotis` nos dados), a cada ~6 m ao longo do contorno.
function addPilotis(group, points, base, surface) {
  const columns = boxBatches(group);
  const center = points.reduce((total, point) => total.add(point), new THREE.Vector3()).divideScalar(points.length);
  const inset = (point) => point.clone().add(center.clone().sub(point).setY(0).setLength(.45));
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length];
    const count = Math.max(1, Math.round(point.distanceTo(next) / 6));
    for (let step = 0; step < count; step++) {
      const {x, z} = inset(point.clone().lerp(next, step / count));
      columns.add(surface, .42, base, .42, x, base / 2, z);
    }
  });
  columns.flush();
}

function insetPolygon(points, edges, distance) {
  // `distance` pode ser um número ou um por aresta (aresta i vai do ponto i ao i + 1).
  const lines = edges.map(({start, along, outward}, index) => ({
    origin: start.clone().addScaledVector(outward, -(Array.isArray(distance) ? distance[index] : distance)), along,
  }));
  return points.map((point, index) => {
    const [a, b] = [lines[(index + lines.length - 1) % lines.length], lines[index]];
    const cross = a.along.x * b.along.z - a.along.z * b.along.x;
    if (Math.abs(cross) < 1e-6) return b.origin.clone();
    const t = ((b.origin.x - a.origin.x) * b.along.z - (b.origin.z - a.origin.z) * b.along.x) / cross;
    return a.origin.clone().addScaledVector(a.along, t);
  });
}

// Ala de aletas na fachada oeste de B1, B2, C e D (fotos de 2026-12-12 e tour 360 aéreo): na quina sudoeste do B1 a
// fachada sul vira 90° e segue para o norte, voltada para o estacionamento do Bloco A, até o começo do corredor de
// D, E e F. Parede creme lisa, pilastras marrons do chão à platibanda e, em cada vão de cada andar, uma janela
// escura com um brise de ripas bege inclinado por cima. O térreo (nível da Biblioteca) fica meio enterrado pelo
// gramado que desce do platô do A. `band` continua a faixa azul da Biblioteca na face curta (a da virada).
function addAleta(group, points, {base, levels, top, band, passage}) {
  const wall = material('#e3d4a6');
  const pilaster = material('#8a5d50');
  const louver = material('#c9a978');
  const slat = material('#a8865a');
  const glass = material('#2f3b40', {roughness: .25, metalness: .2});
  const cap = material('#7a5246');
  const roof = material('#c9c4b5');
  const edges = edgesOf(points);
  // `passage`: o térreo tem um corredor aberto nas duas pontas, colado na face `side` (a dos blocos), que liga a
  // virada do B1 ao corredor de D, E e F. Acima dele a ala é maciça.
  const passageEdge = passage && outermostEdge(edges, passage.side);
  const ceiling = base + FLOOR_HEIGHT;
  const body = polygonMesh(points, roof, passageEdge ? ceiling : base, top - (passageEdge ? ceiling : base), wall);
  group.add(body);
  if (passageEdge) {
    const strip = insetPolygon(points, edges, edges.map((edge) => edge === passageEdge ? passage.width : 0));
    group.add(polygonMesh(strip, wall, base, FLOOR_HEIGHT, wall));
    const lane = points.map((point, index) => strip[index].distanceTo(point) > .01 ? point : null);
    // Piso do corredor: a faixa entre a parede da ala e a face dos blocos.
    const floorPoints = [];
    points.forEach((point, index) => { if (lane[index]) floorPoints.push(point); });
    const inner = strip.filter((point, index) => lane[index]);
    if (floorPoints.length === 2) group.add(polygonMesh([floorPoints[0], floorPoints[1], inner[1], inner[0]], material('#cfc6b0'), base + .03));
    // Teto do corredor um pouco mais escuro, para a boca da passagem ler como vão.
    group.add(polygonMesh(points, material('#7d7462', {side: THREE.DoubleSide}), ceiling - .02));
  }
  const details = boxBatches(group);
  const place = (edge, along, y, out, w, h, d, surface, pitch = 0) => {
    const {x, z} = atEdge(edge, along, out);
    details.add(surface, w, h, d, x, y, z, edge.yaw, pitch);
  };
  for (const edge of edges) {
    const {length} = edge;
    // Capa marrom da platibanda.
    place(edge, length / 2, top + .08, .1, length + .25, .22, .5, cap);
    if (length < 8) {
      // Face curta: parede lisa com pilastras nas quinas; com passagem, a pilastra do lado dos blocos vira pilar.
      for (const along of [.3, length - .3]) place(edge, along, (base + top) / 2, .2, .6, top - base, .45, pilaster);
      continue;
    }
    if (edge === passageEdge) continue;
    const bays = Math.max(1, Math.round(length / 4.2));
    const spacing = length / bays;
    for (let bay = 0; bay <= bays; bay++) {
      place(edge, THREE.MathUtils.clamp(bay * spacing, .3, length - .3), (base + top) / 2 + .1, .2, .6, top - base + .2, .45, pilaster);
    }
    for (let level = 0; level < levels; level++) {
      const floor = base + level * FLOOR_HEIGHT;
      for (let bay = 0; bay < bays; bay++) {
        const along = (bay + .5) * spacing;
        place(edge, along, floor + 1.75, .03, spacing - 1.5, 1.45, .06, glass);
        // Brise: painel de ripas inclinado, com a borda de fora mais baixa, e duas abas laterais.
        place(edge, along, floor + 2.72, .55, spacing - .95, .06, 1.15, louver, .62);
        for (const ripa of [-.35, 0, .35]) {
          place(edge, along, floor + 2.72 - ripa * Math.sin(.62) - .05 * Math.cos(.62), .55 + ripa * Math.cos(.62) - .05 * Math.sin(.62), spacing - 1, .04, .06, slat, .62);
        }
        for (const side of [-1, 1]) place(edge, along + side * (spacing - .98) / 2, floor + 2.6, .48, .05, .55, .95, louver);
      }
    }
  }
  if (band) {
    const edge = outermostEdge(edges, band.facing);
    if (edge) place(edge, edge.length / 2, band.y, .72, edge.length + .2, .95, .3, material('#2638a8'));
  }
  details.flush();
  return body;
}

// Entrada do Bloco F (fotos de 2026-12-12): na fachada leste, voltada para o estacionamento, uma torre revestida de
// placas cor de areia sobe acima do bloco; ao lado dela, uma passagem coberta por uma cobertura curva em arco
// (policarbonato claro sobre arcos de aço) leva à porta de vidro, entre a torre e um volume revestido igual, um pouco
// mais baixo. Acima do arco, recuado, fica um trecho de vidro espelhado bronze que vai quase até o topo da torre.
// `at` é o centro do arco na fachada; a torre fica do lado sul (o do Bloco E).
function addArchEntrance(group, edges, {facing, at: coordinates}) {
  const target = campusPosition(coordinates);
  const edge = edges.filter((candidate) => candidate.outward.dot(facings[facing]) > .8)
    .reduce((best, candidate) => {
      const along = THREE.MathUtils.clamp(target.clone().sub(candidate.start).dot(candidate.along), 0, candidate.length);
      const distance = atEdge(candidate, along).distanceTo(target);
      return !best || distance < best.distance ? {edge: candidate, along, distance} : best;
    }, null);
  if (!edge) return null;
  const entrance = new THREE.Group();
  const origin = atEdge(edge.edge, edge.along);
  entrance.position.set(origin.x, 0, origin.z);
  entrance.rotation.y = edge.edge.yaw;
  group.add(entrance);
  // Eixos locais: x ao longo da fachada, z para fora, y para cima. `side` leva a torre para o sul.
  const side = edge.edge.along.dot(facings.south) >= 0 ? 1 : -1;
  const cladding = material('#d8cca7');
  const joint = material('#ab9f80');
  const floorTile = material('#ddd3bc');
  const steel = material('#a7acab', {roughness: .45, metalness: .5});
  const shell = material('#e8eae5', {side: THREE.DoubleSide, roughness: .5});
  const details = boxBatches(entrance);
  const box = (x, y, z, w, h, d, surface) => details.add(surface, w, h, d, side * x, y, z);
  const span = 5.6;
  const depth = 6.2;
  // Volume revestido com juntas: frente (z = depth), face de fora e face da passagem.
  const clad = (from, to, height) => {
    const width = to - from;
    const center = (from + to) / 2;
    box(center, height / 2, depth / 2 - .3, width, height, depth + .6, cladding);
    box(center, height + .1, depth / 2 - .3, width + .1, .2, depth + .7, cladding);
    for (let y = 1.25; y < height - .2; y += 1.25) {
      box(center, y, depth + .01, width + .02, .05, .04, joint);
      for (const x of [from, to]) box(x, y, depth / 2, .04, .05, depth, joint);
    }
    const columns = Math.max(2, Math.round(width / 1.4));
    for (let column = 1; column < columns; column++) box(from + column * width / columns, height / 2, depth + .01, .05, height, .04, joint);
    for (const x of [from, to]) {
      for (let k = 1; k < 5; k++) box(x, height / 2, k * depth / 5, .04, height, .05, joint);
    }
  };
  clad(span / 2, span / 2 + 2.8, 13.2);
  clad(-span / 2 - 2.8, -span / 2, 13.2);
  // Passagem: piso claro liso e fundo liso, sem janelas, até logo acima do arco.
  box(0, .06, depth / 2, span, .12, depth + .4, floorTile);
  const glassBottom = 4.6;
  const glassTop = 11.9;
  box(0, glassBottom / 2, .55, span, glassBottom, 1.1, cladding);
  // Vidro espelhado entre as pilastras, no mesmo plano das paredes do bloco (sobe acima da cobertura do F).
  const mirror = material('#a2968a', {roughness: .12, metalness: .35});
  const mullion = material('#3e3a35', {roughness: .5, metalness: .3});
  const glassMiddle = (glassBottom + glassTop) / 2;
  box(0, glassMiddle, .55, span, glassTop - glassBottom, 1.1, mirror);
  for (let x = -span / 2; x <= span / 2 + .01; x += span / 4) box(x, glassMiddle, 1.12, .07, glassTop - glassBottom, .08, mullion);
  for (let y = glassBottom; y <= glassTop + .01; y += 1.2) box(0, y, 1.12, span, .06, .08, mullion);
  box(0, glassTop + .05, .55, span, .1, 1.14, mullion);
  // Cobertura curva: arco abatido (vão de 5,6 m, flecha de 1,1 m) apoiado em vigas de aço nas duas paredes.
  const springing = 3.45;
  const rise = 1.1;
  const radius = (span * span / 4 + rise * rise) / (2 * rise);
  const half = Math.asin(span / 2 / radius);
  const length = depth + .5;
  const segments = 18;
  const positions = [];
  const arc = (k) => {
    const angle = -half + 2 * half * k / segments;
    return [side * radius * Math.sin(angle), springing + rise - radius + radius * Math.cos(angle)];
  };
  for (let k = 0; k < segments; k++) {
    const [x0, y0] = arc(k);
    const [x1, y1] = arc(k + 1);
    positions.push(x0, y0, 0, x1, y1, 0, x1, y1, length, x0, y0, 0, x1, y1, length, x0, y0, length);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const canopy = new THREE.Mesh(geometry, shell);
  canopy.castShadow = true;
  canopy.receiveShadow = true;
  entrance.add(canopy);
  // Arcos de aço (na boca e a cada ~1,6 m) e vigas laterais.
  for (const z of [.4, 2, 3.6, 5.2, length - .05]) {
    for (let k = 0; k < segments; k++) {
      const [x0, y0] = arc(k);
      const [x1, y1] = arc(k + 1);
      details.add(steel, Math.hypot(x1 - x0, y1 - y0) + .02, .1, .1, (x0 + x1) / 2, (y0 + y1) / 2 - .04, z, 0, 0, Math.atan2(y1 - y0, x1 - x0));
    }
  }
  for (const x of [-span / 2 + .08, span / 2 - .08]) {
    box(x, springing - .1, length / 2, .16, .22, length, steel);
    box(x, springing / 2, length - .1, .12, springing, .12, steel);
  }
  details.flush();
  const position = atEdge(edge.edge, edge.along, depth + 1.2);
  return {position, outward: edge.edge.outward.clone()};
}

// Desnível do terreno (pedido de 2026-12-12): só dois níveis. O B1 (com a Biblioteca no térreo), o Bloco A e o Ginásio
// ficam no nível 1, um andar acima; os demais blocos ficam no nível 0.
// Cada `plateau` do contexto é um topo (plano em `terrainMeters` ou inclinado por `vertexHeights`) com um talude
// gramado de `slopeMeters` em volta; onde dois se sobrepõem, vale o mais alto. Devolve a altura do chão num ponto, para ruas, árvores e entradas.
function addTerrain(terrain, context) {
  const top = material('#c5c8ad', {side: THREE.DoubleSide});
  const slope = material('#8f9e78', {side: THREE.DoubleSide});
  // Topo gramado empurrado um pouco para trás na profundidade: onde ele encosta na mesma altura de um platô (A e Ginásio
  // no nível 1), vale o platô, sem a costura serrilhada.
  const lawn = material('#8f9e78', {side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2});
  const meshes = [];
  let highest = 0;
  const bounds = new THREE.Box3();
  for (const {geometry, properties} of context.features) {
    if (properties.kind !== 'plateau') continue;
    const points = geometry.coordinates[0].slice(0, -1).map((point) => campusPosition(point));
    // Topo plano (`terrainMeters`) ou inclinado, com uma altura por vértice (`vertexHeights`, rampa do A até J e H).
    const heights = properties.vertexHeights ?? points.map(() => properties.terrainMeters);
    // `slopeMeters` é a largura do talude: um número, ou uma por aresta (lado leste do Ginásio, junto da escadaria).
    const slopes = properties.slopeMeters ?? 5;
    const foot = insetPolygon(points, edgesOf(points), Array.isArray(slopes) ? slopes.map((width) => -width) : -slopes);
    // `footMeters`: altura do pé do talude (um número, ou uma por aresta), quando o platô fica em cima de outro (o do A
    // sobre o do B1). Assim o talude termina no platô de baixo em vez de descer até a rua por dentro dos blocos. Na
    // quina entre duas arestas vale o pé mais baixo.
    const feet = properties.footMeters ?? 0;
    const footOf = (index) => Array.isArray(feet) ? feet[(index + feet.length) % feet.length] : feet;
    const footY = points.map((_, index) => Math.min(footOf(index - 1), footOf(index)));
    const positions = [];
    const surface = THREE.ShapeUtils.triangulateShape(points.map(({x, z}) => new THREE.Vector2(x, z)), []);
    for (const triangle of surface) {
      for (const index of triangle) positions.push(points[index].x, heights[index], points[index].z);
    }
    const topGeometry = new THREE.BufferGeometry();
    topGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    topGeometry.computeVertexNormals();
    // `grass` deixa o topo gramado (gramado entre o Ginásio e o corredor de D, E e F).
    const plateau = new THREE.Mesh(topGeometry, properties.grass ? lawn : top);
    plateau.receiveShadow = true;
    const skirtPositions = [];
    points.forEach((point, index) => {
      const next = (index + 1) % points.length;
      const [a, b, c, d] = [point, points[next], foot[next], foot[index]];
      const [ha, hb] = [heights[index], heights[next]];
      const [fc, fd] = [footY[next], footY[index]];
      skirtPositions.push(a.x, ha, a.z, b.x, hb, b.z, c.x, fc, c.z, a.x, ha, a.z, c.x, fc, c.z, d.x, fd, d.z);
    });
    const skirtGeometry = new THREE.BufferGeometry();
    skirtGeometry.setAttribute('position', new THREE.Float32BufferAttribute(skirtPositions, 3));
    skirtGeometry.computeVertexNormals();
    const skirt = new THREE.Mesh(skirtGeometry, slope);
    skirt.receiveShadow = true;
    terrain.add(plateau, skirt);
    meshes.push(plateau, skirt);
    for (const point of foot) bounds.expandByPoint(point);
    highest = Math.max(highest, ...heights);
  }
  for (const mesh of meshes) mesh.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const from = new THREE.Vector3();
  const heightAt = (point) => {
    if (!meshes.length || point.x < bounds.min.x || point.x > bounds.max.x || point.z < bounds.min.z || point.z > bounds.max.z) return 0;
    ray.set(from.set(point.x, highest + 10, point.z), down);
    const [hit] = ray.intersectObjects(meshes, false);
    return hit ? Math.max(0, hit.point.y) : 0;
  };
  heightAt.highest = highest;
  return heightAt;
}

function addGround(scene, context) {
  const terrain = new THREE.Group();
  terrain.userData.ground = true;
  scene.add(terrain);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2100, 2100), material('#aab69d'));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -.15;
  ground.receiveShadow = true;
  terrain.add(ground);
  const heightAt = addTerrain(terrain, context);
  const areas = {
    campus: {color: '#c5c8ad', y: -.08},
    green: {color: '#8f9e78', y: -.03},
    court: {color: '#798f79', y: .012},
    paving: {color: '#e0d5bc', y: .015},
    parking: {color: '#9ca39a', y: .02},
  };
  const lines = {
    avenue: {color: '#747d73', width: 9, y: .04},
    brick: {color: '#b4664e', width: 5, y: .05},
    'brick-walk': {color: '#b86c52', width: 2.6, y: .1},
    // Bloquete bege do caminho principal, junto da ponte e da rampa em L do Bloco E.
    paver: {color: '#bcae96', width: 4.5, y: .1},
    road: {color: '#a1a494', width: 4, y: .07},
    walk: {color: '#e1d6bd', width: 2.5, y: .09},
    track: {color: '#ac795e', width: 5, y: .095},
    'parking-line': {color: '#dcdcc9', width: .13, y: .11},
  };
  const surfaces = new Map(Object.entries({...areas, ...lines}).map(([kind, {color}]) => [kind, material(color)]));
  const roads = boxBatches(terrain);
  for (const {geometry, properties: {kind}} of context.features) {
    if (areas[kind]) {
      terrain.add(polygonMesh(geometry.coordinates[0].map((point) => campusPosition(point)), surfaces.get(kind), areas[kind].y));
    }
    if (!lines[kind]) continue;
    const {width, y} = lines[kind];
    const points = geometry.coordinates.map((point) => campusPosition(point));
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const yaw = -Math.atan2(b.z - a.z, b.x - a.x);
      const length = a.distanceTo(b);
      // No platô e no talude, o trecho é dividido em pedaços curtos que acompanham a altura do chão.
      const pieces = [a, b, a.clone().lerp(b, .5)].some((point) => heightAt(point) > 0) ? Math.ceil(length / 1) : 1;
      for (let piece = 0; piece < pieces; piece++) {
        const from = a.clone().lerp(b, piece / pieces);
        const to = a.clone().lerp(b, (piece + 1) / pieces);
        const [rise, run] = [heightAt(to) - heightAt(from), length / pieces];
        // Em rampa o pedaço não passa da ponta (senão fica uma aba solta acima do chão na quebra).
        roads.add(surfaces.get(kind), Math.hypot(run, rise) + (Math.abs(rise) > .02 ? .04 : width / 3), .025, width, (from.x + to.x) / 2,
          y + (heightAt(from) + heightAt(to)) / 2, (from.z + to.z) / 2, yaw, 0, Math.atan2(rise, run));
      }
    }
  }
  roads.flush();
  return heightAt;
}

// Arco segmentado de `span` por `rise`, com nascença em y = 0: altura no ponto `across` (0 no meio do vão).
function segmentalArch(span, rise) {
  const radius = (span * span / 4 + rise * rise) / (2 * rise);
  return (across) => rise - radius + Math.sqrt(Math.max(0, radius * radius - across * across));
}

// Passarela de policarbonato (`vault-walk`): piso de cerâmica com faixa tátil amarela no nível `levelMeters`, abóbada
// baixa translúcida com arcos de aço, pilares de concreto e guarda-corpo do lado de fora (`outer`, esquerdo ou direito
// de quem anda na direção da linha); do outro lado ela encosta na fachada. Embaixo, os pilares descem até o chão.
// `openings` são trechos (em metros ao longo da linha) sem guarda-corpo, onde chega a rampa em L.
function addVaultWalk(works, parts, points, properties, heightAt) {
  const width = properties.widthMeters ?? 3.8;
  const level = properties.levelMeters ?? FLOOR_HEIGHT;
  const outer = properties.outer === 'left' ? -1 : 1;
  const springing = 2.45;
  const rise = .6;
  const arch = segmentalArch(width, rise);
  const tile = material('#e4ddcf');
  const tactile = material('#e2b62a');
  const pillar = material('#d5c8ab');
  const rail = material('#3b3f3c', {metalness: .3, roughness: .5});
  const rib = material('#cfd3cf', {metalness: .2, roughness: .5});
  const sheet = material('#eef1ec', {transparent: true, opacity: .82, side: THREE.DoubleSide, roughness: .35});
  const yawOf = (direction) => -Math.atan2(direction.z, direction.x);
  const openings = properties.openings ?? [];
  const vault = [];
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const direction = b.clone().sub(a).setY(0).normalize();
    const right = new THREE.Vector3(-direction.z, 0, direction.x);
    const length = a.distanceTo(b);
    const yaw = yawOf(direction);
    const middle = a.clone().lerp(b, .5);
    parts.add(tile, length + .05, .3, width, middle.x, level - .15, middle.z, yaw);
    parts.add(tactile, length + .05, .02, .4, middle.x, level + .01, middle.z, yaw);
    for (const side of [-1, 1]) {
      const beam = middle.clone().addScaledVector(right, side * (width / 2 - .06));
      parts.add(rib, length + .05, .16, .12, beam.x, level + springing, beam.z, yaw);
    }
    // Abóbada: faixa curva ao longo do trecho, de uma borda à outra.
    const steps = 12;
    for (let k = 0; k <= steps; k++) {
      const across = -width / 2 + width * k / steps;
      const y = level + springing + arch(across);
      for (const end of [a, b]) {
        const point = end.clone().addScaledVector(right, across);
        vault.push([point.x, y, point.z]);
      }
    }
    vault.push(null);
    const count = Math.max(1, Math.round(length / 2.4));
    for (let k = 0; k <= count; k++) {
      const along = length * k / count;
      const at = a.clone().addScaledVector(direction, along);
      // Arco de aço: pedaços retos entre pontos do arco.
      for (let j = 0; j < steps; j += 2) {
        const [x0, x1] = [-width / 2 + width * j / steps, -width / 2 + width * (j + 2) / steps];
        const [y0, y1] = [arch(x0), arch(x1)];
        const piece = at.clone().addScaledVector(right, (x0 + x1) / 2);
        parts.add(rib, .05, .05, Math.hypot(x1 - x0, y1 - y0) + .02, piece.x, level + springing + (y0 + y1) / 2, piece.z, yaw,
          -Math.atan2(y1 - y0, x1 - x0));
      }
      const open = openings.some(([from, to]) => walked + along > from && walked + along < to);
      if (k % 2 === 0 || k === count) {
        const foot = at.clone().addScaledVector(right, outer * (width / 2 - .2));
        const ground = Math.min(heightAt(foot), level - .3);
        parts.add(pillar, .34, level + springing - ground, .34, foot.x, (level + springing + ground) / 2, foot.z);
      }
      if (k < count) {
        const next = Math.min(length, along + length / count);
        const span = at.clone().lerp(a.clone().addScaledVector(direction, next), .5).addScaledVector(right, outer * (width / 2 - .08));
        const blocked = openings.some(([from, to]) => walked + next > from && walked + along < to);
        if (!blocked) {
          for (const y of [.35, .7, 1.05]) parts.add(rail, next - along, .045, .045, span.x, level + y, span.z, yaw);
        }
      }
      if (!open) {
        const post = at.clone().addScaledVector(right, outer * (width / 2 - .08));
        parts.add(rail, .05, 1.1, .05, post.x, level + .55, post.z);
      }
    }
    walked += length;
  }
  const positions = [];
  let strip = [];
  for (const point of [...vault]) {
    if (point) {
      strip.push(point);
      continue;
    }
    for (let k = 0; k + 3 < strip.length; k += 2) {
      const [p0, p1, p2, p3] = [strip[k], strip[k + 1], strip[k + 2], strip[k + 3]];
      positions.push(...p0, ...p1, ...p3, ...p0, ...p3, ...p2);
    }
    strip = [];
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const roof = new THREE.Mesh(geometry, sheet);
  roof.castShadow = true;
  works.add(roof);
}

// Rampa (`ramp`) com a altura de cada vértice em `heights`: piso de concreto sobre aterro, meio-fio branco e alambrado
// verde dos dois lados (a rampa em L que desce do caminho principal até o 2º andar do E).
function addRampWalk(parts, points, properties) {
  const width = properties.widthMeters ?? 3;
  const heights = properties.heights ?? points.map(() => 0);
  const deck = material('#bdb7a9');
  const body = material('#d9d4c6');
  const curb = material('#f1efe8');
  const green = material('#2f6a4c', {metalness: .25, roughness: .55});
  const mesh = material('#2f6a4c', {transparent: true, opacity: .14, side: THREE.DoubleSide, depthWrite: false});
  const yawOf = (direction) => -Math.atan2(direction.z, direction.x);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const direction = b.clone().sub(a).setY(0).normalize();
    const right = new THREE.Vector3(-direction.z, 0, direction.x);
    const length = a.distanceTo(b);
    const yaw = yawOf(direction);
    const pieces = Math.max(1, Math.ceil(length / 1.5));
    for (let piece = 0; piece < pieces; piece++) {
      const [t0, t1] = [piece / pieces, (piece + 1) / pieces];
      const [y0, y1] = [heights[i - 1] + (heights[i] - heights[i - 1]) * t0, heights[i - 1] + (heights[i] - heights[i - 1]) * t1];
      const middle = a.clone().lerp(b, (t0 + t1) / 2);
      const run = length / pieces;
      const tilt = Math.atan2(y1 - y0, run);
      const stretch = Math.hypot(run, y1 - y0) + .03;
      // Ponta da rampa estendida meia largura nas quinas, para o patamar fechar.
      const extra = (piece === 0 && i > 1) || (piece === pieces - 1 && i < points.length - 1) ? width / 2 : 0;
      const shift = piece === 0 && i > 1 ? -extra / 2 : extra / 2;
      const center = middle.clone().addScaledVector(direction, shift);
      parts.add(deck, stretch + extra, .2, width, center.x, (y0 + y1) / 2 - .1, center.z, yaw, 0, tilt);
      const low = Math.min(y0, y1) - .2;
      parts.add(body, run + extra, low + .1, width - .02, center.x, low / 2 - .05, center.z, yaw);
      for (const side of [-1, 1]) {
        const edge = middle.clone().addScaledVector(right, side * (width / 2 - .08));
        parts.add(curb, stretch, .3, .16, edge.x, (y0 + y1) / 2 + .1, edge.z, yaw, 0, tilt);
        const fence = middle.clone().addScaledVector(right, side * (width / 2 + .05));
        parts.add(green, stretch, .06, .06, fence.x, (y0 + y1) / 2 + 1.3, fence.z, yaw, 0, tilt);
        parts.add(green, stretch, .05, .05, fence.x, (y0 + y1) / 2 + .55, fence.z, yaw, 0, tilt);
        parts.add(mesh, stretch, 1.05, .02, fence.x, (y0 + y1) / 2 + .8, fence.z, yaw, 0, tilt);
        if (piece % 2 === 0) {
          const post = a.clone().lerp(b, t0).addScaledVector(right, side * (width / 2 + .05));
          parts.add(green, .07, 1.35, .07, post.x, y0 + .68, post.z);
        }
      }
    }
  }
}

// Alambrado verde (`fence`) de 1,4 m que acompanha o chão (no alto do talude, junto do caminho principal).
function addMeshFence(parts, points, heightAt) {
  const green = material('#2f6a4c', {metalness: .25, roughness: .55});
  const mesh = material('#2f6a4c', {transparent: true, opacity: .14, side: THREE.DoubleSide, depthWrite: false});
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const direction = b.clone().sub(a).setY(0).normalize();
    const yaw = -Math.atan2(direction.z, direction.x);
    const length = a.distanceTo(b);
    const pieces = Math.max(1, Math.ceil(length / 2.4));
    for (let piece = 0; piece < pieces; piece++) {
      const from = a.clone().lerp(b, piece / pieces);
      const to = a.clone().lerp(b, (piece + 1) / pieces);
      const [y0, y1] = [heightAt(from), heightAt(to)];
      const run = length / pieces;
      const tilt = Math.atan2(y1 - y0, run);
      const middle = from.clone().lerp(to, .5);
      for (const y of [.1, 1.4]) parts.add(green, Math.hypot(run, y1 - y0), .05, .05, middle.x, (y0 + y1) / 2 + y, middle.z, yaw, 0, tilt);
      parts.add(mesh, Math.hypot(run, y1 - y0), 1.3, .02, middle.x, (y0 + y1) / 2 + .75, middle.z, yaw, 0, tilt);
      parts.add(green, .07, 1.45, .07, from.x, y0 + .72, from.z);
    }
  }
}

// Obras do terreno que acompanham o relevo (contexto): escadarias (`stairway`, do alto para baixo), passarelas cobertas
// (`covered-walk`, guarda-corpo do lado direito de quem anda na direção da linha) e muretas de arrimo (`retaining-wall`).
function addSiteWorks(scene, context, heightAt) {
  const works = new THREE.Group();
  scene.add(works);
  const parts = boxBatches(works);
  const concrete = material('#a6a7a1');
  const steel = material('#33383a', {metalness: .3, roughness: .5});
  const wall = material('#ebe8de');
  const roof = material('#4e4239');
  const post = material('#5b473a');
  const floor = material('#c9c3b5');
  const yawOf = (direction) => -Math.atan2(direction.z, direction.x);
  const bar = (surface, from, to, size, lateral, direction) => {
    const run = Math.hypot(to.x - from.x, to.z - from.z);
    const middle = from.clone().lerp(to, .5).addScaledVector(lateral, 1);
    parts.add(surface, Math.hypot(run, to.y - from.y), size, size, middle.x, middle.y, middle.z, yawOf(direction), 0,
      Math.atan2(to.y - from.y, run));
  };
  for (const {geometry, properties} of context.features) {
    const {kind} = properties;
    if (!['stairway', 'covered-walk', 'retaining-wall', 'vault-walk', 'ramp', 'fence'].includes(kind)) continue;
    const points = geometry.coordinates.map((point) => campusPosition(point));
    if (kind === 'vault-walk') {
      addVaultWalk(works, parts, points, properties, heightAt);
      continue;
    }
    if (kind === 'ramp') {
      addRampWalk(parts, points, properties);
      continue;
    }
    if (kind === 'fence') {
      addMeshFence(parts, points, heightAt);
      continue;
    }
    if (kind === 'stairway') {
      // Dois lances com patamar no meio, degraus maciços de concreto e três corrimãos (laterais e centro).
      const [top, foot] = points;
      const direction = foot.clone().sub(top).setY(0).normalize();
      const side = new THREE.Vector3(-direction.z, 0, direction.x);
      const width = properties.widthMeters ?? 8;
      const landing = properties.landingMeters ?? 2.4;
      const high = heightAt(top.clone().addScaledVector(direction, -.6));
      const low = heightAt(foot.clone().addScaledVector(direction, .8));
      const risers = Math.max(2, Math.round((high - low) / .165));
      const rise = (high - low) / risers;
      const run = .32;
      // Com pouco desnível (gramado quase na altura do platô) a escada é um lance só, sem patamar.
      // `single`: um lance só, sem patamar e sem corrimão no meio (escada do B1).
      const half = risers >= 8 && !properties.single ? Math.ceil(risers / 2) : risers;
      const start = (step) => (step - 1) * run + (step > half ? landing - run : 0);
      // No lance único o primeiro degrau fica rente ao platô e o último um espelho acima do chão: cada piso fica acima
      // do talude (que deve ter o comprimento da escada), sem a grama aparecer por cima dos degraus.
      const flush = properties.single ? 1 : 0;
      const length = start(risers + flush);
      for (let step = 1; step < risers + flush; step++) {
        const [from, to] = [start(step), start(step + 1)];
        const y = high - (step - flush) * rise;
        const middle = top.clone().addScaledVector(direction, (from + to) / 2);
        parts.add(concrete, to - from, y - low + .5, width, middle.x, (y + low - .5) / 2, middle.z, yawOf(direction));
        // Muretas laterais escalonadas: seguram o talude dos dois lados, para a grama não entrar nos degraus.
        for (const sign of [-1, 1]) {
          const cheek = middle.clone().addScaledVector(side, sign * (width / 2 + .15));
          const cheekTop = y + .35;
          parts.add(concrete, to - from + .01, cheekTop - low + .5, .3, cheek.x, (cheekTop + low - .5) / 2, cheek.z, yawOf(direction));
        }
      }
      const marks = half < risers ? [[0, high], [start(half), high - half * rise], [start(half + 1), high - half * rise], [length, low]]
        : [[0, high], [length, low + flush * rise]];
      const profile = marks.map(([along, y]) => top.clone().addScaledVector(direction, along).setY(y));
      const heightAlong = (along) => {
        const i = Math.max(1, marks.findIndex(([mark]) => mark >= along - 1e-6));
        const [[a0, y0], [a1, y1]] = [marks[i - 1], marks[i]];
        return y0 + (y1 - y0) * Math.min(1, Math.max(0, (along - a0) / Math.max(.01, a1 - a0)));
      };
      const rails = properties.single ? [-width / 2 + .15, width / 2 - .15] : [-width / 2 + .15, 0, width / 2 - .15];
      for (const offset of risers >= 8 ? rails : []) {
        const lateral = side.clone().multiplyScalar(offset);
        for (let i = 1; i < profile.length; i++) {
          for (const lift of [.45, .92]) {
            bar(steel, profile[i - 1].clone().setY(profile[i - 1].y + lift), profile[i].clone().setY(profile[i].y + lift), .05, lateral, direction);
          }
        }
        for (let along = 0; along <= length + .01; along += length / Math.ceil(length / 1.6)) {
          const y = heightAlong(along);
          const point = top.clone().addScaledVector(direction, along).add(lateral);
          parts.add(steel, .06, .95, .06, point.x, y + .47, point.z);
        }
      }
      continue;
    }
    if (kind === 'covered-walk' && properties.levelMeters !== undefined) {
      // Portas de vidro escuro nas duas pontas da ligação (no A e na ala); `doors: "end"` só na ponta final (a ponte
      // do caminho principal até o 3º andar do E começa no caminho, sem porta).
      const door = material('#2c3433', {roughness: .2, metalness: .3});
      const ends = [[points[0], points[1]], [points.at(-1), points.at(-2)]];
      for (const [end, other] of properties.doors === 'end' ? ends.slice(1) : ends) {
        const direction = end.clone().sub(other).setY(0).normalize();
        const at = end.clone().addScaledVector(direction, -.02);
        parts.add(door, .12, 2.6, (properties.widthMeters ?? 3.6) - .6, at.x, properties.levelMeters + 1.3, at.z, yawOf(direction));
      }
    }
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const direction = b.clone().sub(a).setY(0).normalize();
      const right = new THREE.Vector3(-direction.z, 0, direction.x);
      const length = a.distanceTo(b);
      const pieces = Math.ceil(length / 2.5);
      for (let piece = 0; piece < pieces; piece++) {
        const from = a.clone().lerp(b, piece / pieces);
        const to = a.clone().lerp(b, (piece + 1) / pieces);
        if (kind === 'retaining-wall') {
          const tall = properties.wallMeters ?? 1;
          const middle = from.clone().lerp(to, .5);
          parts.add(wall, length / pieces + .02, tall, .25, middle.x, tall / 2 - .1, middle.z, yawOf(direction));
          continue;
        }
        // Passarela coberta: piso, cobertura escura em uma água e guarda-corpo do lado do talude. Com `levelMeters` ela
        // fica plana nessa altura (a ligação do térreo do A com o 3º piso dos blocos), com os pilares descendo até o chão.
        const width = properties.widthMeters ?? 3.6;
        const level = properties.levelMeters;
        from.y = level ?? heightAt(from);
        to.y = level ?? heightAt(to);
        const lift = (point, y) => point.clone().setY(point.y + y);
        bar(floor, lift(from, .04), lift(to, .04), .08, new THREE.Vector3(), direction);
        const slab = from.clone().lerp(to, .5);
        parts.add(roof, Math.hypot(length / pieces, to.y - from.y) + .04, .1, width + .7, slab.x, slab.y + 3, slab.z,
          yawOf(direction), .07, Math.atan2(to.y - from.y, length / pieces));
        for (const side of level === undefined ? [1] : [-1, 1]) {
          for (const y of [.5, 1]) bar(post, lift(from, y), lift(to, y), .05, right.clone().multiplyScalar(side * width / 2), direction);
        }
        if (level !== undefined) {
          // Laje da passarela: some no platô e aparece como ponte sobre o talude.
          const middle = from.clone().lerp(to, .5);
          parts.add(floor, length / pieces + .02, .35, width, middle.x, level - .14, middle.z, yawOf(direction));
        }
        if (piece % 2 === 0) {
          for (const offset of [-width / 2, width / 2]) {
            const point = from.clone().addScaledVector(right, offset);
            const ground = level === undefined ? from.y : Math.min(from.y, heightAt(point));
            const height = from.y + 3.05 - ground;
            parts.add(post, .14, height, .14, point.x, ground + height / 2 - .05, point.z);
          }
        }
      }
    }
  }
  parts.flush();
}

function addTrees(scene, context, heightAt) {
  const trees = context.features.filter(({properties}) => properties.kind === 'tree');
  if (!trees.length) return;
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(.14, .22, 1, 6), material('#645c46'), trees.length);
  const foliage = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1), material('#ffffff'), trees.length * 2);
  const shades = ['#5b7755', '#718863', '#7f9264'].map((color) => new THREE.Color(color));
  const dummy = new THREE.Object3D();
  trees.forEach(({geometry, properties}, i) => {
    const ring = geometry.coordinates[0].slice(0, -1);
    const center = ring.reduce((sum, coordinates) => sum.add(campusPosition(coordinates)), new THREE.Vector3()).divideScalar(ring.length);
    const height = properties.heightMeters;
    const floor = heightAt(center);
    dummy.position.set(center.x, floor + height * .25, center.z);
    dummy.scale.set(1, height * .5, 1);
    dummy.updateMatrix();
    trunk.setMatrixAt(i, dummy.matrix);
    for (const crown of [0, 1]) {
      dummy.position.set(center.x + (crown - .5) * height * .33, floor + height * (.7 + crown * .15), center.z);
      dummy.rotation.y = i * .7;
      dummy.scale.set(height * .46, height * .46, height * .41).multiplyScalar(crown ? .74 : 1);
      dummy.updateMatrix();
      foliage.setMatrixAt(i * 2 + crown, dummy.matrix);
      foliage.setColorAt(i * 2 + crown, shades[(properties.shade + crown) % shades.length]);
    }
  });
  foliage.castShadow = true;
  foliage.receiveShadow = true;
  scene.add(trunk, foliage);
}

// A maquete detalhada é a do campus de Anápolis. Outros modelos (de outros tenants) chegam com a própria
// origem e usam a maquete genérica, que só extruda os contornos.
export function createCampusModel({buildings, context, destinations, origin: modelOrigin}) {
  if (modelOrigin) return createGenericCampusModel({buildings, context, destinations, origin: modelOrigin});
  return {...createAnapolisModel({buildings, context, destinations}), campusPosition};
}

function createAnapolisModel({buildings, context, destinations}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#b9c7b6');
  scene.fog = new THREE.FogExp2('#b9c7b6', .0016);
  scene.add(new THREE.HemisphereLight('#e4f4ff', '#9c896b', 2.1));
  const sun = new THREE.DirectionalLight('#fff1da', 2.7);
  sun.position.set(-125, 180, 70);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -370;
  sun.shadow.camera.right = 370;
  sun.shadow.camera.top = 370;
  sun.shadow.camera.bottom = -370;
  sun.shadow.camera.far = 650;
  sun.shadow.normalBias = .23;
  sun.shadow.bias = -.00028;
  scene.add(sun);

  const heightAt = addGround(scene, context);
  const models = new Map();
  const pickMeshes = [];
  const blockers = [];
  const destinationsById = new Map(destinations.map((destination) => [destination.id, destination]));
  const sharedEdges = sharedSubdivisionEdges(buildings.features);
  // Volumes de todos os prédios, para tirar as janelas das faces encostadas em outro prédio (ex.: B2 e C
  // junto à Clínica Odontológica).
  const volumes = buildings.features.map(({id, geometry, properties}) => ({
    id,
    points: geometry.coordinates[0].slice(0, -1).map((point) => campusPosition(point)),
    bottom: properties.baseMeters ?? 0,
    top: properties.heightMeters + .5,
  }));
  for (const {id, geometry, properties} of buildings.features) {
    const ring = geometry.coordinates[0];
    const points = ring.slice(0, -1).map((point) => campusPosition(point));
    const {heightMeters: height, kind} = properties;
    const destination = destinationsById.get(id);
    const profile = profiles[id] ?? (destination ? campusProfile : contextProfile);
    const access = destination?.entry.coordinates ? campusPosition(destination.entry.coordinates) : null;
    const approach = destination?.approachCoordinates ? campusPosition(destination.approachCoordinates) : access;
    const base = properties.baseMeters ?? (kind === 'bridge' ? 3 : .11);
    const group = new THREE.Group();
    group.name = destination?.name ?? id;
    if (properties.style === 'open-stair') {
      const body = addOpenStair(group, points, height, {open: properties.openFacing, levels: properties.levels});
      scene.add(group);
      blockers.push(body);
      continue;
    }
    if (properties.style === 'aleta') {
      const body = addAleta(group, points, {base, levels: properties.levels, top: height, band: properties.band, passage: properties.passage});
      if (properties.pilotis) addPilotis(group, points, base - .3, material('#d8cdb0'));
      scene.add(group);
      blockers.push(body);
      continue;
    }
    const twinHall = properties.roof === 'twin-gable';
    const gym = properties.style === 'gym' ? addGym(group, points, {base, height}) : null;
    const wallHeight = twinHall ? properties.eaveMeters : height;
    const roofMaterial = material(profile.roof);
    const wallMaterial = material(profile.wall);
    const body = gym?.body ?? polygonMesh(points, roofMaterial, base, wallHeight - base, wallMaterial);
    if (!gym) group.add(body);
    // O galpão do CT fica no platô de J e do CT: telhado, faixas e letreiro sobem junto com a base.
    const hall = twinHall && base > 1 ? new THREE.Group() : group;
    if (hall !== group) {
      hall.position.y = base;
      group.add(hall);
    }
    const lift = hall === group ? 0 : base;
    const hallEntrance = twinHall
      ? addTwinHall(hall, points, {eave: wallHeight - lift, ridge: height - lift, access: approach, roofMaterial, wallMaterial})
      : null;
    if (properties.pilotis) addPilotis(group, points, base, wallMaterial);
    scene.add(group);
    blockers.push(body);
    // Volumes de apoio com `levels` (ligação e pátio entre B1 e B2) ganham fachada, mas não viram destino.
    if (!destination && !properties.levels) continue;
    const isSubdivision = properties.geometryStatus === 'subdivision';
    const edges = edgesOf(points).filter((_, index) =>
      !isSubdivision || !sharedEdges.has(subdivisionEdgeKey(properties.osmWayId, ring, index)));
    const stacked = base > 1;
    const frontEntrances = properties.frontEntrances;
    // A fachada coberta pelas entradas (Bloco D e a praça acima dele) fica sem as janelas padrão.
    const libraryFront = properties.libraryFront;
    const glassFront = properties.glassFront;
    const stairFront = properties.stairFront;
    const signFront = properties.signFront;
    const outerStair = properties.outerStair;
    const columnFront = properties.columnFront;
    const slitFront = properties.slitFront;
    const blankFacing = properties.blankFacade ?? frontEntrances?.facing ?? glassFront?.facing ?? stairFront?.facing
      ?? signFront?.facing ?? outerStair?.facing ?? columnFront?.facing ?? slitFront?.facing;
    const blankEdge = blankFacing && outermostEdge(edges, blankFacing);
    const neighbours = volumes.filter((volume) => volume.id !== id);
    // Um ponto logo à frente da fachada que cai dentro de outro prédio, nessa altura, está encostado nele.
    // Abaixo do chão do platô (face do térreo do B2 virada para o talude) também conta como encostado.
    const touching = (point, y) => (y < heightAt.highest && y < heightAt(point) - .2) || neighbours.some(({points: other, bottom, top}) =>
      y >= bottom && y <= top && insidePolygon(point, other));
    const clinicFront = properties.clinicFront;
    const clinicSet = clinicFront ? new Set(clinicEdges(edges, clinicFront.facing).front) : null;
    const bandEdge = properties.bandWindows && outermostEdge(edges, properties.bandWindows);
    const band = bandEdge && {edge: bandEdge, door: libraryFront ? libraryDoorAlong(bandEdge, access ?? approach, libraryFront.doorShift) : undefined};
    // A fachada de vidro do E não tem pilastra marrom nas quinas: tira a da face seguinte, que começa na quina dela.
    // A face seguinte é a que começa onde a fachada termina (a ordem do array não segue o sentido das arestas quando o
    // contorno vem no sentido inverso, então ela é procurada pelo ponto da quina).
    const blankEnd = blankEdge && blankEdge.start.clone().addScaledVector(blankEdge.along, blankEdge.length);
    const nextEdge = blankEnd && edges.find((edge) => edge !== blankEdge && edge.start.distanceTo(blankEnd) < .05);
    const plainCorners = (glassFront || signFront) && nextEdge ? new Set([nextEdge]) : undefined;
    let entrance = gym ? gym.entrance : twinHall ? hallEntrance : buildArchitecture(group, {
      points, edges: edges.filter((edge) => edge !== blankEdge && !clinicSet?.has(edge)), profile, height: wallHeight - (stacked ? base : 0), base: stacked ? base : 0,
      levels: properties.levels, access: frontEntrances || libraryFront || clinicFront || glassFront || stairFront || signFront || outerStair || columnFront || properties.archEntrance ? null : approach,
      doors: properties.doors, roofDetails: Boolean(destination) && !isSubdivision && properties.levels !== 1 && properties.roofDetails !== false, band, plainCorners, covered: touching,
      grounded: properties.onTerrain,
    });
    if (frontEntrances) entrance = addFrontEntrances(group, edges, frontEntrances) ?? entrance;
    if (libraryFront) entrance = addLibraryFront(group, edges, libraryFront, access ?? approach, base) ?? entrance;
    if (properties.stripe) addStripe(group, edges, properties.stripe);
    if (properties.archEntrance) entrance = addArchEntrance(group, edges, properties.archEntrance) ?? entrance;
    if (clinicFront) entrance = addClinicFront(group, edges, clinicFront, wallHeight) ?? entrance;
    const glass = glassFront && addGlassFront(group, edges, glassFront, wallHeight);
    const glassEdge = glass?.edge;
    if (glass) entrance = glass.entrance;
    // A lateral do C junto à Clínica não tem a letra do bloco nas fotos.
    const stair = stairFront && addStairFront(group, edges, stairFront, wallHeight);
    const outer = outerStair && addOuterStairFront(group, edges, outerStair, wallHeight);
    if (outer) entrance = outer.entrance;
    const signed = signFront && addSignFront(group, edges, signFront, wallHeight);
    if (signed) entrance = signed.entrance;
    const column = columnFront && addColumnFront(group, edges, columnFront, wallHeight);
    if (column) entrance = column.entrance;
    // A face leste da Biblioteca e do B1 segue a foto; a porta de serviço não vira a entrada do destino.
    const slit = slitFront && addSlitFront(group, edges, slitFront, stacked ? base : 0, wallHeight);
    const stairEdge = stair?.edge ?? signed?.edge ?? outer?.edge ?? column?.edge ?? slit?.edge;
    if (stair) entrance = stair.entrance;
    if (profile.letters && /^[A-Z]\d?$/.test(destination?.shortName ?? '') && !frontEntrances) {
      addBlockLetters(group, edges, destination.shortName, wallHeight, glassEdge ? {edge: glassEdge, alongs: [2.5, glassEdge.length - 2.5]}
        : stairEdge ? {edge: stairEdge, alongs: []} : undefined);
    }
    if (!destination) continue;
    // `signView`: o enquadramento ao escolher o destino fica de frente para o letreiro (Praça de Alimentação).
    let signView = null;
    if (properties.sign) {
      const signEdge = accessEdge(edges, approach)?.edge ?? edges[0];
      addBanner(group, signEdge, {title: properties.sign, top: height + 1.35});
      signView = {outward: signEdge.outward.clone()};
    }
    // Um volume coberto por outro (a Biblioteca sob o B1) recebe o contorno rente ao próprio topo, por fora das paredes.
    const covered = properties.levels && height - (stacked ? base : 0) - properties.levels * FLOOR_HEIGHT < .3;
    const center = points.reduce((total, point) => total.add(point), new THREE.Vector3()).divideScalar(points.length);
    const outlinePoints = points.map((point) => covered
      ? point.clone().add(point.clone().sub(center).setY(0).setLength(.6)).setY(height + .08)
      : new THREE.Vector3(point.x, height + 1.18, point.z));
    const outline = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(outlinePoints),
      new THREE.LineBasicMaterial({color: '#92f8ad'}),
    );
    outline.visible = false;
    group.add(outline);
    body.userData.destinationId = id;
    pickMeshes.push(body);
    // Entradas no platô (Biblioteca, Bloco A) ficam na altura do chão de lá.
    if (entrance) entrance.position.y = heightAt(entrance.position);
    models.set(id, {body, outline, entrance, signView, height, access: access && access.clone().setY(heightAt(access))});
  }
  addTrees(scene, context, heightAt);
  addSiteWorks(scene, context, heightAt);

  const accessRing = new THREE.Mesh(new THREE.RingGeometry(1.95, 2.3, 32), new THREE.MeshBasicMaterial({
    color: '#ffd36f', side: THREE.DoubleSide, depthWrite: false,
  }));
  accessRing.rotation.x = -Math.PI / 2;
  accessRing.visible = false;
  scene.add(accessRing);
  scene.updateMatrixWorld(true);
  return {scene, models, pickMeshes, blockers, accessRing, heightAt};
}
