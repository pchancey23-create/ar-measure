import * as THREE from 'three';
import { ARButton } from 'three/addons/webxr/ARButton.js';
import { isPro, openPaywall, initPaywall } from './paywall.js?v=11';

const readout = document.getElementById('readout');
const modeLineBtn = document.getElementById('mode-line');
const modeCircleBtn = document.getElementById('mode-circle');
const modePolyBtn = document.getElementById('mode-poly');
const modeBoxBtn = document.getElementById('mode-box');
const modeCylBtn = document.getElementById('mode-cyl');
const modeSphereBtn = document.getElementById('mode-sphere');
const modeHistBtn = document.getElementById('mode-history');
const closeBtn = document.getElementById('close-btn');
const clearBtn = document.getElementById('clear-btn');
const historyPanel = document.getElementById('history-panel');
const historyList = document.getElementById('history-list');
const clearHistBtn = document.getElementById('clear-hist-btn');

[modeLineBtn, modeCircleBtn, modePolyBtn, modeBoxBtn, modeCylBtn, modeSphereBtn, modeHistBtn, closeBtn, clearBtn, historyPanel]
  .forEach((el) => el.addEventListener('beforexrselect', (e) => e.preventDefault()));

// Persistent History
const STORAGE_KEY = 'ar_measure_history';

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; }
  catch { return []; }
}

function saveMeasurement(type, summary) {
  const list = loadHistory();
  const when = new Date().toLocaleString([], {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'
  });
  list.unshift({ id: Date.now(), type, summary, when });
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  renderHistory();
}

function deleteHistoryItem(id) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(loadHistory().filter((i) => i.id !== id)));
  renderHistory();
}

function renderHistory() {
  const list = loadHistory();
  historyList.innerHTML = '';
  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'hist-empty';
    empty.textContent = 'No measurements saved yet.';
    historyList.appendChild(empty);
    clearHistBtn.style.display = 'none';
    return;
  }
  clearHistBtn.style.display = 'inline-block';
  list.forEach((item) => {
    const card = document.createElement('div');
    card.className = 'hist-card';
    const top = document.createElement('div');
    top.className = 'hist-top';
    const left = document.createElement('span');
    const badge = document.createElement('span');
    badge.className = 'hist-badge';
    badge.textContent = item.type;
    left.append(badge, document.createTextNode(` · ${item.when}`));
    const del = document.createElement('button');
    del.className = 'hist-del';
    del.textContent = '×';
    del.addEventListener('click', () => deleteHistoryItem(item.id));
    top.append(left, del);
    const val = document.createElement('div');
    val.className = 'hist-val';
    val.textContent = item.summary;
    card.append(top, val);
    historyList.appendChild(card);
  });
}

clearHistBtn.addEventListener('click', () => {
  localStorage.removeItem(STORAGE_KEY);
  renderHistory();
});
renderHistory();

// Scene, camera, renderer
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 20);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

document.body.appendChild(
  ARButton.createButton(renderer, {
    requiredFeatures: ['hit-test'],
    optionalFeatures: ['dom-overlay'],
    domOverlay: { root: document.getElementById('overlay') }
  })
);
readout.textContent = 'Tap START AR below';

const reticle = new THREE.Mesh(
  new THREE.RingGeometry(0.04, 0.055, 32).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x00ff88 })
);
reticle.matrixAutoUpdate = false;
reticle.visible = false;
scene.add(reticle);

// App state
let mode = 'line';
const placedObjects = [];
let startPoint = null;
let circleStart = null;
const circleQuat = new THREE.Quaternion();
let polyPoints = [];
let boxPoints = [];
let boxBase = null;
let cylPoints = [];
let cylBase = null;
let sphereStart = null;
let previewLine = null;
let previewCircle = null;
let previewBox = null;
let previewCyl = null;
let previewSphere = null;
const tempVec = new THREE.Vector3();

// Formatting & math helpers
function formatDistance(m) {
  return `${(m * 39.3701).toFixed(1)} in (${(m * 100).toFixed(1)} cm)`;
}

