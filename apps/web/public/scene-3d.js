/**
 * AIIT 3D scroll stages, drawn with the locally served Three.js build (/assets/vendor/three.aiit.min.js).
 *
 * [data-scene="stage"]  Stage 01, 520vh: a procedural brushed-aluminium workstation laptop.
 *   0.00–0.25  zero-login launch     the lid hinges 0° → 108°, the screen lights and its oscilloscope runs
 *   0.25–0.50  network and RF        a glass layer rises; Wi-Fi wavefronts pulse; a packet rides the 3-hop route
 *   0.50–0.75  local brain and mail  the AIIT 3B silicon lifts with a moving specular sweep, plus the TLS layer
 *   0.75–1.00  fleet control         the layers re-seat; the camera settles on an elevation
 * [data-scene="fleet"]  Stage 02, 260vh: a Mac laptop, the AIIT local server blade and a Windows workstation,
 *   linked by TLS/HMAC splines; the camera rides the link into the server, then the telemetry cards fan out.
 *
 * Scroll progress (0 → 1) arrives from motion.js (GSAP ScrollTrigger, scrub: 1) as `aiit:stage` / `aiit:fleet`
 * events; without GSAP each scene reads its own section position. A live loop keeps the hardware moving
 * (damped pointer parallax, wavefronts, packets, scanlines) only while the stage is on screen, the tab is
 * visible and motion is allowed. Reduced motion draws one still frame. Software WebGL keeps the SVG drawings.
 * Pixel ratio is capped at 2.
 */
const reduced = matchMedia('(prefers-reduced-motion: reduce)');


/** Hardware WebGL only: headless and blocklisted browsers hand out software rasterisers. */
function webglAvailable() {
  try {
    const probe = document.createElement('canvas');
    const options = { failIfMajorPerformanceCaveat: true, powerPreference: 'high-performance' };
    const gl = probe.getContext('webgl2', options) || probe.getContext('webgl', options);
    if (!gl) return false;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
  } catch {
    return false;
  }
}

const clamp01 = value => Math.min(1, Math.max(0, value));
/** 0 → 1 across [from, to] of the overall progress, eased in and out. */
const span = (p, from, to) => { const t = clamp01((p - from) / (to - from)); return t * t * (3 - 2 * t); };
const MONO = '600 {size}px "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';
const mono = size => MONO.replace('{size}', String(size));

function canvasTexture(THREE, width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Fine horizontal grain: the brushed finish, used as a roughness map. */
function brushedTexture(THREE) {
  const texture = canvasTexture(THREE, 512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#7a7a7a';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y++) {
      const shade = 110 + Math.round(Math.random() * 50);
      ctx.fillStyle = `rgba(${shade},${shade},${shade},${0.25 + Math.random() * 0.35})`;
      ctx.fillRect(0, y, w, 1);
    }
  });
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  return texture;
}

/** Live telemetry grid shown on the laptop screen once it lights. */
function screenTexture(THREE) {
  return canvasTexture(THREE, 1024, 640, (ctx, w, h) => {
    ctx.fillStyle = '#07080b';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += 32) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke(); }
    for (let y = 0; y <= h; y += 32) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); ctx.stroke(); }
    ctx.fillStyle = '#f8f8f6';
    ctx.font = mono(22);
    ctx.fillText('AIIT  /  DEVICE-SIGNED LAUNCH', 48, 70);
    ctx.fillStyle = '#14b8a6';
    ctx.fillRect(48, 92, 10, 10);
    ctx.fillStyle = 'rgba(248,248,246,0.62)';
    ctx.font = mono(17);
    ctx.fillText('SESSION OPEN  ·  NO PASSWORD PROMPT', 70, 102);
    const rows = [['WI-FI', '-54 dBm'], ['GATEWAY', '2 ms'], ['DNS', '11 ms'], ['MAIL TLS', 'VERIFIED']];
    rows.forEach(([label, value], i) => {
      const y = 190 + i * 58;
      ctx.fillStyle = 'rgba(255,255,255,0.09)';
      ctx.fillRect(48, y + 18, w - 96, 1);
      ctx.fillStyle = 'rgba(248,248,246,0.55)';
      ctx.font = mono(17);
      ctx.fillText(label, 48, y);
      ctx.fillStyle = i === 3 ? '#14b8a6' : '#f8f8f6';
      ctx.font = mono(22);
      ctx.textAlign = 'right';
      ctx.fillText(value, w - 48, y);
      ctx.textAlign = 'left';
    });
    // The oscilloscope line is drawn live by stageWorld() on its own strip.
  });
}

