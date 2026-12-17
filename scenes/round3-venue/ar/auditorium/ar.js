(function (root) {
  function angle(x, z) { return Math.atan2(z, x); }
  function rotate(x, z, a) { var c = Math.cos(a), s = Math.sin(a); return { x: x * c - z * s, z: x * s + z * c }; }

  function fromSticker(sticker, front, phoneSticker, phoneEye) {
    var a = angle(phoneEye.x - phoneSticker.x, phoneEye.z - phoneSticker.z) - angle(front.x - sticker.x, front.z - sticker.z), r = rotate(sticker.x, sticker.z, a);
    return { s: 1, a: a, tx: phoneSticker.x - r.x, tz: phoneSticker.z - r.z };
  }

  function stickerSpot(corners, w, h, fx, fy, side) {
    var u = 0, v = 0, px = 0;
    corners.forEach(function (c, i) { var n = corners[(i + 1) % 4]; u += c.x / 4; v += c.y / 4; px += Math.hypot(n.x - c.x, n.y - c.y) / 4; });
    var depth = (fx + fy) / 2 * side / px;
    return { x: (u - w / 2) / fx * depth, y: -(v - h / 2) / fy * depth, z: -depth };
  }

  function roomOf(href) { return href.split("?")[0].split("/").filter(function (part) { return part && part !== ".."; })[0]; }

  function awayPlaces(door, pois) {
    var room = roomOf(door.href), title = room.charAt(0).toUpperCase() + room.slice(1);
    return pois.filter(function (p) { return p.stand; }).map(function (p) {
      return { id: room + ":" + p.id, realId: p.id, room: room, door: door.label, name: p.name + " (" + title + ")", x: door.x, z: door.z, stand: { x: door.x, z: door.z } };
    });
  }

  function roomUrl(room, search, target) {
    var params = new URLSearchParams(search);
    if (target && target.room === room) params.set("to", target.realId); else params.delete("to");
    var text = params.toString();
    return "../" + room + "/" + (text ? "?" + text : "");
  }

  function toPhone(t, x, z) { var r = rotate(x * t.s, z * t.s, t.a); return { x: r.x + t.tx, z: r.z + t.tz }; }
  function toMap(t, x, z) { var r = rotate(x - t.tx, z - t.tz, -t.a); return { x: r.x / t.s, z: r.z / t.s }; }

  function wrap(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }

  function fromFix(mapCam, phoneCam, s) {
    var sin = 0, cos = 0;
    for (var i = 0; i < 3; i++) { var m = mapCam.axes[i], p = phoneCam.axes[i]; sin += m[0] * p[1] - m[1] * p[0]; cos += m[0] * p[0] + m[1] * p[1]; }
    var a = Math.atan2(sin, cos), r = rotate(mapCam.x * s, mapCam.z * s, a);
    return { s: s, a: a, tx: phoneCam.x - r.x, tz: phoneCam.z - r.z };
  }

  function scaleFrom(fixes) {
    var ratios = [];
    for (var i = 0; i < fixes.length; i++) for (var j = i + 1; j < fixes.length; j++) {
      var d = Math.hypot(fixes[i].map.x - fixes[j].map.x, fixes[i].map.z - fixes[j].map.z);
      if (d >= 1) ratios.push(Math.hypot(fixes[i].phone.x - fixes[j].phone.x, fixes[i].phone.z - fixes[j].phone.z) / d);
    }
    ratios.sort(function (a, b) { return a - b; });
    var s = ratios.length ? ratios[ratios.length >> 1] : 1;
    return s > 0.6 && s < 1.7 ? s : 1;
  }

  function judge(believed, fix, doubt) {
    if (Math.hypot(believed.x - fix.x, believed.z - fix.z) <= 1.5) return "agrees";
    return doubt && Math.hypot(doubt.x - fix.x, doubt.z - fix.z) < 1 ? "moved" : "doubt";
  }

  var api = { judge: judge, fromSticker: fromSticker, stickerSpot: stickerSpot, toPhone: toPhone, toMap: toMap, roundedRoute: roundedRoute, fromFix: fromFix, scaleFrom: scaleFrom, awayPlaces: awayPlaces, roomUrl: roomUrl };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  var ASSETS = "assets/", QR_SIDE = 0.07, q = new URLSearchParams(location.search);
  var $ = function (id) { return document.getElementById(id); };
  var fromSel = $("from"), toSel = $("to"), goSel = $("go"), plan = $("plan"), arEl = $("ar");
  var planCanvas = $("planMap"), liveCanvas = $("liveMap"), live = liveCanvas.getContext("2d");
  var grid = null, nav = null, places = [], away = [], floor = null, arOk = false;
  var from = null, target = null, preview = null;
  var session = null, renderer = null, arScene = null, arCam = null, align = null, me = null, heading = 0, route = null;
  var guide = null, guidePath = null, guideStep = null, yaw = 0, pin = null, lastRoute = 0, lastScan = 0, busy = false, guess = null, camMode = null, detector = null, binding = null, fb = null;
  var ROOM = location.pathname.split("/").filter(Boolean).pop(), elsewhere = 0;
  $("sceneName").textContent = { "hallway-4k": "Hallway and bedroom", researchpark: "Research park", lobby: "3rd floor lobby", auditorium: "Auditorium" }[ROOM] || $("sceneName").textContent;
  var routing = null, vps = q.get("vps"), fixes = [], doubt = null, misses = 0, asking = false, lastAsk = 0, shot = null;
  if (vps === null) vps = localStorage.getItem("nammaVps") || ""; else localStorage.setItem("nammaVps", vps);
  var VPS_OK = /^https:\/\/[\w.-]+$|^http:\/\/localhost:\d+$/;
  if (!VPS_OK.test(vps)) vps = "";

  function byId(id) { return places.concat(away).filter(function (p) { return p.id === id; })[0]; }
  function gap(p) { return Math.hypot(p.x - p.stand.x, p.z - p.stand.z); }
  function metres(m) { return m.toFixed(1) + " m"; }

  function parseGrid(json) {
    var cols = json.cols, rows = json.rows, blocked = new Uint8Array(cols * rows), occupied = new Uint8Array(cols * rows);
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
      blocked[r * cols + c] = json.blocked[r].charCodeAt(c) === 49 ? 1 : 0;
      occupied[r * cols + c] = json.occupied[r].charCodeAt(c) === 49 ? 1 : 0;
    }
    return { cell: json.cell, ox: json.originX, oz: json.originZ, cols: cols, rows: rows, blocked: blocked, occupied: occupied, floorY: json.floorY, start: json.start };
  }

  function getJson(name) { return fetch(ASSETS + name).then(function (r) { if (!r.ok) throw new Error(name + " " + r.status); return r.json(); }); }

  function fill(sel, prompt, list, value) {
    sel.innerHTML = "";
    var first = document.createElement("option"); first.value = ""; first.textContent = prompt; sel.appendChild(first);
    list.forEach(function (p) { var o = document.createElement("option"); o.value = p.id; o.textContent = p.name; sel.appendChild(o); });
    sel.value = value || "";
  }

  function routeBetween(a, b) { return nav.route(nav.toCell(a.x, a.z), nav.toCell(b.x, b.z)); }

  function updatePlan() {
    from = byId(fromSel.value) || null; target = byId(toSel.value) || null;
    preview = from && target && from.id !== target.id ? routeBetween(from.stand, target.stand) : null;
    $("planDist").textContent = preview ? metres(preview.metres) : "";
    if (!vps) $("stickerName").textContent = from ? "QR sticker on the " + from.name : "QR sticker where you stand";
    $("planTitle").textContent = from ? (target ? from.name + " to " + target.name : "You are at the " + from.name) : vps ? "Where do you want to go?" : "Where are you?";
    $("startBtn").disabled = !(arOk && target && (vps || from) && from !== target);
    drawPlan();
  }

  function drawPin(ctx, x, y, color, label, s) {
    ctx.beginPath(); ctx.arc(x, y, 9 * s, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    ctx.lineWidth = 3 * s; ctx.strokeStyle = "#111318"; ctx.stroke();
    if (!label) return;
    ctx.font = "600 " + 13 * s + "px DM Sans, system-ui, sans-serif";
    var w = ctx.measureText(label).width + 16 * s, bx = x - w / 2, by = y - 40 * s;
    ctx.fillStyle = "#111318"; ctx.beginPath(); ctx.roundRect(bx, by, w, 24 * s, 6 * s); ctx.fill();
    ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(label, x, by + 12 * s);
  }

  function drawPath(ctx, pts, toPx, width) {
    ctx.beginPath();
    roundedRoute(pts,grid,nav).forEach(function (p, i) { var s = toPx(p.x, p.z); if (i) ctx.lineTo(s.x, s.y); else ctx.moveTo(s.x, s.y); });
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.lineWidth = width + 4; ctx.strokeStyle = "#111318"; ctx.stroke();
    ctx.lineWidth = width; ctx.strokeStyle = "#47dcff"; ctx.stroke();
  }

  function drawOutline(ctx, toPx, width) {
    var g = grid, open = function (c, r) { return c >= 0 && r >= 0 && c < g.cols && r < g.rows && !g.blocked[r * g.cols + c]; };
    var edge = function (x0, z0, x1, z1) { var a = toPx(x0, z0), b = toPx(x1, z1); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); };
    ctx.beginPath();
    for (var r = 0; r < g.rows; r++) for (var c = 0; c < g.cols; c++) {
      if (!open(c, r)) continue;
      var x0 = g.ox + c * g.cell, z0 = g.oz + r * g.cell, x1 = x0 + g.cell, z1 = z0 + g.cell;
      if (!open(c, r - 1)) edge(x0, z0, x1, z0);
      if (!open(c, r + 1)) edge(x0, z1, x1, z1);
      if (!open(c - 1, r)) edge(x0, z0, x0, z1);
      if (!open(c + 1, r)) edge(x1, z0, x1, z1);
    }
    ctx.lineCap = "round"; ctx.lineWidth = width; ctx.strokeStyle = "rgba(255, 255, 255, 0.9)"; ctx.stroke();
  }

  function makeFloor() {
    var g = grid, px = 16, m = px / g.cell, c = document.createElement("canvas"), ctx = c.getContext("2d");
    var toPx = function (x, z) { return { x: (x - g.ox) * m, y: (z - g.oz) * m }; };
    c.width = g.cols * px; c.height = g.rows * px;
    for (var r = 0; r < g.rows; r++) for (var col = 0; col < g.cols; col++) {
      if (g.blocked[r * g.cols + col]) continue;
      ctx.fillStyle = "#2F3644"; ctx.fillRect(col * px, r * px, px, px);
    }
    ctx.globalCompositeOperation = "source-atop";
    ctx.beginPath();
    for (var x = Math.ceil(g.ox); x < g.ox + g.cols * g.cell; x++) { ctx.moveTo(toPx(x, 0).x, 0); ctx.lineTo(toPx(x, 0).x, c.height); }
    for (var z = Math.ceil(g.oz); z < g.oz + g.rows * g.cell; z++) { ctx.moveTo(0, toPx(0, z).y); ctx.lineTo(c.width, toPx(0, z).y); }
    ctx.lineWidth = 2; ctx.strokeStyle = "rgba(255, 255, 255, 0.3)"; ctx.stroke();
    ctx.globalCompositeOperation = "source-over";
    drawOutline(ctx, toPx, 4);
    return c;
  }

  function drawFloor(ctx, toPx, k, c, reach) {
    ctx.beginPath();
    for (var i = Math.floor(-reach); i <= reach; i++) {
      var a = toPx(Math.round(c.x) + i, c.z - reach), b = toPx(Math.round(c.x) + i, c.z + reach), d = toPx(c.x - reach, Math.round(c.z) + i), e = toPx(c.x + reach, Math.round(c.z) + i);
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.moveTo(d.x, d.y); ctx.lineTo(e.x, e.y);
    }
    ctx.lineWidth = 1; ctx.strokeStyle = "rgba(255, 255, 255, 0.08)"; ctx.stroke();
    var o = toPx(grid.ox, grid.oz);
    ctx.drawImage(floor, o.x, o.y, grid.cols * grid.cell * k, grid.rows * grid.cell * k);
  }

  function drawScale(ctx, x, y, k, s) {
    ctx.beginPath(); ctx.moveTo(x, y - 5 * s); ctx.lineTo(x, y); ctx.lineTo(x + k, y); ctx.lineTo(x + k, y - 5 * s);
    ctx.lineWidth = 2 * s; ctx.strokeStyle = "#E5E7EB"; ctx.lineCap = "butt"; ctx.lineJoin = "miter"; ctx.stroke();
    ctx.font = "600 " + 12 * s + "px DM Sans, system-ui, sans-serif"; ctx.fillStyle = "#E5E7EB"; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
    ctx.fillText("1 m", x + k / 2, y - 4 * s);
  }

  function house() {
    var b = { x0: 1e9, z0: 1e9, x1: -1e9, z1: -1e9 };
    for (var r = 0; r < grid.rows; r++) for (var c = 0; c < grid.cols; c++) {
      if (grid.blocked[r * grid.cols + c]) continue;
      var x = grid.ox + c * grid.cell, z = grid.oz + r * grid.cell;
      b.x0 = Math.min(b.x0, x - 0.4); b.z0 = Math.min(b.z0, z - 0.4); b.x1 = Math.max(b.x1, x + 0.5); b.z1 = Math.max(b.z1, z + 0.5);
    }
    return b;
  }

  function drawPlan() {
    if (!floor) return;
    var dpr = window.devicePixelRatio || 1, W = planCanvas.clientWidth * dpr, H = planCanvas.clientHeight * dpr;
    planCanvas.width = W; planCanvas.height = H;
    var ctx = planCanvas.getContext("2d"), b = house(), mw = b.x1 - b.x0, mh = b.z1 - b.z0, pad = 16 * dpr;
    var k = Math.min((W - pad * 2) / mw, (H - pad * 2) / mh), ox = (W - mw * k) / 2, oy = (H - mh * k) / 2;
    var toPx = function (x, z) { return { x: ox + (x - b.x0) * k, y: oy + (z - b.z0) * k }; };
    drawFloor(ctx, toPx, k, { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 }, Math.max(W, H) / k);
    drawScale(ctx, pad, H - pad, k, dpr);
    planCanvas.toPx = toPx;
    places.forEach(function (p) { if (p !== from && p !== target) { var s = toPx(p.x, p.z); ctx.beginPath(); ctx.arc(s.x, s.y, 5 * dpr, 0, Math.PI * 2); ctx.fillStyle = "rgba(229, 231, 235, 0.85)"; ctx.fill(); } });
    if (preview) drawPath(ctx, preview.points, toPx, 5 * dpr);
    if (target) { var t = toPx(target.stand.x, target.stand.z); drawPin(ctx, t.x, t.y, "#F59E0B", target.name, dpr); }
    if (from) { var f = toPx(from.stand.x, from.stand.z); drawPin(ctx, f.x, f.y, "#38BDF8", "You are here", dpr); }
  }

  planCanvas.addEventListener("click", function (e) {
    if (!planCanvas.toPx) return;
    var dpr = window.devicePixelRatio || 1, r = planCanvas.getBoundingClientRect(), x = (e.clientX - r.left) * dpr, y = (e.clientY - r.top) * dpr;
    var best = null, bestD = 36 * dpr;
    places.forEach(function (p) { var s = planCanvas.toPx(p.x, p.z), d = Math.hypot(s.x - x, s.y - y); if (d < bestD && p !== from) { best = p; bestD = d; } });
    if (best) { toSel.value = best.id; updatePlan(); }
  });

  function setStatus(text, ok) { $("status").hidden = false; $("statusText").textContent = text; $("status").classList.toggle("ok", !!ok); }

  function findMode() {
    $("arDist").textContent = "";
    $("frame").classList.remove("found"); $("walkRow").hidden = true;
    if (vps && !from) {
      $("arStep").textContent = "Step 2 of 3 · Look around";
      $("arWhat").textContent = "Finding where you are";
      $("frame").hidden = true; $("lockBtn").hidden = true;
      setStatus("Finding where you are…");
      $("help").textContent = "Hold the phone upright and turn slowly. Point it at furniture and walls, not the floor.";
      return;
    }
    $("arStep").textContent = "Step 2 of 3 · Find the sticker";
    $("arWhat").textContent = from.name + " sticker";
    $("frame").hidden = false;
    if (camMode === false) {
      $("frameText").textContent = "Point this square at the sticker";
      setStatus("Your phone cannot read stickers inside AR");
      $("help").textContent = "Stand " + metres(gap(from)) + " straight in front of the " + from.name + " sticker, fit it in the square, then tap Lock here.";
      $("lockBtn").hidden = false;
      return;
    }
    $("frameText").textContent = "Point this square at the sticker";
    setStatus("Looking for the sticker on the " + from.name + "…");
    $("help").textContent = "Stand straight in front of it, about 1 m away. Hold the phone upright, like taking a photo.";
    $("lockBtn").hidden = true;
  }

  function walkMode() {
    $("frame").hidden = true; $("lockBtn").hidden = true; $("walkRow").hidden = false;
    $("arStep").textContent = "Step 3 of 3 · Walk";
    fill(goSel, "Choose where to go", places.concat(away), target && target.id);
    lastRoute = 0;
  }

  function lockWith(t, said) {
    align = t; guess = null; me = toMap(align, eye().x, eye().z);
    setStatus(said, true);
    walkMode();
  }

  function onFix(fix, at) {
    asking = false;
    if (!session) return;
    if (!fix.ok) { misses++; if (!align && !from) setStatus(misses < 3 ? "Finding where you are… keep turning slowly" : "Raise the phone and point it at furniture or walls"); return; }
    misses = 0;
    if (fix.room && fix.room !== ROOM && /^(lobby|auditorium)$/.test(ROOM)) {
      if (++elsewhere >= 2) { setStatus("You are in the " + fix.room + ". Opening its AR page…"); location.replace(roomUrl(fix.room, location.search, target)); }
      return;
    }
    elsewhere = 0;
    var e = at.elements, phone = { x: e[12], z: e[14], axes: [[e[0], e[2]], [e[4], e[6]], [e[8], e[10]]] };
    if (align) {
      var verdict = judge(toMap(align, phone.x, phone.z), fix, doubt);
      if (verdict === "doubt") { doubt = fix; return; }
      if (verdict === "moved") fixes = [];
    }
    doubt = null;
    fixes.push({ map: fix, phone: phone });
    if (fixes.length > 12) fixes.shift();
    var t = fromFix(fix, phone, scaleFrom(fixes));
    if (align) align = t; else lockWith(t, "Found you from the camera view");
  }

  function ask(img, at, w, h, P) {
    asking = true;
    shot = shot || document.createElement("canvas");
    shot.width = w; shot.height = h; shot.getContext("2d").putImageData(img, 0, 0);
    shot.toBlob(function (blob) {
      fetch(vps + "/locate?fx=" + P[0] * w / 2 + "&fy=" + P[5] * h / 2 + "&cx=" + (1 - P[8]) * w / 2 + "&cy=" + (1 + P[9]) * h / 2, { method: "POST", body: blob })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (fix) { onFix(fix, at); }, function () { asking = false; if (!align && !from) setStatus("Cannot reach the laptop that finds your position"); });
    }, "image/jpeg", 0.8);
  }

  function eye() { var e = arCam.matrixWorld.elements; return { x: e[12], z: e[14] }; }

  function onCodes(codes, pose, w, h, fx, fy) {
    busy = false;
    if (align) return;
    var hit = null;
    codes.forEach(function (c) { var m = /[?&]at=([\w-]+)/.exec(c.rawValue || ""); if (m && byId(m[1])) hit = { code: c, place: byId(m[1]) }; });
    if (!hit) { $("frame").classList.remove("found"); if (codes.length) setStatus("That QR code is not a NammaSpace sticker"); return; }
    if (hit.place !== from) { from = hit.place; $("arWhat").textContent = from.name + " sticker"; }
    var c = stickerSpot(hit.code.cornerPoints, w, h, fx, fy, QR_SIDE), v = new window.THREE.Vector3(c.x, c.y, c.z).applyMatrix4(pose);
    var e = pose.elements, eyeAt = { x: e[12], z: e[14] }, dist = Math.hypot(v.x - eyeAt.x, v.z - eyeAt.z);
    $("frame").classList.add("found");
    if (dist < 0.25) { setStatus("Too close. Step back a little."); guess = null; return; }
    if (dist > 3) { setStatus("Too far. Walk closer to the sticker."); guess = null; return; }
    var t = fromSticker(from, from.stand, v, eyeAt);
    if (guess && Math.abs(Math.atan2(Math.sin(t.a - guess.a), Math.cos(t.a - guess.a))) < 0.09 && Math.hypot(t.tx - guess.tx, t.tz - guess.tz) < 0.15) {
      lockWith(t, "Locked on the " + from.name + " sticker (" + metres(dist) + " away)");
      return;
    }
    guess = t;
    setStatus("Found the " + from.name + " sticker. Hold still…", true);
  }

  function scan(xrFrame) {
    var now = performance.now(), wantCode = !align && !busy && now - lastScan >= 300, wantFix = vps && !asking && now - lastAsk >= (align ? 2000 : 700);
    if (camMode === false || !(wantCode || wantFix)) return;
    var pose = xrFrame.getViewerPose(renderer.xr.getReferenceSpace()), view = pose && pose.views[0];
    if (!view) return;
    if (!view.camera || !(detector || vps)) { if (camMode === null) { camMode = false; if (from) findMode(); else setStatus("This phone does not share its camera with the page"); } return; }
    camMode = true;
    var gl = renderer.getContext(), w = view.camera.width, h = view.camera.height, P = view.projectionMatrix;
    binding = binding || new XRWebGLBinding(session, gl);
    var tex = binding.getCameraImage(view.camera), prev = gl.getParameter(gl.FRAMEBUFFER_BINDING), buf = new Uint8Array(w * h * 4);
    fb = fb || gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prev);
    var img = new ImageData(w, h);
    for (var y = 0; y < h; y++) img.data.set(buf.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    var at = arCam.matrixWorld.clone();
    if (wantFix) { lastAsk = now; ask(img, at, w, h, P); }
    if (!wantCode || !detector) return;
    busy = true; lastScan = now;
    detector.detect(img).then(function (codes) { onCodes(codes, at, w, h, P[0] * w / 2, P[5] * h / 2); }, function () { busy = false; });
  }

  function roundedRoute(points, grid, nav) {
    if (points.length < 3) return points;
    var out = [points[0]];
    function mix(a,b,t) { return {x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t}; }
    function clear(a,b) {
      return nav.lineClear((a.x-grid.ox)/grid.cell,(a.z-grid.oz)/grid.cell,
                           (b.x-grid.ox)/grid.cell,(b.z-grid.oz)/grid.cell);
    }
    for (var i=1; i<points.length-1; i++) {
      var a=points[i-1], b=points[i], c=points[i+1];
      var left=Math.hypot(a.x-b.x,a.z-b.z), right=Math.hypot(c.x-b.x,c.z-b.z);
      var radius=Math.min(.48,.42*left,.42*right), arc=null;
      for (;radius>.018;radius*=.5) {
        var start=mix(b,a,radius/left), end=mix(b,c,radius/right);
        arc=[start];
        for (var j=1;j<=8;j++) {
          var t=j/8, v=mix(mix(start,b,t),mix(b,end,t),t);
          if (!clear(arc[j-1],v)) { arc=null; break; }
          arc.push(v);
        }
        if (arc) break;
      }
      if (arc) out.push.apply(out,arc); else out.push(b);
    }
    out.push(points[points.length-1]);
    return out;
  }

  function hideRoute() {
    if (guide) guide.hide();
    if (pin) pin.visible = false;
    route = guidePath = null;
  }

  function updateHeading() {
    var e = arCam.matrixWorld.elements;
    var f = rotate(-e[8] + e[4], -e[10] + e[6], -align.a);
    me = toMap(align, e[12], e[14]);
    if (Math.hypot(f.x, f.z) > 0.2) { heading = Math.atan2(f.z, f.x); yaw = Math.atan2(-f.x, -f.z); }
  }

  function walkStep() {
    var e = arCam.matrixWorld.elements;
    me = toMap(align, e[12], e[14]);
    if ((doubt || misses >= 3) && !from) {
      hideRoute(); $("arDist").textContent = "";
      setStatus("Checking your position");
      $("help").textContent = "Point the camera at furniture or walls and turn slowly.";
      return;
    }
    if (!target) { hideRoute(); $("arWhat").textContent = "Choose a place"; $("arDist").textContent = ""; setStatus("Locked. Choose where to go below.", true); $("help").textContent = ""; return; }
    $("arWhat").textContent = "To the " + target.name;
    var dest = target.stand;
    if (Math.hypot(dest.x - me.x, dest.z - me.z) < (target.room ? 1 : 0.4)) {
      hideRoute(); $("arDist").textContent = "";
      if (target.room) { setStatus(target.door, true); $("help").textContent = "Keep the camera on. The " + target.room + " page opens once it sees the " + target.room + "."; return; }
      var off = Math.atan2(target.z - me.z, target.x - me.x) - heading;
      if (Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) > 0.45) { setStatus("Turn to face the " + target.name); $("help").textContent = "Stand still and turn until the " + target.name + " is straight ahead."; return; }
      setStatus("You have arrived at the " + target.name, true); $("help").textContent = "Choose another place below to keep going.";
      return;
    }
    route = routeBetween(me, dest);
    if (!route) {
      hideRoute(); $("arDist").textContent = "";
      setStatus("You are off the map"); $("help").textContent = "Walk back onto open floor. Tap Scan again to reset your position.";
      return;
    }
    $("arDist").textContent = metres(route.metres);
    guideStep = window.NammaGuide.stepText(window.NammaNav.directions(route.points, places, target.name), route.metres);
    guidePath = { points: roundedRoute(route.points, grid, nav) };
    $("status").hidden = true;
    $("help").textContent = "";
  }

  function drawLive() {
    var S = liveCanvas.width, R = 2.6, k = S / 2 / R, c = align ? me : (from || target).stand, turn = align ? -Math.PI / 2 - heading : 0;
    live.save();
    live.clearRect(0, 0, S, S);
    live.beginPath(); live.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); live.clip();
    live.fillStyle = "rgba(17, 19, 24, 0.45)"; live.fillRect(0, 0, S, S);
    live.translate(S / 2, S / 2); live.rotate(turn);
    var toPx = function (x, z) { return { x: (x - c.x) * k, y: (z - c.z) * k }; };
    drawFloor(live, toPx, k, c, R * 1.5);
    if (route) drawPath(live, route.points, toPx, 8);
    if (target) { var t = toPx(target.stand.x, target.stand.z); live.beginPath(); live.arc(t.x, t.y, 11, 0, Math.PI * 2); live.fillStyle = "#F59E0B"; live.fill(); }
    if (!align && from) { var s = toPx(from.x, from.z); live.beginPath(); live.arc(s.x, s.y, 11, 0, Math.PI * 2); live.fillStyle = "#38BDF8"; live.fill(); }
    live.restore();
    drawScale(live, S / 2 - k / 2, S - 26, k, 2);
    if (!align) return;
    live.beginPath(); live.moveTo(S / 2, S / 2 - 22); live.lineTo(S / 2 + 15, S / 2 + 16); live.lineTo(S / 2, S / 2 + 8); live.lineTo(S / 2 - 15, S / 2 + 16); live.closePath();
    live.fillStyle = "#F97316"; live.fill(); live.lineWidth = 4; live.strokeStyle = "#FFFFFF"; live.stroke();
  }

  function frame(time, xrFrame) {
    var pose = xrFrame.getViewerPose(renderer.xr.getReferenceSpace());
    if (align && (!pose || pose.emulatedPosition)) {
      hideRoute();
      lastRoute = 0;
      $("arDist").textContent = "";
      setStatus("Tracking paused");
      $("help").textContent = "Raise the phone and point it at the room.";
      return;
    }
    renderer.render(arScene, arCam);
    if (!align) { scan(xrFrame); if (performance.now() - lastRoute > 250) { lastRoute = performance.now(); drawLive(); } return; }
    scan(xrFrame);
    updateHeading();
    if (performance.now() - lastRoute >= 250 || !lastRoute) {
      lastRoute = performance.now();
      walkStep(); drawLive();
    }
    if (guidePath) {
      guide.element.style.setProperty("--guide-top", (document.querySelector("#ar .bar").getBoundingClientRect().bottom + 12) + "px");
      guide.update(guidePath, { x: me.x, z: me.z, yaw: yaw }, guideStep, time, toFloor);
    }
  }

  function toFloor(x, z) { var p = toPhone(align, x, z); return { x: p.x, y: 0, z: p.z }; }

  function startAr() {
    var THREE = window.THREE;
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setPixelRatio(window.devicePixelRatio); renderer.setSize(window.innerWidth, window.innerHeight);
      renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType("local-floor");
      renderer.domElement.style.display = "none"; document.body.appendChild(renderer.domElement);
      arScene = new THREE.Scene(); arCam = new THREE.PerspectiveCamera();
      guide = window.NammaGuide.create({ THREE: THREE, scene: arScene, parent: arEl, width: 0.17, style: q.get("route") || "chevrons", reduceMotion: window.matchMedia("(prefers-reduced-motion: reduce)") });
      pin = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 16), new THREE.MeshBasicMaterial({ color: 0xF59E0B })); pin.rotation.x = Math.PI; pin.visible = false; arScene.add(pin);
    }
    align = null; guess = null; busy = false; camMode = null; fixes = []; doubt = null; misses = 0; asking = false;
    navigator.xr.requestSession("immersive-ar", { requiredFeatures: ["local-floor"], optionalFeatures: ["dom-overlay", "camera-access"], domOverlay: { root: arEl } }).then(function (s) {
      session = s; binding = null; fb = null;
      plan.hidden = true; arEl.hidden = false;
      arEl.classList.add("toast"); setTimeout(function () { arEl.classList.remove("toast"); }, 5000);
      findMode();
      s.addEventListener("end", endAr);
      return renderer.xr.setSession(s).then(function () { renderer.setAnimationLoop(frame); });
    }).catch(function (e) { $("planNote").hidden = false; $("planNote").textContent = "AR could not start: " + (e && e.message || e); });
  }

  function endAr() { renderer.setAnimationLoop(null); session = null; arEl.hidden = true; plan.hidden = false; hideRoute(); updatePlan(); }

  $("lockBtn").addEventListener("click", function () {
    var e = arCam.matrixWorld.elements, f = { x: -e[8], z: -e[10] }, n = Math.hypot(f.x, f.z), at = { x: e[12], z: e[14] };
    if (n < 0.5) { setStatus("Hold the phone upright and point it at the sticker"); return; }
    lockWith(fromSticker(from, from.stand, { x: at.x + f.x / n * gap(from), z: at.z + f.z / n * gap(from) }, at), "Locked on the " + from.name + " sticker");
  });
  $("rescanBtn").addEventListener("click", function () { align = null; guess = doubt = null; misses = 0; fixes = []; hideRoute(); findMode(); });
  goSel.addEventListener("change", function () { target = byId(goSel.value) || null; hideRoute(); lastRoute = 0; });
  $("exitBtn").addEventListener("click", function () { if (session) session.end(); });
  $("startBtn").addEventListener("click", startAr);
  fromSel.addEventListener("change", updatePlan);
  toSel.addEventListener("change", updatePlan);
  window.addEventListener("resize", drawPlan);

  if ("BarcodeDetector" in window) {
    window.BarcodeDetector.getSupportedFormats().then(function (f) { if (f.indexOf("qr_code") >= 0) detector = new window.BarcodeDetector({ formats: ["qr_code"] }); }).catch(function () {});
  }

  var xrCheck = navigator.xr ? navigator.xr.isSessionSupported("immersive-ar").catch(function () { return false; }) : Promise.resolve(false);
  getJson("manifest.json").then(function (m) {
    if (q.get("vps") === null && VPS_OK.test(m.vps || "")) vps = m.vps;
    routing = m.routing || null;
    var doors = (m.doors || []).map(function (door) {
      return fetch("../" + roomOf(door.href) + "/" + ASSETS + "pois.json")
        .then(function (r) { return r.ok ? r.json() : { pois: [] }; }, function () { return { pois: [] }; })
        .then(function (other) { return awayPlaces(door, other.pois || []); });
    });
    return Promise.all([getJson(m.grid), getJson(m.pois || "pois.json"), xrCheck, Promise.all(doors)]);
  }).then(function (res) {
    grid = parseGrid(res[0]); nav = window.NammaNav.createNavigator(grid, routing); floor = makeFloor();
    places = (res[1].pois || []).filter(function (p) { return p.stand; });
    away = [].concat.apply([], res[3]);
    arOk = !!res[2];
    var at = byId(q.get("at")), wanted = byId(q.get("to"));
    fill(fromSel, "Choose the place you are at", places, at && at.id);
    fill(toSel, "Choose a place", places.concat(away), wanted && wanted.id);
    $("fromRow").hidden = !!at || !!vps;
    if (vps) { $("step2").innerHTML = "<b>Look around slowly.</b> The camera view is sent to " + vps.split("//")[1] + " to find where you are."; }
    if (!arOk) { $("planNote").hidden = false; $("planNote").textContent = "AR needs Chrome on an Android phone with Google Play Services for AR. You can still see the route on the map."; }
    updatePlan();
  }).catch(function (e) { $("planTitle").textContent = "Could not load the map: " + e.message; });
})(this);
