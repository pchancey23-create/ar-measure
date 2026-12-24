import * as THREE from 'three';
import { ARButton } from 'three/addons/webxr/ARButton.js';

const readout = document.getElementById('readout');
const modeLineBtn = document.getElementById('mode-line');
const modePolyBtn = document.getElementById('mode-poly');
const closeBtn = document.getElementById('close-btn');
const clearBtn = document.getElementById('clear-btn');

[modeLineBtn, modePolyBtn, closeBtn, clearBtn].forEach((btn) => {
  btn.addEventListener('beforexrselect', (e) => e.preventDefault());
});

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

let mode = 'line';
const placedObjects = [];
let startPoint = null;
let polyPoints = [];
let previewLine = null;
const tempVec = new THREE.Vector3();

function formatDistance(m) {
  return `${(m * 39.3701).toFixed(1)} in (${(m * 100).toFixed(1)} cm)`;
}

function formatArea(sqM) {
  const sqFt = sqM * 10.7639;
  return sqFt >= 1
    ? `${sqFt.toFixed(2)} sq ft (${sqM.toFixed(2)} m²)`
    : `${(sqM * 1550.0031).toFixed(1)} sq in (${(sqM * 10000).toFixed(0)} cm²)`;
}

function calcPolygonPerimeter(pts) {
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    total += pts[i].distanceTo(pts[(i + 1) % pts.length]);
  }
  return total;
}

function calcPolygonArea(pts) {
  const sum = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();
  for (let i = 1; i < pts.length - 1; i++) {
    ab.subVectors(pts[i], pts[0]);
    ac.subVectors(pts[i + 1], pts[0]);
    cross.crossVectors(ab, ac);
    sum.add(cross);
  }
  return 0.5 * sum.length();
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
  const geo = new THREE.BufferGeometry().setFromPoints([p1, p2]);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color }));
  line.frustumCulled = false;
  scene.add(line);
  return line;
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
    new THREE.MeshBasicMaterial({
      color: 0x00ff88, transparent: true, opacity: 0.28, side: THREE.DoubleSide
    })
  );
  mesh.frustumCulled = false;
  scene.add(mesh);
  placedObjects.push(mesh);
}

function clearPreview() {
  if (previewLine) {
    scene.remove(previewLine);
    previewLine.geometry.dispose();
    previewLine = null;
  }
}

function setMode(newMode) {
  mode = newMode;
  modeLineBtn.classList.toggle('active', mode === 'line');
  modePolyBtn.classList.toggle('active', mode === 'poly');
  clearPreview();
  startPoint = null;
  polyPoints = [];
  closeBtn.style.display = 'none';
  readout.textContent = mode === 'line' ? 'Line: tap start point' : 'Polygon: tap 3+ corners';
}

modeLineBtn.addEventListener('click', () => setMode('line'));
modePolyBtn.addEventListener('click', () => setMode('poly'));

closeBtn.addEventListener('click', () => {
  if (polyPoints.length < 3) return;
  placedObjects.push(createLine(polyPoints[polyPoints.length - 1], polyPoints[0], 0xffffff));
  createPolygonFill(polyPoints);
  readout.textContent =
    `Area: ${formatArea(calcPolygonArea(polyPoints))}\n` +
    `Perim: ${formatDistance(calcPolygonPerimeter(polyPoints))}`;
  clearPreview();
  polyPoints = [];
  closeBtn.style.display = 'none';
});

clearBtn.addEventListener('click', () => {
  placedObjects.forEach((o) => { scene.remove(o); o.geometry.dispose(); });
  placedObjects.length = 0;
  clearPreview();
  startPoint = null;
  polyPoints = [];
  closeBtn.style.display = 'none';
  clearBtn.style.display = 'none';
  readout.textContent = mode === 'line' ? 'Line: tap start point' : 'Polygon: tap 3+ corners';
});

const controller = renderer.xr.getController(0);
controller.addEventListener('select', () => {
  if (!reticle.visible) return;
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
      readout.textContent = formatDistance(startPoint.distanceTo(tapPos));
      clearPreview();
      startPoint = null;
    }
  } else {
    createDot(tapPos);
    if (polyPoints.length > 0) {
      placedObjects.push(createLine(polyPoints[polyPoints.length - 1], tapPos, 0xffffff));
    }
    polyPoints.push(tapPos);
    clearPreview();
    previewLine = createLine(tapPos, tapPos.clone(), 0xffff00);

    if (polyPoints.length >= 3) {
      closeBtn.style.display = 'block';
      readout.textContent = `${polyPoints.length} corners — tap next or Close Shape`;
    } else {
      readout.textContent = `Corner ${polyPoints.length} set — tap next corner`;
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
      readout.textContent = 'Move phone to scan surface';
      session.requestReferenceSpace('viewer').then((viewerSpace) => {
        session.requestHitTestSource({ space: viewerSpace }).then((source) => {
          hitTestSource = source;
        });
      });
      session.addEventListener('end', () => {
        hitTestSourceRequested = false;
        hitTestSource = null;
        readout.textContent = 'Tap START AR below';
      });
      hitTestSourceRequested = true;
    }

    if (hitTestSource) {
      const hits = frame.getHitTestResults(hitTestSource);
      if (hits.length > 0) {
        reticle.visible = true;
        reticle.matrix.fromArray(hits[0].getPose(referenceSpace).transform.matrix);

        const anchor = mode === 'line'
          ? startPoint
          : (polyPoints.length > 0 ? polyPoints[polyPoints.length - 1] : null);

        if (!anchor && placedObjects.length === 0) {
          readout.textContent = mode === 'line' ? 'Line: tap start point' : 'Polygon: tap 3+ corners';
        }

        if (anchor && previewLine) {
          tempVec.setFromMatrixPosition(reticle.matrix);
          const pos = previewLine.geometry.attributes.position;
          pos.setXYZ(1, tempVec.x, tempVec.y, tempVec.z);
          pos.needsUpdate = true;
          if (mode === 'line') {
            readout.textContent = formatDistance(anchor.distanceTo(tempVec));
          }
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