function formatArea(sqM) {
  const sqFt = sqM * 10.7639;
  return sqFt >= 1
    ? `${sqFt.toFixed(2)} sq ft (${sqM.toFixed(2)} m²)`
    : `${(sqM * 1550.0031).toFixed(1)} sq in (${(sqM * 10000).toFixed(0)} cm²)`;
}

function formatVolume(cuM) {
  const cuFt = cuM * 35.3147;
  const liters = cuM * 1000;
  return cuFt >= 1
    ? `${cuFt.toFixed(2)} cu ft (${liters.toFixed(1)} L)`
    : `${(cuM * 61023.744).toFixed(1)} cu in (${liters.toFixed(2)} L)`;
}

function calcPolygonPerimeter(pts) {
  let total = 0;
  for (let i = 0; i < pts.length; i++) total += pts[i].distanceTo(pts[(i + 1) % pts.length]);
  return total;
}

function calcPolygonArea(pts) {
  const sum = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3(), cross = new THREE.Vector3();
  for (let i = 1; i < pts.length - 1; i++) {
    ab.subVectors(pts[i], pts[0]);
    ac.subVectors(pts[i + 1], pts[0]);
    cross.crossVectors(ab, ac);
    sum.add(cross);
  }
  return 0.5 * sum.length();
}

function computeBoxBase(p1, p2, p3) {
  const baseY = (p1.y + p2.y + p3.y) / 3;
  const u = new THREE.Vector3(p2.x - p1.x, 0, p2.z - p1.z);
  const L = Math.max(0.005, u.length());
  const uDir = u.clone().normalize();
  const vDir = new THREE.Vector3(-uDir.z, 0, uDir.x);
  const d = new THREE.Vector3(p3.x - p2.x, 0, p3.z - p2.z);
  const signedW = d.dot(vDir);
  const W = Math.max(0.005, Math.abs(signedW));
  const wDir = vDir.clone().multiplyScalar(signedW >= 0 ? 1 : -1);
  const center = new THREE.Vector3(p1.x, baseY, p1.z)
    .addScaledVector(uDir, L / 2).addScaledVector(wDir, W / 2);
  return { L, W, baseY, center, rotY: Math.atan2(-uDir.z, uDir.x) };
}

// 3D drawing helpers
function disposeObject(obj) {
  scene.remove(obj);
  obj.traverse((child) => { if (child.geometry) child.geometry.dispose(); });
}

function createDot(pos) {
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.008, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0x00ff88 })
  );
  dot.position.copy(pos);
  scene.add(dot);
  placedObjects.push(dot);
}

function createLine(p1, p2, color) {
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([p1, p2]),
    new THREE.LineBasicMaterial({ color })
  );
  line.frustumCulled = false;
  scene.add(line);
  return line;
}

function createCircleMesh(edgeColor = 0xffffff) {
  const group = new THREE.Group();
  const fill = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.25, side: THREE.DoubleSide })
  );
  const ringPts = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    ringPts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
  }
  const outline = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(ringPts),
    new THREE.LineBasicMaterial({ color: edgeColor })
  );
  group.add(fill, outline);
  scene.add(group);
  return group;
}

function createPolygonFill(pts) {
  const verts = [];
  for (let i = 1; i < pts.length - 1; i++) {
    verts.push(
      pts[0].x, pts[0].y, pts[0].z,
      pts[i].x, pts[i].y, pts[i].z,
      pts[i + 1].x, pts[i + 1].y, pts[i + 1].z
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.28, side: THREE.DoubleSide })
  );
  mesh.frustumCulled = false;
  scene.add(mesh);
  placedObjects.push(mesh);
}

function createBoxMesh(L, H, W, edgeColor = 0xffffff) {
  const group = new THREE.Group();
  const geo = new THREE.BoxGeometry(L, H, W);
  const fill = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.24, side: THREE.DoubleSide })
  );
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo),
    new THREE.LineBasicMaterial({ color: edgeColor })
  );
  group.add(fill, edges);
  scene.add(group);
  return group;
}

function createCylinderMesh(r, h, edgeColor = 0xffffff) {
  const group = new THREE.Group();
  const geo = new THREE.CylinderGeometry(r, r, h, 36);
  const fill = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.24, side: THREE.DoubleSide })
  );
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo),
    new THREE.LineBasicMaterial({ color: edgeColor })
  );
  group.add(fill, edges);
  scene.add(group);
  return group;
}