/** Glass diagnostic layer: concentric Wi-Fi arcs with dBm rings and a traceroute legend. */
function diagnosticTexture(THREE) {
  return canvasTexture(THREE, 1024, 1024, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    const cx = w * 0.3, cy = h * 0.72;
    [-40, -55, -67, -80].forEach((dbm, i) => {
      const r = 110 + i * 105;
      ctx.strokeStyle = i === 0 ? 'rgba(20,184,166,0.95)' : `rgba(248,248,246,${0.55 - i * 0.1})`;
      ctx.lineWidth = i === 0 ? 5 : 3;
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI * 0.85, -Math.PI * 0.15);
      ctx.stroke();
      ctx.fillStyle = 'rgba(248,248,246,0.8)';
      ctx.font = mono(26);
      ctx.fillText(dbm + ' dBm', cx + Math.cos(-Math.PI * 0.15) * r + 14, cy + Math.sin(-Math.PI * 0.15) * r);
    });
    ctx.fillStyle = '#14b8a6';
    ctx.fillRect(cx - 10, cy - 10, 20, 20);
    ctx.fillStyle = 'rgba(248,248,246,0.9)';
    ctx.font = mono(28);
    ctx.fillText('RF  /  TRACEROUTE', 48, 80);
    ctx.fillStyle = 'rgba(248,248,246,0.55)';
    ctx.font = mono(22);
    ['HOP 1  GATEWAY', 'HOP 2  ISP EDGE', 'HOP 3  MAIL HOST'].forEach((line, i) => ctx.fillText(line, 48, 130 + i * 38));
  });
}

/** Matte silicon die with indigo traces. */
function siliconTexture(THREE) {
  return canvasTexture(THREE, 1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = '#0c0d10';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(93,62,201,0.85)';
    ctx.lineWidth = 3;
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 64; i++) {
      let x = rand() * w, y = rand() * h;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 4; s++) {
        if (rand() > 0.5) x += (rand() - 0.5) * 300; else y += (rand() - 0.5) * 300;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.fillStyle = 'rgba(160,140,255,0.9)';
      ctx.fillRect(x - 4, y - 4, 8, 8);
    }
    ctx.fillStyle = '#0c0d10';
    ctx.fillRect(w * 0.2, h * 0.36, w * 0.6, h * 0.28);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(w * 0.2, h * 0.36, w * 0.6, h * 0.28);
    ctx.fillStyle = '#f8f8f6';
    ctx.font = mono(52);
    ctx.textAlign = 'center';
    ctx.fillText('AIIT 3B', w / 2, h * 0.48);
    ctx.fillStyle = 'rgba(248,248,246,0.6)';
    ctx.font = mono(26);
    ctx.fillText('LOCAL SILICON  ·  OFFLINE', w / 2, h * 0.56);
  });
}

function labelTexture(THREE, title, detail) {
  return canvasTexture(THREE, 1024, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 3;
    ctx.strokeRect(6, 6, w - 12, h - 12);
    ctx.fillStyle = 'rgba(248,248,246,0.95)';
    ctx.font = mono(54);
    ctx.fillText(title, 56, 150);
    ctx.fillStyle = '#14b8a6';
    ctx.fillRect(56, 210, 18, 18);
    ctx.fillStyle = 'rgba(248,248,246,0.7)';
    ctx.font = mono(30);
    ctx.fillText(detail, 92, 228);
  });
}

/** Soft contact shadow under the chassis. */
function shadowTexture(THREE) {
  return canvasTexture(THREE, 256, 256, (ctx, w, h) => {
    const gradient = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gradient.addColorStop(0, 'rgba(0,0,0,0.75)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  });
}

/** Studio environment built from emissive softboxes, prefiltered with PMREMGenerator for reflections. */
function studioEnvironment(THREE, renderer) {
  const room = new THREE.Scene();
  room.background = new THREE.Color(0x1a1c22);
  const box = new THREE.PlaneGeometry(1, 1);
  const panel = (color, intensity, size, position, look) => {
    const mesh = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }));
    mesh.scale.set(size[0], size[1], 1);
    mesh.position.set(...position);
    mesh.lookAt(...look);
    room.add(mesh);
  };
  panel(0xffffff, 7, [10, 3], [0, 7, 2], [0, 0, 0]);     // overhead strip
  panel(0xffffff, 4, [4, 7], [-7, 2, 4], [0, 0, 0]);      // key softbox
  panel(0xe8ecff, 3, [4, 6], [7, 3, -2], [0, 0, 0]);      // fill
  panel(0xffffff, 2.5, [8, 2], [0, 1.5, 8], [0, 0, 0]);   // front card: lights the lid and front edge
  panel(0x462ba6, 1.5, [10, 1], [0, -1, -8], [0, 0, 0]);  // indigo bounce
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(room, 0.035);
  pmrem.dispose();
  room.traverse(object => { object.geometry?.dispose(); object.material?.dispose(); });
  return target;
}

/** Rounded rectangle extruded with a single-segment bevel: a machined chamfer. */
function chamferedSlab(THREE, width, depth, thickness, radius, chamfer) {
  const shape = new THREE.Shape();
  const x = -width / 2, y = -depth / 2;
  shape.moveTo(x + radius, y);
  shape.lineTo(x + width - radius, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + radius);
  shape.lineTo(x + width, y + depth - radius);
  shape.quadraticCurveTo(x + width, y + depth, x + width - radius, y + depth);
  shape.lineTo(x + radius, y + depth);
  shape.quadraticCurveTo(x, y + depth, x, y + depth - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness - chamfer * 2, bevelEnabled: true, bevelThickness: chamfer, bevelSize: chamfer, bevelSegments: 1, curveSegments: 10,
  });
  geometry.rotateX(-Math.PI / 2);   // lie flat: the shape spans x/z, thickness grows along +y
  geometry.translate(0, chamfer, 0);
  return geometry;
}


