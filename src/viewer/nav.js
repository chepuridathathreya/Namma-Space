(function (root) {
  var SQRT2 = Math.SQRT2;
  var NEIGHBOURS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2]];

  function octile(dc, dr) {
    dc = Math.abs(dc);
    dr = Math.abs(dr);
    return dc + dr + (SQRT2 - 2) * Math.min(dc, dr);
  }

  function MinHeap() {
    this.keys = [];
    this.items = [];
  }
  MinHeap.prototype.push = function (item, key) {
    var keys = this.keys, items = this.items, i = keys.length;
    keys.push(key);
    items.push(item);
    while (i > 0) {
      var parent = (i - 1) >> 1;
      if (keys[parent] <= key) break;
      keys[i] = keys[parent];
      items[i] = items[parent];
      i = parent;
    }
    keys[i] = key;
    items[i] = item;
  };
  MinHeap.prototype.pop = function () {
    var keys = this.keys, items = this.items, top = items[0];
    var lastKey = keys.pop(), lastItem = items.pop(), n = keys.length;
    if (n > 0) {
      var i = 0;
      while (true) {
        var child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && keys[child + 1] < keys[child]) child++;
        if (keys[child] >= lastKey) break;
        keys[i] = keys[child];
        items[i] = items[child];
        i = child;
      }
      keys[i] = lastKey;
      items[i] = lastItem;
    }
    return top;
  };
  Object.defineProperty(MinHeap.prototype, "size", { get: function () { return this.items.length; } });

  function clearanceCost(grid, clearance, penalty) {
    var cols = grid.cols, rows = grid.rows, count = cols * rows, far = 1e9, d = new Float32Array(count), extra = new Float32Array(count);
    var obstacle = grid.occupied || grid.blocked, D = 1, D2 = Math.SQRT2;
    for (var i = 0; i < count; i++) d[i] = obstacle[i] ? 0 : far;
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
      var k = r * cols + c, v = d[k];
      if (c > 0) v = Math.min(v, d[k - 1] + D);
      if (r > 0) { v = Math.min(v, d[k - cols] + D); if (c > 0) v = Math.min(v, d[k - cols - 1] + D2); if (c < cols - 1) v = Math.min(v, d[k - cols + 1] + D2); }
      d[k] = v;
    }
    for (var r2 = rows - 1; r2 >= 0; r2--) for (var c2 = cols - 1; c2 >= 0; c2--) {
      var k2 = r2 * cols + c2, w = d[k2];
      if (c2 < cols - 1) w = Math.min(w, d[k2 + 1] + D);
      if (r2 < rows - 1) { w = Math.min(w, d[k2 + cols] + D); if (c2 < cols - 1) w = Math.min(w, d[k2 + cols + 1] + D2); if (c2 > 0) w = Math.min(w, d[k2 + cols - 1] + D2); }
      d[k2] = w;
    }
    for (var j = 0; j < count; j++) { var metres = d[j] * grid.cell; extra[j] = metres < clearance ? penalty * (clearance - metres) / clearance : 0; }
    return extra;
  }

  function createNavigator(grid, options) {
    var cols = grid.cols, rows = grid.rows, blocked = grid.blocked, count = cols * rows;
    var g = new Float32Array(count), parent = new Int32Array(count), closed = new Uint8Array(count);
    var routing = options || grid.routing || null;
    var extra = routing && routing.clearance > 0 ? clearanceCost(grid, routing.clearance, routing.penalty || 3) : null;

    function toCell(x, z) {
      return { c: Math.floor((x - grid.ox) / grid.cell), r: Math.floor((z - grid.oz) / grid.cell) };
    }
    function toWorld(c, r) {
      return { x: grid.ox + (c + 0.5) * grid.cell, z: grid.oz + (r + 0.5) * grid.cell };
    }
    function walkable(c, r) {
      return c >= 0 && r >= 0 && c < cols && r < rows && blocked[r * cols + c] === 0;
    }

    var region = null;

    function usable(c, r) {
      return walkable(c, r) && (region === null || region[r * cols + c] === 1);
    }

    function nearestWalkable(c, r, maxRadius) {
      if (usable(c, r)) return { c: c, r: r };
      var best = null, bestDistance = Infinity;
      for (var ring = 1; ring <= maxRadius && ring <= bestDistance; ring++) {
        for (var dr = -ring; dr <= ring; dr++) {
          for (var dc = -ring; dc <= ring; dc++) {
            if (Math.max(Math.abs(dc), Math.abs(dr)) !== ring || !usable(c + dc, r + dr)) continue;
            var d = Math.hypot(dc, dr);
            if (d < bestDistance) { bestDistance = d; best = { c: c + dc, r: r + dr }; }
          }
        }
      }
      return best;
    }

    function findPath(sc, sr, gc, gr) {
      if (!walkable(sc, sr) || !walkable(gc, gr)) return null;
      g.fill(Infinity);
      closed.fill(0);
      parent.fill(-1);
      var start = sr * cols + sc, goal = gr * cols + gc, heap = new MinHeap(), examined = 0;
      g[start] = 0;
      heap.push(start, octile(sc - gc, sr - gr));
      while (heap.size) {
        var cur = heap.pop();
        if (closed[cur]) continue;
        closed[cur] = 1;
        examined++;
        if (cur === goal) {
          var cells = [];
          for (var at = cur; at !== -1; at = parent[at]) cells.push({ c: at % cols, r: (at / cols) | 0 });
          cells.reverse();
          return { cells: cells, length: g[cur] * grid.cell, examined: examined };
        }
        var c = cur % cols, r = (cur / cols) | 0;
        for (var k = 0; k < 8; k++) {
          var step = NEIGHBOURS[k], nc = c + step[0], nr = r + step[1];
          if (!walkable(nc, nr)) continue;
          if (step[0] !== 0 && step[1] !== 0 && (blocked[r * cols + nc] === 1 || blocked[nr * cols + c] === 1)) continue;
          var next = nr * cols + nc, cost = g[cur] + step[2] * (extra ? 1 + extra[next] : 1);
          if (cost < g[next]) {
            g[next] = cost;
            parent[next] = cur;
            heap.push(next, cost + octile(nc - gc, nr - gr));
          }
        }
      }
      return null;
    }

    function distanceField(sc, sr) {
      var dist = new Float32Array(count).fill(Infinity), done = new Uint8Array(count), heap = new MinHeap();
      if (!walkable(sc, sr)) return dist;
      dist[sr * cols + sc] = 0;
      heap.push(sr * cols + sc, 0);
      while (heap.size) {
        var cur = heap.pop();
        if (done[cur]) continue;
        done[cur] = 1;
        var c = cur % cols, r = (cur / cols) | 0;
        for (var k = 0; k < 8; k++) {
          var step = NEIGHBOURS[k], nc = c + step[0], nr = r + step[1];
          if (!walkable(nc, nr)) continue;
          if (step[0] !== 0 && step[1] !== 0 && (blocked[r * cols + nc] === 1 || blocked[nr * cols + c] === 1)) continue;
          var next = nr * cols + nc, cost = dist[cur] + step[2];
          if (cost < dist[next]) { dist[next] = cost; heap.push(next, cost); }
        }
      }
      for (var i = 0; i < count; i++) dist[i] *= grid.cell;
      return dist;
    }

    function setHome(c, r) {
      var field = distanceField(c, r);
      region = new Uint8Array(count);
      for (var i = 0; i < count; i++) region[i] = Number.isFinite(field[i]) ? 1 : 0;
      return region;
    }

    function lineClear(ax, az, bx, bz, layer) {
      var cells = layer || blocked;
      function open(c, r) { return c >= 0 && r >= 0 && c < cols && r < rows && cells[r * cols + c] === 0; }
      var dx = bx - ax, dz = bz - az, c = Math.floor(ax), r = Math.floor(az), endC = Math.floor(bx), endR = Math.floor(bz);
      var stepC = dx > 0 ? 1 : -1, stepR = dz > 0 ? 1 : -1;
      var tMaxC = dx === 0 ? Infinity : ((dx > 0 ? c + 1 : c) - ax) / dx;
      var tMaxR = dz === 0 ? Infinity : ((dz > 0 ? r + 1 : r) - az) / dz;
      var tDeltaC = dx === 0 ? Infinity : stepC / dx, tDeltaR = dz === 0 ? Infinity : stepR / dz;
      if (!open(c, r)) return false;
      for (var guard = 0; (c !== endC || r !== endR) && guard < cols + rows + 4; guard++) {
        if (Math.abs(tMaxC - tMaxR) < 1e-9) {
          if (!open(c + stepC, r) || !open(c, r + stepR)) return false;
          c += stepC; r += stepR; tMaxC += tDeltaC; tMaxR += tDeltaR;
        } else if (tMaxC < tMaxR) {
          c += stepC; tMaxC += tDeltaC;
        } else {
          r += stepR; tMaxR += tDeltaR;
        }
        if (!open(c, r)) return false;
      }
      return true;
    }

    function lineExtra(ac, ar, bc, br) {
      var length = Math.hypot(bc - ac, br - ar), n = Math.max(1, Math.ceil(length * 2)), worst = 0;
      for (var i = 0; i <= n; i++) {
        var c = Math.floor(ac + (bc - ac) * i / n), r = Math.floor(ar + (br - ar) * i / n);
        if (c >= 0 && r >= 0 && c < cols && r < rows) worst = Math.max(worst, extra[r * cols + c]);
      }
      return worst;
    }
    function smooth(cells) {
      var out = [cells[0]], i = 0, pathWorst = null;
      if (extra) { pathWorst = new Float32Array(cells.length); }
      while (i < cells.length - 1) {
        var j = cells.length - 1;
        if (extra) { var w = 0; for (var q = i; q < cells.length; q++) { w = Math.max(w, extra[cells[q].r * cols + cells[q].c]); pathWorst[q] = w; } }
        while (j > i + 1 && (!lineClear(cells[i].c + 0.5, cells[i].r + 0.5, cells[j].c + 0.5, cells[j].r + 0.5) || (extra && lineExtra(cells[i].c + 0.5, cells[i].r + 0.5, cells[j].c + 0.5, cells[j].r + 0.5) > pathWorst[j] + 0.05))) j--;
        out.push(cells[j]);
        i = j;
      }
      return out;
    }

    function route(from, to) {
      var a = nearestWalkable(from.c, from.r, 40), b = nearestWalkable(to.c, to.r, 40);
      if (!a || !b) return null;
      var found = findPath(a.c, a.r, b.c, b.r);
      if (!found) return null;
      var corners = smooth(found.cells), metres = 0, points = corners.map(function (p) { return toWorld(p.c, p.r); });
      for (var i = 1; i < points.length; i++) metres += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
      return { points: points, metres: metres, rawMetres: found.length, examined: found.examined, cells: found.cells };
    }

    return { cell: grid.cell, cols: cols, rows: rows, setHome: setHome, toCell: toCell, toWorld: toWorld, walkable: walkable, reachable: usable, nearestWalkable: nearestWalkable, findPath: findPath, distanceField: distanceField, lineClear: lineClear, smooth: smooth, route: route };
  }

  var MIN_LEG = 0.25, TURN_MIN = 25 * Math.PI / 180, TURN_SHARP = 60 * Math.PI / 180, TURN_BACK = 150 * Math.PI / 180, LANDMARK_RANGE = 2.5;

  function turnName(angle) {
    var size = Math.abs(angle), side = angle > 0 ? "right" : "left";
    if (size >= TURN_BACK) return "turn around";
    return (size >= TURN_SHARP ? "turn " : "bear ") + side;
  }

  function nearestLandmark(point, places, skip) {
    var best = null, bestGap = LANDMARK_RANGE;
    (places || []).forEach(function (place) {
      if (!place || place.name === skip || !Number.isFinite(place.x) || !Number.isFinite(place.z)) return;
      var gap = Math.hypot(place.x - point.x, place.z - point.z);
      if (gap < bestGap) { best = place; bestGap = gap; }
    });
    return best && { name: best.name, metres: bestGap };
  }

  function directions(points, places, targetName) {
    if (!points || points.length < 2) return [];
    var legs = [], metres = 0, heading = null;
    for (var i = 1; i < points.length; i++) {
      var dx = points[i].x - points[i - 1].x, dz = points[i].z - points[i - 1].z, length = Math.hypot(dx, dz);
      if (length < MIN_LEG) { metres += length; continue; }
      var next = Math.atan2(dx, -dz);
      if (heading !== null) {
        var angle = Math.atan2(Math.sin(next - heading), Math.cos(next - heading));
        if (Math.abs(angle) >= TURN_MIN) {
          legs.push({ metres: metres, turn: turnName(angle), at: points[i - 1], landmark: nearestLandmark(points[i - 1], places, targetName) });
          metres = 0;
        }
      }
      heading = next;
      metres += length;
    }
    legs.push({ metres: metres, turn: "arrive", at: points[points.length - 1], landmark: null });
    return legs.map(function (leg) {
      var walk = "Walk " + leg.metres.toFixed(1) + " m";
      var then = leg.turn === "arrive" ? (targetName ? ", then you reach the " + targetName : ", then you arrive")
        : ", then " + leg.turn + (leg.landmark ? (leg.landmark.metres < 1.2 ? " at the " : " near the ") + leg.landmark.name : "");
      return { metres: leg.metres, turn: leg.turn, landmark: leg.landmark ? leg.landmark.name : null, text: walk + then };
    });
  }

  var api = { createNavigator: createNavigator, octile: octile, directions: directions };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NammaNav = api;
})(typeof window !== "undefined" ? window : globalThis);