function createSphereMesh(edgeColor = 0xffffff) {
  const group = new THREE.Group();
  const geo = new THREE.SphereGeometry(1, 24, 16);
  const fill = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.24, side: THREE.DoubleSide })
  );
  const wire = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ color: edgeColor, wireframe: true, transparent: true, opacity: 0.35 })
  );
  group.add(fill, wire);
  scene.add(group);
  return group;
}

function clearPreviews() {
  if (previewLine) { disposeObject(previewLine); previewLine = null; }
  if (previewCircle) { disposeObject(previewCircle); previewCircle = null; }
  if (previewBox) { disposeObject(previewBox); previewBox = null; }
  if (previewCyl) { disposeObject(previewCyl); previewCyl = null; }
  if (previewSphere) { disposeObject(previewSphere); previewSphere = null; }
}

function modeHint() {
  if (mode === 'line') return 'Line: tap start point';
  if (mode === 'circle') return 'Circle: tap first edge point';
  if (mode === 'poly') return 'Polygon: tap 3+ corners';
  if (mode === 'box') return 'Box 1/4: tap first base corner';
  if (mode === 'cyl') return 'Cylinder 1/3: tap base edge';
  return 'Sphere 1/2: tap one side';
}
function resetInProgress() {
  clearPreviews();
  startPoint = null;
  circleStart = null;
  polyPoints = [];
  boxPoints = [];
  boxBase = null;
  cylPoints = [];
  cylBase = null;
  sphereStart = null;
  closeBtn.style.display = 'none';
}
function updateLocks() {
  const locked = !isPro();
  modeCircleBtn.textContent = locked ? '🔒 Circle' : 'Circle';
  modePolyBtn.textContent = locked ? '🔒 Polygon' : 'Polygon';
  modeBoxBtn.textContent = locked ? '🔒 3D Box' : '3D Box';
  modeCylBtn.textContent = locked ? '🔒 3D Cyl' : '3D Cyl';
  modeSphereBtn.textContent = locked ? '🔒 3D Sphere' : '3D Sphere';
  modeHistBtn.textContent = locked ? '🔒 History' : 'History';
}
initPaywall(updateLocks);
updateLocks();

function setMode(newMode) {
    if (newMode !== 'line' && !isPro()) {
    openPaywall();
    return;
  }
  mode = newMode;
  modeLineBtn.classList.toggle('active', mode === 'line');
  modeCircleBtn.classList.toggle('active', mode === 'circle');
  modePolyBtn.classList.toggle('active', mode === 'poly');
  modeBoxBtn.classList.toggle('active', mode === 'box');
  modeCylBtn.classList.toggle('active', mode === 'cyl');
  modeSphereBtn.classList.toggle('active', mode === 'sphere');
  modeHistBtn.classList.toggle('active', mode === 'history');
  resetInProgress();

  if (mode === 'history') {
    historyPanel.style.display = 'flex';
    readout.style.display = 'none';
    clearBtn.style.display = 'none';
    renderHistory();
  } else {
    historyPanel.style.display = 'none';
    readout.style.display = 'block';
    clearBtn.style.display = placedObjects.length > 0 ? 'block' : 'none';
    readout.textContent = renderer.xr.isPresenting ? modeHint() : 'Tap START AR below';
  }
}

modeLineBtn.addEventListener('click', () => setMode('line'));
modeCircleBtn.addEventListener('click', () => setMode('circle'));
modePolyBtn.addEventListener('click', () => setMode('poly'));
modeBoxBtn.addEventListener('click', () => setMode('box'));
modeCylBtn.addEventListener('click', () => setMode('cyl'));
modeSphereBtn.addEventListener('click', () => setMode('sphere'));
modeHistBtn.addEventListener('click', () => setMode('history'));

closeBtn.addEventListener('click', () => {
  if (polyPoints.length < 3) return;
  placedObjects.push(createLine(polyPoints[polyPoints.length - 1], polyPoints[0], 0xffffff));
  createPolygonFill(polyPoints);
  const summary =
    `Area: ${formatArea(calcPolygonArea(polyPoints))}\n` +
    `Perim: ${formatDistance(calcPolygonPerimeter(polyPoints))}`;
  readout.textContent = summary;
  saveMeasurement('Polygon', summary);
  resetInProgress();
});

