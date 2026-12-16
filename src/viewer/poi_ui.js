(function () {
  const CATEGORY_COLORS = { furniture: "#5aa9ff", appliance: "#ff9f43", electrical: "#ffd43b", door: "#51cf66", window: "#66d9e8", room: "#b197fc" };
  const DEFAULT_COLOR = "#ced4da";
  const LABEL_RANGE = 35, NAME_RANGE = 20, AIM_RADIUS = 110, NEARBY_RANGE = 3;
  const ARRIVE_DISTANCE = 0.3, LOOK_AHEAD = 0.7, WALK_PITCH = -0.3, TURN_RATE = 3.2, FLY_SECONDS = 0.9, TURN_SECONDS = 0.5, REROUTE_SECONDS = 0.1;

  function colorOf(poi) { return CATEGORY_COLORS[poi.category] || DEFAULT_COLOR; }
  function ease(t) { return t * t * (3 - 2 * t); }
  function angleBetween(from, to) { return Math.atan2(Math.sin(to - from), Math.cos(to - from)); }
  function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
  function formatMetres(metres) { return Number.isFinite(metres) ? metres.toFixed(1) + " m" : "no route"; }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function start(viewer) {
    const THREE = window.THREE, camera = viewer.camera, addon = viewer.addon;
    let grid = null, nav = null, eyeY = 0, sightLayer = null, foreign = [];

    let pois = [], placed = [], index = null;
    let selected = null, aimed = null, route = null, walking = false, motion = null, rerouteClock = 0, clock = 0;
    let paletteOpen = false, results = [], cursor = 0, category = "", statusTimer = 0;
    const frameHooks = [], keyHooks = [];
    let previews = [], inspectPreview = null;

    function setPreviews(items, active, inspect) {
      previews.forEach(entry => entry.label.remove());
      inspectPreview = inspect;
      previews = items.map(({ poi, number }) => {
        const label = el("button", "poi-preview", String(number));
        label.type = "button";
        label.title = poi.name;
        label.setAttribute("aria-label", "Inspect " + poi.name);
        label.setAttribute("aria-pressed", String(poi === active));
        label.append(el("span", "", poi.name));
        label.onclick = () => inspect(poi);
        labels.appendChild(label);
        return { poi, label, active: poi === active };
      });
    }

    const labels = el("div", "poi-labels"), cross = el("div", "poi-cross");
    const status = el("div", "poi-status panel"), card = el("div", "poi-card panel");
    const palette = el("div", "poi-palette"), box = el("div", "poi-box panel");
    const input = el("input", "poi-input"), chips = el("div", "poi-chips"), list = el("div", "poi-results");
    viewer.canvas.insertAdjacentElement("afterend", labels);
    labels.insertAdjacentElement("afterend", cross);
    input.type = "search"; input.placeholder = "Search places, like bed"; input.setAttribute("aria-label", "Search places");
    list.setAttribute("role", "listbox");
    const searchRow = el("div", "poi-search-row"), closeSearch = el("button", "", "Close");
    closeSearch.type = "button"; closeSearch.addEventListener("click", function () { closePalette(); });
    searchRow.append(input, closeSearch);
    box.append(searchRow, chips, list, el("div", "poi-hint", "Up and Down to move, Enter to show the route, Esc to close"));
    palette.append(box); palette.hidden = true; status.hidden = true; card.hidden = true;
    document.body.append(palette);
    const dock = document.getElementById("dock"), action = document.getElementById("action");
    dock.prepend(status);
    action.prepend(card);

    const findButton = document.getElementById("findBtn");
    findButton.hidden = false;
    findButton.addEventListener("click", openPalette);

    const VOICE_KEY = "nammaspace.voice", SCRIPT = { hi: /[\u0900-\u097F]/, te: /[\u0C00-\u0C7F]/ };
    const ROOM_NAMES = { hi: [[/auditorium/i, "सभागार"], [/lobby/i, "तीसरी मंज़िल की लॉबी"]], te: [[/auditorium/i, "ఆడిటోరియం"], [/lobby/i, "మూడవ అంతస్తు లాబీ"]] };
    function the(name) { return /\d$/.test(name) ? name : "the " + name; }
    const PHRASES = {
      en: { walk: function (n) { return "Walking to " + the(n); }, arrive: function (n) { return "You have arrived at " + the(n); }, door: function (r) { return "Go through the door into " + the(r); },
        step: function (m, turn, mark) { return "Walk " + m + (m === 1 ? " metre" : " metres") + ", then " + turn + (mark ? " near " + the(mark) : ""); }, turns: {} },
      hi: { walk: function (n) { return n + " की ओर चल रहे हैं"; }, arrive: function (n) { return "आप " + n + " पहुँच गए हैं"; }, door: function (r) { return "दरवाज़े से " + r + " में जाइए"; },
        step: function (m, turn, mark) { return m + " मीटर चलिए, फिर " + (mark ? mark + " के पास " : "") + turn; },
        turns: { "turn left": "बाएँ मुड़िए", "turn right": "दाएँ मुड़िए", "bear left": "थोड़ा बाएँ चलिए", "bear right": "थोड़ा दाएँ चलिए", "turn around": "पीछे मुड़िए" } },
      te: { walk: function (n) { return n + " వైపు నడుస్తున్నాం"; }, arrive: function (n) { return "మీరు " + n + " చేరుకున్నారు"; }, door: function (r) { return "తలుపు గుండా " + r + " లోకి వెళ్ళండి"; },
        step: function (m, turn, mark) { return m + " మీటర్లు నడవండి, తర్వాత " + (mark ? mark + " దగ్గర " : "") + turn; },
        turns: { "turn left": "ఎడమకు తిరగండి", "turn right": "కుడికి తిరగండి", "bear left": "కొంచెం ఎడమకు వెళ్ళండి", "bear right": "కొంచెం కుడికి వెళ్ళండి", "turn around": "వెనక్కి తిరగండి" } }
    };
    let voiceLang = "en", voiceOn = false, voices = [], spokenStep = "", spokenAt = 0, missingTold = false;
    try { voiceLang = localStorage.getItem(VOICE_KEY) || "en"; } catch (error) { voiceLang = "en"; }
    if (!PHRASES[voiceLang]) voiceLang = "en";
    const ON_WORDS = { en: "Voice guidance on", hi: "आवाज़ मार्गदर्शन चालू", te: "వాయిస్ గైడెన్స్ ఆన్" };
    const voiceButton = document.getElementById("voiceBtn");
    if (window.speechSynthesis) { voices = speechSynthesis.getVoices(); speechSynthesis.addEventListener("voiceschanged", function () { voices = speechSynthesis.getVoices(); }); }
    function voiceScore(v) {
      const name = v.name || "", indian = /-in$/i.test(v.lang.replace("_", "-"));
      if (/natural|neural/i.test(name)) return indian ? 6 : 5;
      if (/online/i.test(name)) return indian ? 4 : 3;
      if (/google/i.test(name)) return indian ? 3 : 2;
      return indian ? 1 : 0;
    }
    function voiceFor(lang) {
      const all = voices.filter(function (v) { return v.lang.toLowerCase().replace("_", "-").startsWith(lang); });
      return all.sort(function (a, b) { return voiceScore(b) - voiceScore(a) || /female/i.test(b.name) - /female/i.test(a.name); })[0];
    }
    function speakLang() { return voiceLang !== "en" && !voiceFor(voiceLang) ? "en" : voiceLang; }
    function localName(poi, lang) {
      if (!poi || lang === "en") return poi ? poi.name : "";
      const own = (poi.aliases || []).find(function (alias) { return SCRIPT[lang].test(alias); });
      return own || poi.name;
    }
    function localRoom(title, lang) {
      const hit = (ROOM_NAMES[lang] || []).find(function (pair) { return pair[0].test(title); });
      return hit ? hit[1] : title;
    }
    function speak(build) {
      if (!voiceOn || !window.speechSynthesis) return;
      const lang = speakLang();
      if (lang !== voiceLang && !missingTold) { missingTold = true; say("No " + (voiceLang === "hi" ? "Hindi" : "Telugu") + " voice on this device, speaking English", 4); }
      const utterance = new SpeechSynthesisUtterance(build(PHRASES[lang], lang)), voice = voiceFor(lang);
      if (voice) utterance.voice = voice;
      utterance.lang = voice ? voice.lang : lang === "en" ? "en-IN" : lang + "-IN";
      utterance.rate = 0.95; utterance.pitch = 1;
      speechSynthesis.cancel(); speechSynthesis.speak(utterance);
    }
    function speakStep(step) {
      speak(function (phrase, lang) {
        const mark = step.landmark ? localName(pois.find(function (poi) { return poi.name === step.landmark; }) || { name: step.landmark }, lang) : null;
        return phrase.step(Math.max(1, Math.round(step.metres)), phrase.turns[step.turn] || step.turn, mark);
      });
    }
    function setVoice(lang) {
      voiceLang = lang; missingTold = false;
      try { localStorage.setItem(VOICE_KEY, lang); } catch (error) { }
      Array.prototype.forEach.call(document.querySelectorAll("#voice button"), function (button) { button.setAttribute("aria-pressed", String(button.dataset.voice === lang)); });
    }
    function setVoiceOn(on) {
      voiceOn = on && !!window.speechSynthesis;
      if (voiceButton) { voiceButton.setAttribute("aria-pressed", String(voiceOn)); voiceButton.title = voiceOn ? "Voice guidance on" : "Voice guidance off"; }
      if (!voiceOn) { if (window.speechSynthesis) speechSynthesis.cancel(); return; }
      speak(function (phrase, lang) { return ON_WORDS[lang]; });
    }
    if (voiceButton && window.speechSynthesis) {
      voiceButton.hidden = false;
      voiceButton.addEventListener("click", function () { setVoiceOn(!voiceOn); viewer.canvas.focus(); });
    }
    Array.prototype.forEach.call(document.querySelectorAll("#voice button"), function (button) { button.addEventListener("click", function () { setVoice(button.dataset.voice); }); });
    setVoice(voiceLang);

    function say(text, seconds) {
      status.textContent = text; status.hidden = false;
      clearTimeout(statusTimer);
      if (seconds) statusTimer = setTimeout(function () { status.hidden = true; }, seconds * 1000);
    }

    function cellPoint(x, z) { return { x: (x - grid.ox) / grid.cell, z: (z - grid.oz) / grid.cell }; }

    const SIGHT_BLOCK_HEIGHT = 1.2;
    function useGrid(next) {
      grid = next; nav = window.NammaNav.createNavigator(grid);
      const home = nav.toCell(grid.start.x, grid.start.z);
      nav.setHome(home.c, home.r);
      eyeY = grid.floorY + grid.eye;
      sightLayer = grid.heights ? grid.occupied.map(function (taken, i) { return taken && !(grid.heights[i] > 0 && grid.heights[i] < SIGHT_BLOCK_HEIGHT) ? 1 : 0; }) : grid.occupied;
      foreign = [];
    }
    useGrid(viewer.grid);
    function sightClear(pose, x, z) {
      const a = cellPoint(pose.x, pose.z), b = cellPoint(x, z);
      return nav.lineClear(a.x, a.z, b.x, b.z, sightLayer);
    }

    function setPois(next) {
      pois = next;
      placed = window.NammaPOI.placeOnGrid(pois, nav);
      index = window.NammaPOI.createIndex(pois, 2);
      labels.textContent = "";
      placed.forEach(function (entry) {
        const label = el("button", "poi-label"), name = el("span", "name", entry.poi.name);
        label.type = "button"; label.style.setProperty("--c", colorOf(entry.poi));
        label.append(name, el("span", "stem"), el("span", "pin"));
        label.addEventListener("click", function () { select(entry, "label"); });
        entry.label = label; labels.appendChild(label);
      });
      const keep = selected && placed.find(function (entry) { return entry.poi.id === selected.poi.id; });
      selected = null;
      if (keep) select(keep, "label"); else clearSelection();
      renderChips();
    }

    function entryOf(poi) { return placed.find(function (entry) { return entry.poi === poi; }); }

    const projected = new THREE.Vector3();
    const keepClear = ["stick", "action", "minimap", "head"].map(function (id) { return document.getElementById(id); });
    function overlaps(a, b) { return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; }
    function labelBox(entry, sx, sy, named) {
      if (!named) return { left: sx - 10, right: sx + 10, top: sy - 10, bottom: sy + 10 };
      const name = entry.label.firstChild;
      if (!entry.size || !entry.size.w) entry.size = { w: name.offsetWidth || 90, h: name.offsetHeight || 28 };
      return { left: sx - entry.size.w / 2 - 4, right: sx + entry.size.w / 2 + 4, top: sy - 24 - entry.size.h, bottom: sy + 8 };
    }
    const WALL_HEIGHT = 1.35, UNKNOWN_HEIGHT = 0.7, OWN_SPACE = 1.2;
    function seeTo(pose, tx, ty, tz) {
      const eye = viewer.floorAt(pose.x, pose.z) + grid.eye, dx = tx - pose.x, dz = tz - pose.z, length = Math.hypot(dx, dz);
      const steps = Math.ceil(length / (grid.cell * 0.7));
      for (let i = 1; i < steps; i++) {
        const t = i / steps, c = Math.floor((pose.x + dx * t - grid.ox) / grid.cell), r = Math.floor((pose.z + dz * t - grid.oz) / grid.cell);
        if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows || Math.hypot(tx - pose.x - dx * t, tz - pose.z - dz * t) < OWN_SPACE) continue;
        const k = r * grid.cols + c;
        if (!grid.occupied[k]) continue;
        const h = grid.heights ? grid.heights[k] : 0;
        if (h >= WALL_HEIGHT) return false;
        const top = (grid.floor ? grid.floor[k] : grid.floorY) + (h > 0 ? h : UNKNOWN_HEIGHT);
        if (top > eye + (ty - eye) * t - 0.05) return false;
      }
      return true;
    }
    function inSight(pose, entry, distance) {
      const poi = entry.poi, k = Math.max(0, distance - 0.6) / Math.max(distance, 1e-6);
      return seeTo(pose, pose.x + (poi.x - pose.x) * k, poi.y, pose.z + (poi.z - pose.z) * k);
    }
    function updateLabels() {
      const pose = viewer.pose(), width = window.innerWidth, height = window.innerHeight;
      const inRange = new Set(index.within(pose.x, pose.z, LABEL_RANGE));
      const avoid = keepClear.filter(Boolean).map(function (node) { return node.getBoundingClientRect(); }).filter(function (box) { return box.width && box.height; });
      const candidates = [];
      placed.forEach(function (entry) {
        const poi = entry.poi;
        let shown = entry === selected || inRange.has(poi);
        if (shown) {
          projected.set(poi.x, poi.y, poi.z).applyMatrix4(camera.matrixWorldInverse);
          shown = projected.z < -0.1;
          if (shown) { projected.applyMatrix4(camera.projectionMatrix); shown = Math.abs(projected.x) < 1.05 && Math.abs(projected.y) < 1.05; }
        }
        if (!shown) { entry.label.hidden = true; return; }
        const distance = Math.hypot(poi.x - pose.x, poi.z - pose.z);
        const visible = entry === selected || distance < 1.5 || inSight(pose, entry, distance);
        if (!visible) { entry.label.hidden = true; return; }
        candidates.push({ entry: entry, distance: distance, visible: visible, sx: (projected.x * 0.5 + 0.5) * width, sy: (-projected.y * 0.5 + 0.5) * height });
      });
      candidates.sort(function (a, b) { return (b.entry === selected) - (a.entry === selected) || b.visible - a.visible || a.distance - b.distance; });
      const taken = [];
      let best = null, bestGap = AIM_RADIUS;
      candidates.forEach(function (item) {
        const entry = item.entry, label = entry.label, named = item.distance <= NAME_RANGE || entry === selected;
        const box = labelBox(entry, item.sx, item.sy, named);
        const clash = avoid.some(function (other) { return overlaps(box, other); }) || (entry !== selected && taken.some(function (other) { return overlaps(box, other); }));
        label.hidden = clash;
        if (clash) return;
        taken.push(box);
        label.style.transform = "translate(" + item.sx.toFixed(1) + "px," + item.sy.toFixed(1) + "px)";
        label.classList.toggle("far", !named);
        label.classList.toggle("dim", !item.visible);
        const gap = Math.hypot(item.sx - width / 2, item.sy - height / 2);
        if (gap < bestGap) { best = entry; bestGap = gap; }
      });
      if (best !== aimed) {
        if (aimed) aimed.label.classList.remove("aim");
        aimed = best;
      }
      if (aimed) aimed.label.classList.toggle("aim", viewer.isLocked());
      for (const { poi, label } of previews) {
        projected.set(poi.x, poi.y, poi.z).project(camera);
        label.hidden = Math.abs(projected.z) > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1;
        if (label.hidden) continue;
        const x = (1 + projected.x) * width / 2, y = (1 - projected.y) * height / 2;
        label.style.transform = "translate(" + x + "px," + y + "px)";
      }
      cross.hidden = !viewer.isLocked() && !viewer.editing;
    }

    function coveredLift() {
      const box = dock.getBoundingClientRect(), width = window.innerWidth, height = window.innerHeight;
      if (!(box.left < width / 2 && box.right > width / 2 && box.top < height)) return 0;
      const bottom = Math.max(height * 0.25, box.top - 70), target = (60 + bottom) / 2;
      return Math.atan((height / 2 - target) / (height / 2) * Math.tan(camera.fov * Math.PI / 360));
    }

    function facing(fromX, fromZ, poi) {
      const eye = viewer.floorAt(fromX, fromZ) + grid.eye, dx = poi.x - fromX, dz = poi.z - fromZ, toward = Math.atan2(poi.y - eye, Math.hypot(dx, dz));
      if (!poi.id) return { yaw: Math.atan2(-dx, -dz), pitch: WALK_PITCH };
      const lift = coveredLift();
      return { yaw: Math.atan2(-dx, -dz), pitch: lift > 0 ? clamp(toward - lift, -1.25, 0.5) : clamp(toward, -1.0, 0.5) };
    }

    function planRoute() {
      if (!selected || !selected.stand) return null;
      const pose = viewer.pose(), found = nav.route(nav.toCell(pose.x, pose.z), selected.stand);
      if (!found) return null;
      const points = found.points.slice(), here = { x: pose.x, z: pose.z };
      if (points.length > 1) {
        const a = cellPoint(pose.x, pose.z), b = cellPoint(points[1].x, points[1].z);
        if (nav.lineClear(a.x, a.z, b.x, b.z)) points[0] = here; else points.unshift(here);
      } else {
        points.unshift(here);
      }
      let metres = 0;
      for (let i = 1; i < points.length; i++) metres += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
      return { points: points, metres: metres };
    }

    const guide = window.NammaGuide.create({ THREE: THREE, scene: viewer.scene, camera: camera, reduceMotion: window.matchMedia("(prefers-reduced-motion: reduce)") });
    function floorAt(x, z) { return { x: x, y: viewer.floorAt(x, z), z: z }; }

    function drawGuide() {
      if (!selected || (route && route.metres < ARRIVE_DISTANCE)) { guide.hide(); return; }
      const pose = viewer.pose();
      guide.update(route, { x: pose.x, z: pose.z, yaw: pose.yaw }, window.NammaGuide.stepText(routeSteps(), route ? route.metres : 0), performance.now(), floorAt);
    }

    function refreshRoute() {
      route = planRoute();
      renderCard();
    }

    function clearSelection() {
      if (selected) selected.label.classList.remove("selected");
      selected = null; route = null; walking = false; motion = null;
      guide.hide();
      card.hidden = true;
    }

    function select(entry, source) {
      if (selected) selected.label.classList.remove("selected");
      selected = entry; walking = false; motion = null;
      entry.label.classList.add("selected");
      refreshRoute();
      if (!entry.stand) say("No walkable spot near " + entry.poi.name, 4);
      else if (!route) say("No walkable route to " + entry.poi.name, 4);
      else if (source !== "label") {
        const pose = viewer.pose(), inSight = sightClear(pose, entry.stand.x, entry.stand.z);
        turnToward(!inSight && route.points.length > 1 && route.metres > 1.5 ? { x: route.points[1].x, y: viewer.floorAt(route.points[1].x, route.points[1].z) + grid.eye - 0.25, z: route.points[1].z } : entry.poi);
      }
    }

    function turnToward(target) {
      const pose = viewer.pose(), look = facing(pose.x, pose.z, target);
      motion = { kind: "turn", time: 0, seconds: TURN_SECONDS, from: pose, to: { yaw: look.yaw, pitch: look.pitch } };
    }

    function flyToSelected() {
      if (!selected || !selected.stand) return;
      const pose = viewer.pose(), look = facing(selected.stand.x, selected.stand.z, selected.poi);
      walking = false;
      motion = { kind: "fly", time: 0, seconds: FLY_SECONDS, from: pose, to: { x: selected.stand.x, z: selected.stand.z, yaw: look.yaw, pitch: look.pitch }, name: selected.poi.name };
    }

    function walkToSelected() {
      if (!selected || !route) return;
      motion = null; walking = true; spokenStep = ""; spokenAt = performance.now();
      const target = selected.via ? selected.via.poi : selected.poi, first = routeSteps()[0];
      speak(function (phrase, lang) {
        const walk = phrase.walk(localName(target, lang));
        if (!first || first.turn === "arrive") return walk;
        spokenStep = first.turn + "|" + first.landmark;
        return walk + ". " + phrase.step(Math.max(1, Math.round(first.metres)), phrase.turns[first.turn] || first.turn, first.landmark ? localName(pois.find(function (poi) { return poi.name === first.landmark; }) || { name: first.landmark }, lang) : null);
      });
      say("Walking to " + selected.poi.name + (window.matchMedia("(pointer: coarse)").matches ? ". Tap Close to stop." : ". Press a move key to stop."));
    }

    function arrive(name) {
      walking = false;
      const reached = selected && !selected.via ? selected.poi : { name: name };
      speak(function (phrase, lang) { return phrase.arrive(localName(reached, lang)); });
      if (selected) turnToward(selected.poi);
      say("Arrived at " + name, 3);
    }

    function advanceMotion(dt, inputState) {
      motion.time += dt;
      const t = ease(Math.min(1, motion.time / motion.seconds)), from = motion.from, to = motion.to, pose = viewer.pose();
      const yaw = from.yaw + angleBetween(from.yaw, to.yaw) * t, pitch = from.pitch + (to.pitch - from.pitch) * t;
      const flying = motion.kind === "fly";
      viewer.setView(flying ? from.x + (to.x - from.x) * t : pose.x, flying ? from.z + (to.z - from.z) * t : pose.z, yaw, pitch);
      if (motion.time >= motion.seconds) {
        const name = motion.name;
        motion = null;
        if (flying) { refreshRoute(); say("Arrived at " + name, 3); const reached = selected ? selected.poi : { name: name }; speak(function (phrase, lang) { return phrase.arrive(localName(reached, lang)); }); }
      }
      return flying ? {} : inputState;
    }

    function pointAhead(points, distance) {
      let left = distance;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], length = Math.hypot(b.x - a.x, b.z - a.z);
        if (length >= left) return { x: a.x + (b.x - a.x) * left / length, z: a.z + (b.z - a.z) * left / length };
        left -= length;
      }
      return points[points.length - 1];
    }

    function steerTarget(pose) {
      const from = cellPoint(pose.x, pose.z);
      for (let reach = LOOK_AHEAD; reach > 0.05; reach *= 0.6) {
        const target = pointAhead(route.points, reach), to = cellPoint(target.x, target.z);
        if (nav.lineClear(from.x, from.z, to.x, to.z)) return target;
      }
      return pointAhead(route.points, 0.05);
    }

    function advanceWalk(dt, inputState) {
      if (inputState.forward || inputState.back || inputState.left || inputState.right || inputState.jump) {
        walking = false; say("Walk stopped", 2);
        return inputState;
      }
      if (!route) { walking = false; say("No walkable route", 3); return inputState; }
      if (route.metres < ARRIVE_DISTANCE) {
        if (selected.via && viewer.goThrough) { const via = selected.via; walking = false; speak(function (phrase, lang) { return phrase.door(localRoom(via.title, lang)); }); viewer.goThrough(via.door, { id: via.poi.id, walking: true }); return {}; }
        arrive(selected.poi.name); return {};
      }
      const pose = viewer.pose(), target = steerTarget(pose), wanted = Math.atan2(-(target.x - pose.x), -(target.z - pose.z));
      const error = angleBetween(pose.yaw, wanted), turn = clamp(error, -TURN_RATE * dt, TURN_RATE * dt);
      viewer.setView(pose.x, pose.z, pose.yaw + turn, pose.pitch + (WALK_PITCH - pose.pitch) * Math.min(1, dt * 4));
      return { forward: Math.abs(error) < 0.9 };
    }

    function step(dt, inputState) {
      if (motion) return advanceMotion(dt, inputState);
      if (walking) return advanceWalk(dt, inputState);
      return inputState;
    }

    function frame(dt) {
      clock += dt; rerouteClock += dt;
      if (selected && !motion && rerouteClock >= REROUTE_SECONDS) {
        rerouteClock = 0;
        route = planRoute();
        updateCardDistance();
      }
      if (walking && route) {
        const next = routeSteps()[0], key = next ? next.turn + "|" + next.landmark : "";
        if (next && next.turn !== "arrive" && key !== spokenStep && performance.now() - spokenAt > 2500) { spokenStep = key; spokenAt = performance.now(); speakStep(next); }
      }
      drawGuide();
      updateLabels();
      frameHooks.forEach(function (hook) { hook(dt); });
    }

    function drawMinimap(context, toMap, size) {
      if (route && route.points.length > 1) {
        context.beginPath();
        route.points.forEach(function (point, i) { const p = toMap(point.x, point.z); if (i) context.lineTo(p.x, p.y); else context.moveTo(p.x, p.y); });
        context.lineJoin = "round"; context.lineCap = "round";
        context.lineWidth = size * 0.02; context.strokeStyle = "#38BDF8"; context.stroke();
      }
      placed.forEach(function (entry) {
        const p = toMap(entry.poi.x, entry.poi.z), chosen = entry === selected;
        context.beginPath(); context.arc(p.x, p.y, size * (chosen ? 0.03 : 0.02), 0, Math.PI * 2);
        context.fillStyle = colorOf(entry.poi); context.fill();
        context.lineWidth = size * (chosen ? 0.012 : 0.006); context.strokeStyle = chosen ? "#ffffff" : "rgba(15,17,16,0.9)"; context.stroke();
        entry.map = p;
      });
      for (const entry of previews) {
        const p = entry.map = toMap(entry.poi.x, entry.poi.z);
        context.beginPath();
        context.arc(p.x, p.y, size * (entry.active ? 0.025 : 0.013), 0, Math.PI * 2);
        context.fillStyle = "#ffbd40";
        context.fill();
        context.lineWidth = size * 0.005;
        context.strokeStyle = entry.active ? "#fff" : "#332008";
        context.stroke();
      }
    }

    viewer.miniCanvas.addEventListener("click", function (event) {
      const rect = viewer.miniCanvas.getBoundingClientRect(), scale = viewer.miniCanvas.width / rect.width;
      const x = (event.clientX - rect.left) * scale, y = (event.clientY - rect.top) * scale;
      let best = null, bestGap = viewer.miniCanvas.width * 0.06;
      placed.forEach(function (entry) {
        if (!entry.map) return;
        const gap = Math.hypot(entry.map.x - x, entry.map.y - y);
        if (gap < bestGap) { best = entry; bestGap = gap; }
      });
      for (const entry of previews) {
        if (!entry.map) continue;
        const gap = Math.hypot(entry.map.x - x, entry.map.y - y);
        if (gap < bestGap) { best = entry; bestGap = gap; }
      }
      if (previews.includes(best)) inspectPreview(best.poi);
      else if (best) select(best, "map");
    });

    viewer.canvas.addEventListener("pointerdown", function () {
      if (viewer.isLocked() && aimed && !viewer.editing) select(aimed, "label");
    });

    function nearbyOf(entry) {
      return index.within(entry.poi.x, entry.poi.z, NEARBY_RANGE).filter(function (poi) { return poi !== entry.poi; }).sort(function (a, b) { return Math.hypot(a.x - entry.poi.x, a.z - entry.poi.z) - Math.hypot(b.x - entry.poi.x, b.z - entry.poi.z); }).slice(0, 4);
    }

    function updateCardDistance() {
      const line = card.querySelector(".poi-distance");
      if (!line || !selected) return;
      const actions = card.querySelector(".poi-actions");
      if (actions) actions.hidden = !!route && route.metres < ARRIVE_DISTANCE;
      const arrived = route && route.metres < ARRIVE_DISTANCE;
      const steps = route && !arrived ? routeSteps() : [];
      const metres = route ? route.metres + (selected.via ? selected.via.metres : 0) : 0;
      line.textContent = !route ? "No walkable route from here" : arrived && !selected.via ? "You are here" : formatMetres(metres) + " walk, about " + Math.max(1, Math.round(metres / viewer.walkSpeed)) + " s" + (selected.via ? ", through the door to the " + selected.via.title : "");
      const next = card.querySelector(".poi-next");
      if (next) next.textContent = steps[0]?.text || "";
      const box = card.querySelector(".poi-steps");
      if (!box) return;
      box.hidden = steps.length < 1;
      if (box.hidden) return;
      box.querySelector("summary").textContent = "Steps (" + steps.length + ")";
      const list = box.querySelector("ol");
      while (list.children.length > steps.length) list.lastChild.remove();
      steps.forEach(function (step, i) {
        const item = list.children[i] || list.appendChild(el("li"));
        if (item.textContent !== step.text) item.textContent = step.text;
      });
    }

    function routeSteps() {
      if (!route) return [];
      if (!selected.via) return window.NammaNav.directions(route.points, pois, selected.poi.name);
      const via = selected.via, steps = window.NammaNav.directions(route.points, pois, "door to the " + via.title);
      steps.push({ text: "Go through the door into the " + via.title + ", then about " + Math.round(via.metres) + " m to the " + via.poi.name });
      return steps;
    }

    let stepsOpen = false;
    function renderCard() {
      if (!selected) { card.hidden = true; return; }
      const poi = selected.poi;
      card.textContent = ""; card.hidden = false; card.style.setProperty("--c", colorOf(poi));
      const head = el("div", "poi-card-head"), close = el("button", "poi-close", "Close");
      close.type = "button"; close.addEventListener("click", clearSelection);
      head.append(el("span", "poi-tag", poi.category || "place"), close);
      card.append(head, el("h2", "", poi.name));
      if (poi.photo) {
        const photo = el("img");
        photo.src = poi.photoUrl || (viewer.assets ? viewer.assets() : "assets/") + poi.photo;
        photo.alt = poi.name;
        photo.style.cssText = "width:100%;height:min(16vh,120px);object-fit:contain";
        card.append(photo);
      }
      card.setAttribute("aria-label", poi.name);
      if (poi.description) card.append(el("p", "poi-description", poi.description));
      card.append(el("p", "poi-distance"), el("p", "poi-next"));
      const box = el("details", "poi-steps");
      box.hidden = true; box.open = stepsOpen;
      box.addEventListener("toggle", function () { stepsOpen = box.open; });
      box.append(el("summary"), el("ol"));
      card.append(box);
      const actions = el("div", "poi-actions");
      [["Walk there", "G", walkToSelected, "primary"], ["Fly there", "F", flyToSelected, ""]].forEach(function (spec) {
        const button = el("button", "btn " + spec[3]);
        button.type = "button"; button.append(spec[0], el("kbd", "", spec[1]));
        button.disabled = !selected.stand;
        button.addEventListener("click", function () { spec[2](); viewer.canvas.focus(); });
        actions.appendChild(button);
      });
      card.append(actions);
      const near = nearbyOf(selected);
      if (near.length) {
        const row = el("div", "poi-nearby");
        row.append(el("span", "", "Nearby"));
        near.forEach(function (other) {
          const link = el("button", "", other.name);
          link.type = "button"; link.addEventListener("click", function () { select(entryOf(other), "search"); });
          row.appendChild(link);
        });
        card.append(row);
      }
      updateCardDistance();
    }

    function renderChips() {
      const kinds = Array.from(new Set(pois.map(function (poi) { return poi.category; }).filter(Boolean))).sort();
      chips.textContent = "";
      [""].concat(kinds).forEach(function (kind) {
        const chip = el("button", "", kind || "All");
        chip.type = "button"; chip.setAttribute("aria-pressed", String(kind === category));
        chip.addEventListener("click", function () { category = kind; renderChips(); renderResults(); input.focus(); });
        chips.appendChild(chip);
      });
    }

    let searchFrom = null;
    function foreignPois() {
      if (foreign.length || !viewer.linkedRooms) return foreign;
      viewer.linkedRooms().forEach(function (link) {
        const otherNav = window.NammaNav.createNavigator(link.grid), from = otherNav.toCell(link.spawn.x, link.spawn.z);
        const stands = window.NammaPOI.placeOnGrid(link.pois, otherNav);
        link.pois.forEach(function (poi, i) {
          const there = stands[i].stand ? otherNav.route(from, stands[i].stand) : null;
          foreign.push(Object.assign({}, poi, { id: "room:" + link.door.href + ":" + poi.id, via: { door: link.door, poi: poi, title: link.title, assets: link.assets, metres: there ? there.metres : Infinity } }));
        });
      });
      return foreign;
    }
    function doorMetres(door) {
      const cell = nav.nearestWalkable(nav.toCell(door.x, door.z).c, nav.toCell(door.x, door.z).r, 40), found = cell && searchFrom ? nav.route(searchFrom, cell) : null;
      return found ? found.metres : Infinity;
    }
    function walkingMetres(poi) {
      if (poi.via) return doorMetres(poi.via.door) + poi.via.metres;
      const entry = entryOf(poi), found = entry && entry.stand && searchFrom ? nav.route(searchFrom, entry.stand) : null;
      return found ? found.metres : Infinity;
    }
    function selectVia(far) {
      const via = far.via, src = via.poi;
      const proxy = { id: far.id, name: src.name, category: src.category, description: "In the " + via.title + "." + (src.description ? " " + src.description : ""),
        x: via.door.x, y: viewer.floorAt(via.door.x, via.door.z) + grid.eye - 0.3, z: via.door.z, stand: { x: via.door.x, z: via.door.z }, photoUrl: src.photo ? via.assets + src.photo : null };
      const entry = window.NammaPOI.placeOnGrid([proxy], nav)[0];
      entry.label = el("span"); entry.via = via;
      select(entry, "search");
    }

    function renderResults() {
      const all = pois.concat(foreignPois()), query = input.value.trim(), pool = category ? all.filter(function (poi) { return poi.category === category; }) : all;
      if (query) results = window.NammaPOI.search(query, pool, walkingMetres, function (a, b) {
        if (a.via || b.via) return Infinity;
        const from = entryOf(a)?.stand, to = entryOf(b)?.stand;
        return from && to ? nav.route(from, to)?.metres ?? Infinity : Infinity;
      });
      else results = pool.map(function (poi) { return { poi: poi, metres: walkingMetres(poi) }; }).sort(function (a, b) { return a.metres - b.metres; });
      cursor = clamp(cursor, 0, Math.max(0, results.length - 1));
      list.textContent = "";
      if (!results.length) { list.append(el("div", "poi-empty", "No place matches “" + query + "”")); return; }
      results.forEach(function (result, i) {
        const row = el("button", "poi-row"), text = el("span", "poi-row-text");
        row.type = "button"; row.setAttribute("role", "option"); row.setAttribute("aria-selected", String(i === cursor));
        row.style.setProperty("--c", colorOf(result.poi));
        text.append(el("b", "", result.poi.name), el("small", "", [result.poi.via ? "in the " + result.poi.via.title : "", result.poi.category, result.poi.description].filter(Boolean).join(" · ")));
        row.append(el("i", "poi-dot"), text, el("span", "poi-row-metres", formatMetres(result.metres)));
        row.addEventListener("click", function () { choose(i); });
        row.addEventListener("pointermove", function () { if (cursor !== i) { cursor = i; markCursor(); } });
        list.appendChild(row);
      });
    }

    function markCursor() {
      Array.prototype.forEach.call(list.querySelectorAll(".poi-row"), function (row, i) {
        row.setAttribute("aria-selected", String(i === cursor));
        if (i === cursor) row.scrollIntoView({ block: "nearest" });
      });
    }

    function choose(i) {
      const result = results[i];
      if (!result) return;
      closePalette();
      if (result.poi.via) selectVia(result.poi); else select(entryOf(result.poi), "search");
    }

    function openPalette() {
      if (document.pointerLockElement) document.exitPointerLock();
      const pose = viewer.pose();
      searchFrom = nav.toCell(pose.x, pose.z);
      paletteOpen = true; palette.hidden = false; input.value = ""; cursor = 0;
      renderResults();
      input.focus();
    }

    function closePalette() {
      paletteOpen = false; palette.hidden = true;
      viewer.canvas.focus();
    }

    input.addEventListener("input", function () { cursor = 0; renderResults(); });
    palette.addEventListener("pointerdown", function (event) { if (event.target === palette) closePalette(); });

    function keydown(event) {
      if (paletteOpen) {
        if (event.code === "Escape") closePalette();
        else if (event.code === "ArrowDown") { cursor = Math.min(results.length - 1, cursor + 1); markCursor(); event.preventDefault(); }
        else if (event.code === "ArrowUp") { cursor = Math.max(0, cursor - 1); markCursor(); event.preventDefault(); }
        else if (event.code === "Enter") choose(cursor);
        return true;
      }
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName || "")) return true;
      if (event.code === "Slash" || (event.code === "KeyK" && (event.ctrlKey || event.metaKey))) { event.preventDefault(); openPalette(); return true; }
      if (event.ctrlKey || event.metaKey || event.altKey) return false;
      for (let i = 0; i < keyHooks.length; i++) if (keyHooks[i](event)) return true;
      if (event.code === "KeyE") { if (aimed) { select(aimed, "label"); return true; } return false; }
      if (event.code === "KeyG") { walkToSelected(); return true; }
      if (event.code === "KeyF") { flyToSelected(); return true; }
      if (event.code === "KeyX") { clearSelection(); return true; }
      return false;
    }

    addon.step = step; addon.frame = frame; addon.minimap = drawMinimap; addon.keydown = keydown;

    const problems = viewer.data ? window.NammaPOI.validate(viewer.data) : [];
    if (problems.length) { console.warn("pois.json problems:\n" + problems.join("\n")); say("pois.json has " + problems.length + " problem(s), see the console", 8); }
    setPois(viewer.data && Array.isArray(viewer.data.pois) ? viewer.data.pois.filter(function (poi) { return poi && typeof poi.id === "string" && Number.isFinite(poi.x) && Number.isFinite(poi.y) && Number.isFinite(poi.z); }) : []);

    const ui = {
      setPreviews,
      nav: nav, say: say, select: function (poi) { const entry = entryOf(poi); if (entry) select(entry, "label"); }, clear: clearSelection,
      pois: function () { return pois; }, setPois: setPois, selected: function () { return selected ? selected.poi : null; },
      onFrame: function (hook) { frameHooks.push(hook); }, onKey: function (hook) { keyHooks.push(hook); },
      carryFor: function (door) { return selected && selected.via && selected.via.door === door ? { id: selected.via.poi.id, walking: walking } : null; },
      setRoom: function (nextGrid, data, carry) {
        clearSelection(); useGrid(nextGrid);
        setPois(data && Array.isArray(data.pois) ? data.pois.filter(function (poi) { return poi && typeof poi.id === "string" && Number.isFinite(poi.x) && Number.isFinite(poi.y) && Number.isFinite(poi.z); }) : []);
        if (!carry) return;
        const entry = placed.find(function (item) { return item.poi.id === carry.id; });
        if (!entry) return;
        select(entry, "search");
        if (carry.walking) walkToSelected();
      }
    };
    window.__poi = ui;
    if (viewer.editing && window.NammaPoiEditor) window.NammaPoiEditor.start(viewer, ui);
  }

  window.NammaPoiUI = { start: start, colorOf: colorOf };
})();
