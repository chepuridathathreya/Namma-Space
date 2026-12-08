(function (root) {
  function angle(x, z) { return Math.atan2(z, x); }
  function rotate(x, z, a) { var c = Math.cos(a), s = Math.sin(a); return { x: x * c - z * s, z: x * s + z * c }; }

  function fromStart(start, mapForward, phone, phoneForward) {
    var a = angle(phoneForward.x, phoneForward.z) - angle(mapForward.x, mapForward.z), r = rotate(start.x, start.z, a);
    return { s: 1, a: a, tx: phone.x - r.x, tz: phone.z - r.z };
  }

  function fromTwoPoints(mapA, phoneA, mapB, phoneB) {
    var mx = mapB.x - mapA.x, mz = mapB.z - mapA.z, px = phoneB.x - phoneA.x, pz = phoneB.z - phoneA.z;
    var mapGap = Math.hypot(mx, mz), phoneGap = Math.hypot(px, pz);
    if (mapGap < 1 || phoneGap < 0.5) return null;
    var s = phoneGap / mapGap, a = angle(px, pz) - angle(mx, mz), r = rotate(mapA.x * s, mapA.z * s, a);
    return { s: s, a: a, tx: phoneA.x - r.x, tz: phoneA.z - r.z };
  }

  function toPhone(t, x, z) { var r = rotate(x * t.s, z * t.s, t.a); return { x: r.x + t.tx, z: r.z + t.tz }; }
  function toMap(t, x, z) { var r = rotate(x - t.tx, z - t.tz, -t.a); return { x: r.x / t.s, z: r.z / t.s }; }

  function along(points, from, step, max) {
    var out = [], path = [from].concat(points.slice(1)), carry = step;
    for (var i = 1; i < path.length && out.length < max; i++) {
      var ax = path[i - 1].x, az = path[i - 1].z, dx = path[i].x - ax, dz = path[i].z - az, len = Math.hypot(dx, dz);
      while (carry <= len && out.length < max) {
        out.push({ x: ax + dx * carry / len, z: az + dz * carry / len, dir: Math.atan2(dx, dz) });
        carry += step;
      }
      carry -= len;
    }
    return out;
  }

  var api = { fromStart: fromStart, fromTwoPoints: fromTwoPoints, toPhone: toPhone, toMap: toMap, along: along };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }
  root.NammaAr = api;

  var q = new URLSearchParams(location.search), btn = document.getElementById("arBtn"), ui = document.getElementById("ar");
  if (!btn || !ui || !navigator.xr) return;
  var msg = document.getElementById("arMsg"), lockSel = document.getElementById("arLockAt"), goSel = document.getElementById("arGo");
  var session = null, align = null, startPhone = null, target = null, arrows = [], pin = null, lastRoute = 0, arScene = null, arCam = null, nav = null;

  navigator.xr.isSessionSupported("immersive-ar").then(function (ok) {
    if (!ok) return;
    btn.hidden = false;
    if (q.get("ar") === "1") document.getElementById("arInvite").hidden = false;
  }).catch(function () {});

  function say(text) { msg.textContent = text; }
  function places() { var v = window.__v; return (v.pois() && v.pois().pois || []).filter(function (p) { return p.stand; }); }

  function fillPlaces() {
    var list = places();
    [lockSel, goSel].forEach(function (sel, k) {
      sel.innerHTML = "";
      var first = document.createElement("option"); first.value = ""; first.textContent = k ? "Choose where to go" : "Choose the place you are standing at"; sel.appendChild(first);
      list.forEach(function (p) { var o = document.createElement("option"); o.value = p.id; o.textContent = p.name; sel.appendChild(o); });
    });
  }

  function phonePose() {
    var THREE = window.THREE, e = arCam.matrixWorld.elements;
    return { x: e[12], y: e[13], z: e[14], fx: -e[8], fz: -e[10], ok: !arCam.matrixWorld.equals(new THREE.Matrix4()) };
  }

  function makeArrow() {
    var THREE = window.THREE, shape = new THREE.Shape();
    shape.moveTo(0, 0.16); shape.lineTo(0.14, -0.04); shape.lineTo(0.06, -0.04); shape.lineTo(0.06, -0.14); shape.lineTo(-0.06, -0.14); shape.lineTo(-0.06, -0.04); shape.lineTo(-0.14, -0.04); shape.closePath();
    var geo = new THREE.ShapeGeometry(shape); geo.rotateX(-Math.PI / 2); geo.rotateY(Math.PI);
    var mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x38BDF8, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    mesh.visible = false; arScene.add(mesh); return mesh;
  }

  function showRoute(me) {
    var dest = target.stand;
    var from = nav.toCell(me.x, me.z), to = nav.toCell(dest.x, dest.z), route = nav.route(from, to);
    var left = Math.hypot(dest.x - me.x, dest.z - me.z);
    if (left < 0.8) { arrows.forEach(function (m) { m.visible = false; }); say("You have arrived at " + target.name + "."); return; }
    if (!route) { say("No walkable route from here. Step back onto the open floor."); return; }
    var marks = along(route.points, me, 0.5, arrows.length);
    arrows.forEach(function (m, i) {
      var p = marks[i];
      m.visible = !!p;
      if (!p) return;
      var w = toPhone(align, p.x, p.z);
      m.position.set(w.x, 0.02, w.z); m.rotation.y = p.dir - align.a; m.scale.setScalar(Math.max(0.6, Math.min(1.6, align.s)));
    });
    var d = toPhone(align, dest.x, dest.z); pin.position.set(d.x, 0.6, d.z); pin.visible = true;
    say(target.name + ": " + (route.metres * align.s).toFixed(1) + " m to go. Follow the arrows.");
  }

  function frame() {
    var v = window.__v;
    v.renderer.render(arScene, arCam);
    if (!align || !target || performance.now() - lastRoute < 400) return;
    lastRoute = performance.now();
    var p = phonePose(); if (!p.ok) return;
    showRoute(toMap(align, p.x, p.z));
  }

  function start() {
    var v = window.__v, THREE = window.THREE;
    if (!window.__ready) { say("Still loading. Try again in a moment."); return; }
    nav = window.NammaNav.createNavigator(v.grid());
    fillPlaces();
    ui.hidden = false;
    navigator.xr.requestSession("immersive-ar", { requiredFeatures: ["local-floor"], optionalFeatures: ["dom-overlay"], domOverlay: { root: ui } }).then(function (s) {
      session = s;
      arScene = new THREE.Scene(); arCam = new THREE.PerspectiveCamera();
      arrows = []; for (var i = 0; i < 24; i++) arrows.push(makeArrow());
      pin = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 16), new THREE.MeshBasicMaterial({ color: 0xF59E0B })); pin.rotation.x = Math.PI; pin.visible = false; arScene.add(pin);
      v.renderer.xr.enabled = true; v.renderer.xr.setReferenceSpaceType("local-floor");
      v.renderer.setClearColor(0x000000, 0);
      document.body.classList.add("ar-on");
      align = null; startPhone = null; target = null;
      say("Stand on the start spot (the QR code), face along the hallway and tap \"I am at the start\".");
      s.addEventListener("end", stop);
      return v.renderer.xr.setSession(s).then(function () { v.renderer.setAnimationLoop(frame); });
    }).catch(function (e) { say("AR could not start: " + (e && e.message || e)); ui.hidden = false; });
  }

  function stop() {
    var v = window.__v;
    v.renderer.setAnimationLoop(null); v.renderer.xr.enabled = false; v.renderer.setClearColor(0x181A19, 1);
    ui.hidden = true; document.body.classList.remove("ar-on"); session = null; v.resume();
  }

  document.getElementById("arAtStart").addEventListener("click", function () {
    var p = phonePose(), g = window.__v.grid();
    if (!p.ok) { say("Tracking is not ready. Move the phone slowly and try again."); return; }
    startPhone = p;
    align = fromStart(g.start, { x: g.start.forwardX, z: g.start.forwardZ }, p, { x: p.fx, z: p.fz });
    say("Start set. Pick where to go, or walk to a place and lock there for better accuracy.");
  });

  document.getElementById("arLock").addEventListener("click", function () {
    var place = places().filter(function (p) { return p.id === lockSel.value; })[0], p = phonePose(), g = window.__v.grid();
    if (!startPhone) { say("First tap \"I am at the start\" while standing on the start spot."); return; }
    if (!place) { say("Choose the place you are standing at."); return; }
    var next = fromTwoPoints(g.start, startPhone, place.stand, p);
    if (!next) { say("Too close to the start. Walk at least 1 m further and lock again."); return; }
    align = next;
    say("Locked at " + place.name + ". The map scale was off by " + Math.round((align.s - 1) * 100) + "%. It is corrected now.");
  });

  goSel.addEventListener("change", function () {
    target = places().filter(function (p) { return p.id === goSel.value; })[0] || null;
    lastRoute = 0;
    if (target && !align) say("Tap \"I am at the start\" first.");
  });

  btn.addEventListener("click", start);
  document.getElementById("arInviteBtn").addEventListener("click", function () { document.getElementById("arInvite").hidden = true; start(); });
  document.getElementById("arExit").addEventListener("click", function () { if (session) session.end(); else stop(); });
})(this);