clearBtn.addEventListener('click', () => {
  placedObjects.forEach(disposeObject);
  placedObjects.length = 0;
  resetInProgress();
  clearBtn.style.display = 'none';
  readout.textContent = modeHint();
});

const controller = renderer.xr.getController(0);
controller.addEventListener('select', () => {
  if (!reticle.visible || mode === 'history') return;
  const tapPos = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
  clearBtn.style.display = 'block';

  if (mode === 'line') {
    if (!startPoint) {
      startPoint = tapPos;
      createDot(startPoint);
      previewLine = createLine(startPoint, startPoint.clone(), 0xffff00);
      readout.textContent = 'Aim at end point & tap';
    } else {
      createDot(tapPos);
      placedObjects.push(createLine(startPoint, tapPos, 0xffffff));
      const summary = formatDistance(startPoint.distanceTo(tapPos));
      readout.textContent = summary;
      saveMeasurement('Line', summary);
      resetInProgress();
    }
  } else if (mode === 'circle') {
    if (!circleStart) {
      circleStart = tapPos;
      circleQuat.setFromRotationMatrix(reticle.matrix);
      createDot(circleStart);
      previewCircle = createCircleMesh(0xffff00);
      previewCircle.position.copy(circleStart);
      previewCircle.quaternion.copy(circleQuat);
      previewCircle.scale.set(0.005, 1, 0.005);
      readout.textContent = 'Tap opposite edge of circle';
    } else {
      createDot(tapPos);
      const d = circleStart.distanceTo(tapPos);
      const r = Math.max(0.005, d / 2);
      const finalCircle = createCircleMesh(0xffffff);
      finalCircle.position.addVectors(circleStart, tapPos).multiplyScalar(0.5);
      finalCircle.quaternion.copy(circleQuat);
      finalCircle.scale.set(r, 1, r);
      placedObjects.push(finalCircle);
      const summary =
        `Area: ${formatArea(Math.PI * r * r)}\n` +
        `Circ: ${formatDistance(Math.PI * d)}\n` +
        `Diam: ${formatDistance(d)}`;
      readout.textContent = summary;
      saveMeasurement('Circle', summary);
      resetInProgress();
    }
  } else if (mode === 'poly') {
    createDot(tapPos);
    if (polyPoints.length > 0) {
      placedObjects.push(createLine(polyPoints[polyPoints.length - 1], tapPos, 0xffffff));
    }
    polyPoints.push(tapPos);
    clearPreviews();
    previewLine = createLine(tapPos, tapPos.clone(), 0xffff00);
    if (polyPoints.length >= 3) {
      closeBtn.style.display = 'block';
      readout.textContent = `${polyPoints.length} corners — tap next or Close Shape`;
    } else {
      readout.textContent = `Corner ${polyPoints.length} set — tap next corner`;
    }
  } else if (mode === 'box') {
    if (boxPoints.length < 3) {
      createDot(tapPos);
      if (boxPoints.length > 0) {
        placedObjects.push(createLine(boxPoints[boxPoints.length - 1], tapPos, 0xffffff));
      }
      boxPoints.push(tapPos);
      clearPreviews();
      if (boxPoints.length === 1) {
        previewLine = createLine(tapPos, tapPos.clone(), 0xffff00);
        readout.textContent = 'Box 2/4: tap length corner';
      } else if (boxPoints.length === 2) {
        previewLine = createLine(tapPos, tapPos.clone(), 0xffff00);
        readout.textContent = 'Box 3/4: tap width corner';
      } else {
        boxBase = computeBoxBase(boxPoints[0], boxPoints[1], boxPoints[2]);
        previewBox = createBoxMesh(boxBase.L, 1, boxBase.W, 0xffff00);
        previewBox.position.copy(boxBase.center);
        previewBox.rotation.y = boxBase.rotY;
        previewBox.scale.y = 0.01;
        readout.textContent = 'Box 4/4: aim at top & tap for height';
      }
    } else {
      const H = Math.max(0.005, Math.abs(tapPos.y - boxBase.baseY));
      const sign = tapPos.y >= boxBase.baseY ? 1 : -1;
      const finalBox = createBoxMesh(boxBase.L, H, boxBase.W, 0xffffff);
      finalBox.position.set(boxBase.center.x, boxBase.baseY + sign * (H / 2), boxBase.center.z);
      finalBox.rotation.y = boxBase.rotY;
      placedObjects.push(finalBox);
      const { L, W } = boxBase;
      const summary =
        `Vol: ${formatVolume(L * W * H)}\n` +
        `Surf Area: ${formatArea(2 * (L * W + L * H + W * H))}\n` +
        `${(L * 39.3701).toFixed(1)} × ${(W * 39.3701).toFixed(1)} × ${(H * 39.3701).toFixed(1)} in`;
      readout.textContent = summary;
      saveMeasurement('3D Box', summary);
      resetInProgress();
    }
  } else if (mode === 'cyl') {
    if (cylPoints.length === 0) {
      createDot(tapPos);
      cylPoints.push(tapPos);
      previewCircle = createCircleMesh(0xffff00);
      previewCircle.position.copy(tapPos);
      previewCircle.scale.set(0.005, 1, 0.005);
      readout.textContent = 'Cylinder 2/3: tap opposite base edge';
    } else if (cylPoints.length === 1) {
      createDot(tapPos);
      cylPoints.push(tapPos);
      const p1 = cylPoints[0];
      const baseY = (p1.y + tapPos.y) / 2;
      const d = Math.hypot(tapPos.x - p1.x, tapPos.z - p1.z);
      const r = Math.max(0.005, d / 2);
      const cx = (p1.x + tapPos.x) / 2, cz = (p1.z + tapPos.z) / 2;
      cylBase = { r, d, baseY, cx, cz };
      clearPreviews();
      previewCyl = createCylinderMesh(r, 1, 0xffff00);
      previewCyl.position.set(cx, baseY, cz);
      previewCyl.scale.y = 0.01;
      readout.textContent = 'Cylinder 3/3: aim at top & tap for height';
    } else {
      const H = Math.max(0.005, Math.abs(tapPos.y - cylBase.baseY));
      const sign = tapPos.y >= cylBase.baseY ? 1 : -1;
      const finalCyl = createCylinderMesh(cylBase.r, H, 0xffffff);
      finalCyl.position.set(cylBase.cx, cylBase.baseY + sign * (H / 2), cylBase.cz);
      placedObjects.push(finalCyl);
      const { r, d } = cylBase;
      const summary =
        `Vol: ${formatVolume(Math.PI * r * r * H)}\n` +
        `Surf Area: ${formatArea(2 * Math.PI * r * (r + H))}\n` +
        `D: ${(d * 39.3701).toFixed(1)} in × H: ${(H * 39.3701).toFixed(1)} in`;
      readout.textContent = summary;
      saveMeasurement('3D Cylinder', summary);
      resetInProgress();
    }
  } else if (mode === 'sphere') {
    if (!sphereStart) {
      sphereStart = tapPos;
      createDot(sphereStart);
      previewSphere = createSphereMesh(0xffff00);
      previewSphere.position.copy(sphereStart);
      previewSphere.scale.set(0.005, 0.005, 0.005);
      readout.textContent = 'Sphere 2/2: tap opposite side';
    } else {
      createDot(tapPos);
      const d = sphereStart.distanceTo(tapPos);
      const r = Math.max(0.005, d / 2);
      const finalSphere = createSphereMesh(0xffffff);
      finalSphere.position.addVectors(sphereStart, tapPos).multiplyScalar(0.5);
      finalSphere.scale.set(r, r, r);
      placedObjects.push(finalSphere);
      const summary =
        `Vol: ${formatVolume((4 / 3) * Math.PI * r * r * r)}\n` +
        `Surf Area: ${formatArea(4 * Math.PI * r * r)}\n` +
        `Diam: ${formatDistance(d)}`;
      readout.textContent = summary;
      saveMeasurement('3D Sphere', summary);
      resetInProgress();
    }
  }
});
scene.add(controller);

