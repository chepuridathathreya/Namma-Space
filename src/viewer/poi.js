(function (root) {
  function normalise(text) {
    return String(text).toLowerCase().normalize("NFKD")
      .replace(/([a-z])\p{M}+/gu, "$1").normalize("NFC")
      .replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x966))
      .replace(/[౦-౯]/g, digit => String(digit.charCodeAt(0) - 0xc66))
      .replace(/(\p{L})(\d)/gu, "$1 $2").replace(/(\d)(\p{L})/gu, "$1 $2")
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
  }

  function editDistance(a, b, limit) {
    if (Math.abs(a.length - b.length) > limit) return limit + 1;
    var previous = [], row;
    for (var j = 0; j <= b.length; j++) previous[j] = j;
    for (var i = 1; i <= a.length; i++) {
      row = [i];
      var smallest = i;
      for (var k = 1; k <= b.length; k++) {
        row[k] = Math.min(previous[k] + 1, row[k - 1] + 1, previous[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
        if (row[k] < smallest) smallest = row[k];
      }
      if (smallest > limit) return limit + 1;
      previous = row;
    }
    return previous[b.length];
  }

  // Keep word IDs and room numbers intact across Latin, Hindi and Telugu queries.
  const vocabulary = new Map();
  for (const group of [
    "door darwaza darwaja दरवाज़ा दरवाजा తలుపు",
    "window khidki खिड़की खिडकी కిటికీ",
    "wardrobe almari almirah cupboard अलमारी బీరువా",
    "water paani pani पानी నీరు", "lift elevator लिफ्ट లిఫ్ట్",
    "stairs staircase seedhi seedhiya सीढ़ी सीढ़ियाँ మెట్లు",
    "washroom restroom toilet bathroom shauchalay शौचालय మరుగుదొడ్డి",
    "bed bistar बिस्तर మంచం", "chair kursi कुर्सी కుర్చీ",
    "table mez मेज బల్ల", "exit nikas bahar निकास बाहर బయట",
    "tv television telivision टीवी టీవీ", "fridge refrigerator फ्रिज ఫ్రిజ్",
    "thumb biometric fingerprint अंगूठा వేలిముద్ర", "poster पोस्टर పోస్టర్",
    "banner बैनर బ్యానర్", "reception स्वागत रिसेप्शन రిసెప్షన్",
    "entrance entry प्रवेश ప్రవేశం", "room kamra कमरा గది",
    "showarea showcase", "hall हॉल హాల్", "startup स्टार्टअप స్టార్టప్"
  ]) {
    const words = normalise(group).split(" ");
    for (const word of words) vocabulary.set(word, words[0]);
  }
  const fillers = new Set(normalise("where is the a an are i want to go take me show find please can you my need for directions towards kahan kaha hai kidhar mujhe jana batao dikhao कहाँ कहां है मुझे जाना बताओ दिखाओ ఎక్కడ ఉంది చూపించు how do get reach kaise jaye jaaye jaun ko ki ke tak कैसे जाएं जाऊं जाऊँ को की के तक ఎలా వెళ్ళాలి వెళ్లాలి నన్ను తీసుకెళ్ళు తీసుకెళ్లు కి").split(" "));
  const closest = new Set(["nearest", "closest", "nearby", "nazdeek", "नज़दीकी", "దగ్గరలో"]);
  function terms(text) {
    return normalise(text).split(" ").filter(Boolean).map(word => vocabulary.get(word) || word);
  }

  function wordScore(term, word) {
    if (word === term) return 100;
    if (/^\d+$/.test(term) || /^\d+$/.test(word)) return 0;
    if (word.startsWith(term)) return 78;
    if (term.length >= 3 && word.includes(term)) return 48;
    if (term.length < 4 || !/^[a-z]+$/.test(term)) return 0;
    const limit = term.length >= 7 ? 2 : 1;
    return editDistance(term, word, limit) <= limit ? 38 : 0;
  }

  function parseQuery(query) {
    const raw = normalise(query);
    const words = terms(raw.replace(/\b(drink water|drinking water|thirsty|paani peena|pani peena)\b/g, "water")
      .replace(/\bshow area\b/g, "showarea")
      .replace(/\b(biometric|thumb|fingerprint) (reader|device|scanner|machine)\b/g, "thumb")
      .replace(/\b(sit down|sit)\b/g, "chair").replace(/\bfinger print\b/g, "fingerprint"));
    const nearest = words.some(word => closest.has(word));
    const wanted = words.filter(word => !fillers.has(word) && !closest.has(word));
    return { raw, nearest, wanted };
  }

  function rank(parsed, poi) {
    const names = [poi.name, ...(poi.aliases || [])];
    if (!parsed.raw) return 0;
    if (normalise(poi.name) === parsed.raw) return 120;
    if (names.some(name => normalise(name) === parsed.raw)) return 110;
    if (!parsed.wanted.length) return 0;
    const fields = [
      [terms(poi.name), 1], [names.slice(1).flatMap(terms), 0.9],
      [terms(poi.category || ""), 0.66], [terms(poi.description || ""), 0.22]
    ];
    let total = 0;
    for (const term of parsed.wanted) {
      let best = 0;
      for (const [words, weight] of fields) {
        for (const word of words) best = Math.max(best, weight * wordScore(term, word));
      }
      if (!best) return 0;
      total += best;
    }
    return total / parsed.wanted.length;
  }

  function scorePoi(query, poi) {
    return rank(parseQuery(query), poi);
  }

  function search(query, pois, walkingMetres, between) {
    const relative = normalise(query).split(/ (?:near|beside|next to) /);
    if (relative.length === 2) {
      const landmark = search(relative[1], pois, walkingMetres)[0]?.poi;
      if (!landmark) return [];
      const matches = search(relative[0], pois, walkingMetres).filter(hit => hit.poi !== landmark);
      const gap = poi => between ? between(poi, landmark) : Math.hypot(poi.x-landmark.x, poi.z-landmark.z);
      return matches.map(hit => ({ ...hit, gap: gap(hit.poi) })).filter(hit => Number.isFinite(hit.gap))
        .sort((a, b) => a.gap - b.gap);
    }
    const parsed = parseQuery(query);
    const results = [];
    for (const poi of pois) {
      const score = rank(parsed, poi);
      if (!score) continue;
      const metres = walkingMetres ? walkingMetres(poi) : null;
      if (parsed.nearest && walkingMetres && !Number.isFinite(metres)) continue;
      results.push({ poi, score, metres });
    }
    const strong = results.some(result => result.score > 25);
    return results.filter(result => !strong || result.score > 25).sort((a, b) => {
      const distance = a.metres - b.metres;
      const relevance = b.score - a.score;
      return parsed.nearest ? distance || relevance : relevance || distance;
    });
  }

  function createIndex(pois, bucketMetres) {
    var size = bucketMetres || 2, buckets = new Map();
    function key(x, z) { return Math.floor(x / size) + "," + Math.floor(z / size); }
    pois.forEach(function (poi) {
      var k = key(poi.x, poi.z);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(poi);
    });
    function within(x, z, radius) {
      var out = [], span = Math.ceil(radius / size), cx = Math.floor(x / size), cz = Math.floor(z / size);
      for (var i = -span; i <= span; i++) {
        for (var j = -span; j <= span; j++) {
          var bucket = buckets.get((cx + i) + "," + (cz + j));
          if (!bucket) continue;
          for (var n = 0; n < bucket.length; n++) {
            if (Math.hypot(bucket[n].x - x, bucket[n].z - z) <= radius) out.push(bucket[n]);
          }
        }
      }
      return out;
    }
    return { within: within };
  }

  function viewCell(poi, near, nav, distance, reach) {
    var nearPoint = nav.toWorld(near.c, near.r), dx = nearPoint.x - poi.x, dz = nearPoint.z - poi.z, gap = Math.hypot(dx, dz);
    if (gap < 1e-6 || gap >= distance) return near;
    var targetX = poi.x + dx / gap * distance, targetZ = poi.z + dz / gap * distance;
    var span = Math.ceil(reach / nav.cell), best = near, bestMiss = Math.hypot(nearPoint.x - targetX, nearPoint.z - targetZ);
    for (var dr = -span; dr <= span; dr++) {
      for (var dc = -span; dc <= span; dc++) {
        var c = near.c + dc, r = near.r + dr;
        if (!nav.reachable(c, r) || !nav.lineClear(near.c + 0.5, near.r + 0.5, c + 0.5, r + 0.5)) continue;
        var point = nav.toWorld(c, r), miss = Math.hypot(point.x - targetX, point.z - targetZ);
        if (miss < bestMiss) { bestMiss = miss; best = { c: c, r: r }; }
      }
    }
    return best;
  }

  function placeOnGrid(pois, nav, options) {
    var distance = (options && options.standDistance) || 1.2, reach = (options && options.reach) || 2;
    return pois.map(function (poi) {
      var wanted = poi.stand ? nav.toCell(poi.stand.x, poi.stand.z) : nav.toCell(poi.x, poi.z);
      var near = nav.nearestWalkable(wanted.c, wanted.r, 40);
      var cell = near && !poi.stand ? viewCell(poi, near, nav, distance, reach) : near;
      var point = cell ? nav.toWorld(cell.c, cell.r) : null;
      return { poi: poi, stand: cell ? { c: cell.c, r: cell.r, x: point.x, z: point.z } : null };
    });
  }

  function validate(data) {
    var problems = [], seen = {};
    if (!data || !Array.isArray(data.pois)) return ["the file needs a \"pois\" list"];
    data.pois.forEach(function (poi, i) {
      var label = "poi " + (i + 1) + (poi && poi.id ? " (" + poi.id + ")" : "");
      if (!poi || typeof poi.id !== "string" || !poi.id) { problems.push(label + ": id is missing"); return; }
      if (seen[poi.id]) problems.push(label + ": id is used twice");
      seen[poi.id] = true;
      if (typeof poi.name !== "string" || !poi.name.trim()) problems.push(label + ": name is missing");
      ["x", "y", "z"].forEach(function (axis) { if (!Number.isFinite(poi[axis])) problems.push(label + ": " + axis + " must be a number"); });
      if (poi.aliases && !Array.isArray(poi.aliases)) problems.push(label + ": aliases must be a list");
      if (poi.stand && !(Number.isFinite(poi.stand.x) && Number.isFinite(poi.stand.z))) problems.push(label + ": stand needs x and z numbers");
    });
    return problems;
  }

  var api = { placeOnGrid: placeOnGrid, validate: validate, normalise: normalise, editDistance: editDistance, scorePoi: scorePoi, search: search, createIndex: createIndex };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NammaPOI = api;
})(typeof window !== "undefined" ? window : globalThis);
