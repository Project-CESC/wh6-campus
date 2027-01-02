// 走路、碰撞、地面高度。网页、玩法沙箱、服务器试跑用的是同一份,三边算出来才一样。
// 坐标是平面地图:x 向东,y 向校内,z 是高度。这个文件不碰画面,也不碰网络。
export const RADIUS = 0.32, EYE = 1.62;
const STEP_UP = 0.4, STEP_DOWN = 0.6;
// 身子的粗细和高矮,照 people.js 里的人量的:垂着手最宽 0.24 米,最高 1.8 米
export const GIRTH = 0.24, TALL = 1.78;
const LOW = 0.95, LEGS = 0.5; // 矮于 0.95 米的(课桌)只挡腿,不挡肩膀:碰它的时候身子按一半粗算,不然课桌之间的过道挤不进去
const BODY = 0.22; // 撞墙用的。格子有 0.2 米,本来就往外多占一点,所以比身子略细,门口才不蹭

/** 人和人不互相穿过去。me、crowd 里每个人 { x, y, z, id },step 是这一帧想走的 [dx, dy],返回改过的一步。
 *  迎面挡住,斜着会贴边滑;顶着不放大半秒就让挤过去,堵不死门口;站在同一点上的(刚进来时)慢慢分开。 */
export function jostle(me, step, crowd, dt) {
  const D = GIRTH * 2, feet = (me.z || 0) + (me.air || 0), held = me.squeeze ||= new Map(); let [dx, dy] = step;
  for (const o of crowd) {
    const s = held.get(o.id), x = me.x - o.x, y = me.y - o.y, d = Math.hypot(x, y);
    if (d > D + 0.5 || Math.abs((o.z ?? feet) - feet) > 1.5) { if (s) held.delete(o.id); continue; }
    if (s?.pass) { if (d > D + 0.05) held.delete(o.id); continue; } // 正在挤过去,分开了才重新算数
    const a = d > 0.02 ? [x / d, y / d] : [Math.cos(o.id * 2.4), Math.sin(o.id * 2.4)], into = -(dx * a[0] + dy * a[1]), room = Math.max(0, d - D);
    if (into > room) {
      const want = Math.hypot(dx, dy), t = (s?.t || 0) + dt; dx += a[0] * (into - room); dy += a[1] * (into - room);
      if (into > want * 0.5) { if (t > 0.8) { held.set(o.id, { pass: true }); dx = step[0]; dy = step[1]; continue; } held.set(o.id, { t }); }
    } else if (s && into <= 0) held.delete(o.id);
    if (d < D * 0.8) { const k = Math.min(D - d, (1 - d / D) * 1.6 * dt); dx += a[0] * k; dy += a[1] * k; } // 轻轻碰到不挪,别人走过来就不会把站着的人推走
  }
  return [dx, dy];
}

/** 地面高度增量,x 向东、y 向校内。main.js 走路用的也是这一个函数。 */
export function raised(r, x, y) {
  if (!r) return 0;
  const c = (t) => Math.min(1, Math.max(0, t));
  let k = c((r.x1 - x) / (r.x1 - r.x0));
  if (y < r.y0) k *= c((y - r.south) / (r.y0 - r.south));
  else if (y > r.y1) k *= c((r.north - y) / (r.north - r.y1));
  if (x < r.xw - 0.05) k *= c((x - (r.xw - 9)) / 9) * c((y - (r.y1 - 6)) / 6);
  return r.h * k;
}

