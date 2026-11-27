import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';

export function createPreview(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xffffff);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 4000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.addEventListener('change', draw);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(-40, -60, 90);
  scene.add(sun);
  const material = new THREE.MeshStandardMaterial({ color: 0x6f95e8, roughness: 0.6, flatShading: true });
  let model = null, grid = null;

  function draw() { renderer.render(scene, camera); }
  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  }
  new ResizeObserver(resize).observe(container);

  return {
    show(mesh) {
      for (const o of [model, grid]) if (o) { scene.remove(o); o.geometry.dispose(); }
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array((mesh.vertProperties.length / mesh.numProp) * 3);
      for (let i = 0; i < pos.length / 3; i++) pos.set(mesh.vertProperties.subarray(i * mesh.numProp, i * mesh.numProp + 3), i * 3);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(mesh.triVerts), 1));
      geo.computeVertexNormals();
      geo.computeBoundingBox();
      const box = geo.boundingBox, c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
      model = new THREE.Mesh(geo, material);
      scene.add(model);
      const span = Math.ceil(Math.max(size.x, size.y) / 10 + 2) * 10;
      grid = new THREE.GridHelper(span, span / 5, 0xd5dae3, 0xe8ebf0);
      grid.rotation.x = Math.PI / 2;
      grid.position.set(c.x, c.y, -0.02);
      scene.add(grid);
      resize();
      const dist = (Math.max(size.x / Math.max(camera.aspect, 0.5), size.y) / 2 / Math.tan((camera.fov * Math.PI) / 360)) * 1.25;
      controls.target.copy(c);
      camera.position.set(c.x, c.y - dist * 0.55, c.z + dist * 0.85);
      controls.update();
      draw();
    },
  };
}