let hitTestSource = null;
let hitTestSourceRequested = false;

renderer.setAnimationLoop((timestamp, frame) => {
  if (frame) {
    const referenceSpace = renderer.xr.getReferenceSpace();
    const session = renderer.xr.getSession();

    if (!hitTestSourceRequested) {
      if (mode !== 'history') readout.textContent = 'Move phone to scan surface';
      session.requestReferenceSpace('viewer').then((viewerSpace) => {
        session.requestHitTestSource({ space: viewerSpace }).then((source) => {
          hitTestSource = source;
        });
      });
      session.addEventListener('end', () => {
        hitTestSourceRequested = false;
        hitTestSource = null;
        if (mode !== 'history') readout.textContent = 'Tap START AR below';
      });
      hitTestSourceRequested = true;
    }

    if (hitTestSource) {
      const hits = frame.getHitTestResults(hitTestSource);
      if (hits.length > 0 && mode !== 'history') {
        reticle.visible = true;
        reticle.matrix.fromArray(hits[0].getPose(referenceSpace).transform.matrix);
        tempVec.setFromMatrixPosition(reticle.matrix);

        const activeAnchor =
          mode === 'line' ? startPoint :
          mode === 'poly' ? (polyPoints.length > 0 ? polyPoints[polyPoints.length - 1] : null) :
          (mode === 'box' && boxPoints.length > 0 && boxPoints.length < 3 ? boxPoints[boxPoints.length - 1] : null);

        if (!activeAnchor && !circleStart && !sphereStart && cylPoints.length === 0 && !previewBox && placedObjects.length === 0) {
          readout.textContent = modeHint();
        }

        if (activeAnchor && previewLine) {
          const pos = previewLine.geometry.attributes.position;
          pos.setXYZ(1, tempVec.x, tempVec.y, tempVec.z);
          pos.needsUpdate = true;
          if (mode === 'line') readout.textContent = formatDistance(activeAnchor.distanceTo(tempVec));
        }

        if (mode === 'circle' && circleStart && previewCircle) {
          const d = circleStart.distanceTo(tempVec);
          const r = Math.max(0.005, d / 2);
          previewCircle.position.addVectors(circleStart, tempVec).multiplyScalar(0.5);
          previewCircle.scale.set(r, 1, r);
          readout.textContent = `Diam: ${formatDistance(d)} — tap opposite edge`;
        }

        if (mode === 'cyl' && cylPoints.length === 1 && previewCircle) {
          const p1 = cylPoints[0];
          const d = Math.hypot(tempVec.x - p1.x, tempVec.z - p1.z);
          const r = Math.max(0.005, d / 2);
          previewCircle.position.set((p1.x + tempVec.x) / 2, (p1.y + tempVec.y) / 2, (p1.z + tempVec.z) / 2);
          previewCircle.scale.set(r, 1, r);
          readout.textContent = `Diam: ${formatDistance(d)} — tap opposite edge`;
        }

        if (mode === 'cyl' && previewCyl && cylBase) {
          const h = Math.max(0.01, Math.abs(tempVec.y - cylBase.baseY));
          const sign = tempVec.y >= cylBase.baseY ? 1 : -1;
          previewCyl.scale.y = h;
          previewCyl.position.y = cylBase.baseY + sign * (h / 2);
          readout.textContent = `Height: ${formatDistance(h)} — tap to lock`;
        }

        if (mode === 'box' && previewBox && boxBase) {
          const h = Math.max(0.01, Math.abs(tempVec.y - boxBase.baseY));
          const sign = tempVec.y >= boxBase.baseY ? 1 : -1;
          previewBox.scale.y = h;
          previewBox.position.y = boxBase.baseY + sign * (h / 2);
          readout.textContent = `Height: ${formatDistance(h)} — tap to lock`;
        }

        if (mode === 'sphere' && sphereStart && previewSphere) {
          const d = sphereStart.distanceTo(tempVec);
          const r = Math.max(0.005, d / 2);
          previewSphere.position.addVectors(sphereStart, tempVec).multiplyScalar(0.5);
          previewSphere.scale.set(r, r, r);
          readout.textContent = `Diam: ${formatDistance(d)} — tap opposite side`;
        }
      } else {
        reticle.visible = false;
      }
    }
  }
  renderer.render(scene, camera);
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js');
}