// 改过的楼自带一张“碰撞网格”(server/sculpt.js 按真实的三角面算的):平面上 0.2 米一格,每格记着从多高到多高有东西。
// 楼占着的地方(连同它原来占的地方)只认网格,不认校园原来那些粗略的墙,所以挖出来的走廊走得进去,拆掉的楼不留空气墙。
export function openGrid(bytes, { at = [0, 0, 0], rot = 0 } = {}) {
  const b = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), [ver, nx, ny, mm, x0, y0, total] = new Int32Array(b, 0, 7); if (ver !== 1) throw new Error('碰撞网格的版本不对');
  const count = new Uint8Array(b, 28, nx * ny), span = new Int16Array(b, 28 + nx * ny + ((nx * ny) & 1), total * 2), first = new Uint32Array(nx * ny); let n = 0; for (let i = 0; i < count.length; i++) { first[i] = n; if (count[i] !== 255) n += count[i]; }
  const c = mm / 1000, X = x0 / 1000, Y = y0 / 1000, a = rot * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), H = at[2] || 0;
  const loc = (x, y) => { const dx = x - at[0], dy = y - at[1]; return [(dx * cos + dy * sin - X) / c, (dy * cos - dx * sin - Y) / c]; };
  const cell = (i, j) => (i < 0 || j < 0 || i >= nx || j >= ny || count[j * nx + i] === 255 ? -1 : j * nx + i);
  return {
    has(x, y) { const [u, v] = loc(x, y); return cell(Math.floor(u), Math.floor(v)) >= 0; },
    // 不高于 limit 的最高一层台面
    top(x, y, limit) { const [u, v] = loc(x, y), k = cell(Math.floor(u), Math.floor(v)); let best = null; if (k >= 0) for (let s = first[k]; s < first[k] + count[k]; s++) { const z = span[s * 2 + 1] / 100 + H; if (z <= limit && (best === null || z > best)) best = z; } return best; },
    // 站在这儿(脚在 feet),身子会不会碰到东西
    hit(x, y, feet, r, tall) {
      const [u, v] = loc(x, y), q = r / c, lo = (feet + 0.5 - H) * 100, hi = (feet + tall - H) * 100, low = (feet + LOW - H) * 100, near = (q * LEGS) ** 2;
      for (let j = Math.floor(v - q); j <= Math.floor(v + q); j++) for (let i = Math.floor(u - q); i <= Math.floor(u + q); i++) {
        const k = cell(i, j); if (k < 0 || !count[k]) continue; const dx = u - Math.max(i, Math.min(i + 1, u)), dy = v - Math.max(j, Math.min(j + 1, v)); const d = dx * dx + dy * dy; if (d >= q * q) continue;
        for (let s = first[k]; s < first[k] + count[k]; s++) if (span[s * 2 + 1] > lo && span[s * 2] < hi && (d < near || span[s * 2 + 1] > low)) return true;
      }
      return false;
    },
  };
}
// 一层内容里,哪些模型带着碰撞网格
export function gridsIn({ key, doc }) {
  const out = [], f = (m) => doc.files?.[m]?.nav;
  for (const [k, e] of Object.entries(doc.base || {})) if (f(e.set?.model)) out.push({ key: `${key}:楼-${k}`, sha: f(e.set.model) });
  for (const [k, t] of Object.entries(doc.things || {})) if (f(t.model) && !t.tilt && (t.scale ?? 1) === 1) out.push({ key: `${key}:${k}`, sha: f(t.model), at: [t.at[0], t.at[1], t.at[2] ?? 0], rot: Number(t.rot) || 0 });
  return out;
}