/** Horizontal soft band: the specular sweep across the silicon die. */
function sweepTexture(THREE) {
  return canvasTexture(THREE, 256, 16, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, w, 0);
    gradient.addColorStop(0, 'rgba(91,63,224,0)');
    gradient.addColorStop(0.5, 'rgba(170,150,255,0.95)');
    gradient.addColorStop(1, 'rgba(91,63,224,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  });
}

/** A telemetry card as it appears in the fleet rig: title, platform line and monospaced readouts. */
function cardTexture(THREE, title, platform, rows) {
  return canvasTexture(THREE, 1024, 640, (ctx, w, h) => {
    ctx.fillStyle = 'rgba(17,19,24,0.94)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#f8f8f6';
    ctx.font = mono(44);
    ctx.fillText(title, 56, 104);
    ctx.fillStyle = '#14b8a6';
    ctx.fillRect(56, 140, 16, 16);
    ctx.fillStyle = 'rgba(248,248,246,0.62)';
    ctx.font = mono(26);
    ctx.fillText(platform, 88, 156);
    rows.forEach(([label, value], i) => {
      const y = 262 + i * 92;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(56, y + 30, w - 112, 2);
      ctx.fillStyle = 'rgba(248,248,246,0.6)';
      ctx.font = mono(28);
      ctx.fillText(label, 56, y);
      ctx.fillStyle = i === rows.length - 1 ? '#14b8a6' : '#f8f8f6';
      ctx.font = mono(34);
      ctx.textAlign = 'right';
      ctx.fillText(value, w - 56, y);
      ctx.textAlign = 'left';
    });
  });
}

/** Shared materials for machined hardware. */
function hardwareMaterials(THREE) {
  const brushed = brushedTexture(THREE);
  const aluminium = new THREE.MeshPhysicalMaterial({
    color: 0xc4c7cc, metalness: 1, roughness: 0.34, roughnessMap: brushed, anisotropy: 0.65,
    clearcoat: 0.35, clearcoatRoughness: 0.28, envMapIntensity: 1.1,
  });
  const aluminiumDark = aluminium.clone();
  aluminiumDark.color = new THREE.Color(0x8d9096);
  return {
    brushed, aluminium, aluminiumDark,
    keys: new THREE.MeshPhysicalMaterial({ color: 0x1b1c20, metalness: 0.1, roughness: 0.55, clearcoat: 0.2 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x050507, metalness: 0, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.03 }),
    graphite: new THREE.MeshPhysicalMaterial({ color: 0x2a2c32, metalness: 0.55, roughness: 0.48, roughnessMap: brushed, clearcoat: 0.15 }),
    teal: new THREE.MeshBasicMaterial({ color: 0x14b8a6, toneMapped: false }),
  };
}

/** Machined laptop: chamfered base, keyboard, trackpad and a hinged lid with a glass screen. */
function createLaptop(THREE, m, screenMap) {
  const W = 3.2, D = 2.2;
  const group = new THREE.Group();
  group.add(new THREE.Mesh(chamferedSlab(THREE, W, D, 0.13, 0.14, 0.018), m.aluminium));
  const well = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.86, D * 0.4), m.aluminiumDark);
  well.rotation.x = -Math.PI / 2;
  well.position.set(0, 0.1305, -D * 0.16);
  group.add(well);
  const cols = 14, rows = 5;
  const keys = new THREE.InstancedMesh(new THREE.BoxGeometry(0.17, 0.02, 0.15), m.keys, cols * rows);
  const place = new THREE.Object3D();
  let index = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      place.position.set(-W * 0.4 + c * (W * 0.8 / (cols - 1)), 0.138, -D * 0.33 + r * 0.17);
      place.updateMatrix();
      keys.setMatrixAt(index++, place.matrix);
    }
  }
  group.add(keys);
  const trackpad = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.62), new THREE.MeshPhysicalMaterial({ color: 0xb9bcc1, metalness: 1, roughness: 0.22, clearcoat: 0.6 }));
  trackpad.rotation.x = -Math.PI / 2;
  trackpad.position.set(0, 0.1308, D * 0.27);
  group.add(trackpad);

  const hinge = new THREE.Group();
  hinge.position.set(0, 0.13, -D / 2 + 0.02);
  group.add(hinge);
  const lidShell = new THREE.Mesh(chamferedSlab(THREE, W, D, 0.07, 0.14, 0.014), m.aluminium);
  lidShell.position.set(0, 0, D / 2 - 0.02);
  hinge.add(lidShell);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.96, D * 0.94), m.glass);
  glass.rotation.x = Math.PI / 2;
  glass.position.set(0, -0.001, D / 2 - 0.02);
  hinge.add(glass);
  const screenMaterial = new THREE.MeshBasicMaterial({ map: screenMap, transparent: true, opacity: 0, toneMapped: false, fog: false });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.88, D * 0.8), screenMaterial);
  screen.rotation.x = Math.PI / 2;
  screen.position.set(0, -0.003, D / 2 - 0.02);
  hinge.add(screen);
  return { group, hinge, screen, screenMaterial, W, D };
}

