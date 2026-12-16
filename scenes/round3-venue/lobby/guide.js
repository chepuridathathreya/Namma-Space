(function (root) {
  var LOOK_AHEAD = 1.6, SMOOTH_SECONDS = 0.16, DEAD_ZONE = 0.04, HOLD_SECONDS = 0.8;
  var TURN_ON = 0.42, TURN_OFF = 0.3, BACK_ON = 2.45, BACK_OFF = 2.2;

  function wrap(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
  function yawOf(dx, dz) { return Math.atan2(-dx, -dz); }

  function aim(points, from, look) {
    if (!points || points.length < 2) return null;
    var best = null;
    for (var i = 1; i < points.length; i++) {
      var a = points[i - 1], b = points[i], dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz;
      var t = len2 > 0 ? Math.max(0, Math.min(1, ((from.x - a.x) * dx + (from.z - a.z) * dz) / len2)) : 0;
      var px = a.x + dx * t, pz = a.z + dz * t, gap = Math.hypot(from.x - px, from.z - pz);
      if (!best || gap < best.gap - 1e-9) best = { gap: gap, seg: i, x: px, z: pz };
    }
    var left = look === undefined ? LOOK_AHEAD : look, x = best.x, z = best.z, seg = best.seg, dir = null, remaining = 0;
    for (var k = seg; k < points.length; k++) {
      var p = k === seg ? { x: best.x, z: best.z } : points[k - 1], q = points[k], len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len > 1e-6 && dir === null) dir = yawOf(q.x - p.x, q.z - p.z);
      remaining += len;
      if (left > 0) {
        if (len >= left) { x = p.x + (q.x - p.x) * left / len; z = p.z + (q.z - p.z) * left / len; left = 0; }
        else { x = q.x; z = q.z; left -= len; }
      }
    }
    var far = Math.hypot(x - from.x, z - from.z);
    return { yaw: far > 0.15 || dir === null ? yawOf(x - from.x, z - from.z) : dir, onPath: { x: best.x, z: best.z, seg: best.seg }, remaining: remaining, offPath: best.gap };
  }

  function trail(points, start, spacing, offset, near, far) {
    var path = [{ x: start.x, z: start.z }].concat(points.slice(start.seg)), out = [], walked = 0, next = near + ((offset % spacing) + spacing) % spacing;
    for (var i = 1; i < path.length && next <= far; i++) {
      var a = path[i - 1], b = path[i], len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len < 1e-6) continue;
      while (next <= walked + len && next <= far) {
        var t = (next - walked) / len;
        out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: yawOf(b.x - a.x, b.z - a.z), along: next });
        next += spacing;
      }
      walked += len;
    }
    return out;
  }

  function state(prev, turn) {
    var size = Math.abs(turn);
    if (size > (prev === "back" ? BACK_OFF : BACK_ON)) return "back";
    if (size > (prev === "turn" || prev === "back" ? TURN_OFF : TURN_ON)) return "turn";
    return "ahead";
  }

  var ARROW = '<svg viewBox="0 0 100 120" aria-hidden="true"><defs><linearGradient id="guideFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9BEBFF"/><stop offset="0.55" stop-color="#38BDF8"/><stop offset="1" stop-color="#0284C7"/></linearGradient></defs><path d="M50 4 L94 78 Q96 84 90 82 L50 64 L10 82 Q4 84 6 78 Z" fill="url(#guideFill)" stroke="#fff" stroke-width="5" stroke-linejoin="round"/><path d="M50 18 L50 58" stroke="#E0F7FF" stroke-width="4" stroke-linecap="round" opacity="0.7"/></svg>';

  var CSS = [
    ".guide { position: fixed; left: 50%; top: var(--guide-top, 76px); transform: translateX(-50%); display: grid; justify-items: center; gap: 6px; pointer-events: none; z-index: 20; font-family: inherit; }",
    ".guide[hidden] { display: none !important; }",
    ".guide-arrow { width: clamp(72px, 19vmin, 104px); aspect-ratio: 100 / 120; filter: drop-shadow(0 7px 0 #075985) drop-shadow(0 12px 10px rgba(0,0,0,.45)); }",
    ".guide-tilt { width: 100%; height: 100%; transform: perspective(260px) rotateX(48deg); }",
    ".guide-spin { width: 100%; height: 100%; will-change: transform; }",
    ".guide-spin svg { width: 100%; height: 100%; display: block; overflow: visible; }",
    ".guide-text { max-width: min(78vw, 360px); padding: 6px 14px; border-radius: 999px; background: rgba(15,23,32,.86); color: #fff; text-align: center; font-size: 15px; font-weight: 600; line-height: 1.3; }",
    ".guide-sub { display: block; font-size: 13px; font-weight: 500; color: #BAE6FD; }",
    ".guide-sub:empty { display: none; }",
    ".guide.back .guide-text { background: rgba(124,45,18,.9); }"
  ].join("\n");

  function create(opts) {
    var THREE = opts.THREE, parent = opts.parent || document.body;
    if (!document.getElementById("guideCss")) {
      var style = document.createElement("style"); style.id = "guideCss"; style.textContent = CSS; document.head.appendChild(style);
    }
    var box = document.createElement("div"); box.className = "guide"; box.hidden = true;
    box.innerHTML = '<div class="guide-arrow"><div class="guide-tilt"><div class="guide-spin">' + ARROW + '</div></div></div><div class="guide-text"><span class="guide-main"></span><span class="guide-sub"></span></div>';
    box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite");
    parent.appendChild(box);
    var spin = box.querySelector(".guide-spin"), main = box.querySelector(".guide-main"), sub = box.querySelector(".guide-sub");

    var material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { phase: { value: 0 } },
      vertexShader: "attribute float along; attribute float side; varying float vAlong; varying float vSide; void main() { vAlong = along; vSide = side; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: "uniform float phase; varying float vAlong; varying float vSide; void main() { float edge = abs(vSide); float body = 1.0 - smoothstep(0.7, 1.0, edge); float wave = pow(max(0.0, cos((vAlong * 1.6 - phase) * 3.14159)), 10.0); vec3 core = mix(vec3(0.01, 0.52, 0.78), vec3(0.6, 0.92, 1.0), 1.0 - smoothstep(0.1, 0.8, edge)); gl_FragColor = vec4(mix(core, vec3(1.0), 0.5 * wave), body * (0.78 + 0.22 * wave) * smoothstep(0.0, 0.4, vAlong)); }"
    });
    var ribbon = new THREE.Mesh(new THREE.BufferGeometry(), material);
    ribbon.frustumCulled = false; ribbon.renderOrder = 5; ribbon.visible = false;
    opts.scene.add(ribbon);

    var style = opts.style || "chevrons", height = style === "floating" ? 0.5 : 0.03;
    var SPACING = 0.55, NEAR = 0.7, FAR = 10, FLOW = 0.7, MAX = Math.ceil((FAR - NEAR) / SPACING) + 2;
    var chevronShape = new THREE.Shape();
    [[-0.17, -0.06], [0, 0.11], [0.17, -0.06], [0.17, -0.14], [0, 0.03], [-0.17, -0.14]].forEach(function (p, i) { if (i) chevronShape.lineTo(p[0], p[1]); else chevronShape.moveTo(p[0], p[1]); });
    var chevronGeometry = new THREE.ExtrudeGeometry(chevronShape, { depth: 0.035, bevelEnabled: false });
    chevronGeometry.rotateX(-Math.PI / 2);
    var chevronMaterial = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: "attribute float fade; varying float vFade; varying float vUp; void main() { vFade = fade; vUp = normal.y; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }",
      fragmentShader: "varying float vFade; varying float vUp; void main() { vec3 top = vec3(0.86, 0.97, 1.0); vec3 rim = vec3(0.02, 0.45, 0.72); gl_FragColor = vec4(mix(rim, top, smoothstep(0.5, 0.95, vUp)), vFade); }"
    });
    var chevrons = new THREE.InstancedMesh(chevronGeometry, chevronMaterial, MAX);
    var fadeAttribute = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
    chevronGeometry.setAttribute("fade", fadeAttribute);
    chevrons.frustumCulled = false; chevrons.renderOrder = 6; chevrons.visible = false; chevrons.count = 0;
    opts.scene.add(chevrons);

    var ACCENT = new THREE.Color(0x38BDF8);
    function glowMaterial(fragment) {
      return new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { pulse: { value: 0 }, wave: { value: 0 }, tint: { value: ACCENT } },
        vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: "uniform float pulse; uniform float wave; uniform vec3 tint; varying vec2 vUv; void main() { " + fragment + " }"
      });
    }
    var pool = new THREE.Mesh(new THREE.CircleGeometry(0.55, 48), glowMaterial("float r = length(vUv - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, r) * (0.22 + 0.06 * pulse); gl_FragColor = vec4(tint * a, a);"));
    pool.rotation.x = -Math.PI / 2;
    var ring = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.31, 64), new THREE.MeshBasicMaterial({ color: 0xE0F2FE, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    var ripple = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.34, 64), new THREE.MeshBasicMaterial({ color: 0x38BDF8, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    ripple.rotation.x = -Math.PI / 2;
    var thread = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 1.25), glowMaterial("float a = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.75, vUv.y) * 0.55; gl_FragColor = vec4(mix(tint, vec3(1.0), 0.4) * a, a);"));
    thread.geometry.translate(0, 0.62, 0);
    var gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), new THREE.MeshBasicMaterial({ color: 0xE0F2FE, transparent: true, opacity: 0.95, depthWrite: false }));
    var gemEdge = new THREE.LineSegments(new THREE.EdgesGeometry(gem.geometry), new THREE.LineBasicMaterial({ color: 0x38BDF8, transparent: true, opacity: 0.9 }));
    gem.scale.set(1, 1.5, 1); gem.add(gemEdge);
    var beacon = new THREE.Group(); [pool, ring, ripple, thread, gem].forEach(function (part) { part.renderOrder = 7; beacon.add(part); });
    beacon.visible = false;
    opts.scene.add(beacon);
    var placeMatrix = new THREE.Matrix4(), placeQuat = new THREE.Quaternion(), placeScale = new THREE.Vector3(1, 1, 1), placePos = new THREE.Vector3(), upAxis = new THREE.Vector3(0, 1, 0);

    function drawChevrons(points, start, toWorld, seconds) {
      var marks = trail(points, start, SPACING, (opts.reduceMotion && opts.reduceMotion.matches ? 0 : seconds * FLOW), NEAR, FAR), n = Math.min(marks.length, MAX);
      for (var i = 0; i < n; i++) {
        var m = marks[i], w = toWorld(m.x, m.z), ahead = toWorld(m.x - Math.sin(m.yaw) * 0.1, m.z - Math.cos(m.yaw) * 0.1);
        placeQuat.setFromAxisAngle(upAxis, Math.atan2(-(ahead.x - w.x), -(ahead.z - w.z)));
        placePos.set(w.x, w.y + height, w.z);
        chevrons.setMatrixAt(i, placeMatrix.compose(placePos, placeQuat, placeScale));
        fadeAttribute.array[i] = 0.95 * Math.min(1, (m.along - NEAR) / 0.6) * Math.min(1, (FAR - m.along) / 3);
      }
      chevrons.count = n; chevrons.visible = n > 0;
      chevrons.instanceMatrix.needsUpdate = true; fadeAttribute.needsUpdate = true;
    }

    function drawBeacon(points, toWorld, seconds) {
      var end = points[points.length - 1], w = toWorld(end.x, end.z);
      beacon.position.set(w.x, w.y + 0.01, w.z);
      var still = opts.reduceMotion && opts.reduceMotion.matches, p = still ? 0 : Math.sin(seconds * 2.4), w = still ? 0.5 : (seconds / 1.8) % 1;
      pool.material.uniforms.pulse.value = p;
      ripple.scale.setScalar(1 + 2.2 * w); ripple.material.opacity = 0.8 * (1 - w) * (1 - w);
      gem.position.y = 1.32 + (still ? 0 : 0.045 * Math.sin(seconds * 1.6)); gem.rotation.y = still ? 0 : seconds * 0.9;
      if (opts.camera) thread.rotation.y = Math.atan2(opts.camera.position.x - w.x, opts.camera.position.z - w.z);
      beacon.visible = true;
    }

    var shown = null, mode = "ahead", lastSeen = -1, lastTime = 0, width = opts.width || 0.2, lift = opts.lift || 0.02;

    function drawRibbon(points, start, toWorld) {
      var path = [start].concat(points.slice(start.seg)), clean = [path[0]];
      for (var i = 1; i < path.length; i++) if (Math.hypot(path[i].x - clean[clean.length - 1].x, path[i].z - clean[clean.length - 1].z) > 0.05) clean.push(path[i]);
      if (clean.length < 2) { ribbon.visible = false; return; }
      var n = clean.length, pos = new Float32Array(n * 6), along = new Float32Array(n * 2), side = new Float32Array(n * 2), index = [], dist = 0, half = width / 2;
      for (var k = 0; k < n; k++) {
        var a = clean[Math.max(0, k - 1)], b = clean[Math.min(n - 1, k + 1)], tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1;
        if (k > 0) dist += Math.hypot(clean[k].x - clean[k - 1].x, clean[k].z - clean[k - 1].z);
        var nx = -tz / l * half, nz = tx / l * half, p = toWorld(clean[k].x + nx, clean[k].z + nz), q = toWorld(clean[k].x - nx, clean[k].z - nz);
        pos.set([p.x, p.y + lift, p.z, q.x, q.y + lift, q.z], k * 6);
        along[k * 2] = along[k * 2 + 1] = dist;
        side[k * 2] = 1; side[k * 2 + 1] = -1;
        if (k) index.push(k * 2 - 2, k * 2 - 1, k * 2, k * 2 - 1, k * 2 + 1, k * 2);
      }
      var geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geometry.setAttribute("along", new THREE.BufferAttribute(along, 1));
      geometry.setAttribute("side", new THREE.BufferAttribute(side, 1));
      geometry.setIndex(index);
      ribbon.geometry.dispose(); ribbon.geometry = geometry; ribbon.visible = true;
    }

    function hide() { box.hidden = true; ribbon.visible = chevrons.visible = beacon.visible = false; shown = null; mode = "ahead"; lastSeen = -1; }

    function update(route, pose, step, now, toWorld) {
      var seconds = now / 1000, dt = lastTime ? Math.min(0.1, Math.max(0, seconds - lastTime)) : 0;
      lastTime = seconds;
      var target = route ? aim(route.points, pose) : null;
      if (!target) {
        if (lastSeen >= 0 && seconds - lastSeen < HOLD_SECONDS) return;
        hide(); return;
      }
      lastSeen = seconds;
      var wanted = wrap(target.yaw - pose.yaw);
      if (shown === null) shown = wanted;
      else {
        var gap = wrap(wanted - shown);
        if (Math.abs(gap) > DEAD_ZONE) shown = wrap(shown + gap * (1 - Math.exp(-dt / SMOOTH_SECONDS)));
      }
      mode = state(mode, shown);
      spin.style.transform = "rotate(" + (-shown * 180 / Math.PI).toFixed(1) + "deg)";
      box.classList.toggle("back", mode === "back");
      var mainText = mode === "back" ? "Turn around" : mode === "turn" ? (shown > 0 ? "Turn left" : "Turn right") : step.main;
      var subText = mode === "ahead" ? step.sub : step.full;
      if (main.textContent !== mainText) main.textContent = mainText;
      if (sub.textContent !== subText) sub.textContent = subText;
      box.hidden = false;
      if (style === "line") { drawRibbon(route.points, target.onPath, toWorld); material.uniforms.phase.value = opts.reduceMotion && opts.reduceMotion.matches ? 0 : seconds; }
      else drawChevrons(route.points, target.onPath, toWorld, seconds);
      drawBeacon(route.points, toWorld, seconds);
    }

    return { update: update, hide: hide, element: box, ribbon: ribbon, chevrons: chevrons, beacon: beacon };
  }

  function stepText(steps, metres) {
    var first = steps && steps[0];
    if (!first) return { main: metres.toFixed(1) + " m", sub: "", full: metres.toFixed(1) + " m" };
    var cut = first.text.indexOf(", then ");
    return cut < 0 ? { main: first.text, sub: "", full: first.text } : { main: first.text.slice(0, cut), sub: first.text.slice(cut + 2), full: first.text };
  }

  var api = { aim: aim, trail: trail, state: state, wrap: wrap, yawOf: yawOf, create: create, stepText: stepText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NammaGuide = api;
})(typeof window !== "undefined" ? window : globalThis);