export function createNav(world) {
  const grids = new Map();
  const covered = (x, y) => { for (const g of grids.values()) if (g.has(x, y)) return true; return false; };
  const blocked = (x, y, feet) => { for (const g of grids.values()) if (g.hit(x, y, feet, BODY, TALL)) return true; return false; };
  const deck = (x, y, limit) => { let best = null; for (const g of grids.values()) { const z = g.top(x, y, limit); if (z !== null && (best === null || z > best)) best = z; } return best; };
  function setGrid(key, g) { if (g) grids.set(key, g); else grids.delete(key); edges.clear(); }
  // 玩法和平行世界里摆的、能撞能站的东西:{ x, y, cos, sin, hx, hy, r, z0, z1, id }。有 r 是圆柱,没有就是转过角度的方块
  const extra = new Map();
  const local = (e, x, y) => { const dx = x - e.x, dy = y - e.y; return [dx * e.cos + dy * e.sin, dy * e.cos - dx * e.sin]; };
  const over = (e, x, y) => { if (e.r) return Math.hypot(x - e.x, y - e.y) <= e.r; const [a, b] = local(e, x, y); return Math.abs(a) <= e.hx && Math.abs(b) <= e.hy; };
  // 校园的墙和柱子按 4 米一格分好,一次只看身边的
  const CELL = 4, NEAR = 1.2, bins = new Map(); let all = null;
  function around(p, R) {
    all ??= { boxes: world.boxes, circles: world.circles, segments: world.segments, upper: world.upper?.segments || [] };
    if (R > 0.6) return all;
    const i = Math.floor(p.x / CELL), j = Math.floor(p.y / CELL), k = i * 4096 + j; let b = bins.get(k);
    if (!b) {
      const x0 = i * CELL - NEAR, y0 = j * CELL - NEAR, x1 = x0 + CELL + NEAR * 2, y1 = y0 + CELL + NEAR * 2, hit = (ax, ay, bx, by, m) => Math.max(ax, bx) + m >= x0 && Math.min(ax, bx) - m <= x1 && Math.max(ay, by) + m >= y0 && Math.min(ay, by) - m <= y1;
      b = { boxes: all.boxes.filter((o) => hit(...o, 0)), circles: all.circles.filter((o) => hit(o[0], o[1], o[0], o[1], o[2])), segments: all.segments.filter((o) => hit(...o)), upper: all.upper.filter((o) => hit(...o)) };
      bins.set(k, b);
    }
    return b;
  }
  function collide(p, up, R = RADIUS, feet = p.z ?? 0, tall = 1.6) {
    for (const e of extra.values()) { // 脚踩得上去的、从头顶过的不挡
      if (e.z1 <= feet + STEP_UP || e.z0 >= feet + tall) continue;
      const [a, b] = local(e, p.x, p.y);
      let na = a, nb = b;
      if (e.r) { const d = Math.hypot(a, b), m = e.r + R; if (d >= m || d < 1e-6) continue; na = (a / d) * m; nb = (b / d) * m; } else {
        const ca = Math.max(-e.hx, Math.min(e.hx, a)), cb = Math.max(-e.hy, Math.min(e.hy, b)), d = Math.hypot(a - ca, b - cb);
        if (d >= R) continue;
        if (d > 1e-6) { na = ca + ((a - ca) / d) * R; nb = cb + ((b - cb) / d) * R; } else if (e.hx - Math.abs(a) < e.hy - Math.abs(b)) na = Math.sign(a || 1) * (e.hx + R); else nb = Math.sign(b || 1) * (e.hy + R);
      }
      p.x = e.x + na * e.cos - nb * e.sin; p.y = e.y + na * e.sin + nb * e.cos;
    }
    const [bx0, by0, bx1, by1] = world.bounds;
    p.x = Math.min(bx1, Math.max(bx0, p.x));
    p.y = Math.min(by1, Math.max(by0, p.y));
    if (grids.size && covered(p.x, p.y)) return; // 改过的楼只认它自己的网格,在 move 里挡
    // 在二层(1.2 米以上)只认上层的挡墙,楼下的柱子和墙管不着
    const low = !up || up.z <= 1.2, hood = around(p, R);
    for (const [x0, y0, x1, y1] of low ? hood.boxes : []) {
      const cx = Math.min(x1, Math.max(x0, p.x)), cy = Math.min(y1, Math.max(y0, p.y));
      const dx = p.x - cx, dy = p.y - cy, d2 = dx * dx + dy * dy;
      if (d2 >= R * R) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        p.x = cx + (dx / d) * R;
        p.y = cy + (dy / d) * R;
      } else {
        const m = Math.min(p.x - x0, x1 - p.x, p.y - y0, y1 - p.y);
        if (m === p.x - x0) p.x = x0 - R; else if (m === x1 - p.x) p.x = x1 + R;
        else if (m === p.y - y0) p.y = y0 - R; else p.y = y1 + R;
      }
    }
    for (const [cx, cy, r] of low ? hood.circles : []) {
      const dx = p.x - cx, dy = p.y - cy, min = r + R, d2 = dx * dx + dy * dy;
      if (d2 >= min * min || d2 < 1e-8) continue;
      const d = Math.sqrt(d2);
      p.x = cx + (dx / d) * min;
      p.y = cy + (dy / d) * min;
    }
    for (const [ax, ay, bx, by, r] of low && !up ? hood.segments : [...(low ? hood.segments : []), ...(up ? hood.upper : [])]) {
      const vx = bx - ax, vy = by - ay;
      const t = Math.max(0, Math.min(1, ((p.x - ax) * vx + (p.y - ay) * vy) / (vx * vx + vy * vy || 1)));
      const dx = p.x - ax - vx * t, dy = p.y - ay - vy * t, min = r + R, d2 = dx * dx + dy * dy;
      if (d2 >= min * min || d2 < 1e-8) continue;
      const d = Math.sqrt(d2);
      p.x += (dx / d) * (min - d);
      p.y += (dy / d) * (min - d);
    }
  }

  // 脚下高度:平面图区域(world.ground,从上到下排) + 平台楼梯(world.ramps)
  function knots(k, y) {
    if (y <= k[0][0]) return k[0][1];
    for (let i = 1; i < k.length; i++) {
      if (y <= k[i][0]) return k[i - 1][1] + (k[i][1] - k[i - 1][1]) * ((y - k[i - 1][0]) / (k[i][0] - k[i - 1][0]));
    }
    return k[k.length - 1][1];
  }
  let regions = null; const plots = new Map();
  function region(x, y) {
    regions ??= (world.ground || []).map(([walk, z, p]) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < p.length; i += 2) {
        x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
        y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
      }
      return { walk, z, p, x0, y0, x1, y1 };
    });
    const key = Math.floor(x / CELL) * 4096 + Math.floor(y / CELL); let near = plots.get(key);
    if (!near) { const x0 = Math.floor(x / CELL) * CELL, y0 = Math.floor(y / CELL) * CELL; near = regions.filter((r) => r.x1 >= x0 && r.x0 <= x0 + CELL && r.y1 >= y0 && r.y0 <= y0 + CELL); plots.set(key, near); }
    for (const r of near) {
      if (x < r.x0 || x > r.x1 || y < r.y0 || y > r.y1) continue;
      const p = r.p;
      let inside = false;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        if ((p[i + 1] > y) !== (p[j + 1] > y) && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
      }
      if (inside) return r;
    }
    return null;
  }
  function base(x, y) {
    const s = flat(x, y);
    return { ...s, z: s.z + raised(world.raise, x, y) }; // 办公楼一带整体抬高的缓坡
  }
  function flat(x, y) {
    for (const [x0, y0, x1, y1, z0, z1, axis] of world.ramps || []) {
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) return { z: z0 + (z1 - z0) * (axis ? (y - y0) / (y1 - y0) : (x - x0) / (x1 - x0)), walk: 1, ramp: true };
    }
    const r = region(x, y);
    return r ? { z: knots(r.z, y), walk: r.walk } : { z: 0, walk: 1 };
  }
  // 二层露台和楼梯(world.upper,z = a*x+b*y+c):给了当前高度 h 时,取高不过 h+STEP_UP 的最高一层
  function surface(x, y, h) {
    let s = base(x, y); const own = grids.size > 0 && covered(x, y); if (own) { s = { ...s, walk: 1 }; for (const g of grids.values()) { const f = g.floor?.(x, y); if (f !== null && f !== undefined && f < s.z - 0.04) s.z = f; } } // 地上砸出来的坑
    if (h === undefined) { const z = own ? deck(x, y, s.z + 0.6) : null; return z !== null && z > s.z ? { z, walk: 1, drop: true } : s; }
    let best = s; const floor = own ? deck(x, y, h + STEP_UP) : null;
    if (own) best = floor !== null && floor > s.z ? { z: floor, walk: 1, drop: true } : { ...s, drop: true };
    for (const [p, a, b, c] of world.upper?.floors || []) {
      const z = a * x + b * y + c;
      if (z > h + STEP_UP || z < best.z - 0.05) continue;
      if (own && !(floor !== null && Math.abs(floor - z) < 0.35)) continue; // 楼已经改没了的那层,不能还悬在半空
      let inside = false;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        if ((p[i + 1] > y) !== (p[j + 1] > y) && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
      }
      if (inside) best = { z, walk: 1, up: true };
    }
    for (const e of extra.values()) if (e.z1 <= h + STEP_UP && e.z1 > best.z && over(e, x, y)) best = { z: e.z1, walk: 1, top: e.id };
    return best;
  }
  const ground = (x, y) => surface(x, y).z;
  // 从 a 往 b 看([x, y, 高]),碰到改过的楼的墙、楼板之前能退多远(0 到 1)。第三人称的镜头用
  function sight(a, b) {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 0.12); if (!grids.size) return 1;
    for (let i = 1; i <= n; i++) { const k = i / n, x = a[0] + (b[0] - a[0]) * k, y = a[1] + (b[1] - a[1]) * k, z = a[2] + (b[2] - a[2]) * k; for (const g of grids.values()) if (g.hit(x, y, z - 0.6, 0.12, 0.7)) return (i - 1) / n; }
    return 1;
  }

  // 走一步:太高的坎、太深的落差和不可进入的区域走不过去,贴着边滑。p 是 { x, y, z 脚下那层的高度, air 离地多高, vz }
  function move(p, dx, dy) {
    const x = p.x, y = p.y, feet = p.z + (p.air || 0), from = surface(x, y, feet), free = from.top || from.drop || p.air > 0, held = grids.size && covered(x, y), stuck = grids.size && blocked(x, y, feet); // 摆出来的台子可以往下跳
    const full = Math.hypot(dx, dy), turn = (a) => [(dx * Math.cos(a) - dy * Math.sin(a)) * 0.8, (dx * Math.sin(a) + dy * Math.cos(a)) * 0.8], tries = [[dx, dy], [dx, 0], [0, dy]];
    if (grids.size && !stuck && blocked(x + dx, y + dy, feet)) tries.splice(1, 2, ...[[dx, 0], [0, dy]].filter((q) => Math.hypot(...q) > full * 0.3), turn(0.7), turn(-0.7), turn(1.15), turn(-1.15), ...[[dx, 0], [0, dy]].filter((q) => Math.hypot(...q) <= full * 0.3)); // 蹭到门框、桌角:侧一点绕过去。正对着平墙时侧着也还是墙,不会自己滑走
    for (const [ax, ay] of tries) {
      p.x = x + ax; p.y = y + ay;
      collide(p, from.up && from, RADIUS, feet);
      if (grids.size && ((!stuck && blocked(p.x, p.y, feet)) || (held && Math.hypot(p.x - x - ax, p.y - y - ay) > 0.6))) continue;
      const to = surface(p.x, p.y, feet);
      if (!from.walk || (to.walk && to.z - feet <= STEP_UP && (free || from.z - to.z <= STEP_DOWN))) { p.air = p.air > 0 || feet - to.z > STEP_DOWN ? Math.max(0, feet - to.z) : 0; p.z = to.z; return; }
    }
    p.x = x; p.y = y;
  }
  // 每帧一次:先走,再算起跳和下落
  function walk(p, dx, dy, dt, g = 14) {
    p.air ||= 0; p.vz ||= 0;
    if (dx || dy) { const n = Math.min(12, Math.ceil(Math.hypot(dx, dy) / 0.15)); for (let i = 0; i < n; i++) move(p, dx / n, dy / n); } // 卡顿时一帧跨得远,拆成小步走,不然上不了楼梯、还会穿墙
    const s = surface(p.x, p.y, p.z + p.air);
    if (p.air <= 0 && p.vz <= 0 && p.z - s.z > STEP_DOWN) p.air = p.z - s.z; // 脚下的东西没了
    else if (p.air > 0) p.air = Math.max(0, p.air + p.z - s.z);
    p.z = s.z; p.on = s.top;
    if (p.air > 0 || p.vz > 0) { p.vz -= g * dt; p.air += p.vz * dt; if (p.air <= 0) { p.air = 0; p.vz = 0; } }
    return p;
  }

  // 能不能站在这儿:没被墙挡住、不是花坛水池这类进不去的地方
  function walkable(x, y) {
    const [bx0, by0, bx1, by1] = world.bounds;
    if (x < bx0 || x > bx1 || y < by0 || y > by1) return false;
    const s = surface(x, y), p = { x, y };
    collide(p, null);
    if (grids.size && blocked(x, y, s.z)) return false;
    return !!s.walk && Math.hypot(p.x - x, p.y - y) < 0.02;
  }

  // 找路:一米一格的 A*,每一步都真的走一下试试,所以楼梯、台阶、二层平台都算数。
  // 校园不变,走过的格子记着,越用越快。seek() 可以分几帧算完:run(毫秒) 没算完返回 null
  const edges = new Map(), DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  function hop(x, y, z, X, Y) { // 从一点直走到另一点,走得到就返回那边的高度
    const p = { x, y, z }, d = Math.hypot(X - x, Y - y), n = Math.max(1, Math.ceil(d / 0.3));
    for (let i = 0; i < n + 3; i++) { const a = X - p.x, b = Y - p.y, l = Math.hypot(a, b); if (l < 0.12) return p.z; const k = Math.min(l, d / n + 1e-6) / l; walk(p, a * k, b * k, 0); if (p.air > 0) return null; }
    return Math.hypot(X - p.x, Y - p.y) < 0.14 ? p.z : null;
  }
  function seek(from, to) {
    const F = [from[0], from[1], from[2] ?? ground(from[0], from[1])], T = [to[0], to[1], to[2]], far = (x, y) => Math.hypot(x - T[0], y - T[1]);
    const id = (i, j, z) => `${i},${j},${Math.round(z / 1.3)}`, open = [], best = new Map(); let near = null, seen = 0, answer = null;
    const spot = { x: T[0], y: T[1], z: T[2] ?? ground(T[0], T[1]) }, level = surface(spot.x, spot.y, spot.z); collide(spot, level.up && level); const full = Math.hypot(spot.x - T[0], spot.y - T[1]) > 0.15; // 终点上摆着桌子之类的,走到旁边就算到
    const add = (n) => { const o = best.get(n.id); if (o && o.g <= n.g + 1e-6) return; best.set(n.id, n); n.f = n.g + far(n.x, n.y) * 1.05; let i = open.push(n) - 1; while (i) { const p = (i - 1) >> 1; if (open[p].f <= n.f) break; open[i] = open[p]; i = p; } open[i] = n; if (!near || far(n.x, n.y) < far(near.x, near.y)) near = n; };
    const pop = () => { const top = open[0], n = open.pop(); if (open.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= open.length) break; if (c + 1 < open.length && open[c + 1].f < open[c].f) c++; if (open[c].f >= n.f) break; open[i] = open[c]; i = c; } open[i] = n; } return top; };
    add({ id: 'from', x: F[0], y: F[1], z: F[2], g: 0 });
    const finish = (n, ok) => {
      const raw = []; for (let k = n; k; k = k.up) raw.unshift([k.x, k.y, k.z]); if (ok) raw.push([T[0], T[1], ok[0]]);
      const pts = [raw[0]]; let i = 0; while (i < raw.length - 1) { let j = Math.min(raw.length - 1, i + 14); while (j > i + 1) { const h = hop(...raw[i], raw[j][0], raw[j][1]); if (h !== null && Math.abs(h - raw[j][2]) < 0.5) break; j--; } pts.push(raw[j]); i = j; } // 能直走的就不拐
      let len = 0; for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
      return (answer = { ok: !!ok, points: pts.map((p) => p.map((v) => Math.round(v * 100) / 100)), length: Math.round(len * 10) / 10, left: ok ? 0 : Math.round(far(n.x, n.y) * 10) / 10 });
    };
    return { run(ms = 1e9) {
      if (answer) return answer; const end = performance.now() + ms;
      for (;;) {
        if (!open.length || seen > 14000) return finish(near, null);
        const n = pop(); if (best.get(n.id) !== n) continue; seen++;
        if (far(n.x, n.y) < 1.5) { const h = hop(n.x, n.y, n.z, T[0], T[1]); if (h !== null && (T[2] === undefined || Math.abs(h - T[2]) < 1)) return finish(n, [h]); if (full && Math.abs(n.z - spot.z) < 1) { T[0] = n.x; T[1] = n.y; return finish(n, [n.z]); } }
        const ci = Math.round(n.x), cj = Math.round(n.y);
        let busy = n.id === 'from'; if (!busy && extra.size) for (const e of extra.values()) if (Math.abs(e.x - n.x) < (e.r || e.hx + e.hy) + 2 && Math.abs(e.y - n.y) < (e.r || e.hx + e.hy) + 2) { busy = true; break; } // 旁边有后来摆的东西,就现走现算
        for (const [a, b] of DIRS) { const i = ci + a, j = cj + b, ek = busy ? '' : `${n.id}>${a},${b}`; let h = ek ? edges.get(ek) : undefined; if (h === undefined) { h = hop(n.x, n.y, n.z, i, j); if (ek) { if (edges.size > 1.5e5) edges.clear(); edges.set(ek, h); } } if (h !== null) add({ id: id(i, j, h), x: i, y: j, z: h, g: n.g + Math.hypot(i - n.x, j - n.y), up: n }); }
        if ((seen & 15) === 0 && performance.now() > end) return null;
      }
    } };
  }
  const path = (from, to) => seek(from, to).run();
  return { world, extra, grids, setGrid, blocked, collide, base, surface, ground, sight, move, walk, walkable, seek, path };
}