/** Stage 01: the workstation laptop, its exploded diagnostic layers and four chapters of camera work. */
function stageWorld(THREE, renderer, scene, camera, m) {
  const rim = new THREE.DirectionalLight(0xdfe6ff, 0.9);
  rim.position.set(5, 3, -6);
  scene.add(rim);
  const rimColors = [0xdfe6ff, 0x14b8a6, 0x5b3fe0, 0xffffff].map(hex => new THREE.Color(hex));
  const rimIntensity = [0.9, 1.15, 1.4, 1.0];

  const laptop = createLaptop(THREE, m, screenTexture(THREE));
  const { W, D, hinge, screen, screenMaterial } = laptop;
  scene.add(laptop.group);

  // Live screen layers: a scanline that sweeps down and an oscilloscope strip redrawn as it runs.
  const screenH = D * 0.8;
  const scanMaterial = new THREE.MeshBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
  const scan = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.88, 0.012), scanMaterial);
  scan.position.z = 0.002;
  screen.add(scan);
  const scopeCanvas = document.createElement('canvas');
  scopeCanvas.width = 1024;
  scopeCanvas.height = 128;
  const scopeContext = scopeCanvas.getContext('2d');
  const scopeTexture = new THREE.CanvasTexture(scopeCanvas);
  scopeTexture.colorSpace = THREE.SRGBColorSpace;
  const scopeMaterial = new THREE.MeshBasicMaterial({ map: scopeTexture, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, fog: false });
  const scope = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.88, screenH * 128 / 640), scopeMaterial);
  scope.position.set(0, -screenH * (220 / 640), 0.0015);
  screen.add(scope);
  let scopeClock = 0;
  function drawScope(time) {
    const ctx = scopeContext, w = 1024, h = 128;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#14b8a6';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 0; x <= w - 96; x += 6) {
      const phase = x / 38 - time * 2.4;
      const y = h / 2 + Math.sin(phase) * 18 + Math.sin(x / 11 + time * 5) * 5;
      if (x === 0) ctx.moveTo(48 + x, y); else ctx.lineTo(48 + x, y);
    }
    ctx.stroke();
    scopeTexture.needsUpdate = true;
  }
  drawScope(0);

  // Diagnostic glass layer with pulsing Wi-Fi wavefronts.
  const size = W * 0.74;
  const diagnosticMaterial = new THREE.MeshBasicMaterial({ map: diagnosticTexture(THREE), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, toneMapped: false });
  const diagnostic = new THREE.Mesh(new THREE.PlaneGeometry(size, size), diagnosticMaterial);
  diagnostic.rotation.x = -Math.PI / 2;
  laptop.group.add(diagnostic);
  const glassMaterial = new THREE.MeshPhysicalMaterial({ color: 0xdfe6ff, transparent: true, opacity: 0, roughness: 0.05, metalness: 0, clearcoat: 1, depthWrite: false });
  const glassSlab = new THREE.Mesh(new THREE.BoxGeometry(size, 0.02, size), glassMaterial);
  laptop.group.add(glassSlab);
  const waves = [0, 1, 2].map(() => {
    const wave = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 96, 1, Math.PI * 0.15, Math.PI * 0.7),
      new THREE.MeshBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    wave.position.set((0.3 - 0.5) * size, (0.5 - 0.72) * size, 0.004);
    diagnostic.add(wave);
    return wave;
  });

  // Traceroute: the beam draws hop by hop, then a packet keeps travelling 1 → 2 → 3.
  const hops = [new THREE.Vector3(-0.9, 0, 0.5), new THREE.Vector3(-0.2, 0.32, 0.05), new THREE.Vector3(0.45, 0.6, -0.3), new THREE.Vector3(1.05, 0.95, -0.55)];
  const beamCurve = new THREE.CatmullRomCurve3(hops);
  const beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints(beamCurve.getPoints(96)), new THREE.LineBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0 }));
  const hopMarkers = hops.slice(1).map(point => {
    const marker = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0, toneMapped: false }));
    marker.position.copy(point);
    return marker;
  });
  const packet = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.045), new THREE.MeshBasicMaterial({ color: 0xe6fffb, transparent: true, opacity: 0, toneMapped: false }));
  const beamGroup = new THREE.Group();
  beamGroup.add(beam, packet, ...hopMarkers);
  laptop.group.add(beamGroup);

  // AIIT 3B silicon with a moving specular sweep, and the TLS/mail layer.
  const silicon = new THREE.Group();
  silicon.add(new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.08, 1.05), [
    m.keys, m.keys, new THREE.MeshPhysicalMaterial({ map: siliconTexture(THREE), roughness: 0.7, metalness: 0.2 }), m.keys, m.keys, m.keys,
  ]));
  const pins = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.025, 1.2), new THREE.MeshPhysicalMaterial({ color: 0x9fa3aa, metalness: 1, roughness: 0.3 }));
  pins.position.y = -0.05;
  silicon.add(pins);
  const sweepMaterial = new THREE.MeshBasicMaterial({ map: sweepTexture(THREE), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const sweep = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 1.05), sweepMaterial);
  sweep.rotation.x = -Math.PI / 2;
  sweep.position.y = 0.042;
  silicon.add(sweep);
  laptop.group.add(silicon);
  const mailMaterial = new THREE.MeshPhysicalMaterial({ map: labelTexture(THREE, 'TLS / MAIL', 'IMAP 993 · SMTP 587 · VERIFIED'), transparent: true, opacity: 0, roughness: 0.1, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false });
  const mail = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.85), mailMaterial);
  mail.rotation.x = -Math.PI / 2;
  laptop.group.add(mail);

  const cameraPath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, 0.7, 9.4),    // 0.00 low architectural profile
    new THREE.Vector3(-0.9, 2.0, 7.8),   // 0.25 lid open, screen lit
    new THREE.Vector3(5.6, 4.6, 5.6),    // 0.50 3/4 isometric orbit
    new THREE.Vector3(2.3, 5.0, 4.3),    // 0.75 dolly in over the chassis
    new THREE.Vector3(0.0, 2.6, 10.6),   // 1.00 clean elevation
  ], false, 'centripetal');
  const targetPath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.35, 0), new THREE.Vector3(0, 0.8, -0.3), new THREE.Vector3(0, 0.9, 0.1),
    new THREE.Vector3(0, 0.7, 0.2), new THREE.Vector3(0, 0.8, -0.2),
  ]);
  const lookAt = new THREE.Vector3();
  const color = new THREE.Color();

  return {
    staticProgress: 0.22,
    frame(w, h) {
      camera.fov = w / h < 0.8 ? 50 : 32;
      if (w >= 1024) camera.setViewOffset(w, h, -Math.round(w * 0.15), Math.round(h * 0.03), w, h);
      else if (w / h < 0.8) camera.setViewOffset(w, h, 0, Math.round(h * 0.2), w, h);
      else camera.setViewOffset(w, h, -Math.round(w * 0.12), Math.round(h * 0.08), w, h);
    },
    update(p, time, pointer, live) {
      camera.position.copy(cameraPath.getPoint(p));
      camera.position.x += pointer.x * 0.42;
      camera.position.y += -pointer.y * 0.26 + (live ? Math.sin(time * 0.5) * 0.03 : 0);
      camera.lookAt(lookAt.copy(targetPath.getPoint(p)));

      // Rim light follows the chapter: studio white → RF teal → silicon indigo → hero white.
      const k = Math.min(2.999, Math.max(0, p * 4 - 0.5));
      const i = Math.floor(k), f = k - i;
      const ease = f * f * (3 - 2 * f);
      rim.color.copy(color.lerpColors(rimColors[i], rimColors[i + 1], ease));
      rim.intensity = rimIntensity[i] + (rimIntensity[i + 1] - rimIntensity[i]) * ease;

      // 01: lid hinges 0° → 108°, the screen lights and starts running.
      hinge.rotation.x = -THREE.MathUtils.degToRad(108) * span(p, 0.02, 0.2);
      const lit = span(p, 0.12, 0.24);
      screenMaterial.opacity = lit;
      scopeMaterial.opacity = lit;
      scanMaterial.opacity = lit * 0.55;
      scan.position.y = screenH / 2 - ((time * 0.22) % 1) * screenH;
      if (live && lit > 0 && (scopeClock += 1) % 2 === 0) drawScope(time);

      // 02: the diagnostic glass rises; wavefronts pulse outward; the route draws and carries a packet.
      const rise = span(p, 0.27, 0.42) * (1 - span(p, 0.78, 0.92));
      const lift = span(p, 0.52, 0.66) * (1 - span(p, 0.8, 0.95));
      const layerY = 0.14 + rise * 1.45 + lift * 0.4;
      diagnostic.position.set(0, layerY, 0.35);
      glassSlab.position.set(0, layerY - 0.012, 0.35);
      diagnosticMaterial.opacity = rise;
      glassMaterial.opacity = rise * 0.16;
      waves.forEach((wave, n) => {
        const phase = live ? ((time * 0.45 + n / 3) % 1) : (n + 1) / 4;
        const radius = 0.15 + phase * size * 0.82;
        wave.scale.set(radius, radius, 1);
        wave.material.opacity = rise * (1 - phase) * 0.85;
      });
      const route = span(p, 0.33, 0.48) * (1 - span(p, 0.78, 0.9));
      beamGroup.position.set(0, 0.16 + rise * 1.45 + lift * 0.4, 0.35);
      beam.geometry.setDrawRange(0, Math.max(2, Math.round(97 * route)));
      beam.material.opacity = route > 0 ? 1 : 0;
      const travel = live ? (time * 0.38) % 1 : 0.8;
      const reach = travel * route;
      packet.position.copy(beamCurve.getPoint(reach));
      packet.material.opacity = route > 0.15 ? 1 : 0;
      hopMarkers.forEach((marker, n) => {
        const at = (n + 1) / 3;
        const near = Math.max(0, 1 - Math.abs(reach - at) * 9);
        marker.material.opacity = route > at - 0.02 ? 1 : 0;
        marker.scale.setScalar(1 + near * 0.9);
      });

      // 03: silicon and the TLS/mail layer lift; a specular band sweeps the indigo traces.
      silicon.position.set(0, 0.05 + lift * 0.62, 0.35);
      silicon.rotation.y = lift * 0.12;
      sweep.position.x = -0.55 + ((live ? time * 0.32 : 0.5) % 1) * 1.1;
      sweepMaterial.opacity = lift * 0.75;
      mail.position.set(0, 0.1 + lift * 1.12, 0.35);
      mailMaterial.opacity = lift * 0.95;

      // 04: everything re-seats; the laptop settles into a quiet elevation.
      laptop.group.rotation.y = -0.18 * span(p, 0.25, 0.5) + 0.18 * span(p, 0.75, 1);
    },
  };
}

