/**
 * handmath.js
 * 手部关键点 → 六通道关节角 的核心数学与滤波。
 *
 * MediaPipe 手部 21 关键点索引：
 *   0 腕  1-4 拇指(CMC/MCP/IP/TIP)  5-8 食指  9-12 中指  13-16 无名指  17-20 小指
 *   每指四个点依次为 MCP / PIP / DIP / TIP（拇指为 CMC / MCP / IP / TIP）
 *
 * 六个通道（与 Revo2 六自由度灵巧手一致）：
 *   ch0 拇指屈曲  ch1 拇指外展  ch2 食指  ch3 中指  ch4 无名指  ch5 小指
 */

export const CHANNELS = [
  { key: 'thumbFlex', name: '拇指屈曲', color: '#ff6a00' },
  { key: 'thumbAbd', name: '拇指外展', color: '#ffb020' },
  { key: 'index', name: '食指', color: '#2f6bff' },
  { key: 'middle', name: '中指', color: '#12a67a' },
  { key: 'ring', name: '无名指', color: '#8b5cf6' },
  { key: 'pinky', name: '小指', color: '#e0528f' }
];

const THREE_POINT_FINGERS = [
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20]
];

/* ---------------- 向量工具 ---------------- */
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (v) => Math.hypot(v.x, v.y, v.z);
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (v) => {
  const l = len(v) || 1e-6;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** b 处的夹角（弧度），范围 0..π */
function angleAt(a, b, c) {
  const v1 = norm(sub(a, b));
  const v2 = norm(sub(c, b));
  return Math.acos(clamp(dot(v1, v2), -1, 1));
}

/**
 * b 处的「屈曲角」：伸直时为 0，折叠时增大。
 * 注意 b→a 与 b→c 在伸直时方向相反（夹角 π），故屈曲角 = π - 夹角。
 */
function flexAt(a, b, c) {
  return Math.PI - angleAt(a, b, c);
}

/** 线性映射 + 截断 */
function remap(v, inLo, inHi, outLo, outHi) {
  const t = clamp((v - inLo) / (inHi - inLo || 1e-6), 0, 1);
  return outLo + t * (outHi - outLo);
}

/**
 * 由一帧关键点算出「原始」六通道，取值 0..1（0 = 完全伸直/并拢，1 = 完全弯曲/外展）。
 * @param {Array<{x:number,y:number,z:number}>} lm 21 个关键点（建议传 worldLandmarks，尺度不变）
 */
export function computeRawChannels(lm) {
  // 四指：MCP+PIP+DIP 三段屈曲角之和 → 总屈曲量
  const fingerCurl = THREE_POINT_FINGERS.map((pts) => {
    const [a, b, c, d] = pts.map((i) => lm[i]);
    const total = flexAt(a, b, c) + flexAt(b, c, d);
    // 伸直时约 0.1rad，完全握拳约 2.6rad
    return remap(total, 0.28, 2.40, 0, 1);
  });

  // 拇指屈曲：MCP(2) 与 IP(3) 两处屈曲角之和
  const thumbCurl = flexAt(lm[1], lm[2], lm[3]) + flexAt(lm[2], lm[3], lm[4]);
  const thumbFlex = remap(thumbCurl, 0.26, 2.05, 0, 1);

  // 拇指外展：拇指指向(CMC→TIP) 与 手掌长轴(腕→中指MCP) 的夹角。
  // 拇指并拢贴在食指旁时两者接近平行（夹角小），外展张开时夹角增大。
  const thumbDir = norm(sub(lm[4], lm[1]));
  const palmAxis = norm(sub(lm[9], lm[0]));
  const abdAngle = Math.acos(clamp(dot(thumbDir, palmAxis), -1, 1));
  const thumbAbd = remap(abdAngle, 0.15, 1.0, 0, 1);

  return {
    thumbFlex,
    thumbAbd,
    index: fingerCurl[0],
    middle: fingerCurl[1],
    ring: fingerCurl[2],
    pinky: fingerCurl[3]
  };
}

/**
 * 四指外展（扇形张开）角，单位弧度，正值表示偏向食指一侧。
 *
 * 做法：先由手腕→中指 MCP、小指 MCP→食指 MCP 建立手掌平面坐标系，
 * 再把每根手指近节的指向投影到掌面上，取它与掌长轴的夹角。
 * 这样手指向前弯曲不会污染外展角，只有真正的左右张开才会计入。
 *
 * @returns {number[]} [食指, 中指, 无名指, 小指]
 */
export function computeFingerSpread(lm) {
  const u0 = norm(sub(lm[9], lm[0]));       // 掌长轴（腕 → 中指 MCP）
  const v0 = norm(sub(lm[5], lm[17]));      // 掌横轴（小指 MCP → 食指 MCP）
  const n = norm(cross(u0, v0));            // 掌面法线
  const v = norm(cross(n, u0));             // 正交化后的掌横轴

  const pairs = [[5, 6], [9, 10], [13, 14], [17, 18]];
  const angles = pairs.map(([mcp, pip]) => {
    const d = norm(sub(lm[pip], lm[mcp]));
    return Math.atan2(dot(d, v), dot(d, u0));
  });
  // 以中指为基准做差：消除「掌长轴与手指指向天生有夹角」带来的固定偏置，
  // 并拢的四指应当全部为 0。
  const mid = angles[1];
  return angles.map((a) => a - mid);
}

export const DEFAULT_PARAMS = {
  medianWindow: 5,     // 中值滤波帧数（奇数）
  deadzone: 14,        // 死区：小于该值的变化视为抖动（0-1000 单位）
  maxStep: 140,        // 单帧最大变化量（防跳变，0-1000 单位）
  response: 0.85,      // 视觉响应系数
  spreadGain: 1.2,     // 手指张开增益（四指外展角的放大倍数）
  invertThumbFlex: false,
  invertThumbAbd: false
};

/**
 * 通道滤波链：中值滤波 → 死区 → 单帧限幅 → 响应系数平滑
 * 与桌面版 Revo2 上位机的处理顺序保持一致。
 */
export class ChannelFilter {
  constructor(params) {
    this.params = params;
    this.buffer = [];
    this.out = new Float32Array(6);   // 0-1000
    this.initialized = false;
  }

  reset() {
    this.buffer.length = 0;
    this.out.fill(0);
    this.initialized = false;
  }

  /** @param {Float32Array|number[]} raw 六通道原始值 0..1 */
  push(raw) {
    const p = this.params;
    const win = Math.max(1, Math.round(p.medianWindow) | 1); // 强制奇数
    this.buffer.push(Float32Array.from(raw));
    while (this.buffer.length > win) this.buffer.shift();

    const med = new Float32Array(6);
    for (let c = 0; c < 6; c++) {
      const col = this.buffer.map((f) => f[c]).sort((a, b) => a - b);
      med[c] = col[Math.floor(col.length / 2)];
    }

    let target = new Float32Array(6);
    for (let c = 0; c < 6; c++) target[c] = med[c] * 1000;

    if (!this.initialized) {
      this.out.set(target);
      this.initialized = true;
      return this.out;
    }

    for (let c = 0; c < 6; c++) {
      const prev = this.out[c];
      let v = target[c];
      // 死区
      if (Math.abs(v - prev) < p.deadzone) v = prev;
      // 单帧限幅
      const step = p.maxStep > 0 ? p.maxStep : 1000;
      v = clamp(v, prev - step, prev + step);
      // 响应平滑
      this.out[c] = clamp(prev + (v - prev) * clamp(p.response, 0.05, 1), 0, 1000);
    }
    return this.out;
  }
}

/** 六通道 0-1000 → 3D 模型用的 0..1，并处理反向开关 */
export function channelsToUnit(out1000, params) {
  const u = new Array(6);
  for (let i = 0; i < 6; i++) u[i] = out1000[i] / 1000;
  if (params.invertThumbFlex) u[0] = 1 - u[0];
  if (params.invertThumbAbd) u[1] = 1 - u[1];
  return u;
}
