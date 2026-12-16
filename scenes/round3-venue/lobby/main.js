(function () {
  var ASSETS = new URL("assets/", location.href).href;
  var WALK_SPEED = 1.7;
  var RUN_SPEED = 3.6;
  var PITCH_LIMIT = 80 * Math.PI / 180;
  var PITCH_UP_LIMIT = 30 * Math.PI / 180;
  var MAX_STEP = 0.05;
  var JUMP_SPEED = 2.7;
  var GRAVITY = 6.5;
  var MOVE_SMOOTH = 9;
  var STEP_SMOOTH = 8;
  var TURN_SMOOTH = 20;
  var LOOK_RATE = 0.0032;
  var q = new URLSearchParams(location.search);
  var embedMode = q.has("embed");

  var canvas = document.getElementById("stage");
  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: false, powerPreference: "high-performance" });
  var perfOn = /[?&]debug/.test(location.search), perfEl = document.getElementById("dbg"), perf = { sorts: 0, sortMs: 0, sortSent: 0, jsMs: 0, lastNow: 0, worstGap: 0 }, perfGpu = "unknown";
  (function () { var g = renderer.getContext(), x = g.getExtension("WEBGL_debug_renderer_info"); if (x) perfGpu = g.getParameter(x.UNMASKED_RENDERER_WEBGL); })();
  if (perfOn) perfEl.hidden = false;
  if (!(renderer.getContext() instanceof WebGL2RenderingContext)) { fail("This viewer needs WebGL2."); return; }
  renderer.setClearColor(0x181A19, 1);
  var scene = new THREE.Scene();
  var spark = new Spark.SparkRenderer({ renderer: renderer, preBlurAmount: 0.3, blurAmount: 0 });
  var mobileDevice = window.matchMedia("(pointer: coarse)").matches;
  var weakGpu = q.get("gpu") === "weak" || /Intel\(R\) (HD|UHD)|AMD Radeon\(TM\) Graphics|Radeon\(TM\) Vega|Mali-(T|G[357]\d\b)|Adreno \(TM\) ([1-5]\d\d|6[0-3]\d)\b|PowerVR|SwiftShader|llvmpipe|Basic Render/i.test(perfGpu);
  var BUDGET = weakGpu ? { start: 400000, floor: 250000 } : mobileDevice ? { start: 400000, floor: 300000 } : { start: 1500000, floor: 500000 }, BASE_BUDGET = BUDGET;
  spark.lodSplatCount = Number(q.get("budget")) > 0 ? Number(q.get("budget")) : BUDGET.start;
  if (q.get("front") === "full") { spark.coneFoveate = 1; spark.behindFoveate = 0.1; }
  scene.add(spark);
  var camera = new THREE.PerspectiveCamera(70, 1, 0.05, 200);
  camera.rotation.order = "YXZ";

  var grid = null;
  var yaw = 0, pitch = -0.08, viewYaw = yaw, viewPitch = pitch, velX = 0, velZ = 0;
  var lookScale = 1;
  try { lookScale = parseFloat(localStorage.getItem("nammaspace.lookScale")) || 1; } catch (e) { }
  function snapView() { viewYaw = yaw; viewPitch = pitch; }
  var startState = null;
  var poiData = null, addon = { step: null, frame: null, minimap: null, keydown: null };

  function fail(msg) {
    var e = document.getElementById("err"); e.hidden = false;
    e.textContent = location.protocol === "file:" ? "This page cannot load its files when opened from disk. Run python -m http.server in this folder, then open http://localhost:8000." : msg;
    document.getElementById("loadmsg").textContent = "Could not start";
  }
  function progress(f, msg) {
    document.getElementById("barfill").style.width = Math.round(f * 100) + "%";
    if (msg) document.getElementById("loadmsg").textContent = msg;
  }
  function megabytes(bytes) { return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB"; }
  function step(name, state, detail) {
    var row = document.querySelector('#ldsteps [data-step="' + name + '"]');
    if (!row) return;
    row.className = state;
    if (detail !== undefined) row.querySelector("small").textContent = detail;
  }
  var download = { start: 0 };
  function sceneProgress(loaded, total) {
    if (!download.start) download.start = performance.now();
    var seconds = (performance.now() - download.start) / 1000, rate = seconds > 0.3 ? loaded / seconds : 0;
    step("scene", "active", megabytes(loaded) + " of " + megabytes(total));
    progress(total ? loaded / total : 0, rate ? megabytes(rate) + "/s, about " + Math.max(1, Math.round((total - loaded) / rate)) + " s left" : "Downloading the 3D scene");
  }
  function tracked(name, url, onProgress) {
    step(name, "active");
    return fetchBuf(url, onProgress).then(function (buf) { step(name, "done", megabytes(buf.byteLength)); return buf; });
  }

  var reveal = null, revealRadius = null, revealOrigin = null;
  function prepareReveal(meshes) {
    var dyno = Spark.dyno, radius = dyno.dynoFloat(0.3), origin = dyno.dynoVec3(camera.position.clone());
    var modifier = dyno.dynoBlock({ gsplat: dyno.Gsplat }, { gsplat: dyno.Gsplat }, function (inputs) {
      var fade = new dyno.Dyno({
        inTypes: { gsplat: dyno.Gsplat, radius: "float", origin: "vec3" },
        outTypes: { gsplat: dyno.Gsplat },
        statements: function (io) {
          return dyno.unindentLines([
            io.outputs.gsplat + " = " + io.inputs.gsplat + ";",
            "float revealGap = distance(" + io.inputs.gsplat + ".center, " + io.inputs.origin + ");",
            "float revealIn = 1.0 - smoothstep(" + io.inputs.radius + " - 1.2, " + io.inputs.radius + ", revealGap);",
            io.outputs.gsplat + ".rgba.a *= revealIn;",
            io.outputs.gsplat + ".scales *= mix(0.6, 1.0, revealIn);"
          ].join("\n"));
        }
      });
      return { gsplat: fade.apply({ gsplat: inputs.gsplat, radius: radius, origin: origin }).gsplat };
    });
    meshes.forEach(function (mesh) { mesh.worldModifier = modifier; mesh.updateGenerator(); });
    revealRadius = radius; revealOrigin = origin;
  }
  function startReveal(done, force) {
    var meshes = splatMeshes.filter(function (mesh) { return mesh && "worldModifier" in mesh; });
    function lodOn() { meshes.forEach(function (mesh) { mesh.enableLod = true; }); spark.enableLodFetching = true; spark.enableDriveLod = true; if (spark.pager) spark.pager.numFetchers = 3; }
    if (!force && q.get("reveal") !== "1" && meshes.some(function (m) { return !m.paged && m.numSplats > 200000; })) { lodOn(); if (done) done(); return; }
    if (!meshes.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { lodOn(); if (done) done(); return; }
    if (!revealRadius) prepareReveal(meshes);
    var radius = revealRadius;
    document.body.classList.add("revealing");
    var reach = Math.hypot(grid.cols, grid.rows) * grid.cell + 2;
    reveal = function (dt) {
      radius.value += dt * Math.max(3, reach / 2.2);
      meshes.forEach(function (mesh) { mesh.updateVersion(); });
      if (radius.value < reach) return;
      lodOn();
      document.body.classList.remove("revealing");
      reveal = null;
      if (done) setTimeout(done, 600);
    };
  }


  var splatMesh = null, splatMeshes = [], total = 0, splatXYZ = null, splatRGBA = null, colourMode = "base";
  var surface = null, wire = null, gridFloor = null, gridOutline = null, gridOccupied = null;
  var mode = q.get("mode") === "mesh" ? "mesh" : "splat";
  var debugOn = q.get("debug") === "1";

  function fetchBuf(url, onProgress) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest(); x.open("GET", url); x.responseType = "arraybuffer";
      x.onprogress = function (e) { if (onProgress && e.lengthComputable) onProgress(e.loaded, e.total); };
      x.onload = function () {
        if (x.status < 200 || x.status >= 300) { reject(new Error(url + " returned " + x.status)); return; }
        resolve(x.response);
      };
      x.onerror = function () { reject(new Error("Could not load " + url)); };
      x.send();
    });
  }

  function expandQ(buf) {
    var dv = new DataView(buf), n = dv.getUint32(4, true);
    var lx = dv.getFloat32(8, true), ly = dv.getFloat32(12, true), lz = dv.getFloat32(16, true);
    var hx = dv.getFloat32(20, true), hy = dv.getFloat32(24, true), hz = dv.getFloat32(28, true);
    var sl = dv.getFloat32(32, true), sh = dv.getFloat32(36, true);
    var P = new Uint16Array(buf, 40, n * 3), S = new Uint8Array(buf, 40 + n * 6, n * 3), C = new Uint8Array(buf, 40 + n * 9, n * 4), R = new Uint8Array(buf, 40 + n * 13, n * 4);
    var out = new ArrayBuffer(n * 32), f = new Float32Array(out), u = new Uint8Array(out), sk = (sh - sl) / 255;
    for (var j = 0; j < n; j++) {
      var o = j * 8, i3 = j * 3, b = j * 32, i4 = j * 4;
      f[o] = lx + P[i3] / 65535 * (hx - lx); f[o + 1] = ly + P[i3 + 1] / 65535 * (hy - ly); f[o + 2] = lz + P[i3 + 2] / 65535 * (hz - lz);
      f[o + 3] = Math.exp(sl + S[i3] * sk); f[o + 4] = Math.exp(sl + S[i3 + 1] * sk); f[o + 5] = Math.exp(sl + S[i3 + 2] * sk);
      u[b + 24] = C[i4]; u[b + 25] = C[i4 + 1]; u[b + 26] = C[i4 + 2]; u[b + 27] = C[i4 + 3];
      u[b + 28] = R[i4]; u[b + 29] = R[i4 + 1]; u[b + 30] = R[i4 + 2]; u[b + 31] = R[i4 + 3];
    }
    return out;
  }

  function unpackSplat(buf, name) {
    if (!/\.qsplat$/.test(name)) return Promise.resolve(buf);
    return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer().then(expandQ);
  }

  function poiArrays(n) { splatXYZ = new Float32Array(n * 4); splatRGBA = new Uint8Array(n * 4); }

  function buildSplats(buf) {
    var n = buf.byteLength / 32, f = new Float32Array(buf), u = new Uint8Array(buf);
    var c = new THREE.Vector3(), s = new THREE.Vector3(), r = new THREE.Quaternion(), col = new THREE.Color();
    var packed = new Spark.PackedSplats({ maxSplats: n });
    total = n; poiArrays(n);
    for (var j = 0; j < n; j++) {
      var o = j * 8, b = j * 32, t = j * 4;
      c.set(f[o], f[o + 1], f[o + 2]); s.set(f[o + 3], f[o + 4], f[o + 5]);
      r.set((u[b + 29] - 128) / 128, (u[b + 30] - 128) / 128, (u[b + 31] - 128) / 128, (u[b + 28] - 128) / 128).normalize();
      col.setRGB(u[b + 24] / 255, u[b + 25] / 255, u[b + 26] / 255);
      packed.pushSplat(c, s, r, u[b + 27] / 255, col);
      splatXYZ[t] = f[o]; splatXYZ[t + 1] = f[o + 1]; splatXYZ[t + 2] = f[o + 2];
      splatRGBA[t] = u[b + 24]; splatRGBA[t + 1] = u[b + 25]; splatRGBA[t + 2] = u[b + 26]; splatRGBA[t + 3] = u[b + 27];
    }
    splatMesh = new Spark.SplatMesh({ packedSplats: packed });
    splatMeshes = [splatMesh];
    scene.add(splatMesh);
    document.getElementById("count").textContent = n.toLocaleString();
  }

  function pickSpec(spec) {
    if ((mobileDevice || weakGpu) && spec.mobile && q.get("rad") !== "1") return { spec: Object.assign({}, spec, spec.mobile, { rad: null }), budget: { start: spec.mobile.count, floor: mobileDevice ? spec.mobile.count : 250000 } };
    return { spec: spec, budget: null };
  }
  function sparkMeshOptions(options) {
    return Object.assign({ lod: true, nonLod: true, enableLod: false, lodAbove: q.get("lod") === "1" ? 0 : (mobileDevice || weakGpu ? 50000 : Infinity) }, options);
  }

  function buildSparkFiles(spec) {
    var picked = pickSpec(spec); spec = picked.spec;
    if (picked.budget) { BUDGET = picked.budget; if (!q.get("budget")) spark.lodSplatCount = spec.count; }
    var group = new THREE.Group(), m = new THREE.Matrix4().fromArray(spec.matrix);
    m.decompose(group.position, group.quaternion, group.scale);
    var paged = (q.get("rad") === "1" || (spec.paged && weakGpu && q.get("rad") !== "0")) && !!spec.rad, files = paged ? [spec.rad].concat(spec.files.filter(function (f) { return /_floor\.spz$/.test(f); })) : spec.files;
    var loaded = files.map(function () { return 0; }), sizes = files.map(function () { return 0; });
    function sum(list) { return list.reduce(function (a, b) { return a + b; }, 0); }
    step("scene", "active");
    if (paged) spark.numLodFetchers = 1;
    splatMeshes = files.map(function (file, i) {
      var mesh = paged && i === 0 ? new Spark.SplatMesh({ url: ASSETS + file, paged: true }) : new Spark.SplatMesh(sparkMeshOptions({ url: ASSETS + file, onProgress: function (e) {
        if (!e.lengthComputable) return;
        loaded[i] = e.loaded; sizes[i] = e.total;
        sceneProgress(sum(loaded), sum(sizes));
        if (sum(loaded) >= sum(sizes) && sizes.every(Boolean)) { step("scene", "done", megabytes(sum(sizes))); step("view", "active"); progress(1, "Preparing the view"); }
      } }));
      group.add(mesh);
      return mesh;
    });
    splatMesh = group;
    scene.add(group);
    colourMode = "full";
    return Promise.all(splatMeshes.map(function (mesh) { return mesh.initialized; })).then(function () {
      if (!paged) return;
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) prepareReveal(splatMeshes);
      progress(1, "Loading the first view");
      return new Promise(function (r) { (function wait() { renderer.render(scene, camera); var pager = spark.pager; if (pager && pager.fetchers.length) { spark.enableLodFetching = false; pager.autoDrive = false; } if (pager && !spark.enableLodFetching && !pager.fetchers.length && !pager.hasQueued() && !spark.lodDirty && splatMeshes[0].paged.numSplats > 0) { spark.enableDriveLod = false; r(); } else requestAnimationFrame(wait); })(); });
    }).then(function () {
      var n = 0;
      splatMeshes.forEach(function (mesh) { mesh.forEachSplat(function () { n++; }); });
      if (paged) step("scene", "done", "streaming");
      total = n; poiArrays(n);
      var k = 0, v = new THREE.Vector3();
      splatMeshes.forEach(function (mesh) {
        mesh.forEachSplat(function (i, center, scales, quaternion, opacity, color) {
          v.copy(center).applyMatrix4(m);
          var t = k * 4;
          splatXYZ[t] = v.x; splatXYZ[t + 1] = v.y; splatXYZ[t + 2] = v.z;
          splatRGBA[t] = Math.round(Math.min(1, Math.max(0, color.r)) * 255); splatRGBA[t + 1] = Math.round(Math.min(1, Math.max(0, color.g)) * 255);
          splatRGBA[t + 2] = Math.round(Math.min(1, Math.max(0, color.b)) * 255); splatRGBA[t + 3] = Math.round(Math.min(1, Math.max(0, opacity)) * 255);
          k++;
        });
      });
      document.getElementById("count").textContent = (paged ? spec.count : n).toLocaleString();
    });
  }

  function buildMesh(buf) {
    var h = new Uint32Array(buf, 0, 2), nv = h[0], nf = h[1], off = 8;
    var V = new Float32Array(buf.slice(off, off + nv * 12)); off += nv * 12;
    var Cc = new Uint8Array(buf.slice(off, off + nv * 3)); off += nv * 3;
    var F = new Uint32Array(buf.slice(off, off + nf * 12));
    var g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(V, 3));
    g.setAttribute("color", new THREE.BufferAttribute(Cc, 3, true));
    g.setIndex(new THREE.BufferAttribute(F, 1));
    surface = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    wire = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x94A3B8, wireframe: true, transparent: true, opacity: 0.35, depthTest: true }));
    surface.frustumCulled = false; wire.frustumCulled = false; wire.renderOrder = 2; surface.renderOrder = 1;
    scene.add(surface); scene.add(wire);
  }

  function parseGrid(json) {
    var cols = json.cols, rows = json.rows, blocked = new Uint8Array(cols * rows), occupied = new Uint8Array(cols * rows);
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        blocked[r * cols + c] = json.blocked[r].charCodeAt(c) === 49 ? 1 : 0;
        occupied[r * cols + c] = json.occupied[r].charCodeAt(c) === 49 ? 1 : 0;
      }
    }
    var heights = null;
    if (json.heights) {
      heights = new Float32Array(cols * rows);
      for (var hr = 0; hr < rows; hr++) for (var hc = 0; hc < cols; hc++) heights[hr * cols + hc] = (json.heights[hr][hc] || 0) / 100;
    }
    var floor = null;
    if (json.floor) {
      floor = new Float32Array(cols * rows);
      for (var fr = 0; fr < rows; fr++) for (var fc = 0; fc < cols; fc++) floor[fr * cols + fc] = json.floor[fr][fc] / 100;
    }
    return { cell: json.cell, ox: json.originX, oz: json.originZ, cols: cols, rows: rows, blocked: blocked, occupied: occupied, heights: heights, floor: floor, floorY: json.floorY, eye: json.eyeHeight, start: json.start };
  }

  function floorAt(x, z) {
    if (!grid.floor) return grid.floorY;
    var c = Math.min(grid.cols - 1, Math.max(0, Math.floor((x - grid.ox) / grid.cell))), r = Math.min(grid.rows - 1, Math.max(0, Math.floor((z - grid.oz) / grid.cell)));
    return grid.floor[r * grid.cols + c];
  }

  function isBlocked(x, z) {
    var c = Math.floor((x - grid.ox) / grid.cell), r = Math.floor((z - grid.oz) / grid.cell);
    if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) return true;
    return grid.blocked[r * grid.cols + c] === 1;
  }

  var WALKMAP = { walkable: 0xE5E7EB, margin: 0xFBBF24, obstacle: 0xF87171, marginReach: 4, fenceHeight: 0.45 };

  function cellClasses() {
    var cols = grid.cols, rows = grid.rows, data = new Uint8Array(cols * rows * 4), reach = WALKMAP.marginReach;
    function nearWalkable(c, r) {
      for (var dr = -reach; dr <= reach; dr++) {
        for (var dc = -reach; dc <= reach; dc++) {
          var nc = c + dc, nr = r + dr;
          if (nc >= 0 && nr >= 0 && nc < cols && nr < rows && !grid.blocked[nr * cols + nc]) return true;
        }
      }
      return false;
    }
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var i = r * cols + c, kind = 0;
        if (!grid.blocked[i]) kind = 1;
        else if (grid.occupied[i]) kind = 3;
        else if (nearWalkable(c, r)) kind = 2;
        data[i * 4] = kind * 85; data[i * 4 + 3] = 255;
      }
    }
    var t = new THREE.DataTexture(data, cols, rows, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.minFilter = THREE.NearestFilter; t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
    return t;
  }

  function floorLayer() {
    var x0 = grid.ox, z0 = grid.oz, x1 = x0 + grid.cols * grid.cell, z1 = z0 + grid.rows * grid.cell, y = grid.floorY + 0.01;
    var g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z0, x1, y, z1, x0, y, z1]), 3));
    g.setAttribute("cellPos", new THREE.BufferAttribute(new Float32Array([0, 0, grid.cols, 0, grid.cols, grid.rows, 0, 0, grid.cols, grid.rows, 0, grid.rows]), 2));
    var m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      uniforms: {
        tCells: { value: cellClasses() }, uSize: { value: new THREE.Vector2(grid.cols, grid.rows) },
        uWalkable: { value: new THREE.Color(WALKMAP.walkable) }, uMargin: { value: new THREE.Color(WALKMAP.margin) }, uObstacle: { value: new THREE.Color(WALKMAP.obstacle) }
      },
      vertexShader: "attribute vec2 cellPos; varying vec2 vCell; void main() { vCell = cellPos; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: [
        "uniform sampler2D tCells; uniform vec2 uSize; uniform vec3 uWalkable; uniform vec3 uMargin; uniform vec3 uObstacle; varying vec2 vCell;",
        "void main() {",
        "  float kind = floor(texture2D(tCells, (floor(vCell) + 0.5) / uSize).r * 3.0 + 0.5);",
        "  if (kind < 0.5) discard;",
        "  vec2 edge = abs(fract(vCell - 0.5) - 0.5) / fwidth(vCell);",
        "  float line = 1.0 - clamp(min(edge.x, edge.y), 0.0, 1.0);",
        "  float fade = clamp(1.5 - 0.5 * max(fwidth(vCell.x), fwidth(vCell.y)) * 6.0, 0.0, 1.0);",
        "  vec3 color = uWalkable; float fill = 0.10; float rule = 0.22;",
        "  if (kind > 2.5) { color = uObstacle; fill = 0.24; rule = 0.24; }",
        "  else if (kind > 1.5) { color = uMargin; fill = 0.06 + 0.26 * step(0.5, fract((vCell.x + vCell.y) * 1.5)); rule = 0.0; }",
        "  gl_FragColor = vec4(color, fill + rule * line * fade);",
        "  #include <colorspace_fragment>",
        "}"
      ].join("\n")
    }));
    m.frustumCulled = false; m.renderOrder = 3;
    return m;
  }

  function boundaryEdges(cells, tagged) {
    var cell = grid.cell, edges = [];
    function filled(c, r) { return c >= 0 && r >= 0 && c < grid.cols && r < grid.rows && cells[r * grid.cols + c] === 1; }
    for (var r = 0; r < grid.rows; r++) {
      for (var c = 0; c < grid.cols; c++) {
        if (!filled(c, r)) continue;
        var x0 = grid.ox + c * cell, z0 = grid.oz + r * cell, x1 = x0 + cell, z1 = z0 + cell;
        var tag = tagged ? [r * grid.cols + c] : [];
        if (!filled(c, r - 1)) edges.push.apply(edges, [x0, z0, x1, z0].concat(tag));
        if (!filled(c, r + 1)) edges.push.apply(edges, [x0, z1, x1, z1].concat(tag));
        if (!filled(c - 1, r)) edges.push.apply(edges, [x0, z0, x0, z1].concat(tag));
        if (!filled(c + 1, r)) edges.push.apply(edges, [x1, z0, x1, z1].concat(tag));
      }
    }
    return edges;
  }

  function outlineLayer(cells, color, opacity, lift) {
    var edges = boundaryEdges(cells), y = grid.floorY + lift, lines = [];
    for (var i = 0; i < edges.length; i += 4) lines.push(edges[i], y, edges[i + 1], edges[i + 2], y, edges[i + 3]);
    var g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(lines), 3));
    var m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: color, transparent: true, opacity: opacity, depthTest: false, depthWrite: false }));
    m.frustumCulled = false; m.renderOrder = 4;
    return m;
  }

  function fenceLayer(cells, color, height, heights) {
    var tagged = !!heights, stride = tagged ? 5 : 4, edges = boundaryEdges(cells, tagged), y0 = grid.floorY + 0.01, walls = [], rise = [];
    for (var i = 0; i < edges.length; i += stride) {
      var ax = edges[i], az = edges[i + 1], bx = edges[i + 2], bz = edges[i + 3];
      var y1 = y0 + (tagged && heights[edges[i + 4]] > 0 ? heights[edges[i + 4]] : height);
      walls.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az);
      rise.push(0, 0, 1, 0, 1, 1);
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(walls), 3));
    g.setAttribute("rise", new THREE.BufferAttribute(new Float32Array(rise), 1));
    var m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(color) } },
      vertexShader: "attribute float rise; varying float vRise; void main() { vRise = rise; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: "uniform vec3 uColor; varying float vRise; void main() { float fade = 1.0 - vRise; gl_FragColor = vec4(uColor, 0.22 * fade * fade);\n#include <colorspace_fragment>\n}"
    }));
    m.frustumCulled = false; m.renderOrder = 4;
    return m;
  }

  function buildGridOverlay() {
    var walkable = new Uint8Array(grid.blocked.length);
    for (var i = 0; i < walkable.length; i++) walkable[i] = grid.blocked[i] ? 0 : 1;
    gridFloor = floorLayer();
    gridOutline = outlineLayer(walkable, 0xE5E7EB, 0.7, 0.012);
    gridOccupied = new THREE.Group();
    gridOccupied.add(fenceLayer(grid.occupied, WALKMAP.obstacle, WALKMAP.fenceHeight, grid.heights));
    gridOccupied.add(outlineLayer(grid.occupied, 0xFCA5A5, 0.8, 0.012));
    scene.add(gridFloor); scene.add(gridOutline); scene.add(gridOccupied);
  }

  var miniPanel = document.getElementById("minimap"), miniCanvas = document.getElementById("minimapCanvas"), miniCtx = miniCanvas.getContext("2d"), mini = null;
  var mapBtn = document.getElementById("mapBtn");
  function setMiniHidden(hidden) { miniPanel.hidden = hidden; mapBtn.setAttribute("aria-pressed", hidden ? "false" : "true"); }
  mapBtn.addEventListener("click", function () { if (mini) setMiniHidden(!miniPanel.hidden); canvas.focus(); });

  function buildMinimap() {
    var minC = grid.cols, maxC = -1, minR = grid.rows, maxR = -1, pad = 3;
    for (var r = 0; r < grid.rows; r++) {
      for (var c = 0; c < grid.cols; c++) {
        if (grid.blocked[r * grid.cols + c]) continue;
        if (c < minC) minC = c; if (c > maxC) maxC = c; if (r < minR) minR = r; if (r > maxR) maxR = r;
      }
    }
    minC = Math.max(0, minC - pad); minR = Math.max(0, minR - pad); maxC = Math.min(grid.cols - 1, maxC + pad); maxR = Math.min(grid.rows - 1, maxR + pad);
    var w = maxC - minC + 1, h = maxR - minR + 1, size = miniCanvas.width, scale = Math.min(size / w, size / h);
    var offX = (size - w * scale) / 2, offY = (size - h * scale) / 2;
    var base = document.createElement("canvas"); base.width = size; base.height = size;
    var b = base.getContext("2d");
    for (var rr = minR; rr <= maxR; rr++) {
      for (var cc = minC; cc <= maxC; cc++) {
        var i = rr * grid.cols + cc, x = offX + (cc - minC) * scale, y = offY + (rr - minR) * scale;
        if (!grid.blocked[i]) b.fillStyle = "rgba(229, 231, 235, 0.32)";
        else if (grid.occupied[i]) b.fillStyle = "rgba(248, 113, 113, 0.3)";
        else b.fillStyle = "rgba(148, 163, 184, 0.06)";
        b.fillRect(x, y, Math.ceil(scale), Math.ceil(scale));
      }
    }
    b.beginPath();
    for (var er = minR; er <= maxR; er++) {
      for (var ec = minC; ec <= maxC; ec++) {
        if (grid.blocked[er * grid.cols + ec]) continue;
        var ex = offX + (ec - minC) * scale, ey = offY + (er - minR) * scale;
        if (er === 0 || grid.blocked[(er - 1) * grid.cols + ec]) { b.moveTo(ex, ey); b.lineTo(ex + scale, ey); }
        if (er === grid.rows - 1 || grid.blocked[(er + 1) * grid.cols + ec]) { b.moveTo(ex, ey + scale); b.lineTo(ex + scale, ey + scale); }
        if (ec === 0 || grid.blocked[er * grid.cols + ec - 1]) { b.moveTo(ex, ey); b.lineTo(ex, ey + scale); }
        if (ec === grid.cols - 1 || grid.blocked[er * grid.cols + ec + 1]) { b.moveTo(ex + scale, ey); b.lineTo(ex + scale, ey + scale); }
      }
    }
    b.lineWidth = Math.max(1.5, size * 0.006); b.lineCap = "round"; b.strokeStyle = "rgba(241, 245, 249, 0.85)"; b.stroke();
    mini = { base: base, minC: minC, minR: minR, scale: scale, offX: offX, offY: offY, size: size };
    if (manifest.map) {
      miniPanel.querySelector(".key").style.display = "none";
      var img = new Image();
      img.onload = function () {
        var a = miniPoint(manifest.map.x0, manifest.map.z0), z = miniPoint(manifest.map.x1, manifest.map.z1);
        b.clearRect(0, 0, size, size); b.fillStyle = "rgba(15, 17, 21, 0.9)"; b.fillRect(0, 0, size, size);
        b.drawImage(img, a.x, a.y, z.x - a.x, z.y - a.y);
      };
      img.src = ASSETS + manifest.map.file;
    }
    setMiniHidden(false);
  }

  function miniPoint(x, z) {
    return { x: mini.offX + ((x - grid.ox) / grid.cell - mini.minC) * mini.scale, y: mini.offY + ((z - grid.oz) / grid.cell - mini.minR) * mini.scale };
  }

  function drawMinimap() {
    if (!mini || miniPanel.hidden) return;
    var here = miniPoint(camera.position.x, camera.position.z), px = here.x, py = here.y;
    var heading = Math.atan2(-Math.cos(yaw), -Math.sin(yaw));
    var half = Math.atan(Math.tan(camera.fov * Math.PI / 360) * camera.aspect), reach = mini.size * 0.24;
    miniCtx.clearRect(0, 0, mini.size, mini.size);
    miniCtx.drawImage(mini.base, 0, 0);
    if (addon.minimap) addon.minimap(miniCtx, miniPoint, mini.size);
    var cone = miniCtx.createRadialGradient(px, py, 0, px, py, reach);
    cone.addColorStop(0, "rgba(251, 146, 60, 0.75)"); cone.addColorStop(1, "rgba(251, 146, 60, 0)");
    miniCtx.fillStyle = cone;
    miniCtx.beginPath(); miniCtx.moveTo(px, py); miniCtx.arc(px, py, reach, heading - half, heading + half); miniCtx.closePath(); miniCtx.fill();
    miniCtx.beginPath(); miniCtx.arc(px, py, mini.size * 0.022, 0, Math.PI * 2);
    miniCtx.fillStyle = "#F97316"; miniCtx.fill();
    miniCtx.lineWidth = mini.size * 0.012; miniCtx.strokeStyle = "#FFFFFF"; miniCtx.stroke();
  }

  var guide = document.getElementById("guide");
  var guideKey = "namma_guide_seen_" + location.pathname;
  function guideSeen() {
    try { return localStorage.getItem(guideKey) === "1"; } catch (e) { return false; }
  }
  function openGuide() {
    guide.hidden = false;
    if (document.pointerLockElement) document.exitPointerLock();
    document.getElementById("guideGo").focus();
  }
  function closeGuide() {
    guide.hidden = true;
    try { localStorage.setItem(guideKey, "1"); } catch (e) { }
    canvas.focus();
  }
  document.getElementById("guideGo").addEventListener("click", closeGuide);
  var settings = document.getElementById("settings"), settingsBtn = document.getElementById("settingsBtn");
  function openSettings() {
    if (document.pointerLockElement) document.exitPointerLock();
    settings.hidden = false;
    document.getElementById("settingsClose").focus();
  }
  function closeSettings() {
    settings.hidden = true;
    settingsBtn.focus();
  }
  settingsBtn.addEventListener("click", openSettings);
  document.getElementById("settingsClose").addEventListener("click", closeSettings);
  settings.addEventListener("pointerdown", function (e) { if (e.target === settings) closeSettings(); });
  document.getElementById("guideBtn").addEventListener("click", function () { settings.hidden = true; openGuide(); });

  function applyMode() {
    if (mode === "mesh" && !surface) mode = "splat";
    if (splatMesh) splatMesh.visible = mode === "splat";
    if (surface) surface.visible = mode === "mesh";
    if (wire) wire.visible = debugOn;
    if (gridFloor) gridFloor.visible = debugOn;
    if (gridOutline) gridOutline.visible = debugOn;
    if (gridOccupied) gridOccupied.visible = debugOn;
    Array.prototype.forEach.call(document.querySelectorAll("[data-mode]"), function (b) { b.setAttribute("aria-pressed", b.dataset.mode === mode ? "true" : "false"); });
    document.getElementById("debugBtn").setAttribute("aria-pressed", debugOn ? "true" : "false");
    document.body.classList.toggle("walkmap", debugOn);
  }
  function setMode(m) { mode = m; applyMode(); }
  function toggleDebug() { debugOn = !debugOn; applyMode(); }
  Array.prototype.forEach.call(document.querySelectorAll("[data-mode]"), function (b) { b.addEventListener("click", function () { setMode(b.dataset.mode); canvas.focus(); }); });
  document.getElementById("debugBtn").addEventListener("click", function () { toggleDebug(); canvas.focus(); });

  function setScale(k) {
    renderScale = k; resize();
    Array.prototype.forEach.call(document.querySelectorAll("#detail button"), function (b) { b.setAttribute("aria-pressed", parseFloat(b.dataset.scale) === k ? "true" : "false"); });
  }
  Array.prototype.forEach.call(document.querySelectorAll("#detail button"), function (b) { b.addEventListener("click", function () { setScale(parseFloat(b.dataset.scale)); canvas.focus(); }); });
  function setLook(k) {
    lookScale = k;
    try { localStorage.setItem("nammaspace.lookScale", String(k)); } catch (e) { }
    Array.prototype.forEach.call(document.querySelectorAll("#look button"), function (b) { b.setAttribute("aria-pressed", parseFloat(b.dataset.look) === k ? "true" : "false"); });
  }
  Array.prototype.forEach.call(document.querySelectorAll("#look button"), function (b) { b.addEventListener("click", function () { setLook(parseFloat(b.dataset.look)); canvas.focus(); }); });
  setLook(lookScale);

  function resetToDoor() {
    groundY = floorAt(startState.x, startState.z);
    camera.position.set(startState.x, groundY + grid.eye, startState.z); jumpHeight = 0; jumpSpeed = 0;
    yaw = startState.yaw; pitch = startState.pitch; snapView(); velX = 0; velZ = 0;
  }

  var keys = {};
  function held(a, b) { return keys[a] || (b && keys[b]); }
  window.addEventListener("keydown", function (e) {
    if (!guide.hidden) { if (e.code === "Enter" || e.code === "Escape") closeGuide(); return; }
    if (!settings.hidden) { if (e.code === "Escape") closeSettings(); return; }
    if (e.code === "KeyE" && activeDoor && !e.repeat) { goThroughDoor(); return; }
    if (addon.keydown && addon.keydown(e)) return;
    keys[e.code] = true;
    if (e.code === "KeyN" && mini) setMiniHidden(!miniPanel.hidden);
    if (e.code === "Digit1") setMode("splat");
    if (e.code === "Digit2") setMode("mesh");
    if (e.code === "KeyM") toggleDebug();
    if (e.code === "KeyR" && grid) resetToDoor();
    if (e.code === "Space" || e.code.indexOf("Arrow") === 0) e.preventDefault();
  });
  window.addEventListener("keyup", function (e) { keys[e.code] = false; });
  window.addEventListener("blur", function () { keys = {}; });

  var dragging = false, moved = 0, locked = false;
  canvas.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  canvas.addEventListener("pointerdown", function (e) {
    if (e.button === 2 && locked) { document.exitPointerLock(); return; }
    dragging = true; moved = 0; try { canvas.setPointerCapture(e.pointerId); } catch (x) {} canvas.focus(); });
  canvas.addEventListener("pointerup", function (e) {
    dragging = false;
    if (moved < 4 && !locked && e.pointerType === "mouse" && e.button === 0) { try { var r = canvas.requestPointerLock(); if (r && r.catch) r.catch(function () {}); } catch (x) {} }
  });
  canvas.addEventListener("pointermove", function (e) {
    var dx = e.movementX || 0, dy = e.movementY || 0;
    if (!(dragging || locked)) return;
    moved += Math.abs(dx) + Math.abs(dy);
    yaw -= dx * LOOK_RATE * lookScale; pitch -= dy * LOOK_RATE * lookScale; pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_UP_LIMIT, pitch));
    if (e.pointerType === "mouse") snapView();
  });
  document.addEventListener("pointerlockchange", function () {
    locked = document.pointerLockElement === canvas; canvas.classList.toggle("locked", locked); document.body.classList.toggle("mouse-locked", locked);
  });

  var renderScale = embedMode ? 0.85 : 1;
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, embedMode || (!q.has("detail") && q.get("auto") !== "0") ? 1 : 2) * renderScale;
    renderer.setPixelRatio(dpr); renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize); resize();

  function tryMove(dx, dz) {
    var x = camera.position.x, z = camera.position.z, nx = x + dx, nz = z + dz;
    if (!isBlocked(nx, nz)) { camera.position.x = nx; camera.position.z = nz; return; }
    if (!isBlocked(nx, z)) { camera.position.x = nx; return; }
    if (!isBlocked(x, nz)) { camera.position.z = nz; }
  }

  var stick = { x: 0, y: 0 };
  (function () {
    var base = document.getElementById("stick"), knob = base.firstElementChild, active = null, RADIUS = 36, DEAD_ZONE = 0.12;
    function point(e) {
      var r = base.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      var len = Math.hypot(dx, dy) || 1, k = Math.min(1, len / RADIUS);
      stick.x = k < DEAD_ZONE ? 0 : dx / len * k; stick.y = k < DEAD_ZONE ? 0 : -dy / len * k;
      knob.style.transform = "translate(" + (dx / len * k * RADIUS).toFixed(1) + "px," + (dy / len * k * RADIUS).toFixed(1) + "px)";
    }
    function release() { active = null; stick.x = 0; stick.y = 0; knob.style.transform = ""; }
    base.addEventListener("pointerdown", function (e) { active = e.pointerId; base.setPointerCapture(e.pointerId); point(e); });
    base.addEventListener("pointermove", function (e) { if (e.pointerId === active) point(e); });
    base.addEventListener("pointerup", release);
    base.addEventListener("pointercancel", release);
    base.addEventListener("lostpointercapture", release);
  })();

  var jumpHeight = 0, jumpSpeed = 0, groundY = 0;
  function stepWalk(dt, input) {
    var analog = input.stickX || input.stickY;
    var ahead = analog ? input.stickY : (input.forward ? 1 : 0) - (input.back ? 1 : 0), side = analog ? input.stickX : (input.right ? 1 : 0) - (input.left ? 1 : 0);
    var targetX = 0, targetZ = 0;
    if (ahead || side) {
      var len = Math.sqrt(ahead * ahead + side * side), speed = (input.run ? RUN_SPEED : WALK_SPEED) * Math.min(1, len);
      var fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
      targetX = (fx * ahead + rx * side) / len * speed; targetZ = (fz * ahead + rz * side) / len * speed;
    }
    var blend = 1 - Math.exp(-MOVE_SMOOTH * dt);
    velX += (targetX - velX) * blend; velZ += (targetZ - velZ) * blend;
    var dist = Math.hypot(velX, velZ) * dt;
    if (dist > 1e-5) {
      var x0 = camera.position.x, z0 = camera.position.z;
      var steps = Math.max(1, Math.ceil(dist / MAX_STEP));
      for (var i = 0; i < steps; i++) tryMove(velX * dt / steps, velZ * dt / steps);
      if (dt > 0) { velX = (camera.position.x - x0) / dt; velZ = (camera.position.z - z0) / dt; }
    } else { velX = 0; velZ = 0; }
    if (jumpHeight > 0 || jumpSpeed > 0 || input.jump) {
      if (input.jump && jumpHeight === 0) jumpSpeed = JUMP_SPEED;
      jumpSpeed -= GRAVITY * dt;
      jumpHeight = Math.max(0, jumpHeight + jumpSpeed * dt);
      if (jumpHeight === 0) jumpSpeed = 0;
    }
    groundY += (floorAt(camera.position.x, camera.position.z) - groundY) * (1 - Math.exp(-STEP_SMOOTH * dt));
    camera.position.y = groundY + grid.eye + jumpHeight;
  }

  var doorBtn = document.getElementById("doorBtn"), activeDoor = null, leavingRoom = false;
  function checkDoors() {
    if (!manifest || !manifest.doors || leavingRoom) return;
    var hit = null;
    manifest.doors.forEach(function (d) { if (Math.hypot(camera.position.x - d.x, camera.position.z - d.z) < d.radius) hit = d; });
    if (hit === activeDoor) return;
    activeDoor = hit;
    if (hit) doorBtn.textContent = hit.label + (mobileDevice ? "" : "  (E)");
  }
  var doorWait = document.createElement("div"), doorWaitText = document.createElement("span"), doorWaitTrack = document.createElement("i"), doorWaitBar = document.createElement("b");
  doorWait.id = "doorWait"; doorWait.hidden = true; doorWait.setAttribute("role", "status");
  doorWaitTrack.append(doorWaitBar); doorWait.append(doorWaitText, doorWaitTrack); document.body.appendChild(doorWait);
  var doorTag = document.createElement("button"), doorTagRoom = document.createElement("b"), doorTagHint = document.createElement("span"), doorTagKey = document.createElement("kbd"), doorPoint = new THREE.Vector3();
  doorTag.type = "button"; doorTag.id = "doorTag"; doorTag.hidden = true;
  doorTagKey.textContent = mobileDevice ? "Tap" : "E";
  doorTag.append(doorTagRoom, doorTagHint, doorTagKey);
  document.body.appendChild(doorTag);
  doorTag.addEventListener("click", function () { if (activeDoor) goThroughDoor(); canvas.focus(); });
  function doorRoomName(door) {
    var room = rooms[roomKey(door.href)];
    return room && room.title ? room.title : door.label;
  }
  function updateDoorTag() {
    var near = null, gap = 9;
    if (manifest && manifest.doors && !leavingRoom) manifest.doors.forEach(function (d) { var g = Math.hypot(camera.position.x - d.x, camera.position.z - d.z); if (g < gap) { gap = g; near = d; } });
    var onScreen = false;
    if (near) {
      doorPoint.set(near.x, floorAt(near.x, near.z) + Math.min(2.05, 1.3 + 0.25 * gap), near.z).applyMatrix4(camera.matrixWorldInverse);
      if (doorPoint.z < -0.2) { doorPoint.applyMatrix4(camera.projectionMatrix); onScreen = Math.abs(doorPoint.x) < 0.92 && Math.abs(doorPoint.y) < 0.92; }
    }
    if (onScreen) {
      var ready = near === activeDoor;
      doorTagRoom.textContent = doorRoomName(near);
      doorTagHint.textContent = ready ? near.label : Math.max(1, Math.round(gap)) + " m · " + near.label;
      doorTag.classList.toggle("ready", ready);
      doorTag.style.transform = "translate(" + ((doorPoint.x * 0.5 + 0.5) * window.innerWidth).toFixed(1) + "px," + ((-doorPoint.y * 0.5 + 0.5) * window.innerHeight).toFixed(1) + "px) translate(-50%, -100%)";
    }
    doorTag.hidden = !onScreen;
    doorBtn.hidden = onScreen || !activeDoor || leavingRoom;
  }
  var rooms = {}, currentKey = location.pathname, whoosh = null, landing = null, BASE_FOV = camera.fov;
  var WHOOSH_SECONDS = 0.75, WHOOSH_DISTANCE = 2.4, WHOOSH_FOV = 32, LANDING_SECONDS = 0.7;
  function roomKey(href) { return new URL(href, location.href).pathname; }
  function sceneTitle() { var el = document.querySelector("#head .scene"); return el ? el.textContent : ""; }
  function saveCurrent() {
    rooms[currentKey] = Object.assign(rooms[currentKey] || { ready: Promise.resolve() }, {
      key: currentKey, assets: ASSETS, manifest: manifest, grid: grid, poiData: poiData, group: splatMesh, meshes: splatMeshes,
      overlays: [gridFloor, gridOutline, gridOccupied], budget: BUDGET, count: total, title: sceneTitle(),
      reveal: revealRadius ? { radius: revealRadius, origin: revealOrigin } : null, loaded: true
    });
  }
  function loadRoom(door) {
    var page = new URL(door.href, location.href), key = page.pathname;
    if (rooms[key]) return rooms[key];
    var assets = new URL("assets/", page).href, room = { key: key, assets: assets };
    rooms[key] = room;
    room.ready = fetchBuf(assets + "manifest.json").then(function (mb) {
      room.manifest = JSON.parse(new TextDecoder().decode(mb));
      if (!room.manifest.spark) throw new Error("no spark files");
      var picked = pickSpec(room.manifest.spark);
      room.budget = picked.budget || BASE_BUDGET; room.count = picked.spec.count;
      room.title = (room.manifest.arrival && room.manifest.arrival.title) || key;
      return Promise.all([fetchBuf(assets + room.manifest.grid), room.manifest.pois ? fetchBuf(assets + room.manifest.pois) : null]).then(function (res) {
        room.grid = parseGrid(JSON.parse(new TextDecoder().decode(res[0]))); room.grid.routing = room.manifest.routing || null;
        room.poiData = res[1] ? JSON.parse(new TextDecoder().decode(res[1])) : null;
        var got = picked.spec.files.map(function () { return 0; }), sizes = picked.spec.files.map(function () { return 0; });
        room.progress = { loaded: 0, total: 0 };
        return Promise.all(picked.spec.files.map(function (file, i) { return fetchBuf(assets + file, function (loaded, total) {
          got[i] = loaded; sizes[i] = total;
          room.progress = { loaded: got.reduce(function (a, b) { return a + b; }, 0), total: sizes.reduce(function (a, b) { return a + b; }, 0) };
        }); }));
      }).then(function (files) {
        var group = new THREE.Group(), m = new THREE.Matrix4().fromArray(picked.spec.matrix);
        m.decompose(group.position, group.quaternion, group.scale);
        room.meshes = picked.spec.files.map(function (file, i) { var mesh = new Spark.SplatMesh(sparkMeshOptions({ fileBytes: new Uint8Array(files[i]), fileName: file })); group.add(mesh); return mesh; });
        room.group = group;
        return Promise.all(room.meshes.map(function (mesh) { return mesh.initialized; }));
      }).then(function () { room.loaded = true; });
    });
    room.ready.catch(function (e) { console.warn("Could not prepare " + key + ": " + (e && e.message || e)); });
    return room;
  }
  function prepareLinkedRooms() { (manifest.doors || []).forEach(loadRoom); }
  function linkedRooms() {
    return (manifest && manifest.doors || []).map(function (door) {
      var room = rooms[roomKey(door.href)];
      if (!room || !room.grid || !room.poiData || !room.manifest) return null;
      var spawnName = new URL(door.href, location.href).searchParams.get("spawn") || "start";
      var spawn = (room.manifest.spawns && (room.manifest.spawns[spawnName] || room.manifest.spawns.start)) || room.grid.start;
      return { title: room.title, door: door, assets: room.assets, grid: room.grid, pois: room.poiData.pois || [], spawn: spawn };
    }).filter(Boolean);
  }
  function enterRoom(door, carry, push) {
    if (leavingRoom) return;
    var target = loadRoom(door), spawnName = new URL(door.href, location.href).searchParams.get("spawn") || "start";
    leavingRoom = true; doorBtn.hidden = true; activeDoor = null; landing = null;
    whoosh = { t: 0, x: camera.position.x, y: camera.position.y, z: camera.position.z, fx: -Math.sin(yaw), fz: -Math.cos(yaw) };
    document.body.classList.add("whoosh");
    var held = new Promise(function (r) { setTimeout(r, WHOOSH_SECONDS * 1000); });
    var waitTitle = (target.title || doorRoomName(door)), waitTimer = setInterval(function () {
      if (target.loaded) { clearInterval(waitTimer); return; }
      var pr = target.progress || { loaded: 0, total: 0 };
      doorWaitText.textContent = "Entering the " + waitTitle + (pr.total ? " · " + megabytes(pr.loaded) + " of " + megabytes(pr.total) : "");
      doorWaitBar.style.width = (pr.total ? Math.round(100 * pr.loaded / pr.total) : 4) + "%";
      doorWait.hidden = false;
    }, 250);
    Promise.all([target.ready, held]).then(function () { clearInterval(waitTimer); doorWait.hidden = true; swapTo(target, spawnName, door, carry, push); })
      .catch(function () { clearInterval(waitTimer); location.href = door.href; });
  }
  function swapTo(target, spawnName, door, carry, push) {
    saveCurrent();
    scene.remove(splatMesh);
    [gridFloor, gridOutline, gridOccupied].forEach(function (o) { if (o) scene.remove(o); });
    currentKey = target.key; ASSETS = target.assets; manifest = target.manifest; grid = target.grid; poiData = target.poiData;
    splatMesh = target.group; splatMeshes = target.meshes; BUDGET = target.budget; total = target.count;
    if (!q.get("budget")) spark.lodSplatCount = BUDGET.start;
    scene.add(splatMesh);
    if (target.overlays) { gridFloor = target.overlays[0]; gridOutline = target.overlays[1]; gridOccupied = target.overlays[2]; target.overlays.forEach(function (o) { if (o) scene.add(o); }); }
    else { buildGridOverlay(); target.overlays = [gridFloor, gridOutline, gridOccupied]; }
    buildMinimap();
    var spawn = (manifest.spawns && (manifest.spawns[spawnName] || manifest.spawns.start)) || grid.start;
    startState = { x: spawn.x, z: spawn.z, yaw: Math.atan2(-spawn.forwardX, -spawn.forwardZ), pitch: window.innerHeight > window.innerWidth ? -0.25 : -0.12 };
    resetToDoor();
    applyMode();
    var title = target.title || (manifest.arrival && manifest.arrival.title) || "";
    var head = document.querySelector("#head .scene"); if (head && title) head.textContent = title;
    if (title) document.title = "NammaSpace " + title;
    document.getElementById("count").textContent = (total || 0).toLocaleString();
    if (push) history.pushState({ room: target.key }, "", new URL(door.href, location.href).href);
    if (window.__poi && window.__poi.setRoom) window.__poi.setRoom(grid, poiData, carry);
    whoosh = null;
    camera.fov = BASE_FOV + WHOOSH_FOV; camera.updateProjectionMatrix();
    var swapStart = performance.now();
    function drawingNewRoom() { var n = spark.activeSplats || 0; return target.count && Math.abs(n - target.count) <= target.count * 0.05; }
    (function waitForRoom() {
      if (!drawingNewRoom() && performance.now() - swapStart < 2500) { requestAnimationFrame(waitForRoom); return; }
      document.body.classList.remove("whoosh"); document.body.classList.add("landing");
      setTimeout(function () { document.body.classList.remove("landing"); }, LANDING_SECONDS * 1000 + 200);
      landing = { t: 0 };
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        if (target.reveal) { revealRadius = target.reveal.radius; revealOrigin = target.reveal.origin; }
        else { revealRadius = null; prepareReveal(splatMeshes); target.reveal = { radius: revealRadius, origin: revealOrigin }; }
        revealRadius.value = 0.3; revealOrigin.value.copy(camera.position);
        startReveal(null, true);
      }
      leavingRoom = false;
      prepareLinkedRooms();
    })();
  }
  function runWhoosh(dt) {
    whoosh.t += dt;
    var k = Math.min(1, whoosh.t / WHOOSH_SECONDS), e = k * k * k;
    camera.position.set(whoosh.x + whoosh.fx * WHOOSH_DISTANCE * e, whoosh.y, whoosh.z + whoosh.fz * WHOOSH_DISTANCE * e);
    camera.fov = BASE_FOV + WHOOSH_FOV * e; camera.updateProjectionMatrix();
  }
  function runLanding(dt) {
    landing.t += dt;
    var k = Math.min(1, landing.t / LANDING_SECONDS), e = 1 - Math.pow(1 - k, 3);
    camera.fov = BASE_FOV + WHOOSH_FOV * (1 - e); camera.updateProjectionMatrix();
    if (k >= 1) landing = null;
  }
  function goThroughDoor() {
    if (!activeDoor || leavingRoom) return;
    var carry = window.__poi && window.__poi.carryFor ? window.__poi.carryFor(activeDoor) : null;
    enterRoom(activeDoor, carry, true);
  }
  window.addEventListener("popstate", function () {
    if (location.pathname === currentKey || !manifest) return;
    var door = (manifest.doors || []).filter(function (d) { return roomKey(d.href) === location.pathname; })[0];
    if (door && !leavingRoom) enterRoom(door, null, false); else location.reload();
  });
  doorBtn.addEventListener("click", goThroughDoor);
  var last = performance.now(), frames = 0, fpsT = last;
  var xrPaused = false;
  function tick(now) {
    if (renderer.xr.isPresenting) { xrPaused = true; return; }
    var jsStart = performance.now();
    var dt = Math.min((now - last) / 1000, 0.1); last = now;
    var input = {
      forward: held("KeyW", "ArrowUp") || stick.y > 0.2, back: held("KeyS", "ArrowDown") || stick.y < -0.2,
      left: held("KeyA", "ArrowLeft") || stick.x < -0.2, right: held("KeyD", "ArrowRight") || stick.x > 0.2,
      run: held("ShiftLeft", "ShiftRight"), jump: held("Space"), stickX: stick.x, stickY: stick.y
    };
    if (whoosh) runWhoosh(dt);
    else {
      if (addon.step) input = addon.step(dt, input) || input;
      stepWalk(dt, input);
      checkDoors();
    }
    updateDoorTag();
    if (landing) runLanding(dt);
    var turn = 1 - Math.exp(-TURN_SMOOTH * dt);
    viewYaw += (yaw - viewYaw) * turn; viewPitch += (pitch - viewPitch) * turn;
    camera.rotation.set(viewPitch, viewYaw, 0);
    camera.updateMatrixWorld(); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    if (addon.frame) addon.frame(dt, now);
    if (reveal) reveal(dt);
    renderer.render(scene, camera);
    drawMinimap();
    frames++;
    if (now - fpsT > 500) {
      var fpsNow = Math.round(frames * 1000 / (now - fpsT)); document.getElementById("fps").textContent = fpsNow; document.getElementById("fpsTopVal").textContent = fpsNow;
      document.getElementById("pos").textContent = "x " + camera.position.x.toFixed(2) + "  y " + camera.position.y.toFixed(2) + "  z " + camera.position.z.toFixed(2) + " m";
      if (perfOn) {
        var span = now - fpsT;
        perfEl.textContent = "GPU: " + perfGpu + "\n" + "canvas " + renderer.domElement.width + "x" + renderer.domElement.height + " px, devicePixelRatio " + window.devicePixelRatio + "\n" + "frame interval avg " + (span / Math.max(frames, 1)).toFixed(1) + " ms, worst " + perf.worstGap.toFixed(0) + " ms" + "\n" + "JS per frame " + (perf.jsMs / Math.max(frames, 1)).toFixed(1) + " ms" + "\n" + "sorts/s " + (perf.sorts * 1000 / span).toFixed(0) + ", sort delay avg " + (perf.sorts ? perf.sortMs / perf.sorts : 0).toFixed(0) + " ms" + "\n" + "splats " + total.toLocaleString() + ", drawn " + (spark.activeSplats || 0).toLocaleString() + " of budget " + spark.lodSplatCount.toLocaleString() + " (" + colourMode + " colour), render scale " + renderScale;
        perf.sorts = 0; perf.sortMs = 0; perf.jsMs = 0; perf.worstGap = 0;
      }
      frames = 0; fpsT = now;
    }
    if (perf.lastNow && now - perf.lastNow > perf.worstGap) perf.worstGap = now - perf.lastNow;
    perf.lastNow = now; perf.jsMs += performance.now() - jsStart;
    requestAnimationFrame(tick);
  }

  window.__v = {
    camera: camera,
    renderer: renderer,
    pois: function () { return poiData; },
    minimap: function () { return mini && { base: mini.base, size: mini.size, point: miniPoint }; },
    resume: function () { if (!xrPaused) return; xrPaused = false; last = performance.now(); requestAnimationFrame(tick); },
    stepWalk: stepWalk,
    isBlocked: isBlocked,
    setScale: setScale,
    colour: function () { return colourMode; },
    grid: function () { return grid; },
    scene: scene,
    pose: function () { return { x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw: yaw, pitch: pitch }; },
    setPose: function (x, z, newYaw) { camera.position.x = x; camera.position.z = z; yaw = newYaw; snapView(); },
    look: function (dx, dy) { yaw -= dx * LOOK_RATE * lookScale; pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_UP_LIMIT, pitch - dy * LOOK_RATE * lookScale)); },
    reset: resetToDoor,
    assets: function () { return ASSETS; },
    linkedRooms: linkedRooms,
    goThrough: function (door, carry) { enterRoom(door, carry, true); }
  };

  function startPois() {
    var editing = q.get("edit") === "1";
    if (!window.NammaPoiUI || (!poiData && !editing)) {
      Array.prototype.forEach.call(document.querySelectorAll("[data-places]"), function (el) { el.hidden = true; });
      return;
    }
    window.NammaPoiUI.start({
      scene: scene, camera: camera, canvas: canvas, grid: grid, floorAt: floorAt, addon: addon, data: poiData, editing: editing,
      poiFile: manifest.pois || "pois.json", walkSpeed: WALK_SPEED, miniCanvas: miniCanvas,
      assets: window.__v.assets, linkedRooms: linkedRooms, goThrough: window.__v.goThrough,
      pose: window.__v.pose,
      splats: function () { return { xyz: splatXYZ, color: splatRGBA, count: total }; },
      isLocked: function () { return locked; },
      setView: function (x, z, newYaw, newPitch) {
        camera.position.x = x; camera.position.z = z; yaw = newYaw;
        pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_UP_LIMIT, newPitch)); snapView();
      }
    });
  }

  var tuneCancelled = false, tuneTimer = 0;
  function measureFps(ms, done) {
    var n = 0, t0 = 0;
    function step(t) {
      if (!t0) t0 = t;
      n++;
      if (t - t0 >= ms) done(n * 1000 / (t - t0)); else requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  function showTune(message) {
    var el = document.createElement("div");
    el.className = "panel notice"; el.textContent = message;
    document.getElementById("dock").prepend(el);
    setTimeout(function () { el.remove(); }, 9000);
  }
  function scheduleAutoTune() {
    if (/Firefox\//.test(navigator.userAgent)) showTune("This 3D view runs best in Chrome or Edge. Firefox draws it much slower.");
    if (/SwiftShader|llvmpipe|Basic Render/i.test(perfGpu)) showTune("Graphics acceleration is off, so this 3D view cannot run smoothly. In Chrome open Settings > System, turn on Use graphics acceleration when available, and relaunch.");
    else if (weakGpu && !mobileDevice && /Windows/.test(navigator.userAgent)) showTune("Running on built-in graphics. If this laptop has a graphics card, set your browser to High performance in Windows Settings > Display > Graphics.");
    if (q.get("detail") || q.get("auto") === "0") return;
    Array.prototype.forEach.call(document.querySelectorAll("#detail button"), function (b) { b.addEventListener("click", function () { tuneCancelled = true; }); });
    if (!mobileDevice && !weakGpu) {
      var triedFull = false, keepLower = false;
      var keep = function () {
        if (tuneCancelled) return;
        if (document.hidden || whoosh || landing || reveal) { tuneTimer = setTimeout(keep, 1500); return; }
        measureFps(1500, function (fps) {
          if (tuneCancelled) return;
          if (renderScale >= 1 && fps < 35) { setScale(0.8); if (triedFull) keepLower = true; showTune("Slow graphics detected. Resolution was lowered to 80%. Change it in Settings under Detail."); }
          else if (renderScale < 1 && fps >= 55 && !keepLower) { setScale(1); triedFull = true; }
          tuneTimer = setTimeout(keep, 4000);
        });
      };
      tuneTimer = setTimeout(keep, 2500);
      return;
    }
    var ladder = mobileDevice ? ["budget", "budget"] : [0.85, "budget", 0.7, "budget", 0.55, "budget", 0.45, 0.375], rung = 0;
    function round() {
      if (tuneCancelled) return;
      if (document.hidden) { tuneTimer = setTimeout(round, 1500); return; }
      measureFps(1500, function (fps) {
        if (tuneCancelled || rung >= ladder.length) return;
        if (document.hidden || fps >= 35) { tuneTimer = setTimeout(round, 4000); return; }
        var step = ladder[rung++];
        if (step === "budget") {
          if (!q.get("budget")) spark.lodSplatCount = Math.max(BUDGET.floor, Math.round(spark.lodSplatCount * 0.75));
          tuneTimer = setTimeout(round, 1500); return;
        }
        if (step >= renderScale) { tuneTimer = setTimeout(round, 1500); return; }
        setScale(step);
        showTune("Slow graphics detected. Resolution was lowered to " + Math.round(step * 100) + "%. Change it in Settings under Detail.");
        tuneTimer = setTimeout(round, 1500);
      });
    }
    tuneTimer = setTimeout(round, 2500);
  }

  var manifest = null;
  fetchBuf(ASSETS + "manifest.json").then(function (mb) {
    manifest = JSON.parse(new TextDecoder().decode(mb));
    if (manifest.ar) { var arLink = document.getElementById("arBtn"); arLink.href = manifest.ar; arLink.hidden = false; }
    var full = manifest.spark && q.get("colour") !== "base";
    var sceneName = document.querySelector("#head .scene");
    if (sceneName) document.getElementById("ldscene").textContent = sceneName.textContent;
    var arrival = (manifest.spawns && manifest.spawns[q.get("spawn") || "start"] || {}).arrival || manifest.arrival;
    if (arrival) {
      if (arrival.title) document.getElementById("ldscene").textContent = arrival.title;
      if (arrival.subtitle) document.getElementById("ldsub").textContent = arrival.subtitle;
      if (arrival.lift) { document.body.classList.add("lift"); document.getElementById("liftfloor").textContent = arrival.lift; }
    }
    if (!manifest.pois) document.querySelector('#ldsteps [data-step="places"]').hidden = true;
    return Promise.all([tracked("map", ASSETS + manifest.grid), full ? null : tracked("scene", ASSETS + manifest.splat, sceneProgress), manifest.pois ? tracked("places", ASSETS + manifest.pois) : null]);
  }).then(function (res) {
    grid = parseGrid(JSON.parse(new TextDecoder().decode(res[0]))); grid.routing = manifest.routing || null;
    if (res[2]) poiData = JSON.parse(new TextDecoder().decode(res[2]));
    var facts = [], count = manifest.spark && manifest.spark.count, places = poiData && poiData.pois ? poiData.pois.length : 0;
    if (count) facts.push(count.toLocaleString() + " Gaussians");
    if (places) facts.push(places + " places to find");
    facts.push(Math.round(grid.cols * grid.cell) + " m by " + Math.round(grid.rows * grid.cell) + " m");
    var factLine = document.getElementById("ldfacts"); factLine.textContent = facts.join(" · "); factLine.hidden = false;
    var spawn = (manifest.spawns && (manifest.spawns[q.get("spawn")] || manifest.spawns.start)) || grid.start;
    startState = { x: spawn.x, z: spawn.z, yaw: Math.atan2(-spawn.forwardX, -spawn.forwardZ), pitch: window.innerHeight > window.innerWidth ? -0.25 : -0.12 };
    resetToDoor();
    if (!res[1]) return buildSparkFiles(manifest.spark);
    step("view", "active"); progress(1, "Preparing the view");
    return unpackSplat(res[1], manifest.splat).then(function (raw) {
      return new Promise(function (r) { setTimeout(function () { buildSplats(raw); r(); }, 30); });
    });
  }).then(function () {
    return manifest.mesh ? fetchBuf(ASSETS + manifest.mesh) : null;
  }).then(function (mb) {
    if (mb) buildMesh(mb); else { document.querySelector('[data-mode="mesh"]').hidden = true; document.getElementById("viewField").hidden = true; }
    buildGridOverlay();
    buildMinimap();
    var detail = parseFloat(q.get("detail") || "0");
    if (detail > 0 && detail <= 1) setScale(detail);
    startPois();
    applyMode(); step("view", "done"); progress(1, "Ready");
    var loading = document.getElementById("loading");
    loading.classList.add("leaving"); setTimeout(function () { loading.hidden = true; }, 400);
    document.body.classList.add("arrived");
    window.__ready = true;
    startReveal(function () { if (!guideSeen() && q.get("guide") !== "0") openGuide(); });
    scheduleAutoTune();
    setTimeout(prepareLinkedRooms, 300);
    requestAnimationFrame(tick);
  }).catch(function (e) { fail(String(e && e.message || e)); });
})();

(function () {
  var fs = document.getElementById("fsBtn");
  if (!fs) return;
  fs.addEventListener("click", function () {
    var el = document.documentElement;
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    if (el.requestFullscreen) el.requestFullscreen();
  });
})();