/** Stage 02: the cross-platform fleet. A Mac laptop, the AIIT local server blade and a Windows workstation. */
function fleetWorld(THREE, renderer, scene, camera, m) {
  const rim = new THREE.DirectionalLight(0xd6dcff, 0.9);
  rim.position.set(-4, 4, -6);
  scene.add(rim);

  const macCanvas = screenTexture(THREE);
  const mac = createLaptop(THREE, m, macCanvas);
  mac.group.scale.setScalar(0.78);
  mac.group.position.set(-3.5, 0, 0.6);
  mac.group.rotation.y = 0.42;
  mac.hinge.rotation.x = -THREE.MathUtils.degToRad(104);
  mac.screenMaterial.opacity = 1;
  scene.add(mac.group);

  // Windows workstation: a matte graphite tower with machined vents and a teal power line.
  const tower = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.1, 2.1), m.graphite);
  body.position.set(0, 1.05, 0);
  tower.add(body);
  const ventGeometry = new THREE.BoxGeometry(0.6, 0.02, 0.01);
  const vents = new THREE.InstancedMesh(ventGeometry, m.keys, 18);
  const place = new THREE.Object3D();
  for (let i = 0; i < 18; i++) {
    place.position.set(0, 0.5 + i * 0.07, 1.06);
    place.updateMatrix();
    vents.setMatrixAt(i, place.matrix);
  }
  tower.add(vents);
  const power = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.015, 0.01), m.teal);
  power.position.set(0, 1.9, 1.065);
  tower.add(power);
  tower.position.set(3.4, 0, -0.1);
  tower.rotation.y = -0.45;
  scene.add(tower);

  // AIIT local server: a 1U aluminium blade on two rails, drive bays and a status strip.
  const server = new THREE.Group();
  const blade = new THREE.Mesh(chamferedSlab(THREE, 2.6, 1.7, 0.34, 0.05, 0.015), m.aluminium);
  server.add(blade);
  const bezel = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 0.26), m.keys);
  bezel.position.set(0, 0.17, 0.851);
  server.add(bezel);
  const bays = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.14, 0.02), m.aluminiumDark, 8);
  for (let i = 0; i < 8; i++) {
    place.position.set(-1.0 + i * 0.24, 0.17, 0.86);
    place.updateMatrix();
    bays.setMatrixAt(i, place.matrix);
  }
  server.add(bays);
  const status = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.03, 0.01), m.teal);
  status.position.set(1.04, 0.17, 0.865);
  server.add(status);
  const label = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.7), new THREE.MeshBasicMaterial({ map: labelTexture(THREE, 'AIIT LOCAL', 'TLS · HMAC · OFFLINE MODEL'), transparent: true, toneMapped: false }));
  label.rotation.x = -Math.PI / 2;
  label.position.set(-0.35, 0.345, 0);
  server.add(label);
  [-0.9, 0.9].forEach(x => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.38, 1.3), m.graphite);
    rail.position.set(x, -0.19, 0);
    server.add(rail);
  });
  server.position.set(0, 0.38, 0);
  scene.add(server);

  // Encrypted LAN links (TLS + HMAC-signed launches) with packets travelling both ways.
  const links = [
    new THREE.CatmullRomCurve3([new THREE.Vector3(-2.6, 0.35, 1.0), new THREE.Vector3(-1.9, 0.9, 1.5), new THREE.Vector3(-1.1, 0.75, 1.05)]),
    new THREE.CatmullRomCurve3([new THREE.Vector3(2.95, 1.1, 0.5), new THREE.Vector3(2.0, 1.0, 1.5), new THREE.Vector3(1.1, 0.75, 1.05)]),
  ];
  const linkMaterial = new THREE.MeshBasicMaterial({ color: 0x5b3fe0, transparent: true, opacity: 0.95, toneMapped: false });
  links.forEach(curve => scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.018, 8, false), linkMaterial)));
  const packets = [0, 1, 2, 3].map(i => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: i % 2 ? 0xb8a9ff : 0x14b8a6, toneMapped: false }));
    scene.add(box);
    return box;
  });

  // Telemetry cards that fan out from each computer in the last chapter.
  const card = (map) => {
    const material = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, toneMapped: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.19), material);
    scene.add(mesh);
    return mesh;
  };
  const macCard = card(cardTexture(THREE, 'MACBOOK / AIIT', 'macOS · ENROLLED', [['WI-FI', '-52 dBm'], ['DNS', '9 ms'], ['OUTLOOK', 'TLS OK']]));
  const winCard = card(cardTexture(THREE, 'WORKSTATION / AIIT', 'WINDOWS 11 · ENROLLED', [['WI-FI', '-58 dBm'], ['ROUTE', '3 HOPS'], ['OUTLOOK', 'TLS OK']]));

  // Floor stays visible under the rig.
  const cameraPath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 3.8, 14.2),    // 0.00 wide fleet view
    new THREE.Vector3(-2.6, 2.0, 6.4),  // 0.30 along the Mac's encrypted link
    new THREE.Vector3(-0.3, 1.5, 4.3),  // 0.50 into the server blade
    new THREE.Vector3(1.4, 2.4, 8.4),   // 0.75 rising back out
    new THREE.Vector3(0.4, 2.8, 13.4),  // 1.00 telemetry cards fanned out
  ], false, 'centripetal');
  const targetPath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.8, 0), new THREE.Vector3(-1.3, 0.8, 1.0), new THREE.Vector3(0, 0.7, 0.8),
    new THREE.Vector3(0, 1.3, 0.4), new THREE.Vector3(0, 1.5, 0.4),
  ]);
  const lookAt = new THREE.Vector3();
  const from = new THREE.Vector3(), to = new THREE.Vector3();
  let reach = 1;   // portrait screens step the camera back so the whole rig stays in frame

  return {
    staticProgress: 0.9,
    frame(w, h) {
      camera.fov = w / h < 0.8 ? 52 : 34;
      reach = w / h < 0.8 ? 1.45 : 1;
      if (w >= 1024) camera.setViewOffset(w, h, -Math.round(w * 0.16), Math.round(h * 0.06), w, h);
      else if (w / h < 0.8) camera.setViewOffset(w, h, 0, Math.round(h * 0.16), w, h);
      else camera.clearViewOffset();
    },
    update(p, time, pointer, live) {
      camera.position.copy(cameraPath.getPoint(p));
      camera.position.x += pointer.x * 0.5;
      camera.position.y += -pointer.y * 0.3 + (live ? Math.sin(time * 0.45) * 0.035 : 0);
      lookAt.copy(targetPath.getPoint(p));
      if (reach !== 1) camera.position.sub(lookAt).multiplyScalar(reach).add(lookAt);
      camera.lookAt(lookAt);

      const t = live ? time : 0.6;
      packets.forEach((box, i) => {
        const curve = links[i % 2];
        const u = (t * 0.42 + i * 0.37) % 1;
        box.position.copy(curve.getPoint(i < 2 ? u : 1 - u));
      });
      status.material.color.setHex(Math.sin(t * 3) > -0.2 ? 0x14b8a6 : 0x0b6f64);
      linkMaterial.opacity = 0.65 + 0.3 * span(p, 0.2, 0.45);
      rim.intensity = 0.9 + span(p, 0.3, 0.55) * 0.5;

      // Cards fan out into the space above the rig.
      const fan = span(p, 0.6, 0.86);
      macCard.position.lerpVectors(from.set(-3.4, 1.2, 0.6), to.set(-0.6, 2.2, 1.6), fan);
      winCard.position.lerpVectors(from.set(3.3, 1.4, 0), to.set(2.4, 2.2, 1.6), fan);
      macCard.rotation.set(-0.08, 0.32 * fan, 0);
      winCard.rotation.set(-0.08, -0.32 * fan, 0);
      const scale = 0.4 + fan * 0.5;
      macCard.scale.setScalar(scale);
      winCard.scale.setScalar(scale);
      macCard.material.opacity = fan;
      winCard.material.opacity = fan;
    },
  };
}

/**
 * Mounts a world in its host: renderer, studio environment, sizing, visibility and the live loop.
 * The loop only runs while the host is on screen, the tab is visible and motion is allowed; otherwise one
 * frame is drawn whenever the progress or size changes.
 */
function mount(THREE, hostEl, buildWorld, eventName) {
  const canvas = document.createElement('canvas');
  canvas.className = 'scene-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch {
    hostEl.dataset.sceneState = 'fallback';
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x090a0d, 1);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x090a0d);
  const environment = studioEnvironment(THREE, renderer);
  scene.environment = environment.texture;
  scene.fog = new THREE.Fog(0x090a0d, 13, 30);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 80);
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(-4, 7, 5);
  scene.add(key);
  const grid = new THREE.GridHelper(40, 40, 0x2a2b31, 0x17181d);
  grid.position.y = -0.002;
  scene.add(grid);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(8, 5), new THREE.MeshBasicMaterial({ map: shadowTexture(THREE), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.001;
  scene.add(shadow);

  const materials = hardwareMaterials(THREE);
  const world = buildWorld(THREE, renderer, scene, camera, materials);
  hostEl.append(canvas);
  hostEl.dataset.sceneState = 'live';

  const container = hostEl.closest('[data-stage], [data-fleet]');
  const pointer = { x: 0, y: 0 }, pointerTarget = { x: 0, y: 0 };
  // motion.js keeps the latest progress of each stage, so a scene mounted late starts in the right place.
  const known = window.aiitStageProgress?.[eventName];
  let target = known ?? 0, shown = reduced.matches ? world.staticProgress : target;
  let visible = false, frame = 0, last = 0, width = 0, height = 0, dirty = true, driven = known != null;
  const live = () => !reduced.matches;

  function draw(now) {
    frame = 0;
    if (!visible || document.hidden) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    if (live()) {
      const ease = 1 - Math.exp(-dt * 9);   // micro-damped: the scene settles a few frames after the scroll stops
      shown += (target - shown) * ease;
      if (Math.abs(target - shown) < 0.0002) shown = target;
      pointer.x += (pointerTarget.x - pointer.x) * (1 - Math.exp(-dt * 4));
      pointer.y += (pointerTarget.y - pointer.y) * (1 - Math.exp(-dt * 4));
    } else {
      shown = world.staticProgress;
      pointer.x = pointer.y = 0;
    }
    world.update(shown, now / 1000, pointer, live());
    renderer.render(scene, camera);
    hostEl.dataset.progress = shown.toFixed(3);
    dirty = false;
    if (live()) frame = requestAnimationFrame(draw);
  }
  function wake() {
    if (frame || !visible || document.hidden) return;
    if (!live() && !dirty) return;
    last = 0;
    frame = requestAnimationFrame(draw);
  }
  function setTarget(value) {
    target = clamp01(value);
    if (!live()) return;
    wake();
  }
  function resize() {
    const box = hostEl.getBoundingClientRect();
    const w = Math.max(1, Math.round(box.width)), h = Math.max(1, Math.round(box.height));
    if (w === width && h === height) return;
    width = w; height = h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    world.frame(w, h);
    camera.updateProjectionMatrix();
    dirty = true;
    wake();
  }

  addEventListener(eventName, event => { driven = true; setTarget(event.detail.progress); });
  const fromScroll = () => {
    if (driven || !container) return;
    const box = container.getBoundingClientRect();
    setTarget(-box.top / Math.max(1, box.height - innerHeight));
  };
  addEventListener('scroll', fromScroll, { passive: true });
  addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !live()) return;
    pointerTarget.x = (event.clientX / innerWidth) * 2 - 1;
    pointerTarget.y = (event.clientY / innerHeight) * 2 - 1;
  }, { passive: true });

  new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting);
    hostEl.dataset.sceneVisible = String(visible);
    if (visible) { dirty = true; wake(); } else if (frame) { cancelAnimationFrame(frame); frame = 0; }
  }).observe(hostEl);
  new ResizeObserver(resize).observe(hostEl);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && frame) { cancelAnimationFrame(frame); frame = 0; }
    else { dirty = true; wake(); }
  });
  reduced.addEventListener('change', () => { dirty = true; wake(); });
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); hostEl.dataset.sceneState = 'fallback'; });
  addEventListener('pagehide', event => {
    if (event.persisted) return;
    if (frame) cancelAnimationFrame(frame);
    scene.traverse(object => {
      object.geometry?.dispose();
      (Array.isArray(object.material) ? object.material : [object.material]).forEach(material => { material?.map?.dispose(); material?.dispose(); });
    });
    environment.dispose();
    materials.brushed.dispose();
    renderer.dispose();
  });
  resize();
  fromScroll();
}

async function start() {
  const stage = document.querySelector('[data-scene="stage"]');
  const fleet = document.querySelector('[data-scene="fleet"]');
  if (!stage && !fleet) return;
  if (!webglAvailable()) {
    for (const el of [stage, fleet]) if (el) el.dataset.sceneState = 'fallback';
    document.documentElement.dataset.webgl = 'unavailable';
    return;
  }
  try {
    const THREE = await import('./vendor/three.aiit.min.js');
    document.documentElement.dataset.webgl = 'live';
    if (stage) mount(THREE, stage, stageWorld, 'aiit:stage');
    // The second renderer is created only when its stage first comes near the viewport.
    if (fleet) {
      const watch = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        watch.disconnect();
        mount(THREE, fleet, fleetWorld, 'aiit:fleet');
      }, { rootMargin: '100% 0px' });
      watch.observe(fleet);
    }
  } catch {
    for (const el of [stage, fleet]) if (el) el.dataset.sceneState = 'fallback';
    document.documentElement.dataset.webgl = 'unloaded';
  }
}

void start();
